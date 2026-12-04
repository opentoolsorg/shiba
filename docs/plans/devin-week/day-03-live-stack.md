# Day 3 / 7 — The live stack

| | |
|---|---|
| **Window** | Sat 5 Dec 2026 · 24 h budget |
| **Lanes** | 4 — 1 human gate, 3 agent lanes |
| **Hard limit** | `SHIBA_SANDBOX_PROVIDER=cloudflare`. `SHIBA_SHARED_COMPUTER=0`. No unenforced egress without a written downgrade. |

## 0. Start state

```bash
cd shiba && git log --oneline -1
grep -n "SHIBA_SHARED_COMPUTER" apps/backend/wrangler.jsonc     # :61 -> "0"
grep -n "\"containers\"" apps/backend/wrangler.jsonc             # :285
gh auth status                                                   # must show a logged-in account
```

Accounts you must already hold: Cloudflare Workers Paid, an Access application, an AI Gateway key, and a GitHub PAT scoped to one scratch repo.

## 1. End state

- A deployed worker whose container binding resolves; `wrangler tail` shows it booting.
- One live model call with: request id, narrowed egress hosts, a **refused** non-allowlisted host, and zero provider-credential hits inside the sandbox.
- `docs/verification/live-stack-2026-12-07.md` with a green/red row per service, the commit SHA, and every flag value in force.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | **human** + agent | 4 h | Day 2 | `d3/l1-stack` | deployed worker, secrets, pinned flags |
| L2 | agent | 3 h | L1 | `d3/l2-stack-evidence` | `live-stack-2026-12-07.md` |
| L3 | agent | 4 h | L1 | `d3/l3-egress-harness` | capture script + JSON artifact |
| L4 | agent | 2 h | L3 | `d3/l4-model-evidence` | `live-model-2026-12-07.md` |

This day is gated by provisioning, not by code. Start L1 at H0 with the human present; do not let an agent hold the account credentials.

## 3. Tickets

### D3-L1 — Deploy the real stack · **human** + agent · 4 h

1. Deploy with the existing path — `pnpm deploy:alchemy` or `.github/workflows/deploy-worker.yml`. Never `wrangler deploy` by hand; the pipeline carries the migration step.
2. Bind: D1 (migrations applied), R2, KV, Vectorize, AI Gateway, and the `Sandbox` image produced by `.github/workflows/build-sandbox-image.yml`. Confirm the container binding at `apps/backend/wrangler.jsonc:285`.
3. Secrets: model provider key through AI Gateway BYOK; GitHub PAT scoped to **one** scratch repo (contents + pull requests); `INTERNAL_SIGNING_KEY` ≥ 32 chars; Access app for the dashboard.
4. Pin `SHIBA_SANDBOX_PROVIDER=cloudflare`. Leave `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=0`.
5. Keep `SHIBA_SHARED_COMPUTER=0` (`wrangler.jsonc:61`).

- **Accept:** CI deploy green · `wrangler tail` shows boot lines · a trivial tool call returns a capsule rather than a 500.
- **Record:** commit SHA, account id, worker name, every `SHIBA_*` value, and the PAT's rotation date.
- **Never:** flip the container flag to "make it work"; put the PAT in the repo.
- **Commit:** `d3(ops): deployed live stack pinned to the cloudflare sandbox provider`

### D3-L2 — Stack evidence · agent · 3 h · depends L1

Write `docs/verification/live-stack-2026-12-07.md` with one row per service:

| Service | Check | Result | Evidence |
|---|---|---|---|
| D1 | `wrangler d1 migrations list` | | |
| R2 | bucket head request | | |
| KV | `wrangler kv key get` on a probe key | | |
| Vectorize | index describe | | |
| AI Gateway | one 200 through the gateway | | |
| Containers | trivial dispatch returns a capsule | | |
| Access | unauthenticated request is redirected | | |
| Workflows | a workflow instance starts and completes | | |

- **Accept:** every row green or explicitly red with a reason; a reader can re-run each check from the command written beside it.
- **Commit:** `d3(ops): live stack evidence with per-service proofs`

### D3-L3 — Egress and credential-absence harness · agent · 4 h · depends L1

The load-bearing architectural fact, from `apps/backend/src/egress.ts:1-4`: egress handlers run **in the Worker, not the container**, so credentials are attached there and never reach repository processes. The harness must prove that, not assume it.

For one run, capture:

1. Model request id, gateway route, input/output token counts, cost from the ledger.
2. The per-run egress allowlist in force (`SHIBA_SANDBOX_EGRESS_ALLOWLIST`, `config/flags.ts:110`).
3. A call to a host **not** on the allowlist → capture the refusal verbatim.
4. A credential-absence check **inside** the sandbox that emits only names and a boolean (`credentialHits: 0`) — never a matching line. A grep that prints the key leaks it exactly when the check matters. Recipe: `00-architecture-decisions.md` §C.

Emit one JSON artifact:

```json
{ "runId": "...", "requestId": "...", "allowlist": ["..."], "refusedHost": "...",
  "refusal": "...", "credentialHits": 0, "ledgerRow": "...", "costUsd": 0.0 }
```

- **Accept:** `credentialHits === 0` and a non-empty `refusal` in the same artifact as a successful 200.
- **Never:** widen the allowlist to make the call succeed — the refusal *is* the evidence. Never export provider env into the sandbox for convenience.
- **Commit:** `d3(proof): egress narrowing and credential-absence harness`

### D3-L4 — Model evidence · agent · 2 h · depends L3

Run the harness against the live deployment and write `docs/verification/live-model-2026-12-07.md`: the artifact, the ledger row, wall-clock per run, and the cold-start number.

- **Accept:** request id + refusal + zero credential hits + ledger row in one document, with the commit SHA.
- **Read:** if the provider is not `cloudflare`, LT-10 is **NOT RUN** (not "passed"), gate Check 3 is scored partial/failed, and the document must open with the downgrade line — "egress is not edge-enforced on this provider" — and Day 6 must not claim it.
- **Commit:** `d3(proof): live model call evidence`

## 4. 24-hour clock

| Hours | Work |
|---|---|
| H0–H4 | L1 provisioning and deploy, human driving. |
| H4–H8 | L3 harness against the live deployment. |
| H6–H9 | L2 evidence table in parallel — it only reads the deployment. |
| H8–H10 | L4 runs the harness, writes the model evidence. |
| H10–H12 | Integration: verify the artifact JSON parses, the doc links it, and the ledger row matches. |
| H12–H24 | Buffer for cloud failures: account tier, quota, container image, Access misconfiguration. |

## 5. Verification

```bash
wrangler tail --config apps/backend/wrangler.jsonc          # boot lines, no crash loop
pnpm test:live                                               # provider smoke, if configured
node scripts/<egress-harness>.mjs --run <id>                 # writes the JSON artifact
jq '.credentialHits, .refusal' <artifact>                    # 0, non-empty
```

## 6. Failure playbook

| Symptom | Do | Never |
|---|---|---|
| Container binding won't resolve | report the binding error + `wrangler tail`; stop the lane | fake a capsule |
| Workers Paid tier missing | stop; the day is blocked on the account | swap to docker-local and keep the egress claim |
| AI Gateway quota exhausted | second provider key | relabel a stub as live |
| Access redirects the agent's own requests | use a service token for the harness, not the dashboard session | disable Access |
| Egress allowlist empty at runtime | check the flag is a `var`, not a secret, and that the deploy carried it | hardcode hosts in code |

## 7. Done checklist

- [ ] CI deploy green; `wrangler tail` shows boot
- [ ] Container binding resolves; trivial dispatch returns a capsule
- [ ] Live model call 200 with request id
- [ ] Non-allowlisted host refused, verbatim string captured
- [ ] `credentialHits: 0` inside the sandbox
- [ ] `SHIBA_SANDBOX_PROVIDER=cloudflare` and `SHIBA_SHARED_COMPUTER=0` recorded with the commit SHA
- [ ] Both evidence docs committed

## 8. Handoff to Day 4

Day 4 needs a **working sandbox dispatch** and a **healthy scratch repo** with the PAT's scope confirmed. Write these into `live-stack-2026-12-07.md`: the exact dispatch command, the scratch repo name, and the PAT's expiry date. Day 4-L1 will read that section first — if the dispatch is flaky, Day 4 spends its budget debugging Day 3.
