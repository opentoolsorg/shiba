---
title: Give your first task
description: Ask an AI employee for one useful draft, approve the work before it runs, and check the file. If you are in a team, start with a chat or a job.
---

This guide takes you from a short brief to a file that you can check. The example is a launch brief. You do not need a GitHub repository.

## Before you start

You need a Shiba workspace. There are two ways to get one:

- **Use the hosted app.** Hosted access is by invitation. Open [app.tryshiba.dev](https://app.tryshiba.dev/) and select **Ask for access**. If your request is accepted, an invitation comes by email. Its link works for 24 hours.
- **Run Shiba yourself.** See [Self-hosting](/docs/self-hosting/).

Then choose your path:

| You | Start here |
| --- | --- |
| Joined by invitation, on the hosted app or in a team | [Start in a team](#start-in-a-team) |
| Run Shiba yourself | [Run a task in your personal workspace](#run-a-task-in-your-personal-workspace) |

An account that joined by invitation cannot run tasks today. It can chat with employees and use Jobs. [Permissions](/docs/permissions/#what-an-invited-account-cannot-do) has the full list.

## Start in a team

A team workspace opens on **Home**. An owner or admin must connect the company's AI key first. See [Work with your team](/docs/team-workspaces/#chat-with-an-employee).

1. **Chat with an employee.** Open **Employees** and select an employee. Only you can see this chat.
2. **Try a job.** Open **Employees**, then **Jobs**. Paste a call to get a recap and an email draft, or ask a question about a CSV file. See [Jobs](/docs/jobs/).
3. **Ask in a group chat.** Open **Chats**, then **Group chats**. Mention an employee with `@`, and it answers in the thread. The employee must be in the room.

Chat answers and jobs need no approval card, because they start no run. A team chat has no **Turn into task** button.

For files or code in a team, a person sends a request from a room and approves it. See [Ask an employee for work](/docs/collaboration/#ask-an-employee-for-work).

## Run a task in your personal workspace

**Turn into task** works in your personal workspace only. If you belong to a team, Shiba opens your last team first. So open the workspace menu and select **Personal workspace** before you start.

New to the workspace? Open the account menu and select **Get started** for the guided setup.

### 1. Choose an employee

1. Open **Employees**.
2. Select the employee you want. In a team workspace, its chat opens. In your personal workspace, select **Chat**. The chat uses the saved instructions of the employee.

If the list is empty, select **Hire employee**. [AI employees](/docs/employees/) explains the form.

### 2. Write a clear brief

Say what result you want, who it is for, and what the limits are. For example:

> Draft a one-page launch brief for solo developers. Use the product notes below. Separate facts from assumptions, and suggest three announcement options. Save the draft in out/launch-brief.md. Do not publish or send anything.

Add your product notes to the message. Ask the employee to tell you what is missing, and to invent nothing.

**Warning:** Never put passwords, API keys or account tokens in a brief.

### 3. Choose a place for the output

1. Select **Turn into task**. Nothing runs yet.
2. In **Work target**, choose **Artifact workspace**. It makes files without a GitHub repository.
3. Give the workspace a name, such as "Product launch".
4. Leave **Output files** empty for a simple cloud task. Shiba collects the files in `out/` as one download.

If the task runs on your own computer, list the files you want in **Output files**. Also check that the computer is connected.

For work on existing code, choose **Repository task**, then the repository and branch. Leave **Create pull request** off for your first task.

### 4. Approve the request

Send the task, then read the approval card. Check the task, the work target, the model, the output files and any publishing choice.

- If it is right, select **Approve**. The work starts.
- If it is wrong, select **Reject**, change the brief, and send it again. You cannot undo a rejection.

A message or a new employee never approves a task run.

### 5. Review the result

Open the returned files or the download. Check the facts, the missing information and any tests the employee reports. A completed task still needs your review.

To change something, ask for a specific revision in the same thread. A named file also has a card where you can save a review and approve a revision. See [Files and revisions](/docs/artifacts/).

A pull request needs a separate publication approval after the changes are ready. Your first approval does not publish them.

## Related

- [Jobs](/docs/jobs/): get a first result from a call, a CSV file or a brief.
- [AI employees](/docs/employees/): change a role or make a new employee.
- [Threads and results](/docs/dashboard/): follow the work and find what it made.
- [Approvals](/docs/approval-gates/): see what each approval allows.
- [Connections](/docs/connections/): give an employee the apps its job needs.
