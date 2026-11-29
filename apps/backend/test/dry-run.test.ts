import { afterEach, describe, expect, it, vi } from "vitest";
import { DRY_RUN_REFUSAL, dryRunAllowsRepositoryRequest, dryRunBlocksWrite } from "@shiba/shared";
import { blockedWritesFor, recordBlockedWrite } from "../src/dry-run.js";
import { forwardGitHubScoped, type EgressEnv } from "../src/egress.js";
import { routineIdentity } from "../src/routine-outcome.js";

/** Stands in for the automations object that owns the routine's ledger. */
function fakeAutomations(options: { fail?: boolean } = {}) {
  const posted: unknown[] = [];
  const env = {
    SHIBA_SCOPED_DO: "0",
    Automations: {
      idFromName: (name: string) => name,
      get: () => ({
        async fetch(request: Request) {
          if (options.fail) throw new Error("automations unavailable");
          posted.push(await request.clone().json());
          return Response.json({ ok: true });
        },
      }),
    },
  };
  return { env: env as unknown as EgressEnv, posted };
}

afterEach(() => vi.unstubAllGlobals());

describe("routine test run classification", () => {
  it("is fail-closed: only a known read-only action may proceed", () => {
    expect(dryRunBlocksWrite("read_only")).toBe(false);
    expect(dryRunBlocksWrite("may_mutate")).toBe(true);
    expect(dryRunBlocksWrite("unknown")).toBe(true);
  });

  it("allows repository reads and the fetch RPC, never a git write", () => {
    expect(dryRunAllowsRepositoryRequest("GET", "/owner/repo/info/refs")).toBe(true);
    expect(dryRunAllowsRepositoryRequest("POST", "/owner/repo/git-upload-pack")).toBe(true);
    expect(dryRunAllowsRepositoryRequest("POST", "/owner/repo/git-receive-pack")).toBe(false);
    expect(dryRunAllowsRepositoryRequest("DELETE", "/owner/repo")).toBe(false);
  });

  it("parses a dry run only from a signed test-run intake", () => {
    expect(routineIdentity("routine:nightly:test:dry")).toEqual({ automationId: "nightly", test: true, dryRun: true });
    expect(routineIdentity("routine:nightly:test")).toEqual({ automationId: "nightly", test: true });
    expect(routineIdentity("routine:nightly:scheduled:dry")).toEqual({ automationId: "nightly", test: false });
  });
});

describe("dry-run ledger", () => {
  const input = {
    runId: "run-1", automationId: "auto-1", kind: "repository_write" as const,
    target: "POST /owner/repo/git-receive-pack", at: 5,
  };

  it("records a refusal with the automation that owns the routine", async () => {
    const { env, posted } = fakeAutomations();
    expect(await recordBlockedWrite(env, input)).toBe(true);
    expect(posted).toEqual([{
      automationId: "auto-1", runId: "run-1", kind: "repository_write",
      target: input.target, at: 5,
    }]);
  });

  it("never turns a ledger failure into an allowed write", async () => {
    const { env } = fakeAutomations({ fail: true });
    expect(await recordBlockedWrite(env, input)).toBe(false);
  });

  it("groups recorded refusals by run", () => {
    const entries = [
      { runId: "run-1", kind: "repository_write" as const, target: "POST /a", at: 1 },
      { runId: "run-2", kind: "pull_request" as const, target: "repo", at: 2 },
    ];
    expect(blockedWritesFor(entries, "run-1")).toEqual([entries[0]]);
    expect(blockedWritesFor(undefined, "run-1")).toEqual([]);
  });
});

describe("repository egress during a test run", () => {
  const params = { dryRun: "1", runId: "run-1", automationId: "auto-1", allowedPath: "/owner/repo" };

  it("refuses and records a repository write instead of contacting GitHub", async () => {
    const { env, posted } = fakeAutomations();
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await forwardGitHubScoped(
      new Request("https://github.com/owner/repo/git-receive-pack", { method: "POST" }),
      env,
      { params },
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toBe(DRY_RUN_REFUSAL);
    expect(upstream).not.toHaveBeenCalled();
    expect(posted).toEqual([expect.objectContaining({
      automationId: "auto-1", runId: "run-1", kind: "repository_write",
      target: "POST /owner/repo/git-receive-pack",
    })]);
  });

  it("still serves a repository read so the rehearsal sees real content", async () => {
    const { env, posted } = fakeAutomations();
    const upstream = vi.fn(async () => new Response("refs", { status: 200 }));
    vi.stubGlobal("fetch", upstream);
    const response = await forwardGitHubScoped(
      new Request("https://github.com/owner/repo/info/refs?service=git-upload-pack"),
      env,
      { params },
    );
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect(posted).toHaveLength(0);
  });

  it("keeps ordinary runs on the existing read-only rule", async () => {
    const { env, posted } = fakeAutomations();
    vi.stubGlobal("fetch", vi.fn());
    const response = await forwardGitHubScoped(
      new Request("https://github.com/owner/repo/git-receive-pack", { method: "POST" }),
      env,
      { params: { allowedPath: "/owner/repo" } },
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Only read-only repository traffic is allowed for this run.");
    expect(posted).toHaveLength(0);
  });
});
