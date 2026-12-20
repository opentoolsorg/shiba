import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { createAutomation, type Automation, type CreateAutomationInput } from "../src/automations.js";
import { handleAgentBuilder } from "../src/agent-builder/builder-routes.js";
import { checkRunTrust } from "../src/agent-builder/trust-check.js";
import { getCustomAgentById } from "../src/custom-agents-store.js";
import { sha256Hex } from "../src/agent-tokens.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const DAY = 24 * 60 * 60_000;
const state = vi.hoisted(() => ({ runs: [] as Array<{ runId: string; task: string; status: string; createdAt: number }> }));

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => "owner@example.test"),
}));
vi.mock("../src/runs-routes.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/runs-routes.js")>(),
  resolveRunStoreTarget: vi.fn(async () => ({ agentName: "dash:owner", userId: "owner@example.test" })),
}));
vi.mock("../src/team-work-routes.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/team-work-routes.js")>(),
  ownedWorkspaceRuns: vi.fn(async () => state.runs),
}));

/** An Automations object that validates input with the real createAutomation. */
function automationsBinding(env: { AGENT_AUDIT: D1Database }) {
  const items = new Map<string, Automation>();
  const replays: string[] = [];
  const fetch = async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/api/automations" && request.method === "POST") {
      const body = await request.json() as CreateAutomationInput;
      const agent = await getCustomAgentById(env, "self-hosted", body.customAgentId!);
      if (!agent) return Response.json({ error: "Bot not found" }, { status: 404 });
      body.customAgentPin = { id: agent.id, orgId: agent.orgId, version: agent.version, configSha256: await sha256Hex(JSON.stringify(agent.config)) };
      const created = createAutomation(body);
      items.set(created.automation.id, created.automation);
      return Response.json({ automation: created.automation }, { status: 201 });
    }
    const replay = /^\/internal\/automations\/([^/]+)\/replay-run$/.exec(url.pathname);
    if (replay) {
      const body = await request.json() as { task: string };
      replays.push(body.task);
      return Response.json({ ok: true, approvalId: `appr-${replays.length}`, dryRun: true });
    }
    const item = /^\/api\/automations\/([^/]+)$/.exec(url.pathname);
    const automation = item ? items.get(decodeURIComponent(item[1]!)) : undefined;
    if (!automation) return Response.json({ error: "Automation not found." }, { status: 404 });
    if (request.method === "GET") return Response.json({ automation });
    if (request.method === "PATCH") {
      const patch = await request.json() as { enabled?: boolean };
      Object.assign(automation, { enabled: patch.enabled ?? automation.enabled });
      return Response.json({ automation });
    }
    if (request.method === "DELETE") {
      items.delete(automation.id);
      return Response.json({ ok: true });
    }
    return Response.json({ error: "unexpected" }, { status: 500 });
  };
  return { binding: { idFromName: () => "id", get: () => ({ fetch }) }, items, replays };
}

function setup() {
  const { database } = customAgentD1();
  const partial = { AGENT_AUDIT: database } as { AGENT_AUDIT: D1Database };
  const automations = automationsBinding(partial);
  const env = { AGENT_AUDIT: database, Automations: automations.binding, ORCHESTRATOR_MODEL: "" } as unknown as Env;
  const call = async (path: string, method = "GET", body?: unknown) => {
    const response = await handleAgentBuilder(new Request(`https://x/api/agent-builder${path}`, {
      method,
      headers: { "content-type": "application/json", origin: "https://x" },
      ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    }), env);
    return { status: response!.status, body: await response!.json() as Record<string, any> };
  };
  return { env, database, automations, call };
}

describe("agent builder routes", () => {
  beforeEach(() => {
    const now = Date.now();
    state.runs = [
      ...Array.from({ length: 4 }, (_, index) => ({
        runId: `report-${index}`, task: `Write the weekly client report for Acme with traffic and leads, week ${index}`, status: "completed", createdAt: now - (3 + index * 7) * DAY,
      })),
      { runId: "once", task: "Fix the favicon", status: "completed", createdAt: now - DAY },
    ];
  });

  it("finds a pattern, proposes, replays, rates, hires in draft mode and keeps trust in shadow", async () => {
    const { env, database, automations, call } = setup();
    const scan = await call("/scan", "POST");
    expect(scan.status).toBe(200);
    expect(scan.body.patterns).toHaveLength(1);
    expect(scan.body.proposals).toHaveLength(1);
    expect(scan.body.trustedMode).toBe(false);
    const proposal = scan.body.proposals[0];
    expect(proposal.status).toBe("proposed");

    const test = await call(`/proposals/${proposal.id}/test`, "POST");
    expect(test.status).toBe(200);
    expect(test.body.proposal.status).toBe("testing");
    expect(test.body.cases).toHaveLength(4);
    expect(automations.replays).toHaveLength(4);
    expect(automations.replays[0]).toContain("every write is refused");
    const [routine] = automations.items.values();
    expect(routine).toMatchObject({ enabled: false, customAgentId: test.body.proposal.customAgentId });
    const agent = await getCustomAgentById(env, "self-hosted", test.body.proposal.customAgentId);
    expect(agent?.config.approvalPolicy).toBe("standard");

    expect((await call(`/proposals/${proposal.id}/approve`, "POST")).status).toBe(409);
    for (const item of test.body.cases) {
      expect((await call(`/proposals/${proposal.id}/cases/${item.id}/output`, "POST", { agentOutput: "Acme weekly report: traffic and leads up." })).status).toBe(200);
    }
    let last: Record<string, any> = {};
    for (const item of test.body.cases) last = (await call(`/proposals/${proposal.id}/cases/${item.id}/rate`, "POST", { rating: "as_good" })).body;
    expect(last.proposal.status).toBe("tested");

    const approved = await call(`/proposals/${proposal.id}/approve`, "POST");
    expect(approved.status).toBe(200);
    expect(routine!.enabled).toBe(true);

    const employeeId = approved.body.proposal.customAgentId;
    // Trusted mode is off by default, so no grant can be made.
    expect((await call(`/trust/employees/${employeeId}/grants`, "POST", { level: "trusted_runs" })).status).toBe(409);
    await call("/trust/settings", "PUT", { trustedMode: true });
    const notYet = await call(`/trust/employees/${employeeId}/grants`, "POST", { level: "trusted_runs" });
    expect(notYet.status).toBe(409);
    expect(notYet.body.unmet.join(" ")).toContain("10 approved runs");

    routine!.occurrences = Array.from({ length: 10 }, (_, index) => ({
      id: `o${index}`, scheduledAt: Date.now() - index * DAY, commandId: `c${index}`, status: "completed", outcome: "completed", updatedAt: Date.now() - index * DAY,
    }));
    expect((await call(`/trust/employees/${employeeId}/grants`, "POST", { level: "trusted_actions", scope: { action: "payment" } })).status).toBe(400);
    const granted = await call(`/trust/employees/${employeeId}/grants`, "POST", { level: "trusted_runs" });
    expect(granted.status).toBe(201);
    expect(granted.body.grant.status).toBe("active");

    const decision = await checkRunTrust(database, {
      workspaceId: "self-hosted", employeeId, automationId: routine!.id, configSha256: routine!.customAgentPin!.configSha256, now: Date.now(),
    });
    expect(decision).toMatchObject({ decision: "ask", wouldSkip: true });

    const overview = await call(`/trust/employees/${employeeId}`);
    expect(overview.body.enforcement).toBe("shadow");
    expect(overview.body.events.map((event: { kind: string }) => event.kind)).toContain("would_skip");

    const back = await call(`/trust/employees/${employeeId}/draft-mode`, "POST");
    expect(back.body.stopped).toBe(1);
  });

  it("dismisses a proposal, archives its agent and hides the pattern", async () => {
    const { call, automations } = setup();
    const scan = await call("/scan", "POST");
    const proposal = scan.body.proposals[0];
    await call(`/proposals/${proposal.id}/test`, "POST");
    const dismissed = await call(`/proposals/${proposal.id}/dismiss`, "POST");
    expect(dismissed.body.proposal.status).toBe("dismissed");
    expect(automations.items.size).toBe(0);
    const rescan = await call("/scan", "POST");
    expect(rescan.body.patterns).toHaveLength(0);
    expect(rescan.body.proposals.filter((item: { status: string }) => item.status !== "dismissed")).toHaveLength(0);
  });

  it("refuses cross-site writes and keeps edits off the response", async () => {
    const { env, call } = setup();
    const response = await handleAgentBuilder(new Request("https://x/api/agent-builder/scan", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://evil.test" }, body: "{}",
    }), env);
    expect(response?.status).toBe(403);
    expect((await call("/edits", "POST", { employeeId: "cag-missing", source: "manual", before: "a", after: "b" })).status).toBe(404);
  });
});
