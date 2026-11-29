import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  CORE_BOT_SCOPES,
  OPTIONAL_BOT_SCOPES,
  hasErrors,
  loadOperatorEnv,
  parseDotEnv,
  summarizeSlackAuthTest,
  validateEnvironment,
  validateManifest,
  validateSlackInstallation,
  validateWorkerEndpoints,
} from "./check-slack-setup.mjs";

const manifest = readFileSync(new URL("../slack-app-manifest.yaml", import.meta.url), "utf8");

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("shipped manifest uses the exact Slack endpoint paths and core scopes", () => {
  const result = validateManifest(manifest);
  assert.equal(hasErrors(result.findings), false);
  assert.match(result.urls.events, /\/api\/slack\/events$/);
  assert.match(result.urls.command, /\/api\/slack\/command$/);
  assert.match(result.urls.interact, /\/api\/slack\/interact$/);
  for (const scope of CORE_BOT_SCOPES) assert.ok(result.scopes.includes(scope), scope);
});

test("rendered manifest can be checked against one exact Worker origin", () => {
  const rendered = manifest.replaceAll("YOUR-WORKER.workers.dev", "shiba-example.workers.dev");
  const result = validateManifest(rendered, { expectedBaseUrl: "https://shiba-example.workers.dev", templateAllowed: false });
  assert.equal(hasErrors(result.findings), false);
  assert.equal(result.findings.some((row) => row.id.endsWith(".placeholder")), false);
});

test("wrong endpoint path and unresolved placeholder fail closed for an operator manifest", () => {
  const changed = manifest.replace("https://YOUR-WORKER.workers.dev/api/slack/events", "https://YOUR-WORKER.workers.dev/slack/events");
  const result = validateManifest(changed, { expectedBaseUrl: "https://shiba-example.workers.dev", templateAllowed: false });
  assert.equal(hasErrors(result.findings), true);
  assert.ok(result.findings.some((row) => row.id === "manifest.events.path" && row.severity === "error"));
  assert.ok(result.findings.some((row) => row.id === "manifest.events.placeholder" && row.severity === "error"));
});

test("dotenv loading keeps process environment authoritative and validation redacts values", () => {
  const parsed = parseDotEnv('SLACK_SIGNING_SECRET=file-secret\nSLACK_BOT_TOKEN="xoxb-file"\n');
  assert.deepEqual(parsed, { SLACK_SIGNING_SECRET: "file-secret", SLACK_BOT_TOKEN: "xoxb-file" });
  const findings = validateEnvironment({
    SLACK_SIGNING_SECRET: "super-private-signing-secret",
    SLACK_BOT_TOKEN: "xoxb-super-private-token",
    SLACK_APPROVERS: "U123ABC,W456DEF",
    SLACK_CHANNEL_REPOS: JSON.stringify({ C123ABC: "https://github.com/opentoolsorg/shiba" }),
  });
  assert.equal(hasErrors(findings), false);
  const serialized = JSON.stringify(findings);
  assert.equal(serialized.includes("super-private-signing-secret"), false);
  assert.equal(serialized.includes("xoxb-super-private-token"), false);
  const malformed = validateEnvironment({
    SLACK_SIGNING_SECRET: "x", SLACK_BOT_TOKEN: "xoxb-x",
    SLACK_CHANNEL_REPOS: JSON.stringify({ C123ABC: "https://github.com/opentoolsorg/shiba/wiki" }),
  });
  assert.ok(malformed.some((row) => row.id === "env.SLACK_CHANNEL_REPOS.shape" && row.severity === "error"));
});

test("CLI JSON output passes a complete static fixture without exposing secrets", () => {
  const script = fileURLToPath(new URL("./check-slack-setup.mjs", import.meta.url));
  const signingSecret = "cli-private-signing-secret";
  const botToken = "xoxb-cli-private-token";
  const result = spawnSync(process.execPath, [script, "--operator-env", "/tmp/definitely-missing-shiba-env", "--json"], {
    encoding: "utf8",
    env: {
      ...process.env,
      SLACK_SIGNING_SECRET: signingSecret,
      SLACK_BOT_TOKEN: botToken,
      SLACK_APPROVERS: "U123ABC",
      SLACK_CHANNEL_REPOS: JSON.stringify({ C123ABC: "https://github.com/opentoolsorg/shiba" }),
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(result.stdout.includes(signingSecret), false);
  assert.equal(result.stdout.includes(botToken), false);
});

test("operator env files are optional and process env wins", () => {
  const env = loadOperatorEnv({ operatorEnvFile: "/tmp/definitely-missing-shiba-env", env: { SLACK_BOT_TOKEN: "process-wins" } });
  assert.equal(env.SLACK_BOT_TOKEN, "process-wins");
});

test("safe endpoint probes validate signatures and exact parsers without side effects", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: String(init.body) });
    const invalid = init.headers["x-slack-signature"] === "v0=00";
    if (invalid) return jsonResponse(401, { error: "Invalid Slack signature." });
    const expected = `v0=${createHmac("sha256", "test-signing-secret").update(`v0:${init.headers["x-slack-request-timestamp"]}:${init.body}`).digest("hex")}`;
    if (init.headers["x-slack-signature"] !== expected) return jsonResponse(401, { error: "Invalid Slack signature." });
    if (url.endsWith("/api/slack/events")) {
      const payload = JSON.parse(String(init.body));
      return jsonResponse(200, { challenge: payload.challenge });
    }
    if (url.endsWith("/api/slack/command")) return jsonResponse(400, { error: "Unknown command." });
    if (url.endsWith("/api/slack/interact")) return jsonResponse(400, { error: "Invalid interaction payload." });
    return jsonResponse(404, {});
  };
  const findings = await validateWorkerEndpoints({ baseUrl: "https://shiba-example.workers.dev", signingSecret: "test-signing-secret", fetchImpl });
  assert.equal(hasErrors(findings), false);
  assert.equal(calls.length, 6);
  assert.deepEqual(calls.slice(0, 3).map((call) => call.init.headers["x-slack-signature"]), ["v0=00", "v0=00", "v0=00"]);
  assert.ok(calls.slice(3).every((call) => call.init.headers["x-slack-signature"].startsWith("v0=") && call.init.headers["x-slack-signature"] !== "v0=00"));
  assert.equal(calls.some((call) => call.body.includes("super-private")), false);
});

test("Access interception is reported as endpoint misconfiguration", async () => {
  const fetchImpl = async () => new Response("access login", { status: 302, headers: { location: "https://example.cloudflareaccess.com" } });
  const findings = await validateWorkerEndpoints({ baseUrl: "https://shiba-example.workers.dev", signingSecret: "test-signing-secret", fetchImpl });
  assert.equal(hasErrors(findings), true);
  assert.ok(findings.some((row) => row.message.includes("intercept Slack")));
});

test("installation verification uses the fixed Slack auth.test endpoint without printing the token", async () => {
  const botToken = "xoxb-fixed-endpoint-private-token";
  const calls = [];
  const findings = await validateSlackInstallation({
    botToken,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true, team_id: "T123", app_id: "A123" }), {
        status: 200,
        headers: { "content-type": "application/json", "x-oauth-scopes": [...CORE_BOT_SCOPES, ...OPTIONAL_BOT_SCOPES].join(",") },
      });
    },
  });
  assert.equal(hasErrors(findings), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://slack.com/api/auth.test");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${botToken}`);
  assert.equal(JSON.stringify(findings).includes(botToken), false);
});

test("auth.test summary verifies installation identity and scopes truthfully", () => {
  const allScopes = [...CORE_BOT_SCOPES, ...OPTIONAL_BOT_SCOPES].join(",");
  const ok = summarizeSlackAuthTest({ ok: true, team_id: "T123", user_id: "U123", bot_id: "B123", app_id: "A123" }, allScopes);
  assert.equal(hasErrors(ok), false);
  const missing = summarizeSlackAuthTest({ ok: true, team_id: "T123" }, "chat:write");
  assert.equal(hasErrors(missing), true);
  assert.ok(missing.some((row) => row.message.includes("Reinstall the app")));
  const unknown = summarizeSlackAuthTest({ ok: true, team_id: "T123" }, "");
  assert.ok(unknown.some((row) => row.severity === "warn" && row.message.includes("unknown rather than absent")));
});


test("manifest validation requires the registered command, events, interactivity, and bot scopes", () => {
  const broken = manifest
    .replace("command: /shiba", "command: /renamed")
    .replace("      - app_mention\n", "")
    .replace("is_enabled: true", "is_enabled: false");
  const result = validateManifest(broken);
  assert.equal(hasErrors(result.findings), true);
  for (const id of ["manifest.command.name", "manifest.events.app_mention", "manifest.interactivity.enabled"]) {
    assert.ok(result.findings.some((row) => row.id === id && row.severity === "error"), id);
  }
  const userOnly = manifest.replace("    bot:\n", "    user:\n");
  const userResult = validateManifest(userOnly);
  assert.ok(userResult.findings.some((row) => row.id === "manifest.scopes.core" && row.severity === "error"));
});

test("dotenv and yaml parsing accept deployment-compatible spacing, comments, and quotes", () => {
  const parsed = parseDotEnv('SLACK_SIGNING_SECRET = file-secret # comment\nSLACK_BOT_TOKEN="xoxb file"\n');
  assert.equal(parsed.SLACK_SIGNING_SECRET, "file-secret");
  assert.equal(parsed.SLACK_BOT_TOKEN, "xoxb file");
  const quoted = manifest.replace("url: https://YOUR-WORKER.workers.dev/api/slack/events", 'url: "https://YOUR-WORKER.workers.dev/api/slack/events" # events');
  assert.equal(hasErrors(validateManifest(quoted).findings), false);
});
