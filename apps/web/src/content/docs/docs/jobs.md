---
title: Jobs
description: Use a ready-made job to turn a call, a CSV file, a brief, an ads export or a web page into a draft. See what each job needs and what it does not do.
---

A job is ready-made work with a short form. You give it a call, a file, a brief or a web page, and you get a draft or an answer to check. Open **Employees**, then **Jobs**.

There are five jobs:

| Job | You give | You get |
| --- | --- | --- |
| [Call follow-up](#call-follow-up) | The text of a client call | A recap, a list of promises and an email to edit |
| [Ask a file](#ask-a-file) | A CSV file and one question | A number or a table, with the rows behind it |
| [Content](#content) | A brief, and earlier pieces if you have them | A post, an article or a newsletter |
| [Ads](#ads) | A CSV export from one ad account | What changed in spend and results for each campaign |
| [SEO](#seo) | A search phrase, and a page address if you have one | A brief for the person who writes the page |

A job starts when you press its button. It needs no approval card, because it only returns text and numbers. No job sends an email, publishes a post, or changes your ad account or your website.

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

## SEO

1. Enter the **Page address** of one public page of your site. Leave it empty for a new page.
2. Enter the **Search phrase** that people type to find the page, up to 120 characters.
3. Select **Write the brief**.

The brief has the question behind the phrase, a title, a description and an outline. It can also list what a reader still misses, and links to other pages of your site.

If you gave an address, Shiba reads that page one time and checks its basics. Examples are the title, the main heading and whether search engines may show it. Shiba does not run the page's scripts, so it can miss text that a script adds.

**Check these lines** lists each sentence with a number, a link or a quote that is not on the page or in the search results. Copy the brief, or select **Save as a note**. The note is private to you.

**What leaves Shiba:** the search service gets the phrase and the name of your site. The AI provider gets the phrase, the text of the page and the search results. To compare your page with others, the host must set up [web search](/docs/configuration/). Without it, the brief uses only your page, and a new page is not possible.

**Not sure which page?** Shiba can list the pages that lost clicks:

1. In Google Search Console, open **Performance**, turn on **Compare** and export the report in English.
2. Choose the file `Pages.csv`, or select **Upload a CSV**.
3. Select **Find the pages**. No AI reads this file.

The list shows up to 25 pages, with the largest loss first. Select **Write a brief** beside a page to use its address. Shiba does not connect to Search Console, changes nothing on your site and promises no rank.

## If a job fails

| Message | What to do |
| --- | --- |
| This workspace has no AI key yet. | Ask an owner or admin to add one in **Settings**. |
| This workspace used all its jobs for today. | Try again tomorrow. |
| The answer was cut off, so nothing was saved. | Use a shorter text. |
| This file has more than one currency. | Export one ad account at a time. |
| This file lists search phrases, not pages. | Use the file `Pages.csv` from the same export. |
| This is not the address of a public web page. | Use an address that starts with `https://`. |

Keep the page open while a job works. A job that stops before it finishes shows as **Failed** after ten minutes. Then start it again.

## Related

- [AI employees](/docs/employees/): chat with an employee when no job fits.
- [Give your first task](/docs/getting-started/): ask for files or code, with an approval.
- [Work with your team](/docs/team-workspaces/): connect the AI key and invite people.
- [Costs](/docs/costs/): see what you pay for.
