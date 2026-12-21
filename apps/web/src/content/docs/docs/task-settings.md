---
title: Task settings
description: Set a favorite model, choose how hard it thinks, prepare the repository with a setup script, and pass test values to a single task.
---

Use this page when a task needs more than the default settings. All of them are in the box where you write a task. For the everyday flow, read [Threads and results](/docs/dashboard/).

## Favorite models

Choose the star next to a model to move it to **Favorites**, at the top. The star does not select the model.

Shiba saves favorites in this browser, for your account. They do not follow you to another browser. The same model through two routes has two stars, for example `openai/gpt-5.3-codex` and `openai-subscription/gpt-5.3-codex`.

Some models show an **Image input** or **Reasoning** badge. No badge means that Shiba does not know, not that the model cannot do it. Favorites and badges never change which model a task uses.

## Reasoning effort

Choose **Effort** next to the model to set how hard the model thinks on this run. The list shows only the levels that the selected coding agent accepts:

| Coding agent | Levels | What Shiba passes |
| --- | --- | --- |
| Claude Code (API key, subscription or login) | low, medium, high, xhigh, max | `claude --effort` |
| Codex (API key) | minimal, low, medium, high, xhigh | `codex -c model_reasoning_effort=…` |
| OpenCode | low, medium, high | `opencode run --variant` |

Other coding agents have no effort setting. Shiba refuses a level that the agent does not accept, before you see an approval.

The approval card shows the effort, for example `codex · openai/gpt-5 · effort high · via …`. Your approval covers it. Follow-ups, forks and API retries keep the same effort.

## Repo setup

A setup script prepares the repository before the agent starts.

1. Commit a `.shiba/setup.json` file to the repository:

   ```json
   {
     "format_version": 1,
     "scripts": { "initialize": "mkdir -p .cache" },
     "timeouts": { "initialize": 900 }
   }
   ```

2. Write a task for that repository.
3. Open **Thread configuration** and choose **Run repo setup**.
4. Check that the approval card says `Setup: runs .shiba/setup.json initialize`, then approve.

The script runs only when you choose it for that run. The model cannot turn it on. Follow-ups, forks, API retries and later fixes for the same pull request keep the choice. Code can turn it on with `runSetup: true` on `/api/runs`.

### What the script can do

- It runs with `sh -c` in the cloned repository. It gets the run's [environment variables](#environment-variables).
- It can hold up to 8,000 characters.
- It stops after 600 seconds by default. The most you can set is 900.
- It has the same network limits as the coding agent. In most cases it reaches only the model provider and GitHub. **Downloads from npm and PyPI are blocked.** Use tools that are already in the image.
- Do not start background processes. One that keeps running can still write to the repository.

### What happens to its changes

Shiba puts the script's changes in a local commit that it never pushes. New packages, lockfiles and generated files do not appear in the result or the pull request.

Do not let the script edit files that Git tracks. If the agent then changes the same file, the run fails.

### When it fails

The run stops before the agent starts if the file is missing, is not valid, or the script fails. The error shows the end of the script's output. A key that Shiba does not know makes the file invalid. Shiba accepts `scripts.refresh`, `timeouts.refresh` and `entries`, but does not run them yet.

Repo setup does not work in these cases:

- a run on your own computer
- a task without a repository
- work that one agent gives to another

## Environment variables

Use environment variables to give one run a value, such as the address of a test database. **Use test values, not production secrets.** The coding agent can read them.

1. Choose **+ → Environment variables** in the box where you write the task.
2. Enter a name and a value, then add more if you need them.
3. Send the task. The approval card shows the names, never the values.

Your deployment needs `MODEL_CREDENTIAL_KEY`. Without it, Shiba refuses the variables. They do not work for a run on your own computer.

| Limit | Value |
| --- | --- |
| Variables in one run | 32 |
| Length of a name | 128 characters |
| Length of a value | 8,192 characters |
| All names and values together | 32,768 characters |

### Names you cannot use

Shiba refuses names that change how the agent, the network or a build tool works:

- **System:** `PATH`, `HOME`, `USER`, `SHELL`, `TMPDIR`, `BASH_ENV`, `LD_*`, `XDG_*`
- **Network and certificates:** `*_PROXY`, `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`
- **Build tools:** `NODE_OPTIONS`, `NODE_PATH`, `PYTHON*`, `NPM_CONFIG_*`, `PIP_*`, `CARGO_*`
- **Services:** `GIT_*`, `GITHUB_*`, `GH_*`, `CLOUDFLARE_*`, `CF_*`, `SHIBA_*`
- **Model providers:** `OPENAI_*`, `ANTHROPIC_*`, `CLAUDE_*`, `GOOGLE_*`, `GEMINI_*` and others

This list is not complete. The error names the variable that Shiba refused. Ordinary names such as `NODE_ENV` or `DATABASE_URL` work.

### How Shiba protects the values

- Shiba encrypts the values before it stores them. The API and the event log never include them.
- Your approval covers the exact names and values. If one changes, you need a new approval.
- Shiba replaces each value with `[redacted:NAME]` in progress, summaries, errors, test output and the pull request text.
- **Shiba does not hide a value shorter than 8 characters.**
- If a changed file contains a value, the run fails and Shiba drops the change. This also happens when the value was already in that file. Files that the agent does not change do not count.

### What stays after the run

Shiba deletes the run's encrypted copy when the run finishes. The chat history can keep another encrypted copy. To make it unreadable, clear the conversation or change `MODEL_CREDENTIAL_KEY` on the deployment. A new key can also make other saved secrets unreadable, such as model sign-ins.

You cannot fork or retry a finished run that had environment variables. Its pull request also gets no automatic fixes; the API answers `environment_discarded`. Start a new run and enter the values again.

## Related

- [Threads and results](/docs/dashboard/): follow a run and read its result.
- [Approvals](/docs/approval-gates/): what each line on an approval card means.
- [Model connections](/docs/model-auth/): add the models and accounts that a task can use.
