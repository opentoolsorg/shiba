import { CANONICAL_DASHBOARD_VIEWS, KNOWLEDGE_BRAIN_PATH, KNOWLEDGE_WIKI_PATH, LEGACY_DASHBOARD_ROUTE_TARGETS } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../../src/env.js";
import { isPublicStaticPath } from "../../src/public-routes.js";
import { createRequestContext } from "../../src/routes/context.js";
import { dispatchRoutes, matchesRoute, ROUTES } from "../../src/routes/table.js";

// Deliberate anonymous surfaces. Adding public access requires a reason here.
const PUBLIC_ROUTES: Record<string, string> = {
  betterAuthResponse: "Sign-in, account enrollment and session protocol verify their own verbs.",
  callback: "Slack OAuth callback verifies pending state and owner.",
  discordInstallCallback: "Verifies single-use OAuth state and the original session.",
  "deep-link-association":
    "Platform-native association documents are credential-free and intentionally empty until app ids exist.",
  "deep-link": "Credential-free universal-link fallback exposes only the target shell.",
  shell: "GET serves a static shell or redirects marketing content.",
  "shell-head": "HEAD serves the same static shell or redirect.",
  "share-read": "Unexpired share token grants read-only capability access.",
  "guest-link": "A guest without an account sends the link token by POST; each call checks the token, its end date and the shared item again.",
  hostedPageFile:
    "Hosted page files are served only for an unguessable view or share token that is rechecked per request.",
  "oauth-public": "OAuth clients require anonymous discovery, registration and grant exchange.",
  "waitlist-signup": "Anonymous POST signup; other methods remain gated at ingress.",
  "access-request":
    "A person without an account asks for access by POST. It stores one request, answers every address the same and has IP and daily limits.",
  health: "Read-only GET/HEAD liveness; other methods remain gated at ingress.",
  "v1-schema": "Published GET API schema; other methods remain gated at ingress.",
  "public-static": "GET public site content and browser assets carry no private data.",
  "public-static-head": "HEAD public site content and browser assets carry no private data.",
  "provider-callback": "Provider OAuth callback verifies pending state.",
  teamsSyncMemberCallbackResponse:
    "Microsoft OAuth callback validates single-use state before granting reply-as-self access.",
};

// Every grouped matcher has a representative path. Include adjacent-prefix and
// nested cases because legacy handlers sometimes deliberately use raw prefixes.
const PATHS = [
  "/internal/mailbox/list",
  "/api/artifacts/download",
  "/api/auth/sign-in/email",
  "/api/auth/codex-subscription/status",
  "/api/slack/installations/callback",
  "/api/discord/installations/callback",
  "/api/discord/installations",
  "/api/dev/oauth-loopback",
  "/",
  "/settings/",
  "/pages/",
  "/knowledge/wiki",
  "/docs/intro",
  "/auth/reset",
  "/spaces/one",
  "/share/c/token",
  "/guest/",
  "/api/guest/open",
  "/api/share/file/token",
  "/api/share",
  "/api/run-output-archives",
  "/api/slack/installations",
  "/api/slack/sync",
  "/api/slack/sync/events",
  "/api/teams/sync",
  "/api/teams/sync/notifications",
  "/api/teams/sync/member/callback",
  "/api/teams/connection",
  "/api/runs/run_0123456789abcdef0123456789abcdef/skill-draft",
  "/api/meetings/transcripts",
  "/api/meetings/mtg_0123456789abcdef0123456789abcdef",
  "/api/slack/coworker",
  "/api/shared-computers",
  "/api/workspace-integrations",
  "/api/sessions/browser",
  "/api/browser-logins",
  "/api/browser-logins/bl_fixture",
  "/api/chrome-browser/pending",
  "/api/chrome-browser/command",
  "/api/personal-execution",
  "/api/team-model-sessions",
  "/api/needs-you",
  "/api/operational-inbox",
  "/api/workspaces/ws_one/work",
  "/api/workspaces/ws_one/primary-bot",
  "/api/search",
  "/api/brain/entities",
  "/api/palette/bots",
  "/api/runs/run/ask-user/pending",
  "/api/runs/run/ui-blocks",
  "/api/connect-links/redeem",
  "/api/learning/settings",
  "/api/governance/employees/emp/access",
  "/api/admin/flags",
  "/api/workspaces",
  "/api/workspace-behaviour",
  "/api/workspaces/ws_one/events",
  "/api/governance",
  "/api/governanceX",
  "/api/admin/workspace-facts",
  "/api/admin/workspace-facts/fact_1",
  "/api/admin/people-access",
  "/api/admin/people-access/devices/dev_1",
  "/api/email/delivery-status",
  "/api/first-run-seed",
  "/api/employee-bundles",
  "/api/connections/gmail",
  "/oauth/authorize",
  "/oauth/token",
  "/.well-known/oauth-authorization-server",
  "/.well-known/apple-app-site-association",
  "/.well-known/assetlinks.json",
  "/api/waitlist",
  "/api/access-requests",
  "/api/access-requests/acr_one/invite",
  "/api/admin/waitlist",
  "/api/health",
  "/internal/health",
  "/api/observability",
  "/api/whoami",
  "/api/setup/status",
  "/api/onboarding/progress/team-task",
  "/api/onboarding/progress",
  "/api/providers",
  "/api/custom-endpoints",
  "/api/custom-endpoints/ep_0123456789abcdef",
  "/api/custom-apis",
  "/api/capabilities",
  "/api/api-keys",
  "/api/webhooks",
  "/api/custom-agents",
  "/api/employee-goals",
  "/api/employee-tools",
  "/api/agent-host/poll",
  "/api/agent-hosts/pairing-codes",
  "/api/reason-network",
  "/api/skills/library",
  "/api/skills",
  "/api/spaces",
  "/api/founder-skills/skill/connector-job",
  "/api/founder-skills/skill/reports/report/slack",
  "/api/founder-stripe-reads",
  "/api/founder-meta-reads",
  "/api/founder-hubspot-reads",
  "/api/founder-reconciliations",
  "/api/founder-reconciliation-schedules",
  "/api/founder-reconciliation-slack",
  "/api/founder-stripe-slack",
  "/api/founder-skills/skill/reports",
  "/api/founder-skills",
  "/api/org/sandbox",
  "/api/org/model-keys",
  "/api/subscription/openai",
  "/mcp",
  "/api/local",
  "/api/approvals",
  "/api/collaboration",
  "/api/workspace-notifications",
  "/api/slack/sync/imports",
  "/api/computers",
  "/api/dens/one",
  "/api/slack-canvas",
  "/api/runs",
  "/api/spine",
  "/api/tasks",
  "/api/employee-drafts",
  "/api/swarm/share",
  "/api/v1/openapi.json",
  "/api/v1/tasks",
  "/links/approvals/one",
  "/api/usage",
  "/api/usage/budget",
  "/api/usage/breakdown",
  "/api/billing",
  "/api/billing/checkout",
  "/api/billing/plan/trial",
  "/api/billing/plan/checkout",
  "/api/billing/stripe/webhook",
  "/api/voice/transcribe",
  "/api/voice/speak",
  "/api/activity",
  "/api/screenshots/one",
  "/api/e2e-evidence/run/file",
  "/api/sessions",
  "/api/employees/emp/side-question",
  "/api/rooms/room/websocket",
  "/api/mailboxes",
  "/api/emails-search",
  "/api/threads/one",
  "/api/drafts",
  "/api/memory/facts",
  "/api/memory/wiki",
  "/api/files",
  "/api/library",
  "/api/files/file_0123456789abcdef01234567/app-preview",
  "/api/jobs",
  "/api/notes",
  "/api/pages",
  "/api/pages/page_0123456789abcdef01234567/versions",
  "/p/v/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/index.html",
  "/p/s/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/",
  "/p/page_0123456789abcdef01234567/",
  "/api/knowledge/search",
  "/api/projects",
  "/api/outputs",
  "/api/audit",
  "/api/sandboxes/one/info",
  "/api/telegram/webhook",
  "/api/discord/interactions",
  "/api/teams/messages",
  `/api/slack/employees/sla_${"a".repeat(32)}/events`,
  `/api/slack/employees/sla_${"a".repeat(32)}/interact`,
  "/api/slack/events",
  "/api/slack/command",
  "/api/trigger",
  "/api/slack/interact",
  "/api/automations/one/trigger",
  "/api/automations",
  "/api/reminders",
  "/api/reminders/rem_1",
  "/api/github/webhook",
  "/api/linear/webhook",
  "/api/integrations/github/status",
  "/api/integrations/provider/callback",
  "/api/integrations/provider/status",
  "/api/sentry/webhook",
  "/agents/work-orchestrator/user",
  "/assets/file.js",
  "/api/missing",
];
const request = (path: string, method = "GET") =>
  new Request(`https://example.test${path}`, { method });

// Exact reviewed pairs, including pass-through SDK adapters and final fallbacks.
// The broad workspace handler already consumes events; changing that is separate work.
const INTENDED_SHADOWS = Object.fromEntries(
  [
    [
      "slackEmployeeEventsResponse",
      "apiMiss assets",
      "Slack signs these events with the employee's own secret. The handler checks it and never falls through.",
    ],
    [
      "slackEmployeeInteractResponse",
      "apiMiss assets",
      "Slack signs these clicks with the employee's own secret. The handler checks it and never falls through.",
    ],
    [
      "sandboxResponse",
      "slackEmployeeEventsResponse slackEmployeeInteractResponse",
      "The sandbox proxy answers only its own preview hosts and falls through for every other host.",
    ],
    [
      "access-request",
      "access-requests-owner apiMiss assets sandboxResponse",
      "The public POST comes first. The same handler asks for the owner's session on every other method and path.",
    ],
    [
      "access-requests-owner",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "acpProviderResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "customEndpointResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "customApiResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "activityResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "adminFlagsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "agentHostAdmin",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "agentHostDevice",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "agents",
      "assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "apiKeysResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "apiMiss",
      "assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "approvalsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "operationalInboxResponse",
      "apiMiss assets sandboxResponse",
      "Read-only operational aggregation owns its exact path before generic fallbacks.",
    ],
    [
      "artifactDownload",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "employeeAccessResponse",
      "apiMiss assets governanceResponse sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "employeeGoalsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "learningResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "uiBlockResponse",
      "apiMiss assets runsResponse sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "askUserResponse",
      "apiMiss assets runsResponse sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "auditResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "automation-trigger",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "automations",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "reminders",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "betterAuthResponse",
      "apiMiss assets sandboxResponse subscriptionAuthResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "billing",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "billingWebhook",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "brainResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "browserResponse",
      "apiMiss assets sandboxResponse webSessionsResponse",
      "The authenticated browser endpoint owns its exact path and never falls back to generic session or asset handlers.",
    ],
    [
      "chromeBrowserResponse",
      "apiMiss assets sandboxResponse",
      "The authenticated Chrome extension bridge owns its exact paths and never falls back to generic session or asset handlers.",
    ],
    [
      "bundleResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "callback",
      "apiMiss assets sandboxResponse slackInstallationResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "callbackMethod",
      "apiMiss assets discordResponse linearWebhookResponse managedSlackResponse sandboxResponse sentryResponse slackEventsResponse slackInteractResponse slackResponse telegramResponse triggerResponse webhookResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "capabilityCatalogResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "collaborationResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "computersResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "connectLinkResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "customAgentsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "denResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "deep-link-association",
      "assets sandboxResponse",
      "Native association documents own exact well-known paths before generic session, asset, and sandbox fallbacks.",
    ],
    [
      "deep-link",
      "assets sandboxResponse",
      "Credential-free link fallback owns its exact paths before generic session, asset, and sandbox fallbacks.",
    ],
    [
      "dev-oauth-post",
      "apiMiss assets dev-oauth-session sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "dev-oauth-session",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "discordInstallCallback",
      "apiMiss assets discordInstallationResponse sandboxResponse",
      "OAuth callback validates state before authenticated API dispatch.",
    ],
    [
      "discordInstallationResponse",
      "apiMiss assets sandboxResponse",
      "Authenticated Discord management precedes API fallbacks.",
    ],
    [
      "discordResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "e2eEvidenceResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "emailDeliveryResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "employeeToolsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "filesResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "libraryResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "fileAppPreviewResponse",
      "apiMiss assets filesResponse sandboxResponse",
      "Exact Access-only preview ends before the generic file, session, model and asset fallbacks.",
    ],
    [
      "founderConnectorResponse",
      "apiMiss assets founderSkillsResponse sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "founderEvidenceResponse",
      "apiMiss assets founderSkillsResponse sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "founderHubSpotResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "founderMetaResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "founderSkillsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "founderStripeResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "gmailResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "governanceResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "guest-link",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "health",
      "apiMiss assets internal sandboxResponse",
      "Exact public liveness precedes the internal catch-all; other internal paths keep their own authentication.",
    ],
    [
      "inboxResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "integrationsResponse",
      "apiMiss assets provider provider-callback",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "internal",
      "assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "jobsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "knowledgeResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "linearWebhookResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "local",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "managedSlackResponse",
      "apiMiss assets slackEventsResponse slackInteractResponse slackResponse",
      "Managed Slack verification precedes legacy callback verification.",
    ],
    [
      "mcpResponse",
      "assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "recordedSkillResponse",
      "apiMiss assets runsResponse sandboxResponse",
      "Authenticated skill-draft endpoint owns its exact run-scoped path before generic session, miss, run, asset, and sandbox fallbacks.",
    ],
    [
      "meetingResponse",
      "apiMiss assets",
      "Authenticated meeting intake owns its exact paths before generic session, miss, and asset fallbacks.",
    ],
    [
      "memoryResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "metadata",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "notesResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "hostedPagesResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "hostedPageFile",
      "assets sandboxResponse",
      "Hosted page ingress answers its own token paths before later adapters see them.",
    ],
    [
      "hostedPageOpen",
      "assets sandboxResponse",
      "Hosted page ingress answers its own entry path before later adapters see them.",
    ],
    [
      "notificationsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "oauth-consent",
      "assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "oauth-public",
      "assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "onboardingResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "orgModelKeysResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "observabilityResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "orgSandboxResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "outboundWebhooksResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "outputArchiveResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "outputsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "paletteResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "personalExecutionResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "primaryBotResponse",
      "apiMiss assets sandboxResponse workspaceResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "projectsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "provider",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "provider-callback",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "public-static",
      "assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "public-static-head",
      "assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "reasonNetworkResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "reconciliationResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "reconciliationSlackResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "reportSlackResponse",
      "apiMiss assets founderEvidenceResponse founderSkillsResponse sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "runsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "sandboxResponse",
      "activityResponse agents apiMiss assets auditResponse automation-trigger automations billing billingWebhook brainResponse denResponse discordResponse e2eEvidenceResponse filesResponse hostedPagesResponse inboxResponse integrationsResponse jobsResponse knowledgeResponse libraryResponse linearWebhookResponse managedSlackResponse meetingResponse memoryResponse notesResponse outputsResponse projectsResponse provider provider-callback public-static public-static-head reminders runsResponse sandboxRouteResponse screenshotResponse sentryResponse sideQuestionResponse slackCanvasResponse slackEventsResponse slackInteractResponse slackResponse swarmResponse teamsResponse telegramResponse triggerResponse usageBreakdown usageResponse v1 v1-schema voiceResponse webSessionsResponse webhookResponse",
      "SDK sandbox proxy can decline before normal routing.",
    ],
    [
      "sandboxRouteResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "screenshotResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "searchResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "seedResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "sentryResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "share-early-management",
      "apiMiss assets sandboxResponse share-late",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "share-late",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "share-read",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "sharedComputerResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "shell",
      "assets public-static sandboxResponse share-read",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "shell-head",
      "assets public-static-head sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "skillLibraryResponse",
      "apiMiss assets sandboxResponse skillsResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "skillsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "slackCanvasResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "slackCoworkerResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "slackEventsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "slackInstallationResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "slackSyncEventsResponse",
      "apiMiss assets sandboxResponse slackSyncResponse",
      "The signed exact events ingress owns the events path before broad sync session management and generic fallbacks.",
    ],
    [
      "slackSyncResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "teamsSyncMemberCallbackResponse",
      "apiMiss assets sandboxResponse teamsSyncResponse",
      "The public OAuth callback owns its exact path before authenticated sync settings and generic fallbacks.",
    ],
    [
      "teamsSyncNotificationsResponse",
      "apiMiss assets sandboxResponse teamsSyncResponse",
      "Signed Teams notifications precede the broader sync settings matcher and generic fallbacks.",
    ],
    [
      "teamsSyncResponse",
      "apiMiss assets sandboxResponse",
      "Authenticated Teams sync settings retain exact-path precedence before generic fallbacks.",
    ],
    [
      "teamsConnectionResponse",
      "apiMiss assets sandboxResponse",
      "The native owner route always handles this exact connection path before generic routing.",
    ],
    [
      "slackInteractResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "slackResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "spacesResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "standingComparisonResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "stripeSlackResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "subscriptionAuthResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "swarmResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "teamModelResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "teamOnboardingTask",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "teamsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "telegramResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "triggerResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "usageResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "usageBreakdown",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "userOpenAiSubscriptionResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "v1",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "v1-schema",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "voiceResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "waitlist-admin",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "waitlist-signup",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "webSessionsResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "sideQuestionResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "workspaceFactsResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "peopleAccessResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "webhookResponse",
      "apiMiss assets",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "workResponse",
      "apiMiss assets sandboxResponse workspaceResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "workspaceBehaviourResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "workspaceEventsResponse",
      "apiMiss assets sandboxResponse workspaceResponse",
      "The specific live-update route stays ahead of generic workspace routing and may fall through to later handlers.",
    ],
    [
      "workspaceIntegrationResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
    [
      "workspaceResponse",
      "apiMiss assets sandboxResponse",
      "Earlier adapter retains precedence and may fall through to later handlers.",
    ],
  ].flatMap(([earlier, later, reason]) =>
    (later ?? "").split(" ").map((id) => [`${earlier} > ${id}`, reason ?? ""]),
  ),
);

function overlappingPairs(): string[] {
  const pairs = new Set<string>();
  for (const path of PATHS) {
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const candidate = request(path, method);
      const matching = ROUTES.filter((entry) => matchesRoute(entry, candidate));
      for (let i = 0; i < matching.length; i++) {
        for (const later of matching.slice(i + 1)) pairs.add(`${matching[i]?.id} > ${later.id}`);
      }
    }
  }
  return [...pairs].sort();
}

describe("reviewed route table", () => {
  it("declares auth and a callable adapter for every unique route", () => {
    expect(new Set(ROUTES.map((entry) => entry.id)).size).toBe(ROUTES.length);
    for (const entry of ROUTES) {
      expect(["session", "access", "signature", "bearer", "public", "internal"]).toContain(
        entry.auth,
      );
      expect(["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).toContain(
        entry.method,
      );
      expect(typeof entry.handler).toBe("function");
      expect(
        PATHS.some((path) => new RegExp(entry.pattern).test(path)),
        entry.id,
      ).toBe(true);
    }
  });

  it("sends every billing action to the billing handler", () => {
    const billing = ROUTES.find((entry) => entry.id === "billing")!;
    for (const path of ["checkout", "portal", "plan/trial", "plan/checkout"]) {
      expect(matchesRoute(billing, request(`/api/billing/${path}`, "POST")), path).toBe(true);
    }
  });

  it("allows public routes only after an explicit review with a reason", () => {
    expect(
      ROUTES.filter((entry) => entry.auth === "public")
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(Object.keys(PUBLIC_ROUTES).sort());
    for (const reason of Object.values(PUBLIC_ROUTES)) expect(reason.length).toBeGreaterThan(20);
  });

  it("has only explicitly allowlisted matcher intersections", () => {
    expect(overlappingPairs()).toEqual(Object.keys(INTENDED_SHADOWS).sort());
    for (const reason of Object.values(INTENDED_SHADOWS)) expect(reason.length).toBeGreaterThan(20);
  });

  it("snapshots ordered methods, patterns, auth and review notes", () => {
    expect(
      ROUTES.map(({ id, phase, method, pattern, auth, note }) =>
        [id, phase, method, pattern, auth, note].join(" | ").trimEnd(),
      ).join("\n"),
    ).toMatchSnapshot();
  });

  it("sends every billing path to the billing handler", () => {
    const billing = ROUTES.find((candidate) => candidate.id === "billing");
    for (const path of [
      "/api/billing",
      "/api/billing/checkout",
      "/api/billing/portal",
      "/api/billing/plan/trial",
      "/api/billing/plan/checkout",
    ]) {
      expect(billing && matchesRoute(billing, request(path, "POST")), path).toBe(true);
    }
    expect(billing && matchesRoute(billing, request("/api/billing/plan/other", "POST"))).toBe(
      false,
    );
  });

  it("keeps grouped root and raw-prefix matchers", () => {
    for (const [id, path] of [
      ["gmailResponse", "/api/connections/gmail"],
      ["collaborationResponse", "/api/collaboration"],
      ["governanceResponse", "/api/governanceX"],
      ["skillLibraryResponse", "/api/skills/libraryX"],
    ]) {
      const entry = ROUTES.find((candidate) => candidate.id === id);
      expect(entry && matchesRoute(entry, request(path ?? "")), id).toBe(true);
    }
  });

  it("declares the existing public static policy for GET and HEAD", () => {
    const paths = [
      ...PATHS,
      "/index.html",
      "/waitlist/index.html",
      "/why-shiba/",
      "/docs/",
      "/_astro/main.js",
      "/pagefind/index.js",
      "/favicon.ico",
      "/favicon.svg",
      "/favicon-32x32.png",
      "/robots.txt",
      "/sitemap.xml",
      "/sitemap-index.xml",
      "/sitemap-0.xml",
      "/llms.txt",
      "/404.html",
      "/app/",
      "/docs-private",
      "/assets-private",
      "/api/private",
    ];
    for (const path of paths) {
      for (const method of ["GET", "HEAD"]) {
        const candidate = request(path, method);
        expect(
          ROUTES.some(
            (entry) => entry.id.startsWith("public-static") && matchesRoute(entry, candidate),
          ),
          `${method} ${path}`,
        ).toBe(isPublicStaticPath(path));
      }
    }
  });

  it("answers every dashboard address with the shell or its redirect, and no unknown address", async () => {
    const env = { ASSETS: { fetch: async () => new Response("shell") } } as unknown as Env;
    const answer = async (path: string, method: string) =>
      (await dispatchRoutes("ingress", createRequestContext(request(path, method), env)))?.status;
    const pages = [...CANONICAL_DASHBOARD_VIEWS.map((view) => `/${view}/`), KNOWLEDGE_BRAIN_PATH, KNOWLEDGE_WIKI_PATH];
    const aliases = Object.keys(LEGACY_DASHBOARD_ROUTE_TARGETS).map((view) => `/${view}/`);
    for (const method of ["GET", "HEAD"]) {
      for (const [paths, status] of [[pages, 200], [aliases, 308]] as const) {
        for (const path of paths) {
          expect(await answer(path, method), `${method} ${path}`).toBe(status);
          expect(await answer(path.slice(0, -1), method), `${method} ${path} without a slash`).toBe(status);
        }
      }
      for (const path of ["/no-such-page/", "/knowledge/", "/knowledge/other/", "/library/other/"]) {
        expect(await answer(path, method), `${method} ${path}`).toBeUndefined();
      }
    }
  });

  it("compiles a pattern once however many requests it tests", () => {
    const NativeRegExp = RegExp;
    const compile = vi.fn((pattern: string) => new NativeRegExp(pattern));
    vi.stubGlobal("RegExp", function RegExp(pattern: string) { return compile(pattern); });
    try {
      const entry = { ...(ROUTES[0] as (typeof ROUTES)[number]), pattern: "^/api/compiled-once$" };
      expect(matchesRoute(entry, request("/api/compiled-once"))).toBe(true);
      expect(matchesRoute(entry, request("/api/compiled-once/other"))).toBe(false);
      expect(matchesRoute(entry, request("/api/compiled-once"))).toBe(true);
      expect(compile.mock.calls.filter(([pattern]) => pattern === entry.pattern)).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("dispatches phase and method before touching handlers", async () => {
    const fetch = vi.fn(async () => new Response("shell"));
    const env = { ASSETS: { fetch } } as unknown as Env;
    expect(await dispatchRoutes("capability", createRequestContext(request("/"), env))).toBeNull();
    expect(
      await dispatchRoutes("ingress", createRequestContext(request("/", "POST"), env)),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect((await dispatchRoutes("ingress", createRequestContext(request("/"), env)))?.status).toBe(
      200,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
