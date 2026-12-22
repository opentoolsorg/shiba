---
title: Security
description: Learn who can reach your Shiba installation, where each credential stays, what a run can reach, and what Shiba does not protect.
---

This page is for the person who hosts Shiba. It shows how sign-in, credentials, sandboxes and automations are protected, and where each protection ends.

These rules are in the code and have tests. The tests do not prove that your own installation is safe. Check your live address and your accounts before you use private work. The [readiness checklist](/docs/readiness/) shows what is verified.

## Before you go live

1. Set up sign-in before you make the app public. A secret web address is not protection.
2. Open the live address without signing in, and confirm that the API refuses you.
3. Give each credential the smallest access that works.
4. Fill in the approver lists, and keep them short.
5. Read the limits of any optional model sign-in before you turn it on.

One installation belongs to one account. Shiba does not isolate different customers from each other in one installation.

## Who can sign in

Shiba supports two ways to sign in:

- **Cloudflare Access.** Set `ACCESS_AUD`. Shiba then checks the issuer, signature and audience of each Access token before it uses the email. It never trusts an email header that a client sends. `REQUIRE_ACCESS` without `ACCESS_AUD` lets nobody in through Access.
- **Built-in login (Better Auth).** Shiba checks the signed-in session. See [Single sign-on](/docs/single-sign-on/).

If you set up neither, only requests on the local machine work. A deployed API refuses every request that needs a sign-in.

**Every Access user is an operator.** Shiba treats each person that your Access policy admits as a deployment operator. Admit only people who may change the whole installation. With the built-in login, an invited person is not an operator.

Some routes do not use the sign-in. Slack, GitHub and other webhooks use signatures or secrets. MCP, the v1 API and local computers use tokens. If Cloudflare Access is in front of these routes, add a matching policy or bypass.

`OPEN_DASHBOARD=1` shows only the empty app page and its assets to visitors. It gives no access to private data, and nobody can start work with it.

Sign-in is only the first check. Roles, rooms, tools and approvals have their own checks. See [Permissions and roles](/docs/permissions/).

## Who can approve

| Setting | Who it lists |
| --- | --- |
| `DASHBOARD_APPROVERS` | People who can decide shared approvals in the app, such as email tasks and automations. |
| `SLACK_APPROVERS` | People who can decide on a Slack card. |
| `TELEGRAM_APPROVERS`, `DISCORD_APPROVERS`, `TEAMS_APPROVERS` | People who can decide in that chat app. |

An empty list means that nobody on that channel can approve. A person can still approve a task that they started in their own session.

Shiba verifies the signature of each Slack request. It refuses a request that is more than five minutes old. A signature proves that Slack sent the request. The list proves that the person may approve.

## Where credentials stay

Model and GitHub credentials stay on the Worker by default. The container gets a placeholder, and the Worker adds the real credential when a request leaves.

| Traffic | What the container has | Where the real credential is |
| --- | --- | --- |
| Model API keys | A dummy key | On the Worker, or in your AI Gateway. |
| ChatGPT plan, with Sign in with ChatGPT | A placeholder token | In a per-user store on the Worker, which also refreshes it. |
| GitHub repository | Nothing | `GITHUB_TOKEN` on the Worker. |

There are exceptions:

- **Environment variables.** Values that you add to a run enter its container. The code in that run can read them. See [Task settings](/docs/task-settings/#environment-variables).
- **Antigravity subscription.** This option stores a Google sign-in inside the container, where repository code can read it. Do not use it with repositories that you do not trust.
- **Runs on your own computer.** They run outside the sandbox and use the coding tool's sign-in on that computer.
- **Other optional sign-ins.** Each one has its own limits. Read [Model authentication](/docs/model-auth/) and [Configuration](/docs/configuration/) first.

Do not move the ChatGPT sign-in or its token refresh into a sandbox.

## What a run can reach

On the default Cloudflare sandbox, a run can reach only the hosts on its list. The list holds the host of the selected model, and GitHub for a repository task. Shiba refuses all other hosts.

`registry.npmjs.org` is not on the default list, so `npm install` does not work inside a run. This is on purpose. A package registry is also an easy way to send data out.

**Other sandbox providers may not have this protection.** Shiba cannot enforce the list on `docker-local`, and it is not verified for ComputeSDK. Do not run untrusted code there. See [Sandbox providers](/docs/sandbox-providers/).

### One repository for each run

A run starts with no access to GitHub. Before the clone, Shiba opens one path: the approved repository. Requests to any other repository get a `403` and no token. This includes names that start the same way, such as `/owner/repo-evil`.

From inside the container, access to that repository is read-only. Shiba pushes changes from the Worker, after a person approves the publication.

## Employees in Slack

An employee can answer in Slack through its own Slack app, or in one channel of the shared app. There is no approval card for each answer.

- **Who can ask.** Full members of the connected Slack workspace. Guests, people from other companies and channels that are shared with another company get no answer.
- **What it uses.** The employee answers from its instructions, its memory and the conversation. It cannot read your Shiba files, notes or company brain facts there. It cannot start coding tasks from these conversations or ask another employee.
- **Connected apps.** They are off until a person selects **Let it use my connected apps**. Then every full member of that Slack workspace can ask for actions with that person's accounts. The employee's tool rules still apply. An action that needs approval waits in Shiba.
- **Where the Slack keys stay.** Shiba encrypts the bot token and the signing secret of an employee's own app, and saves them in its database. This needs `MODEL_CREDENTIAL_KEY`. The shared app uses the `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` secrets on the Worker. **Remove** erases the saved keys of an employee's app.

> **Remove private facts first.** An employee can use its instructions and its employee-wide memory in a Slack answer. Everyone in the channel can read that answer.

See [Put an employee in Slack](/docs/slack-employees/).

## Automations cannot approve work

An automation only asks for work. These limits apply:

1. **Every allowed workspace run requires human approval.** The old `unattended` fields do not skip this.
2. **Targets are limited.** An automation for an artifact workspace runs on a schedule only. It cannot open a pull request or change data in a connected app.
3. **Each automation has a daily limit.** The default is 20 requests in a UTC day.
4. **You can turn them off.** Choose **Disable** next to one automation, or set `AUTOMATIONS_ENABLED=false` for all of them.

**Disable** stops new requests only. Reject the requests that already wait, and cancel the tasks that run.

**One exception is a follow-up review.** When new commits reach a pull request that Shiba opened, its read-only review can start again under the first approval.

A trigger can have a `runWhen` condition. Shiba sends the condition and event details to an AI service before anyone approves. It uses TypeSafe if `TYPESAFE_API_KEY` is set, and Workers AI if not. This check can cost money even when no run starts. An error or an unclear answer means no run. See the [automation reference](/docs/automation-reference/).

## Other protections

- Shiba accepts only `https` GitHub addresses with no credentials in them.
- Shell arguments are quoted before they run.
- An approval shows the exact input that will run, not a summary.
- A failed run cannot show as a successful one.
- Shiba limits output and hides known secret patterns. It cannot find every secret. Never put secrets in tasks or repositories.
- A cancelled run stays cancelled, even if a late result arrives. Container cleanup can fail, so check the status.

## Data that stays

- **Run history.** When you clear it, Shiba cancels active runs and removes the run list. Other stored data can remain.
- **Conversations.** When you clear a conversation, its work does not stop. Cancel the work first.
- **Memory.** Employees stop using a source after it expires. The uploaded file and approved copies remain.
- **ZIP links.** A link to a ZIP of results works for seven days. Anyone who has the full link can use it.

Decide how long you keep data before you use private repositories. See [Context and memory](/docs/context-and-memory/) and [Files and revisions](/docs/artifacts/).

## Review what comes back

Treat all output as untrusted. Read the changes and run the tests. A publication opens a pull request and never merges it.

Shiba checks the captured files against the approved snapshot. If the capture is not complete, the publication fails. A shortened diff on screen is not the full change, so review the full diff.

## Source

- Sign-in: `apps/backend/src/request-auth.ts`, `apps/backend/src/access-jwt.ts`, `apps/backend/src/team-member-auth.ts`
- Approvers: `apps/backend/src/approval-resolve-auth.ts`
- Outbound traffic: `apps/backend/src/egress.ts`, `apps/backend/src/sandbox/outbound-config.ts`
- Tool policy: `apps/backend/src/employee-tool-policy.ts`
- Automations: `apps/backend/src/automations.ts`

Cloudflare guides: [Access](https://developers.cloudflare.com/cloudflare-one/access-controls/), [service tokens](https://developers.cloudflare.com/cloudflare-one/identity/service-tokens/), [sandbox outbound traffic](https://developers.cloudflare.com/sandbox/guides/outbound-traffic/) and [AI Gateway](https://developers.cloudflare.com/ai-gateway/).

## Related

- [Readiness checklist](/docs/readiness/): what is verified, and what you must test.
- [Permissions and roles](/docs/permissions/): what each role can do.
- [Configuration](/docs/configuration/): all settings and secrets.
