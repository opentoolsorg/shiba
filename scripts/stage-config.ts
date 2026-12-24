/**
 * Builds the Wrangler config of one deployed stage from the committed
 * `apps/backend/wrangler.jsonc`. Pure: no network and no disk writes.
 *
 * - `live` with `SHIBA_SELF_HOST=1`: an install in the operator's own account.
 * - `pr-<n>`: an isolated preview. Every name carries the stage suffix.
 *
 * Names come from the committed config, so a new binding there needs no second
 * declaration. Hosted live and dogfood deploy their committed configs as they are.
 */
import assert from "node:assert/strict";

export type Stage = "live" | `pr-${number}`;

type Binding<Extra> = { binding: string } & Extra;
type QueueConsumer = { queue: string; dead_letter_queue?: string };
type DurableObjectExport = { type: string; state?: string; container?: string };
type ContainerApp = { class_name: string; name: string; images: { sandbox: { dockerfile: string } | { image: string } } };

export interface WranglerConfig {
  name: string;
  main: string;
  vars: Record<string, string>;
  kv_namespaces: Array<Binding<{ id: string }>>;
  d1_databases: Array<Binding<{ database_name: string; database_id: string; migrations_dir: string }>>;
  r2_buckets: Array<Binding<{ bucket_name: string }>>;
  vectorize: Array<Binding<{ index_name: string }>>;
  queues: { producers: Array<Binding<{ queue: string }>>; consumers: QueueConsumer[] };
  workflows: Array<Binding<{ name: string; class_name: string }>>;
  containers: [ContainerApp, ...ContainerApp[]];
  exports: Record<string, DurableObjectExport>;
  account_id?: string;
  keep_vars?: boolean;
  workers_dev?: boolean;
  preview_urls?: boolean;
  routes?: Array<{ pattern: string; custom_domain: boolean }>;
  triggers?: { crons: string[] };
  send_email?: unknown[];
  services?: Array<Binding<{ service: string }>>;
  [key: string]: unknown;
}

/** `wrangler.jsonc` records the KV id only, so its title lives here. */
const AGENT_TOKENS_TITLE = "shiba-agent-tokens";

export const PREVIEW_SECRETS = Object.freeze([
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_OWNER_EMAIL",
  "INTERNAL_SIGNING_KEY",
  "ARTIFACT_SIGNING_KEY",
]);

/**
 * Machine callers authenticate inside the Worker (Slack and GitHub HMAC, MCP
 * bearer, automation secret) and cannot complete an Access login.
 * `scripts/check-access-bypass.ts` proves that the Worker exempts each path.
 */
export const ACCESS_BYPASS_PATHS = Object.freeze([
  "/api/slack/events",
  "/api/slack/sync/events",
  "/api/slack/command",
  "/api/slack/interact",
  // Each AI employee with its own Slack app has its own events address.
  "/api/slack/employees/*",
  "/api/telegram/webhook",
  "/api/discord/interactions",
  "/api/teams/messages",
  "/api/teams/sync/notifications",
  "/api/github/webhook",
  "/api/linear/webhook",
  "/api/sentry/webhook",
  "/api/billing/stripe/webhook",
  "/mcp",
  "/mcp/*",
  // Native, mobile and CLI callers use the versioned bearer surface.
  "/api/v1",
  "/api/v1/*",
  // Paired local daemons sign each call with their device credential.
  "/api/agent-host/*",
  "/api/local/*",
  "/api/automations/*/trigger",
  "/api/hooks/*",
  "/api/waitlist",
  "/api/trigger",
  // Thin liveness for installer and operator smoke checks.
  "/internal/health",
  // Downloads authenticate the exact archive with a short-lived signed capability.
  "/api/artifacts/download",
]);

/**
 * Settings that a self-host operator can change from `.env`. The hostname and
 * Access values are absent on purpose: `deploymentConfig` validates those.
 */
export const OPERATOR_VARS = Object.freeze([
  "SHIBA_ERROR_REPORTING", "SHIBA_ANALYTICS", "SHIBA_OPEN_TELEMETRY", "POSTHOG_HOST",
  "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT", "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "AUTOMATIONS_ENABLED", "VAULT_WRITE_V2", "AGENT_HARNESS", "CLAUDE_CODE_MODEL",
  // Dark by default: may violate Anthropic terms when enabled.
  "SHIBA_CLAUDE_SUBSCRIPTION",
  "SHIBA_SINGLE_USER", "CLAUDE_SUBSCRIPTION_MODEL", "SHIBA_CODEX_SUBSCRIPTION",
  "SHIBA_CHATGPT_SIWC_SANDBOX_OAUTH", "SHIBA_CODEX_DEVICE_AUTH", "CODEX_SUBSCRIPTION_MODEL",
  "SHIBA_ANTIGRAVITY_SUBSCRIPTION", "ANTIGRAVITY_SUBSCRIPTION_MODEL",
  "SHIBA_CURSOR_SUBSCRIPTION", "CURSOR_SUBSCRIPTION_MODEL",
  "ACP_REGISTRY_ALLOWLIST", "ACP_REGISTRY_JSON", "ACP_MODEL",
  "SHIBA_LOCAL_RUNTIME", "SHIBA_PERSONAL_LOCAL_EXECUTION", "SHIBA_TEAM_MODEL_SESSIONS",
  "SHIBA_AGENT_PRESENCE_V2", "SHIBA_CHAT_COMMANDS", "SHIBA_CONNECT_FROM_CHAT",
  "SHIBA_USAGE_ALERTS", "SHIBA_CUSTOM_API", "SHIBA_SKILLS_MARKETPLACE", "SHIBA_SKILLS_CATALOG_URL",
  "SHIBA_CHECKINS", "SHIBA_HOSTED_PROVIDER_KILL_SWITCH", "SHIBA_CLIENT_MODEL_KEYS_ONLY",
  "SHIBA_CREDITS_GATE_USER_FUNDED_RUNS", "SHIBA_SHARED_COMPUTER", "SHIBA_COMPANY_BRAIN",
  "SHIBA_SHARED_COMPUTER_IMAGE", "SHIBA_ROUTINE_DELIVERY", "SHIBA_CONVERSATION_REMINDERS",
  "SHIBA_HOSTED_PAGES", "PAGES_HOST",
  "FOUNDER_AUTOMATIC_READS_ENABLED", "FOUNDER_STRIPE_READS_ENABLED", "FOUNDER_META_READS_ENABLED",
  "FOUNDER_HUBSPOT_READS_ENABLED", "FOUNDER_RECONCILIATION_SCHEDULES_ENABLED",
  "FOUNDER_RECONCILIATION_SLACK_ENABLED",
  "OPEN_CONNECTOR_OPERATOR_REVIEW_ENABLED", "OPEN_CONNECTOR_READ_VERSION_ID",
  "OPEN_CONNECTOR_READ_MANIFEST_SHA256", "SLACK_INSTALLATIONS_ENABLED",
  "SHIBA_CHANNEL_OUTPUT_DELIVERY", "SHIBA_TELEGRAM_FREE_TEXT", "SHIBA_TEAMS_FILE_UPLOAD",
  "SHIBA_TEAMS_GRAPH_HISTORY", "SHIBA_EMAIL_ATTACHMENTS", "SLACK_COWORKER_PRIVATE_STATUS_ENABLED",
  "SLACK_OAUTH_APP_ID", "SLACK_OAUTH_CLIENT_ID", "SLACK_OAUTH_REDIRECT_URI", "SLACK_OAUTH_PKCE_ENABLED",
  "SLACK_OAUTH_QUERY_REDACTION_VERIFIED", "SLACK_LEGACY_MODE_ENABLED", "SLACK_LEGACY_TEAM_ID",
  "SLACK_LEGACY_APP_ID", "SHIBA_TEAM_MODEL_MODEL", "CODEX_MODEL", "GROK_MODEL", "PI_MODEL",
  "ROLE_MODEL_MAP", "ROLE_MODEL__ORCHESTRATOR", "ROLE_MODEL__EXPLORER", "ROLE_MODEL__FIXER",
  "ROLE_MODEL__REVIEWER", "ROLE_MODEL__DESIGNER",
  "SLACK_APPROVALS_CHANNEL", "SLACK_ROOM_OUTBOX_ENABLED", "SLACK_CANVAS_OWNERS",
  "SLACK_AGENT_SESSIONS_ENABLED", "SLACK_AGENT_SESSIONS_TEAM_ID", "AGENT_MAILBOX", "MEMORY_ENABLED",
  "TELEGRAM_APPROVERS", "TELEGRAM_CHAT_REPOS", "TELEGRAM_AGENT_HARNESS",
  "EMAIL_TASK_SENDERS", "EMAIL_TASK_EMPLOYEES", "EMAIL_TASK_REPOS", "EMPLOYEE_EMAIL_DOMAIN",
  "DISCORD_APPROVERS", "DISCORD_CHANNEL_REPOS", "DISCORD_AGENT_HARNESS",
  "TEAMS_APPROVERS", "TEAMS_CHANNEL_REPOS", "TEAMS_APP_TENANT_ID", "TEAMS_WORKSPACE_ID",
  "TEAMS_AGENT_HARNESS", "TEAMS_GRAPH_OAUTH_REDIRECT_URI", "TEAMS_GRAPH_ENCRYPTION_CERTIFICATE",
  "TEAMS_GRAPH_ENCRYPTION_CERTIFICATE_ID",
  "GMAIL_CLIENT_ID", "GMAIL_REDIRECT_URI", "BETTER_AUTH_VERIFICATION_FROM",
  "CONNECTOR_PROVIDER", "TTS_PROVIDER", "COMPOSIO_API_BASE_URL", "OPEN_CONNECTOR_URL",
]);

type Env = Record<string, string | undefined>;
const present = (env: Env, names: readonly string[]) =>
  Object.fromEntries(names.flatMap((name) => (env[name] ? [[name, env[name]]] : []))) as Record<string, string>;

export const isPreviewStage = (stage: string): stage is `pr-${number}` => /^pr-[1-9]\d*$/.test(stage);

export type StageNames = ReturnType<typeof stageNames>;

/** The name of every account resource that the stage owns. */
export function stageNames(base: WranglerConfig, stage: Stage) {
  // Every binding gets the one id of its kind, so a second namespace or database needs code here first.
  if (base.kv_namespaces.length !== 1 || base.d1_databases.length !== 1) throw new Error("An owned stage supports exactly one KV namespace and one D1 database");
  const scoped = (name: string) => (stage === "live" ? name : `${name}-${stage}`);
  return {
    worker: scoped(base.name),
    // The live Sandbox namespace is attached to this exact application name.
    container: stage === "live" ? base.containers[0].name : `${base.name}-sandbox-${stage}`,
    kv: scoped(AGENT_TOKENS_TITLE),
    d1: scoped(base.d1_databases[0]!.database_name),
    r2: base.r2_buckets.map((bucket) => scoped(bucket.bucket_name)),
    vectorize: base.vectorize.map((index) => scoped(index.index_name)),
    queues: [...new Set([
      ...base.queues.producers.map((producer) => producer.queue),
      ...base.queues.consumers.flatMap((consumer) => [consumer.queue, consumer.dead_letter_queue ?? []].flat()),
    ])].map(scoped),
    workflows: base.workflows.map((workflow) => scoped(workflow.name)),
  };
}

/** KV and D1 ids of the hosted service. A test keeps them equal to the committed configs. */
export const HOSTED_RESOURCE_IDS = Object.freeze([
  "2dac4ed6003e432d992e9c914c142205", "a221413f-bf07-4872-bd19-ecad3159a774",
  "f6355273e438449e88fc27322cf1482c", "c72b5c90-fe85-4703-9116-4d173592c681",
]);

/** The names of a self-host install equal those of the hosted service, so a deploy with the wrong account would take it over. */
export function assertNotHosted({ host, liveHost, ids }: { host: string; liveHost: string; ids: readonly (string | undefined)[] }) {
  if (host === liveHost || ids.some((id) => id && HOSTED_RESOURCE_IDS.includes(id))) {
    throw new Error("This account or hostname belongs to the hosted Shiba service. A self-host deploy would replace its settings; use your own account.");
  }
}

export interface StageConfigInput {
  stage: Stage;
  account: string;
  ids: { kv: string; d1: string };
  deployment: { workerHost: string; usesWorkersDev: boolean; deployPhase: string };
  env: Env;
  /** Audience of the managed Access application. Absent when Access is not managed. */
  accessAud?: string;
  /** Durable Object classes that the deployed Worker already owns. */
  existingClasses?: ReadonlySet<string>;
  previewCommit?: string;
  /** Name of the container application that the Worker already uses. Wrangler refuses another name. */
  containerName?: string;
}

export function stageConfig(base: WranglerConfig, input: StageConfigInput): WranglerConfig {
  const { stage, deployment, env } = input;
  const preview = isPreviewStage(stage);
  const names = stageNames(base, stage);
  const scoped = (name: string) => (stage === "live" ? name : `${name}-${stage}`);
  const { $schema: _schema, previews: _previews, routes: _routes, send_email, ...shared } = base;
  const [container] = base.containers;
  const containerName = input.containerName ?? names.container;
  const services = preview ? [] : [
    { binding: "OPEN_CONNECTOR", service: env.OPEN_CONNECTOR_WORKER },
    { binding: "OPEN_CONNECTOR_READ_GATEWAY", service: env.OPEN_CONNECTOR_READ_WORKER },
  ].flatMap(({ binding, service }) => (service ? [{ binding, service }] : []));
  // A tombstone moves the data of an old class. It means nothing to a Worker that never had the class.
  const exports = Object.fromEntries(Object.entries(base.exports)
    .filter(([name, value]) => value.state !== "renamed" || input.existingClasses?.has(name))
    .map(([name, value]) => [name, value.container ? { ...value, container: containerName } : value]));
  return {
    ...shared,
    name: names.worker,
    account_id: input.account,
    // The lock Worker answers 403 on every route until Access exists.
    main: deployment.deployPhase === "open" ? base.main : "src/installer-lock.ts",
    // `.env` is the whole truth here, so a setting removed from it must not survive.
    keep_vars: false,
    // Without this, Wrangler asks for no Worker logs, and they are the only error record of an install without Sentry.
    observability: { enabled: true },
    workers_dev: deployment.usesWorkersDev,
    preview_urls: false,
    ...(deployment.usesWorkersDev ? {} : { routes: [{ pattern: deployment.workerHost, custom_domain: true }] }),
    ...(preview ? { triggers: { crons: [] } } : {}),
    ...(preview ? {} : { send_email }),
    ...(services.length ? { services } : {}),
    vars: {
      ...base.vars,
      ...(preview ? { SHIBA_PREVIEW_COMMIT: input.previewCommit ?? "" } : present(env, OPERATOR_VARS)),
      WORKER_HOSTNAME: deployment.workerHost,
      BETTER_AUTH_URL: `https://${deployment.workerHost}`,
      // REQUIRE_ACCESS without ACCESS_AUD trusts a client-sent Access email header, so only pair them.
      ...(input.accessAud ? { REQUIRE_ACCESS: "1", ACCESS_AUD: input.accessAud } : {}),
    },
    kv_namespaces: base.kv_namespaces.map((namespace) => ({ ...namespace, id: input.ids.kv })),
    d1_databases: base.d1_databases.map((database) => ({
      ...database, database_name: scoped(database.database_name), database_id: input.ids.d1,
    })),
    r2_buckets: base.r2_buckets.map((bucket) => ({ ...bucket, bucket_name: scoped(bucket.bucket_name) })),
    vectorize: base.vectorize.map((index) => ({ ...index, index_name: scoped(index.index_name) })),
    queues: {
      producers: base.queues.producers.map((producer) => ({ ...producer, queue: scoped(producer.queue) })),
      consumers: base.queues.consumers.map((consumer) => ({
        ...consumer, queue: scoped(consumer.queue),
        ...(consumer.dead_letter_queue ? { dead_letter_queue: scoped(consumer.dead_letter_queue) } : {}),
      })),
    },
    workflows: base.workflows.map((workflow) => ({ ...workflow, name: scoped(workflow.name) })),
    containers: [{
      ...container, name: containerName,
      images: env.SANDBOX_IMAGE ? { sandbox: { image: env.SANDBOX_IMAGE } } : container.images,
    }],
    exports,
  };
}

/** Secrets to upload with the Worker. A preview gets only its own reviewed four. */
export function stageSecrets(env: Env, stage: Stage, workerSecrets: readonly string[]) {
  return present(env, isPreviewStage(stage) ? PREVIEW_SECRETS : workerSecrets);
}

const PREVIEW_CONFIG_KEYS = new Set([
  "name", "account_id", "main", "placement", "compatibility_date", "compatibility_flags", "version_metadata", "assets", "observability",
  "preview_urls", "workers_dev", "keep_vars", "vars", "ai", "worker_loaders", "browser", "triggers", "durable_objects",
  "r2_buckets", "kv_namespaces", "d1_databases", "ratelimits", "queues", "workflows", "vectorize", "containers", "exports",
]);

/**
 * Last check before a preview upload: the config can reach only resources of
 * its own pull request. A new kind of resource needs a review of this guard.
 */
export function assertPreviewIsolated(
  config: WranglerConfig,
  { stage, account, head, forbiddenIds }: { stage: string; account: string; head: string; forbiddenIds: readonly string[] },
) {
  assert.ok(isPreviewStage(stage), "Expected a PR stage");
  const unknown = Object.keys(config).filter((key) => !PREVIEW_CONFIG_KEYS.has(key));
  assert.deepEqual(unknown, [], "Unreviewed preview config keys");
  assert.equal(config.account_id, account, "Unexpected Cloudflare account");
  assert.equal(config.name, `shiba-ai-coworker-${stage}`, "Unexpected preview Worker name");
  assert.deepEqual(config.triggers, { crons: [] }, "Preview crons forbidden");
  assert.equal(config.workers_dev, true, "Preview must use its workers.dev host");
  assert.equal(config.preview_urls, false, "Version preview URLs forbidden");
  assert.equal(config.keep_vars, false, "Preview must not keep unknown vars");
  assert.equal(config.main, "src/index.ts", "Unexpected preview entrypoint");

  const names = [
    ...config.d1_databases.map((row) => row.database_name),
    ...config.r2_buckets.map((row) => row.bucket_name),
    ...config.vectorize.map((row) => row.index_name),
    ...config.queues.producers.map((row) => row.queue),
    ...config.queues.consumers.flatMap((row) => [row.queue, row.dead_letter_queue]),
    ...config.workflows.map((row) => row.name),
    ...config.containers.map((row) => row.name),
    ...Object.values(config.exports).flatMap((row) => row.container ?? []),
  ];
  for (const name of names) assert.ok(name?.endsWith(`-${stage}`), `Unscoped target: ${name}`);
  for (const id of [...config.kv_namespaces.map((row) => row.id), ...config.d1_databases.map((row) => row.database_id)]) {
    assert.ok(id && !forbiddenIds.includes(id), "Protected or missing resource ID in the preview config");
  }
  const { bindings } = config.durable_objects as { bindings: Array<Record<string, string>> };
  assert.ok(bindings.every((row) => !row.script_name), "Only local preview Durable Object classes are allowed");
  assert.match(head, /^[a-f0-9]{40}$/, "Missing preview commit");
  assert.equal(config.vars.SHIBA_PREVIEW_COMMIT, head, "Wrong preview commit");
  assert.equal(config.vars.OPEN_DASHBOARD ?? "0", "0", "Preview auth must remain enabled");
  assert.ok(config.vars.WORKER_HOSTNAME?.startsWith(`${config.name}.`), "Preview hostname must be its own");
}
