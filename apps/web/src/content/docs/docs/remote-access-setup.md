---
title: Computer setup
description: Turn on Remote Access for your installation, pair a computer from the command line, isolate runs with Docker, and fix connection errors.
---

This page is for the person who hosts Shiba. Use it to turn on local runs, pair a computer and find out why one does not connect. If Remote Access is already on, use [Your computers](/docs/remote-access/) instead.

## Turn it on

Remote Access is off by default.

1. Set `SHIBA_LOCAL_RUNTIME=1` on the Worker.
2. Set `PAIRING_SECRET` to a random value of at least 32 characters. Shiba signs pairing tokens with it.
3. Check that the `LocalDispatch` Durable Object is bound. The configuration in the repository already binds it.
4. Deploy, then open **Remote Access** as a deployment operator.

Until steps 1 and 3 are done, `/api/local/*` returns `404`. The Remote Access page says **Remote access is off on this deployment**.

If you do not set `PAIRING_SECRET`, Shiba signs with `LOCAL_ADAPTER_TOKEN` instead. If neither is set, **Add computer** fails with `503`.

### Cloudflare Access

The program on your computer, the daemon, cannot complete an interactive Access sign-in. It needs a path that Access does not block.

- **Bootstrap with Access managed by the deploy:** nothing to do. The deploy creates a second Access application, `shiba-ai-coworker-machine-callers`, for the machine paths.
- **Wrangler, or your own Access setup:** create an Access application for `<worker-host>/api/local/*` with a `bypass` policy for `everyone`. If you use Agent Host, add `/api/agent-host/*` too.

Without the bypass, the daemon gets the Access sign-in page instead of the API, and pairing fails.

The bypass does not open the Worker. Pairing still needs a valid pairing token, and every other `/api/local/*` route still needs a valid adapter token.

## Pair a machine

The machine needs a checkout of the Shiba repository, Node.js 22.23.4 or later, `git`, and a signed-in agent.

1. In a browser, open **Remote Access** and select **Add computer**.
2. Copy the connect command. It looks like this:

   ```sh
   SHIBA_PAIRING_TOKEN='<token>' node scripts/shiba-local-daemon.ts --connect https://shiba.example.com --pair
   ```

3. Run it from the Shiba checkout on the machine you want to pair.

The token works once and expires after 15 minutes. On success, the daemon saves its own token and starts to look for work. If the token is expired, used or wrong, the daemon exits with code `77`. Create a new one and run the command again.

Keep the token in the environment variable, as shown. `--pair` takes no value. Other users on the machine can read command lines, so the daemon refuses a token there.

After pairing, start the daemon again at any time with:

```sh
node scripts/shiba-local-daemon.ts
```

### Update the dashboard before the desktop app

Shiba Desktop never creates a pairing token. Its window tells you to pair in a browser. An older dashboard can still show **Add computer** inside the app window. To avoid that, deploy the current dashboard first, or update both at the same time.

<span id="outbound-agent-host-control-plane-slice"></span>

## Connect with Agent Host

Agent Host is a newer way to connect a Mac or a server that you control. Each device has its own Ed25519 key and credentials that last 15 minutes and renew. All traffic is outbound HTTPS, so the machine opens no port.

It is not finished. Pairing works through the API only, and the dashboard cannot approve a host yet. Use **Add computer** unless you need this.

Agent Host needs `PAIRING_SECRET` with at least 32 characters. It never falls back to `LOCAL_ADAPTER_TOKEN`. Call these routes as a deployment operator:

1. `POST /api/agent-hosts/pairing-codes` returns a pairing code and a connect command. The code expires after 10 minutes.
2. Run the command on the machine. The daemon prints a host ID and a three-word phrase, then waits.
3. `POST /api/agent-hosts/<hostId>/approve` approves the host. Send the phrase the daemon printed as `verificationPhrase`, and 1 to 16 absolute folder paths as `roots`.
4. To revoke the host, select **Revoke** in Remote Access or call `POST /api/agent-hosts/<hostId>/revoke`.

Compare the phrase yourself before you approve. A different phrase means that you are approving another machine.

The daemon's own folder must be inside an approved root, or the daemon exits. The roots are not a sandbox: a task can still reach other files that your user can reach. For that protection, use the Docker executor below. The Worker stores the approved paths, so treat them as private.

## Optional Docker executor for local runs

By default, a local task runs directly on the machine as your user. On a Linux machine, you can run it in Docker containers instead.

Build the image from the root of the Shiba checkout, then start the daemon in Docker mode:

```sh
docker build -t shiba-sandbox:local apps/backend
export OPENAI_API_KEY=...        # or ANTHROPIC_API_KEY for Claude Code
export SHIBA_LOCAL_EXECUTOR=docker
# optional overrides:
# export SHIBA_RUNNER_IMAGE=shiba-sandbox:local
# export SHIBA_DOCKER_BINARY=/path/to/docker
node scripts/shiba-local-daemon.ts
```

Add `--once` to take one task and exit.

What this mode protects:

- Setup, agent and test commands run in containers with no Linux capabilities. They can see only the folder of that run.
- Your real API key stays in the daemon. The container gets the placeholder `shiba-dummy-key`.
- Each run has its own internal network. Containers reach the model provider only through a proxy that the daemon runs.

What it does not do:

- It works on Linux only. Docker Desktop for macOS and Windows is refused.
- It supports Codex and Claude Code with an API key only. OpenCode and subscription sign-ins are refused.
- Cloning, reading the diff and uploading results still happen on the host.
- Package downloads and other internet access can fail inside the container.
- It is not the same as a Cloudflare sandbox. It does not prove isolation from your local network.

**Warning:** The daemon needs access to Docker. On many machines, that equals administrator access to the host. Use a dedicated machine, or rootless Docker.

The image must already be on the machine, because the daemon does not pull it. If Docker, the image or the key is missing, the run fails. It never falls back to running on the host. To go back to host mode, unset `SHIBA_LOCAL_EXECUTOR`.

## Files on the machine

The daemon keeps its files in `~/.shiba-local/`. Set `SHIBA_LOCAL_RUN_ROOT` to use another folder.

| File or folder | Contents |
| --- | --- |
| `config.json` | The Worker address, adapter token and machine ID. Only your user can read it. |
| `machine-id` | A random ID, kept across restarts |
| `daemon.lock` | Stops a second daemon from using the same folder |
| `runs/<id>/work` | The cloned repository for one run |
| `runs/<id>/home` | The home folder for that run |
| `agent-host-ed25519.json` | The private key for Agent Host, if you use it. Only your user can read it. |

**Warning:** In host mode, `runs/<id>/home` can hold a copy of your Codex or Claude Code sign-in file. The daemon does not delete `runs/` when a run ends. Delete old run folders yourself when no run is active.

Pairing again replaces `config.json`.

You can also start the daemon with `SHIBA_WORKER_URL` and `LOCAL_ADAPTER_TOKEN` instead of pairing. These variables take priority over `config.json`. The daemon then uses one token for the whole installation, so you cannot revoke one machine. Pair machines instead when you can.

## Heartbeat and status

At startup, the daemon checks for `claude`, `codex`, `opencode` and `agy`. It reports only the names that respond. In Docker mode, it reports Codex or Claude Code when the matching API key is set. `agy` can appear in the list, but it cannot run local tasks.

Every 30 seconds the daemon sends its machine ID, host name, platform, version, agent list and current run. The dashboard refreshes its list every 10 seconds.

| Status | Meaning |
| --- | --- |
| `busy` | The last heartbeat reported an active run. |
| `idle` | The last heartbeat arrived within 75 seconds and reported no run. |
| `offline` | No heartbeat for more than 75 seconds. |

So the list can be up to about 40 seconds behind. If a heartbeat fails because of the network, the daemon tries again at the next one. Shiba deletes a machine after 7 days without a heartbeat. Pair it again to use it.

## Revoke a machine

In Remote Access, select **Revoke**, then **Confirm revoke**. Shiba deletes the machine record and its token hash.

- **Machine online:** the daemon stops the current run within a few seconds. It logs `adapter token revoked; re-pair` and exits with code `78`.
- **Machine offline:** a run in progress can continue until the machine reconnects or the run reaches its deadline.

If you run the daemon under a process supervisor, do not restart it after code `78`. It needs a new pairing.

Revoking does not:

- stop a daemon that uses `LOCAL_ADAPTER_TOKEN`. Change that secret to cut it off.
- delete `~/.shiba-local/`. Delete the folder yourself when you retire the machine.

## Desktop app

Shiba Desktop runs the same daemon for you. It adds no way around approval. For an operator:

- Pair the machine in a browser first. The app then uses that pairing.
- Stop the command-line daemon after pairing. While it runs, the app shows **Another daemon is running**. Then select **Retry**.
- Logs are `main.log` and `daemon.log`. On macOS they are in `~/Library/Application Support/Shiba/logs`. Each file rotates at 5 MB and keeps one older copy.
- After a crash, the app restarts the daemon, and waits up to 60 seconds between tries. It stops after five crashes in 10 minutes.

See [Desktop app](/docs/desktop/) for installation, tray states and removal.

## Security model

- **Approval does not change.** Every local run needs the same approval as a cloud run. Pairing only lets a machine receive work that a person already approved.
- **Provider credentials stay on the machine.** The agents use the sign-ins and keys that are already there. They never pass through the Worker.
- **Adapter tokens are stored as hashes.** The Worker keeps a SHA-256 hash only. The full token is in the machine's `config.json`.
- **Pairing tokens are short.** They are signed, expire after 15 minutes and work once.
- **Only the dashboard can start local work.** Chat channels, email, MCP and automations cannot.
- **Only deployment operators manage machines.** A daemon's token works on `/api/local/*` only.

## Limits

- All paired machines belong to one installation. There is no separate list for each workspace.
- Shiba checks a daemon's token against the whole list on every call. That suits a few machines. It has not been measured with many.
- One daemon runs one task at a time.

### Troubleshooting (desktop + daemon)

| What you see | What to do |
| --- | --- |
| Tray stays on **Sign in to Shiba** after you sign in | Check that the app's server address matches `BETTER_AUTH_URL`, or that your Access session covers it. Only a deployment operator gets a usable session here. Use **Change Shiba URL…** if the address is wrong. |
| **Local runs disabled on this Shiba** | Set `SHIBA_LOCAL_RUNTIME=1`, bind `LocalDispatch` and deploy. |
| **Add computer** shows an error | Set `PAIRING_SECRET` or `LOCAL_ADAPTER_TOKEN`. |
| The daemon says it got an HTML page (code `76`) | Add the Access bypass for `<your-host>/api/local/*`. |
| Pairing token refused (code `77`) | Create a new token and run the new command within 15 minutes. |
| Local runtime is not enabled (code `79`) | Turn it on as described in [Turn it on](#turn-it-on). |
| The list is empty but the tray says connected | Wait about 40 seconds. Revoke old entries for the same machine. |
| A local task stays queued | Approve it in the dashboard. Then check that you chose the right online computer. |
| **Another daemon is running** (code `75`) | Stop the other daemon or the other copy of Shiba Desktop. |

## Related

- [Your computers](/docs/remote-access/) to run a task on a paired computer
- [Desktop app](/docs/desktop/)
- [Configuration](/docs/configuration/) for the other settings of your installation
