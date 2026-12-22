---
title: How to write a brief for an AI employee (with a template)
description: A practical template for briefing an AI employee so the approval card is easy to check and the result is easy to review.
pubDate: 2026-11-25
updatedDate: 2026-12-22
category: guide
summary: A seven-part brief template, worked examples, and the mistakes that make AI employee output hard to review.
---

![Glass tablet console projecting a seven-panel holographic brief with one panel lit](/blog/write-a-brief-for-an-ai-employee.webp)

This guide gives you a brief template you can paste into a Shiba task, plus the reasoning behind each part. A good brief does two jobs: it tells the employee what to produce, and it gives you something concrete to check when the approval card appears and again when the result comes back.

Most disappointing AI output traces back to a brief that left the important decisions to the model. The model fills those gaps with plausible guesses, and you find out during review. The fix is cheap: decide the important things before you press send.

## Where the brief sits

In Shiba, three pieces of text shape a task, and they do different jobs.

- **Employee instructions** are the standing job description saved on the [employee profile](/docs/employees/): role, working style, source rules, what to leave for review.
- **Skills** are reusable methods or checklists, such as a citation rule or a test convention. See [Skills](/docs/skills/).
- **The brief** is the one-off request for this task: the outcome, the inputs, and the limits.

Keep each one in its place. If you find yourself pasting the same paragraph into every brief, it belongs in the employee's instructions or a skill. If a brief contradicts the employee's instructions, say so explicitly ("for this task, ignore the usual word limit") so the reviewer of the approval card can see the exception.

None of these grant access. A brief that says "post this to the team channel" does not give the employee a Slack account, and an employee's instructions never replace the approval that starts a workspace run. The [approvals guide](/docs/approval-gates/) covers that split in detail.

## The template

Copy this and fill in each line. Delete a line only if you are sure it does not apply.

```text
Outcome: <the one thing you want back, in a sentence>
Audience: <who will read or use it, and what they already know>
Inputs: <facts, files, links, or notes the employee should use>
Constraints: <scope limits, tone, length, things not to touch>
Output: <file paths and formats, e.g. out/launch-brief.md>
Done when: <the checks you will apply in review>
Leave for me: <decisions and actions the employee must not take>
```

Here is a filled-in example for an artifact workspace task. It is an example, not a recommended product claim.

```text
Outcome: A one-page launch brief for the new export feature.
Audience: Our support team. They know the product but have not seen the feature.
Inputs: The release notes pasted below and the FAQ draft in the thread.
Constraints: Under 600 words. Only claims supported by the release notes.
Output: out/launch-brief.md
Done when: Every factual claim has a source line; open questions are listed at the end.
Leave for me: Do not send, post, or publish anything.
```

## Why each part matters

### Outcome

Write the outcome as a deliverable, not an activity. "Research our onboarding" has no finish line. "A list of the five steps where new users stall, with the evidence for each" does. A single, concrete outcome also makes the approval card easy to read: you can tell in a few seconds whether the proposed request matches what you meant.

If you have two outcomes, consider two tasks. Smaller requests are easier to approve, easier to review, and cheaper to throw away.

### Audience

The same facts read differently for an engineer, a customer, and an executive. Naming the audience settles tone, vocabulary, and depth without a style guide. Say what the reader already knows, so the employee does not spend half the page on background they will skip.

### Inputs

Give the employee the material instead of asking it to find the material. Paste the notes, attach the files, or, in your personal workspace, choose [project context](/docs/context-and-memory/) that you have already set up. When the inputs are in the brief, the reviewer can check claims against them.

Two rules are worth repeating. First, never put passwords, API keys, or tokens in a brief. Second, ask the employee to flag missing information rather than invent it. A short "open questions" section at the end of the output is more useful than a confident paragraph built on a guess.

### Constraints

Constraints are where you protect the parts of the work you care about. Useful ones are specific: a word limit, a list of files not to change, a tone to avoid, a claim type that needs a source. Vague ones ("be careful", "high quality") do nothing a model was not already trying to do.

For repository tasks, scope is the most important constraint. Name the directory or module. Say whether new dependencies are allowed. Say whether tests should be added, and where. A coding run that touches three files is far easier to review than one that touches thirty, and Shiba's capture limits are bounded (see [runtime limits](/docs/runtime-limits/)), so an oversized change may fail to capture at all.

### Output

Name the files. For an artifact workspace, you can list named deliverables such as `out/launch-brief.md`, and Shiba checks that each one was captured. For a cloud artifact workspace you can also leave the list empty and ask for final files under `out/`, which Shiba collects as a ZIP. The [files and revisions guide](/docs/artifacts/) has the current formats and size limits.

Naming the output turns "did it work?" into a yes-or-no check. A filename in a chat answer does not mean that the file exists. Only the captured file counts.

### Done when

This is the line most briefs skip, and the one that saves the most review time. Write down the checks you will actually apply: every number traces to an input, the test suite passes, the draft is under a length, the open questions are listed. The employee can aim at those checks, and you can apply them in the same order when the result arrives.

For code, "done" usually includes which checks to run. Ask the employee to report which checks it ran and which it did not. A list of skipped checks is honest information; a silent omission is not.

### Leave for me

State the actions that stay with a person. In Shiba many of these are already enforced: publishing a pull request needs a separate approval, a merge needs its own approval, and a draft does not become a sent message on its own. Writing them into the brief still helps. It keeps the employee from spending effort on steps it cannot complete, and it tells anyone reading the approval card what you expect to happen next.

## Adapting the template by task type

| Task type | Emphasise | Typical "done when" |
| --- | --- | --- |
| Research | Inputs and how to cite them | Each claim has a source; gaps are listed |
| Marketing draft | Audience and constraints on claims | Claims match supplied notes; options are labelled as drafts |
| Operations checklist | Current process as input | Steps are ordered; owners and handoffs are named |
| Code change | Scope and checks | Named tests pass; diff stays within the named area |

## Common mistakes

**Stacking unrelated work.** "Fix the login bug, update the README, and draft release notes" produces one large result you have to review all at once. Split it.

**Leaving the format open.** If you want a table, ask for a table. If you want Markdown in a specific file, name the file.

**Relying on memory you have not checked.** Context and memory can help, but if a fact matters for this task, put it in the brief. You can review what is in the brief; you may not remember what the employee recalled.

**Briefing for the happy path only.** Say what to do when an input is missing or a check fails. "If the release notes do not cover a question, list it under open questions" is a complete instruction.

**Approving without reading.** The approval card shows the exact request, including the work target, model, output files, and whether a pull request is requested. If it does not match the brief you meant to write, reject it and revise. Revising costs a minute; reviewing the wrong output costs much longer.

## When a brief is not enough

Some work does not fit a single brief. If the task needs judgement calls that only you can make partway through, a brief cannot carry them; break the work into stages and review between them. If the inputs live in an app the employee cannot access, a brief will not grant that access; connect the account and set permissions first, as described in [connections and tools](/docs/connections/). And if you cannot write the "done when" line, the task is probably not ready to delegate yet.

For how the review step fits after the brief, see [checking AI agent output before you trust it](/blog/checking-ai-agent-output/). For why the approval card shows the exact request rather than a summary, see [why the approval gate comes before the container](/blog/approval-gate/).

## Try it

In your personal workspace, start an artifact workspace task and paste the template with a small, real outcome. [Give your first task](/docs/getting-started/) shows each step. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).
