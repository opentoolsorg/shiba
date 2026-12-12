---
title: When an AI agent needs a browser or a computer
description: How to decide whether a task needs a cloud browser, a temporary cloud desktop, your own machine, or no screen at all, and what each option exposes.
pubDate: 2026-12-02
category: guide
summary: Four ways an AI employee can reach a screen in Shiba, what each one can touch, and how to pick the smallest one that does the job.
---

![Row of four glass devices growing from a tiny terminal to a full workstation](/blog/when-an-agent-needs-a-computer.webp)

This guide helps you decide whether a task needs a screen at all, and if it does, which kind. Shiba offers a live cloud browser in Chat, a temporary cloud desktop inside an approved run, and runs on a computer you pair yourself. Each one exposes different things, so the choice is mostly a question of what you are willing to let the work touch.

Everything below comes from the [Browser live view](/docs/browser/), [Agent cloud computer](/docs/computer/), and [Remote access](/docs/remote-access/) docs. Check them against the revision your installation runs.

## Start with the question "does it need a screen?"

Most work an AI employee does is text in, text out. Drafting a launch brief, summarizing supplied research notes, or fixing a bug in a repository does not need anyone to click anything. A screen adds a moving part: pages change layout, sign-in forms vary, and a visual step is harder to review afterwards than a diff or a file.

Reach for a screen when the information or the action only exists behind a user interface. Typical examples:

- Checking how a public page renders after a change.
- Reading a site that has no API and no export.
- Walking through a web flow to describe or test it.
- Using a desktop tool inside a run, such as a browser that the coding harness drives to verify a UI change.

If the service has an app connection or an MCP tool, prefer that. A connection goes through [tool policy and grants](/docs/connections/), and its actions produce structured receipts. A screen session produces a sequence of clicks that is harder to scope and harder to audit.

## The four options

| Option | Where it runs | Good for | What it cannot do |
| --- | --- | --- | --- |
| No screen | Model, tools, supplied context | Drafts, analysis, code changes | See a rendered page |
| Browser in Chat | Cloudflare Browser Rendering, outside the coding sandbox | Opening a public site, approved sign-in to one origin | Start a sandbox, change repository permissions, run unattended with saved logins |
| Cloud computer | A Linux desktop inside one approved sandbox run | Visual checks and desktop steps during a run | Persist between runs, reach hosts outside the run's allowlist |
| Paired computer | Your own machine running the Shiba daemon | Work that genuinely needs your local environment | Inherit cloud sandbox isolation |

The rest of this post covers when each one fits and what to check before you use it.

## Browser in Chat

The browser is a tool you enable for a single message in a dashboard Chat thread. It runs in a separate cloud browser, so it does not share tabs, cookies, or passwords with the browser you are using to look at Shiba.

You can watch it in the **Browser** panel, which shows the current address without query parameters or fragments. **Take over** lets you click, scroll, or type yourself; the agent's browser tools pause while you are in control. **Hand back** returns control, and **Stop** closes the browser and clears its session. Take-over and hand-back are recorded in Audit.

The session is short-lived on purpose. It closes at the end of the Chat turn or after three minutes without input from the agent or a person. Watching the tab does not reset that timer.

### Saved logins

For a site that needs a sign-in, you can store a login under **Integrations → Saved logins** with the site's exact HTTPS origin. Every use needs a person to approve that specific sign-in request in Chat, and a later edit to the saved login invalidates the approval.

The rules are strict, and they are worth knowing before you plan a workflow around them:

- Shiba checks that both the page and the form's submit destination match the saved origin. A sibling host, a different port, or a redirect elsewhere does not match.
- Only a standard same-origin POST form in the main tab is supported. Multi-step logins, embedded forms, CAPTCHAs, and JavaScript-submitted forms need **Take over** instead.
- Saved logins work only in your own private Chat. Shared rooms and unattended work cannot use them.
- The password is decrypted in the Worker after approval and sent only to the site's form. The model never sees it, and agent screenshots are disabled after a saved sign-in.

That last point is the reason to use saved logins over typing a password into a prompt. The model gets a result that says whether the sign-in appeared to succeed, and nothing more.

## Cloud computer

A cloud computer is a temporary Linux desktop with a browser, created inside one approved cloud run. It starts when the run starts and is destroyed with the sandbox, including its browser profile and any unsaved files.

You request it in a private task thread by enabling **Cloud computer** and picking a display size. The approval card then shows a **Uses a cloud computer** label, and the display size is frozen with the approval. Nobody can add a desktop to a run, or change its size, after you approve.

While the run is going, the **Computer** view samples the screen roughly every two seconds. It is a sequence of snapshots, not a live video. **Take control** lets you step in; the agent's screen tools are refused during that time, though its other work continues. After a successful run, Shiba tries to save an MP4 recording with action chapters to private **Outputs**. If the recording fails, the run does not.

### What the desktop can reach

The desktop gets no Internet access beyond the hosts selected for the approved run. GitHub access stays limited to the approved repository, and model and GitHub credentials are attached at egress rather than inside the desktop. The browser starts with a fresh profile and no saved logins.

Agent actions that submit a form, buy something, or delete something must declare that risk and carry confirmation before the desktop driver accepts them. Chat also asks for confirmation before clicks or typing when you point a message at a running desktop.

### Where it is not available

The docs list several cases where a cloud computer cannot be used: shared rooms, sandbox providers other than Cloudflare, routes that keep a login inside the container, and runs with per-run environment variables or deployment-wide extra egress hosts. If your setup uses any of these, plan for a different option.

One honest caveat from the docs: takeover coordinates who controls the screen, and it does not isolate you from code running in the same sandbox. And the desktop is visible to anyone authorized to view the run, so never type a password, token, or recovery code into it. Use [Connections and tools](/docs/connections/) for anything that needs credentials.

## Paired computer

A paired computer is a machine you own, running the Shiba daemon and connected through **Remote Access**. You choose **Local (Paired computer)** for a task, pick an online machine with a compatible agent, and approve the exact request before work starts.

This is the option for work that depends on your local environment: a toolchain you cannot reproduce in the cloud image, or a model sign-in that only exists on that machine. The trade-off is isolation. Operators can confine some local harness commands in Docker, but the docs describe that executor as narrower than cloud sandbox isolation. Revoking a computer also does not guarantee that an active process stops immediately, so cancel running work first.

The cloud computer never connects to your paired machine or uses its logins. They are separate paths.

## A short decision checklist

- [ ] Could an app connection, MCP tool, or supplied file answer this? Use that first.
- [ ] Is it one public page or a single approved sign-in? Use Browser in Chat.
- [ ] Does a run need to see or drive a UI as part of its work? Request a cloud computer before approval.
- [ ] Does it need your own machine's environment? Pair a computer, and accept the weaker isolation.
- [ ] Does any step involve typing a secret into a screen? Stop and use a connection or saved login.

## Costs and limits to expect

The browser runs in Cloudflare Browser Rendering and the cloud computer runs in your sandbox, so both bill against your Cloudflare account like the rest of the installation. The desktop layers make the sandbox image larger, about 371 MB compressed in one local build according to the docs, and every cloud run uses that larger image. The desktop processes themselves use container CPU and memory only on runs that opted in. See [Runtime costs and limits](/docs/runtime-limits/) and the related post on [what AI agents cost to run](/blog/ai-agent-costs/).

## When none of this is the right fit

If your workflow depends on staying signed in across sessions, on multi-step logins the agent completes alone, or on a desktop that persists between tasks, Shiba's screens will feel restrictive. That is deliberate. Each option is scoped to a turn, a run, or a machine you control, and each one keeps a person in the path for sign-ins and risky actions. For background on why credentials stay outside the work environment, read [credentials that never enter the container](/blog/credentials-that-never-enter-the-container/).

## Try it

Open a Chat thread in [the Shiba app](https://app.tryshiba.dev/tasks/), enable **Browser** for one message, and ask it to open a public page while you watch the panel. If you run your own installation, start from the [self-hosting guide](/docs/self-hosting/).
