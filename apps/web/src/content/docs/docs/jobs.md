---
title: Jobs
description: Use a ready-made job to turn a call, a CSV file, a brief or an ads export into a draft. See what each job needs and what it does not do.
---

A job is ready-made work with a short form. You give it a call, a file or a brief, and you get a draft or an answer to check. Open **Employees**, then **Jobs**.

There are four jobs:

| Job | You give | You get |
| --- | --- | --- |
| [Call follow-up](#call-follow-up) | The text of a client call | A recap, a list of promises and an email to edit |
| [Ask a file](#ask-a-file) | A CSV file and one question | A number or a table, with the rows behind it |
| [Content](#content) | A brief, and earlier pieces if you have them | A post, an article or a newsletter |
| [Ads](#ads) | A CSV export from one ad account | What changed in spend and results for each campaign |

A job starts when you press its button. It needs no approval card, because it only returns text and numbers. No job sends an email, publishes a post or changes your ad account.

## Who can use it

- **In a team workspace,** every member can use Jobs, also people who joined by invitation. An owner or admin must [connect the company's AI key](/docs/team-workspaces/#chat-with-an-employee) first. That key pays for each job.
- **In your personal workspace,** jobs use the AI of the installation. A host can turn that off.

Only you can see your jobs. They are listed under **Your jobs**, also when they fail. The list shows your 50 newest jobs. Open one to read it again, or delete it for good.

A workspace has 100 job calls in 24 hours, shared by its members. Most jobs use one call. **Ask a file** can use up to three.

## Call follow-up

1. Enter a **Call title**.
2. Paste the **Transcript**, or select **Open a text file** for a `.txt`, `.vtt` or `.md` file. The limit is 128 KB.
3. Select **Write the follow-up**.

The draft has a recap, the promises, the decisions, the open questions and a follow-up email. Each promise names its owner and its date if the call gives them.

Shiba looks for each quote in your transcript. If the line is not there, you see **No matching line in the call. Check this one.**

Edit the email on the page, then copy it into your mail. Shiba does not send it and does not save your edits. It keeps the draft, but not the transcript.

## Ask a file

1. Choose a CSV file, or select **Upload a CSV**. An uploaded file is private to you.
2. Write one question of up to 500 characters, such as "Who is more than 30 days late, and how much do they owe?"
3. Select **Get the answer**.

The answer shows how Shiba read the question and which rows it used. You can also open the query. If the file cannot answer the question, Shiba says so.

Shiba compares each number in the sentence with the result. If they do not match, you see the numbers without a sentence.

| Limit | Value |
| --- | --- |
| Format | CSV with headers |
| Size | 10 MB |
| Rows | 200,000 |
| Columns | 50 |

**What the AI provider gets:** the headers, short lists of values, notes on the file, your question and the result. It does not get the full file. Shiba hides email addresses and phone numbers in the file's values. It does not hide what you write in the question.

## Content

1. In **What to write**, choose **Social post**, **Article** or **Newsletter**.
2. Write the **Brief**, up to 8,000 characters. Put every fact in it.
3. Paste two or three **Earlier pieces** if you want your own voice. The limit is 20,000 characters.
4. Select **Write the draft**.

Shiba asks the model to use only facts from the brief, and to mark a missing fact with `[add: ...]`. **Check these lines** lists each sentence with a number, a link or a quote that is not in your brief. This check does not find every wrong fact, so read the full text.

Edit the draft, then copy it or select **Save as a note**. The note is private to you. Your edits are lost if you do not save them. Shiba does not post the draft anywhere, and it does not keep your earlier pieces.

## Ads

1. Export a CSV from one ad account, split by day. It needs a day, a campaign and a spend column.
2. Choose the file, or select **Upload a CSV**. The limits are the same as for **Ask a file**.
3. In **Compare**, choose the last 7, 14 or 30 days. Include twice as many days in the export.
4. Select **Make the report**.

The report compares the period with the one before it. It shows spend, and also impressions, clicks, results and sales if the file has them. The table lists the 25 campaigns with the highest spend, and the total counts all of them.

Shiba adds up the numbers itself. The AI provider gets the campaign names and the totals, and writes a short summary. The report does not say why a number changed, and it does not tell you to change a budget.

**Tidy campaign links** on the same page gives tracking tags one form. It works in your browser and uses no AI.

## If a job fails

| Message | What to do |
| --- | --- |
| This workspace has no AI key yet. | Ask an owner or admin to add one in **Settings**. |
| This workspace used all its jobs for today. | Try again tomorrow. |
| The answer was cut off, so nothing was saved. | Use a shorter text. |
| This file has more than one currency. | Export one ad account at a time. |

Keep the page open while a job works. A job that stops before it finishes shows as **Failed** after ten minutes. Then start it again.

## Related

- [AI employees](/docs/employees/): chat with an employee when no job fits.
- [Give your first task](/docs/getting-started/): ask for files or code, with an approval.
- [Work with your team](/docs/team-workspaces/): connect the AI key and invite people.
- [Costs](/docs/costs/): see what you pay for.
