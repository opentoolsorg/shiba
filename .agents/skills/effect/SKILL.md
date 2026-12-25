---
name: effect
description: Write, change or review Effect 4 code in Shiba. Use for retries, time limits, stop signals, cleanup, parallel work, the /api/v1 contract, or any file that imports "effect".
---

# Effect in Shiba

`docs/architecture/change-rules.md` ("Effect usage") owns the decisions: where
Effect is used and where it is not. This skill is the working checklist.

## Before you write

1. Read the installed version, not your memory. Examples for version 2 or 3 are
   wrong here. Start with `apps/backend/node_modules/effect/AGENTS.md`, then
   search `ai-docs/src` and `src` in the same folder.
2. Look at the nearest file in Shiba that does the same job (see the table).
3. Ask if you need Effect. Simple reads, small time limits and pure functions
   stay plain TypeScript. The dashboard, Durable Object methods and
   `@shiba/sdk` have no Effect.

| Job | Copy from |
|---|---|
| A wait that a person can stop | `apps/backend/src/tools/chrome-browser.ts` |
| Close everything, also after an error | `apps/backend/src/preview/with-static-preview.ts` |
| Try again | `withRetry` in `apps/backend/src/harness/retry.ts` |
| A public API operation | `packages/shared/src/api/v1`, `apps/backend/src/api/v1` |
| A test that moves the clock | `apps/backend/test/tool-chrome-browser.test.ts` |

## Rules

- **One border.** Run Effect only with `runWorkerEffect`. Wrap a Promise with
  `tryRunPromise`. No Effect type leaves the module.
- **Stop.** Give `runWorkerEffect` the `signal` of the person. Use
  `Effect.onInterrupt` to cancel work that runs somewhere else.
- **No gap at the start.** When a step starts outside work, put it in
  `Effect.uninterruptibleMask` or `acquireRelease`. Otherwise a stop at that
  moment leaves work that nobody cancels.
- **Cleanup.** Take a thing with `acquireRelease` inside `Effect.scoped`. A
  close that fails must not stop the next close.
- **Retry.** Every retry has an end. Never retry a write with an unknown result.
  For Teams and Slack, wait as long as the service asks.
- **Errors.** Keep the original error as `cause`. It can hold secrets: only
  `obs/log.ts` may write allowlisted diagnostic names and codes, not its
  message or stack, and no person may see the original cause.
- **Names.** Use `Effect.fn("Area.action")` for a reusable function and
  `Effect.gen` for inline code.
- **Handlers.** Read the request, call one function, translate the error.

## Tests

- Test what a user of the code sees: the result, the cancel, the close.
- Use `TestClock` from `effect/testing` for time. Do not wait in a test.
- For a new wait, test a stop. For a new resource, test a failed start.
