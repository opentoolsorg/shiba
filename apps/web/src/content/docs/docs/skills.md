---
title: Skills
description: Give your AI employees reusable instructions for writing, research and review, and attach a reviewed version to a run you approve.
---

A skill is a set of instructions that your AI employees can use again and again. Use one for a writing guide, a research method, a review checklist or a testing rule.

For example:

> Use claims supported by the product notes. Cite the source for each claim, label assumptions, and list any missing evidence. Keep the output as a draft for review.

A skill only guides the work. It does not connect an account, install a tool or approve an action.

To install ready-made skills or upload a `SKILL.md` file, use the [skills marketplace](/docs/skills-marketplace/). For instructions that belong to one role, edit the [AI employee](/docs/employees/).

## Choose the kind of skill

| Kind | When employees use it | What must happen first |
| --- | --- | --- |
| **For all work** | During **Work**, when an employee finds it useful for the task | Someone enables it. |
| **For one task** | In one run, when you add it to the task | Its owner reviews and activates it, and you approve the run. |

## Reuse instructions during work

1. Open **Skills**, and select **For all work**.
2. Choose **New skill**.
3. Add a clear name, a description and the instructions. Then save.
4. Read the instructions again, and enable the skill. A new team skill starts disabled.

Employees can find and read enabled skills during **Work**, including tasks that use connected apps. They cannot use a disabled or archived skill.

A **Personal** skill belongs to your account. A **Workspace** skill is shared with the people in the workspace. In a team workspace, only an owner or admin can create or change one. Do not put private information in a shared skill.

## Attach a reviewed version to a run

Use a skill of the kind **For one task** when an approval must record the exact instructions.

1. Open **Skills**, and select **For one task**.
2. Choose **New skill** and save a draft, or add a template as a draft.
3. Read the instructions and choose **Mark reviewed**.
4. Choose **Activate reviewed version**.
5. In the task composer, open the **+** menu, choose **Skills**, and select the skills.
6. Check the instructions with the rest of the task before you approve the run.

You can attach up to five skills. The task and its skills can have at most 4,000 characters together. If they are longer, shorten the task or remove a skill.

Each edit creates a new version. The active version stays in use until you review and activate the new one. A source link only records where the instructions came from. Shiba does not open it.

### Who can activate a skill

In a team workspace, a member can save and edit private drafts. Only that member can see them. Only an owner or admin can review, activate or disable a skill, and only a skill that they saved. Another admin cannot do it for you.

An active skill is visible to everyone in the workspace.

> **Personal workspaces share skills.** All personal workspaces on one Shiba installation share **Workspace** skills and active skills of the kind **For one task**. Other people who use a personal workspace there can read and use them. Do not put private information in one.

## Save a completed run as a draft

You can turn a finished run into a skill:

1. On the completed run, choose **Save as skill**.
2. Check the actions, the placeholders and the instructions in the preview.
3. Choose **Save draft to library**.
4. Review and activate the draft before you attach it to a run.

Shiba removes passwords, cookies, tokens and other sensitive values. It replaces personal values with placeholders that you fill in for the next run. Still read the draft before you save it.

The saved skill is a template. When you attach it, the new run needs its own approval.

## Find and manage saved skills

Skills are saved to your signed-in account or selected workspace. If you cannot find one, check the account, the workspace and the kind of skill. Then check whether it is disabled or archived.

Your browser can still hold skills from an old version of Shiba. **Skills → For one task** then shows **Import legacy skills as drafts**. The import keeps the old copies and creates drafts for review.

Disable a skill when employees must stop using it. This does not cancel a run that already started, so check the task as well.

## Related

- [Skills marketplace](/docs/skills-marketplace/)
- [AI employees](/docs/employees/)
- [Approvals](/docs/approval-gates/)
