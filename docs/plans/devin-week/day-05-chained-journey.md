# Day 5 / 7 — One journey, run twice

| | |
|---|---|
| **Window** | Mon 7 Dec 2026 · 24 h budget |
| **Lanes** | 3 agent lanes |
| **Hard limit** | One run id owns every artifact. No manual copy between approval and PR. No re-trigger path that skips a new approval. |
| **Parallel track** | S2 (6-item rail) → S3 (Home inbox) — see `surface-track.md` |

## 0. Start state

Day 4's doc ends with a numbered sequence of manual commands. Your job today is to delete that list and replace it with **one command**.

```bash
cat docs/verification/github-effect-2026-12-08.md   # the numbered sequence
git log --oneline -1
```

## 1. End state

- `pnpm journey run --input <brief>` (or equivalent) performs: brief → plan → approval → container → PR → evidence bundle, under one run id.
- Two runs from scratch produce **identical artifact shapes** with different ids.
- A leak audit lists everything checked between runs (branch, token, container, approval, worktree) and confirms none of it changed the outcome.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | agent | 6 h | Day 4 | `d5/l1-journey` | journey runner + one run id |
| L2 | agent | 3 h | L1 | `d5/l2-two-runs` | `chained-2026-12-09.md` |
| L3 | agent | 3 h | L1 | `d5/l3-leaks` | leak audit |

L2 and L3 both read run state but write different files — safe in parallel **after** L1 lands. Do not start them against a half-built runner; they will report noise as leaks.

## 3. Tickets

### D5-L1 — Wire the journey · agent · 6 h

Turn Day 4's numbered sequence into a single entry point.

1. One command, one run id, all artifacts written under `runs/<runId>/`.
2. Delete every manual step between approval and PR. If a step needs a copy-paste, it is not done.
3. Delete every re-trigger path that would skip a new approval — including any "resume" or "retry" affordance that reuses the old `input_hash`.
4. Fail loudly, not silently: if a step fails, the run id is marked failed and no downstream step dispatches.

- **Accept:** one command exits 0 and produces the bundle; the run id appears in the approval record, the capsule, the provider request, the PR body, and the bundle manifest.
- **Never:** add a `--no-approval` or `--force` flag "for testing". That is the one flag that cannot exist.
- **Commit:** `d5(proof): single chained journey runner`

### D5-L2 — Run twice, diff shapes · agent · 3 h · depends L1

1. Run from scratch. Save the bundle.
2. Run again from scratch — new run id, same input.
3. Diff the two bundles **by shape**: key paths and types, not values. Ids, timestamps, hashes and PR numbers must differ; the structure must not.
4. Write `docs/verification/chained-2026-12-09.md` with both run ids, both timings, both costs, and the shape diff.

- **Accept:** shapes identical; ids different; timings and costs recorded; the diff file is committed next to the doc.
- **Never:** normalize the bundles before diffing — that hides exactly the drift you are testing for.
- **Commit:** `d5(proof): two-run reproducibility with shape diff`

### D5-L3 — Leak audit · agent · 3 h · depends L1

After run 1, check and record:

| Leak | Command | Expected |
|---|---|---|
| Leftover branch | `git ls-remote --heads <scratch>` | only the intended branch |
| Cached token | inspect container env / auth cache | no provider key, no PAT |
| Warm container | check lease reuse | new lease per run |
| Stale approval | `select` recent approvals | exactly one per run |
| Dirty worktree | `git status --short` | clean |

Then run again and confirm none of these changed the outcome. A "leak" that survives run 2 without changing the result is still a bug — write it down.

- **Accept:** a written table, command per row, result per row, and a one-line verdict.
- **Commit:** `d5(proof): state-leak audit between runs`

## 4. 24-hour clock

| Hours | Work |
|---|---|
| H0–H6 | L1 runner. |
| H6–H9 | L2 two runs + shape diff; L3 leak audit in parallel. |
| H9–H12 | Integration: re-run once after the merge to prove the merged tree still produces the bundle. |
| H12–H24 | Buffer. If L1 slips past H12, cut L3 — never cut L2. |

## 5. Verification

```bash
pnpm journey run --input ./fixtures/brief.json     # exits 0
ls runs/<runId>                                     # approval.json capsule.json effect.json manifest.json
diff <(jq -S 'paths|.[0]' runs/<a>/manifest.json) \
     <(jq -S 'paths|.[0]' runs/<b>/manifest.json)   # empty
```

## 6. Failure playbook

| Symptom | Do | Never |
|---|---|---|
| Second run reuses a branch | the branch name is derived from the input, not the run id — key it on `runId` | delete the branch by hand and call it clean |
| Second run is cheaper/faster by a lot | a cache is serving the first run's result — find it before celebrating | report the faster number |
| Run id missing from the PR body | the template is not fed the id — fix the template | add the id by hand to the doc |
| Approval count is 2 for one run | the runner retries the plan step — the retry must re-request approval or abort | reuse the first approval |

## 7. Done checklist

- [ ] One command, one run id, no manual steps
- [ ] Run id present in approval, capsule, provider request, PR body, manifest
- [ ] Two runs, identical shape, different ids
- [ ] Leak table complete with verdict
- [ ] Post-merge re-run reproduces the bundle

## 8. Handoff to Day 6

Day 6 records this journey on camera. It needs: the command, the expected wall-clock duration, the PR URL of a successful run, and the run id you want filmed. Write those four things into `chained-2026-12-09.md` under "record this" — the human will run exactly that, and a surprise during recording costs a day.
