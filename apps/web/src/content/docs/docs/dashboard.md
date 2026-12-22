---
title: Threads and results
description: Start a thread, send an AI employee a clear brief, follow its steps, and check the files and changes it returns before you use them.
---

A thread holds one piece of work: your brief, the employee's progress, the approvals and the results. Use this page to start a thread, follow the work and check what comes back.

This page describes your personal workspace. **Turn into task**, the work targets and the **Approvals** page are not available while a team workspace is selected. In a team, [chat with an employee](/docs/team-workspaces/#chat-with-an-employee) or [ask for work from a room](/docs/collaboration/#ask-an-employee-for-work).

To start, open **Employees** and select an employee to chat with. The employee uses its saved instructions. To create one first, see [Employees](/docs/employees/).

## Choose the kind of work

A new thread opens in Chat. Chat is for questions and drafts. Work is for tasks that need tools, files or a repository.

- To move from Chat to Work, write your request and select **Turn into task**. Nothing runs until you review and approve it.
- To return, select **Back to chat**.

### Add tools to a Chat message

Select **Add to message** (the plus button) to change what Chat can use:

| Option | What it does | How long it stays on |
| --- | --- | --- |
| **Web** | Searches the public web. | Until you turn it off. |
| **Knowledge** | Searches your files and notes. | Until you turn it off. |
| **Browser** | Lets Chat use the browser. A saved sign-in still needs your approval. | Until you turn it off. |
| **Create one output** | Makes one image, video, report, page, spreadsheet, slide deck, Word document or chart. | One message only. |

An employee's own chat does not have these options yet. For the outputs that Chat can make, see [Create images, videos and documents](/docs/media-generation/).

### Write while Chat answers

You can write the next message before the answer ends. Press **Enter** to queue it.

- Queued messages show above the message box and send one at a time, in order.
- You can edit or remove a message before it sends.
- If you select **Stop**, the queue pauses until you send another message.
- A queued message approves nothing. Work inside it still needs your approval.

An employee's own chat does not have a queue. Wait for the answer, then send the next message.

### Choose a work target

In Work, **Work target** sets where the task runs and what it can produce:

| Work target | Use it for |
| --- | --- |
| **Artifact workspace** | Create documents and files that you can review. No GitHub repository is needed. |
| **Repository task** | Change code in an existing GitHub repository and branch. |
| **Employee tools and supplied context** | Use a linked brief, or the app tools that you granted to the employee. No repository is needed. |

Before you send, check the model, the account and where the task runs. Cloud work needs a sandbox that is set up. Local work needs a paired computer. The tools that you see depend on the employee and on your installation.

## Send a useful brief

1. Say what result you want and who it is for.
2. Name the sources to use.
3. Say how you will judge the result.
4. Add [skills](/docs/skills/) or [project context](/docs/context-and-memory/) if they help.
5. Keep the request small enough to review.

Then read the approval card before work begins. Check the target, the task, the output files and the publishing choice. Connected apps have their own permissions and approvals. An app that you select gets no access from that choice.

## Follow the steps

Steps show one at a time while the employee works. When the run ends, they fold into one row above the answer:

- **Worked for 7s** shows when you watched the run in this browser tab.
- **Worked through 12 steps** shows after a reload, or when you did not watch the run.
- A red note shows a problem, for example **deploy_preview failed** or **2 steps failed**.

Select the row to see each step, its status and its **Output**. Select it again to fold it. Steps stay open while a run is active or waits for your approval. The final answer and the files that it made always stay in view.

## Find the result

Read the answer first. Then check the panels in the thread: **Run progress**, **Deliverables**, **Pull request** or **Review findings**.

- **Files.** Open the files under **Deliverables**, or select **Download artifacts ZIP** when it shows. Shiba checks that a file exists. It does not check that the content is correct.
- **Repository changes.** Read the list of files and the diff. Look for deleted files, renamed files and test results.
- **App results.** Read what each tool returned and any receipt. Do not assume that an action worked.

**Warning:** Anyone with the complete ZIP link can download the archive. Share it only with people who may see every file in it. The link expires after seven days, so download the files that you need before then.

[Files and revisions](/docs/artifacts/) explains the size limits, versions and how to ask for changes to a file.

## Review, then decide

A completed status does not mean that the work is correct.

1. Check facts against the sources.
2. Open the changed files.
3. See which tests passed, which failed and which did not run.
4. Reply in the same thread with a specific correction. Start a new thread for other work.

If you asked for a pull request, Shiba does not publish it at once. It asks for a separate publication approval after the changes are complete. See [Pull request review](/docs/review/).

## Cancel or clear

To stop work, select **Cancel run** in **Run progress**. A run can take time to stop. Check its status before you start a replacement.

**Warning:** **Clear conversation** erases the messages in the thread and deletes its saved run records. It does not stop a run that is active. Cancel active work and download the files that you need first.

Shiba asks you to confirm before it clears. Read the message that follows. It tells you if the run records could not be cleared. In an employee's own chat, the button is **Clear chat**.

## Related

<span id="execution-settings"></span>
<span id="reasoning-effort"></span>
<span id="repo-setup"></span>
<span id="environment-variables"></span>

- [Task settings](/docs/task-settings/): set the effort level, setup script and test values.
- [Approvals](/docs/approval-gates/): see what each approval allows.
- [Remote access](/docs/remote-access/): run work on your own computer.
- [Common questions](/docs/troubleshooting/): find out why a task waits or a file is missing.
