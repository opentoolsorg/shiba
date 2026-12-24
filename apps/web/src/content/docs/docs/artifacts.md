---
title: Files and revisions
description: Ask an AI employee for the files you need, check what Shiba saved, and turn your review notes into a revision that you approve.
---

An AI employee can give you files, such as a launch brief, a research note, a checklist or a spreadsheet. Use this page to ask for files, check them and request changes.

Tasks and **Work target** are in your personal workspace. In a team, [ask for files from a room](/docs/collaboration/#ask-an-employee-for-work).

Use an **Artifact workspace** when the files do not belong in a GitHub repository. To make an image, video or document from a Chat message, see [Create images, videos and documents](/docs/media-generation/).

## Choose the output before starting

Tell the employee who the file is for, which sources to use and what "done" means. For example:

> Use the product notes supplied below to draft a launch brief for our sales team. Include the customer problem, three supported benefits, evidence for each claim, and open questions. Save it as `out/launch-brief.md`. Do not send or publish it.

There are two ways to get files from a task:

| Output | When to use it | Limits |
| --- | --- | --- |
| **Named deliverables** | You need specific files. Write one path per line in **Output files**. | Up to 8 UTF-8 or binary files, in the formats below. |
| **Artifact ZIP** | You want a set of files from a cloud artifact workspace. Leave **Output files** empty and ask for the files under `out/`. | Up to 64 files under `out/`. Each file can be 1 MiB, and all files together 8 MiB. |

A task on your own computer must name its output files. The ZIP is for cloud runs only. It leaves out files that are not under `out/`.

Use a relative path, such as `out/launch-brief.md`. Do not use an absolute path, a hidden file or `../`. Two paths that differ only in capital letters count as the same path.

### Named formats and limits

| Format | Limit for one file | Limit for all files in the group |
| --- | --- | --- |
| Markdown, text, JSON, CSV | 16 KiB | 64 KiB |
| HTML, PDF | 512 KiB for HTML, 10 MiB for PDF | 10.5 MiB |
| XLSX, DOCX, PPTX, PNG, JPG/JPEG, WebP, GIF, MP4 | 5 MiB, or 12 MiB for MP4 | 16 MiB |

An accepted format does not mean that every employee can create it. Check the employee's tools before you ask for a slide deck or a Word document.

## Check what Shiba saved

When the task completes, look under **Deliverables**, or select **Download artifacts ZIP** in **Run progress**. Each named file shows one of these states:

| State | Meaning |
| --- | --- |
| **Awaiting captured file** | The task has not finished. The file is not ready. |
| **Captured** | Shiba saved a complete file. The file passed the size check. |
| **Not captured** | Shiba has no file at that path. A file name in the answer does not mean that the file exists. |

Shiba also checks that JSON is valid and that a binary file matches its format. It does not check facts, sums or writing. Open the file, compare its claims with your sources and check the totals.

If a file is **Not captured**, read the error. Correct the path or ask for less, then send a new request. Do not rely on a partial file.

Images, MP4 videos, PDF, HTML and text files have a preview. For Office files you see the type and size, and you can download the file. A file can also show its SHA-256 hash, its version and the run that made it. It can show the employee profile and skill versions too. These details identify the file. They are not a quality score.

### Get files back in chat

You can start a task in Slack, Discord, Telegram or Microsoft Teams. Shiba then sends the named files to the same conversation. In Teams, you accept each file before Teams saves it. The ZIP stays in Shiba.

Shiba does not attach files in a Slack channel that is shared with another company. A Slack slash command does not get files either. For the file permission that Slack needs, see [Get files back in the thread](/docs/slack/#get-files-back-in-the-thread).

## Review a named deliverable

1. Download and read the file.
2. Under **Review decision**, choose **Approve** or **Request revision**. Keep **Pending review** if you have not decided.
3. For a revision, write a note of up to 500 characters. Say what to change and what to keep.
4. Select **Save review**. Check the text after **Current saved review**.

Saving a review records your decision. It does not start another run. Approving a file does not send it, publish it or allow any other action.

### Start the revision

1. Select **Create revision approval**. This button shows after you save a **Request revision** decision.
2. Open **Needs you** and read the request. It names the file version and your saved note.
3. Approve it to start the work.

If someone changed the review in another tab, Shiba shows the saved review and keeps your draft. Read it before you save again.

When a file has more than one version, **Version history** lets you download the earlier ones. Files with the same name from different tasks do not share a history. The ZIP has no review or version history.

### Share a file with a room

Select **Share to room** under a completed file, then choose the room. The people in that room can then see the file.

## Keep and share files in your library

Open **Library** to see your files, media, notes, pages and finished work in one place. Search it, or choose a tab for one type. A note, a page or a job opens on its own page.

Select **Generated** to see only what your AI employees and tools made: images, videos, reports, documents, charts and files from tasks. The card shows who made a file when Shiba knows it, and the description that you gave for an image or a video. You can use **Generated** together with a type, for example **Images**.

In your personal workspace, the Library also shows the files that an employee keeps between your tasks. The card says **Saved by** and the name of the employee. Only you can see them. To remove one, open the employee and select **Computer**, then use **Saved files**.

Open **Library → Files** for folders and uploads, or **Library → Notes** for your notes. **Scope** there shows either **Personal** or **Workspace** items.

To give the workspace a copy of a personal file or note:

1. Open **More actions** on the file or note.
2. Select **Copy to workspace** and confirm.

Only the person who created the item can copy it. Workspace members can read the copy, which appears at the top level of the **Workspace** scope.

- The original stays personal. A change to one never changes the other.
- If you copy an unchanged file again, Shiba says that it is already in the workspace. If you change it first, you get a second copy.
- If someone archived the workspace copy, restore it. You cannot copy the same version again.
- The upload size limit also applies to a copy.

When you delete a file, it moves to **Archived**. You can restore it from there. Shiba asks you to confirm when you delete one file. It does not ask when you delete several selected files at once.

## Keep downloads private

- **Named files** need access to the run.
- **Files in chat** follow the access rules of that chat. Start the task in a conversation where everyone may see all the files.
- **The artifact ZIP** has a signed link. Links expire after seven days. **Anyone with the complete ZIP link can download the archive.** Share it only with people who may see every file in it.

An expired link does not delete the stored files or any copy that someone downloaded. Download the work that you need while the link works.

## Related

- [Threads and results](/docs/dashboard/): follow a task from brief to result.
- [Pull request review](/docs/review/): review code changes.
- [Context and memory](/docs/context-and-memory/): save material to use again.
- [Runtime limits](/docs/runtime-limits/): see the other size and time limits.
