# Provider runtime (design)

**Status:** proposed design, not built. It replaces the per-CLI harness lanes
described in [Harnesses](harnesses.md) once the phases below land.

## What this is and why

A *provider* is anything that can do an employee's work on a model: a model
API reached with an API key (DeepSeek, OpenAI, Anthropic, Gemini, Grok,
OpenRouter, OpenCode, …) or a person's own subscription (Claude, ChatGPT/Codex,
Antigravity, Grok/Cursor).

Today every provider is a *harness lane*: a vendor CLI baked into the shared
sandbox image and driven by command-line flags. The image ships nine agent
CLIs and two ACP adapters, measures about 12.6 GB unpacked, and needs a
`standard-3` container. Subscription credentials are sealed in the Worker and
attached by the egress proxy, which needs per-vendor workarounds (placeholder
keys, shadow `CODEX_HOME` folders, stub `auth.json` files).

This design keeps every provider available to every user, removes all vendor
CLIs from the shared image, and stops the Worker from holding subscription
tokens:

- **API-key providers** run on Shiba's own built-in harness, in the ephemeral
  sandbox. No vendor client at all.
- **Subscription providers** run the vendor's official client, because a
  subscription is only usable through that client. The client runs on a
  machine that belongs to the account — the user's own computer or a hosted
  per-account machine — signed in once with the user's own login, and Shiba
  drives it over its protocol through the paired daemon.

## Goals and non-goals

Goals:

- Every user can pick any provider: any API key, any supported subscription.
- The shared sandbox image ships no agent CLI.
- Shiba's Worker never stores a subscription token.
- One provider interface and one event stream, wherever the provider runs.
- The approval boundary and credential rules in `AGENTS.md` hold.

Non-goals:

- Calling a subscription's model endpoint directly with its token. Vendors
  issue subscription logins to their own clients; Shiba never replays them
  from its own code.
- Reselling tokens, pooling accounts, or switching accounts automatically.
- Changing approval, lineage, evidence or publication. Those stay in the
  control plane.

## Execution paths

| Path | For | Runs where | Vendor client and login |
| --- | --- | --- | --- |
| **Built-in harness** | API-key providers | Agent loop in the run's Durable Object (`Think`); tools run in the ephemeral sandbox through the Sandbox SDK | None. The BYOK key stays in AI Gateway. |
| **Account machine, local** | Subscription providers | The user's own computer or server, through the paired daemon (`LocalDispatch`) | The user's own install and sign-in |
| **Account machine, hosted** | Subscription providers | One persistent machine per account or workspace, running the same daemon build | Installed on that machine; the user signs in once through a relayed sign-in |

### Built-in harness (API keys)

One provider-agnostic agent loop — the engine already behind employee chat:

- The loop runs in the run's Durable Object and calls the model through AI
  Gateway with the user's BYOK key. The provider host map in
  `apps/backend/src/harness/types.ts` (DeepSeek, OpenRouter, `opencode-go`,
  Groq, …) is the starting catalog.
- Tools are the coding primitives a harness needs: read, write and edit
  files; list and search; run an allowlisted command; read a diff. Each tool
  call is one Sandbox SDK `exec` or file operation against the run's sandbox.
- The sandbox never sees a provider key: the model call happens in the
  Worker, so "credentials never enter the container" holds by construction.
- Long runs checkpoint between tool calls, so a Worker restart resumes the
  loop instead of losing it.

### Account machine (subscriptions)

A subscription works only through its vendor's client, so the client runs on
a machine that belongs to the account, never in the shared image:

- **Same daemon everywhere.** The hosted machine runs the same paired-daemon
  build as a user's laptop. Provider adapters are identical in both places.
- **Control.** The daemon talks to each client over its protocol, never by
  parsing terminal output:

  | Provider | Client | Protocol |
  | --- | --- | --- |
  | ChatGPT / Codex | official `codex` release | `codex app-server` JSON-RPC |
  | Claude | Claude Code, through `@anthropic-ai/claude-agent-sdk` | Agent SDK `query()` stream |
  | Antigravity | official `agy` release | ACP |
  | Gemini, other ACP agents | registry entry | ACP |
  | Cursor / Grok | `@cursor/sdk` | SDK stream |
  | OpenCode | `opencode` server | `@opencode-ai/sdk` |

- **Sign-in.** Each vendor's own flow, relayed to the machine: a device code
  the user types on the vendor's page, a code the user pastes back, or a
  browser callback forwarded to the client's listener on the machine. The
  login lives in the client's own files on that machine and refreshes itself.
- **Credentials.** Shiba's Worker holds no subscription token. Subscription
  lanes keep not needing `AI_GATEWAY_TOKEN`.
- **Lifecycle (hosted).** The machine sleeps after a quiet period and keeps
  its disk; a run, a routine or a channel message wakes it. One machine per
  account or workspace — never shared across accounts.
- **Self-hosting.** A self-hoster's "account machine" is simply the paired
  daemon on a server they own. Nothing hosted is required.

## Provider interface

Every provider, built-in or on an account machine, implements one adapter.
Control-plane code never branches on a provider's name; it reads declared
capabilities.

```ts
interface ProviderDriver {
  readonly kind: string;                 // "builtin", "codex", "claude", "acp", …
  readonly capabilities: ProviderCapabilities;
  create(input: ProviderInstanceInput): ProviderInstance; // one per account
}

interface ProviderInstance {
  ensureThread(run: RunEnvelope): Effect<ThreadRef, ProviderError>;
  startTurn(thread: ThreadRef, prompt: TurnInput): Effect<TurnRef, ProviderError>;
  resumeTurn?(turn: TurnRef): Effect<void, ProviderError>;
  interrupt(turn: TurnRef): Effect<void, ProviderError>;
  respond(request: RuntimeRequestId, decision: RuntimeDecision): Effect<void, ProviderError>;
  readonly events: Stream<ProviderEvent>;
}

interface ProviderCapabilities {
  runtimes: readonly ("sandbox" | "account-machine")[];
  credential: "byok" | "subscription";
  supportsResume: boolean;
  supportsInterrupt: boolean;
  supportsRuntimeRequests: boolean;      // in-run tool approvals
}
```

`ProviderEvent` is a closed set that maps onto the existing run event spine:

| Event | Meaning |
| --- | --- |
| `message.delta` / `message.done` | Assistant text |
| `tool.started` / `tool.output` / `tool.done` | A command, file edit or other tool call |
| `plan.updated` | The agent's own plan |
| `runtime_request` | The client asks permission for an action inside an approved run |
| `usage` | Tokens and cost for `run_usage` |
| `turn.done` / `turn.failed` | Terminal state, with a `RunErrorCode` |

## Approvals

Two levels, both unchanged in meaning:

1. **Run approval.** No sandbox, no machine wake for execution and no model
   call happens before the human approves the run. This is the existing gate;
   on an account machine it is enforced by `LocalDispatch` leasing, as today.
2. **In-run requests.** A client's own permission prompt (`runtime_request`)
   is answered by the run's frozen policy: inside the approved scope it is
   auto-answered; outside it the run pauses for a human, or is refused.

## Phases

Each phase is its own PR and leaves the product working.

1. **Built-in harness for API keys.** Provider interface, event mapping, the
   built-in driver and its sandbox tools, BYOK catalog including DeepSeek and
   OpenCode. API-key users move off the CLI lanes.
2. **Provider adapters on the paired daemon.** Drivers for Codex (app-server),
   Claude (Agent SDK), ACP, Cursor and OpenCode, plus relayed sign-in.
   Subscriptions work on users' own machines.
3. **Hosted account machine.** A persistent per-account machine running the
   daemon build, with sleep and wake.
4. **Remove the CLI lanes.** Delete the per-CLI harness code, the CLIs in
   `apps/backend/Dockerfile` and the Worker-held subscription credentials;
   re-measure the image and container size; update [Harnesses](harnesses.md)
   and the subscription rule's wording in `AGENTS.md`.

## Alternative considered

**Vendor clients in the ephemeral sandbox, fetched per run.** The sandbox
downloads only the selected client (pinned, SHA-256 verified, cached in R2) and
the Worker keeps attaching the subscription credential through the egress
proxy. It removes CLIs from the image but keeps every user's subscription
token in Shiba's Worker, keeps the per-vendor injection workarounds, and starts
every run cold. Kept as a fallback if the hosted machine proves impractical.

## Open questions

- **Persistence on Cloudflare.** Cloudflare containers have no persistent
  disk. Either back up and restore the machine's home folder to R2 between
  sessions, or run hosted machines on an outside provider, which weakens the
  Cloudflare-only self-hosting story. Decide before phase 3.
- **Cost and wake time.** A machine per account costs money even when it
  sleeps when idle, and the first run after sleep waits for a wake.
- **Vendor terms.** Recheck each vendor's terms for running its client on a
  hosted machine on the user's behalf before phase 3 ships it.
- **Built-in harness quality.** Compare it with the CLI lanes on the same
  tasks before phase 4 removes them.

## Notes for AI

- This is a design, not current behaviour. Until phase 4 lands, the harness
  lanes in [Harnesses](harnesses.md) are what runs.
- Never add a vendor CLI to `apps/backend/Dockerfile` for a new provider. Add a
  driver: built-in for API keys, a daemon adapter for subscriptions.
- Never send a subscription token from Shiba code to a model endpoint, and
  never store one in the Worker. Only the vendor's client uses it, on the
  account's machine.
- Control-plane code reads `ProviderCapabilities`; an `if (provider === "…")`
  branch outside a driver is a bug.
- The run approval gate comes before any machine wake for execution, client
  start or model call.
