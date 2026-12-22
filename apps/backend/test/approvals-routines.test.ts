import { expect, it, vi } from "vitest";

const stores = vi.hoisted(() => ({ sessions: [] as unknown[], log: null as string[] | null, failing: "" }));
vi.mock("agents/routing", () => ({
  getAgentByName: async (_namespace: unknown, name: string) => ({
    fetch: async (input: string | Request) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path === "/internal/web-sessions") return Response.json({ sessions: stores.sessions });
      if (stores.log) {
        stores.log.push(`start ${name}`);
        await new Promise(setImmediate);
        stores.log.push(`end ${name}`);
      }
      if (name === stores.failing) return Response.json({ error: "Unavailable." }, { status: 503 });
      return Response.json({ approvals: name === "default" ? [{
        approvalId: "approval-weekly", threadKey: "automation:weekly", status: "pending", createdAt: 1,
      }] : [], decided: [] });
    },
  }),
}));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => "operator@example.com",
}));
vi.mock("../src/slack-routes.js", () => ({ ORCHESTRATOR_NAME: "default" }));

import { handleApprovals } from "../src/approvals-routes.js";
import { createAutomation } from "../src/automations.js";
import type { Env } from "../src/env.js";

it("labels the pending approval card response with the routine name and cadence", async () => {
  const automation = createAutomation({
    id: "weekly", name: "Weekly summary", prompt: "Summarize the week", repoUrl: "https://github.com/o/r",
    enabled: false, triggers: [{ kind: "schedule", cron: "0 9 * * 1", timezone: "Asia/Kolkata" }],
  }).automation;
  const env = { WorkOrchestrator: {}, Automations: {
    idFromName: () => "default",
    get: () => ({ fetch: async () => Response.json({ automations: [automation] }) }),
  } } as unknown as Env;
  const response = await handleApprovals(new Request("https://shiba.test/api/approvals"), env);
  expect(response?.status).toBe(200);
  expect(await response?.json()).toMatchObject({ approvals: [{
    approvalId: "approval-weekly", routine: {
      id: "weekly", name: "Weekly summary", schedule: "0 9 * * 1", timezone: "Asia/Kolkata", nextRunAt: null,
    },
  }] });
});

it("reads every approval store at the same time and keeps the others when one fails", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const session = `web:operator@example.com:${id}`;
  Object.assign(stores, { sessions: [{ id, userId: "operator@example.com" }], log: [], failing: session });
  try {
    const response = await handleApprovals(new Request("https://shiba.test/api/approvals"), { WorkOrchestrator: {} } as unknown as Env);
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ approvals: [{ approvalId: "approval-weekly" }] });
    expect(stores.log?.slice(0, 3).sort()).toEqual(["start default", "start operator@example.com", `start ${session}`]);
  } finally { Object.assign(stores, { sessions: [], log: null, failing: "" }); }
});
