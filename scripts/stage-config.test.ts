import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { assertNotHosted, assertPreviewIsolated, HOSTED_RESOURCE_IDS, stageConfig, stageNames, stageSecrets, type StageConfigInput, type WranglerConfig } from "./stage-config.ts";

const text = readFileSync(new URL("../apps/backend/wrangler.jsonc", import.meta.url), "utf8");
const base = ts.parseConfigFileTextToJson("wrangler.jsonc", text).config as WranglerConfig;
const account = "a".repeat(32), head = "b".repeat(40), stage = "pr-277" as const;
const forbiddenIds = [base.kv_namespaces[0]!.id, base.d1_databases[0]!.database_id];
const ids = { kv: "c".repeat(32), d1: "d".repeat(36) };

const preview = (change: Partial<StageConfigInput> = {}) => stageConfig(base, {
  stage, account, ids, env: {}, previewCommit: head,
  deployment: { workerHost: `shiba-ai-coworker-${stage}.example.workers.dev`, usesWorkersDev: true, deployPhase: "open" }, ...change,
});
const selfHost = (change: Partial<StageConfigInput> = {}) => stageConfig(base, {
  stage: "live", account, ids, env: {},
  deployment: { workerHost: "shiba.example.com", usesWorkersDev: false, deployPhase: "open" }, ...change,
});
const check = (config: WranglerConfig) => assertPreviewIsolated(config, { stage, account, head, forbiddenIds });

test("a preview built from the committed config passes its guard", () => {
  const config = preview({ env: { SLACK_BOT_TOKEN: "live", SLACK_CANVAS_OWNERS: "[1]" } });
  check(config);
  assert.equal(config.vars.SLACK_CANVAS_OWNERS, base.vars.SLACK_CANVAS_OWNERS);
  assert.doesNotMatch(JSON.stringify(config), /app\.tryshiba\.dev"|sibling|SLACK_BOT_TOKEN/);
});

for (const [name, mutate] of [
  ["production Worker", (c) => { c.name = "shiba-ai-coworker"; }],
  ["another account", (c) => { c.account_id = "e".repeat(32); }],
  ["another entrypoint", (c) => { c.main = "src/other.ts"; }],
  ["dogfood database", (c) => { c.d1_databases[0]!.database_name = "shiba-audit-dogfood"; }],
  ["production database id", (c) => { c.d1_databases[0]!.database_id = forbiddenIds[1]!; }],
  ["production KV id", (c) => { c.kv_namespaces[0]!.id = forbiddenIds[0]!; }],
  ["production bucket", (c) => { c.r2_buckets[0]!.bucket_name = "shiba-files"; }],
  ["production index", (c) => { c.vectorize[0]!.index_name = "shiba-memory"; }],
  ["production queue", (c) => { c.queues.producers[0]!.queue = "shiba-ingest"; }],
  ["production dead-letter queue", (c) => { c.queues.consumers[0]!.dead_letter_queue = "shiba-ingest-dlq"; }],
  ["production workflow", (c) => { c.workflows[0]!.name = "shiba-slack-import"; }],
  ["production container", (c) => { c.containers[0].name = "shiba-ai-coworker-sandbox-do"; }],
  ["another Worker's Durable Object", (c) => { (c.durable_objects as { bindings: Array<Record<string, string>> }).bindings[0]!.script_name = "prod"; }],
  ["custom domain", (c) => { c.routes = [{ pattern: "app.example.com", custom_domain: true }]; }],
  ["cron", (c) => { c.triggers = { crons: ["* * * * *"] }; }],
  ["service binding", (c) => { c.services = [{ binding: "S", service: "prod" }]; }],
  ["outbound email", (c) => { c.send_email = [{ name: "SEND_EMAIL" }]; }],
  ["new kind of resource", (c) => { c.hyperdrive = [{ binding: "DB", id: "x" }]; }],
  ["disabled sign-in", (c) => { c.vars.OPEN_DASHBOARD = "1"; }],
  ["wrong commit", (c) => { c.vars.SHIBA_PREVIEW_COMMIT = "f".repeat(40); }],
  ["production hostname", (c) => { c.vars.WORKER_HOSTNAME = "app.tryshiba.dev"; }],
] satisfies Array<[string, (config: WranglerConfig) => void]>) {
  test(`the preview guard refuses: ${name}`, () => {
    const config = structuredClone(preview());
    mutate(config);
    assert.throws(() => check(config), assert.AssertionError);
  });
}

test("a self-host install keeps the resource names and drops every hosted id and route", () => {
  const config = selfHost();
  assert.deepEqual(stageNames(base, "live").r2, base.r2_buckets.map((bucket) => bucket.bucket_name));
  assert.equal(config.name, base.name);
  assert.deepEqual(config.routes, [{ pattern: "shiba.example.com", custom_domain: true }]);
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.triggers, base.triggers);
  assert.deepEqual(config.send_email, base.send_email);
  for (const id of forbiddenIds) assert.ok(!JSON.stringify(config).includes(id));
  assert.ok(!JSON.stringify(config.vars).includes("app.tryshiba.dev"));
  const workersDev = selfHost({ deployment: { workerHost: "shiba-ai-coworker.example.workers.dev", usesWorkersDev: true, deployPhase: "open" } });
  assert.equal(workersDev.workers_dev, true);
  assert.equal(workersDev.routes, undefined);
});

test("a self-host deploy refuses the resources and the hostname of the hosted service", () => {
  const committed = ["wrangler.jsonc", "wrangler.dogfood.jsonc"].flatMap((file) =>
    [...readFileSync(new URL(`../apps/backend/${file}`, import.meta.url), "utf8").matchAll(/"(?:id|database_id)"\s*:\s*"([a-f0-9-]{32,36})"/g)].map((match) => match[1]!));
  assert.deepEqual([...HOSTED_RESOURCE_IDS].sort(), [...new Set(committed)].sort());
  const mine = { host: "shiba.example.com", liveHost: "app.tryshiba.dev", ids: [ids.kv, undefined] };
  assert.doesNotThrow(() => assertNotHosted(mine));
  assert.throws(() => assertNotHosted({ ...mine, host: "app.tryshiba.dev" }), /belongs to the hosted/);
  for (const id of HOSTED_RESOURCE_IDS) assert.throws(() => assertNotHosted({ ...mine, ids: [undefined, id] }), /belongs to the hosted/);
});

test("an install keeps the container name that its Worker already uses", () => {
  const config = selfHost({ containerName: "shiba-ai-coworker-sandbox" });
  assert.equal(config.containers[0].name, "shiba-ai-coworker-sandbox");
  assert.equal(config.exports.Sandbox!.container, "shiba-ai-coworker-sandbox");
});

test("an install and a preview keep the Worker logs and their privacy settings, and find their own place", () => {
  for (const config of [selfHost(), preview()]) {
    assert.deepEqual(config.placement, { mode: "smart" });
    assert.deepEqual(config.observability, { redact_query_string: true, logs: { enabled: true, invocation_logs: false } });
  }
});

test("a second KV namespace or database stops the deploy, because both would get one id", () => {
  assert.throws(() => stageNames({ ...base, kv_namespaces: [...base.kv_namespaces, { binding: "SECOND", id: "x" }] }, "live"), /exactly one KV/);
});

test("operator settings come from the environment", () => {
  const config = selfHost({ env: { AUTOMATIONS_ENABLED: "1", SHIBA_CODEX_SUBSCRIPTION: "0", WORKER_HOSTNAME: "evil.example.com" } });
  assert.equal(config.vars.AUTOMATIONS_ENABLED, "1");
  assert.equal(config.vars.SHIBA_CODEX_SUBSCRIPTION, "0");
  assert.equal(config.vars.WORKER_HOSTNAME, "shiba.example.com");
});

test("an install never sends email as the hosted app", () => {
  assert.equal(selfHost().vars.BETTER_AUTH_VERIFICATION_FROM, "");
  assert.equal(selfHost({ env: { BETTER_AUTH_VERIFICATION_FROM: "no-reply@example.com" } }).vars.BETTER_AUTH_VERIFICATION_FROM, "no-reply@example.com");
});

test("Access is required only together with the audience of the managed application", () => {
  assert.equal(selfHost().vars.REQUIRE_ACCESS, undefined);
  const { vars } = selfHost({ accessAud: "aud" });
  assert.deepEqual([vars.REQUIRE_ACCESS, vars.ACCESS_AUD], ["1", "aud"]);
});

test("only the open phase uploads the real entrypoint", () => {
  for (const deployPhase of ["locked", "access"]) {
    const config = selfHost({ deployment: { workerHost: "shiba.example.com", usesWorkersDev: false, deployPhase } });
    assert.equal(config.main, "src/installer-lock.ts");
    assert.deepEqual(config.queues.consumers, []);
    assert.deepEqual(config.queues.producers, base.queues.producers);
    assert.deepEqual(config.triggers, { crons: [] });
    assert.equal(config.send_email, undefined);
  }
  assert.equal(selfHost().main, "src/index.ts");
  assert.deepEqual(selfHost().queues.consumers, base.queues.consumers);
});

test("the rename tombstone is present only for a Worker that has the old class", () => {
  assert.equal(selfHost().exports.CodingOrchestrator, undefined);
  assert.deepEqual(selfHost({ existingClasses: new Set(["CodingOrchestrator"]) }).exports.CodingOrchestrator, base.exports.CodingOrchestrator);
});

test("a prebuilt sandbox image replaces the Dockerfile build", () => {
  const image = `registry.cloudflare.com/${account}/sandbox@sha256:${"a".repeat(64)}`;
  assert.deepEqual(selfHost({ env: { SANDBOX_IMAGE: image } }).containers[0].images, { sandbox: { image } });
  assert.deepEqual(selfHost().containers[0].images, base.containers[0].images);
});

test("a preview uploads only its four reviewed secrets", () => {
  const env = { BETTER_AUTH_SECRET: "s", SLACK_BOT_TOKEN: "live", GITHUB_TOKEN: "live", UNRELATED: "x" };
  const known = ["BETTER_AUTH_SECRET", "SLACK_BOT_TOKEN", "GITHUB_TOKEN"];
  assert.deepEqual(stageSecrets(env, stage, known), { BETTER_AUTH_SECRET: "s" });
  assert.deepEqual(Object.keys(stageSecrets(env, "live", known)).sort(), ["BETTER_AUTH_SECRET", "GITHUB_TOKEN", "SLACK_BOT_TOKEN"]);
});
