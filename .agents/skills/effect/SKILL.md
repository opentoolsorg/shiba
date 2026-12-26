---
name: effect
description: Write, change or review Effect 4 code in Shiba. Use for retries, time limits, stop signals, cleanup, parallel work, the /api/v1 contract, or any file that imports "effect".
---

# Effect in Shiba

`docs/architecture/change-rules.md` ("Effect usage") owns the decisions: where
Effect is used and where it is not. This skill is the working checklist.

## Before you write

1. Read the installed version, not your memory. Examples for version 2 or 3 are
   wrong here. The package contains its own guide, examples and source:
   - `apps/backend/node_modules/effect/AGENTS.md`: how to write Effect code.
   - `ai-docs/src`: short examples by subject, for example `09_testing`.
   - `src`: the source. Each function has a comment that says when to use it.

   Git ignores this folder, so a normal search does not find it. Use
   `rg --no-ignore -L "timeoutOrElse" apps/backend/node_modules/effect/src`. If the
   folder is missing, run `pnpm install`.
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
| The handler of a public API operation | `apps/backend/src/api/v1/threads-handler.ts`, with its logic in `apps/backend/src/v1/threads.ts` |
| A test that moves the clock | `apps/backend/test/ai-sdk-language-model.test.ts` for an Effect, `apps/backend/test/harness-retry.test.ts` for a Promise |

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
  `Effect.gen` for inline code. An unexpected `/api/v1` failure logs these names
  (`Runs.list > Runs.read`), so use the form `Area.action`.
- **Handlers.** Read the request, call one function, translate the error. The
  logic is plain TypeScript in `apps/backend/src/v1`. Check a body with a Zod
  schema there, not by hand.

## Tests

- Test what a user of the code sees: the result, the cancel, the close.
- Do not wait in a test. Use `TestClock` from `effect/testing` when the test runs
  the Effect itself, and `vi.useFakeTimers()` when it calls a Promise function.
- Do not add an option to the product code only to make a wait short in a test.
- For a new wait, test a stop. For a new resource, test a failed start.
