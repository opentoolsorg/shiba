---
title: Threads and results
description: Keep each employee's brief, progress, decisions, and outputs in one conversation.
---

A thread is the home for a task and its follow-ups. Start one from the dashboard or select **Launch bot** from [Agents](/docs/employees/) to use an employee's saved instructions.

## Choose the kind of work

Use **Work** mode when you want the employee to use task tools. **Chat** mode is for conversation without task tools. In Chat you can switch on **Web** or **Knowledge** lookups for one message, or pick one thing to **Create** (an image, a video, a report, a web page, a spreadsheet, a slide deck, a Word document, or a chart); see [Images, videos, reports, pages, office files, and Outputs](/docs/media-generation/).

While a Chat response is still streaming you can keep typing: pressing **Enter** queues the follow-up instead of interrupting the answer. Queued messages appear above the composer in order, send one at a time when the response finishes, and can be edited back into the composer or removed before they send. Stopping a response pauses the queue until you send another message. A queued follow-up is an ordinary chat turn — any work inside it still needs your approval.

The work target determines what the task can do:

| Work target | Use it for |
| --- | --- |
| **Artifact workspace** | Create reviewable documents and files without GitHub. |
| **Repository task** | Work in an existing GitHub repository and branch. |
| **Employee tools and supplied context** | Work from a linked brief or app resources explicitly granted to the employee, without a repository. |

Check the selected model, account, and runtime. Cloud work needs a configured runtime; local work needs a compatible paired computer. Available tools depend on the employee and your installation.

## Send a useful brief

State the outcome, audience, sources, and how you will judge the result. Add relevant [skills](/docs/skills/), choose reusable [project context](/docs/context-and-memory/) when useful, and keep the request small enough to review.

For workspace runs, read the approval card before work begins. Check the target, task, output files, and publishing choice. Connected app work follows its separate tool permissions and action approvals; selecting it does not grant access.

## Follow the steps

While a run streams, its steps appear one at a time. When the run finishes, the steps fold into a single row above the answer:

- The row reads **Worked for 7s** when you watched that run stream in this browser tab. After a reload, or for a run you did not watch, it reads **Worked through 12 steps**.
- A red note names the first problem, for example **· deploy_preview failed**.
- Select the row to expand the steps. Each step shows its status and an **Output** disclosure, and a second click folds the row again.

A run that is still streaming, a run waiting on an approval, and an answer with no steps never fold. Generated deliverables and the final answer always stay outside the folded row. The fold is a view, not a record: the open and closed state is not saved.

## Find the result

Read the response and any **Run progress**, **Deliverables**, **Pull request**, or **Review findings** panels shown in the thread.

- **Artifacts** are the files a task produced. Open the captured deliverables or **Download artifacts ZIP** when available. A download or file-presence check does not verify the content's accuracy.
- **Repository changes** appear as files and a diff. Check deletions, renamed files, and reported tests.
- **App results** depend on the permitted tools used. Read their results and any action receipts rather than assuming a requested action succeeded.

Artifact ZIP links expire after seven days, and anyone with the complete link can download the archive. Share them only with intended recipients. Download useful work while the link is available, and read any missing-file, size-limit, or expiry notice. The [Files and revisions guide](/docs/artifacts/) explains output limits, version history, and how saved feedback becomes a separate revision approval.

## Review, then decide

Check facts and sources, read the changed files, and distinguish passed checks from failed or unrun checks. A completed status is not a guarantee of correctness.

Reply in the same thread with a specific correction. Start another thread for unrelated work. Requesting a pull request does not publish it immediately: Shiba asks for a separate publication approval of the completed changes. See [Pull request review](/docs/review/).

## Cancel or clear

Cancel from the task's controls when you want work to stop. Check its status before starting replacement work; cancellation may take time.

**Clear conversation** asks for confirmation. Cancel active work first: clearing a conversation does not stop it. If Shiba reports a partial clear, refresh and check what remains.

## More task options

<span id="execution-settings"></span>
<span id="reasoning-effort"></span>
<span id="repo-setup"></span>
<span id="environment-variables"></span>

For effort levels, setup scripts, and test environment values, see [Task settings](/docs/task-settings/). For your own computer, see [Remote access](/docs/remote-access/). If something is missing, start with [Common questions](/docs/troubleshooting/).
