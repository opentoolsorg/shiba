---
title: AI employees
description: Give each AI employee a role, instructions, and a clear definition of good work.
---

An AI employee is a reusable profile for a job you want help with. It brings a name, instructions, model connection, and task defaults into a conversation. You provide the goal and review the work.

Open **Agents** in the dashboard to manage your employees. Some buttons and forms still call them “bots.”

## Start with a role

Choose a role for the outcome you need:

| Employee | A good first assignment |
| --- | --- |
| Marketing | Draft a launch brief and three announcement options from product notes. |
| Sales | Prepare an account brief or outreach draft from supplied information. |
| Research | Answer one question, cite the evidence, and list what remains uncertain. |
| Operations | Turn a process into a checklist or handoff. |
| Product and design | Write a specification, user flow, or interface copy for review. |
| Engineering | Fix a specific bug and add a relevant test. |
| QA | Prepare a test plan and report which checks were actually run. |
| Finance | Draft a budget or performance summary from figures you provide. |

Use an available [employee template](/docs/templates/) or write custom instructions. Role names describe responsibilities; they do not connect accounts, grant tools, or guarantee that a task can be completed.

## Create your employee

1. Open **Agents** and choose a role or start with your own instructions.
2. Give it a name and unique slug, the short identifier used by Shiba. A slug cannot look like an employee ID (`cag-` followed by 24 hexadecimal characters).
3. Describe its responsibilities, source requirements, and what it should leave for your review.
4. Choose an available **Model connection** and review the run settings. A default GitHub repository is optional.
5. Check **Required deliverables**, the files you expect returned, then select **Create bot**.

For example, a marketing employee's instructions could be:

> Turn approved product notes into clear launch drafts for solo developers. Cite factual claims, label assumptions, and flag missing evidence. Keep campaigns and outreach as drafts unless a specific action is approved.

Leave **Response style** on **Workspace default** to follow the workspace's [behaviour settings](/docs/workspace-behaviour/), or choose Direct, Balanced or Friendly for this employee. Workspace instructions apply to every employee and rank below the employee's own instructions.

Use **Edit bot** to change the profile later. Use [skills](/docs/skills/) for a checklist or writing guide you want to reuse across employees.

## Give it a task or goal

Select **Launch bot** and describe the outcome for a conversation-led task. Choose an artifact workspace for files without a repository, a repository for codebase work, or employee tools and supplied context when the needed app permissions are available.

For outcome-owned work, open the employee's **Goals** section and record the outcome, required files, materials, success criteria, and first plan. A ready workspace-file goal can request approval-backed execution in personal and team workspaces. Team execution creates a dedicated shared-room handoff; you still approve the exact frozen input before work starts. Read [Employee goals](/docs/employee-goals/) before relying on that flow.

Review the exact request before approving a workspace run. The employee's instructions guide its work; they never replace your approval or grant access to an app.

## Give it the right access

A model connection powers the employee. An app connection provides access to a particular account. **Tool policy** controls what that employee may use. These are separate choices.

Connect only what the job needs, check the account and resources being shared, and review any required actions. A template cannot automatically send campaigns, update customer records, or make payments. See [Connections and tools](/docs/connections/).

## Keep related work together

Return to an employee's card and open a conversation under **Threads started with this bot**. Continue there for revisions, or launch a new thread for unrelated work.

Each employee has one page with its own address. Select the employee's name or **Open** on its card, then copy the link from your browser to return later or share it with a teammate. The page has five sections, each with its own address: **Profile** (role, instructions, model, repository, reporting and ownership), **Work** (threads, queued team work, recent runs), **Goals**, **Tools** and **Access**. **Chat**, **Edit profile** and **Edit avatar** sit at the top of the page. **Edit profile** opens the form without losing the page: after you save or cancel you land back on the same employee and the same section, and Back from the form returns to the page. The link opens only for people who can already see that employee in the same workspace; anyone else sees that the employee is unavailable. An archived employee opens read-only, and a manager can restore it from the page. Each card and the page header show a status: **Working**, **Needs you** (a conversation or shared task waiting for approval), or **No active work** with when the employee was last active. In your personal workspace the status comes from the employee's conversations; in a team workspace it comes from the workspace's shared tasks. It says what is in progress, not whether the employee is available, and shows **Status unavailable** when the source cannot be read. **Profile** shows the full instructions with the version and when it was last updated; people who can edit the employee get an **Edit instructions** button. A link never grants access.

On the roster, use **All departments** alongside search and the role filter. In **Profile**, **Reporting** links to the employee's manager and direct reports when you can see them in the current workspace. A person appears by their directory name with their verified email beside it, so a look-alike name cannot stand in for someone else. If a saved employee manager is archived, removed, or not visible to you, the row reads **Manager unavailable**. **Ownership** shows which workspace the employee belongs to and explains who can manage it. Reporting lines grant no access, credentials, or approval.

An empty personal workspace says so: the roster and an employee link both carry a dismissible notice that the workspace has no employees yet, that you can hire one here, and that access to a shared workspace comes from the **Team** members view. Dismissing it hides it for the rest of the browser session.

A shared task in a team workspace offers **Open employee page**, which opens the task's owner with a **Task brief** card so you can start a private conversation from it. See [Review and sign off work](/docs/work-review/).

Multiple employee profiles do not automatically share private conversations or act as an unattended team. Use the sharing controls available in your workspace and check the audience before sharing context.

Next: [Set an employee goal](/docs/employee-goals/), [give your first task](/docs/getting-started/), or [review threads and results](/docs/dashboard/).
