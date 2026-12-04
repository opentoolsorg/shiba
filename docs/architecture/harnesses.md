# Harnesses

Harnesses are pluggable execution CLIs/transports inside runtime lanes. They are
not the Employee Orchestrator and not the center of the product. A run selects
exactly one harness after approval; the control plane still owns identity,
workspace scope, approval, lineage, evidence, cancellation, and publication.

One image ships nine agent CLIs (`opencode`, `claude`, `codex`, `grok`,
`devin`, `cursor-agent`, `gemini`, `agy`, `procoder`) plus two ACP adapter
packages (`claude-agent-acp`, `codex-acp`). A run selects exactly one
harness lane.

API-key lanes (AI Gateway BYOK):

| Harness | Binary | Default model | Credential |
|---|---|---|---|
| `opencode` | `opencode` | `google/gemini-3.5-flash-lite` | AI Gateway BYOK |
| `claude-code` | `claude` | `anthropic/claude-sonnet-4-6` | AI Gateway BYOK |
| `codex` | `codex` | `openai/gpt-5.3-codex` | AI Gateway BYOK |
| `devin` | `devin` | `devin/swe-2-medium` | `DEVIN_API_KEY` secret (api.devin.ai + server.codeium.com egress) |
| `grok` | `grok` | `xai/grok-4.6` (medium reasoning) | AI Gateway BYOK |
| `builtin` | `node` (Shiba's agent script, written at run time — nothing installed in the image) | `deepseek/deepseek-chat` | AI Gateway BYOK |
| `cursor` | `cursor-agent` | `cursor/claude-4-5-sonnet` | AI Gateway BYOK — registered but not sandbox-runnable (no `supportedRuntimes` entry) |
| `antigravity` | `agy` | `google/gemini-3.5-flash` | registered, likewise not sandbox-runnable |

Subscription lanes (opt-in `SHIBA_*_SUBSCRIPTION=1`, dedicated egress
branches that bypass AI Gateway):

| Harness | Binary | Default model | Credential |
|---|---|---|---|
| `claude-subscription` | `claude` | `anthropic-subscription/claude-sonnet-4-6` | `CLAUDE_SUBSCRIPTION_TOKEN[_<ACCOUNT>]` secret |
| `codex-subscription` | `codex` | `openai-subscription/gpt-5.3-codex` | `CODEX_SUBSCRIPTION_AUTH_JSON` secret (auth.json contents) on a dedicated chatgpt.com egress branch; container CODEX_HOME gets a stub auth.json in a per-account shadow home |
| `antigravity-subscription` | `agy` (ACP server, pinned in image) | `google-subscription/gemini-3-pro` | In-container OAuth — no Worker credential. `POST /api/auth/antigravity-subscription/begin` boots an auth sandbox that prints the Google URL; the operator signs in and pastes the dead `127.0.0.1` redirect into `POST /api/antigravity/callback`, which forwards it to the container listener. Tokens live only in the per-account profile under `/root/.shiba/antigravity/` |
| `cursor-subscription` | `cursor-agent` | `cursor-subscription/auto` | `CURSOR_SUBSCRIPTION_TOKEN[_<ACCOUNT>]` on the CLI's two egress hosts |
| `devin-subscription` | `devin` | `devin-subscription/swe-2-medium` | `DEVIN_SUBSCRIPTION_TOKEN[_<ACCOUNT>]` on api.devin.ai + server.codeium.com |

ACP lanes (PLAN-V2-NEXT — every ACP-capable agent the image ships,
driven through the Agent Client Protocol by a shared CJS driver,
`ACP_DRIVER_SOURCE` in `harness/acp.ts`):

| Harness | Spawn | Default model |
|---|---|---|
| `claude-acp` | `claude-agent-acp` | `anthropic/claude-sonnet-4-6` |
| `codex-acp` | `codex-acp` | `openai/gpt-5.3-codex` |
| `gemini-acp` | `gemini --acp` | `google/gemini-3.5-flash` |
| `opencode-acp` | `opencode acp` | `google/gemini-3.5-flash-lite` |
| `devin-acp` | `devin acp` | `devin/swe-2-medium` |

The driver spawns the adapter, speaks JSON-RPC (`session/new`,
`session/prompt`, `session/set_model` with `-32601` tolerance,
auto-answered permission requests with per-call timeouts), and emits the
run lane's normal event stream — credentials ride the provider's existing
BYOK/worker-secret lane, so ACP lanes add no new auth surface.

`opencode-acp` additionally serves user-connected OpenAI-compatible endpoints
(BYOK custom endpoints). A run selects one with the model string
`custom/<connectionId>/<model-id>`; resolution freezes the endpoint's label,
normalized base URL, host, and path prefix onto the approved route
(`route.customEndpoint`), and the approval/disclosure surfaces render that exact
scope. The harness writes an opencode config whose provider block carries the
frozen baseURL plus the dummy key — the wire model passed to opencode is the
bare model id with the connection segment stripped. The endpoint host joins the
run's egress allowlist only from that frozen pin, never from the model text, and
the run's outbound config carries a `customEndpoint` pin override so the egress
proxy can inject the connecting user's key. Hosts reserved for fixed provider,
git, subscription, or control-plane lanes are refused rather than shadowed, and
encoded path escapes are denied before credential attachment. Custom-endpoint
runs therefore require the frozen route; a custom model string without the pin
fails before spawn.

`builtin` ("Shiba agent") is Shiba's own coding agent for API-key providers
— DeepSeek, OpenAI, Anthropic, Google (Gemini), xAI, OpenRouter, Groq,
Mistral, Z.ai, MiniMax, Qwen, Kimi and Meta — with no vendor CLI. At run time
the harness writes a self-contained Node script into the sandbox and runs it
with `node`; the seam between the Worker side and that script is
`harness/builtin-contract.ts`. The script speaks one of two wire protocols to
the provider: OpenAI-compatible chat completions, or the Anthropic Messages
API. It offers the model a fixed tool set — read, write and edit files, list a
directory, search, run a command (with a per-command timeout), and finish —
confined to the workspace root, with a hard cap on model turns, and reports
progress as NDJSON lines on stdout. It runs through the normal sandbox adapter,
so checkpoints, the diff, and verification apply exactly as for the CLI lanes.
Like `opencode` it is ungated, but it runs only in the cloud sandbox (never on
a paired computer). The credential is AI Gateway BYOK: the container only sees
the dummy key, which the egress proxy swaps for the real one.

Defaults live in `harness/index.ts` (`HARNESS_DEFAULT_MODELS`) and are
overridable per deploy (`CODING_MODEL`, `CLAUDE_CODE_MODEL`, `CODEX_MODEL`,
`DEVIN_MODEL`, `GROK_MODEL`, `PI_MODEL`, `BUILTIN_MODEL`) and per run via the delegate tool's
`codingModel` input. They are defaults, **not
availability guarantees** — model ids retire, and `coding-model.ts` asserts the
configured model is not on the retired deny-list at first request.

Versions are pinned in the Dockerfile and mirrored in `harness/catalog.ts` —
**bump both** (T26). Selection is per run, defaulting to the deploy-time
`AGENT_HARNESS`; an invalid harness throws *before* approval, never as an exec
error inside the container. Grok runs its verified headless print mode
(`--single` + `streaming-json`) pinned to the `api.x.ai` forwarder via
`GROK_MODELS_BASE_URL`. ACP is now a first-class transport: the five
`*-acp` lanes and the cursor lanes share the same embedded driver; bare
`cursor`/`antigravity` remain registered-but-unrunnable (no sandbox
`supportedRuntimes` entry) until their runnability is proven.


## Release canary evidence

`.github/workflows/harness-release-canary.yml` runs every six hours (and on
manual dispatch) with `contents: read` and no secrets. It resolves the newest
npm releases for the three primary API-key harness packages (`opencode-ai`,
`@anthropic-ai/claude-code`, and `@openai/codex`), installs each exact release
in a throwaway directory, starts its CLI with
`--version` using a scrubbed child environment, and uploads a dated JSON
artifact comparing the latest release with the image pin.

The smoke keeps package execution away from evidence writing. Before any
package command runs, the workflow creates an unprivileged `shiba-canary` user
and a `0700` evidence directory owned by the normal runner user. npm metadata
reads, exit-status capture, and JSON writing run as that runner user; npm
installs and CLI probes run through `sudo -u shiba-canary` with `env -i`. The
trusted parent captures probe output and status directly, kills leftover
isolated-user processes between lanes and before upload, writes the artifact as
`0600`, and records this isolation in the evidence. The artifact is protected,
not cryptographically attested: a package still controls its own exit status
and output, can make its lane fail or consume the job's resources, and could
escape this boundary only through a Linux, sudo, runner-image, or GitHub
Actions compromise. The evidence therefore means the trusted runner observed
those exact newest-release probes; it is not proof that a package is benign.
Authenticated model execution, subscription entitlement, and the isolated
image/model probes in `harness-canary.yml.disabled` still require their
separate credential and runner isolation approvals.

Vendor and model names belong in harness/model/provider adapters. The operation,
MCP gateway/catalog, employee policy, runtime-store, and delegation cores are
kept vendor-neutral by `scripts/check-vendor-boundaries.mjs`, wired into
`pnpm lint:imports`. That check is a ratchet for the migrated core seams; broad
legacy orchestrator and routing modules still require inventory and migration
before a repository-wide vendor-name ban would be honest.

**Caveat carried from `docs/plans/plan.md` §2.0:** only OpenCode has completed a live run.
The other lanes are unit-tested against their documented stream formats;
the ACP lanes additionally need the sandbox image rebuilt with their
adapter CLIs before a live run can exercise them.

---
