---
title: Checking AI agent output before you trust it
description: A practical review routine for files, code changes, and research an AI employee returns, and what Shiba's status labels do and do not tell you.
pubDate: 2026-12-03
updatedDate: 2026-12-22
category: guide
summary: What a captured file, a passing check, and an empty review actually prove, and a short routine for reviewing each kind of AI output.
---

![Glass inspection bench scanning an output file beside a holographic checklist](/blog/checking-ai-agent-output.webp)

This guide gives you a review routine for the three kinds of output an AI employee most often returns: files, code changes, and research. It also explains what Shiba's status labels prove, because most review mistakes come from reading a label as more than it is.

The details come from the [Files and revisions](/docs/artifacts/), [Pull request review](/docs/review/), [GitHub](/docs/github/), and [Security](/docs/security/) docs.

## Approval is permission, and review is judgment

Shiba asks you to approve a run before it starts. That decision is about whether the request is the right one: the right repository, the right output files, the right model and runtime. The [approval docs](/docs/approval-gates/) are direct about the limit of that decision: approval gives permission to act, and it does not guarantee that the output is correct.

Review is the second decision. It happens after the work exists, and it is where you decide whether to use the result. The two are easy to blur in practice, especially when the same person does both, so it helps to treat them as separate steps with separate questions.

## What the labels prove

| You see | It means | It does not mean |
| --- | --- | --- |
| **Captured** on a deliverable | The server kept a complete file that passed presence and size checks. JSON parsed; binary files had the expected signature. | The content is accurate, the totals add up, or the writing is any good. |
| A file card with hash, version, and source run | You can identify exactly which result you are reading and which employee and skill versions produced it. | A quality score. |
| Reported checks on a code change | The commands that ran, with their results. | That the right tests exist, or that untested paths work. |
| A review with no findings | The read-only reviewer did not report a problem. | Proof that the code is correct. |
| A pull request link | Publication was approved and the link was returned. | A merge. A merge needs its own approval. |

Two of these are worth dwelling on. Run results are parsed from a structured envelope, so a failed run cannot display as a successful one. That is a real protection: a red status is trustworthy. A green status only tells you the work completed and was captured. What you do with it is still your call. For what failure looks like in the interface, see [what a failed run looks like](/blog/what-a-failed-run-looks-like/).

## Reviewing a file

Files come back as named deliverables or, for cloud artifact workspaces, as a ZIP of everything under `out/`.

1. **Open the file itself.** A filename mentioned in a chat reply is not a result. If the card says **Not captured**, there is no retained file at that path.
2. **Check claims against the sources you supplied.** If you gave the employee product notes, every factual statement in a launch brief should trace back to them. Look for confident sentences with no source.
3. **Recalculate any numbers.** Totals, percentages, and dates are where models slip most quietly. A CSV that parses can still contain a wrong sum.
4. **Look for what is missing.** A good brief asks the employee to list open questions and assumptions. If that section is empty on a complex task, be suspicious.
5. **Record your decision.** Under **Review decision**, choose **Approve** or **Request revision**, and write a specific note of up to 500 characters saying what to change and what to keep.

Saving a review records your decision and nothing else. It does not start a new run and it does not send the file anywhere. To act on revision feedback, choose **Create revision approval** and approve that new request.

## Reviewing a code change

Repository tasks return a diff, the changed files, and the checks that ran. If you asked for a pull request, publication waits for a separate approval of that captured version.

Read the diff before the summary. The summary is the model's account of what it did, and the diff is what it did. The [GitHub guide](/docs/github/) singles out deletions, renamed files, and file permission changes as the parts to read carefully, because they are easy to skim past and hard to notice later.

A few specific traps:

- **Truncated display.** The transcript shows up to 20,000 characters of diff, and the retained diff holds up to 120,000. A shortened display is not the full record. Export the diff or narrow the task if it was large.
- **Checks that prove little.** A test suite that passes may not cover the change. Check whether the run added or changed a test for the behaviour you asked about.
- **Scope drift.** Changes in files you did not expect are a reason to ask why before publishing.
- **Reviewer findings.** If you enabled the read-only review after publish, findings point to files and lines. Check each one against the change. The reviewer reports problems and does not edit code.

Approving publication opens a pull request. Merging is a separate decision and follows your team's normal process. For how to frame this kind of review if you are not an engineer, see [agentic coding, explained for the people who review it](/blog/agentic-coding-explained/).

## Reviewing research

Research output deserves the most scepticism, because it can be fluent and wrong at the same time. Shiba checks that a file was saved in the right format. It does not check facts or citations, so that part is yours.

- Open a sample of the cited sources and confirm they say what the report claims.
- Separate what the sources state from what the employee inferred. If the report blurs the two, ask for a revision that labels inference.
- Treat a blocked or unreachable source as unknown. A page the employee could not fetch says nothing about the subject.
- Check the uncertainty section. A useful research brief lists what remains open.

## A review routine you can reuse

- [ ] I approved the request, and I am now judging the result as a separate step.
- [ ] I opened the actual file or diff, not only the summary.
- [ ] Factual claims trace to supplied sources or cited ones I spot-checked.
- [ ] I recalculated every number that matters.
- [ ] Deletions, renames, and permission changes in code are understood.
- [ ] Reported checks cover the behaviour that changed.
- [ ] Open questions and assumptions are listed, and I agree with them.
- [ ] My decision is recorded as a review, revision request, or publication approval.

Turning the routine into a [skill](/docs/skills/) is a reasonable next step. The employee can follow the same checklist when drafting, which shortens your review.

## Keep shared outputs private

Review includes deciding who else sees the output. Named deliverable downloads need authorized access to the run. Artifact ZIP links are signed and expire after seven days, and anyone holding the complete link can download the archive before then. If a run started in Slack, Discord, Telegram, or Microsoft Teams, Shiba sends the named files back to that conversation, where the chat platform controls access. Start runs in a conversation whose participants should see the results.

## When this routine is overkill

For a throwaway draft you will rewrite anyway, a quick read is enough. The routine pays off when output leaves your hands: a pull request others will merge, a brief a sales team will quote, a report someone will cite. Scale review to consequence. If you need a record of who approved what, the [audit trail for AI runs](/blog/receipts-for-ai-work/) covers what Shiba keeps.

## Try it

Give an employee a small file task in [the Shiba app](https://app.tryshiba.dev/tasks/), then work through the checklist on the captured result before saving your review. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. To run your own installation, start with the [self-hosting guide](/docs/self-hosting/).
