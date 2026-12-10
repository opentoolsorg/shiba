# Agent context size gate

Run `pnpm check:agent-context` after a frozen lockfile install with Node 24.
`pnpm check:ci` and GitHub's `biome-knip` validation job run the gate before
lint and Knip. The backend test suite also runs it. The test uses synthetic data, in-process model and daemon bindings,
and in-memory SQLite. It asserts that no network requests occur. It doesn't
start a Worker, sandbox, daemon, or real model.

```mermaid
flowchart LR
  F["Fixed local fixtures"] --> A["Production context assembly and filters"]
  A --> S["AI SDK, Workers AI, MCP or runtime serializer"]
  S --> C["Capture instructions and offered schemas or task carrier"]
  C --> B["Count UTF-8 bytes"]
  B --> G{"Within each checked-in ceiling?"}
  G -->|Yes| P["Pass"]
  G -->|No| E["Fail with fixture, metric, bytes and limit"]
```

## What the bytes mean

- **Coordinator:** the real Think first-inference builder runs with inert
  storage and a synthetic transcript. The AI SDK mock captures its normalized
  system messages and tool definitions after filtering and schema conversion.
  The separate Workers AI row measures the default provider's binding request
  shape, after the provider converts the descriptors. These are distinct
  boundaries, so do not add the rows together.
- **MCP:** the real Shiba handler and MCP SDK expose the built-in definitions
  through `tools/list`. Both supported protocol versions use a broad synthetic
  scope set and a narrow run-read scope; a revoked principal gets no
  definitions. MCP is a client discovery surface, not a model request.
- **Specialists:** Explorer and Reviewer send their native Workers AI
  instructions and structured output schema. The default provider adapter
  drops the Explorer's tool definitions on structured JSON requests, so neither
  captured request has tools. The gate records that fact without changing it.
- **Coding adapters:** the hosted Codex session job and paired OpenCode
  dispatch measure the actual assembled task and its task-bearing carrier.
  Hosted counts the complete job JSON file, including its trailing newline;
  paired counts the compact JSON projection of the envelope's `task` and
  `argv`, which includes a duplicated task. Neither measures the downstream
  CLI's provider request.

The check encodes each measured JSON projection with `JSON.stringify` and
counts it with `Buffer.byteLength`. It preserves string content, escaping and
array order. A tool-free projection is `[]` (2 bytes). Raw task strings and the
already-serialized job file aren't re-encoded as JSON. This is a regression
budget, not a tokenizer, context-window limit, latency benchmark, or claim
about inference cost.

Case IDs separate profile policies and grant states, cold and warmed Code Mode,
Chat opt-ins, and different serialization boundaries. The broadest sampled
dashboard Work case has a running computer and warmed Code Mode. The Slack
stress fixture uses 32 allowed facts of 500 Unicode code points with quotes and
markup; it is not a bound on every possible fact payload. Selected employee
fixtures exercise a real goal, the scoped directory and five reviewed skill
pins. Fixed synthetic content keeps their wrappers in the budget without
reading private data. User/assistant transcripts, tool results, IDs outside
the measured fields, uploaded data, external MCP/client catalogs, later-step
history, arbitrary configured providers, unrelated model utilities, and
provider/CLI-owned instructions are not budgeted. Add a named row or document a
reviewed exclusion when introducing another assembly path; don't treat this
matrix as an automatic inventory of model call sites.


### Browser semantic snapshot and approved step batching (2026-11-29)

Measured base `2a8398c02978c8735f3aee14baa359837317ab0f` against the browser
profile implementation `188b5cd1d5381438227824b7a033a4670d22ae3f` with the
fixture serializer unchanged. The change intentionally adds `browser_snapshot`
and approval-gated `browser_run_steps` to direct dashboard Chat browser
opt-ins. The first draft exposed the batch action through MCP as well. That
schema was removed instead of budgeted because MCP clients cannot supply the
required approval; MCP keeps the existing selector-based click/type contract,
and its broad measurement remains 24328 bytes under the unchanged 24750-byte
ceiling. The model-facing step schema was also compacted while strict
server-side validation remains in force.

| Fixture | Old measurement / ceiling | New measurement / ceiling | Reason |
| --- | ---: | ---: | --- |
| `chat-image` tools | 4500 / 4800 | 5676 / 6020 | redacted snapshot plus approved bounded steps |
| `chat-video` tools | 4994 / 5300 | 6170 / 6540 | same opt-in browser schemas |
| `chat-report` tools | 4871 / 5200 | 6047 / 6410 | same opt-in browser schemas |
| `chat-page` tools | 4599 / 4900 | 5775 / 6125 | same opt-in browser schemas |

Each new ceiling keeps roughly 6% headroom over the measured fixture. Future
work should prefer narrower step payloads, lazy activation after a snapshot, or
a reviewed protocol migration over raising these rows again.

### Masked browser secret request tool (2026-11-30)

Measured base `7393644c3b0be8e8bd27da3d35b51dd14dd76261` (unchanged for these rows at current `main` `78bede90bb3f20d65aa8e8383d0c371c67aa3ef9`) against the browser profile completion change `be75a520ac3f1cf8c6f2d35554d2f35486f0dfea` with the fixture serializer unchanged. The change intentionally adds the approval-gated `browser_request_secret` schema to direct dashboard Chat browser opt-ins so the model can ask for a masked secret card instead of credential text. The schema is not exposed through MCP because MCP clients cannot satisfy the signed-in human approval boundary.

| Fixture | Old measurement / ceiling → new measurement / ceiling | Reason |
| --- | ---: | --- |
| `chat-image` tools | 6939 / 7360 → 7625 / 8100 | masked secret request schema |
| `chat-video` tools | 7433 / 7880 → 8119 / 8620 | same opt-in browser schema |
| `chat-report` tools | 7310 / 7750 → 7996 / 8500 | same opt-in browser schema |
| `chat-page` tools | 7038 / 7460 → 7724 / 8200 | same opt-in browser schema |

Each new ceiling keeps roughly 6% headroom over the measured fixture. Future work should prefer lazy exposure after a sensitive field is verified, a shorter wire schema, or a reviewed protocol migration over raising these rows again.

## Intentional changes

Reproduce the same fixture on the target base and on the proposed change.
Inspect the per-row byte delta and first check whether a duplicate wrapper or
eager tool schema can be removed. If growth is necessary, change only the
affected ceiling in
[`agent-context-budgets.json`](../../apps/backend/test/fixtures/agent-context-budgets.json).
Record the two SHAs, old/new measurements and ceilings, why the growth is
needed, and why the remaining headroom is enough. Ask a reviewer other than
the author to approve it. Apply the same scrutiny to changing the
serializer/projection, shrinking a fixture, or removing a row; each can make
the gate easier to pass. The gate doesn't regenerate or waive budgets.

### Employee notes and workspace task tools (2026-12-10)

Measured base `da850f16` against the employee notes and task tools change
`f12026b6` with the fixture serializer unchanged. The change adds seven tools
to the built-in MCP surface (`notes_list`, `notes_read`, `notes_write`,
`tasks_list`, `tasks_create`, `tasks_update`, `tasks_comment`) so a token
principal with the matching scope can discover them the same way it discovers
`knowledge_search`. The task patch schema dominates the delta: `tasks_update`
measures 1594 bytes and `tasks_create` 1452, because both accept the full
board field set as a strict object. Splitting or duplicating those schemas
would make the two write tools disagree about the same task shape, and the
requests carry their own `tasks:read` / `tasks:write` scopes, so the rows below
grow instead.

| Fixture | Old measurement / ceiling | New measurement / ceiling | Reason |
| --- | ---: | ---: | --- |
| `mcp-legacy-all` tools | 39994 / 42400 | 47785 / 50500 | seven employee notes and task schemas |
| `mcp-modern-all` tools | 39994 / 42400 | 47785 / 50500 | same MCP discovery surface |

The new ceiling keeps roughly 6% headroom over the measured fixture. Future
work should prefer a shared compact task patch schema or lazy exposure after a
board lookup over raising these rows again.

### Placement-aware computer tools and serialized run steps (2026-11-29)

Measured integration base `c7ab571b` against the combined computer-use
integration with the fixture serializer unchanged. The union intentionally
exposes the canonical `computer_*` tools and one `screen_run_steps` schema in
chat while MCP keeps those plus the released `screen_*` compatibility aliases.
The duplicate aliases cannot be removed in this integration without breaking
existing MCP/chat callers. Measured bytes and ceilings:

| Fixture | New measurement / ceiling | Reason |
| --- | ---: | --- |
| `work-cold` tools | 35417 / 37600 | canonical tools plus batch schema |
| `work-warm` tools | 46076 / 48900 | same tools with warmed Code Mode |
| `employee-granted` tools | 37602 / 39900 | running-computer employee surface |
| `mcp-legacy-all` tools | 39994 / 42400 | canonical tools, batch schema, browser schema, and aliases |
| `mcp-modern-all` tools | 39994 / 42400 | same MCP discovery surface |

Each new ceiling keeps roughly 6% headroom over the measured fixture. The
increase is intentional protocol surface area, not a serializer or fixture
change; future work should prefer shrinking duplicate descriptions or retiring
aliases through an explicit protocol migration over raising these rows again.

### Combined browser and computer integration (2026-11-29)

Measured the cumulative integration after combining the direct-human Chrome
schema, browser semantic snapshots, canonical computer tools, compatibility
aliases, and serialized computer batches. The overlapping chat rows expose
`chrome_browser`, `browser_snapshot`, and `browser_run_steps` together:

| Fixture | New measurement / ceiling | Reason |
| --- | ---: | --- |
| `chat-image` tools | 6939 / 7360 | combined opt-in browser schemas |
| `chat-video` tools | 7433 / 7880 | combined opt-in browser schemas |
| `chat-report` tools | 7310 / 7750 | combined opt-in browser schemas |
| `chat-page` tools | 7038 / 7460 | combined opt-in browser schemas |

The ceilings keep roughly 6% headroom. Do not use this cumulative integration
as evidence for raising unrelated rows; separate rows keep the measured values
recorded in their own sections.

### Human-controlled Chrome browser tool (2026-11-29)

Measured base `2a8398c02978c8735f3aee14baa359837317ab0f` against the
side-panel browser change `10db0f6ab58e2b01d8301f838ebaf9e4931b7ae8` with the
fixture serializer unchanged. The change intentionally adds one
`chrome_browser` schema when a direct dashboard Chat explicitly opts in to
browser tools. It is not a duplicate of the cloud `browser_*` tools: those
operate Shiba-managed browser sessions, while `chrome_browser` delegates
bounded actions to the signed-in person's own Chrome through the extension.
The first draft also registered an MCP-only denial placeholder. That eager
schema was removed instead of budgeted because MCP clients cannot satisfy the
direct-human boundary.

The later result-contract completion added optional positive integer `tabId` and `truncated`
to `chrome_browser` results so the dashboard-mediated extension result
can round-trip without weakening strict validation. Result payloads are not
part of the model-facing tool schema measurements above; no chat token
ceiling changed. Verification evidence for the real extension path is owned
by `docs/architecture/browser.md`, not this budget.

Measured bytes and ceilings:

| Fixture | Old measurement / ceiling | New measurement / ceiling | Reason |
| --- | ---: | ---: | --- |
| `chat-image` tools | 4500 / 4800 | 5763 / 6110 | direct-human Chrome action schema |
| `chat-video` tools | 4994 / 5300 | 6257 / 6635 | same opt-in browser schema |
| `chat-report` tools | 4871 / 5200 | 6134 / 6505 | same opt-in browser schema |
| `chat-page` tools | 4599 / 4900 | 5862 / 6215 | same opt-in browser schema |

Each new ceiling keeps roughly 6% headroom over the measured fixture. Future
work should prefer lazy exposure, a shorter wire schema, or a reviewed
protocol migration over raising these rows again.

Initial ceilings leave roughly 4–12% headroom on normal nonempty rows, under
1% on the intentionally large Slack instruction fixture, and no headroom
when the expected tool set is empty. Independently review larger allowances
rather than copying the max from another row.

For negative proof, the test injects multibyte padding into an active tool
description and into system instructions, then asserts the same byte checker
rejects both. It also checks that padding an inactive tool or user message
doesn't change the measured projection.

### Serialized computer run steps (2026-11-29)

Measured base `c8a40020718c2273003e280624827fa9e1db6eec` against run-desktop
change `b7db17267b125725269165b75826a4cc0e8c7b4e` with the fixture serializer
unchanged. The change intentionally adds one `screen_run_steps` schema to the
released computer-control surface so agents can serialize bounded batches of
primitives. There is no duplicate wrapper to remove: the existing single-step
tools remain the compatibility and human-approval surface, while the batch
schema has distinct validation and execution semantics. Measured bytes and
ceilings:

| Fixture | Old measurement / ceiling | New measurement / ceiling | Reason |
| --- | ---: | ---: | --- |
| `work-cold` tools | 22345 / 23300 | 24950 / 26450 | batch computer-control schema |
| `work-warm` tools | 32736 / 34100 | 35609 / 37800 | same schema with warmed Code Mode |
| `employee-granted` tools | 24218 / 25200 | 26823 / 28450 | running-computer employee surface |
| `mcp-legacy-all` tools | 24328 / 24750 | 26906 / 28550 | MCP exposes the batch schema |
| `mcp-modern-all` tools | 24328 / 24750 | 26906 / 28550 | same MCP discovery surface |

Each new ceiling keeps roughly 6% headroom over the measured fixture. The
increase is intentional protocol surface area, not a serializer or fixture
change; future work should prefer shrinking the schema description or making
batch exposure explicitly opt-in through a reviewed protocol migration over
raising these rows again.

### Operation-layer run tools (2026-11-30)

The first operation-layer draft exposed the internal queue `threadKey` field in
the external MCP/Code Mode schema even though MCP intake always overwrites
that routing key. The external schema now omits that dead field, while the
separate trusted Worker/ACP intake schema retains it for operator-owned thread
routing. This is payload reduction, not a ceiling change: `slack-work-warm`
tools moved from 30835 to 30639 bytes against the unchanged 30800-byte
ceiling, and broad MCP discovery moved from 40914 to 40804 bytes against the
unchanged 42400-byte ceiling. The remaining headroom is intentionally small
because this is a stress fixture; future operation exposure should prefer
lazy/discovery payloads or remove dead schema surface before asking to raise
these rows.
