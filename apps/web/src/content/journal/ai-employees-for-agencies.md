---
title: Running AI employees for client work (agencies)
description: How an agency can separate client work, context, accounts, and costs when AI employees draft deliverables, and where one installation is not enough.
pubDate: 2026-12-04
updatedDate: 2026-12-22
category: guide
summary: Client separation, approvals, cost allocation, and delivery for agencies using AI employees, including when each client needs its own installation.
---

![Three sealed glass server pods behind partition walls linked to one approval console](/blog/ai-employees-for-agencies.webp)

This guide gives you a setup for client work with AI employees. It shows where each client's files, accounts and costs go, and how to deliver a result to the right people. It also shows when a client needs a separate installation.

Take an agency with two clients, a bakery chain and a dental clinic. The same people work for both. The largest risk is a good draft that holds the wrong client's facts. So decide where the work lives before you write any instructions.

## Choose the boundary first

Shiba has two levels of separation. They are not equal.

| Boundary | What it separates |
| --- | --- |
| **Installation** | The hosting account, the data, the provider keys, the approver lists and the bill |
| **Team workspace** | Members, employees, workspace app accounts, rooms and shared work, inside one installation |

One installation belongs to one account. Shiba does not isolate customers from each other inside it. A team workspace keeps work in order, and it is not a security wall between clients. [Security](/docs/security/) explains the limits.

Use this rule:

- **Separate installation:** the contract asks for isolated data, or the client wants to own the keys. Start with the [self-hosting guide](/docs/self-hosting/).
- **One installation, one team workspace for each client:** the work is less sensitive, and the client accepts your hosting.

## Set up one workspace for each client

Check the workspace switcher before you create anything. A record belongs to the workspace that you selected.

**Members.** Invite only the people who work for that client. A new member does not get your app accounts, your model accounts or each team room.

**AI key.** An owner or admin saves a key from the AI provider in the workspace settings. That key pays for the team's chat replies.

**App accounts.** An owner or admin connects the client's account to that workspace. Shiba does not copy a member's private account into it. Then give access to the exact member, employee and resources. See [Connections and tools](/docs/connections/).

**Employees.** **Hire** creates a copy in the workspace that you have open. To move a profile that you tuned for another client:

1. In **Employees**, open **Templates**, then **My templates**.
2. Select **Copy pack**. Remove each client name and fact from the text.
3. Switch to the other client's workspace.
4. Select **Import**, open **Paste import**, and paste the text.
5. Read it, then select **Create employee from pack**.

The pack creates an active employee at once, so do the clean-up before you paste. [Employee templates](/docs/templates/) covers the other options.

## Keep client facts in the client's rooms

Some tools exist only in your **Personal workspace** today. **Turn into task**, **Tool policy**, routines, memory sources and memory projects are there. A team workspace does not show them.

This matters for client facts. Your saved sources stay private to you, whichever workspace is open. They do not separate one client from another, and your colleagues cannot read them.

For a team workspace, use these places:

- **Room notes.** Keep the client's fact sheet and tone rules as shared notes in the client's room. You can add up to eight notes to a work request.
- **Workspace files.** Use **Copy to workspace** on a personal file when the whole client team may read it. This is for people. Copy the facts that an employee needs into a room note.
- **The request itself.** Put the facts that must be right in the task text.

A work request holds the task, messages, notes and employee profile. Together they must fit in 4,000 characters, so keep each note short.

Also check what an employee knows before it answers in Slack. Its instructions and its employee-wide memory go into those answers. Remove private client facts first.

If you use your personal memory for a client, make one project for each engagement and put the client's name in each title. [Context and memory](/blog/context-and-memory-for-ai-employees/) explains the steps.

## Ask, approve and review

Your team can do two things today with no approval card. They can chat with an employee, alone or in a group chat. They can also use [Jobs](/docs/jobs/) to turn a brief or a CSV file into a draft. Neither one starts a run.

Files and code need a run, and a person must approve it. In a team room, that starts with **Request employee work**. An account that joined by invitation [cannot start a run](/docs/permissions/#what-an-invited-account-cannot-do) today, also when it is a workspace admin. So the person who runs your installation makes the request, approves it, and shares the result in the room.

Agree on two names for each client:

1. The person who checks the brief before that request, such as the account manager.
2. The person who checks the result before it leaves, such as the lead for the client's code.

A pull request needs a second approval, and so does a merge.

Read each file before it goes to the client. **Captured** means that Shiba saved a complete file. It does not mean that the facts are correct. Look for facts that belong to another client. [Checking AI agent output](/blog/checking-ai-agent-output/) has a checklist.

## Deliver to the right people

| Way | Who can open it |
| --- | --- |
| Named file in Shiba | People who have access to the run |
| ZIP link | Anyone who has the complete link, for seven days |
| File in Slack, Discord, Telegram or Teams | People in that conversation |

A task that starts in one of those chat apps sends its named files back to the same conversation. In Teams, you accept each file before Teams saves it.

One case surprises agencies. If a Slack channel is shared with another company, Shiba attaches no files there. The file stays in Shiba. Download it, read it, and send it yourself. [Files and revisions](/docs/artifacts/) has the details.

## Put the cost on the right client

Shiba is free software. You pay for hosting and models.

If a client has its own installation, the bill goes to that client's accounts. In one shared installation, the host can turn on prepaid credits. Each workspace then has its own balance, and **Settings → Usage** shows the spend by person, employee and thread.

Know two rules before you promise a price:

- **A client's own AI key does not make a cloud run free.** The key pays for the model. Credits still pay for the computer time.
- **At zero credit, work stops.** New runs do not start and running ones stop. By default this includes runs on your own key, a ChatGPT or Claude plan, or a paired computer.

To make a quote, run a few typical tasks first and read the cost. [Costs](/docs/costs/) explains credits and limits.

## When Shiba is the wrong fit

- You need strong isolation between clients inside one installation.
- Your clients expect posts to go live with no person in between.
- You need a long production record. Shiba is in early access, and no complete live run is on record yet. See [Product status](/docs/product-status/).

## Next step

Choose one client with low-risk work. Create the workspace, one employee and one room. Then ask for one draft in chat, or use the **Content** job, and check it for that client. [Work with your team](/docs/team-workspaces/) has the setup steps.

Hosted access is by invitation, and it covers chat and jobs today. To run tasks for clients, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/). The [agencies page](/industries/agencies/) lists example work.
