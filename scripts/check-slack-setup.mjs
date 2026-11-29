#!/usr/bin/env node
/**
 * Operator-facing Slack setup validation. Performs only non-mutating checks:
 * manifest shape, presence/format of local secrets, signed no-op endpoint
 * probes, and (when requested) Slack auth.test. It never prints secret values
 * and never posts a Slack message.
 */
import { createHmac, randomBytes } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { existsSync, readFileSync } from "node:fs";

export const CORE_BOT_SCOPES = [
  "app_mentions:read",
  "chat:write",
  "commands",
  "channels:history",
  "groups:history",
  "im:history",
  "mpim:history",
];

export const OPTIONAL_BOT_SCOPES = ["chat:write.customize", "files:write", "reactions:write"];

const ENDPOINTS = {
  events: "/api/slack/events",
  command: "/api/slack/command",
  interact: "/api/slack/interact",
};

const redactedEnvNames = new Set(["SLACK_SIGNING_SECRET", "SLACK_BOT_TOKEN"]);


export function isGitHubRepoUrl(value) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || url.username || url.password) return false;
    const segments = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    if (segments.length !== 2) return false;
    return segments.every((segment, index) => {
      const normalized = index === 1 && segment.toLowerCase().endsWith(".git") ? segment.slice(0, -4) : segment;
      return normalized !== "." && normalized !== ".." && /^[A-Za-z0-9_.-]+$/.test(normalized);
    });
  } catch {
    return false;
  }
}

function finding(severity, id, message) {
  return { severity, id, message };
}

export function parseDotEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trimEnd();
    }
    values[match[1]] = value;
  }
  return values;
}

export function loadOperatorEnv({ operatorEnvFile = ".env", env = process.env } = {}) {
  const fileValues = existsSync(operatorEnvFile) ? parseDotEnv(readFileSync(operatorEnvFile, "utf8")) : {};
  return { ...fileValues, ...env };
}

function extractBlock(text, startPattern, endPattern) {
  const start = text.search(startPattern);
  if (start < 0) return "";
  const rest = text.slice(start);
  const end = rest.search(endPattern);
  return end < 0 ? rest : rest.slice(0, end);
}

function extractYamlUrl(block) {
  const raw = /^\s*url:\s*(.+?)\s*$/m.exec(block)?.[1] ?? /^\s*request_url:\s*(.+?)\s*$/m.exec(block)?.[1];
  if (!raw) return null;
  const uncommented = raw.replace(/\s+#.*$/, "").trim();
  if ((uncommented.startsWith('"') && uncommented.endsWith('"')) || (uncommented.startsWith("'") && uncommented.endsWith("'"))) {
    return uncommented.slice(1, -1);
  }
  return uncommented;
}

function yamlScalar(raw) {
  const uncommented = String(raw ?? "").replace(/\s+#.*$/, "").trim();
  if ((uncommented.startsWith('"') && uncommented.endsWith('"')) || (uncommented.startsWith("'") && uncommented.endsWith("'"))) {
    return uncommented.slice(1, -1);
  }
  return uncommented;
}

function endpointPath(urlText) {
  try {
    return new URL(urlText.replace("YOUR-WORKER.workers.dev", "example.workers.dev")).pathname;
  } catch {
    return null;
  }
}

function endpointOrigin(urlText) {
  try {
    return new URL(urlText.replace("YOUR-WORKER.workers.dev", "example.workers.dev")).origin;
  } catch {
    return null;
  }
}

function manifestDocument(text) {
  try {
    const parsed = parseYaml(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function parseManifestScopes(text) {
  const botScopes = manifestDocument(text)?.oauth_config?.scopes?.bot;
  return Array.isArray(botScopes) ? botScopes.filter((scope) => typeof scope === "string") : [];
}

export function validateManifest(text, { expectedBaseUrl = null, templateAllowed = true } = {}) {
  const findings = [];
  const manifest = manifestDocument(text);
  if (!manifest) {
    findings.push(finding("error", "manifest.parse", "Manifest is not valid YAML with an object root."));
    return { findings, urls: {}, scopes: [] };
  }

  const commands = Array.isArray(manifest.features?.slash_commands) ? manifest.features.slash_commands : [];
  const shibaCommand = commands.find((command) => command?.command === "/shiba");
  const events = manifest.settings?.event_subscriptions ?? {};
  const interact = manifest.settings?.interactivity ?? {};
  const urls = {
    command: typeof shibaCommand?.url === "string" ? shibaCommand.url : null,
    events: typeof events.request_url === "string" ? events.request_url : null,
    interact: typeof interact.request_url === "string" ? interact.request_url : null,
  };

  for (const [name, expectedPath] of Object.entries(ENDPOINTS)) {
    const url = urls[name];
    if (!url) {
      findings.push(finding("error", `manifest.${name}.missing`, `Manifest has no ${name} request URL.`));
      continue;
    }
    const path = endpointPath(url);
    if (path !== expectedPath) {
      findings.push(finding("error", `manifest.${name}.path`, `${name} URL path is ${path ?? "unparseable"}; expected exactly ${expectedPath}.`));
    } else {
      findings.push(finding("ok", `manifest.${name}.path`, `${name} URL path is exactly ${expectedPath}.`));
    }
    if (!url.startsWith("https://")) {
      findings.push(finding("error", `manifest.${name}.https`, `${name} URL must use HTTPS.`));
    }
    if (url.includes("YOUR-WORKER.workers.dev")) {
      findings.push(finding(templateAllowed ? "warn" : "error", `manifest.${name}.placeholder`, `${name} URL still contains YOUR-WORKER.workers.dev.`));
    }
    if (expectedBaseUrl) {
      const expectedOrigin = new URL(expectedBaseUrl).origin;
      const actualOrigin = endpointOrigin(url);
      if (actualOrigin !== expectedOrigin) {
        findings.push(finding("error", `manifest.${name}.origin`, `${name} URL origin does not match ${expectedOrigin}.`));
      } else {
        findings.push(finding("ok", `manifest.${name}.origin`, `${name} URL origin matches the configured Worker origin.`));
      }
    }
  }

  if (!shibaCommand) {
    findings.push(finding("error", "manifest.command.name", "Slash command registration must include exactly /shiba."));
  } else {
    findings.push(finding("ok", "manifest.command.name", "Slash command registration is /shiba."));
  }
  const botEvents = Array.isArray(events.bot_events) ? events.bot_events : [];
  if (!botEvents.includes("app_mention")) {
    findings.push(finding("error", "manifest.events.app_mention", "Event subscriptions must include app_mention."));
  } else {
    findings.push(finding("ok", "manifest.events.app_mention", "Event subscriptions include app_mention."));
  }
  if (interact.is_enabled !== true) {
    findings.push(finding("error", "manifest.interactivity.enabled", "Interactivity must be enabled for approval buttons."));
  } else {
    findings.push(finding("ok", "manifest.interactivity.enabled", "Interactivity is enabled."));
  }

  const scopes = parseManifestScopes(text);
  const missingCore = CORE_BOT_SCOPES.filter((scope) => !scopes.includes(scope));
  if (missingCore.length) {
    findings.push(finding("error", "manifest.scopes.core", `Manifest is missing core bot scopes: ${missingCore.join(", ")}.`));
  } else {
    findings.push(finding("ok", "manifest.scopes.core", "Manifest includes the core bot scopes."));
  }
  const missingOptional = OPTIONAL_BOT_SCOPES.filter((scope) => !scopes.includes(scope));
  if (missingOptional.length) {
    findings.push(finding("warn", "manifest.scopes.optional", `Optional scopes absent: ${missingOptional.join(", ")}. Shiba should degrade rather than fail closed, but attachment/persona features may be unavailable.`));
  } else {
    findings.push(finding("ok", "manifest.scopes.optional", "Manifest includes the optional scopes used by the shipped feature set."));
  }
  return { findings, urls, scopes };
}

export function validateEnvironment(env) {
  const findings = [];
  for (const name of ["SLACK_SIGNING_SECRET", "SLACK_BOT_TOKEN"]) {
    if (env[name]?.trim()) findings.push(finding("ok", `env.${name}`, `${name} is present.`));
    else findings.push(finding("error", `env.${name}`, `${name} is missing.`));
  }
  if (env.SLACK_BOT_TOKEN?.trim() && !env.SLACK_BOT_TOKEN.trim().startsWith("xoxb-")) {
    findings.push(finding("warn", "env.SLACK_BOT_TOKEN.shape", "SLACK_BOT_TOKEN does not start with xoxb-; verify this is a bot token, not an app-level or user token."));
  }
  const approvers = (env.SLACK_APPROVERS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (!approvers.length) {
    findings.push(finding("warn", "env.SLACK_APPROVERS", "SLACK_APPROVERS is empty. This is fail-closed by design: nobody can approve from Slack."));
  } else if (approvers.some((id) => !/^[UW][A-Z0-9]{2,}$/.test(id))) {
    findings.push(finding("warn", "env.SLACK_APPROVERS.shape", "At least one Slack approver id does not look like a U… or W… Slack member id."));
  } else {
    findings.push(finding("ok", "env.SLACK_APPROVERS", `${approvers.length} Slack approver id(s) configured.`));
  }
  const channelRepos = env.SLACK_CHANNEL_REPOS?.trim();
  if (channelRepos) {
    try {
      const parsed = JSON.parse(channelRepos);
      const valid = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) &&
        Object.entries(parsed).every(([channel, repo]) => /^[CDG][A-Z0-9]{2,}$/.test(channel) && typeof repo === "string" && isGitHubRepoUrl(repo));
      if (valid) findings.push(finding("ok", "env.SLACK_CHANNEL_REPOS", "SLACK_CHANNEL_REPOS is a JSON channel→GitHub-repository map."));
      else findings.push(finding("error", "env.SLACK_CHANNEL_REPOS.shape", "SLACK_CHANNEL_REPOS must be a JSON object mapping Slack channel ids to https://github.com/owner/repo URLs."));
    } catch {
      findings.push(finding("error", "env.SLACK_CHANNEL_REPOS.json", "SLACK_CHANNEL_REPOS is not valid JSON."));
    }
  } else {
    findings.push(finding("warn", "env.SLACK_CHANNEL_REPOS", "SLACK_CHANNEL_REPOS is unset; mentions must include a GitHub repository URL or receive an in-thread ask."));
  }
  return findings;
}

function slackSignature(secret, timestamp, rawBody) {
  return `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`;
}

async function postSlackProbe(url, secret, rawBody, contentType, { invalidSignature = false, fetchImpl = fetch } = {}) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = invalidSignature ? "v0=00" : slackSignature(secret, timestamp, rawBody);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    return await fetchImpl(url, {
      method: "POST",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "content-type": contentType,
        "x-slack-request-timestamp": timestamp,
        "x-slack-signature": signature,
      },
      body: rawBody,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function responseSummary(response) {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  let json = null;
  if (contentType.includes("json")) {
    try { json = JSON.parse(text); } catch { /* summarized as non-JSON below */ }
  }
  return { status: response.status, contentType, json, text };
}

function endpointFailure(id, detail) {
  return finding("error", id, detail);
}

export async function validateWorkerEndpoints({ baseUrl, signingSecret, fetchImpl = fetch }) {
  const findings = [];
  const origin = new URL(baseUrl).origin;
  try {
    for (const [name, path] of Object.entries(ENDPOINTS)) {
      const response = await postSlackProbe(`${origin}${path}`, signingSecret, "{}", "application/json", { invalidSignature: true, fetchImpl });
      const summary = await responseSummary(response);
      if (summary.status === 401 && summary.json?.error === "Invalid Slack signature.") {
        findings.push(finding("ok", `worker.${name}.negative`, `${path} rejects an invalid Slack signature with 401.`));
      } else if (summary.status === 503) {
        findings.push(finding("error", `worker.${name}.negative`, `${path} reports signing verification unavailable (503); the deployed Worker is missing SLACK_SIGNING_SECRET.`));
      } else if ([301, 302, 303, 307, 308].includes(summary.status) || summary.status === 403) {
        findings.push(endpointFailure(`worker.${name}.negative`, `${path} returned ${summary.status}; Cloudflare Access or another proxy appears to intercept Slack before the Worker.`));
      } else {
        findings.push(endpointFailure(`worker.${name}.negative`, `${path} returned ${summary.status} for an invalid signature; expected exactly 401 with Invalid Slack signature.`));
      }
    }

    const challenge = `shiba-check-${randomBytes(12).toString("hex")}`;
    const verificationBody = JSON.stringify({ type: "url_verification", challenge });
    const events = await responseSummary(await postSlackProbe(`${origin}${ENDPOINTS.events}`, signingSecret, verificationBody, "application/json", { fetchImpl }));
    if (events.status === 200 && events.json?.challenge === challenge) {
      findings.push(finding("ok", "worker.events.positive", "Signed url_verification returned the exact challenge."));
    } else if (events.status === 401) {
      findings.push(endpointFailure("worker.events.positive", "Signed url_verification was rejected; local SLACK_SIGNING_SECRET does not match the deployed secret."));
    } else {
      findings.push(endpointFailure("worker.events.positive", `Signed url_verification returned ${events.status}, not an exact challenge echo.`));
    }

    const commandBody = new URLSearchParams({ command: "/not-shiba", team_id: "TVALIDATION", api_app_id: "AVALIDATION" }).toString();
    const command = await responseSummary(await postSlackProbe(`${origin}${ENDPOINTS.command}`, signingSecret, commandBody, "application/x-www-form-urlencoded", { fetchImpl }));
    if (command.status === 400 && command.json?.error === "Unknown command.") {
      findings.push(finding("ok", "worker.command.positive", "Signed slash-command probe reached the deployment command parser and stopped before queueing."));
    } else {
      findings.push(endpointFailure("worker.command.positive", `Signed slash-command probe returned ${command.status}; expected 400 Unknown command without side effects.`));
    }

    const interactBody = new URLSearchParams({ payload: "{}" }).toString();
    const interact = await responseSummary(await postSlackProbe(`${origin}${ENDPOINTS.interact}`, signingSecret, interactBody, "application/x-www-form-urlencoded", { fetchImpl }));
    if (interact.status === 400) {
      findings.push(finding("ok", "worker.interact.positive", "Signed malformed interaction probe reached the deployment interaction parser and stopped before approval handling."));
    } else {
      findings.push(endpointFailure("worker.interact.positive", `Signed malformed interaction probe returned ${interact.status}; expected a 400 parser refusal without side effects.`));
    }
  } catch (error) {
    findings.push(endpointFailure("worker.network", `Endpoint checks could not complete: ${error instanceof Error ? error.message : String(error)}`));
  }
  return findings;
}

export function summarizeSlackAuthTest(payload, scopeHeader = "") {
  const findings = [];
  if (payload?.ok !== true) {
    findings.push(finding("error", "slack.auth_test", `Slack auth.test failed${payload?.error ? `: ${payload.error}` : "."}`));
    return findings;
  }
  const identity = [payload.team_id, payload.user_id, payload.bot_id, payload.app_id].filter(Boolean).join(", ");
  findings.push(finding("ok", "slack.auth_test", `Slack auth.test succeeded${identity ? ` (${identity})` : ""}.`));
  const granted = scopeHeader.split(",").map((scope) => scope.trim()).filter(Boolean);
  if (!granted.length) {
    findings.push(finding("warn", "slack.scopes.unknown", "Slack did not return x-oauth-scopes; installed scopes are unknown rather than absent."));
    return findings;
  }
  const missingCore = CORE_BOT_SCOPES.filter((scope) => !granted.includes(scope));
  if (missingCore.length) findings.push(finding("error", "slack.scopes.core", `Installed token is missing core scopes: ${missingCore.join(", ")}. Reinstall the app after updating scopes.`));
  else findings.push(finding("ok", "slack.scopes.core", "Installed token carries the core bot scopes."));
  const missingOptional = OPTIONAL_BOT_SCOPES.filter((scope) => !granted.includes(scope));
  if (missingOptional.length) findings.push(finding("warn", "slack.scopes.optional", `Installed token is missing optional scopes: ${missingOptional.join(", ")}.`));
  return findings;
}

export async function validateSlackInstallation({ botToken, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetchImpl("https://slack.com/api/auth.test", {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: { authorization: `Bearer ${botToken}`, "content-type": "application/x-www-form-urlencoded" },
      body: "",
    });
    let payload = null;
    try { payload = await response.json(); } catch { /* handled below */ }
    if (!response.ok && !payload) return [finding("error", "slack.auth_test", `Slack auth.test returned HTTP ${response.status} without a JSON response.`)] ;
    return summarizeSlackAuthTest(payload, response.headers.get("x-oauth-scopes") ?? "");
  } catch (error) {
    return [finding("error", "slack.auth_test", `Slack auth.test could not complete: ${error instanceof Error ? error.message : String(error)}`)] ;
  } finally {
    clearTimeout(timer);
  }
}

export function hasErrors(findings) {
  return findings.some((row) => row.severity === "error");
}

function printFindings(findings) {
  const icon = { ok: "✓", warn: "!", error: "✗" };
  for (const row of findings) console.log(`${icon[row.severity] ?? "?"} ${row.message}`);
}

function parseArgs(argv) {
  const args = { manifest: "slack-app-manifest.yaml", operatorEnvFile: ".env", baseUrl: null, checkInstall: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--manifest") args.manifest = argv[++index];
    else if (arg === "--operator-env") args.operatorEnvFile = argv[++index];
    else if (arg === "--base-url") args.baseUrl = argv[++index];
    else if (arg === "--check-install") args.checkInstall = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage: node scripts/check-slack-setup.mjs [--manifest PATH] [--operator-env PATH] [--base-url https://worker.example] [--check-install] [--json]\n\nSafe checks only. --base-url sends signed no-op/malformed probes; --check-install calls Slack auth.test. Neither posts messages nor starts runs.`);
    return;
  }
  const env = loadOperatorEnv({ operatorEnvFile: args.operatorEnvFile });
  const preflight = [];
  let expectedBaseUrl = null;
  if (args.baseUrl) {
    try {
      const parsed = new URL(args.baseUrl);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("base URL must be credentialless HTTPS");
      expectedBaseUrl = parsed.origin;
    } catch {
      preflight.push(finding("error", "worker.base_url", "--base-url must be a valid credentialless HTTPS Worker URL."));
    }
  }
  const manifestText = readFileSync(args.manifest, "utf8");
  const manifest = validateManifest(manifestText, { expectedBaseUrl, templateAllowed: !args.baseUrl });
  const findings = [...preflight, ...manifest.findings, ...validateEnvironment(env)];

  if (args.baseUrl && expectedBaseUrl) {
    if (!env.SLACK_SIGNING_SECRET?.trim()) {
      findings.push(finding("error", "worker.signing_secret.local", "Cannot run signed endpoint probes without local SLACK_SIGNING_SECRET."));
    } else {
      findings.push(...await validateWorkerEndpoints({ baseUrl: expectedBaseUrl, signingSecret: env.SLACK_SIGNING_SECRET.trim() }));
    }
  }
  if (args.checkInstall) {
    if (!env.SLACK_BOT_TOKEN?.trim()) findings.push(finding("error", "slack.bot_token.local", "Cannot verify installation without local SLACK_BOT_TOKEN."));
    else findings.push(...await validateSlackInstallation({ botToken: env.SLACK_BOT_TOKEN.trim() }));
  }

  const limitations = [
    "This does not prove Slack delivered a real mention, slash command, approval card, file attachment, or non-approver click outcome.",
    "auth.test proves the bot token authenticates; it does not prove channel membership, channel→repo routing, approver identity, or end-to-end run behavior.",
    "Endpoint probes are intentionally no-op/malformed signed requests and must not queue work or post messages.",
  ];
  const report = { ok: !hasErrors(findings), findings, limitations };
  if (args.json) {
    const serialized = JSON.stringify(report, null, 2);
    for (const name of redactedEnvNames) {
      const value = env[name];
      if (value && serialized.includes(value)) throw new Error(`${name} would be exposed in output`);
    }
    console.log(serialized);
  } else {
    console.log("Slack setup validation");
    printFindings(findings);
    console.log(`\nResult: ${report.ok ? "PASS" : "FAIL"} for static/safe operator checks.`);
    console.log("Truthful limitations:");
    for (const limitation of limitations) console.log(`- ${limitation}`);
  }
  if (!report.ok) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
