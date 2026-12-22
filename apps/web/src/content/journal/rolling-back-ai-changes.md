---
title: How to roll back a bad AI change, stage by stage
description: A step-by-step guide to undoing AI employee work in Shiba, from an unpublished draft to a merged pull request or a sent message.
pubDate: 2026-12-01
updatedDate: 2026-12-22
category: guide
summary: What can be undone, what cannot, and the exact steps for each kind of AI change, from drafts and pull requests to memory and tool settings.
---

![Holographic rewind arrow over a glass timeline of frosted snapshot tiles](/blog/rolling-back-ai-changes.webp)

This guide covers how to undo work an AI employee produced in Shiba, depending on how far that work got before you noticed the problem. Most bad changes are easy to reverse if they are caught before publication, and some are not reversible at all once they leave your systems. Knowing which is which before something goes wrong is most of the work.

The steps here use your personal workspace. Approvals, Tool policy, and automations are there only today.

The general rule: the earlier the stage, the cheaper the rollback. Shiba's approval points exist partly to keep bad changes in the cheap stages.

## First, stop anything still running

Before undoing anything, make sure nothing new is happening.

1. **Cancel active tasks.** Use the task's controls in the thread. Cancellation may take a moment, so check the status before starting replacement work. Clearing a conversation does not stop a running task; cancel first.
2. **Reject pending approvals.** Open **Work → Approvals** and reject any request related to the problem. A rejected request does not start.
3. **Disable the automation, if one was involved.** Choose **Disable** in **Your automations**. Disabling stops future requests but does not cancel one already queued or running, and a trigger already being evaluated may queue an approval shortly afterwards. Check the approval queue again a little later.
4. **Turn the tool off, if a tool call was the cause.** In **Tool policy**, set the tool to **Off** for that employee so it cannot be called while you investigate.

## Then, find out what actually happened

Start from the record, not from the employee's description of what it did. [Receipts: an audit trail for every AI run](/blog/receipts-for-ai-work/) explains where each record lives. In short:

- The **approval card** shows exactly what was requested.
- **Approval history** shows who approved each tool call and whether the tool's level changed between decision and execution.
- **Run progress** shows exit codes and the stderr tail.
- The **file card** shows the content hash, version, and source run.
- **Action receipts** show what a connected app reported.

If a receipt says the outcome is unknown, treat it as unknown. Check the external system directly before deciding whether to compensate.

## Rollback by stage

| Where the change got to | How to undo it | Reversible? |
| --- | --- | --- |
| Proposed, not approved | Reject the approval | Yes, nothing ran |
| Ran, not published | Do not approve publication; request a revision or start over | Yes |
| File deliverable captured | Use an earlier version or request a revision | Yes, within Shiba |
| Pull request open | Close the pull request on GitHub | Yes, but the branch exists |
| Pull request merged | Revert through your normal Git process | Usually, with care |
| Memory changed | **Undo latest change** in the employee's Memory view | Yes, if nothing newer conflicts |
| Tool level changed | **Undo level change** within ten minutes, or set it back manually | Yes |
| External action taken | Compensate in the external system | Often not |

The sections below go through each one.

### Before publication

This is the stage Shiba is designed around. A coding run's changes are captured but not pushed until someone approves the separate publication step. If the diff is wrong, do not approve publication. Reply in the thread with a specific correction, or start a new task with a better brief. Nothing has left Shiba.

The same applies to documents. A captured file does not become a sent message or a published page on its own. If you saved a review on a file card, choose **Request revision** and **Create revision approval** to produce a new version; that revision needs its own approval.

### File deliverables

Where available, **Version history** on a file card lets you download earlier captured versions from the same task. Use the earlier version and record a revision request on the current one. Remember that artifact ZIP links can be downloaded by anyone with the complete link until they expire after seven days, and expiry does not delete copies already downloaded. If a bad file was shared that way, rolling back inside Shiba does not recall it.

### An open pull request

If a pull request was published and you do not want it, close it on GitHub. Closing does not delete the branch; delete it separately if your team's process calls for that. Publishing does not merge anything, and a merge in Shiba needs its own approval. So an open pull request is still a proposal.

### A merged pull request

Once merged, the change is part of your repository history, and you undo it the same way you would undo any merged change: a revert commit through your normal review process. GitHub's revert button on the merged pull request is one way to start.

You can also ask an AI employee to prepare the revert as a new repository task. That is an ordinary task: it needs approval to run, and publishing the revert needs its own approval. For a simple revert, doing it yourself is often faster. An employee is more useful when the revert conflicts with later changes and needs to be resolved carefully.

Check what the reverted change touched outside the code. Migrations, configuration in other systems, and data written while the change was live are not undone by a Git revert.

### Employee memory

If an employee learned something wrong, open its **Memory** view and use **Undo latest change** to reverse the newest create, update, or delete. Undo is conflict-checked: if the memory changed again after that entry, Shiba refuses rather than overwriting newer work. If the wrong fact came from a reference source you supplied, use **Edit** on that source to correct it, or **Delete** to forget it for future retrieval. Existing approved snapshots are not rewritten. The [context and memory guide](/docs/context-and-memory/) covers the details.

### Tool settings

Changing a tool's level returns a receipt with an **Undo level change** action that restores the previous level for up to ten minutes. After that, set the level back manually. Neither recalls a call that already ran. The [approvals guide](/docs/approval-gates/) describes the levels.

### External actions

This is the stage with no undo button. If an employee sent an email, posted a message, or changed a record in a connected app, Shiba can tell you what it did through the receipt, but it cannot reverse the effect. You will need a compensating action: a correction email, an edited or deleted post, a restored record. If you ask an employee to do that, the compensating action needs its own approval like any other.

This is why sends, posts, and connected-app writes default to **Ask** and some cannot be set to Auto at all. The approval is your last cheap rollback point. [Tool calling in AI agents, and how to govern it](/blog/governing-tool-calls/) covers how to set those levels.

## For operators: rolling back Shiba itself

Sometimes the problem is not a single change but a bad deployment of Shiba. Operators can return the Worker to its previous version. Run this from the repository root:

```sh
npx wrangler rollback -c apps/backend/wrangler.jsonc
```

The [deployment guide](/docs/deployment/) is clear about the limits: rolling back code does not roll back Durable Object data, and it does not undo repository branches or pull requests. Preserve the prior revision and lockfile before updates so a rollback is possible.

## After the rollback

Once the immediate problem is fixed, look at why it got through.

- **Was the brief too vague?** A tighter brief produces a tighter approval card. See [how to write a brief for an AI employee](/blog/write-a-brief-for-an-ai-employee/).
- **Was a tool on Auto that should be on Ask?**
- **Did someone approve without reading?** If approvals have become routine, make them smaller and more specific.
- **Did the automation need a test run first?** **Start test run**, in **Work → Routines**, runs a routine once with every write refused.

Then turn the tool or automation back on, if you still want it.

## When this is not enough

Shiba keeps bad changes inside reversible stages for as long as it can, but it cannot make an irreversible action reversible. If your work involves actions that cannot be compensated, such as payments or messages to large audiences, keep those out of AI employee workflows or behind a human who performs the final step manually.

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), run a small repository task with **Create pull request** on, and practise declining the publication approval so you know where that step is before you need it. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. To run your own installation, start with the [self-hosting guide](/docs/self-hosting/).
