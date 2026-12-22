---
title: Agentic coding, explained for the people who review it
description: What actually happens when an AI agent writes code, where runs go wrong, and a reviewer's checklist for the pull requests it produces.
pubDate: 2026-11-29
updatedDate: 2026-12-22
category: guide
summary: How an agentic coding run works from brief to pull request, where it goes wrong, and what a reviewer should check.
---

![Holographic code diff gliding from a glass terminal to a review console's magnifier](/blog/agentic-coding-explained.webp)

In agentic coding, a model does not just suggest a line of code. It reads the repository, edits files, runs commands such as tests, looks at the results, and repeats until it decides it is done. The output is a set of changed files, which then become a pull request for a human to review.

This guide is for the person who reviews that pull request, not the person who started the agent. It explains what happens during an agentic coding run, where such runs typically go wrong, and gives you a checklist for reviewing the result. You do not need to have used a coding agent to follow it.

## What happens during a run

In Shiba, a coding run moves through a fixed sequence. Knowing it helps you understand what the reviewer is, and is not, being asked to check.

1. **Brief.** Someone describes the change: the repository, the branch, the outcome, and any constraints.
2. **Approval to run.** Shiba shows an approval card with the exact request, including the repository, branch, harness, model, and whether a pull request is requested. Nothing executes until a person approves it.
3. **Execution.** A fresh container starts, clones the repository, and runs the selected coding agent. The agent reads files, edits them, and runs commands. By default, the network is closed except for a short list of hosts, and real provider and GitHub credentials stay out of the container. The [security page](/docs/security/) lists the exceptions.
4. **Capture.** When the agent finishes, Shiba captures the changed files and the diff from the repository's settled state, along with any reported checks.
5. **Approval to publish.** If a pull request was requested, Shiba asks for a second approval covering the captured changes. Only after that does it push a branch and open the pull request.
6. **Review.** Optionally, a read-only reviewer posts findings on the pull request. Then human review and your team's normal merge process take over.

Two details matter for reviewers. First, the publication approval applies to a frozen snapshot, so the pull request you see is the exact set of files someone approved for publishing. Second, neither of these approvals allows a merge. A merge in Shiba needs its own approval. The [pull request review guide](/docs/review/) covers that flow.

## Where agentic runs typically go wrong

Coding agents fail in recognisable ways. Knowing the patterns tells you where to look.

**Scope drift.** The agent fixes the bug and also renames a helper, reformats a file, and updates an unrelated dependency. Each change may be reasonable, but together they make the diff harder to review and riskier to merge.

**Passing the tests, missing the point.** An agent that is told "make the tests pass" may change the test instead of the code, or add a special case that satisfies the test without fixing the underlying issue.

**Confident but unverified claims.** The summary says "all tests pass" when only some were run, or when the test command failed to start. Shiba reports real exit codes and a bounded stderr tail rather than a success badge; [what a failed run looks like](/blog/what-a-failed-run-looks-like/) shows that record.

**Invented APIs.** The agent calls a function or option that does not exist in the version of the library the project uses. This often survives a quick read because the code looks idiomatic.

**Missing context.** The agent did not know about a team convention, a deprecated module, or a reason the code was written oddly. It "fixes" something that was intentional.

**Truncated work.** Large changes can hit limits. Shiba captures up to 50 changed files and bounded file contents, and it refuses to publish a partial captured tree rather than treating it as complete. A run that hit a limit should be narrowed and repeated, not merged in pieces. The current numbers are in [runtime limits](/docs/runtime-limits/).

## A reviewer's checklist

Review an agent's pull request as you would review a pull request from a new teammate who is fast, literal, and has not read the team wiki.

- [ ] **Read the original brief.** Does the change do what was asked, and only that?
- [ ] **Read the full diff, not the summary.** Pay attention to deletions, renamed files, and file permission changes.
- [ ] **Check the tests.** Were tests added or changed? If a test changed, was the change justified, or did it weaken an assertion?
- [ ] **Check which checks actually ran.** Distinguish passed, failed, and not run. A missing check is not a passing one.
- [ ] **Look up unfamiliar calls.** Confirm any library function or option you do not recognise exists in the version the project uses.
- [ ] **Check dependencies and lockfiles.** New packages deserve the same scrutiny as from any contributor.
- [ ] **Read the review findings, then read past them.** A review with no findings is not proof the code is correct.
- [ ] **Decide whether the change fits.** Is this how your team would solve it? Agents can produce working code in a style that will cost you later.

## What Shiba already filters out

Some checks are handled before the pull request reaches you, which lets you focus on judgement rather than hygiene.

**Setup side effects.** When a repository uses `.shiba/setup.json` to prepare the environment, the script's effects are set aside in a local-only commit that is never pushed. Installs, rewritten lockfiles, and generated files from setup do not appear in the change. If the agent then edits a file the setup script also changed, the run fails rather than publishing setup's edits as the agent's.

**Secret values in the diff.** If a run was given environment variables and the change adds one of those values, the run fails and the change is dropped. Values of eight or more characters are redacted from progress, summaries, stderr, and the pull request body. Shorter values are not redacted, so do not rely on this for short secrets. See [task settings](/docs/task-settings/).

**Credentials in the container.** The GitHub publishing token stays on the Worker. The container has read-only access to the approved repository, so the agent could not have pushed anything on its own.

None of this checks correctness. It narrows what can sneak into the diff; it does not tell you whether the diff is right.

## Reading review findings

If **Read-only review after publish** was selected, a reviewer posts findings on the pull request as a GitHub review comment. Findings point to files and lines and explain possible problems. Medium- and high-severity findings can appear inline. The reviewer does not edit code. When new commits reach that pull request, a follow-up review can start without a new approval.

Treat findings as leads. Check each one against the change and the tests. Some will be wrong; some real problems will not be flagged. The value is in catching the obvious things so your attention goes to the subtle ones.

## When to send it back

It is usually faster to ask for a revision than to fix an agent's pull request by hand. Send it back when the scope drifted, when tests were weakened, or when the approach does not fit your codebase. Be specific: "revert the formatting changes in `utils/`, keep the fix in `billing.ts`, and add a test for the empty-invoice case." A specific request produces a specific revision.

Close the pull request when the approach is wrong from the start. Starting a new task with a better brief is cheaper than steering a bad one. [How to write a brief for an AI employee](/blog/write-a-brief-for-an-ai-employee/) has a template that makes the reviewer's job easier too.

## When agentic coding is not the right tool

Agentic coding works best on well-scoped changes in codebases with decent tests: a bug with a reproduction, a small feature, a migration with a clear pattern. It struggles with changes that need product judgement, cross-repository coordination, or knowledge that lives only in people's heads. Shiba's coding runs work in one GitHub repository at a time, so work that spans several repositories needs to be split. If a reviewer would need an hour of context to judge the change, an agent probably needed that context too, and did not have it.

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), run a small repository task with **Create pull request** off, and review the returned diff with the checklist above. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. To run Shiba against your own repositories, start with the [self-hosting guide](/docs/self-hosting/).
