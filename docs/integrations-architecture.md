# Integration package boundaries

Shiba uses one OpenConnector adapter and one reviewed external MCP registry. The dashboard must call those actual runtimes; a shared schema, catalog card or database table does not establish an execution path. [Readiness and setup](integrations-readiness.md) distinguish inventory from configured accounts.

| Owner | Responsibility | Excluded responsibilities |
| --- | --- | --- |
| `packages/shared` (`@shiba/shared`) | Pure TypeScript/Zod request/response schemas, catalog IDs, readiness states and employee/skill contracts. | Cloudflare bindings, provider clients, secret values, application imports or network effects. |
| `apps/backend/src/integrations` | Backend provider port, OpenConnector adapter and injected fetch transport. | Browser state and presentation. |
| Backend routes, MCP gateway and employee tools | Verify requesting identity; derive owner aliases; validate connections, resources, versions, grants and exact action approvals. | Treating occupational labels, catalog status or skill instructions as authority. |
| `apps/frontend` | Typed canonical clients, connection/setup UI and actor-scoped request state. | Direct upstream admin/runtime calls, secret storage or alternate mock registries in normal operation. |
| `packages/sdk` | Generated public API types and client; build-time OpenAPI consistency checks. | Backend runtime implementation or provider credentials. |
| Pinned OpenConnector sibling | Independently deployed upstream Worker, its own storage, encryption and OAuth callback. | Sharing Shiba's D1, provider tokens or permission authority by package import. |
| `infra/openconnector.ts` and deploy workflows | Explicit preparation, configuration and deployment of the sibling and host bindings. | Automatic credentials, client registration, consent or service installation during an app build. |

```mermaid
flowchart LR
  UI[Dashboard] --> API[Authenticated Shiba routes]
  Shared[Shared wire contracts] --> UI
  Shared --> API
  API --> Policy[Owner, membership, version and action policy]
  Policy --> Port[Backend provider port]
  Port --> OC[OpenConnector sibling]
  Policy --> MCP[Reviewed MCP registry and transport]
  Skills[Versioned skill instructions] --> Policy
```

Provider credentials stay in backend Worker bindings or encrypted server records. The frontend receives readiness and safe account metadata. The sandbox receives managed-provider placeholders; server egress attaches credentials only after the approved route and resource checks. A skill supplies instructions and cannot grant a tool, account or approval.

Private OpenConnector connections are selected by the authenticated owner's server-derived alias. They are not workspace-shared accounts. A workspace-visible MCP record similarly does not authorize another actor to use its credentials: execution still intersects the registered tool, workspace, actor, membership, employee grants and current version. Unsupported schemas and transports remain unavailable.

The existing provider port stays backend-local because it currently has one service consumer. Reusable wire contracts already belong in `@shiba/shared`; moving the adapter into a new public package would add a dependency edge without a second runtime consumer. A future adapter package must expose an injected transport and secret-free contract, with credentials and authorization supplied by its server caller.

Builds remain separate from provisioning. `pnpm build` compiles application assets and validates documentation; it does not deploy OpenConnector or accept vendor terms. TypeScript project references, source import lint, SDK generation checks, backend HTTP fixtures and browser journeys verify the boundaries. Tests are deliberately uncached. Real OAuth, provider actions and remote MCP compatibility require configured authorized services and separate live acceptance.

## Custom REST APIs

Custom APIs (`SHIBA_CUSTOM_API`, default off) let a workspace owner or admin register a REST service Shiba has no connector for. They exist so a team can give employees narrow, reviewed access to an internal or vendor API without writing an adapter. User guide: [Custom APIs](../apps/web/src/content/docs/docs/custom-apis.md).

| Piece | File | Role |
| --- | --- | --- |
| Wire contract | `packages/shared/src/custom-apis.ts` | Auth schemes, limits, integration, operation, preview and level shapes. No secrets. |
| Storage | `migrations/0097_custom_api_integrations.sql`, `custom-api-store.ts` | `custom_api_integrations` and `custom_api_operations`. The credential is an `org_secrets` row, kind `custom-api`, name = integration id. |
| Schema and import | `custom-api-schema.ts`, `custom-api-openapi.ts` | Normalizes operation input and parameter schemas; parses OpenAPI 3 JSON without dependencies (local `$ref`s only). |
| Outbound request | `custom-api-http.ts` | Builds the exact request, applies the base-URL guard from `custom-endpoints.ts`, attaches the credential after the preview, sends with `fetchNoRedirect`, a timeout and a response cap. |
| Employee tools | `custom-api-employee.ts`, `employee-run-tools.ts` | Lists operations not set to Off as the `custom_api` catalog source; Ask freezes the request in `employee_tool_approvals`, the requester approves in the dashboard, the retry claims the approval once. |
| Routes | `custom-api-routes.ts`, `employee-tool-routes.ts` | `/api/custom-apis` CRUD, import, test (preview then confirm) and levels; custom branch in the approvals list and decide route. |

```mermaid
sequenceDiagram
  participant E as Employee turn
  participant W as Worker
  participant P as Requesting person
  participant A as Registered API
  E->>W: tool_call capi_<id>_<key>(args)
  W->>W: reread API, operation, level; check args; build preview
  W-->>E: pending_approval + exact request (nothing sent)
  P->>W: approve in Tool policy (dashboard only)
  E->>W: same call again
  W->>W: preview and policy version still match; claim approval once
  W->>A: request with credential added here
  A-->>W: response (cap 64 KB, no redirects)
  W-->>E: status + response wrapped as untrusted
```

### Notes for AI

- Capability id is `api:custom:<apiId>:<opId>`; tool name is `capi_<12 hex of apiId>_<op key>`. Op ids are stable across edits (upsert by `(api_id, op_key)`), so a level survives an edit; removing an operation deletes its level rows.
- `policyVersion` for an approval is `custom-api:<generation>:<op version>`. Generation bumps on a base URL, auth scheme, auth setting or credential change; op version is a hash of method, path and schema. Either change strands older approvals.
- Approvals use capability kind `connector` and set `account_id` to the API id on purpose: the chat and Slack decide path refuses approvals with an account id, so only the dashboard route decides them, and only the actor whose session asked. `alwaysApprove` is refused; Auto is set from `/api/custom-apis/levels` and only for GET.
- Delegated employees get no custom API tools unless the delegation ceiling names the capability id (`clampEmployeeRunToolContext`). Today no ceiling does.
- The SSRF guard checks hostnames and literal IPs; it does not resolve DNS. Workers `fetch` cannot reach private networks, which is the second layer.
- Pending: no per-operation response schema, no OAuth scheme, no YAML OpenAPI import, no live acceptance against a real API.
