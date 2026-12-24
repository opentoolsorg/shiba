/**
 * Worker environment. Non-secret settings are plain vars from
 * wrangler.jsonc; credentials are Wrangler secrets and never leave
 * Worker code.
 */
import type { OpenCodeAgent } from "./agents/opencode-agent.js";
import type { WorkOrchestrator } from "./agents/orchestrator.js";
import type { Sandbox } from "./sandbox.js";
import type { ConversationRoom } from "./conversation-room-do.js";
import type { EmployeeRuntime } from "./employee-runtime-do.js";

export interface Env {
  /** Opt in to workspace or owner scoped Durable Object names during migration. */
  SHIBA_SCOPED_DO?: string;
  /** Optional outbound observability. No adapter is enabled by credentials alone. */
  SHIBA_ERROR_REPORTING?: string;
  SENTRY_DSN?: string;
  SHIBA_ANALYTICS?: string;
  POSTHOG_HOST?: string;
  POSTHOG_API_KEY?: string;
  SHIBA_OPEN_TELEMETRY?: string;
  OTEL_EXPORTER_OTLP_METRICS_ENDPOINT?: string;
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?: string;
  OTEL_EXPORTER_OTLP_HEADERS?: string;
  /** Cloudflare-provided immutable version metadata, never supplied by a caller. */
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp: string };
  AI: Ai;
  /**
   * Dynamic Worker Loader for Code Mode (`worker_loaders` in wrangler.jsonc)
   * — the isolate sandbox `run_code` executes generated JavaScript in.
   * Optional so local/typecheck without the binding degrades to no tool.
   */
  LOADER?: WorkerLoader;
  WorkOrchestrator: DurableObjectNamespace<WorkOrchestrator>;
  /** Per-owner, per-session live viewer presence and persisted chat stream deltas. */
  ConversationRoom: DurableObjectNamespace<ConversationRoom>;
  /** Provider-independent per-employee runtime coordination boundary. */
  EmployeeRuntime?: DurableObjectNamespace<EmployeeRuntime>;
  BrowserSession?: DurableObjectNamespace<import("./tools/browser-session-do.js").BrowserSession>;
  OpenCodeAgent: DurableObjectNamespace<OpenCodeAgent>;
  Sandbox: DurableObjectNamespace<Sandbox>;
  /** Optional isolated offline desktop namespace; absent means unavailable. */
  ComputerSession?: DurableObjectNamespace<import("./computer-session.js").ComputerSession>;
  SHIBA_SHARED_COMPUTER?: string;
  /** Default-off company brain extraction and read tools (`brain/`). */
  SHIBA_COMPANY_BRAIN?: string;
  /** One brain writer per workspace (`brain/brain-writer.ts`); absent means writes run inline. */
  BRAIN_WRITER?: DurableObjectNamespace<import("./brain/brain-writer.js").BrainWriter>;
  /** Default-off delivery of completed routine reports outside the dashboard. */
  SHIBA_ROUTINE_DELIVERY?: string;
  /** Default-off one-off reminders posted back into a conversation. */
  SHIBA_CONVERSATION_REMINDERS?: string;
  SHIBA_SHARED_COMPUTER_IMAGE?: string;
  /** Default-off hosted pages (`/api/pages`, `publish_page`, `/p/` serving). */
  SHIBA_HOSTED_PAGES?: string;
  /**
   * Optional hostname (no scheme) that serves hosted pages instead of the
   * dashboard host. Route it to this Worker without Cloudflare Access; the
   * Worker serves only page files there. Empty = pages share the dashboard host.
   */
  PAGES_HOST?: string;
  /** Default-off bounded standing reads through an operator-pinned service. */
  FOUNDER_AUTOMATIC_READS_ENABLED?: string;
  /** Separate opt-in native-owner restricted Stripe read lane. */
  FOUNDER_STRIPE_READS_ENABLED?: string;
  /** Worker-only purpose-separated encryption key; never a Stripe account key. */
  FOUNDER_STRIPE_CREDENTIAL_KEY?: string;
  /** Separate default-off Meta account reads; private Worker encryption only. */
  FOUNDER_META_READS_ENABLED?: string;
  FOUNDER_META_CREDENTIAL_KEY?: string;
  /** Default-off native-owner HubSpot fixed capture and private encryption. */
  FOUNDER_HUBSPOT_READS_ENABLED?: string;
  /** Separate standing consent for bounded private future comparisons. */
  FOUNDER_RECONCILIATION_SCHEDULES_ENABLED?: string;
  /** Separate two-human consent for combined scheduled-result Slack disclosure. */
  FOUNDER_RECONCILIATION_SLACK_ENABLED?: string;
  FOUNDER_HUBSPOT_CREDENTIAL_KEY?: string;
  OPEN_CONNECTOR_READ_GATEWAY?: Fetcher;
  /** Separate least-privilege read-lane runtime key; never the manual runtime key. */
  OPEN_CONNECTOR_READ_RUNTIME_TOKEN?: string;
  /** Reviewed one-operation keys selected by exact workspace and connection. */
  OPEN_CONNECTOR_SCOPED_READ_RUNTIME_TOKENS?: string;
  OPEN_CONNECTOR_READ_VERSION_ID?: string;
  OPEN_CONNECTOR_READ_MANIFEST_SHA256?: string;
  /** Bound to the Automations Durable Object class in wrangler.jsonc. */
  Automations: DurableObjectNamespace;
  /**
   * Bound to the Mailbox Durable Object class in wrangler.jsonc — one stub
   * per mailbox address, plus the shared `__directory__` registry stub.
   */
  Mailbox: DurableObjectNamespace;
  /** Singleton routing index for explicitly enabled per-employee email addresses. */
  EmailDirectory?: DurableObjectNamespace;
  /**
   * Bound to the Memory Durable Object class in wrangler.jsonc — one stub
   * per agent name plus the shared "global" registry that indexes fact ids
   * across agents (megaplan T8, see `memory-do.ts`).
   */
  Memory: DurableObjectNamespace;
  /**
   * T51: the LocalDispatch mailbox DO — the single serialized claim point
   * between a local runtime dispatch and the operator daemon that runs it.
   * Optional so a deployment without the local runtime (or a test env
   * without the binding) never resolves a stub it cannot serve.
   */
  LocalDispatch?: DurableObjectNamespace;
  /** Deployment-wide model connection catalog and purpose policy. */
  ModelConfig: DurableObjectNamespace;
  /** Per-user ChatGPT SIWC refresh + sign-in state. */
  ChatGptAuth?: DurableObjectNamespace;
  /** Per-user Antigravity / Cursor / xAI OAuth on the Providers card. */
  UserProviderOAuth?: DurableObjectNamespace;
  /** Hosted Space mini-apps (one DO stub per org:space id). */
  Spaces?: DurableObjectNamespace;
  /** Google OAuth client id for Antigravity sign-in (defaults to the public Antigravity IDE client). */
  GOOGLE_ANTIGRAVITY_CLIENT_ID?: string;
  /** Google OAuth client secret for Antigravity token exchange — Worker secret, never in the container. */
  GOOGLE_ANTIGRAVITY_CLIENT_SECRET?: string;
  /** Private launch/contributor registrations. */
  Waitlist: DurableObjectNamespace;
  /** Singleton holding the Discord bot's Gateway connection for mentions. */
  DISCORD_GATEWAY?: DurableObjectNamespace;
  /**
   * Vectorize index holding the 768-dim bge-base embedding for every banked
   * fact, keyed by fact id (megaplan T8). Index name `shiba-memory`; the
   * index itself is provisioned outside code
   * (`wrangler vectorize create shiba-memory --dimensions=768 --metric=cosine`,
   * then `wrangler vectorize create-metadata-index shiba-memory
   * --property-name=agent --type=string` so `?agent=` recall filters work).
   */
  MEMORY_VECTORS: VectorizeIndex;
  /**
   * Vectorize index `shiba-context` (768-dim, cosine): vectors of files, notes and company brain
   * facts, written only by `platform/context-vectors.ts`. Searches filter on `workspace` and
   * `kind`, so both need a string metadata index before the first vector is written.
   */
  CONTEXT_VECTORS: VectorizeIndex;
  /**
   * R2 bucket holding every inbound attachment body (keyed `emailId/partId`)
   * plus raw-source dumps of unparseable mail (`emailId/raw-source`). The
   * `email_attachments` manifest records which keys exist. Bucket name:
   * `shiba-attachments`; the bucket itself is provisioned outside code
   * (`wrangler r2 bucket create`).
   */
  ATTACHMENTS: R2Bucket;
  /** Private ZIP bundles produced by ephemeral workspaces. */
  ARTIFACTS?: R2Bucket;
  /** Worker-only HMAC key for bounded artifact download capabilities. */
  ARTIFACT_SIGNING_KEY?: string;
  /**
   * KV namespace of agent bearer-token records keyed `tok_<sha256(raw)>` —
   * the raw token is never stored (megaplan T4, see `agent-tokens.ts`).
   * Namespace id is a wrangler.jsonc placeholder until
   * `wrangler kv namespace create AGENT_TOKENS` runs.
   */
  AGENT_TOKENS: KVNamespace;
  /**
   * D1 audit log for MCP tool calls — one row per call with a hashed args
   * fingerprint, never the args (megaplan T4, see `audit.ts`). Placeholder
   * database_id until `wrangler d1 create shiba-audit` runs.
   */
  AGENT_AUDIT: D1Database;
  /**
   * Optional. Pre-auth rate limit on `/mcp` (wrangler `ratelimits` binding):
   * `verifyToken` costs a KV read per request, so an unauthenticated flood
   * would be a quota-exhaustion vector. Keyed on `cf-connecting-ip`.
   */
  MCP_RATE_LIMIT?: RateLimit;
  /** Optional dedicated OAuth issuance limit; absent bindings deny issuance. */
  OAUTH_RATE_LIMIT?: RateLimit;
  /** Comma-separated exact HTTPS destination hostnames trusted for outbound MCP. Empty means disabled. */
  MCP_TRUSTED_HOSTS?: string;
  /** Optional vendor-registered client IDs for curated remote MCP OAuth. */
  MCP_OAUTH_CLIENT_STRIPE?: string;
  MCP_OAUTH_CLIENT_NOTION?: string;
  MCP_OAUTH_CLIENT_SENTRY?: string;
  MCP_OAUTH_CLIENT_POSTHOG?: string;
  MCP_OAUTH_CLIENT_FIGMA?: string;
  MCP_OAUTH_CLIENT_JIRA_ATLASSIAN?: string;
  /**
   * Optional. Workers Browser Rendering endpoint (wrangler `browser` binding,
   * megaplan T33). `puppeteer.launch()` accepts the Fetcher shape directly;
   * typed as Fetcher so tests can stub it without @cloudflare/puppeteer types.
   * Absent = preview screenshot capture disabled (fail-safe, never fails a run).
   */
  BROWSER?: Fetcher;
  /**
   * Optional. Outbound email sender the approval-gated `email_send`
   * executor uses (megaplan T7, `send_email` binding in wrangler.jsonc).
   * Requires Email Routing's Email Sending enabled on the account; the
   * email approval bridge reports unready while it is unset so queued
   * sends cannot strand behind an approval nothing can execute.
   */
  SEND_EMAIL?: SendEmail;
  /** Preview only: record transactional mail without sending it. Never enable in production. */
  SHIBA_EMAIL_DRY_RUN?: string;
  /** Preview only: log full dry-run links. Requires SHIBA_EMAIL_DRY_RUN=1. */
  SHIBA_EMAIL_DRY_RUN_LOG_LINKS?: string;
  ASSETS: Fetcher;
  /** AI Gateway id. Default "default". */
  GATEWAY_ID: string;
  /** Model id for the parent planning agent (Workers AI id). */
  ORCHESTRATOR_MODEL: string;
  /** Optional Workers AI override for the PR review lane's reasoning pass. */
  REVIEW_MODEL?: string;
  /**
   * Coding-model override for the delegated review runs the built-in
   * pull_request lane queues (provider/model form). Defaults to
   * opencode-go/gpt-6.1-sol — the opencodex Sol lane served through the
   * opencode-go gateway subscription. ROLE_MODEL__REVIEWER still wins.
   */
  REVIEW_RUN_MODEL?: string;
  /** Optional Workers AI override for plan-only runs. */
  PLAN_MODEL?: string;
  /** Optional Workers AI override for UI-copy passes. */
  UI_MODEL?: string;
  /** Shared secret that verifies Sentry issue-alert webhooks (HMAC or token header). */
  SENTRY_WEBHOOK_SECRET?: string;
  /** Default repository a Sentry fix run targets when the alert omits one. */
  SENTRY_REPO_URL?: string;
  /** Coding model in provider/model format, e.g. google/gemini-3.5-flash-lite. */
  CODING_MODEL: string;
  /** Optional default model for the claude-code harness, e.g. anthropic/claude-sonnet-4-6. */
  CLAUDE_CODE_MODEL?: string;
  /** Optional default model for the codex harness, e.g. openai/gpt-5.3-codex. */
  CODEX_MODEL?: string;
  /** Optional default model for the grok harness, e.g. xai/grok-4.6. */
  GROK_MODEL?: string;
  /** When "1", a close routing margin may call grok-4.7 once at temperature 0. Default off. */
  SHIBA_ROUTER_CLASSIFY?: string;
  /** Optional default model for the pi harness, e.g. anthropic/claude-sonnet-4-6. */
  PI_MODEL?: string;
  /** Optional default model for the builtin (Shiba agent) harness, e.g. deepseek/deepseek-chat. */
  BUILTIN_MODEL?: string;
  /**
   * Optional per-role routing pins (T52, `agents/roles.ts`). A delegation
   * carrying `role` resolves harness+model from `ROLE_MODEL_MAP` (one JSON
   * object, e.g. {"fixer":{"harness":"opencode","model":"opencode-go/deepseek-v3.2"}}),
   * then the role's `ROLE_MODEL__<ROLE>` var ("harness/model" or bare
   * "harness"), then the deployment defaults. All optional; all read at
   * intake — a bad pin fails the request before an approval is minted.
   */
  ROLE_MODEL_MAP?: string;
  ROLE_MODEL__ORCHESTRATOR?: string;
  ROLE_MODEL__EXPLORER?: string;
  ROLE_MODEL__FIXER?: string;
  ROLE_MODEL__REVIEWER?: string;
  ROLE_MODEL__DESIGNER?: string;
  /** Optional kill switch. "false"/"0"/"off" stops every automation firing. */
  AUTOMATIONS_ENABLED?: string;
  /**
   * Optional kill switch for run-end session distillation into long-term
   * memory (megaplan T10, see `session-distill.ts`). Unset means enabled;
   * "false"/"0"/"off" disables the Memory DO writes — never the run.
   */
  MEMORY_ENABLED?: string;
  /** Agent harness: "opencode" (default), "claude-code", or "codex". */
  AGENT_HARNESS?: string;
  /** Per-lane harness overrides; fall back to AGENT_HARNESS when unset. */
  TELEGRAM_AGENT_HARNESS?: string;
  DISCORD_AGENT_HARNESS?: string;
  /** Optional. Harness for Slack-originated runs; defaults to AGENT_HARNESS, then "claude-code". */
  SLACK_AGENT_HARNESS?: string;
  /** Default employee slug when chat text omits `bot:<slug>` (Slack/Discord/Telegram). */
  CHAT_EMPLOYEE_DEFAULT?: string;
  /** Org partition for chat-resolved employee profiles; defaults to self-hosted. */
  CHAT_EMPLOYEE_ORG_ID?: string;
  /** Dashboard actor id whose employee-tool grants apply to chat thread orchestrators. */
  CHAT_EMPLOYEE_ACTOR?: string;
  /** "sandbox" (default), "computer" (preview-only refusal), or "local". */
  RUNTIME?: string;
  /**
   * T51 opt-in flag (§18.13): "1" admits `runtime: "local"` at intake and
   * opens the /api/local daemon surface. Off by default — absent, every
   * local-runtime request refuses 403 before any approval exists.
   */
  SHIBA_LOCAL_RUNTIME?: string;
  /** Opt-in owner-bound personal machines; no deployment provider or account fallback. */
  SHIBA_PERSONAL_LOCAL_EXECUTION?: string;
  /** Explicit operator-funded, bounded native team text turns. Default off. */
  SHIBA_TEAM_MODEL_SESSIONS?: string;
  /** Server-derived collaboration agent realtime presence. Exactly "1" enables; default off. */
  SHIBA_AGENT_PRESENCE_V2?: string;
  /** In-chat control commands (!stop, !fast, !deep, !mute, !unmute, !help) in channel intakes. Exactly "1" enables; default off. */
  SHIBA_CHAT_COMMANDS?: string;
  /** Connect links posted in chat when a run needs an app account. Exactly "1" enables; default off. */
  SHIBA_CONNECT_FROM_CHAT?: string;
  /**
   * Pending-approvals candidate index: "off" (default) | "shadow" | "on".
   * "on" is treated exactly like "shadow"; /api/approvals never serves from the index.
   */
  SHIBA_APPROVAL_INDEX?: string;
  /** Proactive check-ins and the weekly digest: "1" lets the job tick send them. Default off. */
  SHIBA_CHECKINS?: string;
  /** Exact supported Workers AI model; changes invalidate prior funding grants. */
  SHIBA_TEAM_MODEL_MODEL?: string;
  /** Reason Network local companion dispatch is explicitly disabled unless set to "1". */
  REASON_NETWORK_ENABLED?: string;
  /** verify-shiba: "1" runs deterministic publish/review without containers. */
  SHIBA_VERIFY_STANDIN?: string;
  /**
   * T51 daemon credential: the bearer the operator's `shiba local` daemon
   * presents on /api/local/claim and /api/local/result. Unset = the
   * surface refuses every request even when the flag is on.
   */
  LOCAL_ADAPTER_TOKEN?: string;
  /** T52 HMAC key for dashboard-minted pairing tokens; falls back to LOCAL_ADAPTER_TOKEN. */
  PAIRING_SECRET?: string;
  /**
   * Deploy-time container size. Must match wrangler `containers.instance_type`.
   * lite | basic | standard-1 | standard-2 | standard-3 | standard-4.
   */
  INSTANCE_TYPE?: string;
  /**
   * Sandbox backend for run containers: `cloudflare` (default) or `docker-local`.
   * Providers without edge egress enforcement require SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1.
   */
  SHIBA_SANDBOX_PROVIDER?: string;
  SHIBA_SANDBOX_TIMEOUT_MS?: string;
  SHIBA_SANDBOX_REGION?: string;
  /** Comma-separated hostnames merged into egress pins where supported. */
  SHIBA_SANDBOX_EGRESS_ALLOWLIST?: string;
  /** Comma-separated KEY=value pairs forwarded into sandbox exec (non-secret). */
  SHIBA_SANDBOX_ENV_PASSTHROUGH?: string;
  /** Custom sandbox provider plugin module (registerSandboxProvider from @shiba/sandbox). */
  SHIBA_SANDBOX_PLUGIN?: string;
  /** When `SHIBA_SANDBOX_PROVIDER=e2b` stub: `1` = mock instance (tests). */
  SHIBA_E2B_MOCK?: string;
  /** Opt-in for docker-local / hosted sandboxes that cannot enforce Worker egress. */
  SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS?: string;
  /** Image for docker-local provider (defaults to `shiba-sandbox:local`). */
  SHIBA_DOCKER_SANDBOX_IMAGE?: string;
  /** Hostname or IP for docker-local preview URLs (default 127.0.0.1). */
  SHIBA_DOCKER_PREVIEW_HOST?: string;
  /**
   * When `SHIBA_SANDBOX_PROVIDER=computesdk`, selects the ComputeSDK backend
   * (e2b, modal, daytona, …). Requires a Node/Bun control plane — not Worker edge.
   */
  SHIBA_COMPUTESDK_PROVIDER?: string;
  /**
   * When set, the Worker proxies ComputeSDK sandbox ops to this Node/Bun runner
   * (`scripts/computesdk-runner.ts`) instead of loading computesdk in-process.
   */
  SHIBA_COMPUTESDK_RUNNER_URL?: string;
  /** Bearer token for the ComputeSDK runner — never logged. */
  SHIBA_COMPUTESDK_RUNNER_TOKEN?: string;
  /** ComputeSDK / E2B — never logged. */
  E2B_API_KEY?: string;
  MODAL_TOKEN_ID?: string;
  MODAL_TOKEN_SECRET?: string;
  DAYTONA_API_KEY?: string;
  CLOUDFLARE_SANDBOX_URL?: string;
  CLOUDFLARE_SANDBOX_API_KEY?: string;
  VERCEL_TOKEN?: string;
  VERCEL_OIDC_TOKEN?: string;
  /**
   * Optional. This Worker's public hostname (no scheme), used by T33 to mint
   * sandbox preview URLs (`sandbox.exposePort`) and to form the absolute
   * screenshot link embedded in published PRs. Empty/unset = capture skipped.
   */
  WORKER_HOSTNAME?: string;
  /**
   * Optional. The agent's mailbox identity — the address `latest_verification`
   * scans when no `mailbox` arg is given, so a run agent can read OTP codes
   * and magic sign-in links during third-party logins. Default
   * `dev@tryshiba.dev`; the address must still be registered in the Inbox
   * and assigned to the calling principal like every other mailbox.
   */
  AGENT_MAILBOX?: string;
  /** Optional. Verifies Slack callbacks; unset disables all Slack routes. */
  SLACK_SIGNING_SECRET?: string;
  /** Optional. Comma-separated Slack user ids allowed to approve; unset = nobody. */
  SLACK_APPROVERS?: string;
  /** Optional. Worker-only bot token for verified Slack replies, cards and opt-in session status. */
  SLACK_BOT_TOKEN?: string;
  WEBPUSH_VAPID_PUBLIC_KEY?: string;
  WEBPUSH_VAPID_PRIVATE_KEY?: string;
  WEBPUSH_VAPID_SUBJECT?: string;
  /** Set to "0" to disable automatically attaching outputs to source chat threads. */
  SHIBA_CHANNEL_OUTPUT_DELIVERY?: string;
  /** "1" accepts free-text Telegram task requests (private chats, addressed group messages). */
  SHIBA_TELEGRAM_FREE_TEXT?: string;
  /** "1" delivers run output files into Teams conversations. */
  SHIBA_TEAMS_FILE_UPLOAD?: string;
  /** "1" lets the Teams adapter read history through Microsoft Graph. */
  SHIBA_TEAMS_GRAPH_HISTORY?: string;
  /** "1" lets approved outbound email carry frozen workspace file attachments. */
  SHIBA_EMAIL_ATTACHMENTS?: string;
  /** Managed installations are opt-in; credentials stay in encrypted Worker storage. */
  SLACK_INSTALLATIONS_ENABLED?: string;
  /** Explicit operator opt-in for separately consented private coworker notices. */
  SLACK_COWORKER_PRIVATE_STATUS_ENABLED?: string;
  SLACK_OAUTH_APP_ID?: string;
  SLACK_OAUTH_CLIENT_ID?: string;
  SLACK_OAUTH_REDIRECT_URI?: string;
  SLACK_OAUTH_PKCE_ENABLED?: string;
  SLACK_OAUTH_QUERY_REDACTION_VERIFIED?: string;
  SLACK_INSTALLATION_KEYRING?: string;
  SLACK_LEGACY_MODE_ENABLED?: string;
  SLACK_LEGACY_TEAM_ID?: string;
  SLACK_LEGACY_APP_ID?: string;
  /** Native agent sessions are dark unless exactly `true`; requires an agent-enabled Slack installation. */
  SLACK_AGENT_SESSIONS_ENABLED?: string;
  /** Exact single Slack workspace allowed for optional native session status. */
  SLACK_AGENT_SESSIONS_TEAM_ID?: string;
  /**
   * Optional. Channel id email-kind approval cards post to. Run approvals
   * mint inside a Slack thread and post their card there; email approvals
   * mint with no thread context, so their cards need a configured channel.
   * Unset = the dashboard Approvals surface is their only resolve path.
   */
  SLACK_APPROVALS_CHANNEL?: string;
  /** Optional. Must be exactly `true` to enable approved collaboration-room outbox delivery. */
  SLACK_ROOM_OUTBOX_ENABLED?: string;
  /** Exact Slack team/channel to Access owner/viewer policy for canvas and collaboration imports. Empty or invalid fails closed. */
  SLACK_CANVAS_OWNERS?: string;
  /** Optional. Daily USD budget for the /api/usage report's budget line. */
  USAGE_BUDGET_USD?: string;
  /** Optional. JSON map `{channelId: "https://github.com/owner/repo"}` for bare mentions. */
  SLACK_CHANNEL_REPOS?: string;
  /** Optional. Telegram bot token from BotFather; unset disables the Telegram route. */
  TELEGRAM_BOT_TOKEN?: string;
  /** Optional. setWebhook secret_token, checked on the X-Telegram-Bot-Api-Secret-Token header only. */
  TELEGRAM_WEBHOOK_SECRET?: string;
  /** Optional. Comma-separated Telegram numeric user ids allowed to approve; unset = nobody. */
  TELEGRAM_APPROVERS?: string;
  /** Optional. JSON map `{chatId: "https://github.com/owner/repo"}` for commands without a URL. */
  TELEGRAM_CHAT_REPOS?: string;
  /** Optional. Exact sender addresses allowed to email task requests; unset = off. */
  EMAIL_TASK_SENDERS?: string;
  /** Optional. JSON map of registered mailbox addresses to saved employee IDs or slugs. */
  EMAIL_TASK_EMPLOYEES?: string;
  /** Optional. JSON map `{mailbox: "https://github.com/owner/repo"}` for emailed tasks without a URL. */
  EMAIL_TASK_REPOS?: string;
  /** Optional public domain whose Email Routing catch-all serves per-employee addresses. */
  EMPLOYEE_EMAIL_DOMAIN?: string;
  /** Optional. Teams bot (Entra app registration) id; with TEAMS_APP_PASSWORD enables POST /api/teams/messages. */
  TEAMS_APP_ID?: string;
  /** Optional. Teams bot client secret; used only for the Bot Framework client-credentials token. */
  TEAMS_APP_PASSWORD?: string;
  /** Optional. Microsoft Entra tenant ID of the single-tenant bot and allowed Teams tenant. */
  TEAMS_APP_TENANT_ID?: string;
  /** Optional. Native Shiba workspace whose owners can connect the deployment's Teams bot. */
  TEAMS_WORKSPACE_ID?: string;
  /** Optional. Comma-separated Teams user ids (Entra object ids) allowed to approve; unset = nobody. */
  TEAMS_APPROVERS?: string;
  /** Optional. JSON map of Teams conversation id to GitHub repo URL. */
  TEAMS_CHANNEL_REPOS?: string;
  /** Optional. Teams harness override (blank = AGENT_HARNESS). */
  TEAMS_AGENT_HARNESS?: string;
  /** Optional. OAuth redirect URI for delegated Microsoft Graph reply-as-self grants. */
  TEAMS_GRAPH_OAUTH_REDIRECT_URI?: string;
  /** Optional base64 public certificate Microsoft Graph uses for encrypted subscription resource data. */
  TEAMS_GRAPH_ENCRYPTION_CERTIFICATE?: string;
  /** Optional operator-chosen certificate identifier (max 128 chars) for Graph encrypted notifications. */
  TEAMS_GRAPH_ENCRYPTION_CERTIFICATE_ID?: string;
  /** Optional PKCS#8 private key used only inside the Worker to decrypt Graph subscription resource data. */
  TEAMS_GRAPH_ENCRYPTION_PRIVATE_KEY?: string;
  /** Optional. Discord application public key (hex); verifies interactions, unset disables the route. */
  DISCORD_PUBLIC_KEY?: string;
  /** Optional. Discord bot token, used only to post run progress back into the channel. */
  DISCORD_BOT_TOKEN?: string;
  /** Optional. Comma-separated Discord user ids allowed to approve; unset = nobody. */
  DISCORD_APPROVERS?: string;
  /** Optional. Discord application (client) id; with DISCORD_CLIENT_SECRET enables the dashboard install flow and limits Shiba to installed servers. */
  DISCORD_CLIENT_ID?: string;
  /** Optional. Discord OAuth2 client secret; used only by the Worker for the install code exchange. */
  DISCORD_CLIENT_SECRET?: string;
  /** Optional. OAuth2 redirect URI registered in the Discord portal; default is this origin's /api/discord/installations/callback. */
  DISCORD_OAUTH_REDIRECT_URI?: string;
  /**
   * Optional. Comma-separated dashboard user ids (Access emails) allowed to
   * resolve approvals that are NOT scoped to a caller's own web session —
   * shared/"default" orchestrator approvals (email, automations, queued runs).
   * Unset/empty = nobody may decide them. Web-session approvals stay bound to
   * the session owner regardless.
   */
  DASHBOARD_APPROVERS?: string;
  /** Optional. JSON map `{channelId: "https://github.com/owner/repo"}` for commands without a repo. */
  DISCORD_CHANNEL_REPOS?: string;
  /** Optional. TypeSafe System One key for `run_when`; unset falls back to Workers AI. */
  TYPESAFE_API_KEY?: string;
  /** Optional. Required only to open pull requests. Never sent to containers. */
  GITHUB_TOKEN?: string;
  /** Optional GitHub API origin. Local verify points this at a stub. Defaults to api.github.com. */
  GITHUB_API_BASE?: string;
  /** Inline review comment floor: high | medium | low. Default medium. */
  REVIEW_INLINE_THRESHOLD?: string;
  /** Optional GitHub App id (multi-repo installs). Used with GITHUB_APP_PRIVATE_KEY. */
  GITHUB_APP_ID?: string;
  /** PEM private key for the GitHub App (Worker-only). */
  GITHUB_APP_PRIVATE_KEY?: string;
  /** Default installation id when GITHUB_APP_REPO_INSTALLATIONS omits a repo. */
  GITHUB_APP_INSTALLATION_ID?: string;
  /** JSON map `{"owner/repo": installationId}` for per-repo App tokens. */
  GITHUB_APP_REPO_INSTALLATIONS?: string;
  /** Optional Linear agent session webhook HMAC secret. */
  LINEAR_WEBHOOK_SECRET?: string;
  /** Optional Linear API key or OAuth access token for agent activities. */
  LINEAR_API_KEY?: string;
  LINEAR_OAUTH_ACCESS_TOKEN?: string;
  /** Default GitHub repo URL for Linear session runs (approval-gated). */
  LINEAR_DEFAULT_REPO_URL?: string;
  /** Local mock only: accept unsigned Linear webhooks when secret is unset. */
  LINEAR_ALLOW_UNSIGNED_WEBHOOK?: string;
  /** Optional PAT with `project` scope for Projects v2 board sync (github-project.ts). */
  GITHUB_PROJECT_TOKEN?: string;
  /** Projects v2 board number on the repo owner; PRs land here when both are set. */
  GITHUB_PROJECT_NUMBER?: string;
  /** Optional. Server-side credential for AI Gateway. Never sent to containers. */
  AI_GATEWAY_TOKEN?: string;
  /**
   * Emergency stop for hosted inference: "1"/"true"/"on" refuses AI Gateway
   * provider traffic and Workers AI team-model turns the deployment pays for.
   * Personal keys, plan subscriptions and local daemons keep working.
   */
  SHIBA_HOSTED_PROVIDER_KILL_SWITCH?: string;
  /**
   * Client-owned model access: "1"/"true"/"on" refuses model calls the
   * deployment would pay for (its AI Gateway token and deployment-owned model
   * connections). Personal keys, team workspace model keys, plan
   * subscriptions, custom endpoints and paired local computers keep working,
   * and credits then cover compute only.
   */
  SHIBA_CLIENT_MODEL_KEYS_ONLY?: string;
  /**
   * One yes/no for whether runs paid for by a plan subscription or paired local
   * daemon also stop at zero credits. Unset = yes (every lane stops); "0" exempts them.
   */
  SHIBA_CREDITS_GATE_USER_FUNDED_RUNS?: string;
  /** Optional. Stripe secret key for workspace credit top-ups; Worker-only, never sent to the dashboard or containers. */
  STRIPE_SECRET_KEY?: string;
  /** Optional. Stripe webhook signing secret (whsec_…) for /api/billing/stripe/webhook. */
  STRIPE_WEBHOOK_SECRET?: string;
  /** Optional. Stripe Billing Portal configuration id (bpc_…); unset uses the account default. */
  STRIPE_PORTAL_CONFIGURATION_ID?: string;
  /**
   * Optional. Stripe recurring price ids (price_…) for the Shiba Cloud plans.
   * A plan whose price is unset cannot be bought; the trial needs none.
   */
  STRIPE_PRICE_STARTER?: string;
  STRIPE_PRICE_BUSINESS?: string;
  STRIPE_PRICE_SCALE?: string;
  /** Worker-only root for purpose-derived internal signatures. */
  INTERNAL_SIGNING_KEY?: string;
  /** Optional dedicated HS256 secret for paired-device access JWTs; falls back to BETTER_AUTH_SECRET or INTERNAL_SIGNING_KEY in self-hosted single-worker deployments. */
  DEVICE_TOKEN_SECRET?: string;
  /** One-release grace: defaults to "1"; set "0" to reject legacy signatures. */
  SHIBA_LEGACY_SIGNING_FALLBACK?: string;
  /**
   * Personal Claude subscription kill switch: exactly "0" disables the lane.
   * Unset allows per-user storage. Legacy operator routes still require "1".
   */
  SHIBA_CLAUDE_SUBSCRIPTION?: string;
  /**
   * T48 credential: the operator's `claude setup-token` output, stored as a
   * Wrangler secret and read only by the subscription egress branch —
   * the container holds a placeholder credentials.json, never the token.
   * Named accounts: CLAUDE_SUBSCRIPTION_TOKEN_<ACCOUNT> (resolved by name,
   * not declared here). Unset means no subscription account is provisioned.
   */
  CLAUDE_SUBSCRIPTION_TOKEN?: string;
  /** T48: per-deploy model override for the claude-subscription harness. */
  CLAUDE_SUBSCRIPTION_MODEL?: string;
  /**
   * Personal ChatGPT subscription kill switch: exactly "0" disables the lane.
   * Unset allows per-user storage. Legacy operator routes still require "1".
   */
  SHIBA_CODEX_SUBSCRIPTION?: string;
  /**
   * T49 credential: the auth.json file contents produced by `codex login`,
   * stored verbatim as a Wrangler secret and read only by the subscription
   * egress branch — the container's CODEX_HOME holds a stub auth.json,
   * never the real tokens. Named accounts:
   * CODEX_SUBSCRIPTION_AUTH_JSON_<ACCOUNT> (resolved by name).
   */
  CODEX_SUBSCRIPTION_AUTH_JSON?: string;
  /** T49: per-deploy model override for the codex-subscription harness. */
  CODEX_SUBSCRIPTION_MODEL?: string;
  /**
   * AES-256 key (64 hex chars) for per-user subscription auth.json blobs on
   * AGENT_AUDIT D1. When set, codex-subscription is registered and users
   * connect via Settings → Providers (unless the subscription kill switch is 0).
   */
  MODEL_CREDENTIAL_KEY?: string;
  /** Optional JSON {current: kid, keys: {kid: hex64}}; keep legacy master keys unchanged. */
  VAULT_KEYRING?: string;
  /** Exactly "1" enables keyed vault writes; unset preserves rollback-compatible ciphertext. */
  VAULT_WRITE_V2?: string;
  /**
   * Local dev only: shared secret between `scripts/oauth-loopback.ts` and
   * `/api/dev/oauth-loopback` POST (minted into `.dev.vars` by `pnpm dev`).
   */
  SHIBA_DEV_OAUTH_LOOPBACK_SECRET?: string;
  /**
   * When "1", ChatGptAuth may run OAuth exchange/refresh inside a short-lived
   * auth sandbox when Worker fetches to auth.openai.com get a bot challenge.
   */
  SHIBA_CHATGPT_SIWC_SANDBOX_OAUTH?: string;
  /**
   * When "1", users may opt into codex login --device-auth on a per-user
   * sandbox volume instead of Worker-stored SIWC tokens.
   */
  SHIBA_CODEX_DEVICE_AUTH?: string;
  /**
   * When "1", deployment-wide CODEX_SUBSCRIPTION_AUTH_JSON Worker secrets
   * remain the codex-subscription credential fallback (single-operator mode).
   */
  SHIBA_SINGLE_USER?: string;
  /**
   * Personal Antigravity subscription kill switch: exactly "0" disables the lane.
   * Unset allows ready per-user OAuth storage. Operator routes require "1".
   */
  SHIBA_ANTIGRAVITY_SUBSCRIPTION?: string;
  /** T50: per-deploy model override for the antigravity-subscription harness. */
  ANTIGRAVITY_SUBSCRIPTION_MODEL?: string;
  /**
   * Personal Cursor subscription kill switch: exactly "0" disables the lane.
   * Unset allows ready per-user OAuth storage. Operator routes require "1".
   */
  SHIBA_CURSOR_SUBSCRIPTION?: string;
  /**
   * Credential: the operator's Cursor Agent API key (cursor.com settings),
   * stored as a Wrangler secret and read only by the subscription egress
   * branch — the container holds a dummy CURSOR_API_KEY, never the token.
   * Named accounts: CURSOR_SUBSCRIPTION_TOKEN_<ACCOUNT> (resolved by name,
   * not declared here). Unset means no subscription account is provisioned.
   */
  CURSOR_SUBSCRIPTION_TOKEN?: string;
  /** Per-deploy model override for the cursor-subscription lane. */
  CURSOR_SUBSCRIPTION_MODEL?: string;
  /** Per-deploy default for the `acp` registry lane (an `acp/<id>` model id). */
  ACP_MODEL?: string;
  /** Optional. Verifies incoming GitHub webhook signatures. */
  GITHUB_WEBHOOK_SECRET?: string;
  /**
   * Optional. Bearer token for POST /api/trigger — external HTTP clients
   * (e.g. an iPhone Apple Shortcut) queue approvals with it. Unset disables
   * the route with a 503.
   */
  TRIGGER_TOKEN?: string;
  /**
   * Optional. When set, require Cloudflare Access identity on every path
   * except authenticated integrations. When both Access settings are unset,
   * only loopback requests bypass identity checks.
   */
  REQUIRE_ACCESS?: string;
  /** Preview-only public static shell; never grants API identity or execution. */
  OPEN_DASHBOARD?: string;
  /**
   * Optional. Access application AUD tag. When set, identity comes only from a
   * verified `Cf-Access-Jwt-Assertion`, and Access is required as with REQUIRE_ACCESS.
   */
  ACCESS_AUD?: string;
  /**
   * Optional. Turns on the built-in dashboard auth lane (better-auth.ts):
   * email+password accounts and signed-cookie sessions served at
   * /api/auth/*, backed by the AGENT_AUDIT D1 database. The library
   * requires ≥32 chars — anything shorter is treated as unset and the gate
   * fails closed as before. Access still takes precedence when configured.
   */
  BETTER_AUTH_SECRET?: string;
  /**
   * Optional. Canonical public URL of the dashboard (e.g.
   * `https://app.tryshiba.dev`), used by Better Auth for cookie scope and
   * origin validation. Unset falls back to each request's own origin.
   */
  BETTER_AUTH_URL?: string;
  /** Dashboard social sign-in; each provider needs both credentials. */
  BETTER_AUTH_GOOGLE_CLIENT_ID?: string;
  BETTER_AUTH_GOOGLE_CLIENT_SECRET?: string;
  /** Slack OpenID sign-in, independent of Slack app installation. */
  BETTER_AUTH_SLACK_CLIENT_ID?: string;
  BETTER_AUTH_SLACK_CLIENT_SECRET?: string;
  /**
   * Optional. Required on a public hostname before the first dashboard
   * account, unless BETTER_AUTH_OWNER_EMAIL is set. The sign-up form sends
   * it as `x-shiba-bootstrap-token`. Loopback may create the first account
   * without it.
   */
  BETTER_AUTH_BOOTSTRAP_TOKEN?: string;
  /**
   * Optional. Allowlisted email for the first dashboard account. Compared
   * case-insensitively. Public hosts refuse every other address.
   */
  BETTER_AUTH_OWNER_EMAIL?: string;
  /** Verified email sender for invitation enrollment; absent keeps enrollment unavailable. */
  BETTER_AUTH_VERIFICATION_FROM?: string;
  /** Gmail read-only OAuth. Absent/invalid config fails closed; no generic auth accounts. */
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  /** Exact registered /api/connections/gmail/callback URL; never derived from a request. */
  GMAIL_REDIRECT_URI?: string;
  /** 32 random bytes encoded as 64 hex characters; AES-GCM-256 refresh-token key. */
  GMAIL_TOKEN_KEY?: string;
  /**
   * Optional. Comma-separated ACP registry agent ids the generic `acp`
   * harness may spawn (`*` = all). Absent or empty = the lane is dark —
   * registry agents are arbitrary binaries, so admission is closed by
   * default.
   */
  ACP_REGISTRY_ALLOWLIST?: string;
  /**
   * Optional. Operator-pinned snapshot of the ACP registry index
   * (cdn.agentclientprotocol.com/registry/v1/latest/registry.json),
   * stored verbatim as a JSON string. Resolution is offline: the worker
   * never fetches the registry at admit time.
   */
  ACP_REGISTRY_JSON?: string;
  /**
   * Phase 2b: when "1"/"true", raise in-app concurrency toward wrangler
   * `max_instances` (still bounded by daily budget when set).
   */
  SHIBA_ELEVATED_CONCURRENCY?: string;
  /** Phase 2b: optional UTC-day USD cap on summed run.usage.costUsd. */
  SHIBA_DAILY_CONTAINER_BUDGET_USD?: string;
  /** Connector adapter selection: composio, openconnector (explicit legacy adapter), or none. Unset preserves a configured legacy deployment, otherwise composio. */
  CONNECTOR_PROVIDER?: string;
  COMPOSIO_API_KEY?: string;
  /** Test/self-host override; production uses the pinned Composio API origin. */
  COMPOSIO_API_BASE_URL?: string;
  /** Review metadata only; never enables non-OAuth execution. */
  OPEN_CONNECTOR_OPERATOR_REVIEW_ENABLED?: string;
  /** Optional sibling Worker; preferred over OPEN_CONNECTOR_URL. */
  OPEN_CONNECTOR?: Fetcher;
  OPEN_CONNECTOR_URL?: string;
  OPEN_CONNECTOR_ADMIN_TOKEN?: string;
  OPEN_CONNECTOR_RUNTIME_TOKEN?: string;
  /** WS01 platform queues — consumers attach in later workstreams. */
  INGEST_QUEUE?: Queue;
  WEBHOOK_QUEUE?: Queue;
  EMAIL_QUEUE?: Queue;
  JOBS_QUEUE?: Queue;
  SLACK_IMPORT_WORKFLOW?: Workflow;
  SLACK_MEDIA_WORKFLOW?: Workflow<import("./slack-media-output.js").SlackMediaWorkflowInput>;
  AUTOMATION_RUN_WORKFLOW?: Workflow;
  MEETING_SUMMARY_WORKFLOW?: Workflow<import("./meeting-capture.js").MeetingSummaryWorkflowInput>;
  MEETING_SUMMARY_MODEL?: string;
  /** General file storage (WS07); distinct from run-scoped ARTIFACTS. */
  FILES?: R2Bucket;
  /** Workspace-scoped live update fan-out (hibernatable WebSockets). */
  WorkspaceEvents?: DurableObjectNamespace;
  /** One private query copy per uploaded CSV version, for Employees → Jobs → Ask a file. */
  DataTable?: DurableObjectNamespace;
  AUTH_RATE_LIMIT?: RateLimit;
  UPLOAD_RATE_LIMIT?: RateLimit;
  /** Optional per-connection limit on live "Test connection" probes; absent falls back to an in-isolate cooldown. */
  CONNECTION_TEST_RATE_LIMIT?: RateLimit;
  /** Maximum single file upload bytes (default 50 MB). */
  FILES_MAX_UPLOAD_BYTES?: string;
  /** Optional deployment OIDC sign-in; enabled only with the value "1". */
  SHIBA_SSO_ENABLED?: string;
  /** Optional issuer preset ("google-workspace"); conflicts with a different SSO_OIDC_ISSUER. */
  SSO_OIDC_PRESET?: string;
  SSO_OIDC_ISSUER?: string;
  SSO_OIDC_CLIENT_ID?: string;
  /** Worker-only identity provider secret. */
  SSO_OIDC_CLIENT_SECRET?: string;
  SSO_OIDC_DISPLAY_NAME?: string;
  /** Comma-separated exact email domains; the bootstrap owner is also allowed. */
  SSO_ALLOWED_DOMAINS?: string;
  /** Reserved; automatic workspace enrollment is not supported. */
  SSO_AUTO_JOIN?: string;

  /** Web search credentials remain in Worker egress. */
  WEB_SEARCH_API_KEY?: string;
  WEB_SEARCH_PROVIDER?: string;
  /** Video generation is disabled unless explicitly enabled. */
  SHIBA_VIDEO_GENERATION?: string;
  /** Exactly "1" sends 70%/90% credit and monthly budget alerts to owners and admins. */
  SHIBA_USAGE_ALERTS?: string;
  /** Custom REST API integrations; "1" enables them (default off). */
  SHIBA_CUSTOM_API?: string;
  /** Explicit opt-in backend; uses the signed-in owner’s personal Google key. */
  SHIBA_VIDEO_BACKEND?: string;
  /** "1" enables the operator-configured remote skills catalog; the built-in catalog is always on. */
  SHIBA_SKILLS_MARKETPLACE?: string;
  /** Public https JSON index for the remote skills catalog. */
  SHIBA_SKILLS_CATALOG_URL?: string;
  /** Speech synthesis provider for `/api/voice/speak`; empty or `none` disables the lane. */
  TTS_PROVIDER?: string;

}
