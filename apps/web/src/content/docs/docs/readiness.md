---
title: Readiness checklist
description: Test your own Shiba installation before real work, step by step, and see which parts have dated evidence and which do not.
---

This page is for the person who runs Shiba. Use it to test an installation before your team relies on it.

**Do not treat Shiba as production-ready yet.** No complete run on a live cloud installation is on record. That means approval, container, model, result and pull request in one dated test. Your own test is the evidence that counts.

## Check the source on your machine

Run these commands in the repository root. The last one needs a running Docker engine.

~~~sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc
~~~

Write down each failure and the date. A dry run builds the package but does not deploy it.

If a package audit reports a problem, review it on its own. Do not force an upgrade without a compatibility check.

## Test a real installation

Use a separate test installation and a repository that you own. Do not use a production repository.

1. **Access:** Without signing in, open the dashboard and call the run API, an agent route and a service route. Shiba must refuse each one. Then sign in and check that live updates and model calls work.
2. **Reject:** Ask for a harmless README change without publishing. Check that no container starts before approval. Reject it and check that no work happens.
3. **Approve:** Ask again. Compare the approval with your request, then approve. Watch the clone, setup, code and collect steps.
4. **Result:** Compare the real changes with the transcript. Check new files, the diff, the exit status, cut-off output and hidden secrets.
5. **Honest failure:** Run a task that changes nothing and a task that must fail. Check that Shiba reports both correctly.
6. **Cancel:** Cancel a task while it runs. Check that the process stops and that late output does not bring the task back.
7. **Limits:** Start more than five runs at once. Five is the default limit, or ten with `SHIBA_ELEVATED_CONCURRENCY=1`. Also check reconnect, saved history and clearing the history.
8. **Publish:** On the test repository, approve a pull request. Check the branch and the pull request on GitHub.
9. **Screens:** Use the dashboard with the keyboard only, then on a narrow and a wide screen. Check that a wrong address shows a 404 page.

Write down the date, version, settings, results and every open failure. The [receipt template](https://github.com/opentoolsorg/shiba/blob/main/docs/verification/P2-RECEIPT-TEMPLATE.md) lists what to record.

## Know what has no evidence yet

- **A complete cloud run:** none is recorded.
- **Model calls inside a run:** the recorded local run reached the provider, but the call returned 401. Set a valid gateway token or provider key, then test.
- **Claude Code and Codex:** both are in the container image and have tests. No run against their live services is recorded.
- **Memory, start time and idle cost:** these are not measured. Do not estimate cost from a local test.
- **Data removal:** a cancel tries to delete the sandbox, but this can fail. Clearing the history is not a complete erase of your data.

## Read the evidence by feature

| Evidence | What it tells you |
| --- | --- |
| Current source | The feature is in the code. It can still be off or need setup. |
| Unit or local tests | A behavior was checked in a test. This does not test a live service. |
| A deployed version | That version was deployed. It does not show that every model, app or task works. |
| A live test | The exact path worked with real services on that date. |
| Off or review-only | The feature cannot run, even if you can see its panel. |

The [verification directory](https://github.com/opentoolsorg/shiba/tree/main/docs/verification) holds the dated records, and its README explains them. The [verification log](https://github.com/opentoolsorg/shiba/blob/main/docs/verification/verification.md) lists them by date. Read the date and scope of each record. An old test count does not describe your installation.

## Evidence status (2026-09-24)

This is an old snapshot. It is here because other pages refer to it.

- **Local checks:** type check, lint, 995 tests and the build passed on 2026-09-24. The deploy dry run also passed, with Docker. Nothing was deployed.
- **Local run:** on 2026-09-19 a run went through `wrangler dev`. It covered the queue, a signed Slack approval, a Docker container, a GitHub clone and an OpenCode start. The model call then returned 401, because no gateway token or provider key was set. Shiba reported the error and cleaned up.
- **Sign-in check:** a deployed Worker refused requests with forged Access identity headers.
- **Cloud run:** none.

## Related

- [Self-hosting](/docs/self-hosting/) to set up the installation.
- [Security and privacy](/docs/security/) for the limits that protect your credentials.
- [Product status](/docs/product-status/) for a short view of every feature.
- [Implementation status](/docs/implementation-status/) for the code behind each part.
