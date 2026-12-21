---
title: Linear setup
description: Send delegated Linear issues to a self-hosted Shiba as tasks for approval, and see what the Linear connection cannot do yet.
---

This guide is for the person who runs Shiba. For everyday use, see [Linear](/docs/linear-agent-session/).

Linear support is not proven with live workspaces yet. Test it with a small issue before your team relies on it.

## What you get

- An issue that someone delegates to Shiba becomes a task.
- A follow-up message in the Linear session can become a task too.
- Each task waits for approval in Shiba. Delegating an issue is not approval.

Results do not go back to Linear. You read the result and any pull request link in Shiba.

## What you need

- Admin access to your Linear workspace.
- Access to your deployment's secrets. See [Configuration](/docs/configuration/).
- One GitHub repository for all Linear tasks. A private one needs [GitHub setup](/docs/github-setup/).
- A connected model. See [Model authentication](/docs/model-auth/).
- Your email in `DASHBOARD_APPROVERS`, so that you can decide the request in Shiba.

| Setting | Needed | What it is for |
| --- | --- | --- |
| `LINEAR_WEBHOOK_SECRET` | Yes | Checks that events come from Linear |
| `LINEAR_DEFAULT_REPO_URL` | Yes | The `https://github.com/owner/repo` address where the work happens |
| `LINEAR_API_KEY` | No | Posts a first note in the Linear session |
| `LINEAR_OAUTH_ACCESS_TOKEN` | No | Used for that note when no API key is set |

## Steps

1. Create a Linear application for your agent. Follow [Linear's agent guide](https://linear.app/developers/agents) and its [OAuth guide](https://linear.app/developers/oauth-2-0-authentication).
2. In the application's webhook settings, turn on **Agent session events**.
3. Set the webhook URL to:

   ```text
   https://your-shiba.example.com/api/linear/webhook
   ```

4. Save Linear's signing secret as `LINEAR_WEBHOOK_SECRET`. Never put it in the URL.
5. Set `LINEAR_DEFAULT_REPO_URL`.
6. Deploy your changes.
7. If a login service protects your Shiba address, let this path through. Shiba checks the signature itself.
8. Install the application in your Linear workspace.

`LINEAR_ALLOW_UNSIGNED_WEBHOOK` is only for tests on your own computer. Never set it on a public address. It lets anyone send tasks.

## Check that it works

1. Delegate a small test issue to the agent.
2. Open **Approvals** in Shiba. Check the task text and the repository.
3. Reject it. No work should start.
4. Delegate a second issue, approve it and read the result in Shiba.

If you publish pull requests, the task asks for one. That needs a second approval after the work is done.

## If it fails

| What you see | What to do |
| --- | --- |
| Webhook answer `503`, `Webhook is disabled` | Set `LINEAR_WEBHOOK_SECRET` and deploy. |
| Webhook answer `401` | The secret in Shiba is not the one Linear uses. |
| Webhook answer `400`, unrecognized payload | The event is not an agent session event. Check the event type in Linear. |
| Webhook answer `200`, but no task | Set `LINEAR_DEFAULT_REPO_URL`. Then check the Worker log. |
| No first note in Linear | Check the API key. The task can still be waiting in Shiba. |
| Two tasks for one issue | An automation also matches the event. Turn one of them off. |

## Current limits

- All delegated issues use one repository.
- Only the first follow-up in a session creates a new task. Later ones return that same request.
- The first note in Linear means that Shiba received the session. It does not mean that work started.
- This version sends an OAuth token without the `Bearer` prefix that Linear expects. The first note can fail for that reason.

## Related

- [Linear](/docs/linear-agent-session/): how your team delegates an issue
- [Approvals](/docs/approval-gates/): what an approval allows
- [Automations](/docs/automations/): start other work from an event
