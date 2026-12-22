---
title: "Receipts: an audit trail for every AI run"
description: Why every AI run in Shiba should leave a reconstructable record, what that record contains today, and where it still has gaps.
pubDate: 2026-12-01
updatedDate: 2026-12-22
category: journal
summary: An engineering note on the records Shiba keeps for approvals, runs, files, tool calls, and external actions, and why unknown stays unknown.
---

![Glass terminal printing a long holographic receipt ribbon beside an archive drawer](/blog/receipts-for-ai-work.webp)

This is an engineering note about receipts: the records Shiba keeps so that, after any AI run, you can answer who asked for it, who approved it, what ran, what it produced, and what it changed outside Shiba. It describes what the current source records, where to find it, and the gaps we have not closed yet.

The rule we work from is written into the security model: every external effect should be reconstructable from receipts, idempotency keys, provider responses, artifact hashes and paths, the actor, the approval, and the run lineage. That is a goal for the system as a whole. Some lanes meet it more completely than others, and this note tries to be clear about which.

## Why receipts matter more for agents

With a human doing the work, the audit trail is partly in people's heads. Someone remembers why they sent that email or pushed that branch. With an agent, there is no one to ask. The model that made a decision is gone when the run ends, and its reasoning was never a reliable record anyway.

So the record has to be built by the system, at the moment things happen, from facts the system can verify. A model's summary of what it did is not a receipt. A captured file hash is.

## The chain of records

A run in Shiba follows a fixed lifecycle: intake, planning, approval, dispatch, execution, evidence, verification, review, and optionally publication. Each step that matters leaves something behind. **Approvals** and **Tool policy** in the table are screens in your personal workspace.

| Step | What is recorded | Where you see it |
| --- | --- | --- |
| Approval to run | The exact request, frozen: target, model and harness, effort, output files, publication choice | The approval card and **Approvals** |
| Tool-call approvals | Who decided, the payload, and the tool's level at decision time and at execution time | **Approval history** in Tool policy |
| Tool-level changes | Previous and new level, with a short-lived undo | The receipt returned on change |
| Execution | Progress events, real exit codes, a bounded stderr tail | **Run progress** in the thread |
| Files | Size, content hash, version, source run, and the employee-profile or skill versions used | The deliverable's file card |
| Publication | A separate approval of the captured snapshot, then the pull request link | The thread and GitHub |
| Connected-app actions | An action receipt or error | The thread, alongside the result |
| MCP gateway calls | Principal, tool, a hash of the arguments, and the outcome | **Audit log** in **Approvals**, or `GET /api/audit` |

A few rows deserve a closer look.

### The frozen approval

The approval card is the root of the chain. It records the request that will execute, not a description of it. Several settings are covered by the approval hash, including reasoning effort, whether the repository setup script runs, and the names and keyed digest of any environment variables. Values are never shown, only names. Changing any covered setting means a different approval. [Why the approval gate comes before the container](/blog/approval-gate/) explains why the card shows exact input rather than a summary.

### Approval history and drift

**Approval history** stores two levels for each decided tool call: the level when the person decided, and the level when the approved call ran. If someone changed the tool's level in between, the two values differ. That small detail answers a common question after the fact: did this run because someone approved it, or because the tool had been switched to Auto?

### File provenance

A captured file is identified by its hash and version, its source run, and the versions of the employee profile and skills that produced it. That lets you tie a document back to the exact instructions in force when it was written, even if those instructions have since changed. The [files and revisions guide](/docs/artifacts/) notes that these fields identify a result; they are not a quality score.

### Arguments without the arguments

The MCP gateway's audit row records a hash of the arguments, not the arguments themselves. This is a deliberate trade-off. The arguments might contain customer data or message content that should not sit in an audit table indefinitely. A hash still lets you prove that a specific payload was or was not the one called, if you have the payload from elsewhere.

### Human takeovers

When a person takes over an agent's browser or computer, that is recorded too. Browser take-over and hand-back are recorded in Audit, and computer takeover and hand-back appear in the run's receipts. A record that only covered the agent's actions would miss the moments a human changed course.

## Idempotency: receipts that prevent repeats

Receipts are also how Shiba avoids doing things twice. A few examples from the current source:

- When an app action needs a connected account that is missing, the run pauses. After connecting, resuming asks for approval of the exact action again, and a result that was already recorded is never repeated.
- For signed inbound webhooks, a repeated delivery ID for the same routine within seven days is answered as a duplicate without requesting another run.
- The read-only pull request reviewer marks its posted review with a round identifier, so a retry uses the existing round instead of posting a second review.
- An approved external MCP write executes only the frozen payload, and a model retry never dispatches it again.

Without a durable record of what already happened, a retry is a guess.

## Unknown stays unknown

The hardest part of receipts is the case where the system does not know. A request to an external service times out. Did it go through? The security model is explicit: if the system cannot prove completion or non-completion, it records the outcome as unknown, and retries require a receipt anchor or a reconciliation path.

That shows up in the product as refusing to tidy things up. A failed run shows a failure with evidence. An approval is described as permission, not proof that a vendor accepted the action. The [connections guide](/docs/connections/) puts it plainly: if an action fails after approval, inspect its receipt or error before retrying.

## Gaps we have not closed

Being honest about the record means being honest about its limits.

- **Not every lane is equally complete.** Repository runs and approvals have the most thorough records. Some newer lanes are still being brought to the same standard; the [product status page](/docs/product-status/) lists what is still partial.
- **There is no single receipts view yet.** The records above live in different places: approval cards, Approval history, run progress, file cards, and the audit log. The dashboard has no single page that joins them today.
- **Cost records are partial.** Budget accounting is harness-reported. Some runs have no reported cost, and the figures are not a full provider invoice.
- **Short secret values are not redacted.** Environment variable values under eight characters are not scrubbed from output.
- **Unit tests are not live evidence.** Much of this behaviour is covered by tests against local stubs. That establishes what the code does, not that every provider integration behaves the same way in your deployment.

## Using receipts in practice

The most useful habit is simple: when something surprising happens, start from the record rather than from the agent's explanation. Open the approval to see what was asked. Check Approval history for level changes. Read the exit codes and stderr. Compare file hashes and profile versions. Only then ask the employee what it was trying to do.

The same records make rollbacks possible. [How to roll back a bad AI change](/blog/rolling-back-ai-changes/) walks through using them.

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), run one small artifact task, and trace it from the approval card to the file card's hash and source run. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. If you run your own installation, see the [self-hosting guide](/docs/self-hosting/) for where the audit database is set up.
