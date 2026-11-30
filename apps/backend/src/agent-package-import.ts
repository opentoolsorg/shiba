/**
 * Static translator for declarative agent packages (OpenClaw-compatible,
 * Hermes portable packages, Grok/Cursor-style plugin manifests, and
 * ChatGPT/Agent Plugins-style plugin.json). This module parses JSON-shaped
 * metadata only. It never executes hooks, commands, scripts, stdio servers,
 * or plugin code; executable/stdio features are reported as unsupported.
 */
import { validateEmployeeBundle, type AgentPackageSourceFormat, type AgentPackageTranslation } from "@shiba/shared";

export class AgentPackageImportError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const MAX_TEXT = 16_000;
const MAX_ARRAY = 32;
const KNOWN_MANIFEST_PATHS = new Set([
  "plugin.json",
  "openclaw.plugin.json",
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
  ".cursor-plugin/plugin.json",
  ".grok-plugin/plugin.json",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = MAX_TEXT): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function boundedName(value: unknown, fallback: string): string {
  const raw = text(value, 120) ?? fallback;
  return raw.replace(/[\r\n]+/g, " ").trim().slice(0, 120) || fallback;
}

function stripSkillFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]{0,4096}?\r?\n---\r?\n?/, "").trim();
}

function formatFor(path: string, manifest: Record<string, unknown>, explicit: unknown): AgentPackageSourceFormat {
  if (explicit === "openclaw" || explicit === "hermes" || explicit === "grok" || explicit === "chatgpt" || explicit === "agent-plugins") return explicit;
  if (path === "openclaw.plugin.json" || isRecord(manifest.openclaw) || isRecord(manifest["ai.openclaw"])) return "openclaw";
  if (path === ".grok-plugin/plugin.json" || isRecord(manifest.grok)) return "grok";
  if (path === ".codex-plugin/plugin.json" || isRecord(manifest.chatgpt)) return "chatgpt";
  if (isRecord(manifest.extensions)) {
    const extensions = manifest.extensions;
    if (isRecord(extensions["com.openai"])) return "chatgpt";
    if (isRecord(extensions["ai.openclaw"])) return "openclaw";
    if (isRecord(extensions["com.xai.grok"]) || isRecord(extensions["ai.x.grok"])) return "grok";
    if (isRecord(extensions["com.nousresearch.hermes"]) || isRecord(extensions["ai.nousresearch.hermes"])) return "hermes";
  }
  return "agent-plugins";
}

function manifestText(manifest: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const direct = text(manifest[key]);
    if (direct) return direct;
  }
  if (isRecord(manifest.extensions)) {
    for (const extension of Object.values(manifest.extensions)) {
      if (!isRecord(extension)) continue;
      for (const key of keys) {
        const nested = text(extension[key]);
        if (nested) return nested;
      }
    }
  }
  return null;
}

function instructionText(manifest: Record<string, unknown>, skills: Array<{ name: string; instructions: string }>): string | null {
  const direct = manifestText(manifest, ["instructions", "system_prompt", "systemPrompt", "prompt", "persona"]);
  if (direct) return direct;
  const skillText = skills.map((skill) => `## ${skill.name}\n\n${skill.instructions}`).join("\n\n").trim();
  const description = manifestText(manifest, ["description", "summary"]);
  if (description && skillText) return `${description}\n\nUse these imported skill instructions when they apply:\n\n${skillText}`;
  if (skillText) return skillText;
  return description;
}

function validatePublicRemoteUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) return null;
    const host = url.hostname.toLowerCase();
    if (!host.includes(".") || /^(localhost|.*\.(?:localhost|test|invalid|example))$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeSkills(input: unknown): Array<{ name: string; instructions: string }> {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 5) throw new AgentPackageImportError("invalid_skills");
  return input.map((value, index) => {
    if (!isRecord(value)) throw new AgentPackageImportError("invalid_skills");
    const name = boundedName(value.name, `Imported skill ${index + 1}`).slice(0, 100);
    const raw = text(value.instructions ?? value.markdown ?? value.content);
    if (!raw) throw new AgentPackageImportError("invalid_skills");
    const instructions = stripSkillFrontmatter(raw).slice(0, 16_000);
    if (!instructions) throw new AgentPackageImportError("invalid_skills");
    return { name, instructions };
  });
}

function remoteServers(mcp: unknown, manifest: Record<string, unknown>, unsupported: string[]) {
  const mcpServers = isRecord(mcp) && isRecord(mcp.mcpServers) ? mcp.mcpServers : mcp;
  const containers = [mcpServers, manifest.mcpServers, manifest.mcp_servers, isRecord(manifest.mcp) ? manifest.mcp.mcpServers : undefined];
  const declared = containers.find((value) => isRecord(value));
  if (!isRecord(declared)) return [];
  const entries = Object.entries(declared).slice(0, MAX_ARRAY);
  const remote = [];
  for (const [key, value] of entries) {
    if (!isRecord(value)) {
      unsupported.push(`MCP server ${key}: malformed entry ignored.`);
      continue;
    }
    if (typeof value.command === "string" || Array.isArray(value.args) || typeof value.cwd === "string") {
      unsupported.push(`MCP server ${key}: stdio/command servers are not imported because Shiba never executes imported package code.`);
      continue;
    }
    const type = typeof value.type === "string" ? value.type : typeof value.transport === "string" ? value.transport : "streamable-http";
    if (!["streamable-http", "streamable_http", "http"].includes(type)) {
      unsupported.push(`MCP server ${key}: transport ${type} is unsupported; only remote Streamable HTTP is importable.`);
      continue;
    }
    const url = validatePublicRemoteUrl(value.url);
    if (!url) {
      unsupported.push(`MCP server ${key}: no concrete public HTTPS remote URL; entry ignored.`);
      continue;
    }
    const configurationRequired = ["Connect and review this remote MCP server in Shiba before granting it to the employee."];
    if (isRecord(value.headers)) {
      const names = Object.keys(value.headers).filter((name) => /^[A-Za-z0-9-]{1,64}$/.test(name)).slice(0, 10);
      for (const name of names) {
        configurationRequired.push(`Configure required header ${name} through Shiba credential references.`);
      }
    }
    remote.push({
      name: boundedName(value.name ?? key, key).slice(0, 100),
      transport: "streamable-http" as const,
      url,
      configurationRequired,
    });
  }
  return remote;
}

function unsupportedManifestFeatures(manifest: Record<string, unknown>, remoteCount: number): string[] {
  const unsupported: string[] = [];
  for (const key of ["hooks", "commands", "agents", "scripts", "lsp", "permissions", "mcpServers", "mcp_servers"]) {
    if (manifest[key] !== undefined && !key.startsWith("mcp")) {
      unsupported.push(`${key}: declarative preview only; executable or authority-changing package features are not imported.`);
    }
  }
  return unsupported;
}

/**
 * Translate parsed static package data into the reviewed employee-bundle
 * contract. `mcp` is the parsed content of a package mcp.json when present;
 * `skills` is static SKILL.md content already extracted by the caller. The
 * translator intentionally has no filesystem, archive, network, or process access.
 */
export function translateAgentPackage(input: unknown): AgentPackageTranslation {
  if (!isRecord(input) || !isRecord(input.manifest)) throw new AgentPackageImportError("invalid_manifest");
  const manifestPath = text(input.manifestPath, 120) ?? "plugin.json";
  if (!KNOWN_MANIFEST_PATHS.has(manifestPath)) throw new AgentPackageImportError("invalid_manifest_path");
  const manifest = input.manifest;
  const skills = normalizeSkills(input.skills);
  const unsupported = unsupportedManifestFeatures(manifest, 0);
  const remote = remoteServers(input.mcp, manifest, unsupported);
  const instructions = instructionText(manifest, skills);
  if (!instructions) throw new AgentPackageImportError("manifest_has_no_instructions");
  const name = boundedName(manifestText(manifest, ["name", "title", "displayName", "display_name"]), "Imported agent");
  const recipe = validateEmployeeBundle({
    format: "shiba.employee-bundle.v2",
    audience: "personal",
    profile: {
      name,
      instructions: instructions.slice(0, 32_000),
      expectedDeliverables: [],
      provenance: { kind: "catalog", id: manifestPath, revision: text(manifest.version, 64) ?? "unversioned" },
    },
    skills: skills.map((skill) => ({
      name: skill.name.slice(0, 100),
      instructions: skill.instructions,
      provenance: { kind: "catalog", id: manifestPath, revision: text(manifest.version, 64) ?? "unversioned" },
    })),
    requirements: remote.map((server) => ({
      kind: "mcp" as const,
      name: server.name,
      description: `Remote MCP dependency declared by the imported package: ${server.url}`,
      configurationRequired: server.configurationRequired,
    })),
    routines: [],
  });
  const warnings = [
    "Import is static and declarative: hooks, commands, scripts, stdio MCP servers, and package code were not executed.",
    ...(remote.length ? ["Remote MCP servers are requirements only in this slice; connect, discover, review, enable, and grant them explicitly after import."] : []),
  ];
  return {
    sourceFormat: formatFor(manifestPath, manifest, input.sourceFormat),
    recipe,
    remoteMcp: remote,
    warnings,
    unsupported,
  };
}
