---
title: Custom APIs
description: Add a REST API that Shiba has no connector for, turn its operations into employee tools, and choose which calls need approval.
---

Use a custom API when Shiba has no connector for a service. Examples are an internal billing service, a status page or a vendor API. You add the API once. Each operation then becomes a tool your AI employees can find and call.

A workspace owner or admin adds custom APIs. The feature is off by default. To turn it on, an operator sets `SHIBA_CUSTOM_API=1` on the Worker and applies database migration `0097_custom_api_integrations.sql`.

## Add an API

1. Open **Extensions → Connectors** and choose **Custom APIs**.
2. Choose **Add an API**.
3. Fill in the fields below.
4. Choose **Save API**.

| Field | What to enter |
| --- | --- |
| **Name** | A short name that employees and approvers see, such as "Billing API". |
| **Base URL** | The public `https://` address that every request starts with, such as `https://api.example.com/v1`. |
| **Authentication** | One of the schemes below. |
| **Token or key**, **Password** or **Signing secret** | The credential. Shiba stores it encrypted and never shows it again. When you edit, leave it blank to keep the saved one. |
| **Operations** | The calls employees may make, as a JSON list. You can also import them from an OpenAPI 3 document. |

The base URL must use `https`. Shiba refuses a private or internal address, and an address with a user name. The port must be 443, or 1024 and higher.

### Choose an authentication scheme

| Scheme | What Shiba sends |
| --- | --- |
| No credential | Nothing extra. |
| Bearer token | `Authorization: Bearer <token>`. |
| API key in a header | The key in the header you name. The default is `X-API-Key`. You cannot use standard headers such as `Host` or `Content-Type`. |
| API key in the query string | The key as the query parameter you name. The default is `api_key`. An employee cannot set that parameter. |
| Basic auth | `Authorization: Basic` with your user name and the saved password. |
| HMAC-SHA256 signature | A signature of the exact request body in the header you name. The default is `X-Signature`. The value is a hex HMAC-SHA256, keyed with the saved secret. |

Shiba adds the credential when it sends the request. The credential never appears in a tool description, an approval, a preview, a result or a sandbox.

### Describe the operations

Each operation has these parts:

| Part | Rule |
| --- | --- |
| `key` | A short name such as `list_orders`. Use lowercase letters, digits and `_`, up to 40 characters. Start with a letter. |
| `method` | `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. |
| `pathTemplate` | The path, such as `/orders/{id}`. |
| `description` | What the call does. Employees use it to pick the right tool. |
| `paramsSchema` | A JSON Schema for the parameters. |

Shiba places each parameter by its name:

- A name in the path, such as `{id}`, fills that part of the path. It is always required.
- `body` is the JSON request body. A `GET` operation cannot have one.
- Every other parameter goes into the query string.

This example adds one read and one write:

```json
[
  {
    "key": "list_orders",
    "method": "GET",
    "pathTemplate": "/orders",
    "description": "List recent orders.",
    "paramsSchema": {
      "type": "object",
      "properties": { "limit": { "type": "integer" } }
    }
  },
  {
    "key": "refund_order",
    "method": "POST",
    "pathTemplate": "/orders/{id}/refund",
    "description": "Refund one order.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "id": { "type": "string" },
        "body": {
          "type": "object",
          "properties": { "reason": { "type": "string" } }
        }
      },
      "required": ["body"]
    }
  }
]
```

### Import from OpenAPI

1. Paste an OpenAPI 3 document, in JSON, into **Import from OpenAPI 3 (JSON)**.
2. Choose **Read operations**.
3. Review the operations, then save the API.

Shiba saves nothing until you save the API. It fills in the name and the base URL if they are empty.

The import keeps path parameters, query parameters and JSON bodies. It follows only references inside the document. It skips an operation that needs a required header, a required cookie or a non-JSON body. Each skipped operation shows its reason.

## Test a read operation

You can test `GET` operations only.

1. Choose **Test** next to the operation.
2. Enter the arguments as JSON.
3. Choose **Show the request**. Check the method, the URL and the authentication.
4. Choose **Send this request**. Shiba sends it once and shows the status and the response.

If the arguments, the base URL or the credential change, Shiba asks you to look again first.

## Choose a level for each employee

Every operation starts at **Ask** for every employee. To change it, pick the employee under **Levels per employee**.

| Level | What happens |
| --- | --- |
| **Ask** | Each call waits until you approve the exact request. |
| **Auto** | The call runs without asking. Only `GET` operations can use this level. |
| **Off** | The employee does not see the tool. |

## Approve a request

At **Ask**, Shiba sends nothing until someone approves. Only the person whose conversation made the request can decide. You decide in the dashboard. The approval buttons in chat apps do not work for these requests.

These steps work in a personal and in a team workspace:

1. Open your chat with the employee. The request shows above the message box.
2. Check the method, the full URL, the JSON body and the authentication.
3. Choose **Approve** or **Decline**.
4. After you approve, send a message such as "Go on". Nothing runs before that.

In your personal workspace, you can also open **Employees → Tool policy**. Find the request under **Pending exact-payload approvals**. Choose **Approve exact payload** or **Deny**.

After an approval, the employee calls the tool again with the same arguments, and Shiba sends the request once. If the employee repeats that call, Shiba returns the earlier receipt. It does not send the request again.

An approval expires after 15 minutes. It also stops working if the base URL, the authentication, the credential or the operation changes.

**In a team workspace:** use the employee chat. Tool policy lists requests from your personal workspace only.

## Limits

| Item | Limit |
| --- | --- |
| APIs in a workspace | 20 |
| Operations in an API | 50 |
| OpenAPI document | 512 KB |
| JSON body of a request | 32 KB |
| Response | Shiba cuts it at 64 KB |
| Time for one request | 10 seconds |

## Safety rules

- Requests go only to the host you registered, below the path of the base URL.
- Shiba does not follow redirects. A redirect fails the call.
- Shiba marks each response as untrusted before the employee reads it.
- If a request does not finish, its result is unknown. Shiba does not send it again. Check the service before you retry a write.
- A task that runs in a sandbox does not get custom API tools. An employee that works for another employee does not get them either.
- Team members can see the list of APIs. Only owners and admins can add, edit, test or remove an API, or change a level.
- A Shiba API key cannot manage custom APIs.
- When you remove an API, Shiba deletes its credential and every employee level for it.

## Related

- [Approvals](/docs/approval-gates/)
- [Connections and tools](/docs/connections/)
- [Permissions and roles](/docs/permissions/)
