---
title: Custom APIs
description: Register any REST API once, turn its operations into employee tools, and decide per employee whether each one asks, runs, or stays off.
---

Custom APIs let a workspace owner or admin connect a REST service that Shiba has no connector for, such as an internal billing service, a status page or a vendor API. You enter the base URL, how the API expects to be authenticated, and the operations it offers. Each operation becomes a tool your AI employees can find with tool search and call.

The feature is off by default. An operator turns it on by setting `SHIBA_CUSTOM_API=1` on the Worker and applying migration 0097.

## Add an API

Open **Extensions → Custom APIs** (in a team workspace, **Integrations → Custom APIs**) and choose **Add an API**.

| Field | What to enter |
| --- | --- |
| Name | A short name employees and approvers will see, such as "Billing API". |
| Base URL | The public `https://` address every request starts with, such as `https://api.example.com/v1`. Shiba refuses plain `http`, private and internal addresses, user names in the URL, and ports below 1024 other than 443. |
| Authentication | One of the schemes below. |
| Token, key, password or secret | Stored encrypted. It is never shown again; leave it blank when editing to keep the saved one. |
| Operations | The calls employees may make. Type them in, or paste an OpenAPI 3 document (JSON) and choose **Read operations**. |

### Authentication schemes

| Scheme | What Shiba sends |
| --- | --- |
| No credential | Nothing extra. |
| Bearer token | `Authorization: Bearer <token>`. |
| API key in a header | The key in the header you name (default `X-API-Key`). Standard headers such as `Host` or `Content-Type` cannot be used. |
| API key in the query string | The key as the query parameter you name (default `api_key`). An employee's arguments cannot set that parameter. |
| Basic auth | `Authorization: Basic` with the user name you enter and the saved password. |
| HMAC-SHA256 signature | A hex HMAC-SHA256 of the exact request body, keyed with the saved secret, in the header you name (default `X-Signature`). |

The Worker adds the credential when it sends the request. It never appears in a tool's description, an approval, a request preview, a tool result or a sandbox.

### Operations

Each operation has a key (lowercase, such as `list_orders`), a method (GET, POST, PUT, PATCH or DELETE), a path template such as `/orders/{id}`, a description and a JSON Schema for its parameters. Path placeholders are required strings. Other top-level parameters go into the query string. A write operation takes its JSON body in a parameter named `body`. An API can have up to 50 operations, and a workspace up to 20 APIs.

**Read operations** proposes operations from an OpenAPI 3 JSON document and fills in the name and base URL if they are empty. Nothing is saved until you save the API. It resolves local `$ref`s, keeps path and query parameters and JSON request bodies, and lists any operation it skipped with the reason, such as one that needs a required header or a non-JSON body.

## Test an operation

Choose **Test** next to a GET operation, enter its arguments as JSON and choose **Show the request**. Shiba shows the exact method and URL it would send and how it would authenticate. **Send this request** sends exactly that request once and shows the status and the first 64 KB of the response. If anything changed since you looked, such as the arguments, the base URL or the credential, Shiba asks you to look again. Write operations cannot be tested from this page.

## Levels per employee

Every operation starts at **Ask** for every employee. Under **Levels per employee**, choose an employee to change a level:

- **Ask**: each call waits until the person who started the session approves the exact request.
- **Auto**: GET operations run without asking. Write operations cannot be set to Auto.
- **Off**: the employee does not see the tool.

## Approving a request

When an employee calls an operation at Ask, nothing is sent. The request appears under **Employees → Tool policy** in **Pending exact-payload approvals**, with the method, the full URL, the JSON body and how Shiba will authenticate. Only the person whose session asked can approve or deny it, and only from the dashboard; chat and Slack approval buttons do not decide these. An approval covers one request with those exact arguments in that session. After you approve, the employee calls the tool again with the same arguments and the request is sent once; a further call with the same arguments returns the earlier receipt instead of sending again. An approval stops applying if the base URL, the authentication, the credential or the operation changes, and it expires after 15 minutes.

## Limits and safety

- Requests go only to the registered host and below the base URL's path. Path arguments are encoded, and an argument that would leave the base path is refused.
- Shiba does not follow redirects. A redirect answer fails the call.
- Each request times out after 10 seconds. Arguments are limited to 32 KB and responses are cut at 64 KB.
- Responses are marked as untrusted content before the employee reads them.
- An employee working on a task delegated by another employee does not get custom API tools.
- API keys (`/api/v1` bearer credentials) cannot manage custom APIs. Team workspace members can see the list; only owners and admins can add, edit, test, remove or change levels.
