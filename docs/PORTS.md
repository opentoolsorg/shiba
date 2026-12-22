# Backend ports

## Sandbox

`apps/backend/src/ports/sandbox/interface.ts` exposes the existing shared
`@shiba/sandbox` types. `get(id)` retains the existing lazy creation semantics;
there is no new eager create step before approval. The contract includes streamed
execution, file IO, preview ports, optional snapshots, capabilities and destruction.
Old `sandbox/interface.ts`, `sandbox/provider.ts`, `sandbox/client.ts` and
`sandbox/computesdk-lazy.ts` paths remain compatibility exports.

`createSandboxRegistry(env, dependencies?)` creates an execution-context registry.
Pass it into `createSandboxOps` or the static-preview dependency context. Legacy
helpers use one registry per Worker env. Provider instances are cached within that
context; organization runner rotation retains its existing versioned cache keys.
Selection remains task, custom agent, organization, deployment env, then Cloudflare.
The existing egress opt-in guard still applies to providers without edge enforcement.

Backend Cloudflare RPC resolution and the Sandbox Durable Object live in
`adapters/sandbox/cloudflare/`. The separately approved offline desktop's file
transport uses the sandbox file port. ComputeSDK host loading and remote runner
construction are in `adapters/sandbox/computesdk/`. Both reuse the existing
`packages/sandbox` transport implementations to retain compatibility with its
non-Worker consumers. Backend core imports no Cloudflare Sandbox SDK directly.
The legacy RPC port still exposes Cloudflare-specific diagnostics used by sandbox
routes; replacing that diagnostic API is a separate behavior/API change.

Run the backend `sandbox-port-contract`, `sandbox-port-registry` and
`sandbox-port-boundary` tests. The contract executes both adapters with in-memory
RPC/client fakes. The boundary test restricts Cloudflare SDK imports to its adapter
folder (and permits the Worker entry's Durable Object class export).

### Adding Docker or E2B

1. Implement a backend adapter under `adapters/sandbox/<vendor>/` using the shared
   `SandboxProvider` and `SandboxInstance` contracts; keep vendor clients there.
2. Register its factory with the shared provider registry consumed by the backend
   registry. Preserve custom registration overrides and existing selection precedence.
3. Declare truthful capabilities and retain the existing unenforced-egress opt-in.
   Reject unsupported operations explicitly. Do not move credentials into containers.
4. Add the adapter to `sandbox-port-contract.test.ts` with a fake native client,
   including creation, streaming output, IO, preview, optional snapshots and teardown.
5. Add selection/preflight tests and separate host integration tests before enabling
   real execution. Existing Docker and E2B package adapters are unchanged by this PR.

Follow-ups: the ComputeSDK capability catalog can advertise snapshots for a backend
while its current instance wrapper has no snapshot method. The port keeps that
method optional to preserve behavior; a later adapter change should align them.

---

# Connector port

The connector boundary lives in `apps/backend/src/ports/connector/`.
`ConnectorProvider` owns app catalog metadata (including auth types), action
search, owned connections, connect, revoke and invocation. The existing method
names remain `listCatalog`, `searchActions`, `listConnections`, `beginConnect`,
`disconnect` and `executeTool` to preserve callers and response shapes.

`registry.ts` creates adapters from an environment and accepts a provider
instance for dependency injection. `CONNECTOR_PROVIDER=composio` is the deployment
configuration, `openconnector` remains the legacy self-hosted
migration path, and `none` disables the port. Adapter selection is reported by
`adapterId`; public wire responses use `provider: "composio"`,
`"openconnector"`, or `"none"` so clients can render setup instructions truthfully.
An unset selector preserves legacy OpenConnector only when OpenConnector
configuration is already present; otherwise it selects Composio.

The Composio adapter supports OAuth Connect Links. All Composio HTTP access
stays inside `adapters/connector/composio/`; the rest of the Worker sees only
the port. Composio user ids are server-derived digests, never raw Shiba user
ids. Owned account ids and authorization fingerprints bind the external user,
toolkit, connected account, and auth config, so a replacement consent
generation cannot borrow the old approval. Owned account reads follow bounded
`next_cursor` pagination and fail closed on repeated or non-terminating cursors
so consent reconciliation, execution ownership, and disconnect see every owned
account. `approvedConnectionId`, `approvedUntil`, and `beforeDispatch` remain
Worker-owned permission checks after provider preflight. Cancellation before
dispatch is marked `cancelledBeforeDispatch` because no external effect was
possible; cancellation after dispatch remains outcome-unknown.

Both adapters decide the outcome of `executeTool` from facts, not from error text.
A failure before dispatch is definite. After dispatch, a 4xx answer is `failed`,
except 408 and 409. An answer that says the action did not succeed is also
`failed`. Everything else is unknown: 408, 409, redirects, 5xx, a timeout, a lost
connection, an invalid body, or a cancellation. An unknown result carries
`code: "outcome_unknown"` (`INTEGRATION_OUTCOME_UNKNOWN_CODE` in
`@shiba/shared`). Adapters do not know that an action is read-only, so reads
follow the same rule. Callers never send an unknown action again on their own.
The employee tool also reads the grant and the action before it sends. A failure
there records a `failed` receipt with the code `not_sent`.

Composio account deletion with a revocation job reports that job as
`revocation_pending`, and a successful delete without a job is also unconfirmed
rather than complete.

The OpenConnector adapter remains for migration. Its API-key and
custom-credential accounts remain operator-managed and cannot acquire execution
authority through this OAuth path.

`ConnectorProviderError` distinguishes `not_configured`, `auth_expired`,
`forbidden`, `rate_limited`, `unavailable`, `cancelled`, and `revocation_pending`. Missing configuration must produce
a setup state. Catalog and connections reads return HTTP 200 with
`configured:false` when setup is absent. Provider failures never include upstream
response bodies or credentials.

The reusable contract suite is `ports/connector/contract.ts`, registered by
`test/connector-port.test.ts` for Composio, OpenConnector, and `none`. It
exercises fake provider transports for catalog, scoping, connect, revoke,
approval-gated execution, cancellation hooks, and error classification. Live
Composio account connection still requires real provider verification before
deployment adoption.
