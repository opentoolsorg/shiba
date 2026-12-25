---
title: Browser live view
description: Watch an employee use a cloud browser in Chat, take over the tab when a site needs you, and approve a saved login safely.
---

Turn on Browser in Chat to let Shiba open a public website while you watch. You can take over the tab at any time. The browser runs in the cloud. It does not share tabs, cookies or passwords with the browser you use to open Shiba.

Browser works only in your own private threads. Shared rooms cannot use it.

## Watch or take over

1. Open a thread in Chat. In the message box, select **Add to message** (the plus button) and turn on **Browser**.
2. Ask Shiba to open a public website. A **Browser** panel appears in the thread and shows the page and its address. On a small screen, open the run details to see it.
3. Select **Take over** to click, scroll or type in the tab yourself. Shiba's browser tools pause while you have control.
4. Select **Hand back** to return control, or **Stop** to close the browser and clear its website session.

If **Browser** is greyed out, it is not configured on your installation. Ask your administrator.

Shiba asks for approval before it submits a form, and before most clicks and typing. It never types into a password or code field, also after you approve. For those, use a [saved login](#use-a-saved-login), a [masked card](#enter-a-secret-once) or **Take over**.

Only the signed-in owner of the thread can see or control this browser. The audit log records each take-over and hand-back.

### When the browser closes

- It closes when the Chat reply ends, unless an approval is still waiting.
- In Chat, it closes after three minutes with no action from you or Shiba. Watching does not reset the timer.
- The browser of an AI employee waits 15 minutes when a page needs a person, or when a person takes over.

### Limits

- The browser stays on the site it opened first, such as `example.com` with all its hosts. It can also load common file hosts and open the sign-in pages of Google and Microsoft. Other sites are blocked.
- A site that signs in through another company, such as Okta, might not work.
- The panel hides query parameters and fragments in the address.
- Shiba closes pop-up messages of a page for you, and answers **Cancel** to a question.

## Help an AI employee

An AI employee has its own browser. When a page asks for a sign-in or a human check, the employee sends you a link and stops.

1. Open the link. You can also open the employee and select **Setup**, then **Browser**.
2. Select **Take over** and do the step on the page yourself. Never type the password in the chat.
3. Select **Hand back**. Shiba saves the cookies of that site, encrypted, for this employee.
4. Tell the employee to continue. The next time, it opens the site with the saved sign-in.

You have 15 minutes. After that, ask the employee to open the page again.

Shiba looks for a password, a code, a human check, or a request to approve the sign-in on your phone. Some sites ask only for the username first. Shiba knows such a page when the site marks the field as a username, or when the title or address says "sign in" or "log in". If you get no link, open the employee's browser yourself and select **Take over**.

If the browser is already closed when you open the link, the panel says so. Ask the employee to open the site again.

### Remove a saved sign-in

When you revoke a saved sign-in, it counts for the whole site, such as `example.com` with all its addresses. A browser that is still open cannot save the sign-in again. Shiba saves no new sign-in for that site until you add one of its addresses again under **Browser profiles** in the tool policy of the employee. This does not sign you out on the website itself.

When you sign in through Google or Microsoft, Shiba saves only the sign-in of the site itself. It does not keep your Google or Microsoft session.

In a team workspace, only people who manage the employee can see or control its browser.

An employee has one browser. While one conversation uses it, another conversation gets a message that the browser is in use. It is free after three minutes with no action, or when you select **Stop**. When a page needs a person, or when you take over, it stays in use for up to 15 minutes.

## Use a saved login

Save a login once, then approve each use of it. Shiba never shows the password again after you save it.

1. Open the vault. In your personal workspace, go to **Apps** and open the **Saved logins** tab. In a team workspace that you own or administer, go to **Apps** and select **Browser logins**.
2. Select **Add login**. Enter a label, the exact site origin, such as `https://accounts.example.com`, a username and a password.
3. If the site asks for a code, add its **TOTP setup key**. This is the Base32 key, not the six-digit code.
4. Copy the login ID.
5. In Chat with **Browser** on, ask Shiba to open the site and sign in with that ID.
6. Check the live address, then approve the sign-in within two minutes. After that, ask Shiba to try again.

| Login | Who can use it |
| --- | --- |
| Personal | You, in your own private Chat |
| Team workspace | A workspace owner or admin, in their own private Chat |

Shared rooms, unattended work and MCP clients cannot use saved logins. A person must approve every use in Chat. If someone changes the login after you approve, that approval no longer counts.

### Which sites work

The page and the form must both match the saved HTTPS origin. A sibling host, a different port or a redirect to another origin does not match.

Saved login works with a normal sign-in form in the main tab. The site can ask for the username, the password and the code on one page or on separate pages. Use **Take over** for a CAPTCHA or an embedded form. Use it also when the form needs JavaScript to submit.

If the site asks for a code and the login has no TOTP setup key, the sign-in is not finished. The browser stays open. Select **Take over**, enter the code, then select **Hand back**.

### Enter a secret once

Shiba can also ask you for one secret, such as a code, without a saved login. A card shows the exact site and a masked field. Check the site, enter the secret, then select **Seal and approve** within two minutes. Never paste a password or code into the chat itself.

## Record a demonstration

You can show Shiba how to do a task on a site.

1. Select **Take over**, then **Record demo**.
2. Do the steps, then select **Finish demo**.
3. Review the draft in **Skills**. It stays off until you enable it.

Shiba masks text that you type into fields it recognizes as sensitive. Other text becomes part of the draft. Check the draft for private data before you enable it.

## Where credentials go

- Shiba encrypts saved passwords and TOTP keys, and never returns them after you save them.
- After you approve, Shiba decrypts the password and works out the code if one is needed. Only the website's sign-in form receives them.
- The result tells the employee the login label, the origin and whether sign-in seemed to work. It does not include the password or the TOTP key.
- After a saved login or an entered secret, Shiba cannot take screenshots of the page. You can still see the tab in your private panel.

The browser runs in Cloudflare Browser Rendering, apart from the coding sandbox. The model cannot read its cookies. Browser tools do not start a sandbox or change repository permissions.

## Related

- [Cloud computer](/docs/computer/) for a full desktop inside an approved run
- [Connections and tools](/docs/connections/) for apps that Shiba can connect to directly
- [Approvals and control](/docs/approval-gates/)
