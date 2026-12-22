---
title: Review reference
description: Use the v1 routes to read a pull request review, retry it, triage findings, and control the review loop from your own code.
---

This page is for developers who connect their own code to Shiba reviews. To review a pull request in the app, see [Pull request review](/docs/review/).

## Routes

These routes use the v1 authentication and scopes. See the [API reference](/docs/api/).

| Route | Purpose |
| --- | --- |
| `GET /api/v1/threads/:id/pr/review` | Read the review round. |
| `POST /api/v1/threads/:id/pr/review/retry` | Retry a failed review, or an unfinished GitHub post. |
| `PATCH /api/v1/threads/:id/pr/review/findings/:findingId/triage` | Set `triage` to `open`, `resolved` or `irrelevant`. |
| `GET /api/v1/threads/:id/pr/review-loop` | Read the review loop settings. |
| `PATCH /api/v1/threads/:id/pr/review-loop` | Change `enabled` and `autoMerge`. Both are booleans. |

## When a review runs

The `reviewAfterPublish` flag is part of the input that a person approves. That approval starts the run only.

After Shiba captures the changes, it asks for a separate `pr_publish` approval. That approval allows the push of the captured snapshot and its pull request. The review then covers that pull request. A review of another pull request has its own approval.

Set `enabled` to `true` on a completed run with a pull request, and Shiba queues a review.

## What Shiba posts to GitHub

- The reviewer returns findings. It does not edit repository files.
- The Worker posts one GitHub review with the event `COMMENT`.
- Medium and high severity findings can appear on the line. Low severity findings stay in the review body.
- The review body holds `<!-- shiba-review-round:ROUND_ID -->`. Shiba looks for this marker before it posts, to avoid a second copy.

## What a retry does

| State of the round | Result of a retry |
| --- | --- |
| Posted | Nothing changes. |
| Failed, and the review itself finished | Shiba posts the same review again. |
| Failed, with no review to post | Shiba runs the reviewer again. |
| `publicationOutcome` is `posting` or `unknown` | Shiba does not retry. GitHub may already have the review, so check there first. |

## What `autoMerge` does

`autoMerge` never merges a pull request by itself. It works only when `enabled` is also `true`. After a posted review, it can queue a merge approval for a person.

It does not queue that approval while a high severity finding is `open` or `resolved`. Only `irrelevant` clears a high severity finding. Medium and low severity findings do not stop it.

## Where the GitHub token stays

The GitHub token stays on the Worker and never enters the container. The repository tests use a local GitHub stub. They do not prove that a real post to GitHub works in your installation.

## Source

- `apps/backend/src/review/`
- `apps/backend/src/api/v1/pulls-handler.ts`
- `apps/frontend/src/components/ReviewFindings.tsx`

## Related

- [API reference](/docs/api/): authentication, scopes and other routes.
- [Pull request review](/docs/review/): the same steps in the app.
- [Product status](/docs/product-status/): what is tested, and what is not.
