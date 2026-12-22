---
title: "AI employees for research: answers with sources and gaps"
description: Set up a research AI employee that answers one question, ties each claim to a source, and says plainly what it could not find.
pubDate: 2026-11-21
updatedDate: 2026-12-22
category: guide
summary: How to brief a research employee, what output to ask for, where its sources come from, and how to check citations before you rely on the answer.
---

![Holographic lens scanning a constellation of linked document cards with dim gaps](/blog/ai-employees-for-research.webp)

A research AI employee is useful when it answers one question, shows where each
claim came from, and lists what it could not establish. This guide covers how
to brief one in Shiba, the output format that makes review fast, where its
sources can come from, and how to check the result before you act on it.

The part people tend to skip is the list of gaps. A research answer that
admits what is uncertain is worth more than a longer one that does not.

## The job, stated narrowly

The [employee guide](/docs/employees/) gives the research role's first
assignment in one line: answer one question, cite the evidence, and list what
remains uncertain. Each part of that sentence is doing work.

- **One question.** "What should our pricing be?" is a project. "Which of these
  three hosting options supports data residency in the EU, according to their
  own documentation?" is a question.
- **Cite the evidence.** Every factual statement should point to a source the
  reviewer can open.
- **List what remains uncertain.** Missing sources, conflicting sources, and
  claims that are inference rather than quotation should be called out, not
  smoothed over.

A good brief also says which sources are in scope, what date range matters,
and who will read the answer.

## Ask for a report and a source list

Ask for two files in an artifact workspace: a report and a structured source
list. For example, ask for `out/report.md` and `out/sources.json`. With a
separate source file, you can check each citation without a second read of the
whole report.

A useful report has this shape:

1. **The question**, restated exactly.
2. **The short answer**, in two or three sentences.
3. **Findings**, each with a citation to an entry in the source list.
4. **Gaps and conflicts**, including sources that could not be reached.
5. **What would change the answer**, if new evidence appeared.

And a useful source list records, for each entry, the URL or document title,
when it was accessed, and which findings rely on it. Here is an example
structure, not a fixed schema:

```json
[
  {
    "id": "S1",
    "title": "Provider A data residency documentation",
    "url": "https://example.com/docs/residency",
    "accessed": "2026-11-20",
    "supports": ["F1", "F3"],
    "type": "quotation"
  }
]
```

When a named JSON deliverable is captured, Shiba checks that the file is
present, within size limits, and parses as JSON. That catches a broken file. It
does not check that any citation is correct. Named text files are limited to
16 KiB each, so ask for a focused report rather than a long one.

## Where the sources come from

The employee can only cite what it can reach. Shiba gives it a few routes, and
each has limits worth stating to the team.

**Material you supply.** Paste source text into the brief, or save it as a
memory source. Memory sources are private to your account. You use them in your
personal workspace, and you can group up to eight of them into a project. Recall uses keyword ranking,
not semantic or web search, so use the specific terms that appear in the
material. A saved reference URL is recorded but not fetched; include the text
you need. See [context and memory](/docs/context-and-memory/).

**Web lookups in Chat.** In Chat you can switch on **Web**. It stays on until
you turn it off, so turn it off when a question must use only your own material.
Chat can also create a **Report**, which is Markdown saved with the sources it
actually used, cited as [1], [2]. That is handy for a quick answer outside a
workspace run.

**A browser.** In Chat, **Browser** opens a separate cloud browser on a public
site, which you can watch and take over. It also stays on until you turn it
off. It is limited to the originally
opened hostname, so sites that redirect across hosts may not work. See
[browser live view](/docs/browser/).

**Connected read tools.** If the employee has been granted read access to an
app, through a connection or an MCP server, it can search that source within
its grants.

A source the employee could not reach is a gap. For example, a blocked page
does not show that a vendor lacks a feature. Ask the employee to list unreachable sources under gaps, and
read that section first.

## How to check a research answer

Research output looks authoritative whether or not it is right. Check it in
proportion to what you will do with it.

- **Open a sample of citations.** Pick two or three findings and confirm the
  cited source says what the report claims. If one is wrong, check them all.
- **Look for uncited claims.** Any factual sentence without a citation is
  inference until shown otherwise.
- **Separate quotation from inference.** Ask the employee to label each finding
  as a quotation, a paraphrase, or its own inference.
- **Check dates.** A correct citation to an out-of-date page is still wrong for
  your question.
- **Read the gaps section.** If it is empty on a hard question, be suspicious.

[Checking AI agent output](/blog/checking-ai-agent-output/) has a broader
checklist that applies here.

## Templates that fit

Beyond the general research role, the template catalog includes **Competitor
Watch**, which tracks supplied public sources and summarises relevant product
changes with citations. It works from the sources you give it, which keeps the
scope reviewable. Read any template's instructions before hiring it and adjust
the scope to your question.

For recurring research, a [routine](/docs/routines-and-reminders/) in your
personal workspace can request a report on a schedule. Each run still needs
approval. A routine can also watch one public HTTPS page and request work only
when the page changes.

## Current status

Shiba is in early access. You can ask a research employee for a report and a
source file, approve the run, and review both files. Shiba checks the files as
described above. It does not check that a citation is correct, and no complete
live run is on record yet. The [product status page](/docs/product-status/)
shows what to test in your own workspace.

In practice, that means the employee's citations are a starting point for your
check, not a substitute for it.

## When it is the wrong tool

- **Questions that need data the employee cannot reach.** Paywalled databases,
  internal systems without a granted connection, or sites that block automated
  access.
- **Decisions that need primary research.** Interviews, experiments, and
  measurements are yours to run. The employee can help plan and summarise them.
- **Legal, medical, or financial conclusions.** Use it to gather and organise
  sources for a qualified reviewer, not to reach the conclusion.
- **Broad landscape surveys.** Break them into specific questions, each with
  its own report.

The employee is most valuable as a careful first pass: it finds and organises
the evidence so a person can judge it faster. [Context and memory for AI
employees](/blog/context-and-memory-for-ai-employees/) covers how to keep
reference material current between questions.

## Try it

Pick a question you answered recently, give a research employee the same
sources, and compare its gaps list with yours. [Give your first
task](/docs/getting-started/) has the steps.

Hosted access is by invitation. An invited account can chat with
employees and use [Jobs](/docs/jobs/), but it [cannot run
tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run
tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).
