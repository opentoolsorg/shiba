# Architecture decisions and live tests

Read this once before day 1. The day files assume it.

---

## A. The eight decisions

### ADR-1 — Approval is pre-dispatch and hash-bound
- **Decision:** approval binds a frozen `input_hash` to actor, target and action; nothing dispatches before it. A mutated retry must fail the comparison (`apps/backend/src/parent-execution-recovery.ts:35-38`).
- **Consequence:** automation stays "queue run → pending approval" all week. That is the product.
- **Forbids:** auto-approve, approval reuse, post-hoc approval, an approve verb over MCP.

### ADR-2 — Model traffic exits through the Worker, never the container
- **Context:** `apps/backend/src/egress.ts:1-4` — handlers "run in the Worker, not the container, so credentials are attached here and never reach repository processes."
- **Decision:** no provider key, gateway token or PAT is ever placed in sandbox env. `enableInternet: false` stays for the computer path (`computer-session.ts:72-74`).
- **Consequence:** the live test must prove **absence**, not only success.

### ADR-3 — The proof run pins `SHIBA_SANDBOX_PROVIDER=cloudflare`
- **Context:** `apps/backend/src/config/flags.ts:132` — `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS`, default `0`, exists because `docker-local` and some hosted providers cannot enforce Worker egress.
- **Decision:** the default path is `cloudflare`. A fallback is permitted **only** as a declared downgrade, described below. It is not an equivalent run.

### ADR-3a — What a fallback may and may not claim
If the container cannot bind and you run on `docker-local`:

| Claim | Allowed? |
|---|---|
| "This run executed a real container" | Yes, with the provider named |
| "Egress was narrowed per run and a non-allowlisted host was refused" | **No** — that test is not runnable on this provider |
| "Credentials never enter the container" | Only if you still prove absence inside that sandbox; the Worker-egress path is what makes it structural |
| Gate outcome | **Partial.** Check 3 cannot pass; record it as FAIL with the reason, and the week is not "done" |

Write the downgrade in the first paragraph of the run doc: provider, why, which claims are withdrawn. A silent fallback is a false artifact.

### ADR-4 — Rooms own presence and claims; Workflows own long jobs
- **Context:** `conversation-room-do.ts` (hibernating DO, 60 s presence TTL); `platform/workflows.ts:22,44,76` (SlackImport, AutomationRun, SlackMedia).
- **Decision:** presence is read from the DO, never inferred from handoffs in the UI. A workflow never becomes the approval boundary.
- **Forbids:** presence writes on keystroke — each wakes the DO and bills for it.

### ADR-5 — Prepaid ledger is the only metering model this week
- **Decision:** pricing copy is generated from ledger constants; no plans, seats, allowances, rollover or caps.
- **Consequence:** every published number needs a `file:line`; costs in evidence docs come from real ledger rows.

### ADR-6 — Navigation is a typed union, so a "6 destinations" claim must be test-enforced
- **Context:** `AppNavView` union, `APP_NAV_ITEMS` (`app-navigation.ts:37`), `areaForView()` throws on unmapped views, `app-navigation.test.ts` iterates the list.
- **Decision:** the rail change ships with a length assertion, an "each view in exactly one area" assertion, and route retirement (308s) in the same window.
- **Forbids:** a 6-item rail with 22 live routes — that is two navigations.

### ADR-7 — Channel capability is declared, not implied
- **Decision:** every channel statement matches adapter declarations. Teams is post/edit/download; Telegram has no history; Email is post-only.
- **Consequence:** the matrix is generated and tested, refusals quoted verbatim.

### ADR-8 — License: decide, do not migrate
- **Decision:** record the call and its revisit trigger on day 7. AGPL-3.0-only stays for the week.

---

## B. Live-test matrix

`P` = production/staging required. Every P test records deployment, commit SHA and flag values in force.

| ID | Day | Test | Env | Command / action | Expected |
|---|---|---|---|---|---|
| LT-1 | 1 | Published artifact resolves | P | `curl -s -o /dev/null -w "%{http_code}" https://registry.npmjs.org/@shiba%2Fselfhost` | `200` |
| LT-2 | 1 | Installer plans from an empty dir | P | `npx --yes @shiba/selfhost@latest --plan` | plan printed, no repo needed |
| LT-3 | 2 | Clean-machine install | P | follow `self-hosting` on a fresh account | first approval card reached; timed |
| LT-4 | 2 | Bootstrap idempotency | P | `pnpm bootstrap` twice | second run no-ops |
| LT-5 | 2 | Drift check fails closed | L | set a doc to `22.13.0`, `pnpm check:ci` | non-zero + `file:line` |
| LT-6 | 2 | Hero CTA enters product | P | open `/` at 390/1440, click primary | lands on the app; one primary CTA |
| LT-7 | 2 | Pricing traces to code | L | grep each published number | `file:line` per number |
| LT-8 | 3 | Deploy green and boots | P | CI deploy; `wrangler tail` | green + boot lines |
| LT-9 | 3 | Container binding resolves | P | trivial tool call | capsule, not a 500 |
| LT-10 | 3 | Egress narrowing is real | P | allowlisted host, then non-allowlisted | 200, then a logged refusal |
| LT-11 | 3 | Credentials absent in sandbox | P | boolean check, see §C | `false` (absent) |
| LT-12 | 4 | Lease kill fails closed | P | kill lease mid-run | recorded reason, no retry |
| LT-13 | 4 | Mutated input refused | P | replay with one changed character | hash-mismatch refusal |
| LT-14 | 4 | PR exists, ordering proven | P | ms timestamps | PR URL + no dispatch before approval |
| LT-15 | 5 | Chained journey ×2 | P | run the journey twice | same shape, different ids |
| LT-16 | 6 | Independent reproduction | P | second party follows the run doc | reaches a PR unaided |

**LT-10 is not runnable on `docker-local`.** If you fall back, mark LT-10 as NOT RUN, mark gate Check 3 as FAIL, and write ADR-3a's downgrade paragraph. Do not substitute a different test and call it LT-10.

---

## C. The credential-absence check must not print the secret

`grep` prints matching lines. On a failure, that means the terminal — and every log you paste into the evidence doc — contains the key.

Use a boolean check that emits only a verdict:

```bash
# inside the sandbox
env | cut -d= -f1 | while read -r k; do
  v=$(printenv "$k" || true)
  case "$v" in
    sk-*|ghp_*|gho_*|AIza*|*"$PROVIDER_KEY_PREFIX"*) echo "LEAK_IN:$k";;
  esac
done | sort -u > /tmp/leak-keys.txt
test ! -s /tmp/leak-keys.txt && echo "credentialHits: 0" || echo "credentialHits: >0 (names only, values redacted)"
```

Rules:
- Emit **names**, never values. `LEAK_IN:OPENAI_API_KEY` is evidence; the key itself is an incident.
- Record `credentialHits` as a boolean in the artifact.
- If a leak is found, treat it as a security incident: rotate the key, then fix the path that injected it. Do not paste the value anywhere.

---

## D. What "independent reproduction" means

The gate says a second party reproduces the run from the doc alone. That party may be:

- a person who has not seen the repo, **or**
- a fresh agent session with no conversation context and no access to this planning folder.

Record which one, and the duration. What must not happen: you answering questions during the attempt. Every question is a doc bug; fix the doc and re-run the blocked step.

---

## E. Node floor: every file, not just the docs directory

`engines.node` is `>=22.23.4` (`package.json:96-98`). Five files currently disagree or must agree:

| File | Line | Current |
|---|---|---|
| `apps/web/src/content/docs/docs/local-development.md` | 6, 39, 105 | `22.13.0+` |
| `apps/web/src/content/docs/docs/deployment.md` | 12 | `22.13.0+` |
| `apps/web/src/content/docs/docs/remote-access-setup.md` | 192 | `22.13.0+` |
| `SETUP_PROMPT.md` (repo root) | 24 | `22.13.0+` |
| `apps/web/src/content/docs/docs/self-hosting.md` | 20 | `22.23.4+` (correct) |

`scripts/check-node-docs.mjs` must scan **both** the docs directory and the repo-root `SETUP_PROMPT.md`, or the same drift reappears outside its view.

---

## F. Manifest inspection that actually works

`npx` runs the package from its own cache — it does **not** create `node_modules/@shiba/selfhost` in your working directory. Inspecting that path fails even on a perfect release.

Inspect the published tarball instead:

```bash
cd /tmp && rm -rf shiba-pkg && mkdir shiba-pkg && cd shiba-pkg
npm pack @shiba/selfhost@latest
tar -xOf shiba-selfhost-*.tgz package/lib/release-manifest.json | tee manifest.json
node -e "const m=require('./manifest.json');console.log(m.version, m.url, m.sha256?.slice(0,12))"
```

If the manifest is absent — which happens on a manual `npm publish`, because only the release workflow writes it — then:

1. The installer still resolves the source URL from the package version, and reads the checksum from the release's `.sha256` sidecar. The artifact can still install.
2. Record "manifest absent — manual publish path" in the evidence doc, and verify the install by actually running `--plan` and `--dir`.
3. `--plan` plus a successful install is the acceptance; the manifest is corroboration, not the gate.

---

## G. Command recipes

| Purpose | Command |
|---|---|
| Release (stamps version, tags, publishes the installer) | **Actions → Release** with `version` + `channel`; preview locally: `node scripts/release.mjs plan 0.1.0 stable` |
| Installer smoke | `pnpm selfhost:smoke` |
| Bootstrap a deployment | `pnpm bootstrap` (→ `scripts/setup.mjs`); `--dry-run` first |
| Deploy the worker | `pnpm deploy:alchemy` (→ `scripts/deploy.mjs`) |
| Live provider tests | `pnpm test:live` |
| Acceptance suite | `pnpm test:acceptance` |
| Route table drift | `pnpm routes:check` (regenerate: `pnpm routes:generate`) |
| Docs checks | `pnpm docs:check` |
| Full CI parity | `pnpm typecheck && pnpm lint && pnpm lint:imports && pnpm check:ci && pnpm build && pnpm test:built && pnpm check:deploy` |
| Tail a deployment | `wrangler tail --config apps/backend/wrangler.jsonc` |
