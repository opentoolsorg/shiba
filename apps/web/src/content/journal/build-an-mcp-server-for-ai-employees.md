---
title: How to give AI employees a new tool with MCP
description: Design a remote MCP server that Shiba can connect to, and take its tools through review, enablement, and per-employee grants.
pubDate: 2026-11-15
updatedDate: 2026-12-22
category: guide
summary: What your MCP server must support, how to design tools an approval flow can work with, and the steps from draft to a granted employee tool.
---

![Glowing glass tool cartridge slotting into a socket on an isometric console](/blog/build-an-mcp-server-for-ai-employees.webp)

If your AI employees need a tool Shiba does not ship, the supported route is a
remote MCP server. This guide covers what that server has to support, how to
design its tools so they work well with approvals, and the steps an owner takes
before any employee can call one.

The short version: build a small HTTPS server with narrow tools and strict
input schemas, keep reads separate from writes, and expect every tool to start
disabled until someone reviews it.

## What MCP is, briefly

The Model Context Protocol is a standard way for an AI client to discover and
call tools on a server. The server lists its tools, each with a name, a
description, and a JSON Schema for its input. The client calls a tool by name
with arguments that match the schema and gets a result back.

Shiba uses MCP in two directions. Its own `/mcp` gateway lets external clients
queue runs and read status. This post is about the other direction: Shiba
connecting out to your server so employees can use its tools. The full
reference is in the [MCP docs](/docs/mcp/).

## What your server must support

Shiba is strict about the servers it will talk to. Check these before you write
any tool logic.

| Requirement | What Shiba supports | What it rejects |
| --- | --- | --- |
| Transport | HTTPS Streamable HTTP | SSE-only servers, stdio servers, redirects |
| Location | A public hostname the operator has trusted | Private, local, or metadata addresses, IP literals |
| Authentication | None, a bearer token stored as a Worker secret, or OAuth with a public client | Custom auth headers, client secrets, dynamic client registration |
| Input schemas | Objects, strings, numbers, integers, booleans, arrays, string enums, and basic bounds | `pattern`, `format`, `uniqueItems`, `$ref` |

Two of these catch people out.

**Schemas use a strict subset.** Unsupported keywords make discovery fail
rather than being ignored. If you validate an email address with `format:
"email"` or an ID with a `pattern`, move that check into your server code and
keep the schema simple.

**The host must be trusted explicitly.** The operator adds your server's exact
hostname to `MCP_TRUSTED_HOSTS`. The [MCP docs](/docs/mcp/#add-your-own-server)
say where to set it with an Alchemy deploy. For custom OAuth, both the MCP host
and the issuer host must be listed. Trusting a host only permits the connection
flow. It does not connect an account or enable a tool.

If you use OAuth, Shiba expects resource metadata (RFC 9728) and authorization
server or OIDC metadata (RFC 8414), S256 PKCE, and a pre-registered public
client. Tokens stay encrypted in the Worker. They are never sent to an agent
container.

## Design tools for an approval flow

How you shape your tools determines how much review they need. A few
principles make the difference.

### Separate reads from writes

When an owner reviews a discovered tool, they classify it as read-only or "may
mutate." A tool marked as mutating requires human approval for every exact
call. If one tool both looks something up and changes it, it has to be treated
as a write, and every lookup will wait for approval.

Split them. A `get_order` tool and a separate `update_order_note` tool let the
read run freely while the write stays gated.

### Make arguments complete and explicit

The approval card shows the exact payload. A reviewer can judge
`{"order_id": "A-1042", "note": "Customer asked to delay shipping"}`. They cannot
judge `{"action": "apply_pending"}`, where the effect depends on server state
they cannot see.

Put everything that determines the effect into the arguments. Avoid tools whose
meaning depends on hidden context or a previous call.

### Keep descriptions factual

Shiba treats remote tool descriptions as untrusted text, and the owner is told
to read them that way. Describe what the tool does and what it changes, in
plain words. Do not put instructions to the model in the description. They will
be read with suspicion, and they make review harder.

### Make writes safe to repeat

Shiba dispatches an approved write once, but your server may have other
clients, and networks fail in ways that leave the outcome unclear. Accept a
caller-supplied request ID, or design writes so that applying the same
arguments twice has the same effect as applying them once.

## An example tool definition

Here is an example of a read tool that fits the supported schema subset. It is
illustrative, not a tool Shiba ships.

```json
{
  "name": "get_stock_level",
  "description": "Returns the current stock count for one product SKU in one warehouse. Read-only.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "sku": { "type": "string", "minLength": 1, "maxLength": 64 },
      "warehouse": { "type": "string", "enum": ["north", "south"] }
    },
    "required": ["sku", "warehouse"]
  }
}
```

The SKU check uses length bounds rather than a `pattern`. If you need stricter
validation, do it in the handler and return a clear error. The warehouse is an
enum, so the reviewer and the model both see the allowed values.

## From draft to a granted tool

Once the server is running, the owner of the Shiba installation takes it
through these steps. Each one is a separate decision.

1. **Create a draft.** Open **Extensions → Connectors** and choose the **MCP
   servers** tab. Under **External MCP servers**, add the HTTPS endpoint. Choose
   the authentication: a Worker credential reference, or a custom OAuth public
   client. Then choose **Save draft**.
2. **Connect.** For OAuth, follow the sign-in link and refresh the connection
   status. For a bearer token, the operator provisions the secret.
3. **Discover.** **Discover / retry** fetches a bounded snapshot of the tool
   schemas. A schema with unsupported keywords fails here.
4. **Review each tool.** Read the description as untrusted text and classify
   the effect as **Known read-only** or **May mutate**.
5. **Enable.** Only reviewed tools can be enabled. Enable them within five
   minutes of the last discovery, or choose **Discover / retry** again.
6. **Grant.** For an employee, open **Employees → Tool policy** and give the
   tool and the exact resources it needs. For an outside MCP client, tick its
   token name. That token needs the `mcp:external` scope. An account connection
   does not grant access by itself.

**Tool policy** covers employees in your personal workspace. It is not available
for team employees today.

If your server later changes a tool's schema, Shiba disables that tool and
clears its grants until it is reviewed and enabled again. Plan schema changes
like releases. A server health error also disables its tools until discovery is
retried.

At call time, Shiba reloads the policy, so a tool that was revoked does not
stay usable because an older list included it. Calls classified as mutating
create an exact-argument approval, and the approved action executes only that
frozen payload. A model retry never dispatches a write.

## When MCP is not the right route

- **You only need a read from a supported vendor.** Check the curated presets
  in **Extensions → Connectors**, on the **MCP servers** tab, first. There are
  presets for eight vendors, including read-only GitHub and Linear endpoints.
- **The tool must run locally.** Shiba does not expose or connect to stdio
  servers from the Worker. A local bridge would be a separate component.
- **The work is a fixed sequence.** If no model judgment is involved, an
  automation or a script is simpler.
- **You need confidential OAuth clients or dynamic registration.** These are
  not supported in the custom lane today.

## Status

The custom OAuth lane is verified with local fixtures, not live provider
accounts. The presets follow vendor documentation and were not tested with live
accounts. The supported code paths still need live
verification against each vendor and deployment, so test your server with one
employee and one read before granting writes. [Least privilege for AI
agents](/blog/least-privilege-for-ai-agents/) and [governing tool
calls](/blog/governing-tool-calls/) cover how to size those grants.

## Try it

Stand up a server with one read tool. Then add it as a draft under **Extensions
→ Connectors** in [the app](https://app.tryshiba.dev/tasks/), or in an instance
you run from the [self-hosting guide](/docs/self-hosting/). Hosted access is by
invitation. The [connections
guide](/docs/connections/) explains how app access and employee grants fit
together.
