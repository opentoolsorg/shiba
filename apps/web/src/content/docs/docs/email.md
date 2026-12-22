---
title: Email
description: Email a task to a Shiba mailbox, see where an approver decides, and set up which senders, mailboxes and employees may use email.
---

You can send Shiba a task by email. Write to a mailbox that your administrator set up, such as `dev@your-company.example`. Shiba replies with an approval number. Nothing runs until an approver accepts the request in the dashboard or in Slack.

Email tasks are for work on a GitHub repository. Email intake is off until an administrator [sets it up](#set-up-email-intake).

## Send a task

1. Write a new email from an address that your administrator allowed.
2. Send it to a Shiba mailbox.
3. Describe the task in the subject, the body, or both. Shiba joins them.
4. Include a link like `https://github.com/owner/repo`. You can leave it out if your administrator gave the mailbox a default repository.

The subject and body together can have at most 4,000 characters. Shiba reads the plain text only. It drops quoted history and signatures, and it does not pass attachments to the run.

Shiba replies in the same email thread with the approval number. The reply also links to **Needs you** when your installation has a dashboard hostname. If something is missing, such as the repository, the reply says what to add. In that case nothing is queued.

## Approval never happens by email

Email is easy to forge, so Shiba never treats an email as a decision. If you reply "approve", "yes" or "LGTM", nothing is approved. Shiba answers that email cannot decide, and the request stays pending. Any other reply in the thread is a new request that needs its own approval.

An approver decides in one of two places:

| Place | When it is available | Who can decide |
| --- | --- | --- |
| Dashboard **Needs you** | Always. It shows the full task. | People on `DASHBOARD_APPROVERS` |
| Slack approval card | When `SLACK_APPROVALS_CHANNEL` and `SLACK_BOT_TOKEN` are set | People on `SLACK_APPROVERS` |

After approval, the employee runs the task. Progress and results are in the dashboard.

If the work changes the repository, Shiba asks for a separate publication approval. Only then does it push the changes and open a pull request. That decision also happens in the dashboard or Slack, never by email. If you reject it, the finished work stays unpublished.

## Attachments on outgoing mail

An employee can attach files from Shiba when it sends or replies to mail. An administrator must set `SHIBA_EMAIL_ATTACHMENTS=1` first. Without that setting, Shiba refuses a request that has attachments.

- One message can carry up to 10 files, 10 MiB in total.
- The approval lists every file with its size.
- Shiba sends exactly those files. If a file changed or was removed after approval, Shiba does not send the mail.

## Set up email intake

This part is for the administrator of your installation.

1. **Route the address.** Send each address to the Worker with Cloudflare Email Routing, then register it as a mailbox. Follow [Connect a mailbox and chat apps](/docs/self-hosting/#connect-a-mailbox-and-chat-apps).
2. **Turn on replies.** Shiba replies through the `SEND_EMAIL` binding. Without it, requests are still queued but senders get no reply.
3. **Choose the employee.** Map each task mailbox to a saved employee with `EMAIL_TASK_EMPLOYEES`. Use the employee ID or slug. Other registered mailboxes still receive ordinary mail only.
4. **Allow the senders.** Set `EMAIL_TASK_SENDERS` to the exact addresses that may send tasks. If it is empty, task intake for these mailboxes is off.
5. **Set a default repository (optional).** Map a mailbox to a repository with `EMAIL_TASK_REPOS`.
6. **Name the approvers.** Put them in `DASHBOARD_APPROVERS`, and in `SLACK_APPROVERS` if you use the Slack card. An allowed sender can request work. That does not let them approve it.

```sh
EMAIL_TASK_EMPLOYEES={"dev@your-company.example": "engineering"}
EMAIL_TASK_SENDERS=alice@your-company.example,bob@your-company.example
EMAIL_TASK_REPOS={"dev@your-company.example": "https://github.com/owner/repo"}
```

Write mailbox addresses in lowercase in both JSON maps. A key with an uppercase letter never matches.

### Check the settings

`GET /api/setup/status` reports broken JSON, invalid senders, unusable mailbox keys and invalid repository URLs. It shows counts and setting names only, never your addresses or repositories.

This check covers Shiba's own settings only. It cannot prove that your DNS or Email Routing rule works. Only a real message proves that.

### Test it

1. Send a small request from an allowed address.
2. Check that the reply arrives in the same thread.
3. Check that **Needs you** shows the exact task.
4. Reply "approve" and check that the request stays pending.
5. Reject it in the dashboard and check that no run starts.

### Which mail is accepted

Shiba queues a request only when all of these are true:

- The mail reached a registered mailbox and was stored in its inbox.
- The first `Authentication-Results` header comes from Cloudflare (`mx.cloudflare.net`). It must say `dmarc=pass`, and SPF or DKIM must pass too. Shiba ignores later headers.
- There is one From address. It matches the SMTP envelope sender and is on the sender list.
- The mail is not automated. Shiba skips auto-replies, mailing lists and bulk mail, so it never answers a machine.

DMARC proves the domain, not the person. Forwarded mail, or mail with a different bounce address, usually stays in the inbox.

Mail that fails a check stays in the inbox as ordinary mail. The sender gets no reply, so nobody can use Shiba to send mail to strangers. If the same message arrives twice, Shiba queues it once.

## Per-employee addresses

An employee can have its own address, such as `scout@agents.your-company.example`. This works for employees in your personal workspace. Employees in a team workspace cannot have one yet.

1. Point the catch-all rule of your email domain at the Shiba Worker in Cloudflare Email Routing. Shiba does not create the zone, the DNS records or the rule.
2. Set `EMPLOYEE_EMAIL_DOMAIN` to that exact domain.
3. Turn the address on through the API. The dashboard has no control for it yet. Send `PUT /api/custom-agents/<employee-id>/email` with this body:

   ```json
   {
     "enabled": true,
     "localPart": "scout",
     "allowedSenders": ["alice@your-company.example"]
   }
   ```

4. Send a real message to the address to prove delivery.

If you leave out `localPart`, Shiba uses the employee's slug. `allowedSenders` takes up to 50 exact addresses. If it is empty, nobody can send tasks to that employee. When a message names no repository, Shiba uses the employee's `defaultRepoUrl`.

The rules above for authentication, senders, automated mail, length and approval apply here too. To turn the address off, send `DELETE` to the same path. Mail to an unknown, disabled or archived employee address is rejected with one shared answer, "Unknown address".

## Related

- [Approvals and control](/docs/approval-gates/)
- [Self-hosting](/docs/self-hosting/#connect-a-mailbox-and-chat-apps) for the mailbox route
- [Slack setup](/docs/slack-setup/) for the approval card
