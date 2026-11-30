import { sha256Hex, utf8, InstallerCrypto } from "../src/crypto.ts";
import { initialSessionState, parseInstallerConfig, type SessionState } from "../src/model.ts";
import type { DurableObjectStateLike, InstallerEnv } from "../src/worker-types.ts";

export const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
export const ACCOUNT_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const WORKER_NAME = "shiba-test";
export const WORKER_HOST = "shiba-test.testsub.workers.dev";

export class MemoryStorage {
  readonly data = new Map<string, unknown>();
  alarm: number | null = null;

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async put(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<boolean> {
    return this.data.delete(key);
  }
  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarm = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }
  async deleteAlarm(): Promise<void> {
    this.alarm = null;
  }
  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }
}

export class MemoryDurableObjectState implements DurableObjectStateLike {
  readonly storage = new MemoryStorage();
  readonly waited: Promise<unknown>[] = [];

  waitUntil(promise: Promise<unknown>): void {
    this.waited.push(promise);
  }
}

export function testConfig(
  workerHost = WORKER_HOST,
  workersSubdomain: string | undefined = "testsub",
) {
  return parseInstallerConfig({
    accountId: ACCOUNT_ID,
    workerName: WORKER_NAME,
    workerHost,
    ...(workersSubdomain ? { workersSubdomain } : {}),
    accessEmails: ["owner@example.com"],
  });
}

export async function seedSession(
  storage: MemoryStorage,
  config = testConfig(),
): Promise<SessionState> {
  const state = initialSessionState("test-session-0001", "test-csrf-token");
  state.config = config;
  state.configLocked = false;
  state.oauth = {
    status: "connected",
    tokens: await new InstallerCrypto(TEST_KEY).encryptJson(
      "cloudflare-oauth-token-v1",
      state.sessionId,
      {
        accessToken: "cf-access-token-test",
        refreshToken: "cf-refresh-token-test",
        expiresAt: Date.now() + 60 * 60 * 1000,
        tokenType: "Bearer",
      },
    ),
    tokenExpiresAt: Date.now() + 60 * 60 * 1000,
    tokenType: "Bearer",
    connectedAt: new Date().toISOString(),
  };
  await storage.put("installer-session-state:v1", state);
  return state;
}

export function installerEnv(): InstallerEnv {
  return {
    INSTALLER_TOKEN_KEY: TEST_KEY,
    CLOUDFLARE_API_BASE_URL: "https://api.cloudflare.test/client/v4",
    CLOUDFLARE_OAUTH_CLIENT_ID: "installer-client",
    CLOUDFLARE_OAUTH_SCOPES: "account-settings.read workers-scripts.write",
  };
}

async function moduleEntry(name: string, source: string) {
  const bytes = utf8(source);
  return {
    name,
    contentType: "application/javascript+module",
    sha256: await sha256Hex(bytes),
    bytes,
  };
}

export async function makeArtifact(
  options: {
    requirements?: Record<string, unknown>;
    openBindings?: unknown[];
    openVars?: Record<string, string>;
  } = {},
) {
  const lockedModule = await moduleEntry(
    "index.js",
    "export default { fetch() { return new Response('locked') } };\n",
  );
  const openModule = await moduleEntry(
    "index.js",
    "export default { fetch() { return Response.json({ ok: true }) } };\n",
  );
  return {
    schemaVersion: 1,
    id: "shiba-backend-test",
    version: "2026.11.30-test",
    locked: {
      metadata: {
        compatibilityDate: "2026-01-01",
      },
      modules: [lockedModule],
    },
    open: {
      metadata: {
        compatibilityDate: "2026-01-01",
        crons: ["*/5 * * * *"],
        ...(options.openBindings ? { bindings: options.openBindings } : {}),
        vars: {
          APP_ORIGIN: "{betterAuthUrl}",
          ...(options.openVars ?? {}),
        },
      },
      modules: [openModule],
    },
    resources: {
      aiGateway: { key: "ai-gateway", authentication: true, collectLogs: true, cacheTtl: 0 },
      kv: [{ binding: "AGENT_TOKENS", key: "agent-tokens" }],
      d1: [{ binding: "AUDIT_DB", key: "audit" }],
      r2: [{ binding: "ARTIFACTS", key: "artifacts" }],
      vectorize: [
        {
          binding: "MEMORY",
          key: "memory",
          dimensions: 768,
          metric: "cosine",
          metadataIndexes: [{ propertyName: "agent", indexType: "string" }],
        },
      ],
      queues: [
        {
          binding: "INGEST_QUEUE",
          key: "ingest",
          deadLetterKey: "ingest-dlq",
          consumer: { batchSize: 10, maxRetries: 5 },
        },
      ],
    },
    requirements: options.requirements ?? {},
    secretNames: [],
  };
}

interface MockFailure {
  count: number;
  status: number;
  message: string;
}

export class MockCloudflare {
  readonly calls: string[] = [];
  readonly uploads: Array<{ phase: string; metadata: Record<string, unknown> }> = [];
  readonly requestBodies: Array<{ method: string; path: string; body: unknown }> = [];
  readonly failures = new Map<string, MockFailure>();
  readonly kv = new Map<string, { id: string; title: string }>();
  readonly d1 = new Map<string, { id: string; uuid: string; name: string }>();
  readonly r2 = new Set<string>();
  readonly vectorize = new Map<
    string,
    { name: string; config: { dimensions: number; metric: string } }
  >();
  readonly metadataIndexes = new Map<string, Array<{ propertyName: string; indexType: string }>>();
  readonly queues = new Map<string, { queue_id: string; queue_name: string }>();
  readonly queueConsumers = new Map<string, Array<Record<string, unknown>>>();
  workerExists = false;
  migrationTag: string | undefined;
  readonly workerDomains: Array<Record<string, unknown>> = [];
  workerSubdomain: Record<string, unknown> = { enabled: true, previews_enabled: false };
  readonly accessApps = new Map<string, Record<string, unknown>>();
  readonly accessPolicies = new Map<string, Array<Record<string, unknown>>>();
  gateway: Record<string, unknown> | null = null;
  schedules: Array<{ cron: string }> = [];
  healthCalls = 0;
  healthHandler: () => Response = () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  failOnce(methodPath: string, status = 400, message = "injected mock failure"): void {
    this.failures.set(methodPath, { count: 1, status, message });
  }

  readonly fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (url.pathname === "/internal/health") {
      this.healthCalls += 1;
      this.calls.push(`${method} https://${WORKER_HOST}${url.pathname}`);
      return this.healthHandler();
    }
    const path = url.pathname.replace(/^\/client\/v4/u, "") || "/";
    const key = `${method} ${path}`;
    this.calls.push(key);
    const failure = this.failures.get(key);
    if (failure && failure.count > 0) {
      failure.count -= 1;
      return this.error(failure.status, failure.message, 10000);
    }
    const authorization = new Headers(init?.headers).get("authorization");
    if (authorization !== "Bearer cf-access-token-test")
      return this.error(403, "bad test token", 9109);
    let body: unknown = null;
    if (init?.body instanceof FormData) {
      const metadata = init.body.get("metadata");
      body = metadata instanceof Blob ? (JSON.parse(await metadata.text()) as unknown) : null;
    } else if (typeof init?.body === "string" && init.body) {
      body = JSON.parse(init.body) as unknown;
    }
    this.requestBodies.push({ method, path, body });

    if (method === "GET" && path === "/zones") {
      const name = url.searchParams.get("name");
      return this.ok(
        name === "example.com" ? [{ id: "zone-1", name: "example.com", status: "active" }] : [],
      );
    }

    const accountRoot = `/accounts/${ACCOUNT_ID}`;
    if (method === "GET" && path === accountRoot)
      return this.ok({ id: ACCOUNT_ID, name: "Installer test account" });

    if (path === `${accountRoot}/ai-gateway/gateways`) {
      const record = body as Record<string, unknown>;
      this.gateway = { ...record };
      return this.ok(this.gateway);
    }
    if (path.startsWith(`${accountRoot}/ai-gateway/gateways/`)) {
      if (!this.gateway) return this.error(404, "gateway missing", 1001);
      if (method === "PUT") this.gateway = { ...(body as Record<string, unknown>) };
      return this.ok(this.gateway);
    }

    if (path === `${accountRoot}/storage/kv/namespaces`) {
      if (method === "GET") return this.ok([...this.kv.values()]);
      const title = String((body as Record<string, unknown>).title);
      if (this.kv.has(title)) return this.error(400, "namespace exists", 10014);
      const value = { id: `kv-${this.kv.size + 1}`, title };
      this.kv.set(title, value);
      return this.ok(value);
    }
    if (path === `${accountRoot}/d1/database`) {
      if (method === "GET") return this.ok([...this.d1.values()]);
      const name = String((body as Record<string, unknown>).name);
      if (this.d1.has(name)) return this.error(400, "database exists", 7502);
      const value = { id: `d1-${this.d1.size + 1}`, uuid: `d1-${this.d1.size + 1}`, name };
      this.d1.set(name, value);
      return this.ok(value);
    }
    if (path === `${accountRoot}/r2/buckets`) {
      if (method === "GET") return this.ok([...this.r2].map((name) => ({ name })));
      const name = String((body as Record<string, unknown>).name);
      if (this.r2.has(name)) return this.error(400, "bucket exists", 10004);
      this.r2.add(name);
      return this.ok({ name });
    }

    if (path === `${accountRoot}/vectorize/v2/indexes` && method === "POST") {
      const record = body as { name: string; config: { dimensions: number; metric: string } };
      this.vectorize.set(record.name, record);
      return this.ok(record);
    }
    const vectorizeMatch = path.match(
      new RegExp(`^${accountRoot}/vectorize/v2/indexes/([^/]+)(?:/metadata_index/(list|create))?$`),
    );
    if (vectorizeMatch) {
      const indexName = decodeURIComponent(vectorizeMatch[1] ?? "");
      const action = vectorizeMatch[2];
      const index = this.vectorize.get(indexName);
      if (!index) return this.error(404, "index missing", 3001);
      if (!action) return this.ok(index);
      const existing = this.metadataIndexes.get(indexName) ?? [];
      if (action === "list") return this.ok({ metadataIndexes: existing });
      const created = body as { propertyName: string; indexType: string };
      existing.push(created);
      this.metadataIndexes.set(indexName, existing);
      return this.ok(created);
    }

    if (path === `${accountRoot}/queues`) {
      if (method === "GET") return this.ok([...this.queues.values()]);
      const name = String((body as Record<string, unknown>).queue_name);
      if (this.queues.has(name)) return this.error(400, "queue exists", 11008);
      const value = { queue_id: `queue-${this.queues.size + 1}`, queue_name: name };
      this.queues.set(name, value);
      return this.ok(value);
    }

    const queueConsumerMatch = path.match(
      new RegExp(`^${accountRoot}/queues/([^/]+)/consumers(?:/([^/]+))?$`),
    );
    if (queueConsumerMatch) {
      const queueId = decodeURIComponent(queueConsumerMatch[1] ?? "");
      const consumerId = decodeURIComponent(queueConsumerMatch[2] ?? "");
      const consumers = this.queueConsumers.get(queueId) ?? [];
      if (method === "GET" && !consumerId) return this.ok(consumers);
      if (method === "POST" && !consumerId) {
        const consumer = {
          ...(body as Record<string, unknown>),
          consumer_id: `consumer-${consumers.length + 1}`,
        };
        consumers.push(consumer);
        this.queueConsumers.set(queueId, consumers);
        return this.ok(consumer);
      }
      const index = consumers.findIndex((consumer) => consumer.consumer_id === consumerId);
      if (index < 0) return this.error(404, "consumer missing", 11010);
      if (method === "PUT") {
        consumers[index] = { ...(body as Record<string, unknown>), consumer_id: consumerId };
        return this.ok(consumers[index]);
      }
      return this.ok(consumers[index]);
    }

    if (path === `${accountRoot}/access/apps`) {
      if (method === "GET") {
        const name = url.searchParams.get("name");
        return this.ok([...this.accessApps.values()].filter((app) => !name || app.name === name));
      }
      const record = body as Record<string, unknown>;
      const id = `access-${this.accessApps.size + 1}`;
      const dashboard = String(record.name).endsWith("dashboard");
      const app = { ...record, id, ...(dashboard ? { aud: "dashboard-aud-test" } : {}) };
      this.accessApps.set(id, app);
      return this.ok(app);
    }
    const accessAppMatch = path.match(
      new RegExp(`^${accountRoot}/access/apps/([^/]+)(?:/policies)?$`),
    );
    if (accessAppMatch) {
      const id = decodeURIComponent(accessAppMatch[1] ?? "");
      const app = this.accessApps.get(id);
      if (!app) return this.error(404, "access app missing", 12001);
      if (path.endsWith("/policies")) {
        if (method === "GET") return this.ok(this.accessPolicies.get(id) ?? []);
        const policy = body as Record<string, unknown>;
        const policies = this.accessPolicies.get(id) ?? [];
        policies.push(policy);
        this.accessPolicies.set(id, policies);
        return this.ok(policy);
      }
      return this.ok(app);
    }

    if (path === `${accountRoot}/workers/services/${WORKER_NAME}` && method === "GET") {
      if (!this.workerExists) return this.error(404, "worker missing", 13001);
      return this.ok({
        default_environment: {
          script: {
            ...(this.migrationTag ? { migration_tag: this.migrationTag } : {}),
          },
        },
      });
    }
    if (path === `${accountRoot}/workers/scripts/${WORKER_NAME}` && method === "PUT") {
      const metadata = body as Record<string, unknown>;
      const annotations = metadata.annotations as Record<string, unknown>;
      const tag = String(annotations["workers/tag"]);
      this.uploads.push({ phase: tag.endsWith("locked") ? "locked" : "open", metadata });
      this.workerExists = true;
      const migrations = metadata.migrations as Record<string, unknown> | undefined;
      if (migrations && typeof migrations.new_tag === "string")
        this.migrationTag = migrations.new_tag;
      return this.ok({ id: WORKER_NAME });
    }
    if (path === `${accountRoot}/workers/scripts/${WORKER_NAME}/schedules`) {
      if (method === "GET") return this.ok({ schedules: this.schedules });
      this.schedules = body as Array<{ cron: string }>;
      return this.ok({ schedules: this.schedules });
    }
    if (path === `${accountRoot}/workers/scripts/${WORKER_NAME}/subdomain`) {
      if (method === "GET") return this.ok(this.workerSubdomain);
      this.workerSubdomain = { ...(body as Record<string, unknown>) };
      return this.ok(this.workerSubdomain);
    }
    if (path === `${accountRoot}/workers/domains`) {
      if (method === "GET") {
        const hostname = url.searchParams.get("hostname");
        return this.ok(
          this.workerDomains.filter((domain) => !hostname || domain.hostname === hostname),
        );
      }
      const record = { ...(body as Record<string, unknown>) };
      const index = this.workerDomains.findIndex((domain) => domain.hostname === record.hostname);
      if (index >= 0) this.workerDomains[index] = { ...this.workerDomains[index], ...record };
      else this.workerDomains.push(record);
      return this.ok(record);
    }

    return this.error(404, `unmocked ${key}`, 9999);
  };

  ok(result: unknown): Response {
    return new Response(JSON.stringify({ success: true, errors: [], messages: [], result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  error(status: number, message: string, code: number): Response {
    return new Response(
      JSON.stringify({ success: false, errors: [{ code, message }], messages: [], result: null }),
      {
        status: status || 500,
        headers: { "content-type": "application/json" },
      },
    );
  }
}
