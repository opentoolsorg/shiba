---
title: Permissions and roles
description: See what each role can do in Shiba, how an AI employee gets access to a tool, and what you must check when access is denied.
---

This page shows who can manage Shiba and what an employee can use. It is for workspace owners and for anyone who gets an "access denied" message.

An employee's job title only describes its work. A "Finance lead" has no bank access, and a "Workspace admin" employee is not an administrator.

## What each role controls

| Role | What it controls | What it does not give |
| --- | --- | --- |
| **Deployment operator** | Setup for the whole installation: model providers, computers, and deployment MCP access. | A way to skip task or publication approvals. |
| **Workspace owner or admin** | Team members, workspace settings, and shared access. | Installation setup, or another person's private credentials. |
| **Workspace member** | Tasks and shared work in the team workspace. | Workspace management. |
| **Room participant** | One team room and the work shared in it. | The private sources behind that work. |
| **Employee profile** | Job instructions, chosen capabilities, and default task settings. | An account of its own, or authority to act alone. |
| **MCP client identity** | The tool scopes granted to one client token. | Every tool or resource in the installation. |

If a control says that it needs a deployment operator, a workspace admin role is not enough. Ask the person who runs the installation.

**With Cloudflare Access, everyone is an operator.** Shiba treats each person that your Access policy admits as a deployment operator. Keep that policy small. With the built-in login, invited people are not operators.

## How an employee gets access to a tool

Shiba checks four layers, and each layer that applies must say yes:

1. **Connection:** is the right account connected, and does it work in this workspace?
2. **Tool policy:** is the tool allowed for this workspace, person, role and employee?
3. **Resource:** does the permission cover this exact project, channel or document?
4. **Approval:** does this action need approval, and does the approved request still match?

A new capability on an employee does not override a narrower rule in another layer. Shiba checks again at each call, so a tool can disappear after a change.

Some reads can run on a permission that you gave earlier. A read permission never allows a write. An approval belongs to one employee version, account and exact request. If any of these change, the action can need a new approval.

## Three decisions that look the same

| Decision | What it allows |
| --- | --- |
| Approve a task | That task can start in its repository or artifact workspace. |
| Approve a file | Nothing runs. It records that you accept the captured file. |
| Approve a publication or an app action | That one action outside Shiba. A pull request uses the captured changes only. |

A schedule, template, skill, room or saved task cannot make these decisions for you. See [Approvals and control](/docs/approval-gates/).

## When access is denied

Read the reason first. Then check these points before you reconnect an account or give more access:

1. Is the right workspace selected, and the right employee?
2. Who owns the connected account, and does it still work?
3. Is the resource that you need in the employee's permission?
4. Is the approval for an older version of the request?

Ask the person who owns that layer to make the smallest change that works. Never paste a password or token into a task. Never share an operator account.

## Related

- [Connections and tools](/docs/connections/): connect an app and give an employee access.
- [Work with your team](/docs/team-workspaces/): invite people and choose their roles.
- [Security](/docs/security/): read the technical limits, if you host Shiba.
