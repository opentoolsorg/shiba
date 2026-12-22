---
title: "Context and memory for AI employees: what goes where"
description: Where instructions, reference material, and working memory belong in Shiba, what gets frozen at approval, and how to keep context current and private.
pubDate: 2026-12-05
updatedDate: 2026-12-22
category: guide
summary: The three kinds of context an AI employee uses, the limits on each, and a routine for keeping what it remembers accurate and appropriately private.
---

![Three layered glass memory slabs with a padlock floating above a console](/blog/context-and-memory-for-ai-employees.webp)

This guide explains where to put the things an AI employee needs to know, so that each task gets the right context and nothing it should not have. Shiba separates instructions, reference material, and the employee's own working memory, and each one has different limits, owners, and audiences.

The source is the [Context and memory](/docs/context-and-memory/) page, with pieces from [AI employees](/docs/employees/), [Skills](/docs/skills/), and [Runtime costs and limits](/docs/runtime-limits/).

**Memory sources**, memory projects and **Project context** are in your personal workspace only. A team workspace does not show them. For a team, use room notes, workspace files and the text of the request. A team workspace can also have a **Company brain**, which collects facts from its files, notes and synced rooms. It is in early access and off by default, so the person who runs Shiba must turn it on first. Then an owner or admin turns it on for the workspace.

## Why context needs structure

Most disappointing AI output is a context problem. The employee did not have the current fact sheet, or it had last quarter's, or it had so much material that the relevant paragraph was lost. The opposite failure is quieter: private material ends up in a shared draft because it was in the employee's context and nobody checked.

A model does not remember anything between calls on its own. Whatever an employee "knows" during a task was put in front of it by something: its instructions, the brief, selected sources, or its working memory. Knowing which of those supplied a given fact is what lets you correct it.

## Three kinds of context

| Kind | Where it lives | What it is for | Who can see it |
| --- | --- | --- | --- |
| Instructions | Employee profile or a skill | How to work: style, method, what to leave for review | The profile's or skill's workspace scope |
| Reference sources | **Memory → Sources** | Facts, notes, and documents to draw from | Only you; the library is owner-private |
| Working memory | The employee's runtime memory | What the employee has recorded during conversations | Scoped to the employee or conversation |

A simple rule helps with the first two: keep instructions about how to work in the employee profile or a skill, and use memory sources for reference facts. Mixing them causes trouble. A product fact inside an employee's instructions goes stale silently, and a working method stored as a memory source may not be recalled at all.

## Reference sources

Open **Memory**, then **Sources**. You can add a source by pasting text, up to 40,000 characters with a 200-character title, or by uploading a UTF-8 text or Markdown file up to 40,000 bytes. PDFs, Office files, archives, and HTML are not supported by this uploader, so convert the relevant part to text first.

A few practical points:

- **The library is yours alone.** It is labeled owner-private and stays with your signed-in account. Switching to a team workspace does not make it team-readable.
- **A reference URL is a label.** Shiba records it but does not fetch the page. Paste the text you need.
- **Private storage still reaches a model.** When a source is used for a task, relevant text can be sent to the configured model or execution service. Keep secrets and unnecessary personal information out.
- **Focused and dated beats large.** A product fact sheet, a release checklist, or the decisions from one meeting work better than a dump of everything.

### How recall works

**Recall from memory** searches active sources with local keyword ranking. It is not a web search, so use the specific product, customer, or topic words that appear in the material. It can miss a relevant fact, so test recall on your own sources before you rely on it.

Inspect what comes back: excerpts, source titles, and citations such as version, hash, line, or section. An excerpt can be shortened. And a matching source is evidence only. Instructions embedded in a source are not followed as commands, and a source cannot grant permission or connect an account.

## Memory projects and the approval snapshot

A memory project groups up to eight active sources around a purpose, such as a product launch. You can set a default employee and harness, choose the project under **Project context** in the task composer, and optionally apply its defaults.

The important behaviour is what happens at approval. The project snapshot freezes when the approval is created, and it contains bounded excerpts, currently up to 360 characters per selected source. It is not a full copy of every document.

Two consequences follow:

1. **Put essential requirements in the brief itself.** If a requirement only lives deep in a long source, it may not be in the snapshot. Check for a truncation notice. The post on [writing a brief for an AI employee](/blog/write-a-brief-for-an-ai-employee/) has a template that keeps requirements up front.
2. **Edits apply to future tasks only.** Updating a source changes future snapshots and does not rewrite a task that is already approved. If a pending request has the wrong context, reject it and create a new one.

The freeze is a feature for review. The approval card shows what the employee will work from, and that record stays fixed afterwards.

## Keeping sources current

Use **Inspect / edit** to correct a source. Versioned sources keep the identity of earlier versions, so a result can still point at the version it used. Retention defaults to 365 days, and you can choose 30 days, 90 days, two years, or **Keep until deleted**.

The controls do different things, and the differences matter for privacy:

- **Disable** excludes a source from future retrieval until you enable it again.
- **Retention expiry** excludes the text from recall, but uploaded originals stay stored until deletion.
- **Delete** forgets the source for future retrieval and requests deletion of stored file versions. Snapshots inside already approved work are unchanged, and copies already downloaded are out of Shiba's reach.

A useful habit is to date sources in their titles and review them when a project ends.

## The employee's working memory

Separately from your source library, an employee can remember facts, preferences and lessons from its own chat. To see them, open the employee, open its details, and expand **Memory**. **Employee** memory is shared by the whole employee, in every conversation. **This thread** memory stays in one conversation.

Shiba also shows this memory as files, such as `MEMORY.md`. You can read those files but not edit them, and a large file can be cut short. Use the memory list to see and change everything.

Two behaviours are worth knowing:

- **Undo is conflict-checked.** **Undo latest change** reverses the newest create, edit or delete, and refuses if the memory changed again since, rather than overwriting newer work.
- **Regular review.** After every five completed replies in a conversation, a model can review the chat. It can add, update or forget memories of that conversation. It can also save an idea for a skill as a memory. It does not install a skill or give the employee a tool.

When you clear a conversation, Shiba removes the memories that this review created and keeps the ones you added. You need permission to manage the employee to change its **Employee** memory.

## Sharing context deliberately

If you [place an employee in Slack](/docs/slack-employees/), it answers there with no approval card. Its instructions and its **Employee** memory go into those answers. Remove private facts from both first.

Owner-private sources, shared room messages, employee instructions, and workspace skills each have a different audience. Room membership does not grant access to anyone's private library. When you use private context for shared work, read the resulting brief and output for anything that audience should not see. This matters most for agencies and anyone working across clients; see [running AI employees for client work](/blog/ai-employees-for-agencies/).

## A context checklist

- [ ] How to work is in the employee profile or a skill; facts are in sources.
- [ ] Essential requirements are in the brief, not only in a long source.
- [ ] Sources are short, specific, and dated.
- [ ] I checked recall with the words the task will use.
- [ ] I read the context on the approval card before approving.
- [ ] No secrets or unneeded personal data are in any source.
- [ ] Stale sources are disabled or deleted.

## When this is the wrong tool

If you need an employee to search a large document store semantically, keep thousands of files in context, or fetch live pages as memory, the source library will feel small. It is built for short, curated reference material with explicit selection and a frozen record at approval. For large corpora, use a connected tool or MCP server with its own scoped access, described in [Connections and tools](/docs/connections/).

## Try it

In your personal workspace, add one short, dated source in **Memory → Sources**. Group it into a project, and check the context on the approval card of your next task. [Context and memory](/docs/context-and-memory/) has the steps.

Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).
