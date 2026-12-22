---
title: "AI employees for marketing teams: drafts tied to your sources"
description: How a marketing team can use AI employees for briefs and campaign drafts from supplied facts, with every claim traceable and nothing sent without review.
pubDate: 2026-11-19
updatedDate: 2026-12-22
category: guide
summary: Use cases for a marketing AI employee, how to keep its claims tied to your sources, and where drafts stop and a person takes over.
---

![Glass drafting console with holographic content cards tethered to source documents](/blog/ai-employees-for-marketing-teams.webp)

A marketing AI employee turns facts you supply into drafts: a launch brief,
announcement options, channel copy, an editorial calendar. This guide covers
how to set one up so its claims stay tied to your sources, what it can and
cannot do in Shiba today, and how to fit it into a review process your team
already trusts.

The ground rule throughout is that the employee drafts and a person decides.
Nothing it writes becomes a sent email, a published post, or a live campaign on
its own.

## What a marketing employee is good at

The [employee guide](/docs/employees/) suggests a good first assignment: draft a
launch brief and three announcement options from product notes. That captures
the pattern. The employee does well when:

- The facts already exist, in release notes, a spec, a fact sheet, or a call
  summary.
- The output is a document a person will edit.
- The value is in speed and variety, such as several angles or several
  lengths, rather than in a single perfect sentence.

Common tasks that fit:

| Task | Input you supply | Output to ask for |
| --- | --- | --- |
| Launch brief | Product notes, audience, positioning | Problem, supported benefits, evidence per claim, open questions |
| Announcement options | The approved brief | Three versions at different lengths |
| Channel copy | The brief and channel list | One draft per channel, labelled |
| Editorial calendar | Themes, dates, constraints | A table of dates, topics, owners, status |
| Customer-facing FAQ | Docs and support notes | Questions with answers cited to the source |

## Keep claims tied to sources

The biggest risk with generated marketing copy is a confident claim that nobody
supplied. Address it in the instructions rather than at review time.

A sample instruction from the docs is a good base:

> Turn approved product notes into clear launch drafts for solo developers.
> Cite factual claims, label assumptions, and flag missing evidence. Keep
> campaigns and outreach as drafts unless a specific action is approved.

Three habits make this hold up:

- **Ask for a claims list.** Request a section at the end of each draft that
  lists every factual claim and the source it came from. Reviewing a list is
  faster than rereading the copy.
- **Ask for questions, not guesses.** Tell the employee to list missing facts
  as open questions. A draft with three honest gaps is more useful than one
  that fills them in.
- **Save the rules as a skill.** Brand voice, words to avoid, and how to cite
  belong in a [skill](/docs/skills/) that several employees can reuse.
  Skills guide the work; they do not grant tools or approve actions.

## Give it the right context

The employee only knows what you give it. Shiba has two ways to supply
context, and they behave differently.

**In the brief.** Anything essential, such as the launch date, the pricing
line, or the legal wording, goes in the task itself. This is the only place you
can be sure it is used in full.

**From memory.** In your personal workspace, you can save reference material as
sources under [context and memory](/docs/context-and-memory/), and group up to eight sources
into a project, for example a "November launch" project with the fact sheet,
audience notes, and checklist. When the task approval is created, the project
is frozen into a snapshot of bounded excerpts, currently up to 360 characters
per source. That is not a full copy of every document, so do not rely on a
project for long material the draft must follow exactly. [Context and memory
for AI employees](/blog/context-and-memory-for-ai-employees/) goes into this in
more detail.

## Ask for files you can review

Marketing work does not need a GitHub repository. Use an **artifact
workspace** and name the files you expect, for example `out/launch-brief.md`
and `out/announcements.md`. The [files guide](/docs/artifacts/) gives a full
brief:

> Use the product notes supplied below to draft a launch brief for our sales
> team. Include the customer problem, three supported benefits, evidence for
> each claim, and open questions. Save it as `out/launch-brief.md`. Do not send
> or publish it.

A few things to know about the files:

- Markdown and text files are limited to 16 KiB each as named deliverables.
  Ask for several focused files rather than one long one.
- **Captured** means a complete file was stored and passed presence and size
  checks. It says nothing about accuracy or tone.
- Use **Request revision** with a specific note, then **Create revision
  approval** to run the change. Saving feedback does not start another run.
- **Version history** keeps earlier captured versions of the same task, so you
  can compare drafts.

For a quick one-off draft, Chat can also create a report or a single web page
from a message. See [images, videos, and
documents](/docs/media-generation/).

## Three ready-made jobs

Open **Employees** and select [**Jobs**](/docs/jobs/) for work that needs no task
setup and no approval card. You start each job yourself, and only you can see
the result. Three of the jobs are for marketing:

- **Content** turns a brief into a social post, an article, or a newsletter.
  You can paste earlier pieces, so the draft follows your voice. Shiba lists
  the lines with a number, a link, or a quote that is not in your brief. It
  does not post the draft.
- **Ads** reads a CSV export from one ad account. It shows what changed in
  spend and results for each campaign between two periods. It changes nothing
  in the ad account.
- **SEO** writes a brief for one web page from a search phrase. It can also read
  a Google Search Console export and list the pages that lost clicks. It changes
  nothing on your site and promises no rank.

Read both results before you use them, as you would read any other draft.

## Where drafts stop

This is the part to be clear with the team about. A template cannot send
campaigns, update customer records, or make payments. A captured file is not
sent anywhere when you approve it. Any external action, such as sending an
email, needs a connected account, a tool grant for that employee, and an
approval of that specific action.

An answer in chat is different. If you place the employee in Slack, it answers
people there with no approval card. Its instructions and its employee-wide
memory go into those answers, so remove private campaign facts first.

In practice, that means the hand-off from employee to channel is manual today.
A person takes the approved draft and publishes it through the tools the team
already uses. For most teams that is the right place for the line anyway: the
final read before publishing is where brand and legal problems get caught.

## The current status

Shiba is in early access. You can create a marketing employee, ask for files,
and approve each run. No complete live run is on record yet, and automated
tests do not measure the quality of the writing. The [product status
page](/docs/product-status/) shows what needs setup.

Treat that as a reason to start small and read everything, which you would do
with any new writer.

## When it is not the right fit

- **You need automated publishing or scheduling to social channels.** Shiba
  does not publish marketing content for you.
- **You have no source material.** An employee asked to invent positioning
  will produce plausible text with nothing behind it.
- **The work is mostly visual design.** Shiba can generate images and video
  through Chat, but a design-led campaign still needs a designer's judgment.
- **Live performance data.** The employee and the **Ads** job work from figures
  you supply. They do not connect to your analytics on their own.

## A first week plan

1. Open **Employees**, choose the Marketing role, and edit its instructions to
   match your audience.
2. Write a skill with your voice rules and citation format.
3. Run one launch brief from real notes for something already shipped, so you
   can compare it with what you actually published.
4. Review using the claims list. Note what it got wrong.
5. Update the instructions or skill, then try a current launch.

For the review step, [checking AI agent output](/blog/checking-ai-agent-output/)
has a practical checklist, and [how to write a brief for an AI
employee](/blog/write-a-brief-for-an-ai-employee/) covers the input side.

## Try it

Give a marketing employee the notes for a launch you have already shipped and
compare its brief with your own. [Give your first task](/docs/getting-started/)
has the steps.

Hosted access is by invitation. An invited account can chat with
employees and use [Jobs](/docs/jobs/), but it [cannot run
tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run
tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).

The [AI employees for marketing teams](/industries/marketing-teams/) page lists
example marketing workflows.
