---
title: AI employees
description: Create an AI employee for a job you repeat. Set its role, instructions and access, then chat with it and follow its work from one page.
---

An AI employee is a saved profile for a job you want help with. It brings its name, instructions, model and task settings to every conversation. Use this page to create one, give it work and control what it can use.

Open **Employees** in the dashboard to manage your employees. Not sure which job to give one first? See [jobs you can start with](/docs/jobs/).

**Personal and team workspaces differ.** **Turn into task** and **Tool policy** work only in your personal workspace today. In a team workspace, you ask for work in a [group chat](/docs/collaboration/#ask-an-employee-for-work), and an owner or admin gives access to apps.

## Choose a role

Start from the outcome you need:

| Employee | A good first task |
| --- | --- |
| Marketing | Draft a launch brief and three announcement options from product notes. |
| Sales | Prepare an account brief or an outreach draft from information you supply. |
| Research | Answer one question, cite the evidence, and list what is still uncertain. |
| Operations | Turn a process into a checklist or a handoff. |
| Product or Design | Write a specification, a user flow or interface copy to review. |
| Engineering | Fix one bug and add a test for it. |
| QA | Prepare a test plan and report which checks actually ran. |
| Finance | Draft a budget or a performance summary from figures you supply. |

GTM, HR and Support roles are also available. A role describes a responsibility. It connects no accounts, grants no tools, and does not promise that a task will succeed.

## Create an employee

1. Open **Employees** and select **Hire employee**. To start from a ready-made profile, open the **Templates** tab instead.
2. Enter a **Name** and choose a **Role**. **Use a role template** fills in the instructions for you to edit.
3. Write the **Instructions**: its responsibilities, the sources it must use, and what it must leave for your review.
4. Open **Advanced settings** if you want to change the model, the files or the repository. You can leave them as they are.
5. Check the summary and select **Create employee**.

Shiba opens the first conversation. No task runs, and the employee has no tool access yet.

For example, instructions for a marketing employee:

> Turn approved product notes into clear launch drafts for solo developers. Cite factual claims, label assumptions, and flag missing evidence. Keep campaigns and outreach as drafts unless a specific action is approved.

### Settings you can change

| Setting | What it does |
| --- | --- |
| **Response style** | **Workspace default** follows the [workspace behaviour](/docs/workspace-behaviour/). You can also choose Direct, Balanced or Friendly. |
| **Model connection** | The connected AI account that the employee uses. |
| **Slug** | A short, unique name of up to 48 letters, numbers or hyphens. Shiba makes one from the name. You cannot change it later. It cannot look like an employee ID (`cag-` and 24 hexadecimal characters). |
| **Required deliverables** | Up to 8 files you expect back, one path per line. Shiba checks that they exist and have the right format. It does not check their quality. |
| **Default repository** | The GitHub repository to use for code work. Optional. |

Workspace instructions apply to every employee. If they conflict with the employee's own instructions, the employee's own instructions win.

## Give it a task or a goal

- **For an answer,** select **Chat** and ask. An answer needs no approval card.
- **For a task,** select **Chat** in your personal workspace, describe the outcome, and select **Turn into task**. [Give your first task](/docs/getting-started/) shows each step.
- **For an outcome with a plan,** open the **Goals** section on the employee's page. Read [Employee goals](/docs/employee-goals/) first, because only some roles can run a goal.

Read the exact request before you approve a task or a goal. Instructions guide the work. They never replace your approval or give access to an app.

## Give it the right access

These are separate choices:

- A **model connection** powers the employee.
- An **app connection** links one account, such as a project tracker.
- **Tool policy** sets which tools an employee in your personal workspace can use. Open **Tools** on its page and select **Manage in Tool policy**.
- **Access** sets who can use an employee in a team workspace. Open **Access** on its page.

Connect only what the job needs. Check the account and the resources that you share. In a team workspace, an owner or admin gives an employee access to a shared app account. [Connections and tools](/docs/connections/#connect-an-app-in-a-team-workspace) has the steps.

A template cannot send campaigns, update customer records or make payments by itself. See [Connections](/docs/connections/).

## Use the employee's page

Select the employee's name or **Open** on its card. The page has six sections. In a team workspace it has one more, **Chat**:

| Section | What it shows |
| --- | --- |
| **Profile** | Instructions, model, repository, reporting and ownership. |
| **Work** | Recent threads, recent work and runs. In a team workspace, also its task queue. |
| **Goals** | Outcomes, plans and linked approvals. |
| **Tools** | The tools it can use. |
| **Slack** | Where people reach it in Slack. See [Put an employee in Slack](/docs/slack-employees/). |
| **Access** | Who can use it, and whose authority it acts with. |
| **Chat** | Your private chat with it, in a team workspace. See [Chat with an employee](/docs/team-workspaces/#chat-with-an-employee). |

**Chat**, **Edit profile** and **Edit avatar** are at the top. To continue earlier work, open **Work** and choose a thread. Start a new conversation for unrelated work.

### Share the page

Each section has its own address. Copy it from your browser to share it. The link opens only for people who can already see that employee in the same workspace. A link never gives access.

### Read the status

| Status | Meaning |
| --- | --- |
| **Working** | Work is in progress. |
| **Needs you** | A conversation or a shared task waits for you. |
| **No active work** | Nothing is in progress. It also shows when the employee was last active. |
| **Status unavailable** | Shiba could not read the status. |

In your personal workspace, the status comes from the employee's conversations. In a team workspace, it comes from shared tasks. It does not say that the employee is available.

### Read the reporting line

**Reporting** shows the employee's manager and direct reports. If the manager is archived, removed or hidden from you, it shows **Manager unavailable**. Reporting lines are labels. They give no access, credentials or approval.

## Edit, archive or delete

Open the menu on the employee's card.

- **Edit employee** changes the profile. You can also use **Edit profile** on its page.
- **Archive employee** takes it out of use and keeps its conversation history. Find it in the **Archived** tab, then select **Restore**.
- **Delete employee** removes it.

**Warning:** You cannot undo a delete. Archive the employee if you might need it again.

In a team workspace, you need manage access to that employee for these actions.

## What employees share with each other

An employee can ask another employee in the same workspace a question. This is on by default. You can set it to **Ask** or **Off** for each employee in your personal workspace, in **Tool policy**.

- The other employee gets the question and the context that the first employee writes. It does not get the rest of your private chat.
- It gets no extra access. It can use only tools that the first employee already has.
- A question never starts a run.

[Let employees ask each other](/docs/team-workspaces/#let-employees-ask-each-other) explains the levels.

To work with people and several employees in one conversation, use a [group chat](/docs/collaboration/). An employee answers there when you mention it. Everyone in the chat can read the answer.

## Related

- [Give your first task](/docs/getting-started/): go from a brief to a file you can check.
- [Employee templates](/docs/templates/): start from a ready-made profile.
- [Skills](/docs/skills/): reuse one method across employees.
- [Review and sign off work](/docs/work-review/): give shared tasks an owner and a reviewer.
