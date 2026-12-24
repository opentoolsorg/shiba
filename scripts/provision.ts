/**
 * Creates, reads and deletes the account resources of one stage through the
 * Cloudflare API. Every step finds a resource by its exact name first, so a
 * repeated or interrupted deploy converges on the same result.
 */
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import type { CloudflareApi } from "../apps/installer/src/cloudflare.ts";
import { ACCESS_BYPASS_PATHS, isPreviewStage, PREVIEW_SECRETS, type StageNames } from "./stage-config.ts";

type Row = Record<string, unknown>;
export type StageInventory = Awaited<ReturnType<typeof readStage>>;

/** Reads which resources of the stage exist. Changes nothing. */
export async function readStage(api: CloudflareApi, account: string, names: StageNames) {
  const [kv, d1, r2, queues, namespaces, worker, ...indexes] = await Promise.all([
    api.listKvNamespaces(account),
    api.listAll(`/accounts/${account}/d1/database`, { name: names.d1 }),
    api.listR2Buckets(account),
    api.listQueues(account),
    api.listAll(`/accounts/${account}/workers/durable_objects/namespaces`),
    api.getWorkerService(account, names.worker),
    ...names.vectorize.map((name) => api.getVectorizeIndex(account, name)),
  ]);
  const queueIds = new Map<string, string>(queues.map((row: Row) => [String(row.queue_name), String(row.queue_id)]));
  return {
    worker: worker !== null,
    kv: kv.find((row: Row) => row.title === names.kv)?.id as string | undefined,
    d1: d1.find((row: Row) => row.name === names.d1)?.uuid as string | undefined,
    r2: new Set(names.r2.filter((name) => r2.some((row: Row) => row.name === name))),
    vectorize: new Set(names.vectorize.filter((_, index) => indexes[index] !== null)),
    queues: new Map(names.queues.flatMap((name) => (queueIds.has(name) ? [[name, queueIds.get(name)!] as const] : []))),
    classes: new Set(namespaces.filter((row: Row) => row.script === names.worker).map((row: Row) => String(row.class))),
    sandboxNamespace: namespaces.find((row: Row) => row.script === names.worker && row.class === "Sandbox")?.id as string | undefined,
  };
}

const bindingsOf = async (api: CloudflareApi, account: string, worker: string): Promise<Row[]> =>
  (await api.request("GET", `/accounts/${account}/workers/scripts/${worker}/settings`))?.bindings ?? [];

/** Names of the secrets on a deployed Worker. Cloudflare never returns their values. */
export async function liveSecretNames(api: CloudflareApi, account: string, worker: string): Promise<string[]> {
  if (await api.getWorkerService(account, worker) === null) return [];
  return (await bindingsOf(api, account, worker)).filter((row) => row.type === "secret_text").map((row) => String(row.name));
}

/**
 * Reads what a deployed self-host Worker really uses. A manual install can have
 * another KV title, and an install from before December 2026 another container name.
 */
export async function readLiveWorker(api: CloudflareApi, account: string, worker: string, { kvBinding, sandboxNamespace }: {
  kvBinding: string; sandboxNamespace?: string;
}) {
  const bindings = await bindingsOf(api, account, worker);
  const applications: Row[] = sandboxNamespace ? await api.listAll(`/accounts/${account}/containers/applications`) : [];
  const attached = applications.find((row) => (row.durable_objects as Row | undefined)?.namespace_id === sandboxNamespace);
  return {
    secrets: bindings.filter((row) => row.type === "secret_text").map((row) => String(row.name)),
    kv: bindings.find((row) => row.type === "kv_namespace" && row.name === kvBinding)?.namespace_id as string | undefined,
    container: attached?.name as string | undefined,
  };
}

/** The id of the newest deployment. Wrangler exits with success when a person answers "no", so only a new id proves a deploy. */
export async function latestDeployment(api: CloudflareApi, account: string, worker: string): Promise<string | undefined> {
  return (await api.requestOptional("GET", `/accounts/${account}/workers/scripts/${worker}/deployments`))?.deployments?.[0]?.id;
}

/** Splits the names of the stage into what a deploy keeps and what it creates. */
export function describeStage(names: StageNames, found: StageInventory) {
  const rows: Array<[string, boolean]> = [
    [`worker ${names.worker}`, found.worker],
    [`kv ${names.kv}`, found.kv !== undefined],
    [`d1 ${names.d1}`, found.d1 !== undefined],
    ...names.r2.map((name): [string, boolean] => [`r2 ${name}`, found.r2.has(name)]),
    ...names.vectorize.map((name): [string, boolean] => [`vectorize ${name}`, found.vectorize.has(name)]),
    ...names.queues.map((name): [string, boolean] => [`queue ${name}`, found.queues.has(name)]),
  ];
  return { keep: rows.filter(([, exists]) => exists).map(([row]) => row), create: rows.filter(([, exists]) => !exists).map(([row]) => row) };
}

const ARCHIVE_RULE = {
  id: "expire-run-archives",
  enabled: true,
  conditions: { prefix: "run-archives/" },
  // Eligibility starts after the seven-day download capability window.
  deleteObjectsTransition: { condition: { type: "Age", maxAge: 8 * 24 * 60 * 60 } },
};

async function ensureArchiveExpiry(api: CloudflareApi, account: string, bucket: string) {
  const path = `/accounts/${account}/r2/buckets/${bucket}/lifecycle`;
  const rules: Row[] = (await api.request("GET", path))?.rules ?? [];
  if (rules.some((rule) => rule.id === ARCHIVE_RULE.id)) return;
  // PUT replaces the list, so keep the rules that the operator added.
  await api.request("PUT", path, { json: { rules: [...rules, ARCHIVE_RULE] } });
}

/** The metadata that a search filters on, by index. Vectorize ignores metadata without an index of its own. */
const VECTOR_FILTERS = {
  "shiba-memory": ["agent"],
  "shiba-context": ["workspace", "kind"],
};

/** Creates what is missing and returns the ids that the Wrangler config needs. */
export async function ensureStage(api: CloudflareApi, account: string, names: StageNames, found: StageInventory) {
  const kv = found.kv ?? String((await api.createKvNamespace(account, names.kv)).id);
  const d1 = found.d1 ?? String((await api.createD1Database(account, names.d1)).uuid);
  for (const name of names.r2.filter((bucket) => !found.r2.has(bucket))) await api.createR2Bucket(account, name);
  for (const name of names.queues.filter((queue) => !found.queues.has(queue))) await api.createQueue(account, name);
  const artifacts = names.r2.find((name) => name.startsWith("shiba-artifacts"));
  assert.ok(artifacts, "The artifacts bucket is missing from the Wrangler config");
  await ensureArchiveExpiry(api, account, artifacts);
  for (const name of names.vectorize) {
    const filters = Object.entries(VECTOR_FILTERS).find(([index]) => name.startsWith(index))?.[1];
    assert.ok(filters, `VECTOR_FILTERS does not name the filters of ${name}`);
    if (!found.vectorize.has(name)) await api.createVectorizeIndex(account, name, 768, "cosine");
    const indexes = await api.listVectorizeMetadataIndexes(account, name);
    for (const filter of filters.filter((property) => !indexes.some((index: Row) => index.propertyName === property))) {
      await api.createVectorizeMetadataIndex(account, name, filter, "string");
    }
  }
  return { kv, d1 };
}

const sameRows = (left: unknown, right: unknown[]) =>
  Array.isArray(left) && isDeepStrictEqual(left.map((row) => JSON.stringify(row)).sort(), right.map((row) => JSON.stringify(row)).sort());
const READ_ONLY_POLICY_FIELDS = ["created_at", "updated_at", "uid", "reusable", "app_count"];
const writablePolicy = (policy: Row) => Object.fromEntries(Object.entries(policy).filter(([name]) => !READ_ONLY_POLICY_FIELDS.includes(name)));

async function ensureAccessApp(api: CloudflareApi, account: string, body: {
  name: string; session_duration?: string; uris: string[]; policy: { name: string; decision: string; include: Row[] };
}): Promise<Row> {
  const matches = (await api.listAccessApps(account, body.name)).filter((app: Row) => app.name === body.name);
  assert.ok(matches.length <= 1, `More than one Access application is named ${body.name}; delete the extra one`);
  const app = {
    type: "self_hosted", name: body.name,
    destinations: body.uris.map((uri) => ({ type: "public", uri })),
    ...(body.session_duration ? { session_duration: body.session_duration } : {}),
  };
  const [existing] = matches;
  if (!existing) return api.createAccessApp(account, { ...app, policies: [{ ...body.policy, precedence: 1 }] });
  // Update in place: a new application would get a new audience and sign everybody out.
  const policies: Row[] = Array.isArray(existing.policies) ? existing.policies : [];
  const owned = policies.find((policy) => policy.name === body.policy.name);
  const uris = Array.isArray(existing.destinations) ? existing.destinations.map((row: Row) => row.uri) : [];
  if (owned?.decision === body.policy.decision && sameRows(owned.include, body.policy.include) && sameRows(uris, body.uris)) return existing;
  const last = Math.max(0, ...policies.map((policy) => Number(policy.precedence) || 0));
  return api.request("PUT", `/accounts/${account}/access/apps/${existing.id}`, {
    json: {
      ...app,
      // PUT replaces the application, so send back the rules that the operator added.
      ...(existing.session_duration ? { session_duration: existing.session_duration } : {}),
      ...(existing.allowed_idps ? { allowed_idps: existing.allowed_idps } : {}),
      policies: [
        { ...(owned ? writablePolicy(owned) : {}), ...body.policy, precedence: owned?.precedence ?? last + 1 },
        ...policies.filter((policy) => policy !== owned).map((policy) => (policy.reusable ? { id: policy.id, precedence: policy.precedence } : writablePolicy(policy))),
      ],
    },
  });
}

/** Managed Access applications that still guard the hostname. Empty when the token cannot read Access. */
export async function managedAccessApps(api: CloudflareApi, account: string, worker: string): Promise<string[]> {
  const names = [worker, `${worker}-machine-callers`];
  try {
    const apps: Row[] = await api.listAccessApps(account);
    return names.filter((name) => apps.some((app) => app.name === name));
  } catch { return []; }
}

/**
 * Creates or updates the two Access applications and returns the audience.
 * They cover the hostname, not the Worker: Worker-level Access answers 403 to
 * WebSocket upgrades, and the dashboard runs on one.
 */
export async function ensureAccess(api: CloudflareApi, account: string, { worker, host, emails }: {
  worker: string; host: string; emails: string[];
}) {
  await ensureAccessApp(api, account, {
    name: `${worker}-machine-callers`,
    uris: ACCESS_BYPASS_PATHS.map((path) => `${host}${path}`),
    policy: { name: "worker-authenticates", decision: "bypass", include: [{ everyone: {} }] },
  });
  const dashboard = await ensureAccessApp(api, account, {
    name: worker, session_duration: "24h", uris: [host],
    policy: { name: "owners", decision: "allow", include: emails.map((email) => ({ email: { email } })) },
  });
  assert.ok(typeof dashboard.aud === "string" && dashboard.aud, "Cloudflare returned no Access audience");
  return dashboard.aud;
}

/**
 * Installs made before December 2026 recorded migrations in
 * `__alchemy_migrations`. Wrangler reads `d1_migrations`, so without this copy
 * it would run every old file again. Returns the names that were copied.
 */
export async function adoptMigrationHistory(api: CloudflareApi, account: string, database: string, files: readonly string[]) {
  const query = async (sql: string, params: string[] = []): Promise<Row[]> =>
    (await api.request("POST", `/accounts/${account}/d1/database/${database}/query`, { json: { sql, params } }))?.[0]?.results ?? [];
  const tables = await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__alchemy_migrations'");
  if (tables.length === 0) return [];
  // The same statement that Wrangler uses.
  await query("CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  const names = async (table: string) => (await query(`SELECT name FROM ${table} ORDER BY id`)).map((row) => String(row.name));
  const recorded = new Set(await names("d1_migrations"));
  const applied = new Set((await names("__alchemy_migrations")).map((name) => (name.endsWith(".sql") ? name : `${name}.sql`)));
  const missing = files.filter((file) => applied.has(file) && !recorded.has(file));
  for (const file of missing) await query("INSERT INTO d1_migrations (name) VALUES (?)", [file]);
  return missing;
}

/** Refuses to update a preview Worker that has live routes, schedules or credentials. */
export async function assertPreviewWorkerSafe(api: CloudflareApi, account: string, worker: string) {
  const [settings, schedules, domains] = await Promise.all([
    api.request("GET", `/accounts/${account}/workers/scripts/${worker}/settings`),
    api.getWorkerSchedules(account, worker),
    api.listAll(`/accounts/${account}/workers/domains`, { service: worker }),
  ]);
  assert.ok(Array.isArray(settings?.bindings), "Existing preview bindings are unproven");
  assert.equal(schedules.length, 0, "Existing preview has a schedule");
  assert.equal(domains.length, 0, "Existing preview has a custom domain");
  const secrets = settings.bindings.filter((row: Row) => row.type === "secret_text").map((row: Row) => String(row.name));
  assert.deepEqual(secrets.filter((name: string) => !PREVIEW_SECRETS.includes(name)), [], "Unreviewed secret on the existing preview");
}

/** Deletes one preview and all its data. It cannot address any other stage. */
export async function destroyPreview(api: CloudflareApi, account: string, stage: string, names: StageNames) {
  assert.ok(isPreviewStage(stage), "Only a preview can be destroyed");
  const all = [names.worker, names.container, names.kv, names.d1, ...names.r2, ...names.vectorize, ...names.queues, ...names.workflows];
  for (const name of all) assert.ok(name.endsWith(`-${stage}`), `Unscoped target: ${name}`);

  const found = await readStage(api, account, names);
  const remove = (path: string, query?: Record<string, string>) => api.requestOptional("DELETE", `/accounts/${account}${path}`, { query });
  // Cloudflare refuses to delete a Worker that still consumes a queue.
  for (const id of found.queues.values()) {
    for (const consumer of await api.listQueueConsumers(account, id)) await remove(`/queues/${id}/consumers/${consumer.consumer_id}`);
  }
  const applications: Row[] = (await api.requestOptional("GET", `/accounts/${account}/containers/applications`)) ?? [];
  for (const application of applications.filter((row) => row.name === names.container)) await remove(`/containers/applications/${application.id}`);
  for (const name of names.workflows) await remove(`/workflows/${name}`);
  if (found.worker) await remove(`/workers/scripts/${names.worker}`, { force: "true" });
  for (const id of found.queues.values()) await remove(`/queues/${id}`);
  for (const name of found.vectorize) await remove(`/vectorize/v2/indexes/${name}`);
  if (found.kv) await remove(`/storage/kv/namespaces/${found.kv}`);
  if (found.d1) await remove(`/d1/database/${found.d1}`);
  for (const name of found.r2) {
    // R2 refuses to delete a bucket that holds objects.
    // One listing stops after 10,000 rows, so list again until the bucket is empty.
    for (let previous: unknown; ;) {
      const objects: Row[] = await api.listAll(`/accounts/${account}/r2/buckets/${name}/objects`);
      if (objects.length === 0) break;
      assert.notEqual(objects[0]!.key, previous, `Cannot empty the bucket ${name}`);
      previous = objects[0]!.key;
      for (const object of objects) await remove(`/r2/buckets/${name}/objects/${encodeURIComponent(String(object.key))}`);
    }
    await remove(`/r2/buckets/${name}`);
  }
  return describeStage(names, found).keep;
}
