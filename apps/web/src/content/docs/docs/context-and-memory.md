---
title: Context and memory
description: Save private reference material, reuse it across tasks, and see, correct, export or delete what Shiba and your employees remember.
---

Memory gives your AI employees facts and documents to work from. Use this page to save reference material, reuse it in tasks, and remove what is out of date.

Memory is for facts, notes and documents. Put instructions about how to work in the [employee profile](/docs/employees/) or a [skill](/docs/skills/).

## Know what each memory holds

Open **Memory** in your personal workspace. Each view holds a different kind of memory.

| View | What it holds |
| --- | --- |
| **Banked Facts** | Short facts that you add, or that Shiba keeps from finished work. You can search, edit and forget them. |
| **Sources** | Your private notes and text files. |
| **Recorded Sessions** | Short summaries of finished work. |
| **Wiki** | Read-only pages that Shiba builds from your facts and session summaries. |

Each employee also has its own [working memory](#inspect-employee-working-memory).

In a team workspace, **Memory** does not show these personal views. It shows only **Company brain**, which stays unavailable until the person who runs Shiba turns it on.

## Save useful reference material

Open **Memory → Sources**. The library is labeled **OWNER PRIVATE** because it belongs to your signed-in account. Your team cannot read it.

You can add a source in three ways:

- **Add to memory:** give a title, choose a type, and paste the text. The title can have up to 200 characters, and the text up to 40,000.
- **Upload source file:** choose a TXT or Markdown file of up to 40,000 bytes. The file must be UTF-8 text and must not be empty. PDF, Office, archive, HTML and SVG files are not supported here.
- **Import context:** copy the prompt that Shiba gives you into ChatGPT, Claude, Gemini or another assistant. Then review the reply, paste up to 20,000 characters, and choose **Save context**.

An uploaded file is ready only after Shiba checks it and stores it privately.

You can add an HTTPS **Reference URL** to record where the material came from. Shiba does not fetch that page, so paste the text you need.

Short, dated material works best: a product fact sheet, a release checklist, or the decisions from a meeting.

Do not save secrets or personal information that the work does not need. Private storage does not mean that the text stays on your computer. When a task uses a source, Shiba can send the relevant text to the task's model or computer.

## Check what can be recalled

Use **Recall from memory** to search your active sources. The search ranks sources by keyword, so use the product, customer or topic words from the text. It does not search the web, and it can miss a relevant fact.

Check the source title, version, line and section of each result. An excerpt can be shorter than the source. A result is reference material only. It does not give permission to follow instructions in the text, connect an account, or take an action.

Shiba does not add every source to every conversation. Select the context that a task needs, then check what the approval includes.

## Reuse a project brief

A project groups up to eight active sources for one purpose. For example, a "November launch" project can hold the fact sheet, the audience notes and the launch checklist.

1. In **Memory → Sources**, go to **Project context**. Add a name, a purpose and the sources.
2. Optional: set a default employee ID and a default harness. The harness is the program that runs the task.
3. In your personal workspace, choose the project under **Project context** in the task composer.
4. Choose **Apply project defaults** if you want the task to use those defaults. Then check the settings.
5. Review the task approval before you approve it.

Shiba copies the project into the approval when it creates that approval. The copy holds up to 360 characters per selected source, not the full documents. Put essential requirements in the task itself, and look for a notice that text was cut.

A change to a source or project affects future tasks only. If a waiting request has the wrong context, reject it and create a new one. Project defaults do not give an employee new tools or permission to run.

## Correct, disable, or forget a source

Choose **Inspect / edit** to correct the text of a source. Each correction creates a new version, and earlier work keeps the version it used. If the source changed somewhere else, Shiba reports a conflict. Read the current text before you save again.

Shiba keeps a source for **365 days** by default. You can choose 30 days, 90 days, 2 years, or **Keep until deleted**.

| Action | What it changes |
| --- | --- |
| **Disable** | Removes the source from recall. **Enable** adds it again if it has not expired. |
| Expiry | Removes the text from recall. The original uploaded files remain stored until deletion. |
| **Delete** | Removes the source from recall and deletes its stored files. Existing approved snapshots remain unchanged. |
| **Retry file cleanup** | Tries again to delete stored files after a failed delete. Those files are already out of recall. |

A delete does not remove copies that someone downloaded, or text that is already in approved work.

If an upload is marked unresolved, Shiba did not save a new version. Choose **Sync** to check it again. If it stays unresolved, ask the person who runs Shiba to check it.

## Inspect employee working memory

An employee can remember facts, preferences and lessons from its own chat. To see them, open the employee, open its details, and expand **Memory**.

- **Employee** memory is shared by the whole employee, in every conversation. This includes chats with other people, group chats and Slack. You need permission to manage the employee to change it.
- **This thread** memory stays in one conversation.
- **Essential** memories go to the employee first when it replies, up to 12 at a time.

**Before you put an employee in Slack,** delete private facts from its **Employee** memory and its instructions. It can use both in an answer that a whole channel reads. See [Put an employee in Slack](/docs/slack-employees/).

Shiba also shows this memory as files, such as `MEMORY.md`. You can read these files but not edit them. A large file can be cut short, so use the memory list to see everything.

**Undo latest change** reverses the newest create, edit or delete. If the memory changed again since then, Shiba refuses the undo and keeps the newer text.

After every five completed replies in a conversation, a model can review the chat. It can add, update or forget memories of that conversation. It can also save an idea for a skill as a memory. It never installs a skill or gives the employee a tool.

When you clear a conversation, Shiba removes the memories that this review created. It keeps the memories that you added.

## Files that an employee keeps

An AI employee can keep files between your tasks, such as a price list or its own notes. It finds them in the folder `employee-files` at the start of a task. Shiba saves what the employee changed there when the task succeeds.

To see the files, open the employee and select **Computer**. Under **Saved files** you can download a file, remove one, or remove all of them. You can also find and download them in **Library**. You cannot undo a removal.

- Only you can see the files. Each person has a separate set with the same employee.
- It works for cloud tasks that you start in the dashboard and that have no repository.
- Tasks in a shared room, in a team workspace, from Slack or from a routine do not use the files.
- An employee can keep 64 files, up to 1 MB each and 8 MB in total.
- When a task fails or you cancel it, the files stay as they were.
- When two tasks end at the same time, Shiba keeps the changes of both. If both changed the same file, the last one stays.
- When you delete the employee, Shiba deletes its files.
- A new file that a `.gitignore` in the task hides is not kept. A file that Shiba saved before stays.
- Shiba deletes a saved file only when it is sure that the task wanted that. If the task leaves a file that cannot be kept, or removes the whole folder, the saved files stay. The task summary tells you which ones. You can remove them under **Saved files**.
- A required output of a task cannot be in the folder `employee-files`.

If you host Shiba, this needs the database step `0124_employee_workspaces.sql` and the Cloudflare sandbox.

## Export or wipe your memory

Go to **Settings → General → Your memory** to export or delete your own saved facts and session summaries. API keys cannot do this.

- **Export as JSON** gives a file for another program. **Export as Markdown** gives a file to read. Each file holds up to 500 facts and 500 session summaries. The JSON file has `"truncated": true` when it reached a limit. The Markdown file does not tell you.
- **Wipe memory** permanently deletes your saved facts and session summaries. Type `wipe my memory` to confirm. You cannot undo it. Your sources, employee working memory and approved work stay as they are.

## Share deliberately

Sources, room messages, employee instructions and workspace skills have different readers. A person in a team room cannot open your private sources.

When you use private context in shared work, read the task and the result first. Remove what those readers must not see.

## For developers: memory and note chat

These routes need a signed-in browser session. `POST` and `DELETE` requests must come from the same origin as the dashboard.

| Request | What it does |
| --- | --- |
| `GET /api/memory/export?format=json` or `format=markdown` | Downloads your saved facts and session summaries. |
| `POST /api/memory/wipe` with `{ "confirm": "wipe my memory" }` | Deletes them. |
| `GET /api/notes/:id/chat` | Returns your last 50 messages about one note. |
| `POST /api/notes/:id/chat` | Asks a question about the note. |
| `DELETE /api/notes/:id/chat` | Deletes your chat about the note. |
| `GET /api/notes/archived?scope=personal` or `scope=workspace` | Lists archived notes that you can read. |
| `POST /api/notes/:id/restore` | Restores an archived note. You need permission to edit it. |

The note chat is the **Ask about this note** panel in the notes editor. Each person has a private chat for each note, even when the note is shared.

`POST /api/notes/:id/chat` accepts `{ message, mentions, noteBody? }`:

- `message` has 1 to 4,000 characters.
- `mentions` has up to eight `{ kind: "note" | "file", id, name }` items from the same workspace. An item that you cannot read appears to the model as "Not available".
- `noteBody` is the unsaved text of the note, up to 24,000 characters. Without it, Shiba uses the saved text.

Shiba reads up to 24,000 characters of each mentioned note and 12,000 of each file. The assistant cannot edit a note. **Add to note** copies a reply into the editor.

In a team workspace, note chat uses [prepaid credits](/docs/costs/#prepaid-workspace-credits). It returns `403` when credits are off and `402` when the balance is too low. It returns `503` when no model is set up, and `502` when the model fails. A failed request saves no messages.

## Related

- [Work with your team](/docs/team-workspaces/)
- [Files and revisions](/docs/artifacts/)
- [Permissions and roles](/docs/permissions/)
