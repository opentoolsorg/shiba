import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CONCURRENT_PULL_REFRESHES,
  nextPullRefreshDelay,
  OPEN_PULL_REFRESH_MS,
  parsePullIdentity,
  pullBelongsToRepo,
  pullObservationStale,
  PULL_STALE_AFTER_MS,
  pullRefreshDue,
  pullStateFromWebhookPayload,
  pullStateKey,
  readPullRequestState,
  TERMINAL_PULL_REFRESH_MS,
  UNKNOWN_PULL_REFRESH_MS,
  type StoredPullState,
} from "../src/run-pull-state.js";
import type { Env } from "../src/env.js";

afterEach(() => vi.unstubAllGlobals());

const identity = { owner: "acme", repo: "web", number: 7 };
const webhook = (pull: Record<string, unknown>) => ({
  action: "edited",
  pull_request: { number: 7, state: "open", merged: false, draft: false, base: { repo: { name: "Web", owner: { login: "Acme" } } }, ...pull },
});

describe("pull request identity", () => {
  it("parses a github.com pull URL and folds case so the projection key is stable", () => {
    expect(parsePullIdentity("https://github.com/Acme/Web/pull/7")).toEqual(identity);
    expect(parsePullIdentity("https://github.com/Acme/Web/pull/7/files")).toEqual(identity);
    expect(pullStateKey({ owner: "Acme", repo: "Web", number: 7 })).toBe("acme/web#7");
  });

  it.each([undefined, "", "https://gitlab.com/a/b/pull/1", "https://github.com/a/b/issues/1", "https://github.com/a/b/pull/x"])(
    "refuses %s", (url) => expect(parsePullIdentity(url)).toBeNull());

  it("only trusts a pull request inside the run's own repository", () => {
    expect(pullBelongsToRepo(identity, "https://github.com/Acme/Web")).toBe(true);
    expect(pullBelongsToRepo(identity, "https://github.com/acme/web.git")).toBe(true);
    expect(pullBelongsToRepo(identity, "https://github.com/acme/other")).toBe(false);
    expect(pullBelongsToRepo(identity, "")).toBe(false);
    expect(pullBelongsToRepo(identity, undefined)).toBe(false);
  });
});

describe("webhook payload projection", () => {
  it.each([
    ["open", { state: "open" }, "open", false],
    ["draft", { state: "open", draft: true }, "open", true],
    ["closed unmerged", { state: "closed" }, "closed", false],
    ["merged", { state: "closed", merged: true }, "merged", false],
  ])("%s", (_name, pull, state, draft) => {
    expect(pullStateFromWebhookPayload(webhook(pull))).toMatchObject({ identity, state, draft });
  });

  it("carries GitHub's updated_at so out-of-order deliveries can be ordered", () => {
    const parsed = pullStateFromWebhookPayload(webhook({ updated_at: "2026-12-12T10:00:00Z" }));
    expect(parsed?.sourceUpdatedAt).toBe(Date.parse("2026-12-12T10:00:00Z"));
  });

  it.each([null, {}, { pull_request: {} }, webhook({ number: 0 }), webhook({ state: "weird" }), webhook({ base: {} })])(
    "returns nothing for an unusable payload", (payload) => expect(pullStateFromWebhookPayload(payload)).toBeNull());
});

describe("refresh throttle", () => {
  const stored = (patch: Partial<StoredPullState>): StoredPullState => ({ ...identity, url: "u", ...patch });

  it("is due only once refreshAfter has passed, and always for an unseen PR", () => {
    expect(pullRefreshDue(undefined, 0)).toBe(true);
    expect(pullRefreshDue(1_000, 999)).toBe(false);
    expect(pullRefreshDue(1_000, 1_000)).toBe(true);
  });

  it("calls only an open state stale, and only past the stale window", () => {
    const observedAt = 10_000;
    expect(pullObservationStale(stored({ state: "open", observedAt }), observedAt + PULL_STALE_AFTER_MS)).toBe(false);
    expect(pullObservationStale(stored({ state: "open", observedAt }), observedAt + PULL_STALE_AFTER_MS + 1)).toBe(true);
    expect(pullObservationStale(stored({ state: "merged", observedAt }), observedAt + 100 * PULL_STALE_AFTER_MS)).toBe(false);
    expect(pullObservationStale(stored({}), 1e12)).toBe(false);
    expect(pullObservationStale(undefined, 1e12)).toBe(false);
  });

  it("re-reads open PRs often, settled PRs rarely, and unknown ones with a short backoff", () => {
    expect(nextPullRefreshDelay(stored({ state: "open", observedAt: 1 }))).toBe(OPEN_PULL_REFRESH_MS);
    expect(nextPullRefreshDelay(stored({ state: "merged", observedAt: 1 }))).toBe(TERMINAL_PULL_REFRESH_MS);
    expect(nextPullRefreshDelay(stored({ state: "closed", observedAt: 1 }))).toBe(TERMINAL_PULL_REFRESH_MS);
    expect(nextPullRefreshDelay(stored({}))).toBe(UNKNOWN_PULL_REFRESH_MS);
    expect(nextPullRefreshDelay(undefined)).toBe(UNKNOWN_PULL_REFRESH_MS);
    expect(MAX_CONCURRENT_PULL_REFRESHES).toBeGreaterThan(0);
  });
});

describe("credential-scoped read", () => {
  const env = { GITHUB_TOKEN: "ghp_test", GITHUB_API_BASE: "https://gh.test" } as unknown as Env;
  const stub = (body: unknown, status = 200) => {
    const fetchMock = vi.fn(async () => Response.json(body, { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("reads the exact pull request with the repository credential", async () => {
    const fetchMock = stub({ state: "open", merged: false, draft: true, html_url: "https://github.com/acme/web/pull/7", updated_at: "2026-12-12T10:00:00Z" });
    await expect(readPullRequestState(env, identity)).resolves.toEqual({
      kind: "state", state: "open", draft: true, url: "https://github.com/acme/web/pull/7", sourceUpdatedAt: Date.parse("2026-12-12T10:00:00Z"),
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://gh.test/repos/acme/web/pulls/7");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ghp_test");
  });

  it("reports merged when GitHub says merged, even though its state is closed", async () => {
    stub({ state: "closed", merged: true, draft: false });
    await expect(readPullRequestState(env, identity)).resolves.toMatchObject({ state: "merged" });
  });

  it("returns null on an HTTP error, a malformed body, a thrown fetch, or no credential", async () => {
    stub({ message: "nope" }, 404);
    await expect(readPullRequestState(env, identity)).resolves.toBeNull();
    stub({ state: "weird" });
    await expect(readPullRequestState(env, identity)).resolves.toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom"); }));
    await expect(readPullRequestState(env, identity)).resolves.toBeNull();
    const none = stub({ state: "open" });
    await expect(readPullRequestState({} as Env, identity)).resolves.toBeNull();
    expect(none).not.toHaveBeenCalled();
  });
});
