---
title: Skills
description: Give your AI employees reusable instructions for writing, research, review, and other repeatable work.
---

A skill is a reusable set of instructions. Use one for a writing guide, research method, review checklist, or testing convention that several tasks need.

For example:

> Use claims supported by the product notes. Cite the source for each claim, label assumptions, and list any missing evidence. Keep the output as a draft for review.

Skills guide an employee's work. They do not connect accounts, install tools, or approve actions.

To install ready-made skills or upload your own `SKILL.md` files, use the [skills marketplace](/docs/skills-marketplace/).

## Reuse instructions during work

Open **Skills** and choose **New Skill**. In a team workspace, select **Team instruction skills** first; creating or managing shared instructions requires an owner or admin role. Give the skill a clear name and review its instructions before enabling it.

Enabled instruction skills can be discovered and read during **Work**, including connected app tasks. Disabled and archived skills are unavailable to employees.

Check the selected scope: personal skills belong to your account; workspace skills are shared with workspace members. Do not put private personal context into a shared skill.

## Attach a reviewed version to a run

Use **Run-attached skills** when a repository or artifact task needs a specific set of instructions captured with its approval.

1. Save a new draft or install a template as a draft.
2. Read the instructions and choose **Mark reviewed**. In a team workspace, these controls are available only to an owner or admin who also owns the skill; another admin cannot review or activate it. If the controls are unavailable, ask the skill's owner.
3. Choose **Activate reviewed version** as a separate step.
4. In the task composer's **+** menu, choose **Skills** and select the active skills you need.
5. Check the selected instructions with the rest of the task before approving the run.

In a team workspace, a member can save and edit private run-attached drafts. Only that member can see them. A member cannot review, activate, disable, or publish skills, and cannot change workspace instruction skills; those steps need an owner or admin role.

Editing creates a new version that needs review and activation again. A source URL records where instructions came from; it does not install a tool or grant access to that source.

## Save a completed run as a draft

On a completed run, choose **Save as skill** to compile the retained tool and browser steps into a preview. Check the actions, placeholders, and instructions before saving. The saved skill starts as a draft and still needs review and activation before it can be attached.

The compiler removes credential-shaped values, cookies, tokens, and sensitive fields. User-specific values become placeholders that must be supplied fresh for the next run. A recorded skill is only a template: attaching it queues a new run, and that run still needs its own human approval before anything executes.

## Find and manage saved skills

Current skills are saved to your signed-in account or selected workspace, rather than only to this browser. If a skill is missing, check the account, workspace, skill type, and whether it is disabled or archived.

Older browser-local skills may appear in **Run-attached skills** with **Import legacy skills as drafts**. Importing keeps the old local records and creates drafts that still need review and activation.

Disable a skill when it should no longer be used. Do not treat that as cancellation of work already running; check the task separately.

For instructions that belong to one role, edit the [AI employee](/docs/employees/) itself.
