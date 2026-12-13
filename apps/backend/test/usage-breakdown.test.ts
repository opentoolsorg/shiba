import { readFile, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DelegatedRun, UsageBreakdown } from "@shiba/shared";
import type { Env } from "../src/env.js";

const auth = vi.hoisted(() => ({ userId: "owner@example.test", runs: [] as unknown[] }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => auth.userId),
}));
vi.mock("agents/routing", () => ({ getAgentByName: async () => ({ fetch: async () => Response.json({ runs: auth.runs }) }) }));

import { handleUsageBreakdown, TEAM_BREAKDOWN_NEEDS_CREDITS } from "../src/usage-breakdown-routes.js";
import { aggregateUsageBreakdown, recordRunAttribution, runAttribution, type UsageEntry } from "../src/usage-breakdown.js";
import { personalBillingSubject, teamBillingSubject } from "../src/billing-subject.js";

interface D1Runtime { getD1Database(name: string): Promise<D1Database>; dispose(): Promise<void> }
let runtime: D1Runtime;
let db: D1Database;

beforeAll(async () => {
  const require = createRequire(await realpath(new URL("../../../node_modules/wrangler/package.json", import.meta.url)));
  const { Miniflare, convertV4MiniflareOptions } = require("miniflare") as {
    Miniflare: new (options: unknown) => D1Runtime;
    convertV4MiniflareOptions(options: Record<string, unknown>): unknown;
  };
  runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch() { return new Response("fixture"); } }',
    compatibilityDate: "2026-06-01", host: "127.0.0.1", port: 0, inspectorPort: 0,
    cf: false, telemetry: { enabled: false }, d1Databases: ["AGENT_AUDIT"],
  }));
  db = await runtime.getD1Database("AGENT_AUDIT");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = (await readFile(new URL(name, migrations), "utf8")).replace(/^\s*--.*$/gm, "").replace(/\n/g, " ");
    await db.exec(sql);
  }
}, 60_000);
afterAll(async () => { await runtime?.dispose(); });

const workspaceId = "ws_0123456789abcdef01234567";
const team = teamBillingSubject(workspaceId).key;
const env = (overrides: Partial<Env> = {}) => ({
  AGENT_AUDIT: db, STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_test", INSTANCE_TYPE: "basic",
  INTERNAL_SIGNING_KEY: "ab".repeat(32), WorkOrchestrator: {}, ...overrides,
}) as unknown as Env;
const get = async (path: string, overrides: Partial<Env> = {}) => {
  const response = await handleUsageBreakdown(new Request(`https://shiba.example${path}`), env(overrides));
  if (!response) throw new Error(`no route for ${path}`);
  return { status: response.status, body: await response.json() as { breakdown: UsageBreakdown | null; reason?: string; error?: string } };
};

async function addMember(userId: string, role: string) {
  await db.prepare("INSERT OR IGNORE INTO team_workspaces (tenant_id, workspace_id, name, version, created_at) VALUES ('self-hosted', ?, 'Acme', 1, 1)").bind(workspaceId).run();
  await db.prepare("INSERT OR REPLACE INTO team_workspace_memberships (tenant_id, workspace_id, user_id, role, status, version, joined_at) VALUES ('self-hosted', ?, ?, ?, 'active', 1, 1)")
    .bind(workspaceId, userId, role).run();
}
async function debit(subject: string, runId: string, microUsd: number, at: number, labels?: { userId?: string; modelId?: string; employeeId?: string }) {
  await db.prepare("INSERT INTO workspace_billing_debits (entry_id, subject, run_id, amount_micro_usd, kind, recorded_at) VALUES (?, ?, ?, ?, 'run', ?)")
    .bind(`run_${subject}_${runId}`, subject, runId, microUsd, at).run();
  if (labels) {
    await recordRunAttribution(db, subject, { runId, userId: labels.userId ?? null, employeeId: labels.employeeId ?? null,
      threadId: null, automationId: null, modelId: labels.modelId ?? null }, at);
  }
}

beforeEach(async () => {
  auth.userId = "owner@example.test";
  auth.runs = [];
  for (const table of ["workspace_billing_debits", "workspace_billing_run_attribution", "team_workspace_memberships"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
});

describe("usage breakdown aggregation", () => {
  it("sums each dimension, largest first, and names what was not recorded", () => {
    const entries: UsageEntry[] = [
      { costUsd: 1.5, userId: "a@example.test", employeeId: "emp_1", threadId: "session:default", automationId: null, modelId: "m1" },
      { costUsd: 2, userId: "b@example.test", employeeId: null, threadId: "handoff:h1234567890", automationId: "auto_1", modelId: "m1" },
      { costUsd: 0.25, userId: null, employeeId: "emp_1", threadId: null, automationId: null, modelId: null },
    ];
    const breakdown = aggregateUsageBreakdown(entries,
      { periodDays: 7, since: 0, generatedAt: 1, scope: "team", visibility: "everyone", source: "ledger" },
      { employeeId: (id) => (id === "emp_1" ? "Ada" : undefined) });
    expect(breakdown).toMatchObject({ totalUsd: 3.75, runs: 3 });
    expect(breakdown.byPerson).toEqual([
      { key: "b@example.test", label: "b@example.test", costUsd: 2, runs: 1 },
      { key: "a@example.test", label: "a@example.test", costUsd: 1.5, runs: 1 },
      { key: null, label: "Not recorded", costUsd: 0.25, runs: 1 },
    ]);
    expect(breakdown.byEmployee[0]).toEqual({ key: null, label: "No employee", costUsd: 2, runs: 1 });
    expect(breakdown.byEmployee[1]).toEqual({ key: "emp_1", label: "Ada", costUsd: 1.75, runs: 2 });
    expect(breakdown.byModel).toEqual([{ key: "m1", label: "m1", costUsd: 3.5, runs: 2 }, { key: null, label: "Not recorded", costUsd: 0.25, runs: 1 }]);
    expect(breakdown.byThread.map((row) => row.label)).toEqual(["Room task h1234567", "Main conversation", "Not recorded"]);
    expect(breakdown.byAutomation.map((row) => row.label)).toEqual(["auto_1", "Not from an automation"]);
  });

  it("labels a run by its store's person and conversation", () => {
    const run = { runId: "r1", queuedBy: "agent:token", collaborationHandoffId: undefined, route: undefined } as unknown as DelegatedRun;
    expect(runAttribution(run, "web:Owner@Example.test:123e4567-e89b-42d3-a456-426614174000")).toMatchObject({ userId: "owner@example.test", threadId: "session:123e4567-e89b-42d3-a456-426614174000" });
    expect(runAttribution({ ...run, collaborationHandoffId: "h1" }, "owner@example.test")).toMatchObject({ threadId: "handoff:h1" });
    expect(runAttribution(run, "slack:T1")).toMatchObject({ userId: "agent:token", threadId: null });
  });
});

describe("GET /api/usage/breakdown", () => {
  const now = Date.now();
  async function seedTeam() {
    await addMember("owner@example.test", "owner");
    await addMember("member@example.test", "member");
    await debit(team, "r-owner", 3_000_000, now - 86_400_000, { userId: "owner@example.test", modelId: "m1" });
    await debit(team, "r-member", 1_000_000, now - 86_400_000, { userId: "member@example.test", modelId: "m2" });
    await debit(team, "r-old", 9_000_000, now - 40 * 86_400_000, { userId: "member@example.test" });
    await debit(team, "r-unlabelled", 500_000, now - 3_600_000);
  }

  it("shows owners and admins everyone's spend in the period", async () => {
    await seedTeam();
    const { body } = await get(`/api/usage/breakdown?days=30&workspace=${workspaceId}`);
    expect(body.breakdown).toMatchObject({ scope: "team", visibility: "everyone", source: "ledger", totalUsd: 4.5, runs: 3, periodDays: 30 });
    expect(body.breakdown?.byPerson.map((row) => row.key)).toEqual(["owner@example.test", "member@example.test", null]);
  });

  it("shows a member only their own labelled spend", async () => {
    await seedTeam();
    auth.userId = "member@example.test";
    const { body } = await get(`/api/usage/breakdown?days=90&workspace=${workspaceId}`);
    expect(body.breakdown).toMatchObject({ visibility: "self", totalUsd: 10, runs: 2 });
    expect(body.breakdown?.byPerson.map((row) => row.key)).toEqual(["member@example.test"]);
  });

  it("refuses people outside the workspace", async () => {
    await seedTeam();
    auth.userId = "stranger@example.test";
    expect((await get(`/api/usage/breakdown?workspace=${workspaceId}`)).status).toBe(403);
  });

  it("explains that team spend needs credits when billing is off", async () => {
    await addMember("owner@example.test", "owner");
    const { body } = await get(`/api/usage/breakdown?workspace=${workspaceId}`, { STRIPE_SECRET_KEY: undefined });
    expect(body).toEqual({ breakdown: null, reason: TEAM_BREAKDOWN_NEEDS_CREDITS });
  });

  it("reads a person's own ledger in personal scope", async () => {
    await debit(personalBillingSubject("owner@example.test").key, "r1", 2_000_000, now - 1000, { userId: "owner@example.test", modelId: "m1" });
    await debit(personalBillingSubject("other@example.test").key, "r2", 7_000_000, now - 1000, { userId: "other@example.test" });
    const { body } = await get("/api/usage/breakdown?days=7");
    expect(body.breakdown).toMatchObject({ scope: "personal", visibility: "self", source: "ledger", totalUsd: 2, runs: 1 });
  });

  it("reads the person's own retained runs when credits are off", async () => {
    auth.runs = [
      { runId: "r1", status: "completed", createdAt: now - 5000, updatedAt: now - 1000, usage: { costUsd: 1.25 }, route: { modelId: "m1" } },
      { runId: "r2", status: "completed", createdAt: now - 20 * 86_400_000, updatedAt: now - 20 * 86_400_000, usage: { costUsd: 4 } },
    ];
    const { body } = await get("/api/usage/breakdown?days=7", { STRIPE_SECRET_KEY: undefined });
    expect(body.breakdown).toMatchObject({ source: "runs", totalUsd: 1.25, runs: 1 });
    expect(body.breakdown?.byModel).toEqual([{ key: "m1", label: "m1", costUsd: 1.25, runs: 1 }]);
  });
});
