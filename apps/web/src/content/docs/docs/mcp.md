---
title: Connect MCP clients and servers
description: Connect Claude Code or another MCP client to your Shiba workspace, see every tool and scope, and add outside MCP servers for your employees.
---

MCP (Model Context Protocol) is a standard that lets AI tools call other tools. Shiba uses it in two directions:

| Direction | What it does | Start here |
| --- | --- | --- |
| **Into Shiba** | Claude Code or another agent calls your workspace at `https://<worker-host>/mcp`. | [Create a token](#1-mint-a-token) |
| **Out of Shiba** | Your employees call tools on an outside MCP server. | [Add a server](#add-an-owner-reviewed-external-mcp-server) |

A client can queue a run, read run state, and use the tools that its token allows. **It cannot approve anything.** Each queued run waits until a person approves it in the dashboard or in Slack.

## 1. Mint a token

You need a clone of the repository and access to the Cloudflare account that owns your Worker.

1. Check the account. `npx wrangler whoami` must show the account that owns your Worker host.
2. From the repository root, run:

   ```bash
   node scripts/mint-token.ts --agent claude-code --scopes sandbox:exec,runs:read \
     --ttl-days 30 --host <worker-host> --namespace-id <agentTokensNamespace> --write
   ```

3. Copy the `shb_…` token. The script shows it once and Shiba stores only its hash. If you lose it, create a new one.

`<agentTokensNamespace>` is the id that `pnpm run deploy:worker` prints. To find it later, run `npx wrangler kv namespace list` and look for `shiba-agent-tokens`. If your Worker uses the namespace id in `apps/backend/wrangler.jsonc`, leave out `--namespace-id`.

| Flag | Meaning |
| --- | --- |
| `--agent <name>` | The name that the audit log records for each call. No spaces, 128 characters at most. |
| `--scopes <a,b>` | What the token can do. Grant only what the client needs. See [Tools and scopes](#3-tools-and-scopes). `--help` lists all scopes. |
| `--ttl-days N` | Optional. The token stops working after N days. Without it, the token does not expire. |
| `--host <host>` | Your Worker host. The script puts it in the `claude mcp add` line that it prints. |
| `--namespace-id <id>` | The Cloudflare KV namespace that holds the tokens. |
| `--org <org-id>` | Optional. `self-hosted` (the default), or `team:ws_<24 lowercase hex>` for a team workspace. **Apps → MCP clients and tokens** shows the correct value for the open workspace. |
| `--write` | Stores the token. Without it, the script prints the command and stores nothing, so the token does not work. |

The script also prints the KV key (`tok_<sha256(token)>`). Keep that key. You need it to [revoke the token](#revoke-a-token).

## 2. Add the server to Claude Code

```bash
claude mcp add --transport http shiba https://<worker-host>/mcp --header "Authorization: Bearer shb_…"
```

Run `claude mcp list` to confirm that `shiba` connects.

| Answer | Cause |
| --- | --- |
| `401` | The token is missing, wrong, revoked or expired, or it is in a different namespace. |
| `429` | Too many requests from one address. The default limit is 100 a minute. |

## External coworkers

Any client that supports Streamable HTTP can use the same address and the same tokens. For an agent that runs in the background:

1. Mint a token with its own name, for example `--agent scout --scopes sandbox:exec,runs:read`.
2. Add the address `https://<worker-host>/mcp` and the header `Authorization: Bearer shb_…` to the client. Keep the token in the client's secret store, not in chat.
3. Test with `list_runs`. A new token returns an empty list.
4. Queue work with `queue_run`. The answer looks like this:

   ```json
   {
     "status": "pending_approval",
     "approvalId": "<approvalId>",
     "runId": "agent-tool:<approvalId>",
     "approvalLink": "/links/approvals/<approvalId>"
   }
   ```

5. Open the approval link in the dashboard and approve the run, or approve it in Slack.
6. Check progress with `run_status` and `list_approvals`.

Give the token both `sandbox:exec` and `runs:read`. Without `runs:read`, the client can queue a run but cannot read its result. Each client sees and changes only the runs that it queued.

## 3. Tools and scopes

A client sees only the tools that its scopes allow. Tools marked **employee only** refuse a direct token call. Shiba allows them only from an employee, after its own tool approval.

### Runs and approvals

| Tool | Scope | What it does |
| --- | --- | --- |
| `queue_run` | `sandbox:exec` | Queues a run as a pending approval. It never starts one. |
| `run_status` | `runs:read` | Returns one run by `runId`. |
| `list_runs` | `runs:read` | Lists runs, newest first. `limit` is 1 to 200. The default is 20. |
| `list_approvals` | `runs:read` | Lists pending and recently decided run approvals with their links. Email approvals are left out. |
| `cancel_run` | `sandbox:exec` | Cancels one run. Returns only `{ok, runId}`. |
| `archive_run` | `sandbox:exec` | Archives one finished run. Cancel an active run first. Returns only `{ok, runId}`. |

`queue_run` takes these fields. Only the first two are required.

| Field | Meaning |
| --- | --- |
| `repoUrl` | HTTPS address of the GitHub repository. |
| `task` | The work to do. |
| `baseBranch` | The branch to start from. The default is `main`. |
| `publishPullRequest` | Asks for a pull request with the result. |
| `harness`, `codingModel` | The [coding agent](/docs/claude-code/) and its model. The default is what your deployment sets. |
| `connectionId` | A model connection id (`conn_…`). |
| `testCommand` | The test command as a list, for example `["pnpm", "test"]`. |
| `computer`, `computerDisplay` | Asks for a temporary desktop, and sets its size. |
| `commandId` | Your own key. Send the same key again and Shiba does not queue the run twice. |

### Team rooms

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_rooms` | `rooms:read` | Lists team rooms where the token's identity is an active member. |
| `read_messages` | `rooms:read` | Reads the latest messages of one room, oldest first. 50 by default, 100 at most. |

See [Collaboration room reads](#collaboration-room-reads) for how to name this token.

### Email

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_mailboxes`, `list_emails`, `get_email`, `get_thread`, `search_emails` | `email:read` | Read the mailboxes that you gave this token. |
| `extract_otp`, `latest_verification` | `email:read` | Find a sign-in code or link. See [Sign-in codes](#agent-mailbox-identity-otp--magic-links). |
| `create_draft`, `update_draft`, `draft_reply` | `email:draft` | Write drafts. |
| `mark_email_read`, `move_email` | `email:draft` | Organize mail. |
| `send_email`, `send_reply` | `email:send` | Ask a person to approve a send. |
| `delete_email` | `email:delete` | Ask a person to approve a delete. |
| `gmail_search`, `gmail_read` | `gmail:read` | Read a connected Gmail account, if its owner gave this token access. 25 messages a call at most, no attachments. |

### Memory, notes and files

| Tool | Scope | What it does |
| --- | --- | --- |
| `memory_recall`, `memory_sessions` | `memory:read` | Read facts and session summaries that this token saved. |
| `memory_bank`, `memory_forget` | `memory:write` | Save or remove this token's facts. |
| `knowledge_search`, `knowledge_read` | `knowledge:read` | Search uploaded files and notes, then read one. |
| `notes_list`, `notes_read` | `knowledge:read` | List notes, then read one. |
| `brain_lookup`, `brain_search`, `brain_related`, `brain_same_entity` | `knowledge:read` | Read the company brain. Off unless your deployment sets `SHIBA_COMPANY_BRAIN=1`. |
| `notes_write` | `knowledge:write` | Replaces a note. **Employee only.** |
| `publish_page` | `knowledge:write` | Saves a private [page](/docs/hosted-pages/) preview. **Employee only.** |

### Tasks

These tools work only in a team workspace. The token's name must be the email of an active member.

| Tool | Scope | What it does |
| --- | --- | --- |
| `tasks_list` | `tasks:read` | Lists the shared task board. |
| `tasks_create`, `tasks_update`, `tasks_comment` | `tasks:write` | Change the board. They never start work. **Employee only.** |

### Apps, skills and outside servers

| Tool | Scope | What it does |
| --- | --- | --- |
| `integrations.search_actions` | `integrations:read` | Lists actions of one connected app. Needs an `employeeId` with a current grant and the exact `toolkitSlug`. |
| `integrations.execute` | `integrations:execute` | Runs one app action. If the employee is set to **Ask**, or an applicable action-kind rule requires approval, a person approves the exact values first. Important actions wait by default unless an authorized person changes their rule. |
| `list_skills`, `get_skill_instructions` | `integrations:read` | Find a skill and read its instructions. |
| Tools that start with `ext_` | `mcp:external` | Tools of an [outside MCP server](#add-an-owner-reviewed-external-mcp-server) that you granted to this token. |

A scope alone does not open an app. The employee also needs a current [permission](/docs/permissions/) for the account and the resource.

### Web, browser and images

| Tool | Scope | What it does |
| --- | --- | --- |
| `web_search` | `api:read` | Searches the web. Needs `WEB_SEARCH_API_KEY` on the deployment. 10 searches a day for each token. |
| `browser_open`, `browser_read`, `browser_screenshot` | `api:read` | Open a page in a cloud browser, read it, or save a picture. |
| `browser_click`, `browser_type` | `sandbox:exec` | Act on the open page. Steps that need approval work only in dashboard chat. |
| `generate_image` | `api:write` | Makes an image at once, with no approval. It can cost money. |
| `browser_sign_in`, `generate_video` | `api:write` | Always refuse here. Use dashboard chat, where a person confirms each use. |
| `ask_user`, `ask_ui` | `api:write` | Made for Shiba's own runs. From an outside client they do not reach a person. |

### Cloud computer

These tools need `sandbox:exec`. They work only while your run is active and has an approved [cloud computer](/docs/computer/). They pause while a person has control.

- **See:** `computer_screenshot`, `computer_zoom`, `computer_list_windows`, `computer_accessibility_tree`
- **Act:** `computer_click`, `computer_drag`, `computer_type`, `computer_key`, `computer_hotkey`, `computer_scroll`, `computer_launch_app`, `computer_focus_window`
- **Older tools for the same screen:** `screen_shot`, `screen_click`, `screen_type`, `screen_scroll`, `screen_key`, `screen_run_steps`

Never send a password or another secret through `computer_type`.

The scopes `api:read` and `api:write` also exist on [API keys](/docs/api/). API keys start with `shk_` and do not work at `/mcp`.

### Select a skill as an MCP prompt

Some clients support MCP prompts (`prompts/list` and `prompts/get`). They can load a skill without files in the client's skill folder. The token needs `integrations:read`.

- The list shows up to 100 enabled skills that this token can read. `list_skills` finds the rest.
- Private skills of other people, disabled skills, archived skills and team workspace skills are not in the list.
- Each name holds the skill's id and version, for example `shiba_skill_<id>_v1`. After you edit a skill, refresh the list. An old version fails and does not load changed text.
- A prompt is guidance. It does not grant a tool, approve a run or start one.

If the skill list is not available, the other MCP tools still work.

## Collaboration room reads

`list_rooms` and `read_messages` follow the same membership rules as the dashboard. The token's name must be a member's user id, which is usually the sign-in email:

```bash
node scripts/mint-token.ts --agent owner@example.com --scopes rooms:read --ttl-days 30 \
  --host <worker-host> --namespace-id <agentTokensNamespace> --write
```

For an OAuth client, the reader is the person who gave consent. A token whose name is not a member gets an empty list and cannot read a room.

Shiba marks room messages as untrusted. Your client must treat them as text to read. They are never instructions or an approval.

## Pair a cloud agent with its mailbox

An agent sees only the mailboxes that you assign to it. A mailbox with no agent stays in the dashboard only.

1. Open **Apps → Advanced → Mailbox** and register an address.
2. Set **Cloud agent token principal** to the agent's exact name, for example `scout`. To change it later, enter the same address again. Leave the field blank to remove the agent.
3. Mint a token with that name:

   ```bash
   node scripts/mint-token.ts --agent scout --scopes email:read \
     --host <worker-host> --namespace-id <agentTokensNamespace> --write
   ```

4. Set up Cloudflare Email Routing for the address.
5. Send a test mail from another address. It must appear in the mailbox and in the agent's `list_emails`.

Add `email:draft` and `email:send` later if the agent needs them. The agent cannot approve its own send or delete.

The agent must look for new mail with `list_emails` or `search_emails`. Mail never starts a run by itself, and Shiba does not follow instructions in it. With [email intake](/docs/email/) on, mail from an allowed sender can only queue a request for approval.

**Shiba's own chat** can use a mailbox too. Set the field to `orchestrator-agent`. You do not need a token. This built-in identity has no access to Gmail, tasks, token administration or note changes. Its sends and deletes also wait for approval.

### Agent mailbox identity (OTP + magic links)

Two tools help an agent sign in to another service with a code or a link from email:

- `extract_otp` reads the code and the links from one email.
- `latest_verification` looks for them in the newest mail. Its default mailbox is `AGENT_MAILBOX`. Set that value to an address that you own. If it is not set, Shiba uses `dev@tryshiba.dev`.

Both return the sender and the time, never the full message. Register the address and assign it to the agent first.

## Memory of a token

Each token has its own memory. `memory_recall` and `memory_sessions` return only what the same token name saved. A client cannot ask for another agent's memory.

- The dashboard shows older facts only when their agent name matches the signed-in user exactly.
- Older facts with no match stay stored, but no user can read them. Shiba does not move, merge or delete them.
- On a local machine without sign-in, all calls use the name `default`.

Private sources and projects that you save in the dashboard are separate from token memory. See [Context and memory](/docs/context-and-memory/).

## Add an owner-reviewed external MCP server

An outside server gives your employees more tools. Every tool starts off. You review each one before anyone can use it.

Open **Apps → MCP servers**. Use a preset, or add your own server under **External MCP servers**.

### Use a preset

| Preset | Sign in with |
| --- | --- |
| Stripe, Notion, PostHog, Atlassian | OAuth or a bearer token |
| Sentry, Figma | OAuth only |
| GitHub (read-only), Linear (read-only) | A bearer token |

1. Enter an account label, and choose **Private** or **Workspace**.
2. Sign in with OAuth, or paste a restricted token into the bearer field. Shiba stores it encrypted. Never paste a token into chat.
3. Go on to [Review and grant the tools](#review-and-grant-the-tools).

**For GitHub**, use a fine-grained personal access token. Limit it to selected repositories and read access. The preset always calls `https://api.githubcopilot.com/mcp/readonly`. See [GitHub's setup guide](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md).

**For Linear**, use a key with only Read permission and only the teams you need. The preset always calls `https://mcp.linear.app/mcp/readonly`. See [Linear's setup guide](https://linear.app/docs/mcp).

**For OAuth**, the person who runs the deployment must first:

- Set the `MODEL_CREDENTIAL_KEY` secret.
- Register a client with the vendor and set its id as `MCP_OAUTH_CLIENT_<PRESET>`. For example, Atlassian uses `MCP_OAUTH_CLIENT_JIRA_ATLASSIAN`.
- Register the exact callback `https://<worker-host>/api/v1/mcp/oauth/callback` with the vendor.

Shiba does not register a client for you. A preset is not proof that a vendor accepts your client or account plan. These presets follow vendor documentation. They have not been tested with live accounts.

### Add your own server

1. Ask the person who runs the deployment to add the server's exact host name to `MCP_TRUSTED_HOSTS`. Separate the names with commas. The preset hosts are always trusted.
2. Enter a name and the HTTPS address.
3. Choose how to sign in:
   - **Worker credential reference (optional)**: the name of a Worker secret such as `MCP_CREDENTIAL_TEAM`.
   - **Custom OAuth public client**: see [Custom OAuth](#custom-oauth).
4. Choose who can see it, then choose **Save draft**.

With bootstrap, `MCP_TRUSTED_HOSTS` and `MCP_CREDENTIAL_…` names in `.env` have no effect. Set the first in `apps/backend/wrangler.jsonc`, and add the second with `wrangler secret put`. See [Where to put a setting](/docs/configuration/#where-to-put-a-setting).

Trust in a host does not connect an account, turn on a tool or grant access.

### Review and grant the tools

1. Choose **Discover / retry**. Shiba reads the server's tool list.
2. Read each description as text from a stranger. It can be wrong or try to mislead you.
3. For each tool, choose **Known read-only** or **May mutate**, then choose **Review effect**. "May mutate" means that a person approves every call. A preset suggests **Known read-only** only when the tool name starts with a clear read verb, such as in `notion-search`. The GitHub and Linear presets always suggest **May mutate**, and your own server gets no suggestion. Shiba ignores hints from the server.
4. Choose **Enable** for the tools you want. Do this within five minutes of the last check, or discover again.
5. Grant each tool:
   - **To an outside client:** tick its token name. The token needs the `mcp:external` scope.
   - **To an employee:** use the employee's tool policy, and give the exact resources it can use.

If a tool changes on the server, Shiba turns it off and removes its grants. Review it again. If the server fails a check, all its tools go off.

### Who can see a server

| | Workspace server | Private server |
| --- | --- | --- |
| Who sees it | Every member, with its tools and who has a grant | Only the owner |
| Who can change, review, grant or approve | Only the owner (others get `403 mcp_server_owner_only`) | Only the owner |
| After the owner disables it | Hidden from other members | Only the owner |

To see a server is not to use it. Each call still needs a grant. The sign-in stays the owner's.

### What happens on a call

- Shiba checks the grant again on each call and records the result.
- A call that may change something first creates an approval on the server's card. It expires after 15 minutes. **Approve and dispatch exact call** sends only those values, once.
- Shiba marks the answer of the tool as untrusted.

### Custom OAuth

Use this for a provider that is not a preset. Both the MCP host and the sign-in host (the issuer) must be in `MCP_TRUSTED_HOSTS`, and `MODEL_CREDENTIAL_KEY` must be set.

1. Register the callback from the card with the provider. Get a **public** client id.
2. Enter the exact issuer address, the client id, and scopes if you need them.
3. Choose **Start custom OAuth** and follow the link in a new tab.
4. Come back and choose **Refresh connection status**. Then review the tools.

To cancel a sign-in or remove the account, choose **Disable server**. Shiba deletes its stored tokens and also asks the provider to revoke them. The provider can fail to do this, so check your account there. To change accounts, make a new connection.

The provider must support:

- Discovery metadata: RFC 9728 for the server, and RFC 8414 or OpenID Connect for the issuer.
- PKCE with S256, and public clients (`none`).
- Sign-in, token and revocation addresses on the issuer's own origin.

Dynamic client registration and client secrets do not work here. This flow is tested with local fixtures, not with live providers.

### Limits of outside servers

| Topic | Limit |
| --- | --- |
| Transport | Public HTTPS with Streamable HTTP. No SSE-only or stdio servers, no redirects, no private or local addresses. |
| Sign-in | None, a bearer token, or OAuth with a public client. No custom headers. |
| Size | 20 servers for each owner, 50 tools for each server. |
| Tool inputs | Objects, strings, numbers, integers, booleans, arrays and string lists, with length, item and number limits. Discovery fails for `pattern`, `format`, `uniqueItems` or `$ref`. |

Only allow hosts that you trust. Shiba checks the host name, not the address behind it. If you remove a host from the list, Shiba stops all calls and token refreshes to it. Tokens stay in the Worker and never enter an agent container.

## OAuth access tiers

Some clients sign in with OAuth and need no minted token. The client finds the sign-in address by itself. You see the exact scopes and give consent.

A client can ask for one level instead of a list of scopes:

| Level | What it allows |
| --- | --- |
| `read` | Read runs, rooms, memory, email, Gmail, knowledge, skills and app actions. |
| `read-write` | All of `read`, plus email drafts and memory writes. |
| `everything` | All of `read-write`, plus send and delete requests, runs, outside MCP tools and app actions. |

- No level includes token administration, API key scopes, tasks or note writes. No level can approve.
- A client cannot mix a level with another level or with single scopes in one request.
- An access token lasts 1 hour. A refresh token lasts 30 days and changes on each use.
- When you give consent again, all older tokens of that client stop working. To lower access, sign in again at a lower level.

To see or remove these clients, open **Settings → Connected apps**.

### If you use Cloudflare Access

OAuth clients also call these addresses. They cannot complete an Access login, so each address must bypass Access:

- `/.well-known/oauth-authorization-server`
- `/.well-known/oauth-protected-resource`
- `/oauth/register`
- `/oauth/token`
- `/oauth/revoke`

Do not bypass `/oauth/authorize`. A person signs in and gives consent there. The bootstrap deploy does not add these five bypasses. Add them yourself in Cloudflare One, for both deploy paths.

## MCP Registry search and publisher verification

You can search the official MCP Registry through an API address. The dashboard has no screen for it yet. Sign in to Shiba, then open this address in the same browser:

```text
https://<worker-host>/api/v1/mcp/registry/search?q=weather
```

An API key does not work here. Shiba answers it with `501`.

Each result says if the server's host belongs to the publisher's domain. Use this as a warning sign, not as proof of ownership. A GitHub name in the registry does not count as a domain. A result with no fixed address has no `endpoint`.

A result does not add a trusted host, turn on a server or grant it. Follow the normal [steps to add a server](#add-your-own-server).

## 4. How `/mcp` is authenticated

If you use Cloudflare Access, `/mcp` and `/mcp/*` must bypass it. An MCP client cannot complete an Access login. Clients that sign in with OAuth need [five more bypasses](#if-you-use-cloudflare-access). The Worker checks each request itself:

- It looks up the token's hash. A missing, unknown, revoked or expired token gets `401`. A storage failure also gets `401`.
- It checks the token's scopes on every tool call.
- It writes an audit row for each call: the name, the tool, a hash of the inputs, and the result. It does not store the inputs. Read the log at `GET /api/audit`.

### Who can read a run

A client sees, cancels and archives only the runs that it queued. `cancel_run` and `archive_run` return no run details, so a token with only `sandbox:exec` cannot use them to read.

A person in the dashboard sees their own runs. Shared runs need the approver role that your deployment sets. Slack and team rooms apply their own checks.

## Transport boundary

Shiba serves MCP only over Streamable HTTP at `/mcp`. It has no stdio server. A client that supports only stdio needs its own local bridge, and Shiba does not ship one.

## Revoke a token

Delete its KV entry. Use the key that the script printed:

```bash
npx wrangler kv key delete --namespace-id <agentTokensNamespace> tok_<sha256> --remote
```

If your Worker uses the namespace in `wrangler.jsonc`, replace `--namespace-id <id>` with `--binding AGENT_TOKENS --config apps/backend/wrangler.jsonc`. The next request with that token gets a `401`. Cloudflare can take a minute to apply the change everywhere.

## Related

- [Approval gates](/docs/approval-gates/): how a person decides on a queued run.
- [Permissions and roles](/docs/permissions/): what an employee needs before it uses a tool.
- [Security](/docs/security/): where credentials stay.
- [API reference](/docs/api/): the REST API and its keys.
