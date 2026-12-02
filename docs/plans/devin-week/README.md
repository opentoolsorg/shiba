# Devin week — index

Seven day files, one per day, each self-contained enough to hand to a Devin session or a sub-agent fleet without reading the others.

| Day | File | Outcome | Lanes |
|---|---|---|---|
| 1 | [`day-01-publish.md`](day-01-publish.md) | Installer published; docs no longer disagree with `engines` | 5 (1 human) |
| 2 | [`day-02-install-and-front-door.md`](day-02-install-and-front-door.md) | ≤ 6 commands to a running worker; hero CTA enters the product | 6 (1 human) |
| 3 | [`day-03-live-stack.md`](day-03-live-stack.md) | Deployed worker, live model call, egress refusal, zero credentials in container | 4 (1 human) |
| 4 | [`day-04-real-effects.md`](day-04-real-effects.md) | Signed capsule, PR bound to an approval hash, mutated replay refused | 3 |
| 5 | [`day-05-chained-journey.md`](day-05-chained-journey.md) | One command, one run id, two runs with identical artifact shapes | 3 |
| 6 | [`day-06-publish-proof.md`](day-06-publish-proof.md) | Video, run doc, verification entry, three linked claims | 4 (1 human) |
| 7 | [`day-07-gate-and-handoff.md`](day-07-gate-and-handoff.md) | Verdict with numbers, license call, channel matrix, handoff | 4 (1 human) |

## How to use this folder

1. Read `../2026-12-02-devin-7-day-dispatch.md` once — it holds the kickoff prompt, the branch/worktree convention, and the shared-file contention table.
2. Give Devin **one day file at a time**, not the folder. A session that reads all seven starts work it is not cleared to do.
3. Each day file starts with a `Start state` block of commands. If any check differs, the session stops and reports before writing code.
4. Each day ends with a `Handoff` section naming the exact values the next day consumes. That section is the contract between sessions.

## Scope, stated once

In: publish, install, live stack, real effects, chained journey, published proof, gate.

Out, with reasons: the 28 → 6 destination collapse (a two-week job — half of it ships two navigations), the agent-presence rewrite (needs a dogfood day inside a hibernating Durable Object), Teams history/upload parity, plans and seats, preserved logins, auto-approve.

## The invariant every day repeats

Approval is pre-dispatch and hash-bound. No lane may add an auto-approve path, an approve-over-MCP verb, approval reuse, or a credential inside a container. A lane that believes it needs one has misread its ticket — it stops and says which.
