---
title: What a failed AI coding run looks like, and what to do next
description: Learn to read a failed run in Shiba. See what each common failure means, what is saved, what is lost, and when it is safe to try again.
pubDate: 2026-09-17
updatedDate: 2026-12-22
category: journal
pattern: protagonist-arc
summary: The common ways a run can fail, what Shiba keeps after a failure, and how to choose the next step.
---

![Glass console beneath a fractured holographic error panel](/blog/what-a-failed-run-looks-like.webp)

AI coding runs fail. This guide helps you read a failed run in Shiba, find the cause and choose the next step. It also tells you what Shiba keeps after a failure, so that you know what you must do again. The screens described here are in your personal workspace.

## Where to look first

Open the thread and find **Run progress**. The status tells you what kind of ending it was:

| Status | What it means |
| --- | --- |
| **Error** | The run failed. Shiba knows that it did not complete. |
| **Cancelled** or **Aborted** | The run was stopped before it completed. |
| **Unknown** | Shiba cannot confirm how the run ended. For example, it lost contact, or it could not collect the result. |

Below the status you see the reason in red. If there is more to read, choose **Show technical details**. In Slack, Shiba posts the reason in the thread.

## An example: a run that changed too much

You ask an employee to rename a function in your whole codebase. The agent works for ten minutes. Then the run ends with this message:

> Change collection failed: Run changed 63 files; capture limit is 50.

Nothing is wrong with the agent here. The task was too big for one run. Shiba saves at most 50 changed files, and it refuses to save only a part of them. Half of a rename would break your code.

The status can be **Unknown** here, because the agent had finished when the failure came. The reason still tells you what to do: send a smaller request. Ask for one folder at a time, and start again.

## The common failures

| What you see | What happened | What to do |
| --- | --- | --- |
| A message about the provider key, or a `401` | The model provider refused the key | Check the key under **Settings → Providers** |
| A usage or rate limit | Your provider account reached a limit | Wait, or raise the limit with your provider |
| The coding agent "exited with code" and a number | The agent stopped with an error. The end of its error output follows | Read the last lines first. They often name the cause |
| "produced no file changes" | The agent finished but changed nothing | Say in the brief which file or behavior must change |
| A test command "did not exit 0" | The tests that you required did not pass | Check that the tests pass without the change. Then make the task clearer |
| Too many files, or a file that is too large | The change is over a size limit | Split the task |
| A blocked network request | The run tried to reach an address that is not allowed | Remove that step. `npm install` is a common one |
| A required file is **Not captured** | The agent did not create the file at that path | Check the path in your brief |

A run also has a time limit. The coding agent gets 15 minutes, and a test command gets 5. If a task needs more, split it. All numbers are in [runtime limits](/docs/runtime-limits/).

Two rows in this table can surprise you. A repository task that changes nothing normally counts as a failure, even when the agent says that all is well. A run with a required test that fails is a failure too. Shiba does not mark these as completed.

## What is saved, and what is lost

After a failure, Shiba keeps the record:

- the request that you approved
- the status and the reason
- the end of the error output, if there is any
- the usage that the agent reported, if it reported any

Shiba removes known secret patterns from this text. A long log is cut, so the first lines can be missing.

**The unfinished code is not saved.** A failed run gives you no changed files and no diff. You may see changes in the live view while the agent works. Do not count on them after a failure. The next run starts from your branch again.

This is another reason to keep tasks small. If a small run fails, you lose a few minutes of work.

Your repository on GitHub stays as it was. A run cannot push by itself, and a failed run does not reach the publication step.

## Error or Unknown: the difference matters

With **Error**, you can fix the cause and start again.

With **Unknown**, stop and check first. Read the reason. If it names a clear limit, as in the example, make the task smaller. If Shiba lost contact, look at the repository, the pull requests and any connected app. When you know the real state, decide whether you need a new run.

The same care applies after you cancel. An action that had already started can still finish.

## Try again

1. Read the reason, and open the technical details.
2. Decide whether the cause is the setup or the brief. A bad key is setup. "No file changes" is usually the brief.
3. Fix that one thing.
4. Start again. If the thread shows **Task history**, choose **Retry** there. You can also send a new message.
5. Read the new approval card. A retry needs a new approval.

**Retry** repeats the same request, so use it when you fixed the setup. If the brief was the problem, write a new one. Shiba does not offer **Retry** for a run with an unknown result. You also cannot retry a run that had environment variables. Start a new run and enter them again.

A failed run can still cost money. The model did real work before the failure. If the same task fails twice for the same reason, change something before the third try.

## When the run worked but publishing failed

Sometimes the run is complete, but no pull request appears. This is a different problem. Look in **Approvals** under **Publication review** first, because the request may still wait for you. If you already approved it, read the publishing error in the thread.

## When the status is Completed

**Completed** means that the run ended and passed Shiba's checks. It does not mean that the code is right. Read the diff and test it. The [guide to checking AI output](/blog/checking-ai-agent-output/) helps with that.

Shiba is in early access, and no complete live run on a cloud installation is on record yet. You may see a failure that this guide does not cover. When you report it, include what you tried, what you expected and the error text. Remove passwords and private messages first.

## Next step

See [Common questions](/docs/troubleshooting/) when a task waits or a file is missing. If a finished change was a mistake, read [how to roll back a bad AI change](/blog/rolling-back-ai-changes/).
