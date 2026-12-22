---
title: Model authentication
description: Choose how Shiba pays for AI models, with API keys or a ChatGPT plan, and see where the credentials stay and what to avoid.
---

This page is for people who run Shiba. It helps you choose how AI models are paid for, and shows where each credential stays.

Start with an API key. It works for every kind of task, automations included.

## Choose a method

| Method | Who pays | Use it when |
| --- | --- | --- |
| API key in your AI Gateway | Your organization | You run Shiba for a team or use automations |
| Personal API key in Shiba | The person who adds it | One person wants their own key |
| ChatGPT plan | The person who signs in | You self-host and want to use your plan |
| Claude Code on your own computer | The person who owns the computer | You already use Claude Code there |

## Check the terms first

Vendor terms change. Read the linked page before you turn a method on.

| Provider | Method | Allowed for Shiba? | Source |
| --- | --- | --- | --- |
| Anthropic | API key through AI Gateway | Yes. The default for `claude-code` and OpenCode. | [Claude legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |
| Anthropic | Stored `claude setup-token` (`claude-subscription`) | **No. Deprecated.** A third party must not store or pass on Claude.ai tokens. | [Claude legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |
| Anthropic | Claude login in the cloud (`claude-login`) | Not available in Shiba | [Claude legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |
| OpenAI | API key through AI Gateway | Yes. The default for `codex` and OpenCode. | [OpenAI API authentication](https://platform.openai.com/docs/api-reference/introduction) |
| OpenAI | Sign in with ChatGPT (`codex-subscription`) | Yes for **open-source, self-hosted** Shiba. A shared or paid hosted service must send [OpenAI's interest form](https://developers.openai.com/siwc/token-sharing-open-source.md) first. | [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source.md), [Codex app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) |

## Use an API key

### For everyone

1. In Cloudflare, add your provider key to your own AI Gateway.
2. Set `GATEWAY_ID` if your gateway is not named `default`.
3. If the gateway needs a token, save it as the Worker secret `AI_GATEWAY_TOKEN`.
4. Deploy, then run a small task.

Never put a provider key in a task, a repository or a container.

### For one person

1. Check that `MODEL_CREDENTIAL_KEY` is set on the Worker. It must be 64 hexadecimal characters. `pnpm run bootstrap` creates one for you.
2. Open **Settings → Providers** and find your provider.
3. Paste the key and choose **Connect with API key**.
4. Choose **Check saved configuration**.

Shiba stores the key encrypted and never shows it again. The run gets only a placeholder.

## Use a ChatGPT plan

Each person connects their own plan. The plan pays only for tasks that this person starts. Automations and shared triggers cannot use it.

Before you start:

- `MODEL_CREDENTIAL_KEY` must be set, as above.
- `SHIBA_CODEX_SUBSCRIPTION` must not be `0`. The default settings use `1`.

### Sign in through the browser

The terms table above covers this method.

1. Open **Settings → Models** and find **ChatGPT subscription**.
2. Choose **Start sign-in**, then **Open ChatGPT sign-in**.
3. Sign in and allow the use of your plan.
4. Your browser then opens an address that starts with `http://127.0.0.1`. The page does not load. That is expected.
5. Copy the whole address and paste it in Shiba.
6. Choose **Complete sign-in**. You have 15 minutes.

Treat that address like a password. Paste it only in this field.

### Sign in with a code

1. Open **Settings → Providers** and find **Codex**.
2. Choose **Connect with sign-in**. Shiba shows a code.
3. Open the device page, sign in to ChatGPT and enter the code.
4. Choose **Finish sign-in** within 15 minutes.

Check OpenAI's terms for this method yourself. The linked pages describe the browser sign-in.

### Where the ChatGPT tokens stay

- Shiba stores each person's tokens encrypted, and renews them in the Worker.
- A run starts `codex app-server` with `ACCESS_TOKEN=shiba-egress-placeholder`. This is not a real token.
- When the run calls `api.openai.com`, the Worker adds the real token of the person who started the task.
- No access token, refresh token or `auth.json` enters the run container.

To disconnect, choose **Disconnect**. Shiba asks OpenAI to cancel the sign-in, then deletes its copy.

If a sign-in fails, check the connection and the settings above. Do not move the sign-in or its tokens into a task sandbox to get past an error.

### Do not rely on device sign-in inside a sandbox

`SHIBA_CODEX_DEVICE_AUTH=1` turns on a different method. It is off by default. It is not the code sign-in above.

With it, a person runs `codex login --device-auth` inside a sandbox, and the credential stays on a storage volume. Shiba shows a path for that volume. The path does not prove that the volume exists, is separate for each person, or was tested.

Do not use it for code that you do not trust. Pasting an `auth.json` file no longer works. That address answers `410`.

## Use Claude

- Use an API key, as described above.
- Or pair a computer where you already signed in to Claude Code. The sign-in stays on that computer. See [Computer setup](/docs/remote-access-setup/).

Avoid these:

- **Stored setup tokens.** `SHIBA_CLAUDE_SUBSCRIPTION` is `0` in the default settings. Keep it there. If the setting is missing, people can save a `claude setup-token` in Shiba. With `1`, tasks can also run on it. Anthropic does not allow this.
- **`claude-login`.** Shiba refuses it, because a Claude login must not enter a sandbox.
- **Your `~/.claude` folder.** Never copy it into Shiba.

## If it fails

| What you see | What to do |
| --- | --- |
| Shiba asks you to connect a provider | Add an API key or sign in, then check the saved configuration. |
| `ChatGPT sign-in storage is not configured` or `not ready` | Set `MODEL_CREDENTIAL_KEY` to 64 hexadecimal characters and deploy. |
| `No active sign-in. Start again.` | More than 15 minutes passed. Start again and use the new address. |
| Plan usage was not granted | Sign in again and allow the use of your plan, or use an API key. |
| `ChatGPT subscription connections require a signed-in user` | An automation tried to use a plan. Use an API key for it. |
| `This subscription lane is disabled` | The matching setting is `0`. Ask the person who runs Shiba. |

## Related

- [Configuration](/docs/configuration/): every model setting and its default
- [Costs](/docs/costs/): see what tasks cost and set alerts
- [Security](/docs/security/): how Shiba keeps credentials out of runs
