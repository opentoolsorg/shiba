/**
 * Alchemy v2 deploy definition — mirrors `apps/backend/wrangler.jsonc`
 * (the binding/source-of-truth contract). Edit wrangler first, then align
 * this file; CI runs `node scripts/check-alchemy-drift.ts`.
 *
 * Primary deploy: `pnpm deploy:alchemy`. Rollback: `node scripts/deploy.ts
 * --stage=prod --wrangler` (see docs/DEPLOY.md).
 *
 * wrangler.jsonc -> props mapping:
 *   name                          -> Worker "shiba-ai-coworker" (live stages; see below)
 *   main                          -> main
 *   compatibility_date/_flags     -> compatibility.{date,flags}
 *   assets.{directory,not_found_handling} -> assets.{directory,notFoundHandling}
 *   preview_urls: false           -> workersDev.previewsEnabled: false
 *   previews: {}                  -> Wrangler CLI opt-in; Alchemy previews use stage stacks
 *   vars                          -> env string entries
 *   ai.binding                    -> env AI: Cloudflare.Workers.AI()
 *   worker_loaders[].binding      -> env LOADER: Cloudflare.WorkerLoader(...)
 *   durable_objects.bindings      -> env entries (Cloudflare.DurableObject;
 *                                    Sandbox comes from its Container decl)
 *   containers[]                  -> env Sandbox: Cloudflare.Container(...)
 *   migrations new_sqlite_classes -> emitted automatically by the provider
 *                                    for DO classes new to the script
 *
 * Deploy-time secrets (the `wrangler secret put` set): `secrets(NAMES)`
 * binds each present `NAME` as `secret_text`; unset names are skipped,
 * matching optional env entries.
 * `Redacted.make` is used instead of Config helpers — it exists on effect 4,
 * satisfying both this repo and alchemy's declared peer.
 *
 * Worker + container names: pinned to the wrangler names on live stages so
 * the first deploy adopts the wrangler-managed resources in place; on any
 * non-live stage BOTH are suffixed, so `deploy --stage test-*` / `destroy`
 * can never collide with or clobber the live worker or container app — the
 * same isolation the wrangler ephemeral deploys got from a name override.
 * Names are static (not `Effect`s): an unresolved name makes the engine
 * skip the pre-deploy adopt-read, which would break live adoption. The
 * stage is therefore read from $ALCHEMY_STAGE at module level — do NOT
 * pass `--stage`; the stack effect asserts env/flag agreement and dies
 * with a clear error if they diverge.
 *
 * State backend: `Alchemy.localState()` (filesystem) by default — it works
 * with a plain CLOUDFLARE_API_TOKEN and no bootstrap step. Set
 * ALCHEMY_STATE_BACKEND=cloudflare to opt back into the remote State
 * Store after a one-time `npx alchemy provider cloudflare bootstrap`
 * (needs a token with the account Secrets Store scope).
 */
import { existsSync } from "node:fs";
import { Effect, Redacted } from "effect";
import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import { deploymentConfig } from "./deploy-config.js";
import type { WorkOrchestrator } from "./apps/backend/src/agents/orchestrator.js";
import type { OpenCodeAgent } from "./apps/backend/src/agents/opencode-agent.js";
import type { Mailbox } from "./apps/backend/src/mailbox-do.js";
import type { EmailDirectory } from "./apps/backend/src/email-directory-do.js";
import type { Memory } from "./apps/backend/src/memory-do.js";
import type { Sandbox } from "./apps/backend/src/sandbox.js";
import type { Waitlist } from "./apps/backend/src/waitlist-do.js";
import type { Spaces } from "./apps/backend/src/spaces-do.js";
import type { ConversationRoom } from "./apps/backend/src/conversation-room-do.js";
import type { WorkspaceEvents } from "./apps/backend/src/platform/workspace-events-do.js";
import type { EmployeeRuntime } from "./apps/backend/src/employee-runtime-do.js";
import type { DiscordGateway } from "./apps/backend/src/discord-gateway-do.js";
import type { ModelConfig } from "./apps/backend/src/model-config-do.js";

// alchemy loads .env into its own config store, not process.env — which
// secrets()/configVars() read. Real env vars still win.
if (existsSync(".env") && !/^pr-/.test(process.env.ALCHEMY_STAGE ?? "")) process.loadEnvFile(".env");

const secrets = (names: readonly string[]) => {
  const entries: Record<string, ReturnType<typeof Redacted.make>> = {};
  for (const name of names) {
    if (/^pr-/.test(process.env.ALCHEMY_STAGE ?? "") && !["BETTER_AUTH_SECRET", "BETTER_AUTH_OWNER_EMAIL", "INTERNAL_SIGNING_KEY", "ARTIFACT_SIGNING_KEY"].includes(name)) continue;
    const value = process.env[name];
    if (value) entries[name] = Redacted.make(value);
  }
  return entries;
};

// Deploy-time config that is NOT a secret (feature flags, model picks) —
// bound as plain vars like wrangler's vars[] block, only when exported.
const configVars = (names: readonly string[]) => {
  if (/^pr-/.test(process.env.ALCHEMY_STAGE ?? "")) return {};
  const entries: Record<string, string> = {};
  for (const name of names) {
    const value = process.env[name];
    if (value) entries[name] = value;
  }
  return entries;
};

const LIVE_STAGE = /^live$/;
const stage = process.env.ALCHEMY_STAGE;
const isPreview = /^pr-[1-9]\d*$/.test(stage ?? "");
const isLiveStage = stage === undefined || LIVE_STAGE.test(stage);
const workerName = isLiveStage ? "shiba-ai-coworker" : `shiba-ai-coworker-${stage}`;
// The live Sandbox namespace already owns `shiba-ai-coworker-sandbox-do`; both
// deploy paths must use that exact application name to adopt it.
const containerName = isLiveStage ? "shiba-ai-coworker-sandbox-do" : `shiba-ai-coworker-sandbox-${stage}`;
// Only the exact live stage adopts existing names; previews suffix every store.
const resSuffix = isLiveStage ? "" : `-${stage}`;
// Stage segments must still form valid Worker names (lowercase, digits,
// dashes, start with a letter) — the CLI's own stage pattern allows `_`.
if (!/^[a-z][a-z0-9-]{0,62}$/.test(workerName) || !/^[a-z][a-z0-9-]{0,62}$/.test(containerName)) {
  throw new Error(`ALCHEMY_STAGE '${stage}' cannot form a valid Worker name`);
}

// Cloudflare Access: hostname apps, not the Worker `access` prop — Worker-level
// Access 403s WebSocket upgrades, and the dashboard runs on one.
const { workerHost, accessEnabled, accessEmails, openDashboard, usesWorkersDev, deployPhase } = deploymentConfig(process.env, {
  isLiveStage, workerName, liveHost: "app.tryshiba.dev",
});
const workerOrigin = `https://${workerHost}`;
const manageAccess = accessEnabled && deployPhase !== "locked";
// Machine callers authenticate inside the Worker (Slack/GitHub HMAC, MCP bearer,
// automation secret) and cannot complete an Access login.
export const ACCESS_BYPASS_PATHS = [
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
  // Sentry issue alerts authenticate in-Worker via the hook signature or
  // shared-secret token (sentry-webhook-routes.ts) and cannot complete an
  // Access login — same machine-caller class as the GitHub webhook.
  "/api/sentry/webhook",
  "/api/billing/stripe/webhook",
  "/mcp",
  "/mcp/*",
  // Native/mobile and CLI callers use the versioned Worker-verified bearer surface.
  "/api/v1",
  "/api/v1/*",
  // Paired local daemons sign each call with their device credential
  // (agent-host-routes.ts) and cannot complete an Access login either.
  "/api/agent-host/*",
  "/api/local/*",
  "/api/automations/*/trigger",
  "/api/hooks/*",
  "/api/waitlist",
  "/api/trigger",
  // Thin liveness for installer/operator smoke checks; it returns only { ok: true }.
  "/internal/health",
  // Downloads authenticate the exact archive with a short-lived signed capability.
  "/api/artifacts/download",
];
const DashboardAccess = manageAccess
  ? Cloudflare.Access.Application("DashboardAccess", {
      type: "self_hosted",
      name: workerName,
      destinations: [{ type: "public", uri: workerHost as string }],
      sessionDuration: "24h",
      policies: [{ name: "owners", decision: "allow", include: accessEmails.map((email: string) => ({ email })) }],
    })
  : undefined;
const MachineBypass = manageAccess
  ? Cloudflare.Access.Application("MachineBypass", {
      type: "self_hosted",
      name: `${workerName}-machine-callers`,
      destinations: ACCESS_BYPASS_PATHS.map((path) => ({ type: "public" as const, uri: `${workerHost}${path}` })),
      policies: [{ name: "worker-authenticates", decision: "bypass", include: ["everyone"] }],
    })
  : undefined;

// Hoisted so the stack can print its id: scripts/mint-token.ts writes tokens into it.
const AgentTokens = Cloudflare.KV.Namespace("AGENT_TOKENS", {
  title: `shiba-agent-tokens${resSuffix}`,
});

// Hoisted so each metadata index can name its parent by reference: that is how Alchemy knows to
// create the parent first. A name as plain text gives no order.
const MemoryVectors = Cloudflare.Vectorize.Index("MEMORY_VECTORS", {
  name: `shiba-memory${resSuffix}`,
  dimensions: 768,
  metric: "cosine",
});
const ContextVectors = Cloudflare.Vectorize.Index("CONTEXT_VECTORS", {
  name: `shiba-context${resSuffix}`,
  dimensions: 768,
  metric: "cosine",
});

const IngestQueue = Cloudflare.Queues.Queue("INGEST_QUEUE", { name: `shiba-ingest${resSuffix}` });
const IngestDlq = Cloudflare.Queues.Queue("INGEST_DLQ", { name: `shiba-ingest-dlq${resSuffix}` });
const WebhookQueue = Cloudflare.Queues.Queue("WEBHOOK_QUEUE", { name: `shiba-webhooks${resSuffix}` });
const WebhookDlq = Cloudflare.Queues.Queue("WEBHOOK_DLQ", { name: `shiba-webhooks-dlq${resSuffix}` });
const EmailQueue = Cloudflare.Queues.Queue("EMAIL_QUEUE", { name: `shiba-email${resSuffix}` });
const EmailDlq = Cloudflare.Queues.Queue("EMAIL_DLQ", { name: `shiba-email-dlq${resSuffix}` });
const JobsQueue = Cloudflare.Queues.Queue("JOBS_QUEUE", { name: `shiba-jobs${resSuffix}` });
const JobsDlq = Cloudflare.Queues.Queue("JOBS_DLQ", { name: `shiba-jobs-dlq${resSuffix}` });

export const Worker = Cloudflare.Worker("Worker", {
  name: workerName,
  main: deployPhase === "open"
    ? new URL("./apps/backend/src/index.ts", import.meta.url).href
    : new URL("./apps/backend/src/installer-lock.ts", import.meta.url).href,
  compatibility: {
    date: "2026-06-01",
    // legacy_module_registry: alchemy otherwise adds new_module_registry; keep wrangler parity.
    flags: ["nodejs_compat", "legacy_module_registry"],
  },
  assets: {
    directory: "./app-public",
    notFoundHandling: "404-page",
  },
  // workers.dev disabled on live stages — app.tryshiba.dev is the only
  // public host (wrangler `workers_dev: false` parity; previews stay off).
  // Non-live (preview) stages enable workers.dev so `pr-<n>` deploys are
  // reachable at their own subdomain and never claim the live domain.
  workersDev: isLiveStage && !usesWorkersDev ? { enabled: false, previewsEnabled: false } : { enabled: true, previewsEnabled: false },
  // wrangler `routes` parity: app.tryshiba.dev is the single public
  // dashboard host (dashboard + /api same-origin). Custom domain
  // auto-manages DNS + edge TLS on the tryshiba.dev zone. Live stages only —
  // a preview stage claiming the zone route would steal prod traffic.
  ...(isLiveStage && !usesWorkersDev ? { domain: { name: workerHost } } : {}),
  crons: isPreview ? [] : ["*/5 * * * *"],
  env: {
    GATEWAY_ID: "default",
    CONNECTOR_PROVIDER: "composio",
    TTS_PROVIDER: "cloudflare",
    VAULT_WRITE_V2: "0",
    SHIBA_PERSONAL_LOCAL_EXECUTION: "0",
    SHIBA_TEAM_MODEL_SESSIONS: "0",
    SHIBA_AGENT_PRESENCE_V2: "0",
    SHIBA_CHAT_COMMANDS: "0",
    SHIBA_CONNECT_FROM_CHAT: "0",
    SHIBA_APPROVAL_INDEX: "off",
    SHIBA_HOSTED_PROVIDER_KILL_SWITCH: "0",
    SHIBA_CLIENT_MODEL_KEYS_ONLY: "0",
    SHIBA_CREDITS_GATE_USER_FUNDED_RUNS: "1",
    SHIBA_USAGE_ALERTS: "0",
    SHIBA_CUSTOM_API: "0",
    SHIBA_SKILLS_MARKETPLACE: "0",
    SHIBA_SKILLS_CATALOG_URL: "",
    SHIBA_CHECKINS: "0",
    SHIBA_ERROR_REPORTING: "none",
    SHIBA_ANALYTICS: "none",
    SHIBA_OPEN_TELEMETRY: "0",
    POSTHOG_HOST: "",
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "",
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "",
    SHIBA_SHARED_COMPUTER: "0",
    SHIBA_COMPANY_BRAIN: "0",
    SHIBA_SHARED_COMPUTER_IMAGE: "",
    SHIBA_ROUTINE_DELIVERY: "0",
    SHIBA_CONVERSATION_REMINDERS: "0",
    SHIBA_HOSTED_PAGES: "0",
    PAGES_HOST: "",
    FOUNDER_AUTOMATIC_READS_ENABLED: "false",
    FOUNDER_STRIPE_READS_ENABLED: "false",
    FOUNDER_META_READS_ENABLED: "false",
    FOUNDER_HUBSPOT_READS_ENABLED: "false",
    FOUNDER_RECONCILIATION_SCHEDULES_ENABLED: "false",
    FOUNDER_RECONCILIATION_SLACK_ENABLED: "false",
    OPEN_CONNECTOR_OPERATOR_REVIEW_ENABLED: "false",
    OPEN_CONNECTOR_READ_VERSION_ID: "",
    OPEN_CONNECTOR_READ_MANIFEST_SHA256: "",
    SLACK_INSTALLATIONS_ENABLED: "false",
    SHIBA_CHANNEL_OUTPUT_DELIVERY: "1",
    SHIBA_TELEGRAM_FREE_TEXT: "0",
    SHIBA_TEAMS_FILE_UPLOAD: "0",
    SHIBA_TEAMS_GRAPH_HISTORY: "0",
    SHIBA_EMAIL_ATTACHMENTS: "0",
    SLACK_COWORKER_PRIVATE_STATUS_ENABLED: "false",
    SLACK_OAUTH_APP_ID: "",
    SLACK_OAUTH_CLIENT_ID: "",
    SLACK_OAUTH_REDIRECT_URI: "",
    SLACK_OAUTH_PKCE_ENABLED: "false",
    SLACK_OAUTH_QUERY_REDACTION_VERIFIED: "false",
    SLACK_LEGACY_MODE_ENABLED: "false",
    SLACK_LEGACY_TEAM_ID: "",
    SLACK_LEGACY_APP_ID: "",
    TEAMS_GRAPH_OAUTH_REDIRECT_URI: "",
    TEAMS_GRAPH_ENCRYPTION_CERTIFICATE: "",
    TEAMS_GRAPH_ENCRYPTION_CERTIFICATE_ID: "",
    SHIBA_TEAM_MODEL_MODEL: "@cf/zai-org/glm-4.7-flash",
    SLACK_CANVAS_OWNERS: "[]",
    SLACK_AGENT_SESSIONS_ENABLED: "false",
    SLACK_AGENT_SESSIONS_TEAM_ID: "",
    ORCHESTRATOR_MODEL: "@cf/zai-org/glm-4.7-flash",
    CODING_MODEL: "google/gemini-3.5-flash-lite",
    RUNTIME: "sandbox",
    SHIBA_CLAUDE_SUBSCRIPTION: "0",
    // Enabled: the ChatGPT-plan lane carries the orchestrator pin below.
    // configVars() below can still override from the deploy env.
    SHIBA_CODEX_SUBSCRIPTION: "1",
    SHIBA_CHATGPT_SIWC_SANDBOX_OAUTH: "0",
    SHIBA_CODEX_DEVICE_AUTH: "0",
    SHIBA_CURSOR_SUBSCRIPTION: "0",
    SHIBA_ANTIGRAVITY_SUBSCRIPTION: "0",
    // Must match the Sandbox container's instanceType.
    INSTANCE_TYPE: "standard-3",
    // Public hostname for preview URLs + absolute screenshot links (T33).
    // Preview stages use their validated workers.dev host, never the live origin.
    WORKER_HOSTNAME: workerHost,
    BETTER_AUTH_URL: workerOrigin,
    BETTER_AUTH_VERIFICATION_FROM: "no-reply@tryshiba.dev",
    ...(openDashboard && !isPreview ? { OPEN_DASHBOARD: "1" } : {}),
    ...(isPreview ? { SHIBA_PREVIEW_COMMIT: process.env.EXPECTED_HEAD ?? "" } : {}),

    AI: Cloudflare.Workers.AI(),
    CF_VERSION_METADATA: Cloudflare.Workers.VersionMetadata(),

    // Code Mode (`worker_loaders` in wrangler.jsonc) — dynamic isolate loader.
    LOADER: Cloudflare.WorkerLoader("LOADER"),

    // Workers Browser Rendering (T33) — wrangler `browser.binding`.
    BROWSER: Cloudflare.Browser("BROWSER"),

    // The logical id stays "CodingOrchestrator" on purpose. Alchemy matches
    // Durable Object classes by logical id: the same id with a new className
    // ships a data-preserving `renamed_classes` migration, while a new id
    // would ship delete + create and wipe every run, approval and room.
    WorkOrchestrator: Cloudflare.DurableObject<WorkOrchestrator>(
      "CodingOrchestrator",
      { className: "WorkOrchestrator" },
    ),
    OpenCodeAgent: Cloudflare.DurableObject<OpenCodeAgent>(
      "OpenCodeAgent",
      { className: "OpenCodeAgent" },
    ),
    Automations: Cloudflare.DurableObject("Automations", {
      className: "Automations",
    }),
    Mailbox: Cloudflare.DurableObject<Mailbox>("Mailbox", {
      className: "Mailbox",
    }),
    EmailDirectory: Cloudflare.DurableObject<EmailDirectory>("EmailDirectory", {
      className: "EmailDirectory",
    }),
    Memory: Cloudflare.DurableObject<Memory>("Memory", {
      className: "Memory",
    }),
    Waitlist: Cloudflare.DurableObject<Waitlist>("Waitlist", {
      className: "Waitlist",
    }),
    ModelConfig: Cloudflare.DurableObject<ModelConfig>("ModelConfig", {
      className: "ModelConfig",
    }),
    // T51: the local-runtime claim mailbox — one singleton DO serializes
    // dispatch/claim/settle between the Worker and the operator daemon.
    LocalDispatch: Cloudflare.DurableObject("LocalDispatch", {
      className: "LocalDispatch",
    }),
    ChatGptAuth: Cloudflare.DurableObject("ChatGptAuth", {
      className: "ChatGptAuth",
    }),
    UserProviderOAuth: Cloudflare.DurableObject("UserProviderOAuth", {
      className: "UserProviderOAuth",
    }),
    Spaces: Cloudflare.DurableObject<Spaces>("Spaces", {
      className: "Spaces",
    }),
    ConversationRoom: Cloudflare.DurableObject<ConversationRoom>("ConversationRoom", {
      className: "ConversationRoom",
    }),
    WorkspaceEvents: Cloudflare.DurableObject<WorkspaceEvents>("WorkspaceEvents", {
      className: "WorkspaceEvents",
    }),
    EmployeeRuntime: Cloudflare.DurableObject<EmployeeRuntime>("EmployeeRuntime", {
      className: "EmployeeRuntime",
    }),
    DISCORD_GATEWAY: Cloudflare.DurableObject<DiscordGateway>("DiscordGateway", {
      className: "DiscordGateway",
    }),
    BrowserSession: Cloudflare.DurableObject("BrowserSession", {
      className: "BrowserSession",
    }),
    DataTable: Cloudflare.DurableObject("DataTable", {
      className: "DataTable",
    }),
    // One company-brain writer per workspace; it serializes writes and stores nothing.
    BRAIN_WRITER: Cloudflare.DurableObject("BrainWriter", {
      className: "BrainWriter",
    }),

    // Megaplan stores — wrangler keeps `__PENDING__` ids until the resources
    // are created; alchemy provisions them on first deploy.
    AGENT_TOKENS: AgentTokens,
    ATTACHMENTS: Cloudflare.R2.Bucket("ATTACHMENTS", {
      name: `shiba-attachments${resSuffix}`,
    }),
    FILES: Cloudflare.R2.Bucket("FILES", {
      name: `shiba-files${resSuffix}`,
    }),
    ARTIFACTS: Cloudflare.R2.Bucket("ARTIFACTS", {
      name: `shiba-artifacts${resSuffix}`,
      // Eligibility starts after the seven-day download capability window.
      lifecycleRules: [{ id: "expire-run-archives", prefix: "run-archives/", enabled: true,
        deleteObjectsTransition: { condition: { type: "Age", maxAge: 8 * 24 * 60 * 60 } } }],
    }),
    AGENT_AUDIT: Cloudflare.D1.Database("AGENT_AUDIT", {
      name: `shiba-audit${resSuffix}`,
      // Previews and self-hosted bootstrap installs own their whole database, so
      // Alchemy can adopt/apply the append-only migration history with the same
      // Cloudflare credential that created the database. Hosted live remains a
      // deliberate operator step.
      ...(isPreview || process.env.SHIBA_SELF_HOST === "1" ? { migrations: "./apps/backend/migrations" } : {}),
    }),
    MEMORY_VECTORS: MemoryVectors,
    CONTEXT_VECTORS: ContextVectors,
    ...(!isPreview ? { SEND_EMAIL: Cloudflare.Email.SendEmail("SEND_EMAIL") } : {}),

    // Pre-auth limit on /mcp — wrangler [[ratelimits]] MCP_RATE_LIMIT.
    MCP_RATE_LIMIT: Cloudflare.RateLimit("MCP_RATE_LIMIT", {
      namespaceId: "1001",
      simple: { limit: 100, period: 60 },
    }),
    OAUTH_RATE_LIMIT: Cloudflare.RateLimit("OAUTH_RATE_LIMIT", {
      namespaceId: "1004",
      simple: { limit: 10, period: 60 },
    }),
    AUTH_RATE_LIMIT: Cloudflare.RateLimit("AUTH_RATE_LIMIT", {
      namespaceId: "1002",
      simple: { limit: 30, period: 60 },
    }),
    UPLOAD_RATE_LIMIT: Cloudflare.RateLimit("UPLOAD_RATE_LIMIT", {
      namespaceId: "1003",
      simple: { limit: 20, period: 60 },
    }),
    // Per-connection limit on user-requested live "Test connection" probes.
    CONNECTION_TEST_RATE_LIMIT: Cloudflare.RateLimit("CONNECTION_TEST_RATE_LIMIT", {
      namespaceId: "1005",
      simple: { limit: 6, period: 60 },
    }),

  INGEST_QUEUE: IngestQueue,
  WEBHOOK_QUEUE: WebhookQueue,
  EMAIL_QUEUE: EmailQueue,
  JOBS_QUEUE: JobsQueue,

  SLACK_IMPORT_WORKFLOW: Cloudflare.Workflow("SlackImportWorkflow", {
    className: "SlackImportWorkflow",
    workflowName: `shiba-slack-import${resSuffix}`,
  }),
  SLACK_MEDIA_WORKFLOW: Cloudflare.Workflow("SlackMediaWorkflow", {
    className: "SlackMediaWorkflow",
    workflowName: `shiba-slack-media${resSuffix}`,
  }),
  AUTOMATION_RUN_WORKFLOW: Cloudflare.Workflow("AutomationRunWorkflow", {
    className: "AutomationRunWorkflow",
    workflowName: `shiba-automation-run${resSuffix}`,
  }),
  MEETING_SUMMARY_WORKFLOW: Cloudflare.Workflow("MeetingSummaryWorkflow", {
    className: "MeetingSummaryWorkflow",
    workflowName: `shiba-meeting-summary${resSuffix}`,
  }),

    // wrangler durable_objects.bindings Sandbox + containers[0]: the
    // Container decl is the DO namespace binding plus its container app.
    // SANDBOX_IMAGE swaps in a pre-pushed registry.cloudflare.com ref so
    // deploys work on machines without a local Docker daemon (the image is
    // built+ pushed by .github/workflows/build-sandbox-image.yml).
    Sandbox: Cloudflare.Container<Sandbox>("Sandbox", {
      name: containerName,
      ...(process.env.SANDBOX_IMAGE
        ? { image: process.env.SANDBOX_IMAGE }
        : { context: "./apps/backend", dockerfile: "./apps/backend/Dockerfile" }),
      instanceType: "standard-3",
      schedulingPolicy: "durable_object",
      maxInstances: isPreview ? 1 : 10,
    }),

    ...secrets([
      "SENTRY_DSN",
      "POSTHOG_API_KEY",
      "OTEL_EXPORTER_OTLP_HEADERS",
      "GITHUB_TOKEN",
      "GITHUB_APP_ID",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_APP_INSTALLATION_ID",
      "GITHUB_APP_REPO_INSTALLATIONS",
      "GITHUB_WEBHOOK_SECRET",
      "LINEAR_WEBHOOK_SECRET",
      "LINEAR_API_KEY",
      "LINEAR_OAUTH_ACCESS_TOKEN",
      "LINEAR_DEFAULT_REPO_URL",
      "SLACK_SIGNING_SECRET",
      "WEB_SEARCH_API_KEY",
      "SLACK_INSTALLATION_KEYRING",
      "FOUNDER_STRIPE_CREDENTIAL_KEY",
      // Workspace credit top-ups (Stripe Checkout + Portal). Both unset = billing off.
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "STRIPE_PORTAL_CONFIGURATION_ID",
      "STRIPE_PRICE_STARTER",
      "STRIPE_PRICE_BUSINESS",
      "STRIPE_PRICE_SCALE",
      "FOUNDER_META_CREDENTIAL_KEY",
      "FOUNDER_HUBSPOT_CREDENTIAL_KEY",
      "SLACK_APPROVERS",
      // Dashboard emails allowed to resolve shared ("default" DO) approvals:
      // automations, review lane, Sentry, email. Unset = nobody.
      "DASHBOARD_APPROVERS",
      "SLACK_BOT_TOKEN",
      "SLACK_CHANNEL_REPOS",
      "TYPESAFE_API_KEY",
      "COMPOSIO_API_KEY",
      "AI_GATEWAY_TOKEN",
      // T48: the operator's `claude setup-token` output; per-account secrets
      // (CLAUDE_SUBSCRIPTION_TOKEN_<ACCOUNT>) resolve by name at egress.
      "CLAUDE_SUBSCRIPTION_TOKEN",
      // T49: the operator's `codex login` auth.json contents; per-account
      // secrets (CODEX_SUBSCRIPTION_AUTH_JSON_<ACCOUNT>) resolve by name.
      "CODEX_SUBSCRIPTION_AUTH_JSON",
      // cursor-subscription: the operator's Cursor Agent API key; per-account
      // secrets (CURSOR_SUBSCRIPTION_TOKEN_<ACCOUNT>) resolve by name.
      "CURSOR_SUBSCRIPTION_TOKEN",
      "GOOGLE_ANTIGRAVITY_CLIENT_SECRET",
      // T51: the bearer the `shiba local` daemon presents on /api/local/*.
      "LOCAL_ADAPTER_TOKEN",
      // Built-in dashboard auth signing secret (better-auth.ts): absent =
      // the lane is dark and the gate falls back to Access/fail-closed.
      "BETTER_AUTH_SECRET",
      // Optional dashboard sign-in credentials; Slack app installation is separate.
      "BETTER_AUTH_GOOGLE_CLIENT_ID",
      "BETTER_AUTH_GOOGLE_CLIENT_SECRET",
      "BETTER_AUTH_SLACK_CLIENT_ID",
      "BETTER_AUTH_SLACK_CLIENT_SECRET",
      // First-account gate for public hosts. Either secret is enough.
      // Unset on a public URL refuses sign-up. Loopback dev does not need them.
      "BETTER_AUTH_BOOTSTRAP_TOKEN",
      "BETTER_AUTH_OWNER_EMAIL",
      "GMAIL_CLIENT_SECRET",
      "GMAIL_TOKEN_KEY",
      "OPEN_CONNECTOR_ADMIN_TOKEN",
      "OPEN_CONNECTOR_RUNTIME_TOKEN",
      "OPEN_CONNECTOR_READ_RUNTIME_TOKEN",
      "OPEN_CONNECTOR_SCOPED_READ_RUNTIME_TOKENS",
      "MODEL_CREDENTIAL_KEY",
      "VAULT_KEYRING",
      // Optional OAuth client IDs registered by the operator for curated MCP vendors.
      // Unset IDs keep that vendor's OAuth connect path unavailable.
      "MCP_OAUTH_CLIENT_STRIPE",
      "MCP_OAUTH_CLIENT_NOTION",
      "MCP_OAUTH_CLIENT_SENTRY",
      "MCP_OAUTH_CLIENT_POSTHOG",
      "MCP_OAUTH_CLIENT_FIGMA",
      "MCP_OAUTH_CLIENT_JIRA_ATLASSIAN",
      // Telegram + Discord webhook lanes.
      "TELEGRAM_BOT_TOKEN",
      "TELEGRAM_WEBHOOK_SECRET",
      "DISCORD_BOT_TOKEN",
      "DISCORD_CLIENT_SECRET",
      "DISCORD_CLIENT_ID",
      "DISCORD_OAUTH_REDIRECT_URI",
      "DISCORD_PUBLIC_KEY",
      "TEAMS_APP_ID",
      "TEAMS_APP_PASSWORD",
      "TEAMS_GRAPH_ENCRYPTION_PRIVATE_KEY",
      // T52: HMAC key for dashboard-minted pairing tokens (optional —
      // falls back to LOCAL_ADAPTER_TOKEN when unset).
      "PAIRING_SECRET",
      // Edge vouched-header signing (optional; unset = header-trust fallback).
      "INTERNAL_SIGNING_KEY",
      "ARTIFACT_SIGNING_KEY",
      // Mobile pairing/device credential signing and optional Web Push VAPID keys.
      "DEVICE_TOKEN_SECRET",
      "WEBPUSH_VAPID_PUBLIC_KEY",
      "WEBPUSH_VAPID_PRIVATE_KEY",
      // Automation trigger lane (`/api/trigger`).
      "TRIGGER_TOKEN",
    ]),
    // REQUIRE_ACCESS without ACCESS_AUD trusts a client-sent Access email header, so only pair them.
    ...(DashboardAccess
      ? { REQUIRE_ACCESS: "1", ACCESS_AUD: DashboardAccess.pipe(Effect.map((app) => app.aud)) }
      : {}),
    // Upstream MCP egress is deny-by-default; operators add exact public hosts explicitly.
    MCP_TRUSTED_HOSTS: "",
    // Empty means per-employee email routing is unavailable; operators set the
    // Email Routing catch-all domain through the deploy environment.
    EMPLOYEE_EMAIL_DOMAIN: "",
    // T56 (PLAN.md §20): the shipped role pin, as a LITERAL env member — the
    // drift guard compares declared vars by value (scripts/check-alchemy-drift.ts),
    // so a configVars() spread would read as an absent var.
    //   orchestrator → codex-subscription + openai-subscription/gpt-6.2-sol
    //                  (the operator's ChatGPT plan; auth rides
    //                  CODEX_SUBSCRIPTION_AUTH_JSON or per-user Sign in with ChatGPT)
    //   work roles   → opencode + google/gemini-3.5-flash-lite (the free-tier
    //                  model — same id CODING_MODEL ships as the default)
    ROLE_MODEL_MAP:
      "{\"orchestrator\":{\"harness\":\"codex-subscription\",\"model\":\"openai-subscription/gpt-6.2-sol\"},\"explorer\":{\"harness\":\"opencode\",\"model\":\"google/gemini-3.5-flash-lite\"},\"fixer\":{\"harness\":\"opencode\",\"model\":\"google/gemini-3.5-flash-lite\"},\"reviewer\":{\"harness\":\"opencode\",\"model\":\"google/gemini-3.5-flash-lite\"},\"designer\":{\"harness\":\"opencode\",\"model\":\"google/gemini-3.5-flash-lite\"}}",
    ...configVars([
      "SHIBA_ERROR_REPORTING",
      "SHIBA_ANALYTICS",
      "SHIBA_OPEN_TELEMETRY",
      "POSTHOG_HOST",
      "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
      "AUTOMATIONS_ENABLED",
      "VAULT_WRITE_V2",
      "AGENT_HARNESS",
      "CLAUDE_CODE_MODEL",
      // T48: dark by default — may violate Anthropic terms when enabled.
      "SHIBA_CLAUDE_SUBSCRIPTION",
      "SHIBA_SINGLE_USER",
      "CLAUDE_SUBSCRIPTION_MODEL",
      // T49 opt-ins (§18.11): absent = the subscription harness is dark.
      "SHIBA_CODEX_SUBSCRIPTION",
      "SHIBA_CHATGPT_SIWC_SANDBOX_OAUTH",
      "SHIBA_CODEX_DEVICE_AUTH",
      "CODEX_SUBSCRIPTION_MODEL",
      // T50 opt-ins (§18.12): absent = the antigravity flow is dark. No
      // credential var exists — OAuth tokens live in the container profile.
      "SHIBA_ANTIGRAVITY_SUBSCRIPTION",
      "ANTIGRAVITY_SUBSCRIPTION_MODEL",
      // cursor subscription lane: absent = the auth surface is dark.
      "SHIBA_CURSOR_SUBSCRIPTION",
      "CURSOR_SUBSCRIPTION_MODEL",
      // ACP registry lane (PLAN-V2-NEXT): the allowlist opens it;
      // ACP_REGISTRY_JSON pins the registry snapshot resolution runs on.
      "ACP_REGISTRY_ALLOWLIST",
      "ACP_REGISTRY_JSON",
      "ACP_MODEL",
      // T51 opt-in (§18.13): absent = the local runtime is dark.
      "SHIBA_LOCAL_RUNTIME",
      "SHIBA_PERSONAL_LOCAL_EXECUTION",
      "SHIBA_TEAM_MODEL_SESSIONS",
      "SHIBA_AGENT_PRESENCE_V2",
      "SHIBA_CHAT_COMMANDS",
      "SHIBA_CONNECT_FROM_CHAT",
      "SHIBA_USAGE_ALERTS",
      "SHIBA_CUSTOM_API",
      "SHIBA_SKILLS_MARKETPLACE",
      "SHIBA_SKILLS_CATALOG_URL",
      "SHIBA_CHECKINS",
      "SHIBA_HOSTED_PROVIDER_KILL_SWITCH",
      "SHIBA_CLIENT_MODEL_KEYS_ONLY",
      "SHIBA_CREDITS_GATE_USER_FUNDED_RUNS",
      "SHIBA_SHARED_COMPUTER",
      "SHIBA_COMPANY_BRAIN",
      "SHIBA_SHARED_COMPUTER_IMAGE",
      "SHIBA_ROUTINE_DELIVERY",
      "SHIBA_CONVERSATION_REMINDERS",
      "SHIBA_HOSTED_PAGES",
      "PAGES_HOST",
      "FOUNDER_AUTOMATIC_READS_ENABLED",
      "FOUNDER_STRIPE_READS_ENABLED",
      "FOUNDER_META_READS_ENABLED",
      "FOUNDER_HUBSPOT_READS_ENABLED",
      "FOUNDER_RECONCILIATION_SCHEDULES_ENABLED",
      "FOUNDER_RECONCILIATION_SLACK_ENABLED",
      "OPEN_CONNECTOR_OPERATOR_REVIEW_ENABLED",
      "OPEN_CONNECTOR_READ_VERSION_ID",
      "OPEN_CONNECTOR_READ_MANIFEST_SHA256",
      "SLACK_INSTALLATIONS_ENABLED",
      "SHIBA_CHANNEL_OUTPUT_DELIVERY",
      "SHIBA_TELEGRAM_FREE_TEXT",
      "SHIBA_TEAMS_FILE_UPLOAD",
      "SHIBA_TEAMS_GRAPH_HISTORY",
      "SHIBA_EMAIL_ATTACHMENTS",
      "SLACK_COWORKER_PRIVATE_STATUS_ENABLED",
      "SLACK_OAUTH_APP_ID",
      "SLACK_OAUTH_CLIENT_ID",
      "SLACK_OAUTH_REDIRECT_URI",
      "SLACK_OAUTH_PKCE_ENABLED",
      "SLACK_OAUTH_QUERY_REDACTION_VERIFIED",
      "SLACK_LEGACY_MODE_ENABLED",
      "SLACK_LEGACY_TEAM_ID",
      "SLACK_LEGACY_APP_ID",
      "SHIBA_TEAM_MODEL_MODEL",
      "CODEX_MODEL",
      "GROK_MODEL",
      "PI_MODEL",
      // T52: per-role routing pins (agents/roles.ts) — absent = roles
      // resolve through the deployment default chain.
      "ROLE_MODEL_MAP",
      "ROLE_MODEL__ORCHESTRATOR",
      "ROLE_MODEL__EXPLORER",
      "ROLE_MODEL__FIXER",
      "ROLE_MODEL__REVIEWER",
      "ROLE_MODEL__DESIGNER",
      "SLACK_APPROVALS_CHANNEL",
      "SLACK_ROOM_OUTBOX_ENABLED",
      "SLACK_CANVAS_OWNERS",
      "SLACK_AGENT_SESSIONS_ENABLED",
      "SLACK_AGENT_SESSIONS_TEAM_ID",
      // Agent mailbox identity (default dev@tryshiba.dev).
      "AGENT_MAILBOX",
      "MEMORY_ENABLED",
      "TELEGRAM_APPROVERS",
      "TELEGRAM_CHAT_REPOS",
      "TELEGRAM_AGENT_HARNESS",
      "EMAIL_TASK_SENDERS",
      "EMAIL_TASK_EMPLOYEES",
      "EMAIL_TASK_REPOS",
      "EMPLOYEE_EMAIL_DOMAIN",
      "DISCORD_APPROVERS",
      "DISCORD_CHANNEL_REPOS",
      "DISCORD_AGENT_HARNESS",
      "TEAMS_APPROVERS",
      "TEAMS_CHANNEL_REPOS",
      "TEAMS_APP_TENANT_ID",
      "TEAMS_WORKSPACE_ID",
      "TEAMS_AGENT_HARNESS",
      "TEAMS_GRAPH_OAUTH_REDIRECT_URI",
      "TEAMS_GRAPH_ENCRYPTION_CERTIFICATE",
      "TEAMS_GRAPH_ENCRYPTION_CERTIFICATE_ID",
      "GMAIL_CLIENT_ID",
      "BETTER_AUTH_VERIFICATION_FROM",
      "GMAIL_REDIRECT_URI",
      "CONNECTOR_PROVIDER",
      "TTS_PROVIDER",
      "COMPOSIO_API_BASE_URL",
      "OPEN_CONNECTOR_URL",
    ]),
  },
});

export type WorkerEnv = Cloudflare.InferEnv<typeof Worker>;

export default Alchemy.Stack(
  "shiba-ai-coworker",
  {
    providers: Cloudflare.providers(),
    state:
      process.env.ALCHEMY_STATE_BACKEND === "cloudflare"
        ? Cloudflare.state()
        : Alchemy.localState(),
  },
  // Live stages adopt the wrangler-managed resources in place (the same
  // resources are declared 1:1, so adoption is a takeover of our own
  // worker/bindings, not a foreign one). Test stages never adopt — their
  // stage-suffixed names create fresh resources instead.
  Effect.gen(function* () {
    // The resource names above are derived from $ALCHEMY_STAGE at module
    // load; a `--stage` flag that disagrees with it would deploy
    // unsuffixed names from a non-live stage (or vice versa). Fail loudly
    // instead of colliding with live.
    const resolvedStage = yield* Alchemy.Stage;
    const envStage = process.env.ALCHEMY_STAGE;
    if (
      resolvedStage !== envStage &&
      !(envStage === undefined && LIVE_STAGE.test(resolvedStage))
    ) {
      yield* Effect.die(
        new Error(
          `alchemy stage mismatch: engine resolved stage '${resolvedStage}' but $ALCHEMY_STAGE is '${envStage ?? "(unset)"}'. ` +
            `Select the stage via $ALCHEMY_STAGE only — resource names are derived from it, so a diverging --stage would bypass the suffix.`,
        ),
      );
    }
    const worker = yield* Worker;
    // A queue with no consumer accepts messages and never runs them, so every consumer in
    // wrangler.jsonc has one here with the same limits (check-alchemy-drift.ts compares them).
    const ingest = yield* IngestQueue;
    const ingestDlq = yield* IngestDlq;
    const webhooks = yield* WebhookQueue;
    const webhooksDlq = yield* WebhookDlq;
    const email = yield* EmailQueue;
    const emailDlq = yield* EmailDlq;
    const jobs = yield* JobsQueue;
    const jobsDlq = yield* JobsDlq;
    // The locked Worker refuses each message, and a few refusals move a message to the dead letter
    // queue. So a locked install has no consumers, and its queues keep their messages.
    if (deployPhase === "open") {
      yield* Cloudflare.Queues.Consumer("IngestConsumer", {
        queueId: ingest.queueId,
        scriptName: worker.workerName,
        deadLetterQueue: ingestDlq.queueName,
        settings: { batchSize: 10, maxRetries: 5, retryDelay: 120 },
      });
      yield* Cloudflare.Queues.Consumer("WebhookConsumer", {
        queueId: webhooks.queueId,
        scriptName: worker.workerName,
        deadLetterQueue: webhooksDlq.queueName,
        settings: { batchSize: 10, maxRetries: 5 },
      });
      yield* Cloudflare.Queues.Consumer("EmailConsumer", {
        queueId: email.queueId,
        scriptName: worker.workerName,
        deadLetterQueue: emailDlq.queueName,
        settings: { batchSize: 5, maxRetries: 5 },
      });
      yield* Cloudflare.Queues.Consumer("JobsConsumer", {
        queueId: jobs.queueId,
        scriptName: worker.workerName,
        deadLetterQueue: jobsDlq.queueName,
        settings: { batchSize: 10, maxRetries: 3 },
      });
    }
    // The sibling is deployed separately from unmodified upstream source.
    if (!isPreview && process.env.OPEN_CONNECTOR_WORKER) {
      yield* worker.bind`OPEN_CONNECTOR`({
        bindings: [{ type: "service", name: "OPEN_CONNECTOR", service: process.env.OPEN_CONNECTOR_WORKER }],
      });
    }
    // Optional reviewed read-gateway service; this binding creates no sibling or credential.
    if (!isPreview && process.env.OPEN_CONNECTOR_READ_WORKER) {
      yield* worker.bind`OPEN_CONNECTOR_READ_GATEWAY`({
        bindings: [{ type: "service", name: "OPEN_CONNECTOR_READ_GATEWAY", service: process.env.OPEN_CONNECTOR_READ_WORKER }],
      });
    }
    // Scoped memory recall filters on `agent`; Vectorize ignores unindexed metadata.
    const memoryVectors = yield* MemoryVectors;
    yield* Cloudflare.Vectorize.MetadataIndex("MemoryAgentIndex", {
      indexName: memoryVectors.indexName,
      propertyName: "agent",
      indexType: "string",
    });
    // File, note and brain search filter on both of these (CONTEXT_VECTOR_FILTERS).
    const contextVectors = yield* ContextVectors;
    yield* Cloudflare.Vectorize.MetadataIndex("ContextWorkspaceIndex", {
      indexName: contextVectors.indexName,
      propertyName: "workspace",
      indexType: "string",
    });
    yield* Cloudflare.Vectorize.MetadataIndex("ContextKindIndex", {
      indexName: contextVectors.indexName,
      propertyName: "kind",
      indexType: "string",
    });
    if (DashboardAccess && MachineBypass) {
      yield* DashboardAccess;
      yield* MachineBypass;
    } else if (isLiveStage && deployPhase !== "locked") {
      yield* Effect.logWarning(
        "Cloudflare Access not managed here (set ACCESS_EMAILS): dashboard sign-in relies on BETTER_AUTH_SECRET.",
      );
    }
    const tokens = yield* AgentTokens;
    const base = workerOrigin;
    return {
      url: base,
      mcp: `${base}/mcp`,
      slackEvents: `${base}/api/slack/events`,
      githubWebhook: `${base}/api/github/webhook`,
      agentTokensNamespace: tokens.namespaceId,
    };
  }).pipe(Alchemy.AdoptPolicy.adopt(isLiveStage)),
);
