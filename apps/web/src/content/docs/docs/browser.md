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

Shiba asks for approval before it submits a form, and before most clicks and typing. For passwords and codes, use a [saved login](#use-a-saved-login), a [masked card](#enter-a-secret-once) or **Take over**.

Only the signed-in owner of the thread can see or control this browser. The audit log records each take-over and hand-back.

### When the browser closes

- It closes when the Chat reply ends, unless an approval is still waiting.
- It closes after three minutes with no action from you or Shiba. Watching does not reset the timer.

### Limits

- The browser stays on the hostname it opened first. A site that needs other hostnames might not work.
- The panel hides query parameters and fragments in the address.

## Use a saved login

Save a login once, then approve each use of it. Shiba never shows the password again after you save it.

1. Open the vault. In your personal workspace, go to **Extensions** and open the **Saved logins** tab. In a team workspace that you own or administer, go to **Extensions** and select **Browser logins**.
2. Select **Add login**. Enter a label, the exact site origin, such as `https://accounts.example.com`, a username and a password.
3. If the site asks for a code on the same page, add its **TOTP setup key**. This is the Base32 key, not the six-digit code.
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

Saved login works with a normal sign-in form in the main tab. Use **Take over** for a CAPTCHA, an embedded form or a login with several steps. Use it also when the form needs JavaScript to submit.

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
