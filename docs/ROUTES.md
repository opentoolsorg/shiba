# Routes

Generated from `apps/backend/src/routes/table.ts`. Run `node scripts/generate-routes.ts` to update; CI runs the same script with `--check`.

Entries appear in dispatch order. Patterns are regular expressions; `*` accepts every method. Thin adapters retain exact matching, method checks, and return-null behavior.

Auth metadata records existing per-surface verification together with ingress gates. A session may use the built-in login or verified Access identity; bearer notes identify surfaces that also accept a scoped API key. Public means an explicitly reviewed anonymous surface, including protocol endpoints and token capability reads. It does not grant private API access. Handlers retain their own verification.

Phase boundaries preserve precedence: `capability` runs before identity verification, `ingress` before the shared authentication gate, `authenticated` after authentication and team-member policy, and `model` after live-model validation.

| ID | Phase | Method | Pattern | Auth | Note |
| --- | --- | --- | --- | --- | --- |
| artifactDownload | ingress | `*` | `^/api/artifacts/download$` | signature | Signed archive capability; public landing only, verified download token. |
| fileAppPreviewResponse | ingress | `*` | `^/api/files/[^/]+/app-preview$` | access | Verified Access identity, active workspace and personal file ownership; reads only, before session refresh and model preflight. |
| betterAuthResponse | ingress | `*` | `^/api/auth/` | public | Sign-in protocol; package excludes subscription routes and verifies protected verbs. |
| callback | ingress | `*` | `^/api/slack/installations/callback$` | public | OAuth callback validates pending state and original owner. |
| discordInstallCallback | ingress | `GET` | `^/api/discord/installations/callback$` | public | OAuth callback validates single-use state and the original dashboard user. |
| dev-oauth-post | ingress | `POST` | `^/api/dev/oauth-loopback$` | signature | Loopback host and shared header secret required. |
| dev-oauth-session | ingress | `*` | `^/api/dev/oauth-loopback$` | session | GET requires session and pending OAuth state; other methods return 405. |
| deep-link-association | ingress | `GET` | `^/\.well-known/(?:apple-app-site-association\|assetlinks\.json)$` | public | Reserved native-link association documents; empty until a native app id exists. |
| deep-link | ingress | `GET` | `^/links/(?:approvals\|threads\|computers)/[^/]+/?$` | public | Credential-free universal-link fallback; native apps intercept before network load. |
| shell | ingress | `GET` | `^(?:/(?:docs\|blog\|why-shiba\|privacy\|terms\|waitlist\|welcome)(?:/\|$)\|/(?:slack-canvas\|quick-panel\|signin\|login\|\|home\|threads\|work\|custom-agents\|memory\|settings\|operations\|approvals\|collaboration\|tasks\|diff\|swarm\|automations\|outputs\|team\|employee-tools\|skills\|spaces\|files\|library\|jobs\|marketplace\|notes\|pages\|projects\|activity\|analytics\|providers\|agents\|inbox\|integrations\|remote\|dashboard\|chief-of-staff\|run-registry\|orchestrator\|mailbox)/?$\|/auth/(?:forgot\|reset)/?$\|/guest/?$\|/spaces/[^/]+/?$\|/knowledge/(?:brain\|wiki)/?$\|/custom-agents/cag-[a-f0-9]{24}/?$\|/share/[cf]/[^/]+/?$)` | public | Read-only marketing redirect or dashboard shell; no private API data. |
| shell-head | ingress | `HEAD` | `^(?:/(?:docs\|blog\|why-shiba\|privacy\|terms\|waitlist\|welcome)(?:/\|$)\|/(?:slack-canvas\|quick-panel\|signin\|login\|\|home\|threads\|work\|custom-agents\|memory\|settings\|operations\|approvals\|collaboration\|tasks\|diff\|swarm\|automations\|outputs\|team\|employee-tools\|skills\|spaces\|files\|library\|jobs\|marketplace\|notes\|pages\|projects\|activity\|analytics\|providers\|agents\|inbox\|integrations\|remote\|dashboard\|chief-of-staff\|run-registry\|orchestrator\|mailbox)/?$\|/auth/(?:forgot\|reset)/?$\|/guest/?$\|/spaces/[^/]+/?$\|/knowledge/(?:brain\|wiki)/?$\|/custom-agents/cag-[a-f0-9]{24}/?$\|/share/[cf]/[^/]+/?$)` | public | Read-only marketing redirect or dashboard shell; no private API data. |
| share-read | ingress | `GET` | `^(?:/share/[cf]/[^/]+\|/api/share/file/[^/]+)$` | public | Token capability read; unknown/expired tokens fail closed. |
| guest-link | ingress | `POST` | `^/api/guest/(?:open\|file)$` | public | Reads one shared file or note with a guest token from the body; ended, removed and unknown tokens answer 404. |
| hostedPageFile | ingress | `*` | `^/p/(?:v\|s)/` | public | Hosted page file by view or link token; never reads a session; sandbox CSP on every file. |
| hostedPageOpen | ingress | `*` | `^/p/page_[a-f0-9]{24}/?$` | session | Checks the dashboard session and page access itself, then redirects to a short-lived view token. |
| share-early-management | ingress | `*` | `^/api/share$` | session | Management retains its own session verification. |
| employeeAccessResponse | authenticated | `*` | `^/api/governance/employees/[^/]+/access/?$` | session |  |
| adminFlagsResponse | authenticated | `GET` | `^/api/admin/flags$` | session | Deployment-operator read of the runtime flag registry; secret values are never exposed. |
| observabilityResponse | authenticated | `*` | `^/api/observability$` | session |  |
| outputArchiveResponse | authenticated | `*` | `^/api/run-output-archives(?:/\|$)` | session |  |
| recordedSkillResponse | authenticated | `POST` | `^/api/runs/[^/]+/skill-draft/?$` | session | Compiles a completed owner/session run into a draft skill; replay remains approval-gated. |
| slackInstallationResponse | authenticated | `*` | `^/api/slack/installations(?:/\|$)` | session |  |
| slackSyncEventsResponse | authenticated | `*` | `^/api/slack/sync/events$` | signature | Slack channel synchronization events; raw-body HMAC verified before durable processing. |
| slackSyncResponse | authenticated | `*` | `^/api/slack/sync(?:/\|$)` | session | Workspace sync metadata and member account management; no token or ciphertext leaves the Worker. |
| discordInstallationResponse | authenticated | `*` | `^/api/discord/installations(?:/\|$)` | session |  |
| teamsSyncNotificationsResponse | authenticated | `*` | `^/api/teams/sync/notifications$` | signature | Microsoft Graph Teams channel notifications; per-link clientState is verified before durable processing. |
| teamsSyncMemberCallbackResponse | ingress | `GET` | `^/api/teams/sync/member/callback$` | public | Microsoft OAuth callback validates single-use state before creating an encrypted member grant. |
| teamsSyncResponse | authenticated | `*` | `^/api/teams/sync(?:/\|$)` | session | Workspace Teams sync metadata and member account management; no token or ciphertext leaves the Worker. |
| teamsConnectionResponse | authenticated | `*` | `^/api/teams/connection$` | session | Native owner of the configured workspace; writes require the same origin. |
| slackCoworkerResponse | authenticated | `*` | `^/api/slack/coworker(?:/\|$)` | session |  |
| sharedComputerResponse | authenticated | `*` | `^/api/shared-computers(?:/\|$)` | session |  |
| workspaceIntegrationResponse | authenticated | `*` | `^/api/workspace-integrations(?:/\|$)` | session |  |
| browserResponse | authenticated | `*` | `^/api/(?:sessions/browser\|browser-logins(?:/[^/]+)?\|browser-secret-requests)$` | session |  |
| chromeBrowserResponse | authenticated | `*` | `^/api/chrome-browser/(?:pending\|command\|result\|stop\|start\|verify-command)$` | session | Dashboard-mediated Chrome extension bridge; the extension receives no backend credential. |
| personalExecutionResponse | authenticated | `*` | `^/api/personal-execution(?:/\|$)` | session |  |
| teamModelResponse | authenticated | `*` | `^/api/team-model-sessions(?:/\|$)` | session |  |
| learningResponse | authenticated | `*` | `^/api/learning(?:/\|$)` | session |  |
| operationalInboxResponse | authenticated | `*` | `^/api/operational-inbox$` | session | Read-only operational aggregation; mutations stay on owning surfaces. |
| workResponse | authenticated | `*` | `^/api/(?:needs-you(?:/dismiss)?$\|workspaces/[^/]+/work)` | session |  |
| primaryBotResponse | authenticated | `*` | `^/api/workspaces/[^/]+/primary-bot` | session |  |
| searchResponse | authenticated | `*` | `^/api/search$` | session |  |
| paletteResponse | authenticated | `*` | `^/api/palette/` | session |  |
| askUserResponse | authenticated | `*` | `^/api/runs/[^/]+/ask-user/` | session |  |
| uiBlockResponse | authenticated | `*` | `^/api/runs/[^/]+/ui-blocks(?:/\|$)` | session |  |
| connectLinkResponse | authenticated | `*` | `^/api/connect-links(?:/\|$)` | session | Single-use connect link from chat; bound to one person, never starts a sign-in or action. |
| workspaceEventsResponse | authenticated | `*` | `^/api/workspaces/[^/]+/events$` | session | Specific live-update route stays ahead of the generic workspace handler. |
| workspaceResponse | authenticated | `*` | `^/api/workspaces(?:/\|$)` | session |  |
| workspaceBehaviourResponse | authenticated | `*` | `^/api/workspace-behaviour(?:/\|$)` | session |  |
| governanceResponse | authenticated | `*` | `^/api/governance` | session |  |
| workspaceFactsResponse | authenticated | `*` | `^/api/admin/workspace-facts(?:/\|$)` | session | Deployment operator only; the handler checks it. |
| peopleAccessResponse | authenticated | `*` | `^/api/admin/people-access(?:/\|$)` | session | Deployment operator only; the handler checks it. |
| share-late | authenticated | `*` | `^/api/share$` | session | Second legacy share invocation after ingress policies. |
| emailDeliveryResponse | authenticated | `*` | `^/api/email/delivery-status$` | session |  |
| seedResponse | authenticated | `*` | `^/api/first-run-seed$` | session |  |
| bundleResponse | authenticated | `*` | `^/api/employee-bundles` | session |  |
| gmailResponse | authenticated | `*` | `^/api/connections/gmail(?:/\|$)` | session |  |
| oauth-public | authenticated | `*` | `^(?:/\.well-known/oauth-(?:authorization-server\|protected-resource)\|/oauth/(?:register\|token\|revoke))$` | public | OAuth discovery and client protocol; handler validates grants. |
| oauth-consent | authenticated | `*` | `^/oauth/authorize$` | session | Browser consent requires session. |
| waitlist-signup | authenticated | `*` | `^/api/waitlist$` | public | Anonymous signup; public ingress permits POST only. |
| waitlist-admin | authenticated | `*` | `^/api/admin/waitlist$` | session |  |
| access-request | authenticated | `POST` | `^/api/access-requests$` | public | Anonymous request for access; it only stores the request. |
| access-requests-owner | authenticated | `*` | `^/api/access-requests(?:/\|$)` | session | The handler admits the first account of the deployment only. |
| callbackMethod | authenticated | `*` | `^/api/(?:slack/(?:events\|command\|interact)\|telegram/webhook\|discord/interactions\|github/webhook\|linear/webhook\|sentry/webhook\|trigger)$` | signature |  |
| health | authenticated | `*` | `^/(?:api\|internal)/health$` | public | Read-only health; ingress permits GET/HEAD only. |
| metadata | authenticated | `*` | `^/api/(?:whoami$\|email/openapi\.json$\|setup/\|agents$\|model-config)` | session |  |
| teamOnboardingTask | authenticated | `*` | `^/api/onboarding/progress/team-task$` | session |  |
| onboardingResponse | authenticated | `*` | `^/api/onboarding/progress$` | session |  |
| acpProviderResponse | authenticated | `*` | `^/api/providers(?:/\|$)` | session |  |
| customEndpointResponse | authenticated | `*` | `^/api/custom-endpoints(?:/\|$)` | session |  |
| customApiResponse | authenticated | `*` | `^/api/custom-apis(?:/\|$)` | session | Flag-gated (SHIBA_CUSTOM_API); API keys refused; credentials are write-only. |
| capabilityCatalogResponse | authenticated | `*` | `^/api/capabilities(?:/invocations)?$` | session |  |
| apiKeysResponse | authenticated | `*` | `^/api/api-keys$` | bearer | Session or scoped API bearer, verified by org resolver. |
| outboundWebhooksResponse | authenticated | `*` | `^/api/webhooks` | session |  |
| customAgentsResponse | authenticated | `*` | `^/api/custom-agents` | bearer | Session or scoped API bearer, verified by org resolver. |
| employeeGoalsResponse | authenticated | `*` | `^/api/employee-goals(?:/\|$)` | session | Human dashboard session only; goal ledger never accepts automation bearer identities. |
| employeeToolsResponse | authenticated | `*` | `^/api/employee-tools` | bearer | Session or scoped API bearer, verified by org resolver. |
| reasonNetworkResponse | authenticated | `*` | `^/api/reason-network(?:/\|$)` | session |  |
| skillLibraryResponse | authenticated | `*` | `^/api/skills/library` | bearer | Session or scoped API bearer, verified by org resolver. |
| skillsResponse | authenticated | `*` | `^/api/skills` | session |  |
| spacesResponse | authenticated | `*` | `^/api/spaces` | bearer | Session or scoped API bearer, verified by org resolver. |
| founderConnectorResponse | authenticated | `*` | `^/api/founder-skills/[^/]+/connector-job` | session |  |
| reportSlackResponse | authenticated | `*` | `^/api/founder-skills/[^/]+/reports/[^/]+/slack` | session |  |
| founderStripeResponse | authenticated | `*` | `^/api/founder-stripe-reads` | session |  |
| founderMetaResponse | authenticated | `*` | `^/api/founder-meta-reads` | session |  |
| founderHubSpotResponse | authenticated | `*` | `^/api/founder-hubspot-reads` | session |  |
| reconciliationResponse | authenticated | `*` | `^/api/founder-reconciliations` | session |  |
| standingComparisonResponse | authenticated | `*` | `^/api/founder-reconciliation-schedules` | session |  |
| reconciliationSlackResponse | authenticated | `*` | `^/api/founder-reconciliation-slack(?:/\|$)` | session |  |
| stripeSlackResponse | authenticated | `*` | `^/api/founder-stripe-slack(?:/\|$)` | session |  |
| founderEvidenceResponse | authenticated | `*` | `^/api/founder-skills/[^/]+/reports` | session |  |
| founderSkillsResponse | authenticated | `*` | `^/api/founder-skills` | session |  |
| orgSandboxResponse | authenticated | `*` | `^/api/org/sandbox(?:/test)?$` | bearer | Session or scoped API bearer, verified by org resolver. |
| orgModelKeysResponse | authenticated | `*` | `^/api/org/model-keys` | bearer | Session or scoped API bearer, verified by org resolver. Members of a team workspace read only. |
| userOpenAiSubscriptionResponse | authenticated | `*` | `^/api/subscription/openai` | session |  |
| subscriptionAuthResponse | authenticated | `*` | `^/api/(?:auth/(?:claude\|codex\|cursor\|antigravity)-subscription\|antigravity/callback)` | session |  |
| mcpResponse | authenticated | `*` | `^/mcp(?:/\|$)` | bearer |  |
| local | authenticated | `*` | `^/api/local(?:/\|$)` | bearer |  |
| agentHostDevice | authenticated | `*` | `^/api/agent-host(?:/\|$)` | bearer | Self-authenticating Ed25519 device credential surface. |
| agentHostAdmin | authenticated | `*` | `^/api/agent-hosts(?:/\|$)` | session | Deployment-operator pairing, approval, folder grants, and revocation. |
| internal | authenticated | `*` | `^/internal/` | internal |  |
| approvalsResponse | authenticated | `*` | `^/api/approvals$` | session |  |
| collaborationResponse | authenticated | `*` | `^/api/collaboration(?:/\|$)` | session |  |
| notificationsResponse | authenticated | `*` | `^/api/workspace-notifications(?:/\|$)` | session |  |
| computersResponse | authenticated | `*` | `^/api/computers(?:/\|$)` | session |  |
| sandboxResponse | model | `*` | `^/` | session | SDK inspects request and returns null when not applicable. |
| denResponse | model | `*` | `^/api/(?:dens\|captains)/` | session |  |
| slackCanvasResponse | model | `*` | `^/api/slack-canvas(?:/websocket)?$` | access |  |
| runsResponse | model | `*` | `^/api/(?:runs\|spine\|tasks\|employee-drafts)` | session |  |
| swarmResponse | model | `*` | `^/api/swarm/` | session |  |
| v1-schema | model | `*` | `^/api/v1/openapi\.json$` | public | Published API schema; ingress permits GET only. |
| v1 | model | `*` | `^/api/v1(?:/(?!openapi\.json$).*)?$` | bearer | In-Worker verification of dashboard sessions, scoped API keys, OAuth tokens, stream tickets, or paired-device JWTs. |
| usageResponse | model | `*` | `^/api/usage(?:/budget)?$` | session |  |
| usageBreakdown | model | `*` | `^/api/usage/breakdown$` | session | Team scope checks membership; members read only their own labelled debits. |
| billingWebhook | model | `*` | `^/api/billing/stripe/webhook$` | signature | Stripe-Signature HMAC verified inside handler. |
| billing | model | `*` | `^/api/billing(?:$\|/(?:checkout\|portal\|plan/(?:trial\|checkout))$)` | session |  |
| meetingResponse | model | `*` | `^/api/meetings(?:/.*)?$` | session | Manual transcript intake creates a workflow-owned draft; any channel post is a separate exact-payload approval. |
| voiceResponse | model | `*` | `^/api/voice/(?:transcribe\|speak)$` | session | Speech synthesis is bounded, explicit-provider inference; cached MP3s use opaque text/voice hashes and publication remains separately approved. |
| activityResponse | model | `*` | `^/api/activity$` | session |  |
| screenshotResponse | model | `*` | `^/api/screenshots/` | session |  |
| e2eEvidenceResponse | model | `*` | `^/api/e2e-evidence/` | session |  |
| webSessionsResponse | model | `*` | `^/api/(?:sessions\|rooms/[^/]+/websocket)` | session |  |
| sideQuestionResponse | model | `*` | `^/api/employees/[^/]+/side-question$` | session | The person's own private employee thread only. |
| inboxResponse | model | `*` | `^/api/(?:mailboxes\|emails\|emails-search\|threads/\|drafts)` | session |  |
| memoryResponse | model | `*` | `^/api/memory/` | session |  |
| filesResponse | model | `*` | `^/api/files` | session |  |
| libraryResponse | model | `*` | `^/api/library(?:/.*)?$` | session |  |
| jobsResponse | model | `*` | `^/api/jobs(?:/\|$)` | session | Private drafts from text the person supplies; a job never sends or posts. |
| notesResponse | model | `*` | `^/api/notes` | session |  |
| hostedPagesResponse | model | `*` | `^/api/pages(?:/.*)?$` | session |  |
| knowledgeResponse | model | `*` | `^/api/knowledge/search$` | session |  |
| brainResponse | model | `*` | `^/api/brain/` | session |  |
| projectsResponse | model | `*` | `^/api/projects(?:/.*)?$` | session |  |
| outputsResponse | model | `*` | `^/api/outputs` | session |  |
| auditResponse | model | `*` | `^/api/audit$` | session |  |
| sandboxRouteResponse | model | `*` | `^/api/sandboxes/` | session |  |
| telegramResponse | model | `*` | `^/api/telegram/webhook$` | signature | Telegram shared header secret. |
| discordResponse | model | `*` | `^/api/discord/interactions$` | signature |  |
| teamsResponse | model | `*` | `^/api/teams/messages$` | signature | Bot Framework JWT verified inside handler. |
| managedSlackResponse | model | `*` | `^/api/slack/(?:events\|command\|interact)$` | signature |  |
| slackEmployeeEventsResponse | model | `*` | `^/api/slack/employees/[^/]+/events$` | signature | An AI employee's own Slack app. Its signature is verified inside handler. |
| slackEmployeeInteractResponse | model | `*` | `^/api/slack/employees/[^/]+/interact$` | signature | Approval buttons of an AI employee's own Slack app. Its signature is verified inside handler. |
| slackEventsResponse | model | `*` | `^/api/slack/events$` | signature |  |
| slackResponse | model | `*` | `^/api/slack/command$` | signature |  |
| triggerResponse | model | `*` | `^/api/trigger$` | bearer |  |
| slackInteractResponse | model | `*` | `^/api/slack/interact$` | signature |  |
| automation-trigger | model | `*` | `^/api/automations/[^/]+/trigger/?$` | bearer | Webhook bearer verified inside handler. |
| automations | model | `*` | `^/api/automations(?:$\|/(?![^/]+/trigger/?$))` | session |  |
| reminders | model | `*` | `^/api/reminders(?:$\|/[^/]+/?$)` | session |  |
| webhookResponse | model | `*` | `^/api/github/webhook$` | signature |  |
| linearWebhookResponse | model | `*` | `^/api/linear/webhook$` | signature |  |
| integrationsResponse | model | `*` | `^/api/integrations/` | session |  |
| provider-callback | model | `*` | `^/api/integrations/provider/callback$` | public | OAuth callback with state; ingress permits GET only. |
| provider | model | `*` | `^/api/integrations/provider(?:$\|/(?!callback$))` | session |  |
| sentryResponse | model | `*` | `^/api/sentry/webhook$` | signature |  |
| agents | model | `*` | `^/agents/` | session |  |
| apiMiss | model | `*` | `^/api/` | session |  |
| public-static | model | `GET` | `^/(?:$\|index\.html$\|(?:waitlist\|why-shiba)(?:/\|/index\.html)?$\|docs(?:/\|$)\|(?:_astro\|assets\|pagefind)/\|favicon(?:\.ico\|\.svg\|-32x32\.png)$\|robots\.txt$\|sitemap(?:-index\|-0)?\.xml$\|llms\.txt$\|404\.html$)` | public | Read-only public site assets under the existing ingress policy. |
| public-static-head | model | `HEAD` | `^/(?:$\|index\.html$\|(?:waitlist\|why-shiba)(?:/\|/index\.html)?$\|docs(?:/\|$)\|(?:_astro\|assets\|pagefind)/\|favicon(?:\.ico\|\.svg\|-32x32\.png)$\|robots\.txt$\|sitemap(?:-index\|-0)?\.xml$\|llms\.txt$\|404\.html$)` | public | Read-only public site assets under the existing ingress policy. |
| assets | model | `*` | `^/` | session |  |
