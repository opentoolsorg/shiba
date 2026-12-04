# Day 4 / 7 — Real effects: a capsule and a PR

| | |
|---|---|
| **Window** | Sun 6 Dec 2026 · 24 h budget |
| **Lanes** | 3 agent lanes, serialized |
| **Hard limit** | Approval precedes dispatch, always. A mutated retry must be refused by the hash comparison, not by a policy check. |
| **Parallel track** | S1 (IA map, docs-only) — see `surface-track.md` |

## 0. Start state

```bash
cat docs/verification/live-stack-2026-12-07.md    # dispatch command, scratch repo, PAT expiry
jq '.credentialHits' <d3-artifact>.json            # must be 0 before you start
```

If the sandbox dispatch is flaky, fix that first — this day's whole value is that the effects are real.

## 1. End state

- One container execution with a **signed capsule** (signature, actor, target, action, hash), a lease with a TTL, an exit code, and a cold-start number.
- One lease killed mid-run that fails **closed**, with a recorded reason and no silent retry.
- One GitHub PR whose commit SHA is bound to a specific approval `input_hash`.
- One replay with a single mutated character **refused** on hash mismatch.
- Millisecond logs showing no clone, no container start, no provider call before the approval timestamp.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | agent | 4 h | Day 3 | `d4/l1-container` | `container-exec-2026-12-08.md` |
| L2 | agent | 5 h | L1 | `d4/l2-github-effect` | `github-effect-2026-12-08.md` |
| L3 | agent | 3 h | L2 | `d4/l3-ordering` | ordering table |

Serialize L1 → L2 → L3. They share the same live stack and the same scratch repo; parallel lanes here will collide on branches and on run state.

## 3. Tickets

### D4-L1 — Container execution and the fail-closed kill · agent · 4 h

1. Dispatch a tool call that requires the sandbox. Capture the signed capsule: signature id, actor, target, action, hash.
2. Capture the lease: id, TTL, and the wall clock at acquisition.
3. Capture the command, exit code, and cold-start milliseconds.
4. Kill the lease mid-run **once**. The run must fail closed with a recorded reason.

- **Accept:** one bundle containing capsule + lease + command + exit code; the kill produces a distinct failure record with a stated reason and **no retry entry** in the log.
- **Trap:** a retried dispatch double-executes. Check that the per-`(room, message, slot)` claim in `apps/backend/src/collaboration-reply-claims.ts` also covers a straight (non-room) run — if it only covers rooms, a retry can duplicate the effect and every green test will still pass.
- **Never:** retry the killed run by hand and call it the same run id.
- **Commit:** `d4(proof): signed capsule execution and fail-closed lease kill`

### D4-L2 — PR bound to the approval, and the mutation refusal · agent · 5 h · depends L1

1. Approve the frozen input. Capture `approvalId` and `input_hash`.
2. Let the run open a PR on the scratch repo. Capture number, URL, commit SHA, branch.
3. Replay the same run with **one character changed** in the input. Capture the refusal.
   The comparison shape lives at `apps/backend/src/parent-execution-recovery.ts:35-38` — `run.approval.inputHash !== runInputHash(run)`.
4. Prove the refused replay produced **no branch and no commit**.

- **Accept:** PR URL + hash + refusal string in one document; `git ls-remote` on the scratch repo shows no ref for the mutated attempt.
- **Trap:** approving after dispatch and backfilling looks identical in prose. Only timestamps tell them apart — that is L3's job, so leave the raw logs intact.
- **Never:** reuse an approval id across runs; edit the hash comparison; widen the approval to cover "similar" inputs.
- **Commit:** `d4(proof): approval-bound GitHub effect with mutation refusal`

### D4-L3 — Ordering proof · agent · 3 h · depends L2

Export the run log with millisecond timestamps and reduce it to one table:

| t+ms | Event | Source |
|---|---|---|
| 0 | approval written (`approvalId`, `input_hash`) | approvals |
| … | container clone / checkout | sandbox |
| … | container start | sandbox |
| … | provider request id | egress |
| … | PR created | github |

- **Accept:** no row before the approval timestamp; the gap between approval and the first side effect is stated in ms.
- **Never:** re-order the table by hand to make the gap positive. If the log says otherwise, you have found the bug this whole week exists to catch.
- **Commit:** `d4(proof): millisecond ordering evidence for pre-dispatch approval`

## 4. 24-hour clock

| Hours | Work |
|---|---|
| H0–H4 | L1 container execution + kill test. |
| H4–H9 | L2 GitHub effect + mutation refusal. |
| H7–H10 | L3 ordering table (can read logs while L2 finishes the replay). |
| H10–H12 | Integration: bundle all three docs, verify every hash matches across them. |
| H12–H24 | Buffer. This is the day that overruns — do not pull Day 5 work forward. |

## 5. Verification

```bash
# the PR exists and is bound
gh pr view <n> --repo <scratch> --json url,headRefOid
# the mutated replay left nothing behind
git ls-remote --heads <scratch> | grep -c mutation   # 0
# ordering
grep -E "approval|dispatch|pr_created" <log> | head -20
```

## 6. Failure playbook

| Symptom | Do | Never |
|---|---|---|
| Capsule returns unsigned | signing key too short or mismatched — check `INTERNAL_SIGNING_KEY` length ≥ 32 | invent a signature |
| Kill does not fail closed | the retry policy is swallowing the failure — surface it, do not patch the log | mark it "flaky" |
| PR opens but the SHA is unbound | approval is not carried into the dispatch envelope — trace the envelope, not the PR code | add a second approval check to compensate |
| Mutation passes | the hash covers a normalized form of the input — tighten what is hashed, never loosen the comparison | accept it and note it |

## 7. Done checklist

- [ ] Signed capsule, lease with TTL, exit code, cold-start ms
- [ ] Lease kill → recorded failure, no retry
- [ ] PR URL + commit SHA + `input_hash` in one doc
- [ ] Mutated replay refused; no branch created
- [ ] Ordering table shows approval first, with the gap in ms

## 8. Handoff to Day 5

Day 5 needs the **exact sequence** you just ran by hand: the commands, in order, with the ids that came out. Put that sequence at the top of `github-effect-2026-12-08.md` as a numbered list. Day 5-L1's only job is to turn that list into one command — if the list has a manual copy in it, Day 5 will encode the copy.
