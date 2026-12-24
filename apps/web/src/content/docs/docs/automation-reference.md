---
title: Automation reference
description: Create and change automations through the API, receive signed webhooks, and look up every trigger field, limit and operator setting.
---

Use this page to create automations through the API, or to send events from another service. To start from the app, read [Automations](/docs/automations/) or [Routines and reminders](/docs/routines-and-reminders/).

A trigger only asks for work. Every run still needs a person to approve it.

## Create an automation

Send `POST /api/automations` with your dashboard sign-in. An automation needs a task, a repository and at least one trigger.

```json title="Example automation"
{
  "id": "nightly-dep-audit",
  "prompt": "Audit dependencies for known vulnerabilities and report the checks run",
  "repoUrl": "https://github.com/org/web-app",
  "enabled": true,
  "triggers": [
    { "kind": "schedule", "cron": "0 2 * * *" }
  ]
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `prompt` | yes | The task. The prompt and the attached skills together can hold 3,500 characters. |
| `triggers` | yes | See [Trigger kinds](#trigger-kinds). One event starts at most one request. |
| `repoUrl` | for a repository task | A GitHub repository URL. |
| `executionTarget` | no | A repository or an artifact workspace. See [Work targets](#work-targets-and-pinned-instructions). |
| `id` | no | 1 to 64 letters, digits, `-` or `_`. Shiba creates one if you leave it out. |
| `name` | no | 1 to 120 characters. The default is the first line of the prompt. |
| `enabled` | no | The default is `true`. |
| `skipWhilePending` | no | The default is `true`: a schedule skips a run while the previous one waits for approval. |
| `customAgentId` | no | The employee whose instructions the run uses. |

An `id` that exists already returns `409`.

## Trigger kinds

| Kind | What it does | Fields |
| --- | --- | --- |
| `schedule` | Asks at set times. | `cron` (five fields), `timezone` (IANA, default UTC), `watch` |
| `github` | Asks when a verified GitHub event matches. | `events` (required), `repos`, `branches`, `authors`, `labels` |
| `slack` | Asks when a Slack message matches. | `channels`, `authors`, `textContains`, `burstWindowSeconds` (1 to 300, default 10) |
| `linear` | Asks when a Linear agent session event matches. | `teams` (team keys), `actions` (`created`, `prompted`) |
| `webhook` | Asks when your service sends a request. | `batchWindowSeconds` (1 to 300, off by default) |
| `manual` | Asks on **Run now** or `POST /api/automations/{id}/run`. | none |

- An empty or missing filter matches everything. Set `repos` on a `github` trigger, or events from every connected repository can start the task.
- Write GitHub events as `pull_request:opened`, or as `push` to match every action. A pull request must have all the listed `labels`.
- `textContains` matches when any one of the words is in the message.
- Two scheduled requests are at least five minutes apart. Shiba does not queue a backlog of missed times.

## Change or delete an automation

Send `PATCH /api/automations/{id}` to change `name`, `prompt`, `enabled`, `skipWhilePending` or the schedule. You cannot change the trigger kinds or the work target. Create a new automation for that. Send `DELETE` to the same address to remove one.

An automation with exactly one schedule trigger accepts a new schedule:

```json title="Schedule edit"
{
  "schedule": { "cron": "30 9 * * 1-5", "timezone": "America/New_York" }
}
```

If you leave out `timezone`, the schedule changes to UTC. The edit applies to future requests. It does not start or approve a run.

To change the employee, send `customAgentId` with `reviewCustomAgent: true`. To accept a changed profile of the same employee, send only `reviewCustomAgent: true`. To replace the attached skills, send `skillPins` with `reviewSkillPins: true`.

The v1 API (`/api/v1/projects/{id}/automations/{automationId}`) changes a schedule with `triggerKind: "schedule"` and a `schedule` object. Its `mode` is `daily`, `weekdays`, `weekly`, `monthly` or `cron`, and `timezone` is required. The `interval` mode returns `501`.

## URL watches

A `watch` on a schedule trigger asks for work only when a web page changes:

```json title="Schedule with a watch"
{
  "kind": "schedule",
  "cron": "0 * * * *",
  "watch": { "kind": "url", "url": "https://status.example.com/feed" }
}
```

At each scheduled time, Shiba reads the page and compares it with the last one.

1. The first successful read is the baseline. It asks for nothing.
2. A later change asks for a run, and adds the new content to the task.
3. The same content, or a failed read, is recorded as the last skip.

**The URL** must be public HTTPS, up to 2,048 characters. Shiba refuses a user name or password in the URL, a fragment, `localhost` and IP addresses. It also refuses query parameters that carry a secret, such as `token` or `api_key`.

**The read** stops after five seconds or 16 KiB, and Shiba tries once more. A larger page, a redirect or an error status counts as a failed read.

**The content** goes into the task, marked as untrusted. Shiba removes secrets and cuts it to fit the 4,000-character task limit.

An automation with a watch can have only one schedule trigger. Shiba cannot watch the result of a command or a script.

## Webhooks

An automation with a `webhook` trigger has two addresses. Use the signed one for a new integration.

| Address | How your service proves who it is | Use it for |
| --- | --- | --- |
| `POST /api/hooks/{id}` | A signature made with the hook secret | New integrations |
| `POST /api/automations/{id}/trigger` | The webhook secret in the `x-automation-secret` header | A service that cannot sign requests |

Create the automation through the API. The response shows both secrets, `hookSecret` and `webhookSecret`, **only once**. Save them in a secret store. Shiba does not accept a secret in the query string.

Webhook automations need `MODEL_CREDENTIAL_KEY` on the deployment. Without it, Shiba refuses to create one.

If you manage Cloudflare Access yourself, add both addresses to a **Bypass** policy. The Alchemy deployment adds them for you.

### Signed inbound webhooks

Send these headers with the request body:

| Header | Value |
| --- | --- |
| `X-Shiba-Timestamp` | The current time in Unix seconds |
| `X-Shiba-Delivery-Id` | An ID that is unique for each event, up to 256 characters, with no dots |
| `X-Shiba-Signature` | `sha256=<hex>` |

The signature is an HMAC-SHA256. The key is the full hook secret as text, with the `whsec_` prefix. The message is `timestamp.deliveryId.body`, with the exact body that you send.

```sh title="Send a signed webhook"
BODY='{"event":"build_failed"}'
TIMESTAMP=$(date +%s)
DELIVERY_ID=$(uuidgen)
SIGNATURE=$(printf '%s.%s.%s' "$TIMESTAMP" "$DELIVERY_ID" "$BODY" \
  | openssl dgst -sha256 -hmac "$HOOK_SECRET" | awk '{print $NF}')

curl -X POST "https://<your-worker-domain>/api/hooks/<automation-id>" \
  -H "X-Shiba-Timestamp: $TIMESTAMP" \
  -H "X-Shiba-Delivery-Id: $DELIVERY_ID" \
  -H "X-Shiba-Signature: sha256=$SIGNATURE" \
  --data-raw "$BODY"
```

Shiba also accepts Standard Webhooks. Send `webhook-id`, `webhook-timestamp` and `webhook-signature` with one or more `v1,<base64>` signatures, separated by spaces. The key is the base64-decoded part after `whsec_`. The message is `deliveryId.timestamp.body`.

| Status | Meaning | What to do |
| --- | --- | --- |
| `200` | Shiba accepted the delivery. `fired: 0` means a condition or limit skipped it. | Nothing |
| `200` with `duplicate: true` | Shiba completed this delivery ID in the last seven days. It asks for no second run. | Nothing |
| `401` | The signature is wrong, or the timestamp is more than five minutes off. | Check the secret and the clock |
| `409` | The same delivery is in progress. | Retry after 60 seconds |
| `413` | The body is over 32,000 bytes, or the task is over 4,000 characters. | Send less data |
| `503` | Storage or the queue is not available. | Retry |

The 4,000 characters cover the whole task: the prompt, the attached skills and your data. Shiba escapes `<`, `>`, `&` and `"`, so your data can take more room than you send. For a retry, keep the same delivery ID and make a new timestamp and signature.

Shiba marks signed data as untrusted in the task. The data cannot give tools, change settings or approve a run. The older `/trigger` address marks its data in the same way. The mark counts toward the 4,000-character task limit.

### Replace or stop a hook secret

- **Rotate secret** in **All tasks → Routines**, or `POST /api/automations/{id}/hook-secret`, creates a new secret. The old one stops working at once.
- **Revoke secret**, or `DELETE` on the same path, stops signed deliveries at once.

Both need a dashboard sign-in. They do not change the `x-automation-secret` value. To replace that one, delete the automation and create it again.

### Batch many deliveries

Set `batchWindowSeconds` on the trigger to join deliveries to `/api/automations/{id}/trigger` into one request. Shiba sends the batch on the first five-minute tick after the window ends. A full batch returns `429`: 32 deliveries or about 96 KB. Signed deliveries are never batched.

## Work targets and pinned instructions

| Target | Rules |
| --- | --- |
| Repository | If you send `repoUrl` too, both must name the same repository. |
| Artifact workspace | Leave out `repoUrl`; only schedule triggers are accepted. The run cannot open a pull request or change a connected app. |
| Connected app | Not ready. Shiba refuses it. |

**Employee.** Shiba saves the version of the employee's profile when you create the automation. If the profile changes, Shiba skips the request and records why. Review the change, then send `reviewCustomAgent: true`.

**Skills.** Shiba stores a copy of each attached skill, up to 16. A later edit in the skill library does not change that copy. If you turn off the original skill, the copy still works. Replace the skills on the automation when the instructions must change.

## Conditional requests

Add `runWhen` to a trigger to describe when it applies, in plain words:

```json title="Trigger with a condition"
{
  "kind": "github",
  "events": ["issues:opened"],
  "repos": ["org/web-app"],
  "runWhen": "The issue has the bug label"
}
```

A model checks the condition before the coding-run approval is queued. Without a clear yes, Shiba skips the request and records the reason. A failed check is also a no.

Shiba sends the event details to TypeSafe Noul when `TYPESAFE_API_KEY` is set. Otherwise it uses the Workers AI model in `ORCHESTRATOR_MODEL`. This check can cost money even when no run starts.

| Trigger | What the model sees |
| --- | --- |
| GitHub | Event, action, repository, branch, author and labels. Issue titles and bodies are not included. |
| Slack | Channel, author and the message text |
| Linear | Action, team and session ID |
| Schedule with a watch | The URL and the first 1,000 characters of the new content |
| Webhook | Only that a webhook arrived, not its data |

## Approval and limits

Every automated run needs approval by a person. A schedule, an event or a secret never gives that approval. The old `unattended` and `unattendedRepos` fields have no effect. A pull request needs a second approval of the finished changes.

| Limit or setting | Behavior |
| --- | --- |
| Requests per day | 20 for each automation per UTC day. You cannot change this number. Shiba refuses more and records the reason. |
| Schedule gap | At least five minutes. |
| Active runs | Five by default, or ten with `SHIBA_ELEVATED_CONCURRENCY=1`. Shiba can refuse a run above the limit. It does not promise to queue it. |
| `enabled: false` | Turns one automation off. Requests that already wait stay in **Needs you**. |
| `AUTOMATIONS_ENABLED` | Turns off all automations on the deployment with `false`, `0`, `off` or `no`. |

These limits do not cap your spending. Read [Costs](/docs/costs/) and set limits in your provider and hosting accounts too.

## Test before you go live

1. Send `POST /api/automations/{id}/test-run`, or choose **Start test run** in **All tasks → Routines**.
2. Approve the test run. Shiba refuses and lists every write that it tries.
3. Send one real event and confirm that an approval appears.

## Related

- [HTTP trigger](/docs/triggers/): queue a one-off task from any HTTP client.
- [API reference](/docs/api/): the other addresses that your own tools can call.
- [Readiness checklist](/docs/readiness/): check your deployment before you rely on it.
