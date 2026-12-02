# Day 6 / 7 — Publish the proof

| | |
|---|---|
| **Window** | Tue 8 Dec 2026 · 24 h budget |
| **Lanes** | 4 — 1 human recording, 3 agent lanes |
| **Hard limit** | No cut across the approval boundary. No claim without a link. No caveat deleted before its scoped replacement is in place. |
| **Parallel track** | S3 finish, S4 (employee page), S5 (approval parity) — see `surface-track.md` |

## 0. Start state

```bash
cat docs/verification/chained-2026-12-09.md   # "record this": command, duration, PR URL, run id
```

You need a successful run you are willing to film. If Day 5 did not produce one, this day is not startable — do not film a rehearsal and label it live.

## 1. End state

- A 90–120 second recording: pending card with the frozen input visible → approve → container running → PR appearing, with a visible clock and no cut across the approval boundary.
- `docs/verification/2026-12-09-live-run.md`: environment, approval, execution, effect, cost, reproduction, unverified list.
- `verification.md` entry + README caveat replaced by a scoped claim with a link.
- Three above-fold claims, each linking to an artifact.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | **human** + agent | 2 h | Day 5 | — | video file (long + 25 s cut) |
| L2 | agent | 3 h | L1 | `d6/l2-run-doc` | `2026-12-09-live-run.md` |
| L3 | agent | 2 h | L2 | `d6/l3-verification-readme` | `verification.md`, `README.md` |
| L4 | agent | 3 h | L2 | `d6/l4-claims` | `index.astro` claims |

L3 and L4 run in parallel after L2 — they cite the doc, they do not edit it.

## 3. Tickets

### D6-L1 — Record it · **human** + agent · 2 h

```
One take preferred. Show, in order:
1. the pending approval card with the frozen input and its hash visible;
2. the approve click (the timestamp is the whole claim);
3. the container executing;
4. the PR appearing, with the URL readable on screen.
Visible clock in frame. No jump cuts. Captions. Unlisted. No autoplay with sound.
Then cut a 25-second version for the hero.
```

- **Accept:** the PR URL readable in the video matches the committed artifact; the approval timestamp is visible on screen; there is no frame break between approval and execution.
- **Trap:** a sped-up or stitched video reads as fake to exactly the audience you want to convince. If something fails on camera, keep the failure and re-record — do not edit it out.
- **Fallback:** if the live stack is down, record the reproduction from Day 5 against the same commit and say so in the doc. Never film a mock.

### D6-L2 — Write the run doc · agent · 3 h · depends L1

Use this structure exactly — it is the template every run doc in this week follows:

```md
# Live run — 2026-12-09 — <one-line shape>

## Environment
- Worker / account / commit SHA
- Provider: SHIBA_SANDBOX_PROVIDER=<v>  Egress edge-enforced: <yes|no + reason>
- Flags: SHIBA_SHARED_COMPUTER, SHIBA_ROUTER_CLASSIFY, SHIBA_SANDBOX_EGRESS_ALLOWLIST

## Approval
- approvalId, input_hash, actor, target, action
- approved at <ts.ms>, dispatched at <ts.ms>

## Execution
- capsule signature id, lease id + TTL, cold start ms, exit code
- egress allowlist, refused host + refusal string, credentialHits: 0
- model request id, tokens, cost

## Effect
- PR URL, commit SHA, branch

## Cost
- ledger row, total

## Reproduced
- by whom, when, duration, doc fixes needed

## Not verified
- Teams publish, preserved logins, multi-tenant load, and any egress downgrade
```

- **Accept:** a reader can tell exactly what ran, what was approved, and what did not run, without asking anyone.
- **Never:** omit the "not verified" section, or quote a number that is not in the artifact.
- **Commit:** `d6(docs): live run evidence with video, hashes, and limits`

### D6-L3 — Verification entry and README · agent · 2 h · depends L2

1. Append to `docs/verification/verification.md` in the existing style (`## YYYY-MM-DD — title`) with the commands actually run.
2. Replace the README line "No live end-to-end cloud run is claimed." with a **scoped** claim and a link to the run doc. Scope means: one run, this shape, this environment, this date.
3. Keep an explicit "what remains unverified" line in the README.

- **Accept:** the entry is dated, scoped, linked; the README diff shows the caveat replaced, not deleted.
- **Trap:** an unscoped "production-ready" is worse than the old caveat. The old caveat was honest; an inflated claim is a liability you now have to defend.
- **Commit:** `d6(docs): verification entry and scoped README claim`

### D6-L4 — Claims with artifacts · agent · 3 h · depends L2

Three claims above the fold, each with a link:

| Claim | Link target |
|---|---|
| Approval is pre-dispatch and frozen | run doc `input_hash` + video timestamp |
| Self-hosted in your own Cloudflare account | install path + source tarball `sha256` |
| Multiplayer across Slack, Teams and web | exact capability statements, backed by adapter declarations |

Delete every claim that has no link. If a channel capability is partial, say which part (Teams: post/edit/download only; Telegram: no history; Email: post only).

- **Accept:** three claims, three links, zero unsupported claims above the fold.
- **Never:** write "works with Teams" without the qualifier; write an AGPL-vs-MIT comparison (Day 7 owns licensing as a decision, not marketing).
- **Commit:** `d6(web): tie above-fold claims to their evidence`

## 4. 24-hour clock

| Hours | Work |
|---|---|
| H0–H2 | Recording (L1). Keep the machine untouched until the video is saved. |
| H2–H5 | L2 run doc. |
| H5–H7 | L3 verification + README; L4 claims in parallel. |
| H7–H12 | Integration: production check at 390/1440, click every claim link, confirm the video embeds. |
| H12–H24 | Independent reproduction: hand the run doc to a fresh sub-agent with **no** conversation context and log every question it asks. Each question is a doc bug; fix the doc, not the agent. |

## 5. Verification

```bash
# every claim link resolves
grep -o 'href="[^"]*"' apps/web/src/pages/index.astro | head -20
# the doc's numbers match the artifact
jq '.credentialHits, .inputHash' <artifact>
# the README no longer claims nothing ran, and does not overclaim
grep -n "live end-to-end" README.md
```

## 6. Failure playbook

| Symptom | Do | Never |
|---|---|---|
| Video shows a failure mid-run | keep it, re-record, mention both in the doc | cut it out |
| Claim link 404s | link the committed artifact path, not a branch URL | remove the link and keep the claim |
| Doc numbers disagree with the artifact | the artifact wins; fix the doc | fix the artifact |
| Fresh sub-agent cannot reproduce | the doc is missing a prerequisite — add it, then re-run | answer its questions instead |

## 7. Done checklist

- [ ] 90–120 s video, clock visible, no cut across approval
- [ ] 25 s hero cut
- [ ] Run doc complete, including "not verified"
- [ ] `verification.md` entry dated and scoped
- [ ] README caveat replaced by a scoped claim + link
- [ ] Three above-fold claims, three working links
- [ ] One independent reproduction attempt logged

## 8. Handoff to Day 7

Day 7 measures the week. It needs the four numbers this day produces: install median, egress refusal captured (yes/no), zero credential hits (yes/no), and reproduction duration. Put them in a `## Numbers` block at the end of the run doc so the gate reads one section instead of five documents.
