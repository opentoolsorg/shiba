---
title: Swarm desk
description: See every run on one board with four lanes, start a task from a Linear or Sentry link, and manage the same runs through the REST API.
---

The Swarm desk shows your existing runs as cards in four lanes. Use it to see what waits, what runs and what needs your review. It shows the same runs as the rest of the app.

The Swarm desk works only in your personal workspace. Runs from a team room show in that room.

To open it, go to **Work**, open the **Work directory** and choose **Swarm**. You can also open `/swarm/` on your Shiba address.

## Read the board

| Lane | What it holds |
| --- | --- |
| **Backlog** | Runs that wait to start. |
| **In progress** | Runs that work now. |
| **Needs review** | Completed runs, with or without a pull request. |
| **Archived** | Runs that failed, stopped or were cancelled, and runs that you archived. |

Each card also shows a mode, which tells you the role of the run:

| Mode | Role | What it does |
| --- | --- | --- |
| **Den** | `orchestrator` | Plans and hands out work. It does not edit the repository. |
| **Build** | Every other role, such as `fixer` | Works in the sandbox. |
| **Review** | `reviewer` | Reads the changes. |

On a card, select **Show summary** for the details, or **Open run** to go to the run. Use **Search threads** to filter by title, repository, run ID or issue key.

**Mark resolved** moves a completed run to **Archived**. It does not approve anything, and it does not publish a pull request.

## Start a task from a link

1. Paste one of these into the box at the top of the desk:
   - A Linear issue URL.
   - A Linear key and title, such as `ENG-123: Fix the login`.
   - A Sentry issue URL.
   - A task in plain text.
2. Select **Use as task**. The text moves to the message box in **Chats**.
3. Complete the task and send it. It still needs your approval before it runs.

Shiba reads only the link or text that you paste. It does not open Linear or Sentry to get the issue, so add the details that matter.

## Share links are not ready

The **Share** button and `POST /api/swarm/share` do not give you a working link yet. Without `SWARM_SHARE_SECRET` on the Worker, they return an error. With it, they create a link that lasts 7 days, but the link always answers `404`. Send a screenshot or a pull request link instead.

## Know the limits

- The number of runs at the same time has a limit. See [Tasks at the same time](/docs/runtime-limits/#tasks-at-the-same-time).
- The board shows run records. It has no video and no machine snapshots.
- Linear and Sentry work here by paste only. For events that start work, see [Triggers](/docs/triggers/).

## Use the REST API

A script can manage the same runs. A run is called a thread in these routes.

Sign in to the dashboard first, because these routes use your dashboard session. An organization API key gets `501` on all of them today. Each call reads and changes only your own runs. Add `?session=<sessionId>` to choose one of your sessions. When you create a thread, you can also send `session` in the JSON body.

| Method | Route | What it does |
| --- | --- | --- |
| GET | `/api/v1/threads` | Returns `{ threads }`. |
| POST | `/api/v1/threads` | Asks for a new run. Needs `repoUrl` and `task`. Returns `{ id, approvalId, deduped, status }`. |
| GET | `/api/v1/threads/<id>` | Returns `{ thread }`, or `404`. |
| POST | `/api/v1/threads/<id>/message` | Asks for a follow-up. Needs `text`. Returns an `approvalId`. |
| POST | `/api/v1/threads/<id>/interrupt` | Cancels the run. Returns `{ thread }`. |
| POST | `/api/v1/threads/<id>/archive` | Archives the run. Returns `{ thread }`. |
| GET | `/api/v1/threads/<id>/tasks` | Returns `{ tasks }`, the recorded steps of the run. |
| GET | `/api/v1/reviews` | Returns `{ reviews }`, the runs in **Needs review**. |
| POST | `/api/v1/reviews` | Asks for a review of a pull request. Needs `repoUrl` and `pullNumber`. |

A new thread also accepts `baseBranch`, `publishPullRequest`, `harness`, `codingModel`, `role` and `requestId`. Send the same `requestId` when you retry a call, so Shiba does not create a second request.

A review also accepts `headSha`. It never publishes changes. It uses the model in `REVIEW_RUN_MODEL`, or `opencode-go/gpt-6.1-sol` if that is not set.

### A request is not a run

New threads, follow-ups and reviews wait for a person to approve the exact request. The response gives you an approval ID, not proof that work started.

### Messages to a run that is still active

The `delivery` field decides what happens:

| `delivery` | Result while the run is pending or running |
| --- | --- |
| `interrupt` (default) | Cancels the run and asks for approval of a new one with your message. |
| `queue` | Saves the message and does not stop the run. Nothing sends it later on its own. |
| `steer` | Returns `501`. This is not supported yet. |

To see saved messages, call `GET /api/v1/threads/<id>/queued-messages`. Then send one with `POST /api/v1/threads/<id>/messages/<messageId>/send-now`, or remove it with `/cancel` in place of `/send-now`. `send-now` works like `interrupt`, so it also cancels the active run.

### Values in a thread

- `status` is the run status: `pending`, `running`, `completed`, `error`, `aborted`, `cancelled` or `unknown`.
- `costUsd` is `null` when the coding tool reports no price.
- Archiving does not cancel a run and does not change its `status`.

## Related

- [API reference](/reference/api/)
- [Approvals and control](/docs/approval-gates/)
- [Triggers](/docs/triggers/)
