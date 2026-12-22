---
title: "Tool calling in AI agents: governing it with Ask, Auto, Off"
description: How tool calls work in AI agents, why they need governing, and how Shiba's Ask, Auto, and Off levels control each employee tool.
pubDate: 2026-11-26
updatedDate: 2026-12-22
category: guide
summary: What a tool call is, where the risk sits, and a practical way to set Ask, Auto, or Off for each tool an employee can use.
---

![Row of holographic three-position switches paired with glowing tool icons](/blog/governing-tool-calls.webp)

This guide explains what a tool call is in an AI agent, where the risk in tool calling actually sits, and how to set per-tool controls in Shiba so reads stay fast and writes stay reviewed. By the end you should be able to look at an employee's tool list and decide, tool by tool, which level it needs.

## What a tool call is

A language model on its own produces text. A tool call is the model producing structured text that a program then executes: a function name and a set of arguments. "Search the issue tracker for open bugs labelled `billing`" becomes something like `search_issues({ label: "billing", state: "open" })`. The runtime runs that function, returns the result to the model, and the model decides what to do next.

That loop is what turns a chat model into an agent. It is also where all of the agent's real-world effects come from. A model that writes a bad paragraph has produced a bad paragraph. A model that calls `send_email` with a bad paragraph has sent it.

Tool calls are commonly exposed through a standard like MCP (Model Context Protocol), which describes a tool's name, inputs, and schema so any compatible client can call it. Shiba supports remote MCP servers and curated presets; see the [MCP reference](/docs/mcp/) for setup.

## Where the risk sits

Three properties of a tool call decide how much attention it needs.

**Does it change anything?** Reading a document is different from editing it. Most governance comes down to treating reads and writes differently.

**Can it be undone?** Editing a draft can be reverted. Sending an email or posting to a customer cannot. Irreversible effects deserve a human look every time.

**Who chose the arguments?** The model chose them, usually based on text it read. That text may include content from outside your organisation: a web page, an inbound email, a webhook payload. Shiba marks such content as untrusted, but the safest assumption is that any argument could be shaped by something you did not write.

A useful mental model: the tool definition says what is possible, the employee's permissions say what is allowed, and the approval says what is allowed this time with these exact arguments.

## The layers Shiba checks

Before any connected tool runs, Shiba checks four layers, and all of them must allow the call. This is from the [permissions guide](/docs/permissions/):

1. **Connection.** Is the intended account connected and usable here?
2. **Tool policy.** Is the tool registered and allowed for this workspace, person, access role, and employee?
3. **Resource grant.** Does the permission cover the actual project, channel, or document?
4. **Action approval.** Does this operation need approval, and does the approved request still match?

Policy and connection access are checked again when the tool is invoked, so an employee cannot keep using a tool it saw earlier if access has since been removed. An approval is also tied to the employee version, account, and arguments; change the arguments and a fresh decision may be needed.

## Ask, Auto, and Off

The fourth layer is where most day-to-day decisions happen. **Tool policy** covers the employees in your personal workspace. It is not available for team employees today. Each tool there has one of three levels:

| Level | What happens | Typical use |
| --- | --- | --- |
| **Ask** | Every call waits for a person to approve the exact payload. | Writes, sends, anything external. Default for actions that change something. |
| **Auto** | The call runs without a per-call card. | Reads you are comfortable with. Default for most reads, and for questions to other employees. |
| **Off** | The tool never runs, and the employee no longer sees it. | Tools this employee's job does not need. |

One read is different. Opening a web page in the employee's browser starts on **Ask**, because the page address can carry data out. You can switch it to Auto.

Three tools are restricted to **Ask** or **Off** only: coding run requests, connected-app execution, and sending email. Those cannot be switched to Auto. Queueing a coding run also produces its own separate approval before the sandbox starts, whatever level the tool has.

The levels apply to one employee's tool calls. They never replace the approval that starts a workspace run, publishes a pull request, or sends from a mailbox. The [approvals guide](/docs/approval-gates/) covers those separate decisions.

## Choosing a level, tool by tool

A simple process works for most teams.

**Start by turning things off.** Go through the employee's tool list and set **Off** for anything its job does not need. A research employee rarely needs write access to a project tracker. Off also removes the tool from the employee's view, which means it stops planning around it.

**Leave writes on Ask.** The default is Ask for tools that change something. Keep it there until you have seen enough approvals to know the pattern is safe.

**Promote reads to Auto deliberately.** Most reads default to Auto. If a read touches sensitive data, consider moving it to Ask, at least at first. A connected-app search that needs approval stops and asks; once approved, the employee repeats the same search and receives the results.

**Let repetition inform you.** When you approve the same tool twice within 14 days, **Tool policy** suggests switching it to Auto. On an approval card, **Approve and always allow** approves that call and switches the tool to Auto in one step. Both actions need permission to manage the employee. Treat the suggestion as a prompt to think, not a default to accept: two identical approvals of a harmless read are a good reason to promote; two approvals of a send are not.

## Correcting a level change

Changing a level returns a receipt with a time-limited **Undo level change** action. Undo restores the previous level for up to ten minutes. It is a convenience for fixing a mistaken click. It does not recall a call that already ran or reverse an external effect.

**Approval history** lists decided approvals with who decided, the payload, and the tool's level both when the decision was made and when the approved call ran. If those two values differ, someone changed the level in between. That record is the first place to look when a call happened without the card you expected. [Receipts: an audit trail for every AI run](/blog/receipts-for-ai-work/) covers the wider record.

## External MCP tools

Tools from an external MCP server follow the same rules plus a few of their own. A server must be on the trusted host list, connected by its owner, discovered, reviewed, and enabled before any employee can use it, and each employee still needs its own grants. Calls classified as potentially mutating first create an exact-argument approval; the owner's approve action executes only that frozen payload, and a model retry never dispatches a write. Tool responses are marked untrusted. A preset is a starting configuration, not a connected account.

These code paths still need live verification against each vendor and deployment; the [product status page](/docs/product-status/) lists what is verified and what is not.

## Common mistakes

**Granting by account instead of by resource.** Connecting an account is not the same as granting every resource that account can see. Grant the specific project or channel the job needs. The [connections guide](/docs/connections/) suggests starting with one account, one employee, and one resource.

**Treating a name as a permission.** An employee called "Workspace admin" has no admin rights. Titles describe work; access comes from the layers above.

**Pasting credentials to get around a block.** When a call is denied, read the reason. Ask the person responsible for that layer for the smallest needed change rather than pasting a token into a brief.

**Promoting everything to Auto to reduce clicks.** Approval fatigue is real, and [human-in-the-loop patterns that don't slow the team down](/blog/human-in-the-loop-patterns/) covers ways to reduce it. Moving writes to Auto is not one of them.

## When this model is a poor fit

Per-call approval assumes a person is available to decide. If your workflow needs an agent to make many writes with no one watching, Shiba's defaults will feel slow, and some tools cannot be set to Auto at all. That is deliberate. If that trade-off does not suit the work, Shiba is probably the wrong tool for it, and you should look for a design where the writes are low-risk enough to need no review in the first place.

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), open **Employees → Tool policy**, pick one employee, and set Off for every tool its job does not need. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. If you run your own installation, start with the [self-hosting guide](/docs/self-hosting/), then do the same before granting any connected account.
