---
title: Employee templates
description: Hire an AI employee from a ready-made role, copy one you already have, or import an agent from another tool and review it first.
sidebar:
  order: 11
---

A template gives you a ready-made role and instructions to adapt. Choose one that matches a real job, such as support triage or a pull request review.

## Hire from a template

1. Open **Agents → All agents** and select the **Templates** tab.
2. Choose a category, or search. **My templates** shows your saved employees.
3. Select **Details** to read the instructions.
4. Select **Hire**. Shiba creates the employee in this workspace.
5. In the **Active** tab, open the employee. Check its instructions, model and expected files before you give it a task.

The new employee has no tool access. **Hire** connects no account, installs no skill and approves no work. The skills and plugins in **Details** are recommendations. The catalog templates are written for Slack threads. Other channels have their own setup.

**Hire** fails if another employee in the workspace already uses the template's slug. For a second copy, find the employee in **My templates** and select **Hire** there.

## Copy or move an employee

| Action | Where | What you get |
| --- | --- | --- |
| **Copy pack** | Any template | The profile and instructions as text. |
| **Export owned bundle** | **My templates** | The profile and up to five active skills as JSON. Only the owner can export it. |
| **Save as new archived employee** | **My templates** | A copy to review and restore later. |

**Warning:** Read the text before you share it. Instructions can hold private information.

To bring a pack or a bundle into a workspace:

1. Switch to the personal or team workspace that you want.
2. Open **Agents → All agents**, select **Import**, and open **Paste import**.
3. Paste the text and read it.
4. Select **Create employee from pack**.

A **pack** creates an active employee at once, with no review step. If its slug is already in use, change `template.id` in the text first. A **bundle** opens a review first, and then creates an archived employee.

Treat imported instructions as untrusted. Check the tools, data and outside actions that they ask for.

<span id="static-agent-package-manifests"></span>

## Import an agent from another tool

Shiba can read an agent definition or a package manifest. It turns the file into an employee for you to review. Both options are in **Agents → All agents**, under **Import**.

| Option | Use it for |
| --- | --- |
| **Import Claude Code, Codex, Cursor, or OpenClaw definition** | Up to 12 source files, such as `CLAUDE.md`. Upload them or paste them. |
| **Import agent package manifest** | A static `plugin.json` from OpenClaw, Hermes, Grok or a ChatGPT-style plugin. You can also paste an `mcp.json`. |

1. Add the files or paste the JSON.
2. Select **Review parsed employee bundle** or **Review translated bundle**.
3. Read the instructions, the warnings and the list of features that Shiba did not import.
4. Tick the review box and select **Import archived employee and draft skills**.
5. Open the **Archived** tab and restore the employee when you are ready.

Nothing is created before step 4. If the review is open for more than 15 minutes, start it again.

### What an import does not do

- It runs no package code, hooks, commands, scripts, installers or stdio MCP servers.
- It imports no secret values. Do not paste any.
- It activates no skills. They stay drafts.
- It installs no schedules. Routines stay as descriptions.
- It gives no tool access. Each tool needs its own approval.

A remote Streamable HTTP MCP server becomes a note in the review, not a connection. To use it, set it up separately. See [MCP](/docs/mcp/).

## Employee templates and skill templates

An employee template sets a role. A [skill template](/docs/skills/) sets a method or a checklist. A skill template for runs starts as a draft. You review it and activate it separately.

## Contribute a template

Template packs for developers are in [`templates/`](https://github.com/opentoolsorg/shiba/tree/main/templates).

1. Add a folder with a lowercase name and hyphens, such as `support-triage`.
2. Add `template.json`. It must match the [schema](https://github.com/opentoolsorg/shiba/blob/main/templates/template.schema.json), and its `id` must be the folder name.
3. Add `INSTRUCTIONS.md` and `getting-started.md`.
4. Add up to three focused `skills/*/SKILL.md` files.
5. Add the pack to `packages/shared/src/agent-templates.ts`.
6. Run the tests.

Keep the description at 220 characters or fewer, and write original instructions.

## Related

- [AI employees](/docs/employees/): change the profile and set its access.
- [Skills](/docs/skills/): add a method that several employees can use.
- [Contributing](/docs/contributing/): set up the project and run the tests.
