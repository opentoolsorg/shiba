/**
 * Pre-run setup diagnostics — shared by GET /api/setup/status and the
 * `pnpm shiba doctor` CLI. Never returns secret values.
 */
import { getSsoReadiness } from "@shiba/auth/better-auth";
import { AGENT_ROLES, type AgentRole } from "@shiba/shared";
import { describeRoleModels } from "./agents/roles.js";
import type { Env } from "./env.js";
import { flag } from "./config/flags.js";
import { agentCliCatalog } from "./harness/catalog.js";
import { isGitHubPublishConfigured, resolveGitHubCredential } from "./github-auth.js";
import { assertRunPreflight, type RunPreflightInput } from "./run-preflight.js";
import { resolveSandboxSelection } from "./sandbox/selection.js";
import { resolveSandboxProviderForId } from "./ports/sandbox/registry.js";
import { sandboxFeatureMatrix } from "@shiba/shared";
import { defaultCodingFromConnection, soleReadyConnection } from "./model-defaults.js";
import { readModelConfig, resolveCodingRoute, type ModelConfigSnapshot } from "./model-policy.js";
import { cacheHealthyProbe } from "./probe-cache.js";
import { attachDoctorFixes, type DoctorFixAction } from "./setup-fixes.js";
import { describeEmailTaskIntake } from "./email-task-validation.js";

export type DoctorSeverity = "ok" | "warn" | "error";

export type { DoctorFixAction };

export interface DoctorFinding {
  id: string;
  severity: DoctorSeverity;
  message: string;
  fix?: string;
  /** One-click or guided next step. Present on warn/error rows. */
  fixAction?: DoctorFixAction;
}

export interface DoctorRoleRow {
  role: AgentRole;
  harness: string;
  model: string;
  connectionId: string | null;
  ok: boolean;
  message?: string;
  fix?: string;
}

type GatewayReachable = "yes" | "unauthorized" | "error" | "unknown";

export interface SetupDoctorReport {
  ok: boolean;
  checkedAt: number;
  findings: DoctorFinding[];
  roles: DoctorRoleRow[];
}

function push(
  findings: DoctorFinding[],
  id: string,
  severity: DoctorSeverity,
  message: string,
  fix?: string,
): void {
  findings.push({ id, severity, message, ...(fix !== undefined ? { fix } : {}) });
}

const probeGitHub = cacheHealthyProbe(async (env: Env): Promise<DoctorFinding[]> => {
  const findings: DoctorFinding[] = [];
  if (!isGitHubPublishConfigured(env)) {
    push(
      findings,
      "github.credentials",
      "warn",
      "No GitHub credential configured (clone/PR flows need GITHUB_TOKEN or a GitHub App).",
      "Set GITHUB_TOKEN in .dev.vars locally or wrangler secrets in production, or configure GITHUB_APP_* vars.",
    );
    return findings;
  }
  const cred = await resolveGitHubCredential(env).catch(() => null);
  if (cred === null) {
    push(
      findings,
      "github.credentials",
      "error",
      "GitHub App env is present but no installation token could be minted.",
      "Check GITHUB_APP_INSTALLATION_ID or GITHUB_APP_REPO_INSTALLATIONS for the target repo.",
    );
    return findings;
  }
  if (cred.mode === "pat") {
    const response = await fetch(`${cred.apiBase}/user`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${cred.token}`,
        "User-Agent": "shiba-doctor",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (response === null || !response.ok) {
      push(
        findings,
        "github.token",
        "error",
        `GitHub token rejected (${response?.status ?? "network error"}).`,
        "Mint a new fine-grained or classic PAT with repo access and update GITHUB_TOKEN.",
      );
      return findings;
    }
    const scopes = (response.headers.get("x-oauth-scopes") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (scopes.length > 0 && !scopes.includes("repo") && !scopes.includes("public_repo")) {
      push(
        findings,
        "github.scopes",
        "error",
        `GitHub PAT scopes ${scopes.join(", ")} are missing repo access.`,
        "Regenerate the token with the repo scope (or Contents + Pull requests on a fine-grained PAT).",
      );
    } else {
      push(findings, "github.token", "ok", "GitHub token accepted the /user probe.");
    }
  } else {
    push(findings, "github.app", "ok", "GitHub App installation token minted successfully.");
  }
  return findings;
}, (findings) => findings.every((finding) => finding.severity === "ok"));

async function roleRows(env: Env, snapshot: ModelConfigSnapshot, initiatorUserId?: string): Promise<DoctorRoleRow[]> {
  const rolePins = snapshot.policy.rolePins;
  const described = describeRoleModels(env, rolePins, snapshot);
  const sole = soleReadyConnection(snapshot);
  const rows: DoctorRoleRow[] = [];
  // Roles that share one route share one check. Different routes stay in turn,
  // because a check can renew a stored sign-in.
  const checks = new Map<string, Promise<void>>();
  for (const role of AGENT_ROLES) {
    const row = described.find((r) => r.role === role);
    if (row === undefined) continue;
    let connectionId: string | null = row.connectionId ?? null;
    if (connectionId === null && sole !== null) {
      const pair = defaultCodingFromConnection(sole);
      if (pair !== null && pair.harness === row.harness && pair.model === row.model) {
        connectionId = sole.id;
      }
    }
    let route;
    try {
      route = resolveCodingRoute(snapshot, {
        connectionId,
        model: row.model,
        harness: row.harness,
      }, { initiatorUserId });
    } catch (error) {
      rows.push({
        role,
        harness: row.harness,
        model: row.model,
        connectionId,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        fix: "Fix the role pin in Settings → Models or adjust model connections in Providers.",
      });
      continue;
    }
    const preflight: RunPreflightInput = {
      harness: row.harness,
      codingModel: row.model,
      route,
      ...(initiatorUserId ? { initiatorUserId } : {}),
    };
    try {
      const key = JSON.stringify([row.harness, row.model, route]);
      let check = checks.get(key);
      if (!check) {
        check = assertRunPreflight(env, preflight, snapshot);
        checks.set(key, check);
      }
      await check;
      rows.push({
        role,
        harness: row.harness,
        model: row.model,
        connectionId: route.connectionId,
        ok: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      let fix = "Open Agents & MCP → connect the subscription lane, or add the Worker secret named in the error.";
      if (message.includes("AI_GATEWAY_TOKEN")) {
        fix = "Set AI_GATEWAY_TOKEN and configure BYOK in Cloudflare AI Gateway.";
      }
      if (message.includes("model connection")) {
        fix = "Providers → test the connection, or register a BYOK alias on the connection.";
      }
      rows.push({
        role,
        harness: row.harness,
        model: row.model,
        connectionId: route.connectionId,
        ok: false,
        message,
        fix,
      });
    }
  }
  return rows;
}

function checkEmailTaskIntake(env: Env, findings: DoctorFinding[]): void {
  const intake = describeEmailTaskIntake(env);
  if (!intake.configured) return;

  const missing: string[] = [];
  if (intake.senders.validEntries === 0) missing.push("EMAIL_TASK_SENDERS has no valid sender entry");
  if (intake.employees.validMailboxes === 0) missing.push("EMAIL_TASK_EMPLOYEES has no usable lowercase mailbox→employee entry");
  const malformed: string[] = [];
  if (intake.senders.invalidEntries > 0) malformed.push(`${intake.senders.invalidEntries} invalid EMAIL_TASK_SENDERS entr${intake.senders.invalidEntries === 1 ? "y" : "ies"}`);
  if (intake.employees.invalidEntries > 0) malformed.push(`${intake.employees.invalidEntries} invalid EMAIL_TASK_EMPLOYEES entr${intake.employees.invalidEntries === 1 ? "y" : "ies"}`);
  if (intake.repos.invalidEntries > 0) malformed.push(`${intake.repos.invalidEntries} invalid EMAIL_TASK_REPOS entr${intake.repos.invalidEntries === 1 ? "y" : "ies"}`);

  if (missing.length > 0 || malformed.length > 0) {
    push(
      findings,
      "email.task-intake",
      "warn",
      `Email task intake is not ready locally: ${[...missing, ...malformed].join("; ")}.`,
      "Set exact sender addresses in EMAIL_TASK_SENDERS and lowercase mailbox keys in the EMAIL_TASK_EMPLOYEES/EMAIL_TASK_REPOS JSON maps. Values are intentionally not shown here.",
    );
    return;
  }
  push(
    findings,
    "email.task-intake",
    "ok",
    `Email task intake settings are valid locally (${intake.senders.validEntries} sender${intake.senders.validEntries === 1 ? "" : "s"}, ${intake.employees.validMailboxes} mailbox${intake.employees.validMailboxes === 1 ? "" : "es"}). Cloudflare Email Routing delivery still requires a real-message test.${intake.replyConfigured ? "" : " SEND_EMAIL is not bound, so requesters receive no reply."}`,
  );
}

function checkGateway(
  gateway: { token: boolean; reachable: GatewayReachable },
  findings: DoctorFinding[],
): void {
  if (!gateway.token) {
    push(
      findings,
      "gateway.token",
      "warn",
      "AI_GATEWAY_TOKEN is unset — gateway-backed harnesses cannot reach providers.",
      "npx wrangler secret put AI_GATEWAY_TOKEN (or add to .dev.vars for local dev).",
    );
  } else if (gateway.reachable === "unauthorized") {
    push(
      findings,
      "gateway.reachable",
      "warn",
      "AI Gateway returned 401/403 — token or Authenticated Gateway policy may be wrong.",
      "Verify the token in the Cloudflare dashboard and retry GET /api/setup/status.",
    );
  } else if (gateway.reachable === "error") {
    push(findings, "gateway.reachable", "warn", "AI Gateway probe failed.", "Check network egress and GATEWAY_ID.");
  } else if (gateway.reachable === "yes") {
    push(findings, "gateway.reachable", "ok", "AI Gateway endpoint responded.");
  }
}

async function checkSandboxProvider(env: Env): Promise<DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  try {
    const selection = await resolveSandboxSelection(env, { orgId: "self-hosted" });
    const provider = resolveSandboxProviderForId(env, selection.providerId);
    const matrix = sandboxFeatureMatrix(provider.capabilities);
    push(
      findings,
      "sandbox.provider",
      "ok",
      `Sandbox provider "${provider.id}" (source: ${selection.source}). ` +
        `Capabilities: exec=${matrix.exec}, files=${matrix.files}, ports=${matrix.portsPreview}, ` +
        `snapshots=${matrix.snapshots}, volumes=${matrix.volumes}, edgeEgress=${matrix.edgeEgress}.`,
    );
    if (!matrix.edgeEgress) {
      push(
        findings,
        "sandbox.egress",
        "warn",
        `Provider "${provider.id}" does not enforce Worker egress — coding runs need SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1.`,
        "Use cloudflare (default) for production, or opt in only on trusted dev hosts.",
      );
    }
    if (provider.id === "computesdk" && !flag(env, "SHIBA_COMPUTESDK_RUNNER_URL")?.trim()) {
      push(
        findings,
        "sandbox.computesdk.runner",
        "warn",
        "ComputeSDK is selected but SHIBA_COMPUTESDK_RUNNER_URL is unset — Worker edge cannot load computesdk in-process.",
        "Run scripts/computesdk-runner.ts on Node/Bun and point the Worker at it, or use wrangler dev on the host.",
      );
    }
  } catch (error) {
    push(
      findings,
      "sandbox.provider",
      "error",
      error instanceof Error ? error.message : String(error),
      "Fix SHIBA_SANDBOX_PROVIDER and provider secrets (see docs/sandbox-providers.md).",
    );
  }
  return findings;
}

function checkContainers(env: Env, findings: DoctorFinding[]): void {
  const hasSandbox = env.Sandbox !== undefined;
  if (!hasSandbox) {
    push(
      findings,
      "containers.binding",
      "warn",
      "Sandbox binding is absent — sandbox runs cannot start in this process.",
      "Use wrangler dev with containers enabled, or deploy to Cloudflare with the Sandbox binding.",
    );
  } else {
    push(findings, "containers.binding", "ok", "Sandbox binding is present.");
  }
}

function checkSecretsCatalog(env: Env, findings: DoctorFinding[]): void {
  for (const agent of agentCliCatalog(env)) {
    if (agent.credential.kind === "worker-secret" && agent.credential.configured === false) {
      push(
        findings,
        `harness.${agent.id}.secret`,
        "warn",
        `${agent.label} is enabled but ${agent.credential.label} is missing.`,
        agent.credential.setupHint ?? `Set ${agent.credential.label}.`,
      );
    }
  }
}

export async function runSetupDoctor(
  env: Env,
  hints: {
    gateway: { token: boolean; reachable: GatewayReachable | Promise<GatewayReachable> };
    initiatorUserId?: string;
    modelSnapshot?: ModelConfigSnapshot;
  },
): Promise<SetupDoctorReport> {
  const checkedAt = Date.now();
  const findings: DoctorFinding[] = [];
  // These reads do not depend on each other. The findings keep a fixed order below.
  const [reachable, sandboxFindings, githubFindings, { snapshot, roles }] = await Promise.all([
    hints.gateway.reachable,
    checkSandboxProvider(env),
    probeGitHub(env),
    (async () => {
      const snapshot = hints.modelSnapshot ?? await readModelConfig(env);
      return { snapshot, roles: await roleRows(env, snapshot, hints.initiatorUserId) };
    })(),
  ]);
  if (!env.INTERNAL_SIGNING_KEY?.trim()) {
    push(findings, "internal.signing", "error", "INTERNAL_SIGNING_KEY not set", "Run wrangler secret put INTERNAL_SIGNING_KEY with a random 32-byte hex value.");
  }


  if (env.SHIBA_SSO_ENABLED === "1") {
    const sso = getSsoReadiness(env);
    if (sso.ready) {
      push(findings, "sso.config", "ok", `OIDC sign-in is ready${sso.preset ? ` with the ${sso.preset} issuer preset` : ""}.`);
    } else {
      const problems = [
        ...(sso.missing.length ? [`Missing or invalid: ${sso.missing.join(", ")}.`] : []),
        ...(sso.conflicting.length ? [`Conflicting: ${sso.conflicting.join(", ")}; set the preset or an explicit issuer, not both.`] : []),
      ];
      push(findings, "sso.config", "warn", `OIDC sign-in is unavailable. ${problems.join(" ")}`,
        "Configure the listed environment settings, then retry GET /api/setup/status.");
    }
  }
  checkEmailTaskIntake(env, findings);
  checkGateway({ token: hints.gateway.token, reachable }, findings);
  findings.push(...sandboxFindings);
  checkContainers(env, findings);
  checkSecretsCatalog(env, findings);
  findings.push(...githubFindings);

  const sole = soleReadyConnection(snapshot);
  if (sole !== null) {
    push(
      findings,
      "models.single-connection",
      "ok",
      `One ready model connection (${sole.displayName}) — all unpinned roles route through it.`,
    );
  }

  for (const row of roles) {
    if (!row.ok) {
      push(findings, `role.${row.role}`, "error", `Role ${row.role}: ${row.message ?? "not runnable"}`, row.fix);
    }
  }

  const ok = !findings.some((f) => f.severity === "error") && roles.every((r) => r.ok);
  return { ok, checkedAt, findings: attachDoctorFixes(findings), roles };
}

/** Human-readable lines for the CLI — no JSON secrets. */
export function formatDoctorReport(report: SetupDoctorReport): string {
  const lines: string[] = [];
  lines.push(report.ok ? "setup doctor: ok" : "setup doctor: problems found");
  for (const finding of report.findings) {
    const tag = finding.severity === "ok" ? "✓" : finding.severity === "warn" ? "!" : "✗";
    lines.push(`${tag} ${finding.id}: ${finding.message}`);
    if (finding.fix) lines.push(`    fix: ${finding.fix}`);
    if (finding.fixAction) lines.push(`    action: ${finding.fixAction.id} — ${finding.fixAction.label}`);
  }
  for (const row of report.roles) {
    const route = `${row.role} → ${row.harness} / ${row.model}` + (row.connectionId ? ` (${row.connectionId})` : "");
    lines.push(row.ok ? `✓ ${route}` : `✗ ${route}: ${row.message ?? "blocked"}`);
    if (!row.ok && row.fix) lines.push(`    fix: ${row.fix}`);
  }
  return lines.join("\n");
}
