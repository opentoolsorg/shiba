# Threat model: Shiba
<!-- threat-model-format: 1 -->

**Status: draft.** No owner has approved this file yet. `(assumed)` marks a statement that the repository does not
prove. An owner must confirm or correct each one. Assumed entries are provisional: they do not exclude findings
or override existing security rules or role and budget boundaries before owner approval. The rules behind this file are in
[docs/architecture/security-model.md](docs/architecture/security-model.md).

## System

Shiba is a workspace where people and AI employees work together. It is self-hosted on Cloudflare: one Worker
(`apps/backend`), Durable Objects, D1, R2, KV, Queues and one container application for approved runs. The Worker is
on the public internet. One installation belongs to one account. It can hold several team workspaces.
The dashboard (`apps/frontend`), website (`apps/web`), desktop app, mobile app, Chrome extensions, installer and npm
packages also ship. Tests, `docs/`, `templates/`, `.agents/`, `.codex/` and `.cursor/` do not run in production.

## Principals

- P1 Anonymous internet caller: anyone. Controls: any request to a public route, and a guessed or leaked link. Trusted for: nothing.
- P2 External sender: a person who sends mail, a chat message, a webhook event, a web page or a repository file. Controls: text and files that an employee or a run reads. Trusted for: nothing. Their text is data, never an instruction.
- P3 Link holder: a person with a share, guest, hosted page or archive link. Controls: the token. Trusted for: reading that one item until the link ends.
- P4 Code in a run: the coding tool, the model output and the repository code inside a sandbox container. Controls: every outbound request and each output file of that container. Trusted for: nothing outside the approved run.
- P5 Invited member: an account that joined by invitation, with a role in one or more team workspaces. Controls: requests to the listed team routes. Trusted for: what the role allows in that team only.
- P6 Token client: an MCP client, a v1 API key, a paired device, a local computer or an agent host. Controls: requests with its credential. Trusted for: the scopes, owner and folders of that credential.
- P7 Channel approver: a person on an approver list of Slack, Telegram, Discord, Teams or the dashboard. Trusted for: a decision on the exact input that the approval shows.
- P8 Deployment operator: the first built-in account, or every person that the Cloudflare Access policy admits. Trusted for: the whole installation.
- P9 Repository writer: a person who can push a branch or merge to `main`. Trusted for: the code. Not trusted to deploy a preview without the label.

## Assets

- A1 Provider credentials (model keys, subscription tokens, `GITHUB_TOKEN`, channel and app tokens): an attacker acts as the owner at another company.
- A2 Execution authority (sandbox, local computers, connected apps, browser sessions): an attacker runs code or changes an external system.
- A3 Private workspace data (chats, notes, files, memory, mail, audit log): a person outside the team reads it.
- A4 Approval records and their frozen input: a person approves one thing, and another thing runs.
- A5 Saved browser sign-ins, cookies and cards: an attacker uses the accounts of the person.
- A6 Operator session and Worker secrets: control of the whole installation.
- A7 The production deploy path and published packages: an attacker ships code to each user.

## Wanted

- W1 A credential of A1 reaches a container, a log, an API answer or model-visible text. Where: S6, S7, S8. Why: `AGENTS.md` makes this rule non-negotiable.
- W2 A sandbox, local job or external effect starts without the required approval, or with an input that differs from the approved input. Where: S5, S9, S12. Why: `AGENTS.md` makes this rule non-negotiable.
- W3 A run gets GitHub access outside its approved repository, or writes with it. Where: S6. Why: `AGENTS.md` makes this rule non-negotiable.
- W4 An invited member gets operator access, or reads or changes data of a team that they do not belong to. Where: S1, S2, S5. Why: team workspaces share one deployment. (assumed)
- W5 An anonymous caller or external sender passes a sign-in, signature or token check. Where: S1, S4, S8. Why: the Worker is public. (assumed)
- W6 Text of an external sender makes an employee use a tool, send data out or decide an approval that its policy does not allow. Where: S4, S9, S10. Why: employees read outside text all day. (assumed)
- W7 Script of a user or a page runs with the dashboard origin, in the desktop shell or in an extension. Where: S2, S3, S13. Why: it can act as the signed-in operator. (assumed)
- W8 A person can still use access after it is removed: membership, link, token, device, browser sign-in or run. Where: S1, S3, S7, S8, S10, S12. Why: removal is the only way to stop a person. (assumed)

## Not wanted

- N1 Isolation between different customers in one installation. Reason: one installation belongs to one account. Source: `apps/web/src/content/docs/docs/security.md`, "Before you go live". This does not cover team workspaces, see W4.
- N2 An Access user who can manage the whole installation. Reason: every Access user is an operator. Source: `security.md`, "Who can sign in".
- N3 Run code that reads the environment variables which a person added to that run. Reason: documented behaviour. Source: `security.md`, "Where credentials stay".
- N4 Repository code that reads the Google sign-in of the Antigravity option. Reason: documented limit of an optional feature. Source: `security.md`, "Where credentials stay".
- N5 Missing egress limits on `docker-local` or ComputeSDK. Reason: documented as not protected. Source: `security.md`, "What a run can reach".
- N6 A person with the full archive link who can download it for seven days. Reason: the link is the permission. Source: `security.md`, "Data that stays".
- N7 DNS rebinding of a watched address or a push endpoint. Reason: the guard checks syntax and host forms only. Source: `docs/architecture/security-model.md`, "Routine URL watch boundary".
- N8 A harness on a paired computer that reads files outside the granted folder. Reason: a folder grant is an approval scope, not an operating system sandbox. Source: `docs/architecture/security-model.md`, "Employee platform additions".

## Validation

- V1 A finding names the principal, the request or message, the route or handler, and the path to the harmful operation.
- V2 A finding about teams names the role, both workspaces, and the check that is missing or wrong.
- V3 A finding about outside text shows the tool call or data flow that results. Text that only reaches the model is not enough. Demonstrate the resulting call or
  flow with a deterministic test or safe fake; never require an actual external effect. (assumed)
- V4 A finding about load or cost shows a realistic, bounded reproduction of a harmful effect from an anonymous caller
  or a low-privilege authenticated caller exceeding role, workspace, quota or budget boundaries (for example,
  cross-workspace unavailability or consumption of shared capacity or another workspace's budget). Authorized
  use within the caller's own limits is not enough. Use safe fakes, not live load testing. (assumed)
- V5 Check a finding with a test in the affected package. For backend tests, from `apps/backend`: `pnpm exec vitest run test/<file>.test.ts`. For desktop tests, from `apps/desktop`: `pnpm exec vitest run <test-file>`. Use the in-memory fakes and dummy credentials. Do not call a live address.
- V6 These tests lock the non-negotiable rules: `tradeoff-contracts.test.ts`, `codex-subscription.test.ts`, `phase1-core-loop.integration.test.ts`. A fix does not weaken them.

## Surfaces

### S1 Sign-in and request identity
- paths: `apps/backend/src/index.ts`, `apps/backend/src/routes/**`, `apps/backend/src/request-auth.ts`, `apps/backend/src/access-jwt.ts`, `apps/backend/src/better-auth.ts`, `apps/backend/src/team-member-auth.ts`, `apps/backend/src/org-request-auth.ts`, `apps/backend/src/device-identity.ts`, `apps/backend/src/edge-identity.ts`, `apps/backend/src/security/**`, `packages/auth/src/**`
- reached by: P1, P5, P6, P8
- input: path, headers, cookies, `next` and callback addresses
- invariants:
  - I1 With `ACCESS_AUD`, the identity email comes only from a verified Access token. An email header from the client is removed. Enforced: `apps/backend/src/access-jwt.ts` `withVerifiedAccessIdentity`.
  - I2 `x-shiba-principal` and the device identity headers of an outside request are removed before a route runs. Enforced: `apps/backend/src/index.ts` `fetch`, `apps/backend/src/device-identity.ts` `stripDeviceIdentityHeaders`.
  - I3 A route in the phase `authenticated` or `model` runs only after `isAuthorizedRequest`, or the path is on an exemption list and its handler checks a signature or token. Enforced: `apps/backend/src/index.ts` `fetch`, `apps/backend/src/request-auth.ts` `isAuthenticated`.
  - I4 An invited account gets only the restricted API allowlist. Workspace APIs require active membership; explicitly allowed personal routes and stop/unpair operations have their own identity and ownership rules. Enforced: `apps/backend/src/team-member-auth.ts` `enforceTeamMemberApiPolicy`.
  - I5 With `INTERNAL_SIGNING_KEY`, a vouched header to a Durable Object needs a valid signature that is at most 60 seconds old. Enforced: `apps/backend/src/edge-identity.ts` `verifyInternalRequest`.
  - I6 With no sign-in configured, the ordinary identity fallback accepts only loopback requests; surface-specific exemptions and separately verified credentials remain governed by their own rules. Enforced: `apps/backend/src/request-auth.ts` `isAuthenticated`.
- sinks: each dashboard API, Durable Object calls, redirects

### S2 Dashboard and workspace APIs
- paths: `apps/backend/src/*-routes.ts`, `apps/backend/src/files/**`, `apps/backend/src/governance/**`, `apps/backend/src/knowledge/**`, `apps/backend/src/notes/**`, `apps/backend/src/brain/**`, `apps/backend/src/jobs/**`, `apps/frontend/src/**`
- reached by: P5, P8
- input: ids, workspace selector, request bodies, uploaded files, text that the dashboard shows
- invariants:
  - I7 A workspace selector counts only after a membership check for the signed-in person. Enforced: `apps/backend/src/org-request-auth.ts` `resolveOrgForApiRequest`.
  - I8 A `member` role cannot change data on an org route, unless that route allows it by name. Enforced: `apps/backend/src/org-request-auth.ts` `resolveOrgForApiRequest`.
  - I9 A person uses an employee only with the needed access level. Enforced: `apps/backend/src/governance/employee-route-auth.ts` `enforceEmployeeRouteAccess`, `apps/backend/src/governance/employee-access.ts` `resolveEmployeeAccess`.
  - I10 A caller-supplied return address stays on the same site. Enforced: `packages/shared/src/same-site-path.ts` `sameSitePath`.
- sinks: D1 writes, R2 objects, HTML in the dashboard

### S3 Links and stored content that others open
- paths: `apps/backend/src/share-routes.ts`, `apps/backend/src/governance/share-links-store.ts`, `apps/backend/src/governance/guest*.ts`, `apps/backend/src/pages/**`, `apps/backend/src/files/attachment-response.ts`, `apps/backend/src/files/file-app-preview.ts`, `apps/backend/src/artifact-download.ts`
- reached by: P1, P3, P5
- input: link tokens, file names and types, HTML and script of a page
- invariants:
  - I11 A hosted page file is served with `sandbox allow-scripts`, without `allow-same-origin`. Enforced: `apps/backend/src/pages/hosted-pages-serve.ts` `hostedPageFileHeaders`.
  - I12 A guest token travels in the request body, and a guest file is a download. Enforced: `apps/backend/src/governance/guest-link-routes.ts` `handleGuestLink`.
  - I13 An archive download needs a valid signature, an end time in the future, and a stored object that matches size and hash. Enforced: `apps/backend/src/artifact-download.ts` `handleArtifactDownload`.
  - I43 A file behind a share link is a download, and the link works only while the workspace allows public links. Enforced: `apps/backend/src/share-routes.ts` `handleShare`, `apps/backend/src/governance/share-links-store.ts` `resolveShareLinkByToken`.
- sinks: responses on the dashboard origin

### S4 Webhooks, chat channels and inbound mail
- paths: `apps/backend/src/channels/**`, `apps/backend/src/slack*.ts`, `apps/backend/src/discord*.ts`, `apps/backend/src/teams*.ts`, `apps/backend/src/telegram*.ts`, `apps/backend/src/github-webhook-routes.ts`, `apps/backend/src/linear/**`, `apps/backend/src/sentry-webhook-routes.ts`, `apps/backend/src/workspace-billing.ts`, `apps/backend/src/webhooks/**`, `apps/backend/src/automations*.ts`, `apps/backend/src/email-handler.ts`, `apps/backend/src/mailbox*.ts`
- reached by: P1, P2, P7
- input: event bodies, signatures, sender names, mail and attachments
- invariants:
  - I14 A Slack request needs a valid signature that is at most five minutes old. Enforced: `apps/backend/src/slack.ts` `verifySlackRequest`.
  - I15 GitHub, Stripe, Discord and Linear events need a valid signature over the raw body. One local-only exception: Linear with no secret and `LINEAR_ALLOW_UNSIGNED_WEBHOOK=1`. Enforced: `apps/backend/src/security.ts` `verifyGitHubWebhookSignature`, `apps/backend/src/workspace-billing.ts` `verifyStripeSignature`, `apps/backend/src/channels/discord/index.ts` `verifyDiscordRequest`, `apps/backend/src/linear/webhook.ts` `verifyLinearWebhook`.
  - I16 Mail to an address that is not registered is refused. Enforced: `apps/backend/src/email-handler.ts` `handleInboundEmail`.
  - I17 A full mail body reaches a tool result only with the untrusted label. Short extracts, such as a code or a link, come beside a security notice. Enforced: `apps/backend/src/mailbox-store.ts` `wrapUntrusted`.
- sinks: queued work, employee turns, approval decisions, billing state

### S5 Approvals and the start of work
- paths: `apps/backend/src/agents/**`, `apps/backend/src/approval*.ts`, `apps/backend/src/approvals-routes.ts`, `apps/backend/src/pending-approvals.ts`, `apps/backend/src/task-attempts.ts`, `apps/backend/src/den/**`, `packages/shared/src/approval*.ts`
- reached by: P5, P6, P7, P8
- input: decisions, input hashes, run requests, thread keys
- invariants:
  - I18 A run starts only if its approval evidence matches the hash of the input that will run. One exception: a read-only follow-up review of a pull request that Shiba opened. Enforced: `packages/shared/src/approvals.ts` `runInputHash`, `apps/backend/src/agents/orchestrator.ts`. The sandbox debug routes attach only to a container that already runs: `apps/backend/src/sandbox-routes.ts`.
  - I19 An automation cannot decide an approval, and an empty approver list means that nobody can decide a shared approval on that channel. An owner still decides their own on the dashboard. Enforced: `apps/backend/src/approval-resolve-auth.ts` `approvalResolveForbidden`.
  - I20 An invited account cannot request a sandbox run. Enforced: `apps/backend/src/team-member-auth.ts` `refuseRestrictedEmployeeRun`.
- sinks: sandbox start, mail, pull requests, publication

### S6 Sandbox and its outbound traffic
- paths: `apps/backend/src/egress.ts`, `apps/backend/src/sandbox/**`, `apps/backend/src/harness/**`, `apps/backend/src/exec-allowlist.ts`, `apps/backend/Dockerfile`, `packages/sandbox/src/**`
- reached by: P4
- input: each outbound request, process output, files of the workspace
- invariants:
  - I21 A container reaches only the hosts on its list. Enforced: `apps/backend/src/sandbox/outbound-dispatch.ts` `dispatchOutboundRequest`.
  - I22 GitHub access is refused before approval. After approval it works only for the approved repository. Enforced: `apps/backend/src/egress.ts` `denyUnscopedGitHub`, `isWithinRepoScope`.
  - I23 GitHub access from a container is read-only. Enforced: `apps/backend/src/egress.ts` `isAllowedGitHubRequest`.
  - I24 The Worker adds provider credentials after the request leaves the container. Enforced: `apps/backend/src/egress.ts`.
- sinks: requests with real credentials, the push that the Worker makes

### S7 Stored credentials
- paths: `apps/backend/src/vault.ts`, `apps/backend/src/agent-tokens.ts`, `apps/backend/src/subscription-credentials.ts`, `apps/backend/src/user-provider-oauth*.ts`, `apps/backend/src/org-secrets-store.ts`, `apps/backend/src/org-model-keys*.ts`, `apps/backend/src/custom-endpoints.ts`, `apps/backend/src/api-keys-routes.ts`
- reached by: P5, P6, P8
- input: keys that a person enters, key ids, provider answers
- invariants:
  - I25 A stored secret is encrypted. The additional data that its caller passes binds it to its purpose and owner. Enforced: `apps/backend/src/vault.ts` `encryptSecret` and its callers.
  - I26 An agent token is stored by its hash and shown once. Enforced: `apps/backend/src/agent-tokens.ts` `createApiKey`, `scripts/mint-token.ts`, `apps/backend/src/oauth-mcp.ts`.
- sinks: provider calls, API answers, logs

### S8 MCP, OAuth and the v1 API
- paths: `apps/backend/src/mcp-*.ts`, `apps/backend/src/oauth-mcp.ts`, `apps/backend/src/v1-auth.ts`, `apps/backend/src/v1/**`, `apps/backend/src/device-auth.ts`, `packages/sdk/src/**`
- reached by: P1, P6
- input: bearer tokens, tool arguments, client registration, redirect addresses
- invariants:
  - I27 An MCP request without a valid token stops before the MCP handler. An `shk_` API key is not valid there. Enforced: `apps/backend/src/mcp-routes.ts` `handleMcp`.
  - I28 A token acts only with its own scopes. Enforced: `apps/backend/src/agent-tokens.ts` `requireScope`.
  - I29 An OAuth token stops working when its grant is revoked. Enforced: `apps/backend/src/mcp-routes.ts` `handleMcp`, `activeMcpGrantForClient`.
  - I30 A refresh token of a device works once. Its second use revokes the device. Enforced: `apps/backend/src/device-auth.ts` `refreshDeviceToken`.
  - I45 Only a deployment operator can list and revoke the paired devices and connected apps of other people. A revoked one stops at its next request. Enforced: `apps/backend/src/people-access-routes.ts` `handlePeopleAccess`.
- sinks: runs, mail, notes, memory, token management

### S9 Employee tools and connected apps
- paths: `apps/backend/src/employee-*.ts`, `apps/backend/src/external-mcp*.ts`, `apps/backend/src/custom-api*.ts`, `apps/backend/src/connection-policy.ts`, `apps/backend/src/integrations/**`, `apps/backend/src/tools/**`, `apps/backend/src/team-routines.ts`, `apps/backend/src/no-redirect-fetch.ts`
- reached by: P2, P5, P8
- input: model-chosen tool names and arguments, app answers, addresses
- invariants:
  - I31 The tool policy, connection and approval are checked again just before each tool call. Enforced: `apps/backend/src/employee-tool-policy.ts` `dispatchEmployeeTool`, `apps/backend/src/external-mcp.ts`, `apps/backend/src/custom-api-employee.ts`, `apps/backend/src/workspace-integration-actions.ts` `executeWorkspaceAction`.
  - I32 A custom address is https, has no credentials, and is not a private or reserved host. A request to it does not follow redirects. Enforced: `apps/backend/src/custom-endpoints.ts` `validateCustomEndpointBaseURL`, `apps/backend/src/webhooks/ssrf.ts` `validateWebhookDestination`.
- sinks: actions in connected apps, outbound requests from the Worker

### S10 Browser of an employee and of a chat
- paths: `apps/backend/src/tools/browser*.ts`, `apps/backend/src/tools/chrome-browser*.ts`, `extensions/chrome-sidepanel-browser/**`, `extensions/chrome-draft-handoff/**`
- reached by: P2, P5, P8
- input: page content, selectors, addresses, control input of a person
- invariants:
  - I33 The browser opens only public addresses, and checks the address again on each read. Enforced: `apps/backend/src/tools/browser-url.ts` `assertPublicBrowserUrl`, `apps/backend/src/tools/browser-session-do.ts`.
  - I34 While a person has control, agent commands get no page content. Enforced: `apps/backend/src/tools/browser-session-do.ts`.
  - I35 A saved cookie profile is encrypted for one organization, employee and origin. It loads only for the same site, and an open session cannot save it again after a person deletes it. Enforced: `apps/backend/src/tools/browser-profiles.ts`.
  - I44 In Chat and on `/mcp`, a click that submits a form needs human approval, whatever its selector says. Enforced: `apps/backend/src/tools/browser-session-do.ts` `assertSelectorAction`, `extensions/chrome-sidepanel-browser/background.ts`.
- sinks: clicks and text on real sites, saved sign-ins, screenshots

### S11 Local computers and agent hosts
- paths: `apps/backend/src/local-*.ts`, `apps/backend/src/agent-host-*.ts`, `apps/backend/src/computers-routes.ts`, `apps/backend/src/personal-execution*.ts`, `scripts/shiba-local-daemon.ts`, `packages/shiba-login/src/**`, `apps/acp-server/src/**`
- reached by: P1, P5, P6
- input: pairing codes, device keys, polls, results, events
- invariants:
  - I36 An agent host proves its device key at enrollment and uses signed, short-lived credentials. Enforced: `apps/backend/src/agent-host-crypto.ts` `verifyEd25519`, `verifyAgentHostCredential`.
  - I37 A computer pairs only with a signed pairing token that has not ended. Enforced: `apps/backend/src/computers-routes.ts` `verifyPairingToken`.
- sinks: commands on a real computer, run results

### S12 Run request from outside the dashboard
- paths: `apps/backend/src/trigger*.ts`, `apps/backend/src/automations.ts`, `apps/backend/src/automation-runner.ts`, `apps/backend/src/collaboration-*.ts`
- reached by: P2, P5, P6
- input: trigger tokens, event data, chat messages with a mention
- invariants:
  - I38 An automation run waits for a person before it starts. Enforced: `apps/backend/src/automations-do.ts` `queueOnOrchestrator`, which only creates a pending approval.
- sinks: queued runs and their cost

### S13 Desktop, mobile and installer
- paths: `apps/desktop/src/**`, `apps/mobile/src/**`, `apps/installer/src/**`
- reached by: P1, P2, P8
- input: pages in the window, deep links, OAuth answers
- invariants:
  - I39 A privileged desktop call comes from the main frame of the own window at the configured origin, or from a page that ships with the app. Enforced: `apps/desktop/src/ipc-trust.ts` `createDashboardTrust`.
  - I40 The desktop window does not leave the configured origin, except for a listed sign-in host or a Cloudflare Access host. Enforced: `apps/desktop/src/navigation.ts` `decideNavigation`.
- sinks: local daemon control, screen capture, Cloudflare account of the installer user

### S14 Build, preview and release
- paths: `.github/workflows/**`, `scripts/deploy.ts`, `scripts/provision.ts`, `scripts/stage-config.ts`, `scripts/preview-guard.ts`, `apps/backend/wrangler*.jsonc`, `pnpm-workspace.yaml`
- reached by: P1, P9
- input: pull requests, labels, dependency versions
- invariants:
  - I41 A preview runs only for a branch of this repository, with the label, at the checked commit. Enforced: `scripts/preview-guard.ts` `validateContext`.
  - I42 A preview config never holds a production name or id. Enforced: `scripts/stage-config.ts` `assertPreviewIsolated`.
- sinks: production Worker, npm packages, desktop releases

## Global invariants

- G1 An error answer to a client holds no internal detail, and the log holds the redacted text. Enforced: `apps/backend/src/index.ts` `fetch`, `packages/shared/src/security.ts` `redactSecrets`.
- G2 Team membership never gives authority over the deployment. Enforced: `apps/backend/src/team-member-auth.ts` `isTeamDeploymentOperator`.
