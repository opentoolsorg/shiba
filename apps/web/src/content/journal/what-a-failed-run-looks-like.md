---
title: What happens when an AI coding run fails?
description: Learn what Shiba records after a coding run fails, including exit status, bounded error output, partial changes, and verification limits.
pubDate: 2026-09-17
updatedDate: 2026-11-30
category: journal
summary: A failed run should keep its error status and show the evidence available for review.
---

![A coding run stops and leaves a structured error record](/blog/what-a-failed-run-looks-like.png)

When an AI coding run fails, its status should remain an error even if it made partial changes. A useful failure record reports the exit status and bounded error output so a person can decide whether to inspect, retry, or discard the work.

A success badge cannot stand in for the run's actual result.

## A failed run can still have a diff

A process may edit files and then exit with an error. The resulting diff is evidence of partial work, not proof that the requested task is complete.

Review changed files before deciding what to keep. Do not treat a partial diff, transcript, or generated artifact as accepted work.

## What the failure record should include

Shiba's run result uses a structured envelope. A failure should include the actual error and process exit status when available. The system bounds output and applies known-pattern secret redaction before it leaves the runtime.

Bounds and redaction reduce what a reviewer can see. They do not guarantee that every sensitive value is removed or that all output is preserved. See [runtime limits](/docs/runtime-limits/) and [security](/docs/security/) for the current rules.

## How to review a failed coding run

Check the run status, exit code, available stderr, changed files, and diff. Compare those facts with the task and the checks that ran. If the result is incomplete, ask for a focused retry or discard the changes.

The [troubleshooting guide](/docs/troubleshooting/) lists common failure paths. The [artifact guide](/docs/artifacts/) explains captured files and reviewable outputs.

## Can a failed run still produce a diff?

Yes. A process can change files before it fails. The status must still show failure, and the reviewer should inspect the diff rather than assume the requested result is complete.

A unit test can check error formatting and state transitions. It does not prove that a live model or external integration ran successfully. Use the dated [Readiness page](/docs/readiness/) for current evidence. The [approval guide](/blog/approval-gate/) explains why approval starts work but does not accept its result.
