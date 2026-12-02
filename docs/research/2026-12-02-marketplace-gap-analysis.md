# Shiba vs the Hermes Marketplace — gap analysis

Snapshot of `hermes-agent.nousresearch.com/marketplace` on 2 Dec 2026: **2,798 plugins** across Tools (1,363), Desktop (490), Automation (198), Models (179), Memory (152), General (141), Platform (110), Web (99), Voice (66). Every plugin is a distribution unit: install by name, no fork.

The useful question is not "which of these should Shiba clone" — it is **which gaps cost you deals**, and which are someone else's product category.

---

## 1. Verdict in one paragraph

Shiba already owns the hard, unglamorous part every one of those 2,798 plugins assumes someone else built: an approval spine that binds a frozen hash before dispatch, memory with real scopes (personal / employee / team), agent delegation with budgets and handoffs, and channel adapters that declare their capabilities honestly. What it lacks is **reach**: voice out, importers, server mode, trace export, meeting capture, and any extension surface a third party could publish to. Those are all 2–6 day builds on top of the existing Durable Objects — except the extension surface, which is a quarter, not a week.

---

## 2. Feature matrix

`Status`: **Have** = shipped and usable · **Partial** = exists, narrower than the marketplace equivalent · **Missing** = no equivalent in the tree.

| Capability | Marketplace evidence | Shiba today | Status |
|---|---|---|---|
| Long-term memory + scopes | mem0, Hindsight, OpenViking, Cognee (152 plugins) | `memory-do.ts`, `memory-routes.ts`, `memory-scope.ts`, `employee-memory-files.ts`, `mcp-memory-tools.ts`, Vectorize | **Have** — scopes are stronger than most providers |
| Browsable memory wiki / daily logs | `hermes-memory-wiki` (subject pages, daily logs, MEMORY.md audit) | none — memory is API + prompt-injected only | **Missing** (2–3 days) |
| Knowledge graph memory | Hindsight, Cognee | flat semantic store, no entity graph | **Partial** (graph is a 3-week build) |
| Skills library | skills category + `workflow-record` | `skill-library/`, `extension-skills-store.ts`, `founder-skills-routes.ts`, `learning-routes.ts` | **Have** |
| Record a workflow → replayable skill | `workflow-record` (record clicks, `/learn` → skill) | no recorder; learning-routes tunes prompts, not actions | **Missing** (5 days) |
| Delegation with model routing | `advanced-delegation` (model_map, profile_routes), `hermes-teammates` | five delegation roles with per-role model pins, depth-0 handoff roots, `remainingBudget 4` | **Have** |
| MCP client (consume tools) | mcp connectors, tavily, apify | `external-mcp.ts`, `mcp-registry.ts`, `external-mcp-oauth.ts` | **Have** |
| MCP **server** (be used by others) | `mcp-serve` — Claude Code/Cursor/Codex can read and message your agent | none; Shiba only consumes MCP | **Missing** (2 days) |
| Voice in (STT) | fish-audio, hermes-speech, hermes-talk | `/api/voice/transcribe`, `@cf/openai/whisper-large-v3-turbo` (`voice-routes.ts:5`) | **Partial** |
| Voice out (TTS), realtime calls | 66 voice plugins, WhatsApp voice, Meet join+speak | none | **Missing** (3 days TTS, 2 weeks realtime) |
| Meeting capture + summaries | `google-meet`, `teams-pipeline` (Graph webhook → transcript → summary) | Teams adapter is post/edit/download only; no join, no transcript | **Missing** (1 week) |
| Channel breadth | Feishu, WeChat, QQ, WhatsApp, Home Assistant | Slack, Discord, Teams (post/edit/download), Telegram (no history), Email (post-only) | **Partial** — and honest about it |
| Automations / cron | 198 automation plugins | cron (5-min floor), GitHub, Slack, webhook, `run_when`, URL watches — **all ending in a pending approval** | **Have** (deliberate constraint) |
| Observe-with-approval messaging | `hermes-telegram-business` — drafts, you tap Send | this is the product: every effect is approval-gated, every channel | **Have** — marketplace cites it as one plugin, Shiba is built on it |
| Trace export (OTel / Langfuse) | `hermes_otel`, `langfuse`, `hermes-telemetry` | `observability.ts` — operator-configured HTTPS destinations, dashboard events; no spans, no per-turn trace | **Partial** (3 days) |
| Inbox: everything in flight | `inbox` (failed cron, stalled delegations, orphaned processes) | `needs-you-suggestions`, approvals queue; no single operational view | **Partial** (2 days) |
| Agent importers | `agent-importers` (Claude Code, Codex, Cursor, OpenClaw, Grok Bot) | none | **Missing** (4 days) |
| Security review of a repo | `hermes-security` (threat model, parallel review, reachability) | none; the approval gate protects effects, not code review | **Missing** (4 days) |
| Generative UI in replies | `hermes-genui` (charts, KPI cards, forms inside the answer) | 426 `.tsx` components, but agent output is markdown | **Missing** (1 week) |
| Desktop shell | 490 desktop plugins | Electron app exists | **Have** |
| Extensibility for third parties | 2,798 plugins, `hermes plugins install <name>` | none — no plugin manifest, no install path, no sandbox boundary for extensions | **Missing** (a quarter) |
| Anti-detection browser | `camofox` | browser tools exist; no fingerprint spoofing, and you should not want it | **N/A** |

---

## 3. What to build, in order

Ordered by (deal impact) ÷ (cost), and none of it touches the approval gate.

### 3.1 MCP server mode — 2 days
Expose Shiba to Cursor, Claude Code and Codex the way `mcp-serve` does.

- New `apps/backend/src/mcp-serve.ts`: a stdio + HTTP MCP endpoint exposing `list_rooms`, `read_messages`, `queue_run` (which returns `pending_approval`), `approve` **only as a link** — not a verb that executes.
- Reuse `v1/mcp.ts` auth and `external-mcp.ts` schemas; do not invent a second protocol layer.
- Acceptance: Claude Code lists the tools, `queue_run` returns a pending approval id, and an `approve` attempt over MCP is refused by design (`no MCP approve tool` is already a stated invariant).
- Why it matters: it makes Shiba addressable from the IDE your buyer already uses, which is the cheapest distribution you have.

### 3.2 Voice out — 3 days
You already transcribe (`voice-routes.ts`). Speak.

- `TTS_PROVIDER` flag + one adapter interface (`speak(text, voiceId) → audio/mpeg`), first implementation on Workers AI or ElevenLabs, selected like `SHIBA_SANDBOX_PROVIDER`.
- Route: `POST /api/voice/speak`, cached by hash of (text, voice) in R2 to keep cost sane.
- Deliver audio as an attachment in the same channel the request came from (Slack upload, web player).
- Acceptance: a Slack request gets an audio reply; the same text twice hits the R2 cache; no key leaves the Worker.

### 3.3 Trace export — 3 days
`observability.ts` already posts operator-configured events. Add spans.

- Emit OTLP/JSON: one span per run, one per tool call, one per model call, with `run_id` as trace id and `approval_id` as an attribute.
- Destination stays operator-configured (the existing `httpsEndpoint()` guard is the right shape — https, no credentials in URL).
- Acceptance: a run in Langfuse shows approval → tool → model → effect in order, with the same hashes as the run doc.

### 3.4 Agent importers — 4 days
`shiba import-agent --from claude|cursor|codex|openclaw` → an employee bundle.

- You already have bundle export/import outside the workspace: reuse that schema.
- Map: instructions → employee instructions, tools → tool policy grants (all default to *needs approval*), skills → skill library drafts, memory → a personal memory scope with a provenance marker.
- Acceptance: importing a Claude Code setup produces a draft employee, no tool grant auto-approved, and the import report lists what was dropped and why.

### 3.5 Memory wiki — 3 days
The one memory feature users can see.

- Generate subject pages from the existing memory rows + daily logs from run history; read-only.
- Route: `/knowledge/wiki` as a tab under Knowledge, not a new top-level destination (the rail is frozen at six).
- Acceptance: a subject page lists every claim with its source run id and timestamp; the audit panel shows the memory file diff.

### 3.6 Record → skill — 5 days
The marketplace's best onboarding trick.

- Capture the browser tool calls of one run (already logged), then compile them into a skill draft: steps, selectors, expected states.
- Replay must go through the normal approval path — a recorded skill is not a pre-approved workflow.
- Acceptance: record a 6-step task, replay it on a fresh run, and the replay produces the same artifact shape.

### 3.7 Meeting pipeline — 1 week
Only if a design partner asks. Teams transcript → summary → channel post, using the existing workflow class pattern (`platform/workflows.ts`), not a new service.

### 3.8 Extension surface — a quarter, and a strategy decision
A plugin manifest + install + sandboxed tool boundary is the marketplace's real moat. Do not start it this month. The cheaper version of the same benefit: publish **your** connector list as MCP servers (3.1), so other agents can use Shiba's tools without an SDK.

---

## 4. What not to copy

| Tempting | Why not |
|---|---|
| Auto-approve / unattended modes | Every competitor has them. It is the one claim they cannot copy, and the reason a security-conscious buyer picks you. |
| Anti-detection browsing (camofox) | It is a liability with a logo. Your egress narrowing is the opposite claim. |
| 2,798-plugin sprawl | Surface without a boundary is how a security product becomes a vulnerability aggregator. Ship 10 first-party connectors, then one extension boundary. |
| Generative UI in the transcript | Pretty, and it breaks the evidence chain: a chart in a reply is not an artifact you can re-verify. Put artifacts behind links instead. |

---

## 5. If you only do one thing

**MCP server mode (3.1).** Two days, no new surface, no new trust story — and it puts Shiba inside the editor where the technical buyer already works, with the approval card as the first thing they see from it.

---

## 6. Evidence notes

- Marketplace counts and plugin descriptions read from the catalog page on 2 Dec 2026; categories and per-category totals are quoted, not estimated.
- Shiba claims cite files in this tree: `voice-routes.ts:5` (Whisper model), `memory-scope.ts` / `memory-do.ts` / `memory-routes.ts`, `external-mcp.ts` / `mcp-registry.ts`, `observability.ts` (`httpsEndpoint` guard), `learning-routes.ts`, `skill-library/`, `platform/workflows.ts:22,44,76`.
- No Shiba file matches `wiki` — the memory wiki does not exist in any form.
