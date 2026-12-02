/**
 * Static source-format translation for imported agent definitions. This module
 * parses pasted text only: it never executes hooks, shell commands, package
 * hooks, or MCP servers, and executable source features are reported as
 * unsupported rather than reproduced in the employee bundle.
 */
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import {
  AGENT_DEFINITION_SOURCE_FORMATS,
  agentDefinitionImportInputSchema,
  EMPLOYEE_BUNDLE_FORMAT,
  validateEmployeeBundle,
  type AgentDefinitionFile,
  type AgentDefinitionImportInput,
  type AgentDefinitionSourceFormat,
  type AgentDefinitionTranslation,
  type EmployeeBundle,
  type EmployeeBundleToolGrant,
} from "@shiba/shared";

type Obj = Record<string, unknown>;

type Requirement = EmployeeBundle["requirements"][number];
type Skill = EmployeeBundle["skills"][number];

interface ParseState {
  notes: string[];
  warnings: string[];
  unsupported: string[];
  requirements: Requirement[];
  skills: Skill[];
  toolGrants: EmployeeBundleToolGrant[];
  restrictions: string[];
}

const isObject = (value: unknown): value is Obj => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clamp = (value: string, max: number): string => value.length <= max ? value : `${value.slice(0, max - 1)}…`;
const cleanText = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
const normalizedPath = (path: string): string => path.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^~\//, "");
const baseName = (path: string): string => normalizedPath(path).split("/").pop()?.toLowerCase() ?? "";
const unique = <T>(values: T[]): T[] => [...new Set(values)];

function describeUnknown(value: unknown): string {
  if (Array.isArray(value)) return `array with ${value.length} item${value.length === 1 ? "" : "s"}`;
  if (isObject(value)) {
    const keys = Object.keys(value).slice(0, 6).join(", ");
    return `object${keys ? ` with keys ${keys}` : ""}`;
  }
  return typeof value;
}

function noteUnknownFields(state: ParseState, value: Obj, known: readonly string[], prefix: string): void {
  for (const key of Object.keys(value)) {
    if (known.includes(key)) continue;
    state.notes.push(clamp(`${prefix}.${key} was preserved as an untranslated note (${describeUnknown(value[key])}); no source value was copied into executable state.`, 500));
  }
}

function addGrant(state: ParseState, source: string, sourceFormat: AgentDefinitionSourceFormat, detail?: string): void {
  const cleaned = clamp(source.trim().replace(/\s+/g, " "), 160);
  if (!cleaned) return;
  const normalized = cleaned.toLowerCase().replace(/[^a-z0-9_.:/-]+/g, "-").replace(/^-+|-+$/g, "");
  const nativeNames = new Set([
    "memory_add", "memory_update", "memory_delete", "memory_search", "approval_request", "approval_status", "notification_send",
    "integrations.execute", "queue_run", "employee_tools", "send_email", "browser_open", "browser_read", "knowledge_search",
    "knowledge_read", "knowledge_write", "skills_write",
  ]);
  // Aliases are only narrower read-oriented projections. Ambiguous names such
  // as email/gmail never widen into send authority.
  const aliases: Record<string, string> = {
    browser: "browser_open",
    knowledge: "knowledge_search",
  };
  const tail = normalized.split(":").pop()?.split("/").pop() ?? normalized;
  const native = nativeNames.has(tail) ? tail : aliases[tail];
  const detailText = detail ?? `${sourceFormat} tool grant is imported for human review only; no autonomous access is granted.`;
  const narrowing = native && native !== tail ? ` Shiba maps only the narrower ${native} capability for review.` : "";
  const grant: EmployeeBundleToolGrant = {
    source: cleaned,
    approval: "needs-approval",
    ...(native ? { capabilityId: `mcp:shiba:${native}` } : {}),
    note: clamp(`${detailText}${narrowing}`, 240),
  };
  if (!state.toolGrants.some((item) => item.source === grant.source && item.capabilityId === grant.capabilityId)) state.toolGrants.push(grant);
}

function addRequirement(state: ParseState, requirement: Requirement): void {
  if (!state.requirements.some((item) => item.kind === requirement.kind && item.name === requirement.name)) state.requirements.push(requirement);
}

function addRemoteMcpRequirement(state: ParseState, name: string, value: unknown, sourcePath: string): void {
  if (!isObject(value)) {
    state.notes.push(`${sourcePath}.${name} was preserved as an untranslated MCP note (${describeUnknown(value)}).`);
    return;
  }
  const url = cleanText(value.url);
  const command = cleanText(value.command);
  const label = clamp(name, 100);
  for (const key of Object.keys(value)) {
    if (["type", "url", "command", "args"].includes(key)) continue;
    state.notes.push(`${sourcePath}.${name}.${key} was preserved as an untranslated MCP note (${describeUnknown(value[key])}); no credential or launcher value was copied.`);
  }
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("unsafe");
      addRequirement(state, {
        kind: "mcp",
        name: label,
        description: clamp(`Remote MCP server ${parsed.origin} was declared by the source definition. Connect and approve it explicitly before use.`, 500),
        configurationRequired: ["Connect the server explicitly", "Approve every imported tool grant before execution"],
      });
    } catch {
      state.warnings.push(`${sourcePath}.${name} used a non-HTTPS or credential-carrying MCP URL and was not imported.`);
    }
    return;
  }
  if (command) {
    state.unsupported.push(`${sourcePath}.${name} is a stdio/command MCP server; Shiba does not import executable server commands.`);
    return;
  }
  state.notes.push(`${sourcePath}.${name} was preserved as an untranslated MCP configuration (${describeUnknown(value)}).`);
}

function parseObjectJson(content: string, path: string): Obj {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(`${path} is malformed JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(parsed)) throw new Error(`${path} must contain a JSON object.`);
  return parsed;
}

function parseObjectYaml(content: string, path: string): Obj {
  let parsed: unknown;
  try {
    parsed = parseYaml(content);
  } catch (error) {
    throw new Error(`${path} is malformed YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(parsed)) throw new Error(`${path} must contain a YAML/JSON object.`);
  return parsed;
}

function parseObjectToml(content: string, path: string): Obj {
  let parsed: unknown;
  try {
    parsed = parseToml(content);
  } catch (error) {
    throw new Error(`${path} is malformed TOML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(parsed)) throw new Error(`${path} must contain a TOML object.`);
  return parsed;
}

function splitFrontmatter(content: string, path: string): { frontmatter: Obj; body: string } {
  if (!content.startsWith("---")) return { frontmatter: {}, body: content.trim() };
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  if (!match) throw new Error(`${path} has malformed markdown frontmatter.`);
  const parsed = parseYaml(match[1] ?? "");
  if (parsed != null && !isObject(parsed)) throw new Error(`${path} frontmatter must be a mapping.`);
  return { frontmatter: isObject(parsed) ? parsed : {}, body: content.slice(match[0].length).trim() };
}

function noteUnknownFiles(state: ParseState, files: AgentDefinitionFile[], recognized: (file: AgentDefinitionFile) => boolean): void {
  for (const file of files) {
    if (!recognized(file)) state.notes.push(`${normalizedPath(file.path)} was preserved as an untranslated file note (${file.content.length} characters); it was not imported or executed.`);
  }
}

function listValue(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => listValue(item));
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

function composeInstructions(parts: string[], restrictions: string[]): string {
  const body = unique(parts.map((part) => part.trim()).filter(Boolean)).join("\n\n");
  if (!restrictions.length) return body;
  const restrictionBlock = unique(restrictions).map((item) => `- ${clamp(item, 180)}`).join("\n");
  return `${body}\n\n## Imported restrictions\nThe source definition explicitly denied or restricted these tools or patterns. They remain restrictions, not grants; do not treat import as permission to use them:\n${restrictionBlock}`;
}

function finishTranslation(
  sourceFormat: AgentDefinitionSourceFormat,
  state: ParseState,
  profile: Omit<EmployeeBundle["profile"], "instructions">,
  instructionParts: string[],
): AgentDefinitionTranslation {
  const instructions = composeInstructions(instructionParts, state.restrictions);
  if (!instructions.trim()) throw new Error(`No importable instructions were found for ${sourceFormat}; include the source instructions or rules file.`);
  if (instructions.length > 32_000) throw new Error("Imported instructions exceed the employee bundle limit; split or shorten the source instructions.");
  if (state.toolGrants.length > 50) throw new Error("Too many imported tool grants; split the source definition instead of dropping grants silently.");
  const notes = unique(state.notes);
  if (state.skills.length > 5) notes.push(`${state.skills.length - 5} additional source skill bodies were not imported because employee bundles carry at most five skills.`);
  if (state.requirements.length > 20) notes.push(`${state.requirements.length - 20} additional source requirements were not imported because employee bundles carry at most twenty requirements.`);
  const boundedNotes = notes.length > 50 ? [...notes.slice(0, 49), `${notes.length - 49} additional untranslated source notes were omitted after the bundle note limit; review the source files directly.`] : notes;
  const recipe = validateEmployeeBundle({
    format: EMPLOYEE_BUNDLE_FORMAT,
    audience: "personal",
    profile: { ...profile, instructions },
    skills: state.skills.slice(0, 5),
    requirements: state.requirements.slice(0, 20),
    routines: [],
    toolGrants: state.toolGrants,
    notes: boundedNotes,
  });
  if (state.skills.length > 5) state.warnings.push("Only the first five source skills fit the employee bundle format; remaining skill references are listed in notes.");
  return {
    sourceFormat,
    recipe,
    toolGrants: recipe.toolGrants,
    notes: recipe.notes,
    warnings: unique(state.warnings),
    unsupported: unique(state.unsupported),
  };
}

function defaultName(input: AgentDefinitionImportInput, label: string): string {
  return input.name?.trim() || `Imported ${label} employee`;
}

function modelWithProvider(value: unknown, provider: string): string | undefined {
  const model = cleanText(value);
  if (!model) return undefined;
  return clamp(model.includes("/") ? model : `${provider}/${model}`, 200);
}

function parseClaude(input: AgentDefinitionImportInput, files: AgentDefinitionFile[]): AgentDefinitionTranslation {
  const state: ParseState = { notes: [], warnings: [], unsupported: [], requirements: [], skills: [], toolGrants: [], restrictions: [] };
  const instructionParts: string[] = [];
  let name = input.name;
  let codingModel: string | undefined;
  const claudeFile = files.find((file) => baseName(file.path) === "claude.md");
  if (claudeFile) instructionParts.push(claudeFile.content);

  for (const file of files.filter((item) => /(?:^|\/)\.claude\/agents\/.+\.md$/i.test(normalizedPath(item.path)))) {
    const parsed = splitFrontmatter(file.content, file.path);
    noteUnknownFields(state, parsed.frontmatter, ["name", "description", "tools", "model"], normalizedPath(file.path));
    name ??= cleanText(parsed.frontmatter.name) ?? undefined;
    codingModel ??= modelWithProvider(parsed.frontmatter.model, "anthropic");
    const description = cleanText(parsed.frontmatter.description);
    instructionParts.push(description ? `${description}\n\n${parsed.body}` : parsed.body);
    for (const tool of listValue(parsed.frontmatter.tools)) addGrant(state, tool, "claude-code", `Declared in ${normalizedPath(file.path)}; imported for approval review only.`);
  }

  for (const file of files.filter((item) => ["settings.json", "settings.local.json"].includes(baseName(item.path)))) {
    const settings = parseObjectJson(file.content, file.path);
    const path = normalizedPath(file.path);
    noteUnknownFields(state, settings, ["permissions", "model", "appendSystemPrompt", "env", "hooks", "mcpServers"], path);
    codingModel ??= modelWithProvider(settings.model, "anthropic");
    const append = cleanText(settings.appendSystemPrompt);
    if (append) instructionParts.push(append);
    if (settings.env != null) state.notes.push(`${path}.env was preserved as a note (${describeUnknown(settings.env)}); environment values are never imported.`);
    if (settings.hooks != null) state.unsupported.push(`${path}.hooks is executable automation and was not imported.`);
    if (isObject(settings.mcpServers)) for (const [serverName, server] of Object.entries(settings.mcpServers)) addRemoteMcpRequirement(state, serverName, server, `${path}.mcpServers`);
    if (isObject(settings.permissions)) {
      const permissions = settings.permissions;
      noteUnknownFields(state, permissions, ["allow", "ask", "deny", "additionalDirectories", "defaultMode"], `${path}.permissions`);
      for (const tool of listValue(permissions.allow)) addGrant(state, tool, "claude-code", `Claude Code allow rule from ${path}; imported as approval-required.`);
      for (const tool of listValue(permissions.ask)) addGrant(state, tool, "claude-code", `Claude Code ask rule from ${path}; approval remains required in Shiba.`);
      state.restrictions.push(...listValue(permissions.deny).map((item) => `${item} (${path}.permissions.deny)`));
      const mode = cleanText(permissions.defaultMode);
      if (mode && mode !== "default") state.warnings.push(`Claude Code permissions.defaultMode ${mode} was not imported; every imported tool grant requires human approval.`);
      if (permissions.additionalDirectories != null) state.unsupported.push(`${path}.permissions.additionalDirectories is source-machine filesystem authority and was not imported.`);
    } else if (settings.permissions != null) {
      state.notes.push(`${path}.permissions was preserved as an untranslated note (${describeUnknown(settings.permissions)}).`);
    }
  }

  for (const file of files.filter((item) => baseName(item.path) === ".mcp.json" || baseName(item.path) === "mcp.json")) {
    const config = parseObjectJson(file.content, file.path);
    const servers = isObject(config.mcpServers) ? config.mcpServers : config;
    if (isObject(servers)) for (const [serverName, server] of Object.entries(servers)) addRemoteMcpRequirement(state, serverName, server, normalizedPath(file.path));
  }

  noteUnknownFiles(state, files, (file) => baseName(file.path) === "claude.md" ||
    ["settings.json", "settings.local.json", "mcp.json", ".mcp.json"].includes(baseName(file.path)) ||
    /(?:^|\/)\.claude\/agents\/.+\.md$/i.test(normalizedPath(file.path)));

  return finishTranslation("claude-code", state, {
    name: clamp(name?.trim() || defaultName(input, "Claude Code"), 120),
    harness: "claude-code",
    ...(codingModel ? { codingModel } : {}),
    roleTemplateId: input.roleTemplateId ?? "engineering",
    expectedDeliverables: [],
  }, instructionParts);
}

function parseCodex(input: AgentDefinitionImportInput, files: AgentDefinitionFile[]): AgentDefinitionTranslation {
  const state: ParseState = { notes: [], warnings: [], unsupported: [], requirements: [], skills: [], toolGrants: [], restrictions: [] };
  const instructionParts: string[] = [];
  let codingModel: string | undefined;
  for (const file of files.filter((item) => baseName(item.path) === "agents.md")) instructionParts.push(file.content);

  for (const file of files.filter((item) => baseName(item.path) === "config.toml")) {
    const path = normalizedPath(file.path);
    const config = parseObjectToml(file.content, path);
    noteUnknownFields(state, config, ["model", "approval_policy", "sandbox_mode", "sandbox_workspace_write", "tools", "mcp_servers", "profiles", "features"], path);
    codingModel ??= modelWithProvider(config.model, "openai");
    const approval = cleanText(config.approval_policy);
    if (approval) state.warnings.push(`Codex approval_policy ${approval} was not imported; Shiba requires human approval for every imported grant.`);
    const sandbox = cleanText(config.sandbox_mode);
    if (sandbox) state.unsupported.push(`Codex sandbox_mode ${sandbox} is source-machine execution policy and was not imported.`);
    if (config.sandbox_workspace_write != null) state.unsupported.push(`${path}.sandbox_workspace_write is source-machine filesystem authority and was not imported.`);
    if (isObject(config.tools)) {
      for (const [tool, enabled] of Object.entries(config.tools)) {
        if (enabled === true) {
          addGrant(state, tool, "codex", `Codex tool enabled in ${path}; imported as approval-required.`);
        } else if (isObject(enabled)) {
          for (const [nested, nestedEnabled] of Object.entries(enabled)) {
            if (nestedEnabled === true) addGrant(state, `${tool}.${nested}`, "codex", `Codex tool enabled in ${path}; imported as approval-required.`);
            else if (nestedEnabled !== false) state.notes.push(`${path}.tools.${tool}.${nested} was preserved as an untranslated note (${describeUnknown(nestedEnabled)}).`);
          }
        } else if (enabled !== false) {
          state.notes.push(`${path}.tools.${tool} was preserved as an untranslated note (${describeUnknown(enabled)}).`);
        }
      }
    } else if (config.tools != null) state.notes.push(`${path}.tools was preserved as an untranslated note (${describeUnknown(config.tools)}).`);
    if (isObject(config.mcp_servers)) for (const [serverName, server] of Object.entries(config.mcp_servers)) addRemoteMcpRequirement(state, serverName, server, `${path}.mcp_servers`);
    if (config.profiles != null) state.notes.push(`${path}.profiles was preserved as a note (${describeUnknown(config.profiles)}); only the selected base definition is imported.`);
    if (config.features != null) state.notes.push(`${path}.features was preserved as a note (${describeUnknown(config.features)}); feature flags are not authority in Shiba.`);
  }

  noteUnknownFiles(state, files, (file) => ["agents.md", "config.toml"].includes(baseName(file.path)));

  return finishTranslation("codex", state, {
    name: clamp(defaultName(input, "Codex"), 120),
    harness: "codex",
    ...(codingModel ? { codingModel } : {}),
    roleTemplateId: input.roleTemplateId ?? "engineering",
    expectedDeliverables: [],
  }, instructionParts);
}

function parseCursor(input: AgentDefinitionImportInput, files: AgentDefinitionFile[]): AgentDefinitionTranslation {
  const state: ParseState = { notes: [], warnings: [], unsupported: [], requirements: [], skills: [], toolGrants: [], restrictions: [] };
  const instructionParts: string[] = [];
  let inferredName: string | undefined;
  const ruleFiles = files.filter((file) => baseName(file.path) === ".cursorrules" || /(?:^|\/)\.cursor\/rules\/.+\.(md|mdc)$/i.test(normalizedPath(file.path)));
  for (const file of ruleFiles) {
    const path = normalizedPath(file.path);
    if (baseName(file.path) === ".cursorrules") {
      instructionParts.push(file.content);
      continue;
    }
    const parsed = splitFrontmatter(file.content, path);
    noteUnknownFields(state, parsed.frontmatter, ["description", "globs", "alwaysApply"], path);
    const description = cleanText(parsed.frontmatter.description);
    inferredName ??= description ? clamp(description.replace(/[.!?].*$/, ""), 80) : undefined;
    const scope = listValue(parsed.frontmatter.globs).join(", ");
    const prefix = description || scope ? `## ${description ?? path}${scope ? `\nApplies in the source to: ${scope}.` : ""}` : "";
    instructionParts.push([prefix, parsed.body].filter(Boolean).join("\n"));
    if (parsed.frontmatter.alwaysApply === false) state.notes.push(`${path}.alwaysApply=false was preserved as a note; the rule is imported as reviewable guidance, not automatic authority.`);
  }

  for (const file of files.filter((item) => baseName(item.path) === "mcp.json" && normalizedPath(item.path).includes(".cursor/"))) {
    const config = parseObjectJson(file.content, file.path);
    const servers = isObject(config.mcpServers) ? config.mcpServers : config;
    if (isObject(servers)) for (const [serverName, server] of Object.entries(servers)) addRemoteMcpRequirement(state, serverName, server, normalizedPath(file.path));
  }

  noteUnknownFiles(state, files, (file) => baseName(file.path) === ".cursorrules" ||
    /(?:^|\/)\.cursor\/rules\/.+\.(md|mdc)$/i.test(normalizedPath(file.path)) ||
    (baseName(file.path) === "mcp.json" && normalizedPath(file.path).includes(".cursor/")));

  return finishTranslation("cursor", state, {
    name: clamp(input.name ?? inferredName ?? defaultName(input, "Cursor"), 120),
    harness: "cursor",
    roleTemplateId: input.roleTemplateId ?? "engineering",
    expectedDeliverables: [],
  }, instructionParts);
}

function mergedEntry(defaults: Obj, entry: Obj): Obj {
  const output: Obj = { ...defaults, ...entry };
  for (const key of ["identity", "tools", "runtime", "subagents"]) {
    if (isObject(defaults[key]) || isObject(entry[key])) output[key] = { ...(isObject(defaults[key]) ? defaults[key] : {}), ...(isObject(entry[key]) ? entry[key] : {}) };
  }
  return output;
}

function parseOpenClaw(input: AgentDefinitionImportInput, files: AgentDefinitionFile[]): AgentDefinitionTranslation {
  const state: ParseState = { notes: [], warnings: [], unsupported: [], requirements: [], skills: [], toolGrants: [], restrictions: [] };
  const instructionParts: string[] = [];
  const configFile = files.find((file) => /^openclaw\.(json|ya?ml)$/i.test(baseName(file.path))) ?? files.find((file) => /\.(json|ya?ml)$/i.test(baseName(file.path)));
  if (!configFile) throw new Error("OpenClaw import requires openclaw.json, openclaw.yaml, or openclaw.yml plus optional workspace markdown files.");
  const path = normalizedPath(configFile.path);
  const config = parseObjectYaml(configFile.content, path);
  noteUnknownFields(state, config, ["agents", "plugins", "mcpServers", "mcp_servers"], path);
  const agents = isObject(config.agents) ? config.agents : {};
  noteUnknownFields(state, agents, ["defaults", "entries"], `${path}.agents`);
  const entries = isObject(agents.entries) ? agents.entries : {};
  const entryIds = Object.keys(entries).filter((key) => isObject(entries[key]));
  if (!entryIds.length) throw new Error(`${path} does not contain agents.entries with an importable agent object.`);
  const selectedId = input.agentId ?? (entryIds.includes("main") ? "main" : entryIds.length === 1 ? entryIds[0] ?? null : null);
  if (!selectedId) throw new Error(`${path} contains multiple OpenClaw agents; choose agentId explicitly.`);
  const rawEntry = entries[selectedId];
  if (!isObject(rawEntry)) throw new Error(`${path}.agents.entries.${selectedId} was not found or is not an object.`);
  const entry = mergedEntry(isObject(agents.defaults) ? agents.defaults : {}, rawEntry);
  const entryPrefix = `${path}.agents.entries.${selectedId}`;
  noteUnknownFields(state, entry, ["name", "workspace", "model", "skills", "identity", "tools", "runtime", "subagents", "instructions", "memory"], entryPrefix);
  if (entry.workspace != null) state.unsupported.push(`${entryPrefix}.workspace is source-machine filesystem placement and was not imported.`);

  if (isObject(config.plugins)) state.unsupported.push(`${path}.plugins is executable extension configuration and was not imported.`);
  const mcpServers = isObject(config.mcpServers) ? config.mcpServers : isObject(config.mcp_servers) ? config.mcp_servers : null;
  if (mcpServers) for (const [serverName, server] of Object.entries(mcpServers)) addRemoteMcpRequirement(state, serverName, server, `${path}.mcpServers`);

  for (const file of files.filter((item) => /(?:^|\/)(agents|soul|identity|user|bootstrap)\.md$/i.test(baseName(item.path)))) instructionParts.push(file.content);
  for (const file of files.filter((item) => baseName(item.path) === "memory.md")) {
    state.unsupported.push(`${normalizedPath(file.path)} is source memory. Shiba does not activate imported memory as instructions; review it and add employee memory explicitly after import.`);
    state.notes.push(`${normalizedPath(file.path)} was preserved as an untranslated memory note (${file.content.length} characters); no memory authority was imported.`);
  }
  const inlineInstructions = cleanText(entry.instructions);
  if (inlineInstructions) instructionParts.push(inlineInstructions);

  for (const file of files.filter((item) => /(?:^|\/)skills\/[^/]+\/skill\.md$/i.test(normalizedPath(item.path)))) {
    const parsed = splitFrontmatter(file.content, file.path);
    const skillName = cleanText(parsed.frontmatter.name) ?? normalizedPath(file.path).split("/").slice(-2, -1)[0] ?? "Imported skill";
    if (!parsed.body) {
      state.notes.push(`${normalizedPath(file.path)} has no skill body and was not imported as a draft skill.`);
      continue;
    }
    state.skills.push({
      name: clamp(skillName, 100),
      instructions: parsed.body,
      provenance: { kind: "employee", id: `openclaw:${selectedId}`, revision: normalizedPath(file.path).slice(0, 64) },
    });
  }

  const entrySkills = listValue(entry.skills);
  for (const skill of entrySkills) {
    if (!state.skills.some((item) => item.name.toLowerCase() === skill.toLowerCase())) addRequirement(state, {
      kind: "skill",
      name: clamp(skill, 100),
      description: "OpenClaw skill reference. The source did not include a portable skill body; add or approve a Shiba skill explicitly.",
      configurationRequired: ["Provide or approve skill instructions before use"],
    });
  }

  if (isObject(entry.tools)) {
    noteUnknownFields(state, entry.tools, ["profile", "allow", "deny", "elevated"], `${entryPrefix}.tools`);
    for (const tool of listValue(entry.tools.allow)) addGrant(state, tool, "openclaw", `OpenClaw tool allow entry for agent ${selectedId}; imported as approval-required.`);
    state.restrictions.push(...listValue(entry.tools.deny).map((item) => `${item} (${entryPrefix}.tools.deny)`));
    const profile = cleanText(entry.tools.profile);
    if (profile) state.notes.push(`${entryPrefix}.tools.profile=${profile} was preserved as a note; Shiba imports individual grants only as approval-required review items.`);
    if (entry.tools.elevated != null) state.warnings.push(`OpenClaw elevated tool settings were not imported; elevated or autonomous authority cannot be created by import.`);
  } else if (entry.tools != null) state.notes.push(`${entryPrefix}.tools was preserved as an untranslated note (${describeUnknown(entry.tools)}).`);

  if (entry.runtime != null) state.unsupported.push(`${entryPrefix}.runtime is executable runtime configuration and was not imported.`);
  if (entry.subagents != null) state.unsupported.push(`${entryPrefix}.subagents delegation policy was not imported as executable delegation authority.`);
  if (entry.memory != null) state.notes.push(`${entryPrefix}.memory was preserved as a note (${describeUnknown(entry.memory)}); imported memory is not activated automatically.`);

  const identity = isObject(entry.identity) ? entry.identity : {};
  if (isObject(entry.identity)) noteUnknownFields(state, identity, ["name", "emoji"], `${entryPrefix}.identity`);
  else if (entry.identity != null) state.notes.push(`${entryPrefix}.identity was preserved as an untranslated note (${describeUnknown(entry.identity)}).`);
  if (isObject(entry.model)) noteUnknownFields(state, entry.model, ["primary"], `${entryPrefix}.model`);
  const name = input.name ?? cleanText(identity.name) ?? cleanText(entry.name) ?? `Imported OpenClaw ${selectedId}`;
  const emoji = cleanText(identity.emoji);
  const model = isObject(entry.model) ? cleanText(entry.model.primary) : cleanText(entry.model);
  if (entry.skills != null && !Array.isArray(entry.skills) && typeof entry.skills !== "string") state.notes.push(`${entryPrefix}.skills was preserved as an untranslated note (${describeUnknown(entry.skills)}).`);
  const toolsProfile = isObject(entry.tools) ? cleanText(entry.tools.profile) : null;
  noteUnknownFiles(state, files, (file) => file === configFile ||
    /(?:^|\/)(agents|soul|identity|user|bootstrap|memory)\.md$/i.test(baseName(file.path)) ||
    /(?:^|\/)skills\/[^/]+\/skill\.md$/i.test(normalizedPath(file.path)));

  return finishTranslation("openclaw", state, {
    name: clamp(name, 120),
    ...(model ? { codingModel: clamp(model, 200) } : {}),
    ...(emoji ? { emoji: clamp(emoji, 16) } : {}),
    ...(input.roleTemplateId || toolsProfile === "coding" ? { roleTemplateId: input.roleTemplateId ?? "engineering" } : {}),
    expectedDeliverables: [],
  }, instructionParts);
}

function detectFormat(files: AgentDefinitionFile[]): AgentDefinitionSourceFormat | null {
  const paths = files.map((file) => normalizedPath(file.path).toLowerCase());
  const names = paths.map((path) => path.split("/").pop() ?? path);
  if (names.includes("claude.md") || paths.some((path) => path.includes(".claude/"))) return "claude-code";
  if (names.includes("config.toml") || paths.some((path) => path.includes(".codex/"))) return "codex";
  if (names.includes(".cursorrules") || paths.some((path) => path.includes(".cursor/"))) return "cursor";
  if (names.some((name) => /^openclaw\.(json|ya?ml)$/.test(name))) return "openclaw";
  return null;
}

export function translateAgentDefinition(rawInput: unknown): AgentDefinitionTranslation {
  const input = agentDefinitionImportInputSchema.parse(rawInput);
  const files = input.files.map((file) => ({ ...file, path: normalizedPath(file.path) }));
  const duplicate = files.find((file, index) => files.findIndex((other) => other.path.toLowerCase() === file.path.toLowerCase()) !== index);
  if (duplicate) throw new Error(`Duplicate input file ${duplicate.path}.`);
  const sourceFormat = input.sourceFormat ?? detectFormat(files);
  if (!sourceFormat) throw new Error(`Could not determine the source format. Choose one of: ${AGENT_DEFINITION_SOURCE_FORMATS.join(", ")}.`);
  if (!AGENT_DEFINITION_SOURCE_FORMATS.includes(sourceFormat)) throw new Error("Unsupported agent definition source format.");
  if (sourceFormat === "claude-code") return parseClaude(input, files);
  if (sourceFormat === "codex") return parseCodex(input, files);
  if (sourceFormat === "cursor") return parseCursor(input, files);
  return parseOpenClaw(input, files);
}

export function agentDefinitionTranslationNotice(translation: AgentDefinitionTranslation) {
  return {
    sourceFormat: translation.sourceFormat,
    toolGrants: translation.toolGrants,
    notes: translation.notes,
    warnings: translation.warnings,
    unsupported: translation.unsupported,
  };
}
