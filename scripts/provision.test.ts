import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import ts from "typescript";
import { CloudflareApi } from "../apps/installer/src/cloudflare.ts";
import { adoptMigrationHistory, assertPreviewWorkerSafe, describeStage, destroyPreview, ensureAccess, ensureStage, liveSecretNames, readLiveWorker, readStage } from "./provision.ts";
import { stageNames, type WranglerConfig } from "./stage-config.ts";

const account = "a".repeat(32), stage = "pr-277" as const;
const text = readFileSync(new URL("../apps/backend/wrangler.jsonc", import.meta.url), "utf8");
const base = ts.parseConfigFileTextToJson("wrangler.jsonc", text).config as WranglerConfig;
type Row = Record<string, any>;

/** An account in memory that answers the same REST paths as Cloudflare. */
function fakeCloudflare() {
  let next = 0;
  const id = () => `id-${++next}`;
  const state = {
    kv: [] as Row[], d1: [] as Row[], r2: new Map<string, { rules: Row[]; objects: string[] }>(), queues: [] as Row[],
    vectorize: new Map<string, Row[]>(), workers: new Map<string, { bindings: Row[]; schedules: Row[]; domains: Row[] }>(),
    containers: [] as Row[], workflows: [] as string[], access: [] as Row[], namespaces: [] as Row[],
    sql: new Map<string, DatabaseSync>(), writes: [] as string[],
  };
  const drop = (rows: Row[], key: string, value: string) => { const index = rows.findIndex((row) => row[key] === value); if (index >= 0) rows.splice(index, 1); return index >= 0 ? {} : null; };
  const routes: Array<[string, RegExp, (match: string[], body: Row, query: URLSearchParams) => unknown]> = [
    ["GET", /^\/storage\/kv\/namespaces$/, () => state.kv],
    ["POST", /^\/storage\/kv\/namespaces$/, (_, body) => { const row = { id: id(), title: body.title }; state.kv.push(row); return row; }],
    ["DELETE", /^\/storage\/kv\/namespaces\/(.+)$/, ([key]) => drop(state.kv, "id", key!)],
    ["GET", /^\/d1\/database$/, () => state.d1],
    ["POST", /^\/d1\/database$/, (_, body) => { const row = { uuid: id(), name: body.name }; state.d1.push(row); state.sql.set(row.uuid, new DatabaseSync(":memory:")); return row; }],
    ["POST", /^\/d1\/database\/([^/]+)\/query$/, ([key], body) => [{ results: state.sql.get(key!)!.prepare(body.sql).all(...body.params) }]],
    ["DELETE", /^\/d1\/database\/(.+)$/, ([key]) => drop(state.d1, "uuid", key!)],
    ["GET", /^\/r2\/buckets$/, () => ({ buckets: [...state.r2.keys()].map((name) => ({ name })) })],
    ["POST", /^\/r2\/buckets$/, (_, body) => { state.r2.set(body.name, { rules: [], objects: [] }); return {}; }],
    ["GET", /^\/r2\/buckets\/([^/]+)\/lifecycle$/, ([name]) => ({ rules: state.r2.get(name!)!.rules })],
    ["PUT", /^\/r2\/buckets\/([^/]+)\/lifecycle$/, ([name], body) => { state.r2.get(name!)!.rules = body.rules; return {}; }],
    ["GET", /^\/r2\/buckets\/([^/]+)\/objects$/, ([name]) => state.r2.get(name!)!.objects.slice(0, 100).map((key) => ({ key }))],
    ["DELETE", /^\/r2\/buckets\/([^/]+)\/objects\/(.+)$/, ([name, key]) => { const bucket = state.r2.get(name!)!; bucket.objects = bucket.objects.filter((row) => row !== decodeURIComponent(key!)); return {}; }],
    ["DELETE", /^\/r2\/buckets\/([^/]+)$/, ([name]) => { if (state.r2.get(name!)?.objects.length) throw new Error("bucket is not empty"); return state.r2.delete(name!) ? {} : null; }],
    ["GET", /^\/queues$/, () => state.queues],
    ["POST", /^\/queues$/, (_, body) => { const row = { queue_id: id(), queue_name: body.queue_name, consumers: [] }; state.queues.push(row); return row; }],
    ["GET", /^\/queues\/([^/]+)\/consumers$/, ([key]) => state.queues.find((row) => row.queue_id === key)!.consumers],
    ["DELETE", /^\/queues\/([^/]+)\/consumers\/(.+)$/, ([key, consumer]) => drop(state.queues.find((row) => row.queue_id === key)!.consumers, "consumer_id", consumer!)],
    ["DELETE", /^\/queues\/([^/]+)$/, ([key]) => drop(state.queues, "queue_id", key!)],
    ["GET", /^\/vectorize\/v2\/indexes\/([^/]+)$/, ([name]) => (state.vectorize.has(name!) ? { name } : null)],
    ["POST", /^\/vectorize\/v2\/indexes$/, (_, body) => { state.vectorize.set(body.name, []); return {}; }],
    ["GET", /^\/vectorize\/v2\/indexes\/([^/]+)\/metadata_index\/list$/, ([name]) => ({ metadataIndexes: state.vectorize.get(name!) })],
    ["POST", /^\/vectorize\/v2\/indexes\/([^/]+)\/metadata_index\/create$/, ([name], body) => { state.vectorize.get(name!)!.push(body); return {}; }],
    ["DELETE", /^\/vectorize\/v2\/indexes\/(.+)$/, ([name]) => (state.vectorize.delete(name!) ? {} : null)],
    ["GET", /^\/workers\/durable_objects\/namespaces$/, () => state.namespaces],
    ["GET", /^\/workers\/services\/(.+)$/, ([name]) => (state.workers.has(name!) ? { id: name } : null)],
    ["GET", /^\/workers\/scripts\/([^/]+)\/settings$/, ([name]) => ({ bindings: state.workers.get(name!)!.bindings })],
    ["GET", /^\/workers\/scripts\/([^/]+)\/schedules$/, ([name]) => ({ schedules: state.workers.get(name!)!.schedules })],
    ["GET", /^\/workers\/domains$/, (_, __, query) => state.workers.get(query.get("service")!)!.domains],
    ["DELETE", /^\/workers\/scripts\/(.+)$/, ([name]) => {
      if (state.queues.some((row) => row.consumers.some((consumer: Row) => consumer.script === name))) throw new Error("the Worker consumes a queue");
      return state.workers.delete(name!) ? {} : null;
    }],
    ["GET", /^\/containers\/applications$/, () => state.containers],
    ["DELETE", /^\/containers\/applications\/(.+)$/, ([key]) => drop(state.containers, "id", key!)],
    ["DELETE", /^\/workflows\/(.+)$/, ([name]) => { const index = state.workflows.indexOf(name!); if (index < 0) return null; state.workflows.splice(index, 1); return {}; }],
    ["GET", /^\/access\/apps$/, () => state.access],
    ["POST", /^\/access\/apps$/, (_, body) => { const row = { ...body, id: id(), aud: `aud-${next}`, policies: body.policies.map((policy: Row) => ({ ...policy, id: id() })) }; state.access.push(row); return row; }],
    ["PUT", /^\/access\/apps\/(.+)$/, ([key], body) => {
      // Like Cloudflare, PUT replaces the application, and only its id and audience stay.
      const index = state.access.findIndex((row) => row.id === key), { id: appId, aud } = state.access[index]!;
      return state.access[index] = { ...body, id: appId, aud };
    }],
  ];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? "GET";
    const path = url.pathname.replace(`/client/v4/accounts/${account}`, "");
    if (method !== "GET") state.writes.push(`${method} ${path}`);
    for (const [verb, pattern, answer] of routes) {
      const match = pattern.exec(path);
      if (verb !== method || !match) continue;
      const result = answer(match.slice(1), init?.body ? JSON.parse(String(init.body)) : {}, url.searchParams);
      return result === null ? Response.json({ success: false, errors: [{ code: 404, message: "not found" }] }, { status: 404 }) : Response.json({ success: true, result });
    }
    throw new Error(`Unexpected Cloudflare request: ${method} ${path}`);
  };
  return { state, api: new CloudflareApi({ baseUrl: "https://api.cloudflare.com/client/v4", getAccessToken: async () => "token", fetchImpl }) };
}

test("a first deploy creates every resource, and the next one changes nothing", async () => {
  const { api, state } = fakeCloudflare(), names = stageNames(base, "live");
  const empty = await readStage(api, account, names);
  assert.deepEqual(describeStage(names, empty).keep, []);
  const ids = await ensureStage(api, account, names, empty);
  assert.deepEqual(state.kv, [{ id: ids.kv, title: "shiba-agent-tokens" }]);
  assert.equal(state.d1[0]!.name, "shiba-audit");
  assert.deepEqual([...state.r2.keys()].sort(), ["shiba-artifacts", "shiba-attachments", "shiba-files"]);
  assert.deepEqual(state.r2.get("shiba-artifacts")!.rules.map((rule) => [rule.id, rule.conditions.prefix]), [["expire-run-archives", "run-archives/"]]);
  assert.deepEqual(state.vectorize.get("shiba-memory"), [{ propertyName: "agent", indexType: "string" }]);
  assert.deepEqual(state.vectorize.get("shiba-context"), [{ propertyName: "workspace", indexType: "string" }, { propertyName: "kind", indexType: "string" }]);
  assert.equal(state.queues.length, 8);

  state.writes.length = 0;
  assert.deepEqual(await ensureStage(api, account, names, await readStage(api, account, names)), ids);
  assert.deepEqual(state.writes, []);
});

test("the archive rule keeps the lifecycle rules of the operator", async () => {
  const { api, state } = fakeCloudflare(), names = stageNames(base, "live");
  state.r2.set("shiba-artifacts", { rules: [{ id: "mine" }], objects: [] });
  await ensureStage(api, account, names, await readStage(api, account, names));
  assert.deepEqual(state.r2.get("shiba-artifacts")!.rules.map((rule) => rule.id), ["mine", "expire-run-archives"]);
});

test("Access applications cover the host and machine paths, and an update keeps the audience", async () => {
  const { api, state } = fakeCloudflare();
  const target = { worker: "shiba-ai-coworker", host: "shiba.example.com" };
  const aud = await ensureAccess(api, account, { ...target, emails: ["a@example.com"] });
  const app = (name: string) => state.access.find((row) => row.name === name)!;
  assert.deepEqual(app("shiba-ai-coworker").destinations, [{ type: "public", uri: "shiba.example.com" }]);
  const machine = app("shiba-ai-coworker-machine-callers");
  assert.equal(machine.policies[0].decision, "bypass");
  assert.ok(machine.destinations.some((row: Row) => row.uri === "shiba.example.com/api/slack/events"));

  app("shiba-ai-coworker").allowed_idps = ["my-idp"];
  const policy = app("shiba-ai-coworker").policies[0].id;
  assert.equal(await ensureAccess(api, account, { ...target, emails: ["b@example.com"] }), aud);
  assert.equal(state.access.length, 2);
  assert.deepEqual(app("shiba-ai-coworker").policies, [{ id: policy, name: "owners", decision: "allow", include: [{ email: { email: "b@example.com" } }], precedence: 1 }]);
  assert.deepEqual(app("shiba-ai-coworker").allowed_idps, ["my-idp"]);
});

test("an Access update keeps the rules of the operator, and an unchanged list writes nothing", async () => {
  const { api, state } = fakeCloudflare();
  const target = { worker: "shiba-ai-coworker", host: "shiba.example.com" };
  await ensureAccess(api, account, { ...target, emails: ["a@example.com"] });
  const app = () => state.access.find((row) => row.name === "shiba-ai-coworker")!;
  const mfa = [{ auth_method: { auth_method: "mfa" } }], deny = { id: "deny-1", name: "blocked", decision: "deny", include: [{ geo: { country_code: "XX" } }], precedence: 2 };
  Object.assign(app(), { session_duration: "1h" });
  app().policies[0].require = mfa;
  app().policies.push(deny, { id: "shared-1", name: "shared", decision: "allow", include: [], precedence: 3, reusable: true });

  state.writes.length = 0;
  await ensureAccess(api, account, { ...target, emails: ["a@example.com"] });
  assert.deepEqual(state.writes, []);

  await ensureAccess(api, account, { ...target, emails: ["b@example.com"] });
  assert.equal(state.writes.length, 1);
  assert.equal(app().session_duration, "1h");
  assert.deepEqual(app().policies[0].require, mfa);
  assert.deepEqual(app().policies[0].include, [{ email: { email: "b@example.com" } }]);
  assert.deepEqual(app().policies.slice(1), [deny, { id: "shared-1", precedence: 3 }]);
});

test("a deployed Worker keeps its own KV namespace, container name and secrets", async () => {
  const { api, state } = fakeCloudflare(), names = stageNames(base, "live");
  assert.deepEqual(await liveSecretNames(api, account, names.worker), []);
  state.workers.set(names.worker, { schedules: [], domains: [], bindings: [
    { type: "kv_namespace", name: "AGENT_TOKENS", namespace_id: "manual-kv" },
    { type: "plain_text", name: "MEMORY_ENABLED", text: "true" },
    { type: "secret_text", name: "MODEL_CREDENTIAL_KEY" },
  ] });
  state.namespaces.push({ id: "other", script: "another-worker", class: "Sandbox" }, { id: "sandbox-1", script: names.worker, class: "Sandbox" });
  state.containers.push({ id: "other", name: "not-mine", durable_objects: { namespace_id: "other" } }, { id: "sandbox-1", name: "shiba-ai-coworker-sandbox", durable_objects: { namespace_id: "sandbox-1" } });
  const { sandboxNamespace } = await readStage(api, account, names);
  assert.deepEqual(await readLiveWorker(api, account, names.worker, { kvBinding: "AGENT_TOKENS", sandboxNamespace }), {
    secrets: ["MODEL_CREDENTIAL_KEY"], kv: "manual-kv", container: "shiba-ai-coworker-sandbox",
  });
  assert.deepEqual(await liveSecretNames(api, account, names.worker), ["MODEL_CREDENTIAL_KEY"]);
});

test("an install made with Alchemy keeps its migration history", async () => {
  const { api, state } = fakeCloudflare();
  const { uuid } = await api.createD1Database(account, "shiba-audit");
  const files = ["0001_a.sql", "0002_b.sql", "0003_c.sql"];
  assert.deepEqual(await adoptMigrationHistory(api, account, uuid, files), []);
  const sql = state.sql.get(uuid)!;
  sql.exec("CREATE TABLE __alchemy_migrations (id INTEGER PRIMARY KEY, hash text NOT NULL, created_at numeric, name text, applied_at TEXT)");
  sql.exec("INSERT INTO __alchemy_migrations (hash, name) VALUES ('x', '0001_a.sql'), ('y', '0002_b'), ('z', '9999_unknown.sql')");
  assert.deepEqual(await adoptMigrationHistory(api, account, uuid, files), ["0001_a.sql", "0002_b.sql"]);
  assert.deepEqual(await adoptMigrationHistory(api, account, uuid, files), []);
  assert.deepEqual(sql.prepare("SELECT name FROM d1_migrations ORDER BY id").all().map((row) => row.name), ["0001_a.sql", "0002_b.sql"]);
});

test("an existing preview Worker with live access is refused", async () => {
  const { api, state } = fakeCloudflare();
  const safe = { bindings: [{ type: "secret_text", name: "BETTER_AUTH_SECRET" }], schedules: [], domains: [] };
  state.workers.set("w", safe);
  await assertPreviewWorkerSafe(api, account, "w");
  for (const change of [
    { bindings: [{ type: "secret_text", name: "GITHUB_TOKEN" }] }, { schedules: [{ cron: "* * * * *" }] }, { domains: [{ hostname: "app.example.com" }] },
  ]) {
    state.workers.set("w", { ...safe, ...change });
    await assert.rejects(assertPreviewWorkerSafe(api, account, "w"), assert.AssertionError);
  }
});

test("destroying a preview deletes only that preview, and a repeat is safe", async () => {
  const { api, state } = fakeCloudflare();
  for (const name of ["live", stage] as const) {
    const names = stageNames(base, name);
    await ensureStage(api, account, names, await readStage(api, account, names));
    state.workers.set(names.worker, { bindings: [], schedules: [], domains: [] });
    state.containers.push({ id: `app-${name}`, name: names.container });
    state.workflows.push(...names.workflows);
    state.queues.find((row) => row.queue_name === names.queues[0])!.consumers.push({ consumer_id: `consumer-${name}`, script: names.worker });
    state.r2.get(names.r2[0]!)!.objects.push("folder/file one.txt", ...Array.from({ length: 250 }, (_, index) => `file-${index}`));
  }
  const names = stageNames(base, stage);
  assert.ok((await destroyPreview(api, account, stage, names)).includes(`worker ${names.worker}`));
  assert.deepEqual(describeStage(names, await readStage(api, account, names)).keep, []);
  assert.deepEqual(state.containers, [{ id: "app-live", name: "shiba-ai-coworker-sandbox-do" }]);
  const live = stageNames(base, "live");
  assert.deepEqual(state.workflows, live.workflows);
  assert.deepEqual(describeStage(live, await readStage(api, account, live)).create, []);
  assert.deepEqual(await destroyPreview(api, account, stage, names), []);
});

test("destroy refuses the names of another stage", async () => {
  const { api, state } = fakeCloudflare();
  await assert.rejects(destroyPreview(api, account, "live", stageNames(base, "live")), /Only a preview/);
  await assert.rejects(destroyPreview(api, account, stage, stageNames(base, "live")), /Unscoped target/);
  assert.deepEqual(state.writes, []);
});
