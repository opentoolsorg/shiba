---
title: GitHub setup
description: Give a self-hosted Shiba access to your repositories, let it open pull requests, and send it GitHub events that it can verify.
---

This guide is for the person who runs Shiba. For everyday use, see [GitHub](/docs/github/).

## What you get

- Employees can read private repositories.
- Employees can open pull requests, after a separate publication approval.
- GitHub events can request work. The work still waits for approval.

You can set up each part alone. Public repositories need no token when you only want a diff.

## What you need

- Access to your deployment's secrets. See [Configuration](/docs/configuration/).
- A GitHub account that can create a token for the repositories.
- Admin access to the repository or organization, if you want webhooks.

| Setting | What it is for |
| --- | --- |
| `GITHUB_TOKEN` | Reads private repositories and opens pull requests |
| `GITHUB_WEBHOOK_SECRET` | Checks that events come from GitHub |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | Optional: opens pull requests as a GitHub App |
| `GITHUB_APP_INSTALLATION_ID` | The default installation of that App |
| `GITHUB_APP_REPO_INSTALLATIONS` | Optional: a JSON map for several installations, such as `{"owner/repo":12345678}` |

## Steps

### 1. Create a token

1. In GitHub, create a fine-grained personal access token.
2. Select only the repositories that Shiba needs.
3. Allow **Contents** and **Pull requests**, both with read and write access. For private reading alone, **Contents** with read access is enough.
4. Save the token as `GITHUB_TOKEN` in your deployment's secrets, then deploy.

Never put the token in a repository URL, a task or a log. It stays in the Worker. During a run, Shiba adds it only to requests for the approved repository. The run can read that repository but cannot push to it.

### 2. Optional: use a GitHub App

Use a GitHub App if you do not want pull requests to come from a personal token.

1. Create the App and install it on the repositories.
2. Give it the same repository permissions as the token above.
3. Convert its private key. GitHub gives a key that Shiba cannot read directly:

   ```sh
   openssl pkcs8 -topk8 -nocrypt -in github-app.pem -out github-app-pkcs8.pem
   ```

4. Save the App ID, the converted key and an installation ID in the settings above, then deploy.

Keep `GITHUB_TOKEN` too if you use private repositories. Reading a repository during a run uses only that token.

When both are set, Shiba publishes with the App. A repository with no installation ID then fails to publish, even if the token could do it.

### 3. Send events to Shiba

1. Create a random secret, for example with `openssl rand -hex 32`.
2. Save it as `GITHUB_WEBHOOK_SECRET`, then deploy.
3. In the repository or organization, open the webhook settings in GitHub and add a webhook.
4. Set the payload URL to:

   ```text
   https://your-shiba.example.com/api/github/webhook
   ```

5. Set the content type to `application/json`.
6. Paste the same secret in the secret field. Never put it in the URL.
7. Choose only the events you need, such as pull requests.
8. If a login service protects your Shiba address, let this path through. Shiba checks the signature itself.

Then choose what each event does in [Automations](/docs/automations/). A pull request that opens or gets new commits also creates a review request. That review waits for approval too.

**One exception:** Shiba can open a pull request for a task that includes a review after publishing. When new commits reach that pull request, the follow-up review can start under the task's first approval. It is read-only and does not change the code.

## Check that it works

1. Open **Apps**, open **Advanced**, choose **Accounts and access**, then **Review app setup**.
2. Find **GitHub** and choose **Test connection**. This checks the token or App. It does not check each repository.
3. Request a small task in a private test repository. Approve it and read the diff.
4. Request a small task with a pull request. Approve the run, then approve the publication.
5. Send a test event and look at the delivery in GitHub. The answer should be `200` with `"ok": true`.

## If it fails

| What you see | What to do |
| --- | --- |
| A private repository does not open | Set `GITHUB_TOKEN` and check that it covers the repository. |
| `publishPullRequest was requested but GITHUB_TOKEN is not configured` | Add the token or the full set of App settings. |
| `The base branch changed after the captured revision` | Someone pushed to the base branch. Run the task again and approve the new publication. |
| `Nothing to publish` | The run changed no files. |
| `capture limit is 50` | The run changed too many files. Ask for a smaller change. |
| Webhook answer `503`, `Webhook is disabled` | `GITHUB_WEBHOOK_SECRET` is not set on the Worker. |
| Webhook answer `401` | The two secrets are different. |
| Webhook answer `400`, not valid JSON | Set the content type to `application/json`. |
| Webhook answer has `"deduped": true` | Shiba already received this event. **Redeliver** in GitHub does not start it again. |

A failed publication can leave a commit or a branch in the repository. Look there before you try again.

## Limits of a pull request

Shiba writes the changed files through the GitHub API. It does not merge the pull request.

- One run can change at most 50 files.
- One file can hold at most 100,000 bytes. All changed files together can hold 500,000 bytes.
- Symbolic links are refused.
- Every file is saved as a normal file. A script loses its executable permission.
- Check renames, deleted files and binary files before you merge.
- Tasks from Slack, Teams, Telegram and Discord start from the branch `main`.

## Related

- [GitHub](/docs/github/): use a repository in everyday work
- [Automations](/docs/automations/): choose what an event requests
- [API reference](/docs/api/#github-webhook): webhook headers and answers
- [Security](/docs/security/): how Shiba protects the token
