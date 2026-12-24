# Apps, MCP and skills readiness

This inventory describes the checked-in product contracts on November 7, 2026.
Counts describe discovery options, not connected accounts or successful vendor
calls. Each self-hosted deployment must configure and verify its own services.

## What is available to discover

| Inventory | Count | Meaning |
| --- | ---: | --- |
| Static integration-directory rows | 55 | Named entries, including grouped products and generic channels. |
| Rows labelled `live` | 10 | A Shiba product path exists; account setup and runtime acceptance remain separate. |
| Rows labelled `catalog_only` | 45 | Discovery metadata; the label does not establish a working connection. |
| Rows with app mappings | 43 | Map to 50 distinct app ids; these overlap the 55 rows. |
| Curated remote MCP presets | 8 | Stripe, Notion, Sentry, PostHog, Figma, Atlassian, GitHub (read-only) and Linear (read-only); these overlap the directory. |
| General managed-skill templates | 17 | Install as drafts, then review and activate. |
| Founder skill packs | 6 | Draft instructions and setup recipes; scheduled deployment remains blocked. |

The ten `live` labels are Gmail/Calendar, Slack, Microsoft Teams, Telegram, Discord, Shiba Mailbox,
Generic Webhook, External MCP, GitHub and Linear. A label can represent more than
one product, and some entries represent infrastructure rather than app actions.
Do not add these overlapping counts or present them as 55 connected apps.

The app catalog comes from Composio and is not limited to the 55 static directory
rows. Shiba pages it with search and readiness filters. A person can connect
a row with the setup state `ready`. A person can also try an `unverified` row that
declares OAuth or an API key, and connecting checks its setup again. A row with
`needs_configuration` or `unsupported` cannot connect. These are setup states, not connected or live
claims. No vendor action or live account has been verified by the fixture
acceptance.

Inventory sources: [integration directory](../packages/shared/src/integration-catalog.ts),
[MCP presets](../packages/shared/src/curated-mcp-vendors.ts),
[general templates](../apps/backend/src/skill-library/index.ts) and
[founder packs](../packages/shared/src/founder-skill-library.ts).

## Connection state and authority

| State | What it establishes | What is still required |
| --- | --- | --- |
| Catalog entry / preset | An option can be found. | A supported runtime path and deployment configuration. |
| Product path available | Shiba has an implementation for this surface. | Required resources, credentials and account-specific setup. |
| Configured | A server, binding or connection record exists. | Valid authentication and current service health. |
| Authenticated | An account completed authorization or has stored credentials. | Revalidation, tool review and scoped permissions. |
| Healthy | A bounded probe or discovery succeeded at its recorded time. | Actual account/action compatibility; health can change. |
| Reviewed and enabled | A human accepted the exact MCP tool schema and effect. | Principal or employee/resource grants. |
| Granted | The current actor and selected employee may use exact capabilities/resources. | An invocation allowed by current policy and a human approval when required. |
| Runtime verified | A recorded authorized call succeeded for a particular account, action and revision. | Separate verification of other actions, accounts and deployments. |

An employee's job title is a recommendation, not an owner/admin policy role.
Workspace visibility does not grant credentials, private context or tool access.
Removing a grant or changing a reviewed schema must affect later invocations.

## Connected apps

Shiba uses Composio for app sign-ins and app actions. The operator adds
`COMPOSIO_API_KEY` as a Worker secret. See
[the setup guide](../apps/web/src/content/docs/docs/integrations-setup.md) and
[the connector port](PORTS.md#connector-port). The key stays in the Worker;
provider credentials do not enter the model context or coding container.

Connect through **Integrations → Connectors** as the authenticated user, complete
vendor consent, then refresh the connection list. Account names are derived by
the Worker from the authenticated owner, rather than supplied by the browser.
An upstream service declaration does not prove its OAuth client is configured.
The catalog enables connection when provider setup metadata is `ready`, and for an
`unverified` row that declares OAuth or an API key. `needs_configuration` and
`unsupported` remain unavailable.
Reconnect states require attention before use. The provider health probe tests
service and metadata authentication, rather than live vendor actions.

For employee actions, select the connected service and exact resources in
**Employee tools**. The runtime discovers actions through
`integrations.search_actions` and requests them through `integrations.execute`.
Both use the current employee policy; execution requires human approval of the
exact action arguments. Connecting an account or adding an occupational template
does not install grants. A runtime credential or service health response alone
does not prove that the account permits an action.
Direct `POST /api/integrations/provider/execute` returns 403 and cannot substitute
for the registered employee approval path.

Personal connections remain scoped to the authenticated user. A separate
workspace-owned connection path is implemented in Integrations → Connectors:
a current native workspace owner/admin explicitly starts consent using a
server-derived workspace alias; Shiba keeps the receipt, grant, member, employee,
consent-generation and approval checks in the workspace integrations store. It does
not transfer a personal connection, and membership alone grants no account or
employee access. See [workspace app account design and authority](workspace-integrations.md).
This safely supports shared service accounts under explicit owner/admin authority;
legal ownership at the vendor is not inferred.

Sources: [adapter](../apps/backend/src/adapters/connector/composio/provider.ts),
[employee policy](../apps/backend/src/employee-tool-policy.ts) and
[runtime tools](../apps/backend/src/mcp-integration-tools.ts).

## Remote MCP servers

The [MCP guide](../apps/web/src/content/docs/docs/mcp.md) separates inbound clients
of Shiba's `/mcp` gateway from outgoing connections to vendor MCP servers. Six of the eight
presets provide a curated OAuth path with operator-registered client IDs and
encrypted credential storage, plus a bearer form where the vendor supports it. Client registration,
consent, supported account tier and vendor endpoint compatibility remain live
prerequisites. Custom remote servers use HTTPS Streamable HTTP and an exact
trusted public host; local/private destinations, stdio and SSE-only transport
are unavailable through this registry.

Vendor prerequisites differ: [Figma currently requires an approved MCP client](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/),
and [Sentry documents OAuth-only connections](https://mcp.sentry.dev/).
Shiba's Figma client approval and live vendor consent have not been verified.
The bearer form cannot make an OAuth-only vendor accept arbitrary API keys.

The two added [GitHub](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md)
and [Linear](https://linear.app/docs/mcp) presets pin vendor-documented read-only
Streamable HTTP endpoints and use scoped bearer tokens. Their OAuth setup paths
are not offered: GitHub requires a client-secret flow and Linear documents
client registration that Shiba does not implement. Documentation was checked on
November 7, 2026; no live authenticated account or schema verification is claimed.
Tools remain disabled/unreviewed and default to an approval-required review
recommendation. [Catalog expansion evidence](verification/mcp-catalog-expansion-20261107.md).

After sign-in, discover tools, inspect their schema, review each effect, enable
the selected capabilities and grant the intended principal or employee exact
resources. Server errors and changed schemas require renewed discovery/review.
Potential writes require an exact-call human approval. A model cannot resolve
its own approval. Schema shapes that cannot be safely resource-scoped remain
unavailable to employees instead of receiving broad grants.

Sources: [registry and invocation checks](../apps/backend/src/external-mcp.ts),
[OAuth](../apps/backend/src/external-mcp-oauth.ts) and
[employee boundary](../apps/backend/src/employee-external-mcp.ts).

## Skills and founder setup

Managed run skills and extension skills are separate surfaces:

- **Run-attached skills:** the seventeen general templates and six founder packs
  create owner-scoped drafts. Review the exact instructions, mark reviewed, then
  activate that version. Approved tasks freeze at most five selected skill pins;
  changed or inactive versions cannot silently replace the approved instructions.
- **Extension skills:** enabled personal/workspace instructions are discoverable
  on eligible employee Work turns through `list_skills`, then loaded with
  `get_skill_instructions` and a current version. Owner/session, visibility,
  version and enabled-state checks apply. These instructions do not confer app
  permissions or action approval.

Founder packs offer a reviewed employee-setup path. Review the recipe and its
digest before importing an `archived_pending_review` employee and draft skills,
then activate skills and configure real app connections and resource grants
separately. Recipe previews write nothing. Installation retries reuse the owner's
existing installed skill without replacing active instructions. Setup does not create
connections, permissions, recurring schedules or running employees. Direct
`POST /api/founder-skills/:id/deploy` returns **409** with
`integration_schedule_configuration_required`; a listed suggested schedule is
not a deployed automation.

Sources: [draft installation](../apps/backend/src/skill-library/install.ts),
[managed review and versions](../apps/backend/src/skills-store.ts),
[extension runtime tools](../apps/backend/src/extension-skills-tools.ts),
[employee turn exposure](../apps/backend/src/agents/orchestrator.ts) and
[founder setup](../apps/backend/src/founder-skills-routes.ts).

## Acceptance limits

Local tests can establish setup, isolation, revocation and approval behavior with
fixtures. Real acceptance additionally needs a deployed matching revision,
authenticated users, configured vendor clients and authorized accounts.
Record the account, exact action, success/error, cleanup and cross-user denial
without recording credential values. This document does not claim those live
vendor checks have passed.

The [November 4 browser acceptance](verification/integrations-local-browser-20261104.md)
records the prior local Worker/dashboard journeys and separate responsive component
checks. Remote MCP success and vendor actions were not exercised. Reports retain expected HTTP failures and SDK navigation warnings.
The [preview observation](verification/preview-auth-reexposure-20261104.json)
separately records the deployed anonymous default identity after external operator
changes; the branch's static-only authentication protection is not deployed there.

## Consent and dispatch limits

An app account has an opaque Shiba connection identifier. It is derived from the owner, the app, the Composio account and its auth config. A new sign-in changes that identifier; old grants and approvals fail current-connection checks. A connection is not executable merely because it is stored.

The adapter reads the owned accounts again immediately before dispatch and names the exact account in the action request. A credential change in Composio at the same moment is outside this guarantee; this implementation does not claim atomic vendor-account substitution protection.

## Workflow template expansion (November 7)

Six original instruction templates add inbox triage, meeting preparation, document
research, task planning, weekly summaries and social drafts to the existing skill
library. They use the same draft, review and activation path; they do not add
provider adapters, OAuth grants, scheduled jobs or automatic publishing.

A public feature inventory describes integrations, MCP servers and skills as separate capabilities and does
not enumerate bundled skill names. These Shiba templates are independently written
workflows, not copied skills from another product or a claim of complete feature parity.
Six additional role-focused templates cover marketing campaign briefs, sales
account briefs, product specifications, design review notes, operations runbooks
and QA test plans. They produce review-first drafts from supplied or explicitly
granted sources, not new roles, automatic skill installation or external actions.
The general library now contains seventeen templates; MCP presets total eight.
See the [role-draft verification](verification/skill-role-drafts-20261107.md).

## Named integration coverage

All eleven apps from that product README have exact app mappings:
Gmail, Google Calendar, Google Sheets, Google Drive, Notion, Asana, Slack,
GitHub, LinkedIn, X/Twitter and Outlook. Outlook Calendar, Instagram and YouTube
are mapped too. An app keeps a separate Composio id where the two ids differ.

These are directory mappings into the existing dynamic provider flow, not new
adapters or successful live calls. Native Gmail, Slack and GitHub
bindings remain intact. Provider setup, consent and employee resource grants are
still required; this does not establish parity with every Composio integration.
