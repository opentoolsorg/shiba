---
title: Why multi-agent systems fail, and how scoped employees help
description: The common ways teams of AI agents go wrong, and why Shiba keeps employees scoped, separately authorized, and slow to hand work to each other.
pubDate: 2026-12-04
category: note
summary: Handoffs lose context, authority blurs, errors compound, and loops burn money. A note on how Shiba's design responds, and what it still does not do.
---

![Chain of glass consoles passing a data packet that fades and tangles at each handoff](/blog/why-multi-agent-systems-fail.webp)

This note explains the usual ways a system of cooperating AI agents goes wrong, and why Shiba has been deliberately cautious about letting its employees work together. The short version: most failures happen at the handoffs, and Shiba treats every handoff as something a person should be able to see and stop.

It draws on Shiba's [architecture map](https://github.com/opentoolsorg/shiba/blob/main/ARCHITECTURE.md), its [product contract](https://github.com/opentoolsorg/shiba/blob/main/docs/product/ai-employees.md), and the [Product status](/docs/product-status/) and [Swarm desk](/docs/swarm-desk/) docs.

## The appeal is real

The idea is easy to like. One agent plans, another researches, a third writes code, a fourth reviews, and together they finish a project while you do something else. Specialization works for human teams, so it seems like it should work for agents.

The trouble is that human teams rely on things agents do not have by default: shared memory of why a decision was made, a sense of who is accountable, and the habit of stopping when something feels wrong. Take those away and the same structure produces confident nonsense at scale.

## Where it goes wrong

### Context is lost at every handoff

When one agent passes work to another, it passes a summary. The summary drops the caveats, the rejected options, and the assumption that only held for the first agent's inputs. The second agent works from a cleaner story than the facts support. After three or four handoffs, the final output can be internally consistent and disconnected from the original request.

### Errors compound instead of cancelling

A single agent that is right most of the time is usable, because a person reviews its output. Chain several together without review in between and their error rates multiply. Worse, a later agent tends to treat an earlier agent's output as ground truth. A planner's wrong guess about a file path becomes a coder's confident edit and a reviewer's approval.

### Authority blurs

If agent A can ask agent B to act, and B holds a broader permission than A, then A effectively holds that permission too. In a mesh of agents, the real permission of any one of them is the union of everything it can reach. That is very hard to reason about, and it is how a read-only research step ends up triggering a write.

### Nobody owns the result

When five agents contributed, which one was wrong? Without a record of who produced each piece from which inputs, debugging becomes guesswork, and so does accountability.

### Loops cost money quietly

Agents that can trigger each other can trigger each other forever. A disagreement between a writer and a reviewer, each sending work back to the other, burns model time until a budget or a person notices.

## How Shiba responds

Shiba's response is to make each employee a scoped unit and to make the connections between them explicit, approved, and visible. Some of this is shipped, and some is still a requirement the code has not fully met.

### Employees do not quietly coordinate

Creating several employee profiles does not make them a team. The docs are direct: multiple profiles do not share private conversations automatically, do not act on each other's behalf, and do not form an unattended team. The named employee-to-employee coordination foundation is review-only, with no production executor and no switch that lets employees call each other.

That will read as a limitation, and it is one. It is also the honest current state. A person routes work between employees today, which keeps the handoff in human hands.

### Roles inside a run are narrow

Within a coding run, there is a division of labour, and each role is limited. The orchestrator plans and delegates and does not edit the repository. A builder edits inside the sandbox. A reviewer reads the diff and reports findings without editing. The Swarm desk shows these as Captain, Build, and Review modes over existing runs rather than as a separate system.

Delegation from the planner to the builder goes through a tool that requires a person to approve the exact structured input that will execute. The planner cannot hand itself a sandbox. See [the approval gate](/blog/approval-gate/) for why that point is where the line sits.

### Each run is isolated

The architecture gives every approved run its own execution unit, which owns that run's session, progress, and result envelope, and isolates a hung or crashed harness to that one run. One run failing does not leave a half-finished state in another. Results come back in a structured envelope, so a failed child cannot be displayed as a success.

### Authority cannot grow through delegation

The product contract sets the rule that a delegated worker inherits no more authority than its parent plan grants, with repository, service, publication, and budget limits following the delegation. At the tool level, every action is checked against the connection, the employee's tool policy, the resource grant, and any action approval at the moment it runs. Adding a capability to one employee cannot override a narrower policy elsewhere. The [least privilege guide](/blog/least-privilege-for-ai-agents/) covers those layers.

### Loops hit limits

Automations cannot approve their own requests, and each automation has a daily request limit, 20 per UTC day by default, plus an enable switch. Concurrency is capped too, at five active runs per orchestrator by default. These are blunt instruments, and they exist because a loop is cheaper to stop at the door than to diagnose afterwards.

### Context is selected, not inherited

Private memory does not flow between employees or into shared rooms on its own. The contract says personal memory moves into employee or team scope only through an explicit, manager-approved copy, and shared rooms use frozen room sources rather than loading anyone's personal memory. When a task uses a memory project, the context snapshot is frozen at approval, so you can see what the employee was given. See [context and memory for AI employees](/blog/context-and-memory-for-ai-employees/).

## What is still missing

The product contract describes a fuller collaboration journey: a multi-employee goal with assigned tasks, scoped shared context, handoffs with returned output, visible parent and child state, and cancellation that reaches the whole delegated tree. Parts of that exist, including durable delegation cancellation in the employee runtime. The contract itself says the current coding sub-agent path does not establish the complete journey.

There is also a known shared identity: approved runs still use a shared orchestrator principal, which the contract lists as remaining work toward per-employee resource and permission isolation.

So if you need agents that negotiate, split, and finish a large project without a person at each junction, Shiba is not that today, and that kind of autonomy is outside its design aims. If you want several specialised employees whose work you route and review, it fits.

## The underlying bet

Multi-agent systems fail mostly at the seams. You can try to make the seams smarter, or you can make them visible and put a decision at each one. Shiba bets on the second. It is slower per task, and it means the person reviewing can always answer three questions: who did this, with what context, and on whose approval. For a related view of where people should step in, see [human-in-the-loop patterns](/blog/human-in-the-loop-patterns/).

## Try it

Set up two employees with different roles in [the Shiba app](https://app.tryshiba.dev/tasks/), and route one piece of work from the first to the second yourself, reviewing in between. To run your own installation, start with the [self-hosting guide](/docs/self-hosting/).
