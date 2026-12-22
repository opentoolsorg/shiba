---
title: TypeScript SDK
description: Call your own Shiba from TypeScript with @shiba/sdk. Ask employees, follow work, read results, and handle errors and retries in typed code.
sidebar:
  order: 2
---

[`@shiba/sdk`](https://github.com/opentoolsorg/shiba/tree/main/packages/sdk) is a small TypeScript client for the `/api/v1` address of your Shiba. It has no runtime dependencies and uses `fetch`. It runs in Node 20 or later, Bun, Deno, browsers, and Workers.

If you are new to the API, read [API reference](/docs/api/) first. It shows the same requests with `curl`.

## Install

The package is not on npm yet. Use it from a clone of the Shiba repository:

1. Clone the repository and run `pnpm install`.
2. Build the SDK. Your code imports the built files.

   ```bash
   pnpm -C packages/sdk build
   ```

3. Add it to your own package inside the same workspace:

   ```bash
   pnpm add --workspace @shiba/sdk
   ```

The license is **AGPL-3.0-only**, the same as Shiba.

## Connect

Create a key in **Settings → API keys**. Turn **write** on if your code asks questions. Then give the client your address and the key:

```ts
import { Shiba } from "@shiba/sdk";

const shiba = new Shiba({
  baseUrl: "https://shiba.example.com",
  apiKey: process.env.SHIBA_API_KEY!,
});
```

`baseUrl` is the address of your Shiba, **without** `/api/v1`. The client adds that part.

Keep the key on a server. Do not put it in code that runs in a browser.

### Know what your sign-in opens

| Sign-in | Use it for |
| --- | --- |
| API key | `openai`, `employees`, and `orgAgents`, in the Personal workspace |
| Dashboard session, with no `apiKey` | All parts of the client, from a page on the same address as Shiba |
| Paired device | Threads, runs, events, approvals, and the other parts, from your own app |

An API key gets a `501` error from every other part, such as `threads`, `runs`, `events`, and `approvals`. To queue a coding task from a script, use [HTTP triggers](/docs/triggers/).

## Ask an employee

This works with an API key:

```ts
const { data } = await shiba.openai.models();
console.log(data); // one entry for each employee

const answer = await shiba.openai.chat({
  model: "cag-0123456789abcdef01234567", // an id from the list, or the employee's slug
  messages: [{ role: "user", content: "Give me three names for a launch email." }],
});
console.log(answer);
```

To show the answer while the employee writes it, use `chatStream`:

```ts
const chunks = shiba.openai.chatStream.call(shiba, {
  model: "cag-0123456789abcdef01234567",
  messages: [{ role: "user", content: "Say hello." }],
});

for await (const chunk of chunks) {
  process.stdout.write(chunk.choices[0]?.delta.content ?? "");
}
```

Keep `.call(shiba, ...)`. In this version, a direct `shiba.openai.chatStream(...)` call fails. An answer that was cut off ends with `finish_reason: "length"`.

The employee only answers here. It cannot use tools, connected apps, repositories, or a sandbox. Shiba can save the conversation. Send the same `conversationId` to continue it.

You can also ask from a terminal in the repository. Set `SHIBA_API_KEY` first:

```bash
pnpm shiba chat --model <employee-id> "Summarize this"
```

## Work with threads

A thread holds one coding task. These calls need a dashboard session or a paired device:

```ts
const receipt = await shiba.threads.create({
  repoUrl: "https://github.com/acme/website",
  task: "Fix the flaky test",
});
console.log(receipt.approvalId);
```

Nothing runs yet. A person must approve the task first. After that, find the thread and read it:

```ts
const threads = await shiba.threads.list();
const thread = await shiba.threads.get("thread-id");
```

Send a follow-up message:

```ts
await shiba.threads.send("thread-id", {
  text: "Also update the README",
  delivery: "interrupt",
});
```

| `delivery` | While the thread is running |
| --- | --- |
| `interrupt` | Shiba stops the current run and asks for approval of the new work. This is the default. |
| `queue` | Shiba saves the message, and the run goes on. Shiba does not send a saved message by itself yet. |

If the thread is not running, both values ask for approval of a new run.

## Follow the work

```ts
for await (const event of shiba.threads.stream("thread-id")) {
  console.log(event.type, event.data);
}
```

The client connects again after a lost connection and continues after the last event. It tries up to eight times in a row. Pass `{ reconnect: false }` to stop after the first connection.

`shiba.events.stream()` follows all your threads. `shiba.threads.streamTicket("thread-id")` returns an address that opens one stream without a header. It is valid for 60 seconds.

## Read results

These calls need a dashboard session or a paired device:

```ts
const approvals = await shiba.approvals.list();
const files = await shiba.artifacts.list("thread-id");

const status = await shiba.pullRequests.status("thread-id");
const comments = await shiba.pullRequests.comments("thread-id");
const review = await shiba.pullRequests.review("thread-id");
```

`shiba.artifacts.content("thread-id", index)` downloads a file and checks its size and SHA-256.

To read a team workspace, pass its ID to `employees.list` or `connections.list`. This needs a dashboard session. An API key gets a `403` error if you pass one. Chat with the employees of a team workspace also needs a signed-in member, so an API key of that workspace gets `403`.

## Use it in a page on the same address

Leave `apiKey` out. The browser sends the dashboard session cookie:

```ts
const shiba = new Shiba({ baseUrl: window.location.origin });
```

## Pair a device

Use this for your own mobile or desktop app.

1. In a signed-in dashboard session, call `shiba.devices.pairingCode({ deviceName: "My phone" })`. The code works once, for 10 minutes.
2. In the app, call `shiba.devices.pair({ code, deviceName: "My phone" })`.
3. Send the `accessToken` as `apiKey`. It is valid for 10 minutes.
4. Before it ends, call `shiba.devices.refresh(refreshToken)`. Store the new pair of tokens each time.

Use each refresh token only once. If Shiba sees an old one again, it revokes the device. Call `shiba.devices.revoke(deviceId)` for a lost device.

`@shiba/app-core` in the repository has React hooks on top of this client: `useThread`, `useApprovals`, `useEmployees`, and `useRunStream`. `apps/mobile` is an example app for development. It is not in an app store and has no push notifications yet.

## Handle errors and retries

A failed response throws `ShibaApiError`. It has the HTTP `status` and the `body`. The client removes keys and tokens from the body.

```ts
import { ShibaApiError } from "@shiba/sdk";

try {
  await shiba.openai.models();
} catch (error) {
  if (error instanceof ShibaApiError) console.error(error.status, error.body);
  else throw error;
}
```

The client tries again up to three times and waits longer each time. It does this for the statuses `408`, `425`, `429`, `500`, `502`, `503`, and `504`. Only these calls repeat:

- every `GET` request
- `threads.create`, which adds a `requestId` if you do not send one
- `threads.send`, if you send a `clientKey`

Set `maxRetries` in the constructor to change the number. If your own code calls `threads.create` again after a failure, send the same `requestId` yourself. Without it, you get a second task.

With `delivery: "interrupt"` on a running thread, Shiba does not check the `clientKey`. A repeat can add a second approval, so leave `clientKey` out there. The client then does not try again.

## Update the types

This is for people who change Shiba itself. The types come from `apps/backend/src/v1/openapi.json`. After you change that file, run:

```bash
pnpm -C packages/sdk generate:types
pnpm -C packages/sdk check:types
```

Runnable examples are in `packages/sdk/examples/`.

## Related

- [API reference](/docs/api/)
- [All API operations](/reference/api/)
- [HTTP triggers](/docs/triggers/)
- [Approvals and control](/docs/approval-gates/)
