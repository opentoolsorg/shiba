# Day 1 / 7 — Publish the installer, make the docs true

| | |
|---|---|
| **Window** | Thu 3 Dec 2026 · 24 h budget |
| **Lanes** | 5 — 1 human gate, 4 agent lanes |
| **Hard limit** | No `SHIBA_*` flag defaults, no approval changes, no new destinations. |

## 0. Start state (verify before you touch anything)

```bash
cd shiba
git fetch origin main && git status --short          # expect: clean
git tag | wc -l                                      # expect: 0
curl -s -o /dev/null -w "%{http_code}\n" https://registry.npmjs.org/@shiba%2Fselfhost   # expect: 404
grep -n '"node"' package.json                        # expect: ">=22.23.4"
grep -rln "22\.13" apps/web/src/content/docs/docs    # expect: 4 files
```

If any check differs, stop and report the difference before starting — the day's assumptions are wrong.

## 1. End state

- `@shiba/selfhost@0.1.0` is on npm, provenance-signed, with a release manifest pointing at `v0.1.0`.
- `npx --yes @shiba/selfhost@latest --plan` works from a directory that has never seen the repo.
- Zero docs mention `22.13`; CI fails if one reappears.
- `docs/verification/install-2026-12-03.md` exists with the raw artifact output.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | **human** | 30 min | — | — | tag `v0.1.0`, published package |
| L2 | agent | 2 h | L1 | `d1/l2-verify-artifact` | `docs/verification/install-2026-12-03.md` |
| L3 | agent | 2 h | — | `d1/l3-node-floor` | 4 docs fixed |
| L4 | agent | 3 h | L3 | `d1/l4-drift-check` | `scripts/check-node-docs.mjs`, `check:ci` |
| L5 | agent | 2 h | L4 | `d1/l5-docs-sweep` | docs sweep |

L3 starts immediately, in parallel with the human publish. L1 and L3 touch disjoint files, so this is the only safe parallel window before L2 lands.

## 3. Tickets

### D1-L1 — Publish `@shiba/selfhost@0.1.0` · **human** · 30 min

```
1. npm automation token with publish rights on the @shiba scope.
2. Repo settings -> Secrets -> Actions -> NPM_TOKEN (used at .github/workflows/release.yml:101).
3. Actions -> Release -> Run workflow: version=0.1.0, channel=stable.
   The job stamps CHANGELOG.md, root package.json and packages/selfhost/package.json
   (scripts/release.mjs:124-128), commits, tags, creates the GitHub release, builds
   shiba-source-v0.1.0.tar.gz + .sha256, then npm publish --access public --provenance.
4. Verify: git tag lists v0.1.0; registry returns 200.
```

**Trap:** the workflow pushes the stamped commit to `main`. If branch protection blocks the bot, the run dies *after* tagging — you get a tag with no release and no package. Check the protection rules first.
**Fallback:** `cd packages/selfhost && npm publish --access public` once, then repair CI. Record which path you used in the run doc; Day 6 quotes it.

### D1-L2 — Verify the artifact, not the pipeline · agent · 2 h

```bash
mkdir -p /tmp/e && cd /tmp/e
npx --yes @shiba/selfhost@latest --plan
npx --yes @shiba/selfhost@latest --dir /tmp/shiba-probe
# npx runs from its own cache; it does NOT create node_modules here.
cd /tmp && rm -rf shiba-pkg && mkdir shiba-pkg && cd shiba-pkg
npm pack @shiba/selfhost@latest
tar -xOf shiba-selfhost-*.tgz package/lib/release-manifest.json | head -20
cd /Users/princepal/shiba && pnpm selfhost:smoke
```

- Manifest must show `version: "0.1.0"`, `url` = the `v0.1.0` release asset, and a `sha256` that matches the `.sha256` file on the release.
- If there is **no** manifest (the manual `npm publish` path does not write one — only the release workflow does), record "manifest absent — manual publish path", and treat `--plan` + a successful `--dir` install as the acceptance. See `00-architecture-decisions.md` §F.
- Write `docs/verification/install-2026-12-03.md` with the raw output of all four commands.
- **Accept:** `--plan` exits 0 and prints a plan without a repo checkout; manifest version == tag; smoke passes.
- **Never:** edit the CLI, the manifest, or the smoke script to make this pass.
- **Commit:** `d1(release): verify the published installer end to end`

### D1-L3 — One Node floor · agent · 2 h

Files and exact lines:

| File | Lines | Change |
|---|---|---|
| `apps/web/src/content/docs/docs/local-development.md` | 6, 39, 105 | `22.13.0+` → `22.23.4+` |
| `apps/web/src/content/docs/docs/deployment.md` | 12 | `22.13.0+` → `22.23.4+` |
| `apps/web/src/content/docs/docs/remote-access-setup.md` | 192 | `22.13.0+` → `22.23.4+` |

Leave `self-hosting.md:20` alone (already correct). Sweep the same docs for pnpm / wrangler / Docker version claims and fix them in the same pass.

- **Accept:** `grep -rn "22\.13" apps/web/src/content/docs/docs` returns nothing; `pnpm docs:check` green.
- **Never:** touch root `package.json` `engines`; never lower the floor to match a doc.
- **Commit:** `d1(docs): align the Node floor with package.json engines`

### D1-L4 — Drift check · agent · 3 h · depends L3

New `scripts/check-node-docs.mjs`:

1. Read `engines.node` from the root `package.json`.
2. Scan `apps/web/src/content/docs/docs/*.md` for `/Node(?:\.js)?\s*(\d+\.\d+\.\d+)/`.
3. Exit non-zero listing `file:line` for any mismatch, and for any doc that names a floor when one is required.
4. Add a fixture self-test that mutates a temp doc and expects failure.
5. Wire into `check:ci` — **this is the only lane allowed to edit `package.json` scripts this week.**

- **Accept:** `pnpm check:ci` green; hand-edit one doc to `22.13.0` → non-zero exit naming that file and line; revert.
- **Never:** loosen the regex, exempt a file, or `|| true` the step.
- **Commit:** `d1(chore): fail CI when docs disagree with engines.node`

### D1-L5 — Docs sweep · agent · 2 h · depends L4

```bash
pnpm docs:build && pnpm docs:check
```

Fix anything the sweep surfaces that is a version or prerequisite claim. Do not rewrite marketing copy — that is Day 2's job.

- **Accept:** built docs contain `22.23.4` at every Node mention; `docs:check` green.
- **Commit:** `d1(docs): sweep version claims after the Node floor fix`

## 4. 24-hour clock

| Hours | Work |
|---|---|
| H0–H1 | Human publishes (L1). L3 starts in parallel. |
| H1–H4 | L2 verifies the artifact; L3 finishes the four docs. |
| H4–H8 | L4 builds and wires the drift check. |
| H8–H10 | L5 sweeps the built docs. |
| H10–H12 | Integration: merge L3 → L4 → L5 → L2; run `pnpm typecheck && pnpm docs:check && pnpm test:built`. |
| H12–H24 | Buffer for publish failures (the usual overrun) and for writing the install doc. |

## 5. Verification (the day's proof)

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://registry.npmjs.org/@shiba%2Fselfhost   # 200
git tag --list 'v0.1.0'                                                                  # v0.1.0
grep -rn "22\.13" apps/web/src/content/docs/docs                                          # nothing
cd /tmp/e && npx --yes @shiba/selfhost@latest --plan                                      # exit 0, plan printed
```

Then inject the failure and confirm the guard:

```bash
sed -i '' 's/22\.23\.4/22.13.0/' apps/web/src/content/docs/docs/deployment.md
pnpm check:ci   # must fail and name deployment.md:<line>
git checkout -- apps/web/src/content/docs/docs/deployment.md
```

## 6. Failure playbook

| Symptom | Cause | Do |
|---|---|---|
| Release run dies after tagging | branch protection blocked the bot commit | publish by hand, then fix protection or use a PAT for the bot |
| Registry 200 but `npx` 404 | npm propagation lag | retry with `--prefer-online`; if still bad after 10 min, check the `latest` tag on the package |
| Manifest `url` 404 | source tarball upload step skipped | re-run the release job; do not hand-edit the manifest |
| `check:ci` fails on an unrelated pre-existing warning | known non-blocking warnings | record it, do not "fix" it inside this lane |

## 7. Done checklist

- [ ] Registry 200 · tag `v0.1.0` exists · release page has the install line
- [ ] `--plan` works from `/tmp/e`
- [ ] `grep -rn "22\.13"` empty
- [ ] Injected drift fails CI with `file:line`
- [ ] `docs/verification/install-2026-12-03.md` committed with raw output

## 8. Handoff to Day 2

Day 2 consumes: the published version string, the exact install command that worked, and the list of manual steps from the release/install path that `scripts/setup.mjs` still does not automate. Write those three things at the top of the install doc — Day 2-L1 reads them, not this file.
