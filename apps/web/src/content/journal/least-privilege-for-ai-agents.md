---
title: "Least privilege for AI agents: permissions that hold up"
description: How to grant an AI employee only the access a job needs in Shiba, layer by layer, and which shortcuts quietly widen that access.
pubDate: 2026-12-05
updatedDate: 2026-12-22
category: guide
summary: The four permission layers an action must pass, how to set each one narrowly, and the habits that keep an AI employee's access from creeping.
---

![Nested glass shells around a console core with one beam through aligned gates](/blog/least-privilege-for-ai-agents.webp)

This guide shows how to give an AI employee the smallest set of permissions that still lets it do the job, and how to keep that set small as the employee gets more useful. It walks through the layers every action in Shiba has to pass, the controls for each, and the shortcuts that widen access without anyone noticing.

The sources are [Permissions and roles](/docs/permissions/), [Approvals and control](/docs/approval-gates/), [Connections and tools](/docs/connections/), the [MCP reference](/docs/mcp/), and [Security](/docs/security/).

## Why least privilege is harder with agents

With a human, a permission is bounded by intent and attention. A person with write access to every project rarely edits the wrong one by accident. An agent has neither. If it can reach a resource, a confusing instruction, a misread file, or text injected into something it read can lead it there. So an agent's permissions need to describe what it should do, rather than what it could be trusted with on a good day.

The second difficulty is drift. Every time an employee is blocked, the quickest fix is to grant a little more. After a few months, an employee set up to draft release notes can read the whole tracker and post in every channel.

## A job title is not a permission

Start by separating what an employee is called from what it can do. Calling an employee "Finance lead" does not connect a bank account, and calling it "Workspace admin" does not make it an administrator. Roles and templates describe work. Access comes from separate controls, and those are what you should audit.

## The four layers

For any connected tool, Shiba checks four layers in order, and every applicable one must allow the action:

1. **Connection.** Is the intended account connected and usable in this scope?
2. **Tool policy.** Is the tool allowed for this workspace, person, access role, and employee?
3. **Resource grant.** Does the permission cover the actual project, channel, or document?
4. **Action approval.** Does this operation need approval, and does the approved request still match?

Two properties make this hold up. A broader setting in one layer cannot override a narrower one in another, so adding a capability to an employee does not beat a tighter workspace policy or token scope. And Shiba rechecks policy and connection access when a tool is invoked, so a tool the employee saw earlier is gone the moment you remove it.

## Setting each layer narrowly

### Connections

Connect one account for one purpose. A personal account is not shared with a team workspace automatically, and a workspace connection still needs explicit grants per employee. When a run needs an account that is not connected, it pauses with a connect card and asks for approval of the exact action again after you connect, so there is no reason to pre-connect accounts "just in case."

### Tool policy: Ask, Auto, Off

Each tool of a personal employee has an approval level in **Tool policy**. Team employees do not have Tool policy today, so use the [team workspace controls](/docs/team-workspaces/) for them.

| Level | Behaviour | Use it for |
| --- | --- | --- |
| **Ask** | Every call waits for a person to approve the exact payload. Default for actions that change something. | Writes, sends, anything with an external effect. |
| **Auto** | Runs without a per-call card. Default for most reads. | Reads you have already checked. |
| **Off** | The tool never runs, and the employee no longer sees it. | Anything the job does not need. |

Turning a tool **Off** is the most underused control. An employee that cannot see a tool cannot be talked into using it. Coding run requests, connected-app execution, and sending email allow only **Ask** or **Off**. Opening a web page in the employee's browser is a read, but it starts on **Ask**.

Be deliberate about promotions to **Auto**. Shiba suggests switching a tool to **Auto** when you approve it twice within 14 days, and **Approve and always allow** does it in one click. That is convenient for genuine low-risk reads. For anything else, decline the suggestion. A level change returns a receipt with an undo that lasts ten minutes, though undo does not reverse work that already ran.

The full treatment of these levels is in [governing tool calls](/blog/governing-tool-calls/).

### Resource grants

Grant the resource, not the account. A project-tracker connection should cover the one project the employee needs, even if your account can see fifty. Check a small read before approving a write. Some reads can use explicit standing consent, and a read grant never permits writes.

### Action approvals

An approval is tied to the employee version, the execution context, the account, and the exact arguments. Change any of those and Shiba can require a fresh decision. Pending run approvals expire after 24 hours and cannot be revived as fresh consent. Read the payload on each card; that is the last point where a person sees the action before it happens.

## Machine identities: MCP tokens

External clients that connect to Shiba's `/mcp` gateway use bearer tokens with explicit scopes, such as `runs:read`, `sandbox:exec`, `memory:read`, or `email:draft`. Mint a token per client with only the scopes it uses, and set `--ttl-days` so it expires. Only the token's hash is stored, so a lost token cannot be recovered and you mint a new one. No scope lets a client approve anything: a queued run still waits for a person.

## Credentials stay out of reach

Least privilege also means that the agent's environment does not hold credentials it could misuse. These are the defaults in the Cloudflare sandbox:

- Model provider keys are attached at the egress boundary, and the container holds a dummy key.
- GitHub access is refused by default. Before cloning, the run scopes itself to one repository path. Requests to any other repository, including look-alikes that share a name prefix, get a 403 with no credential attached.
- Outbound traffic is deny-by-default against an allowlist. The npm registry is left off the list on purpose, because a package registry is also an easy way to send data out.

There are exceptions. Environment variables that you add to a run do enter its container, and the code in that run can read them. Use test values there. Runs on your own computer use the sign-in on that computer. The [security page](/docs/security/#where-credentials-stay) lists the exceptions.

The background is in [credentials that never enter the container](/blog/credentials-that-never-enter-the-container/).

## People's roles are layered too

The same separation applies to humans. A deployment operator controls installation-wide setup. A workspace owner or admin manages membership and grants. A room participant sees what was shared in that room and nothing behind it. Becoming a team admin is not a route to deployment administration. When an action is denied, read the reason and ask the person responsible for that layer to make the smallest change, rather than borrowing a broader account.

## A permissions checklist

- [ ] Every tool the employee does not need is **Off**.
- [ ] Writes and sends are on **Ask**.
- [ ] Each connection covers only the specific resources the job uses.
- [ ] MCP tokens have minimal scopes and an expiry.
- [ ] Nobody has pasted a key or password into a task or employee instructions.
- [ ] Environment variables on runs hold test values only.
- [ ] Auto promotions were deliberate, and you have reviewed **Approval history** recently.
- [ ] Old connections and tokens for retired employees are revoked.

## Known limits

Some boundaries are weaker than others, and the docs say so. The optional Antigravity sign-in stores a Google credential inside the container, where repository code can read it. Other sandbox providers may not enforce the network allowlist. An installation does not provide cross-customer multi-tenant isolation. The security rules are in the code and have tests, but those tests do not cover your own installation. Validate your own deployment's roles and policies.

If you need certified isolation between untrusted tenants in one deployment, Shiba does not provide it. Separate installations are the answer there.

## Try it

Open **Employees → Tool policy** for one employee in [the Shiba app](https://app.tryshiba.dev/tasks/), turn off every tool its job does not use, and run a small task to confirm it still works. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. To run your own installation, start with the [self-hosting guide](/docs/self-hosting/).
