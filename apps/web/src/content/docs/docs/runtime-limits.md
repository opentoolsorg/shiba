---
title: Runtime costs and limits
description: See what a Shiba installation can cost, how many tasks run at the same time, and the size and time limits for tasks, files and model turns.
---

This page is for the person who runs a Shiba installation. Use it to plan costs and to find out why a task stopped at a limit. For prices and credits in the app, see [Costs](/docs/costs/).

## What can cost money

There is no fixed price for a task. Shiba can use these paid services:

- Cloudflare [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) and storage.
- [Cloudflare Containers](https://developers.cloudflare.com/containers/pricing/), which run the tasks.
- [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/), which plans the work and checks automation conditions.
- Your model provider, through [AI Gateway](https://developers.cloudflare.com/ai-gateway/) or a connected plan.

A task does not start in a sandbox before someone approves it. Planning and condition checks happen before the approval, so they can cost money.

## Tasks at the same time

| Limit | Value |
| --- | --- |
| Active tasks | 5, or 10 when `SHIBA_ELEVATED_CONCURRENCY` is on |
| Container size | `standard-3` |
| Containers at the same time | 10 with an Alchemy deploy. The Wrangler configuration sets no limit |
| Automation tasks | 20 for each automation in one UTC day, by default |

Shiba counts active tasks for each task coordinator, not for the whole installation. Your Cloudflare account and your model provider can have lower limits.

## Set a daily cost limit

Set `SHIBA_DAILY_CONTAINER_BUDGET_USD` to a positive finite number of US dollars. When the reported cost for the UTC day reaches that number, Shiba starts no new tasks. Zero, a negative number or text turns off the limit.

This number uses **harness reported** costs. The harness is the coding tool that runs the task. Some tasks have no reported cost.

> **This is not a limit on your invoice.** The limit does not stop tasks that already run. It does not count all Cloudflare or provider charges. Set alerts and limits with Cloudflare and your model provider too.

With Alchemy, these two settings in `.env` do not reach the Worker. See [Configuration](/docs/configuration/).

## Task limits

These limits apply to a coding task in the cloud sandbox.

| Limit | Value |
| --- | --- |
| Time for the coding tool | 15 minutes |
| Time for one Git command | 5 minutes |
| Time for the test command | 5 minutes |
| Changed files | 50 |
| Size of one changed file | 100,000 bytes |
| Size of all changed files | 500,000 bytes |
| Saved diff | 120,000 characters |
| Diff in the task transcript | 20,000 characters |
| Saved error output | The last 8,000 characters |

If a task changes too many files, or a file is too large, the task fails. Shiba does not publish a part of the work. Make the task smaller and start again.

Shiba also refuses symbolic links and unsafe file paths. It can save complete binary files.

A long diff can be cut on the screen when all files are complete. Read the full result before you approve a pull request. The review before publishing refuses a diff that is cut. An export of the full diff does not change that.

A task on your own computer has other checks. See [Your computers](/docs/remote-access/).

## File limits

| File | Limit |
| --- | --- |
| Named result files | 8 files for each task |
| Markdown, text, JSON and CSV results | 16 KiB each, 64 KiB together |
| HTML results | 512 KiB each |
| PDF results | 10 MiB each. HTML and PDF together: 10.5 MiB |
| Word, Excel, PowerPoint and image results | 5 MiB each |
| MP4 results | 12 MiB each. Office files, images and MP4 together: 16 MiB |
| ZIP of the `out/` folder | 64 files, 1 MiB each, 8 MiB together |
| Library upload | 50 MB each. TXT, Markdown, CSV, JSON, HTML, PDF, DOCX, PNG, JPEG, GIF or WebP |
| Text edit in the dashboard | 256 KiB. CSV and binary files cannot be edited |
| Memory upload | 40,000 bytes. TXT or Markdown |
| Pasted memory text | 40,000 characters, with a title of 200 characters |
| Memory project | 8 active sources. A task gets the first 360 characters of each source |

- Shiba refuses a result file that is too large. It does not cut the file.
- The ZIP contains only files from `out/`.
- Search finds text files in the library. It does not read images.
- The library refuses SVG files, scripts and programs. They can run code when a person opens them.
- If two people edit the same file, the second save shows a conflict. It does not replace the first save.
- When a memory source expires, new tasks do not use it. The uploaded file stays until you delete it. An approved task keeps the text that it had.

> **A ZIP link is public.** Anyone with the complete link can download the ZIP. The link stops after seven days.

See [Files and revisions](/docs/artifacts/) and [Context and memory](/docs/context-and-memory/).

## Limits for one employee reply

An employee can use tools while it writes a reply. Shiba limits the time for one reply:

| Time or event | What happens |
| --- | --- |
| After 60 seconds | The model gets an instruction to work toward an answer |
| After 3 minutes | The model gets an instruction to finish |
| After 5 minutes | Tools are off. The model must answer with what it has |
| The same tool call 5 times in a row | Shiba stops the tool calls |

These limits do not cancel an approved coding task.

## Check your real costs

1. Run a small task.
2. Read the reported cost in Shiba.
3. Compare it with your Cloudflare and provider invoices.

Shiba has no measured price for one task in the cloud. When you clear the history, running tasks do not stop. When you cancel a task, Shiba tries to stop its container. Check the task status and your Cloudflare dashboard.

## Related

- [Costs](/docs/costs/)
- [Configuration](/docs/configuration/)
- [Readiness checklist](/docs/readiness/)
