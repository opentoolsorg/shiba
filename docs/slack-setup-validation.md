# Slack setup validation

This is the repeatable operator check for the shipped Slack ingress. It uses
`slack-app-manifest.yaml`, the deployed Worker, and locally supplied operator
secrets. It is deliberately non-mutating: it never posts a Slack message,
queues a run, approves work, or writes Slack/app configuration.

## Required and optional configuration

Required for Slack ingress and replies:

| Setting | Purpose |
| --- | --- |
| `SLACK_SIGNING_SECRET` | Verifies Slack's `x-slack-signature` on every callback. Missing means the webhook fails closed. |
| `SLACK_BOT_TOKEN` | Bot token (`xoxb-…`) used for cards/replies. It must never be committed or printed by validation output. |

Approval and routing posture:

| Setting | Purpose |
| --- | --- |
| `SLACK_APPROVERS` | Comma-separated Slack member ids (`U…`/`W…`) allowed to click approval cards. Empty is intentional fail-closed posture: **nobody can approve from Slack**. |
| `SLACK_CHANNEL_REPOS` | Optional JSON object, for example `{"C0123456789":"https://github.com/opentoolsorg/shiba"}`. Without it, a mention must contain a GitHub repository URL or Shiba asks in-thread instead of starting a run. |

Keep these values in the gitignored operator `.env` or the deployment secret
store. Do not paste them into the manifest, docs, issues, or shell commands
that preserve history.

## 1. Render and import the manifest

Copy the template, replace the placeholder host with the exact deployed
Worker origin, then import that rendered file at
<https://api.slack.com/apps?new_app=1> using **From a manifest**:

```bash
cp slack-app-manifest.yaml /tmp/shiba-slack-manifest.yaml
python3 - <<'PY'
from pathlib import Path
path = Path('/tmp/shiba-slack-manifest.yaml')
path.write_text(path.read_text().replace('YOUR-WORKER.workers.dev', 'shiba-example.workers.dev'))
PY
```

Use the real host, not `shiba-example.workers.dev`. The three request URLs
must be exactly:

- `https://<worker-host>/api/slack/events`
- `https://<worker-host>/api/slack/command`
- `https://<worker-host>/api/slack/interact`

Cloudflare Access must not intercept those Slack callback paths. They are
authenticated by Slack HMAC signatures; an Access login redirect is a failed
Slack integration, not an equivalent authentication layer.

Install or reinstall the app after changing scopes. Removing optional scopes
such as `files:write` is supported only as degraded operation; core ingress
needs the core scopes checked by the validation script.

## 2. Run static checks

The dashboard/API self-test at `POST /api/integrations/slack/verify` remains a
useful deployment-local preflight: it reports secret presence and verifies a
locally generated Slack signature without calling Slack. It does not validate
the manifest, public callback routing, or installation. Use the script here
for those operator checks.

From the repository root, with secrets available in `.env` or the process
environment:

```bash
node scripts/check-slack-setup.mjs \
  --manifest /tmp/shiba-slack-manifest.yaml \
  --operator-env .env
```

The static pass checks exact endpoint paths, manifest scopes, required secret
presence, approver-list shape, and the JSON channel→repo map. It prints only
booleans/counts and setting names, never secret values.

## 3. Verify deployed endpoint wiring

After deploying the Worker with the same signing secret:

```bash
node scripts/check-slack-setup.mjs \
  --manifest /tmp/shiba-slack-manifest.yaml \
  --operator-env .env \
  --base-url https://shiba-example.workers.dev
```

For each endpoint the check first sends an invalid-signature request and
requires exactly the Worker's 401 `Invalid Slack signature.` response. It then
uses locally computed Slack signatures for three no-op probes:

- events: a Slack `url_verification` body must echo the exact random challenge;
- command: a signed `/not-shiba` form must stop as `400 Unknown command` before queueing;
- interact: a signed `{}` interaction payload must stop as a 400 parser refusal before approval handling.

These probes are designed to have no Slack-visible side effects. A redirect or
403 usually means Access or another proxy is intercepting the callback. A 401
on the signed probes means the local and deployed signing secrets differ. A
503 means the deployed Worker lacks `SLACK_SIGNING_SECRET`.

## 4. Verify installation without posting

Only when the operator explicitly asks for the Slack API check:

```bash
node scripts/check-slack-setup.mjs \
  --manifest /tmp/shiba-slack-manifest.yaml \
  --operator-env .env \
  --base-url https://shiba-example.workers.dev \
  --check-install
```

`--check-install` calls Slack `auth.test` with the bot token and compares the
returned `x-oauth-scopes` header with the core and optional manifest scopes.
It proves the token authenticates to Slack for a workspace/app identity. The
operator must compare the reported app id with the intended Slack app; the
manifest template does not pin an app id, so the checker cannot prove that
relationship automatically. If Slack omits the scope header, the checker
reports scopes as unknown rather than treating them as absent.

## Truthful limitations

This checker validates the deployment-level Slack app path described by the
root manifest. It does not validate the separate managed multi-installation
OAuth registry in `docs/slack-installations.md`; when that feature owns a
team/app callback, managed routing may intentionally answer before these
deployment-level parsers.

A passing checker does **not** fabricate or establish live workspace success.
It does not prove that Slack delivered a real mention or slash command, that a
card appeared in a particular channel/thread, that file upload succeeded, that
the bot is a member of a private channel, that a non-approver click was
refused, or that an approved run reached a sandbox. Those require a separately
authorized live workspace acceptance exercise and human evidence.

The checker also does not manage Slack OAuth installation state, rotate
secrets, reinstall the app, modify Cloudflare Access, or infer human approval
authority from app installation. Approval-before-execution remains unchanged:
no probe starts a container.
