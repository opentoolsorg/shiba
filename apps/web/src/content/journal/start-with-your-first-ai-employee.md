---
title: How to start with your first AI employee
description: Pick one AI employee and one small task, check the result in minutes, set a spending limit, and know when Shiba is the wrong tool.
pubDate: 2026-12-03
updatedDate: 2026-12-22
category: guide
summary: A plan for your first AI employee, with good first tasks by role, quick review habits, the costs, and the cases where Shiba does not fit.
---

At the end of this guide you have one AI employee, one finished task and a spending limit. You also know if the next task is worth giving away.

The plan is simple. Pick work that you already know how to judge. Ask for one file. Read it, then decide what to do next.

## Choose your path

| You | What you can do today |
| --- | --- |
| You run Shiba yourself | Run tasks that make files or change code. The steps below are for you. |
| You joined by invitation | Chat with employees and use **Jobs** in a team workspace. You [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. |

If you joined by invitation, start with a job. Open **Employees**, then **Jobs**, and choose **Content**. Give it a brief, and you get a draft to edit. An owner or admin must connect the company's AI key first. [Jobs](/docs/jobs/) lists all four.

The review habits below work for both paths.

## Pick one employee and one task

Start with a role whose output you can check yourself. These first tasks are easy to review:

| Role | A good first task | How you check it |
| --- | --- | --- |
| Marketing | Draft a launch brief and three announcement options from your product notes. | Compare each claim with the notes. |
| Research | Answer one question, cite the evidence and list what is uncertain. | Open two or three of the sources. |
| Operations | Turn a process that you already run into a checklist. | Follow the checklist once. |
| Sales | Prepare an account brief from information that you supply. | Compare it with what you know about the account. |
| Engineering | Fix one bug and add a test for it. | Read the diff and run the test. |

Do not start with a task such as "improve our onboarding". You cannot tell a good answer from one that only sounds good.

A role is a set of instructions. It connects no account and gives no access. [AI employees](/docs/employees/) shows how to create one and what each setting does.

## You do not need GitHub

An **Artifact workspace** makes files without a code repository, such as a Markdown brief or a CSV file.

Here is a first brief that you can copy:

> Use the product notes below to write a one-page launch brief for our support team. Include the customer problem, three benefits, the evidence for each claim, and open questions. Save it as `out/launch-brief.md`. Do not send or publish it.

**Turn into task** works in your **Personal workspace** only. Open that workspace first. Then:

1. Open **Employees** and select **Chat** on the employee.
2. Paste the brief and your notes. Then select **Turn into task**.
3. Choose **Artifact workspace** as the work target.
4. Write `out/launch-brief.md` in **Output files**.
5. Send the task, read the approval card, and approve it.

Nothing runs in the workspace before your yes. [Give your first task](/docs/getting-started/) shows the same path in more detail.

## Keep review short

Review is where you save time or lose it. Three habits help.

**Ask for less.** You read a one-page brief with care. You skim a ten-page brief. If a result is too large to check, split the task.

**Say how you will judge the result.** Put the check in the brief, such as "every number comes from the notes". Then use the same check when the file arrives. [How to write a brief](/blog/write-a-brief-for-an-ai-employee/) has a template.

**Save what you repeat.** If you write the same rule in each brief, move it to the employee's instructions or to a [skill](/docs/skills/).

The label **Captured** means that Shiba saved a complete file. It says nothing about the facts in it. [Checking AI agent output](/blog/checking-ai-agent-output/) has a checklist for that part.

## Know what it costs

Shiba is free, open-source software. You pay for two things: the AI models and the hosting. If another person runs the installation, ask them who pays and how.

No task has a fixed price. The model, the size of the task and the working time change the cost. Planning can also use a model before you approve the run.

Set a limit before your first real week:

1. In your personal workspace, open **Analytics** and find **Spending limits**.
2. Choose **Change**, then set the most to spend for each day, month or run.
3. Choose **Stop it** or **Pause it and ask me first**.

The limit uses the cost that each run reports, plus an estimate for computer time. Some runs report no cost. So the limit is not a full bill, and it does not cap your account with the AI provider. Set a budget there too. [Costs](/docs/costs/) covers limits and credits. [What AI agents cost to run](/blog/ai-agent-costs/) shows how to make an estimate.

## Plan your first week

1. **Day one.** Repeat a task that you finished last month. Compare the employee's file with yours.
2. **Day two.** Correct the instructions. Add the rule that was missing.
3. **Day three.** Give it a current task of the same kind.
4. **Day four.** If the job needs an app, connect one account and test one read.
5. **Day five.** Look at the review time and the cost. Keep the task only if both are lower than doing the work yourself.

For work that repeats, a [routine](/docs/routines-and-reminders/) can ask for a report each week. Each scheduled run still waits for a person to approve it, so plan that minute too.

Add a second employee when the first one has a job that you trust. Employees can ask each other questions, but a question gives no extra access and starts no run. You still decide who does what.

## When Shiba is the wrong fit

- **You want runs with no person in the loop.** Each run in a workspace needs a yes, also when a schedule asks for it.
- **You need proven production use today.** Shiba is in early access. No complete live run is on record yet. [Product status](/docs/product-status/) lists what works and what needs setup.
- **You want tasks with files, and nobody can host Shiba.** An invitation gives you chat and jobs only.
- **You cannot say what a good result is.** Do the task once yourself, and write down how you checked it.

## Next step

Choose one task from last month and write the brief for it. Then follow [Give your first task](/docs/getting-started/).

Hosted access is by invitation. To ask for it, open [the Shiba app](https://app.tryshiba.dev/) and select **Ask for access**. To run tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).
