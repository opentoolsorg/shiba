---
title: When an AI agent needs a browser or a computer
description: How to decide whether a task needs a cloud browser, a temporary cloud desktop, your own machine, or no screen at all, and what each option exposes.
pubDate: 2026-12-02
updatedDate: 2026-12-22
category: guide
summary: Four ways an AI employee can reach a screen in Shiba, what each one can touch, and how to pick the smallest one that does the job.
---

![Row of four glass devices growing from a tiny terminal to a full workstation](/blog/when-an-agent-needs-a-computer.webp)

This guide helps you choose the smallest screen that does the job. Often that is no screen at all. When a task does need one, Shiba has three: a browser in Chat, a cloud desktop, and a computer that you own.

Each one can reach different things. So the main question is what you want the work to touch.

These options are for a person who runs Shiba. The browser works in that person's private threads, and shared rooms cannot use it. Team workspace runs cannot use a cloud computer. An account that joined by invitation [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) today.

## First ask: does it need a screen?

Most tasks take text in and give text back. A launch brief, a summary of notes or a bug fix needs no clicks.

A screen adds risk. Pages change, sign-in forms differ, and a list of clicks is harder to check than a file.

Use a screen when the information exists only on a page or in a program. For example:

- See how your pricing page looks after a change.
- Read a public site that has no export.
- Walk through a sign-up flow and describe each step.
- Check a web app inside a coding run.

If the service has an app connection, use that first. You can limit it to one account and one resource, and it leaves a clear record. See [Connections and tools](/docs/connections/).

## The four options

| Option | Good for | Main limit |
| --- | --- | --- |
| No screen | Drafts, analysis, code | Cannot see a page |
| Browser in Chat | One public site, or one sign-in that you approve | Stays on the hostname that it opened first |
| Cloud computer | Visual checks and desktop steps inside one approved run | Deleted when the run ends |
| Your own computer | Work that needs your local tools | Not isolated like a cloud sandbox |

## Browser in Chat

Say that you want to check a competitor's public pricing page. Open a thread in Chat, select the plus button, and turn on **Browser**. Then ask Shiba to open the page.

**Browser** stays on in that thread until you turn it off. Turn it off when you finish, so later messages do not use it.

The browser runs in the cloud. It does not share tabs, cookies or passwords with your own browser. You watch it in the **Browser** panel, and you can act at any time:

- **Take over** gives you the mouse and keyboard. Shiba's browser tools pause.
- **Hand back** returns control.
- **Stop** closes the browser and clears its session.

The browser closes when the reply ends, unless an approval waits. It also closes after three minutes with no action.

Shiba asks for approval before it submits a form, and before most clicks and typing.

### Sign in without sharing a password

For a site that needs an account, save a login first. In your personal workspace, open **Extensions** and then **Saved logins**. Enter the exact address of the site, the username and the password.

You approve each use in Chat. The password goes only to the sign-in form of that site. Shiba does not show it to the model, and it cannot take screenshots of the page afterwards.

Some sites do not work this way. For a CAPTCHA, an embedded form or a sign-in with several steps, use **Take over**. [Browser live view](/docs/browser/) lists the rules.

## Cloud computer

A cloud computer is a temporary Linux desktop with a browser. It exists inside one approved run. Use it when the run itself must look at a screen, such as a coding task that checks its own page.

To ask for one:

1. Write the task in a private thread and select **Turn into task**.
2. Choose **Cloud**, then turn on **Cloud computer** and choose a display size.
3. Send the task. The approval card says **Uses a cloud computer**.
4. Read the card and approve it.

Open **Computer** on the running task to watch. Shiba streams the live screen at up to five frames a second. If the stream is not available, you see a new picture about every two seconds. **Take control** lets you do a step yourself.

After a successful run, Shiba tries to save a last screenshot and a recording in **Outputs**.

The desktop reaches only the hosts that the run allows. It starts with an empty browser profile and no saved logins. When the run ends, the desktop and its unsaved files are deleted.

Do not type a password or a code into this desktop. Everyone who can see the run can see the screen, and Shiba records it.

It also has setup limits. For example, it needs the Cloudflare sandbox, and a run with environment variables cannot use it. [Cloud computer](/docs/computer/) has the full list.

## Your own computer

Some work needs tools or a sign-in that exist only on one machine. You can pair that machine with Shiba and send it an approved task.

Two facts decide if this is for you:

- **Only deployment operators can see and manage paired computers.** A paired computer belongs to the whole installation. If you are not an operator, ask the person who runs Shiba.
- **A local task runs as your user.** It is not isolated like a cloud sandbox. Pair only a machine where you would run that code yourself.

Each local task needs its own approval. The cloud computer never connects to your machine or uses its logins. See [Your computers](/docs/remote-access/).

## Choose in one minute

1. Can an app connection or a file that you supply answer this? Use that.
2. Is it one public page, or one sign-in that you approve? Use **Browser** in Chat.
3. Must a run see or use a screen? Turn on **Cloud computer** before you send the task.
4. Does it need your own machine? Ask for a paired computer, and accept the weaker isolation.
5. Must someone type a secret on the screen of a run? Stop, and use a connection instead.

## What it costs

The browser and the cloud computer use the hosting account of your installation. A cloud computer uses more processor time and memory, only in the runs that ask for it. [Runtime costs and limits](/docs/runtime-limits/) lists what the host pays for.

## When this is the wrong fit

These screens are temporary on purpose. They do not suit work that must stay signed in for days, or a desktop that keeps its state between tasks. They also do not suit a sign-in with several steps and no person there.

## Next step

Try the browser on a page that you know well. Turn on **Browser**, ask one question about the page, and watch the panel. [Browser live view](/docs/browser/) has the steps.

To use these screens, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/). Hosted access is by invitation, and it covers chat and jobs today.
