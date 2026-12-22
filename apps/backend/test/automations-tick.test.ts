import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("agents/routing", () => ({ getAgentByName: vi.fn() }));
vi.mock("../src/slack-routes.js", () => ({ ORCHESTRATOR_NAME: "default" }));

import { Automations, type AutomationsState, type OrchestratorStub } from "../src/automations-do.js";
import { UNKNOWN_QUEUE_BLOCK_MS } from "../src/automation-runner.js";
import { APPROVAL_TTL_MS } from "../src/pending-approvals.js";
import { createAutomation, reviewedSkillPinSha256, type Automation } from "../src/automations.js";
import type { Env } from "../src/env.js";

class FakeStorage {
  readonly data = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return structuredClone(this.data.get(key)) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }

  async list<T>({ prefix }: { prefix: string }): Promise<Map<string, T>> {
    return new Map(
      [...this.data.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key, structuredClone(value) as T]),
    );
  }

  async delete(key: string): Promise<boolean> {
    return this.data.delete(key);
  }

  async transaction<T>(callback: (transaction: FakeStorage) => Promise<T>): Promise<T> {
    return callback(this);
  }
}

const NOW = Date.UTC(2026, 9, 28, 10, 0);
const REPO = "https://github.com/owner/repo";
afterEach(() => vi.restoreAllMocks());

function makeDo(items: Automation[]) {
  const storage = new FakeStorage();
  storage.data.set("state", { items });
  const env = {
    AUTOMATIONS_ENABLED: "true",
    AI: {},
    ORCHESTRATOR_MODEL: "@cf/test/model",
  } as unknown as Env;
  const automation = new Automations({ storage } as unknown as DurableObjectState, env);
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/approvals") {
      return Response.json({ approvals: [], decided: [{ approvalId: "pending-approval", status: "approved" }] });
    }
    if (request.method === "GET" && url.pathname === "/api/runs") {
      return Response.json({ runs: [{ runId: "agent-tool:pending-approval", status: "completed" }] });
    }
    return Response.json({ approvalId: "pending-approval" });
  });
  const orchestrator: OrchestratorStub = { fetch };
  return { automation, storage, orchestrator, fetch };
}

function addDueBatch(storage: FakeStorage, id: string) {
  storage.data.set(`webhook-batch:${id}`, {
    bodies: ['{"issue":"fix this"}'],
    firstAt: NOW - 60_000,
    windowSeconds: 10,
  });
}

describe("automation tick webhook and schedule state", () => {
  it.each([false, true])("keeps latest fire state and unrelated updates while PATCH validates (deleted=%s)", async (deleted) => {
    const scheduled = createAutomation({
      id: "slow-patch", prompt: "Prepare a draft", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
    }).automation;
    const other = createAutomation({ id: "other", prompt: "Other draft", repoUrl: REPO, triggers: [{ kind: "manual" }] }).automation;
    const { automation, storage, orchestrator } = makeDo([scheduled, other]);
    const pin = { id: "reviewed-skill", version: "1", source: "saved-library", instructions: "Use supplied sources only." };
    const sha256 = await reviewedSkillPinSha256(pin);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(async (algorithm, data) => {
      entered(); await gate; return digest(algorithm, data);
    });
    const patch = (id: string, body: unknown) => automation.fetch(new Request(`https://internal/api/automations/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    const pending = patch(scheduled.id, { prompt: "Reviewed draft", skillPins: [{ ...pin, sha256, enabled: true }], reviewSkillPins: true });
    await started;
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    const fired = (await storage.get<AutomationsState>("state"))?.items.find((item) => item.id === scheduled.id);
    expect((await patch(other.id, { prompt: "Other updated" })).status).toBe(200);
    if (deleted) {
      expect((await automation.fetch(new Request(`https://internal/api/automations/${scheduled.id}`, { method: "DELETE" }))).status).toBe(200);
    } else expect((await patch(scheduled.id, { enabled: false })).status).toBe(200);
    release();
    expect((await pending).status).toBe(deleted ? 404 : 200);
    const latest = await storage.get<AutomationsState>("state");
    expect(latest?.items.find((item) => item.id === other.id)?.prompt).toBe("Other updated");
    const saved = latest?.items.find((item) => item.id === scheduled.id);
    if (deleted) expect(saved).toBeUndefined();
    else {
      expect(saved).toMatchObject({ enabled: false, prompt: "Reviewed draft", runCount: 1, runsToday: 1 });
      expect(saved?.occurrences).toEqual(fired?.occurrences);
      expect(saved?.scheduleFiredAt).toEqual(fired?.scheduleFiredAt);
      expect(saved?.lastTriggeredAt).toBe(fired?.lastTriggeredAt);
    }
  });

  it("preserves a pause that arrives while the scheduled queue request is pending", async () => {
    const scheduled = createAutomation({
      id: "pause-during-queue",
      prompt: "Prepare a draft",
      executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["brief.md"] },
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    let enteredQueue!: () => void;
    let releaseQueue!: () => void;
    const queueEntered = new Promise<void>((resolve) => { enteredQueue = resolve; });
    const queueGate = new Promise<void>((resolve) => { releaseQueue = resolve; });
    fetch.mockImplementation(async (request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [{ approvalId: "pending-approval", status: "approved" }] });
      if (request.method === "GET" && url.pathname === "/api/runs") return Response.json({ runs: [{ runId: "agent-tool:pending-approval", status: "completed" }] });
      enteredQueue();
      await queueGate;
      return Response.json({ approvalId: "pending-approval" });
    });

    const tick = automation.tick(orchestrator, NOW);
    await queueEntered;
    const paused = await automation.fetch(new Request("https://internal/api/automations/pause-during-queue", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    }));
    expect(paused.status).toBe(200);
    releaseQueue();
    expect(await tick).toEqual({ fired: 1 });

    const latest = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(latest).toMatchObject({ enabled: false, runCount: 1, runsToday: 1 });
    expect(await automation.tick(orchestrator, NOW + 60_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    expect((await storage.get<AutomationsState>("state"))?.items[0]?.occurrences?.[0]).toMatchObject({ outcome: "completed", status: "completed" });
  });

  it("does not resurrect an automation deleted while its queue request is pending", async () => {
    const scheduled = createAutomation({
      id: "delete-during-queue",
      prompt: "Prepare a draft",
      executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["brief.md"] },
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    let enteredQueue!: () => void;
    let releaseQueue!: () => void;
    const queueEntered = new Promise<void>((resolve) => { enteredQueue = resolve; });
    const queueGate = new Promise<void>((resolve) => { releaseQueue = resolve; });
    fetch.mockImplementation(async () => {
      enteredQueue();
      await queueGate;
      return Response.json({ approvalId: "pending-approval" });
    });

    const tick = automation.tick(orchestrator, NOW);
    await queueEntered;
    const deleted = await automation.fetch(new Request("https://internal/api/automations/delete-during-queue", {
      method: "DELETE",
    }));
    expect(deleted.status).toBe(200);
    releaseQueue();
    expect(await tick).toEqual({ fired: 1 });
    expect((await storage.get<AutomationsState>("state"))?.items).toEqual([]);
  });

  it("persists a timezone-aware repo-free target and dispatches the exact frozen target once", async () => {
    const { automation, storage, orchestrator, fetch } = makeDo([]);
    const target = {
      kind: "artifact-workspace",
      workspaceName: "Weekly sales",
      expectedDeliverables: ["sales/account-brief.md", "sales/outreach-draft.md"],
    };
    const created = await automation.fetch(new Request("https://internal/api/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "weekly-sales",
        prompt: "Prepare a grounded weekly account brief",
        executionTarget: target,
        triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
      }),
    }));
    expect(created.status).toBe(201);
    expect((await created.json() as { automation: Automation }).automation.executionTarget).toEqual(target);
    const duplicate = await automation.fetch(new Request("https://internal/api/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "weekly-sales",
        prompt: "Replace the approved schedule",
        executionTarget: { kind: "artifact-workspace", workspaceName: "Changed", expectedDeliverables: ["different.md"] },
        triggers: [{ kind: "schedule", cron: "0 4 * * *", timezone: "UTC" }],
      }),
    }));
    expect(duplicate.status).toBe(409);
    expect((await storage.get<AutomationsState>("state"))?.items[0]).toMatchObject({
      prompt: "Prepare a grounded weekly account brief",
      executionTarget: target,
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
      runCount: 0,
    });
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    const queued = await fetch.mock.calls[0]![0].clone().json() as Record<string, unknown>;
    expect(queued).toMatchObject({ repoUrl: "", executionTarget: target, publishPullRequest: false });
    expect(queued.commandId).toBe("automation:weekly-sales:sched:2026-10-28T10:00");

    // A retried cron tick in the same occurrence window must not queue a second approval.
    expect(await automation.tick(orchestrator, NOW + 4 * 60_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    const stored = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(stored?.runCount).toBe(1);
    expect(stored?.occurrences).toHaveLength(1);
    expect(stored?.occurrences?.[0]).toMatchObject({
      status: "completed",
      outcome: "completed",
      approvalId: "pending-approval",
      runId: "agent-tool:pending-approval",
      commandId: "automation:weekly-sales:sched:2026-10-28T10:00",
    });
  });

  it("pause suppresses scheduled dispatch and resume allows the next occurrence", async () => {
    const scheduled = createAutomation({
      id: "pause-resume",
      prompt: "Prepare a draft",
      executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["brief.md"] },
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    const patch = (enabled: boolean) => automation.fetch(new Request("https://internal/api/automations/pause-resume", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    }));
    const mutateTarget = await automation.fetch(new Request("https://internal/api/automations/pause-resume", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["other.md"] } }),
    }));
    expect(mutateTarget.status).toBe(400);
    expect((await storage.get<AutomationsState>("state"))?.items[0]?.executionTarget)
      .toEqual(scheduled.executionTarget);
    expect((await patch(false)).status).toBe(200);
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 0 });
    expect(fetch).not.toHaveBeenCalled();
    expect((await patch(true)).status).toBe(200);
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    expect(await automation.tick(orchestrator, NOW + 60_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
  });

  it("requires an explicit skill review to re-enable a scheduled skill snapshot", async () => {
    const instructions = "Use supplied sources only.";
    const skillIdentity = { id: "skill-1", version: "1", source: "saved-library", instructions };
    const sha256 = await reviewedSkillPinSha256(skillIdentity);
    const scheduled = createAutomation({
      id: "review-skill",
      prompt: "Prepare a cited draft",
      executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["brief.md"] },
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
      skillPins: [{ id: "skill-1", version: "1", source: "saved-library", instructions, sha256, enabled: false }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    const replacementBase = { ...scheduled.skillPins![0]!, version: "reviewed-2", enabled: true };
    const replacement = { ...replacementBase, sha256: await reviewedSkillPinSha256(replacementBase) };
    const patch = (body: unknown) => automation.fetch(new Request("https://internal/api/automations/review-skill", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    expect((await patch({ skillPins: [replacement] })).status).toBe(400);
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 0 });
    expect(fetch).not.toHaveBeenCalled();

    expect((await patch({ skillPins: [replacement], reviewSkillPins: true })).status).toBe(200);
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    const stored = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(stored?.skillPins?.[0]).toMatchObject({ version: "reviewed-2", enabled: true });
    expect(stored?.occurrences?.[0]).toMatchObject({ outcome: "approval-pending", approvalId: "pending-approval" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("recovers an unknown queue result with the same occurrence command and persists its approval link", async () => {
    const scheduled = createAutomation({
      id: "recover-unknown",
      prompt: "Prepare a draft",
      executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["brief.md"] },
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    fetch.mockRejectedValueOnce(new Error("connection dropped after write"));
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 0 });
    const uncertain = (await storage.get<AutomationsState>("state"))?.items[0]?.occurrences?.[0];
    expect(uncertain).toMatchObject({ status: "queue-unknown", outcome: "queue-outcome-unknown" });

    expect(await automation.tick(orchestrator, NOW + 4 * 60_000)).toEqual({ fired: 1 });
    const recovered = (await storage.get<AutomationsState>("state"))?.items[0]?.occurrences;
    expect(recovered).toHaveLength(1);
    expect(recovered?.[0]).toMatchObject({
      status: "queued", outcome: "approval-pending", approvalId: "pending-approval", runId: "agent-tool:pending-approval",
    });
    const queuedCalls = fetch.mock.calls.filter(([request]) => request.method === "POST");
    expect(queuedCalls).toHaveLength(2);
    const commands = await Promise.all(queuedCalls.map(async ([request]) => (await request.clone().json() as { commandId: string }).commandId));
    expect(commands[0]).toBe(commands[1]);
  });

  it("blocks later occurrences after an unknown queue result only until an unseen approval has expired", async () => {
    const scheduled = createAutomation({
      id: "release-unknown", prompt: "Prepare a draft", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "*/5 * * * *" }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 0 });
    // An approval created shortly after the tick time can still be live here.
    for (const later of [5 * 60_000, APPROVAL_TTL_MS + 5 * 60_000, UNKNOWN_QUEUE_BLOCK_MS]) {
      expect(await automation.tick(orchestrator, NOW + later)).toEqual({ fired: 0 });
    }
    expect(await automation.tick(orchestrator, NOW + UNKNOWN_QUEUE_BLOCK_MS + 5 * 60_000)).toEqual({ fired: 1 });
    const commands = await Promise.all(fetch.mock.calls.filter(([request]) => request.method === "POST")
      .map(async ([request]) => (await request.clone().json() as { commandId: string }).commandId));
    expect(commands).toEqual([
      "automation:release-unknown:sched:2026-10-28T10:00",
      "automation:release-unknown:sched:2026-10-29T11:05",
    ]);
    expect((await storage.get<AutomationsState>("state"))?.items[0]?.occurrences?.map((item) => item.outcome))
      .toEqual(["queue-outcome-unknown", "approval-pending"]);
  });

  it("lets the next occurrence run after a full queue but keeps a refused webhook batch", async () => {
    const scheduled = createAutomation({
      id: "full-queue", prompt: "Prepare a draft", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "*/5 * * * *" }],
    }).automation;
    const hooked: Automation = {
      ...createAutomation({ id: "hooked", prompt: "Fix it", repoUrl: REPO, triggers: [{ kind: "webhook" }] }).automation,
      webhookSecret: "secret",
    };
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled, hooked]);
    addDueBatch(storage, "hooked");
    const full = () => new Response(null, { status: 429 });
    fetch.mockResolvedValueOnce(full()).mockResolvedValueOnce(full());
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 0 });
    expect((await storage.get<AutomationsState>("state"))?.items[0]?.occurrences?.[0]).toMatchObject({ outcome: "not-queued" });
    expect(await storage.get("webhook-batch:hooked")).toMatchObject({ attempts: 1 });
    expect(await automation.tick(orchestrator, NOW + 5 * 60_000)).toEqual({ fired: 2 });
  });

  it("charges a flushed webhook against the daily budget before evaluating schedules", async () => {
    const item: Automation = {
      ...createAutomation({
        id: "combined",
        prompt: "Triage",
        repoUrl: REPO,
        triggers: [
          { kind: "webhook", batchWindowSeconds: 10 },
          { kind: "schedule", cron: "0 * * * *" },
        ],
      }).automation,
      dailyRunLimit: 1,
      // This schedule has its own prior firing; a webhook firing must not
      // overwrite that cursor or erase the shared daily run charge.
      scheduleFiredAt: { t1: NOW - 3_600_000 },
    };
    const { automation, storage, orchestrator, fetch } = makeDo([item]);
    addDueBatch(storage, item.id);

    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const saved = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(saved?.runCount).toBe(1);
    expect(saved?.runsToday).toBe(1);
    expect(saved?.lastSkip?.reason).toContain("Daily run budget");
    expect(saved?.scheduleFiredAt).toEqual(item.scheduleFiredAt);
  });

  it("preserves a webhook's durable counters when another automation's schedule fires", async () => {
    const webhook = createAutomation({
      id: "webhook",
      prompt: "Triage",
      repoUrl: REPO,
      triggers: [{ kind: "webhook", batchWindowSeconds: 10 }],
    }).automation;
    const schedule = createAutomation({
      id: "scheduled",
      prompt: "Check repository",
      repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "0 * * * *" }],
    }).automation;
    const { automation, storage, orchestrator, fetch } = makeDo([webhook, schedule]);
    addDueBatch(storage, webhook.id);

    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 2 });
    expect(fetch).toHaveBeenCalledTimes(2);
    const state = await storage.get<AutomationsState>("state");
    expect(state?.items.map(({ id, runCount, runsToday }) => ({ id, runCount, runsToday }))).toEqual([
      { id: "webhook", runCount: 1, runsToday: 1 },
      { id: "scheduled", runCount: 1, runsToday: 1 },
    ]);

    // The persisted cursors must also survive the next cron invocation.
    expect(await automation.tick(orchestrator, NOW + 60_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(2);
  });
});


describe("routine approval gate", () => {
  it("queues one approval, skips later occurrences while pending, and respects pause", async () => {
    const item = createAutomation({ id: "weekly-routine", name: "Weekly summary", prompt: "Summarize", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "0 10 * * 3", timezone: "UTC" }],
    }).automation;
    const { automation, orchestrator, fetch, storage } = makeDo([item]);
    fetch.mockImplementation(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "GET" && path === "/api/approvals") return Response.json({ approvals: [{ approvalId: "pending-approval", status: "pending" }] });
      if (request.method === "GET") return Response.json({ runs: [] });
      return Response.json({ approvalId: "pending-approval" });
    });
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    expect(await automation.tick(orchestrator, NOW + 7 * 86_400_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    expect((await storage.get<AutomationsState>("state"))?.items[0]?.lastSkip?.reason).toContain("waiting for approval");
    const patch = (body: unknown) => automation.fetch(new Request("https://internal/api/automations/weekly-routine", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    expect((await patch({ skipWhilePending: false })).status).toBe(200);
    expect(await automation.tick(orchestrator, NOW + 7 * 86_400_000)).toEqual({ fired: 1 });
    expect((await patch({ enabled: false })).status).toBe(200);
    expect(await automation.tick(orchestrator, NOW + 14 * 86_400_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(2);
  });

  it("edits the single schedule trigger without queueing execution or changing trigger membership", async () => {
    const item = createAutomation({ id: "schedule-edit", prompt: "Summarize", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "0 10 * * 3", timezone: "UTC", runWhen: "still relevant", structured: { mode: "weekly", weekday: 3, hour: 10, minute: 0, timezone: "UTC" } }, { kind: "manual" }],
    }).automation;
    const { automation, storage, fetch } = makeDo([item]);
    const response = await automation.fetch(new Request("https://internal/api/automations/schedule-edit", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schedule: { cron: "30 9 * * 1-5", timezone: "America/New_York" } }),
    }));
    expect(response.status).toBe(200);
    const body = await response.json() as { automation: Automation };
    expect(body.automation.triggers).toEqual([
      { kind: "schedule", cron: "30 9 * * 1-5", timezone: "America/New_York", runWhen: "still relevant" },
      { kind: "manual" },
    ]);
    const saved = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(saved?.triggers[0]).toMatchObject({ cron: "30 9 * * 1-5", timezone: "America/New_York" });
    expect(saved?.scheduleFiredAt?.t0).toBeGreaterThan(0);
    expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(0);
  });

  it("does not queue an occurrence whose minute passed before the schedule edit", async () => {
    vi.useFakeTimers();
    try {
      const editNow = NOW + 30_000;
      vi.setSystemTime(editNow);
      const item = createAutomation({ id: "schedule-edit-watermark", prompt: "Summarize", repoUrl: REPO,
        triggers: [{ kind: "schedule", cron: "0 9 * * 3", timezone: "UTC" }],
      }).automation;
      const { automation, storage, orchestrator, fetch } = makeDo([item]);
      const response = await automation.fetch(new Request("https://internal/api/automations/schedule-edit-watermark", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schedule: { cron: "0 10 * * 3", timezone: "UTC" } }),
      }));
      expect(response.status).toBe(200);
      const saved = (await storage.get<AutomationsState>("state"))?.items[0];
      expect(saved?.scheduleFiredAt?.t0).toBe(editNow);

      expect(await automation.tick(orchestrator, NOW + 60_000)).toEqual({ fired: 0 });
      expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(0);
      expect(await automation.tick(orchestrator, NOW + 7 * 86_400_000)).toEqual({ fired: 1 });
      expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves a pending occurrence when an unchanged schedule is saved", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NOW + 30_000);
      const item = createAutomation({ id: "schedule-unchanged-save", prompt: "Summarize", repoUrl: REPO,
        triggers: [{ kind: "schedule", cron: "0 10 * * 3", timezone: "UTC" }],
      }).automation;
      const { automation, storage, orchestrator, fetch } = makeDo([item]);
      const response = await automation.fetch(new Request("https://internal/api/automations/schedule-unchanged-save", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schedule: { cron: "0 10 * * 3", timezone: "UTC" } }),
      }));
      expect(response.status).toBe(200);
      expect((await storage.get<AutomationsState>("state"))?.items[0]?.scheduleFiredAt).toBeUndefined();

      expect(await automation.tick(orchestrator, NOW + 60_000)).toEqual({ fired: 1 });
      expect(fetch.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed for invalid or ambiguous schedule edits", async () => {
    const single = createAutomation({ id: "single-schedule", prompt: "Summarize", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "0 10 * * 3", timezone: "UTC" }],
    }).automation;
    const multiple = createAutomation({ id: "multiple-schedules", prompt: "Summarize", repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "0 10 * * 3" }, { kind: "schedule", cron: "0 11 * * 3" }],
    }).automation;
    const { automation, storage } = makeDo([single, multiple]);
    const patch = (id: string, body: unknown) => automation.fetch(new Request(`https://internal/api/automations/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    for (const schedule of [
      { cron: "* * * * *", timezone: "UTC" },
      { cron: "0 9 * * *", timezone: "Mars/Olympus" },
      { cron: "0 9 * * *", timezone: "UTC", extra: true },
    ]) {
      expect((await patch("single-schedule", { schedule })).status).toBe(400);
    }
    expect((await patch("multiple-schedules", { schedule: { cron: "0 9 * * *", timezone: "UTC" } })).status).toBe(400);
    const saved = await storage.get<AutomationsState>("state");
    expect(saved?.items[0]?.triggers[0]).toMatchObject({ cron: "0 10 * * 3", timezone: "UTC" });
    expect(saved?.items[1]?.triggers.map((trigger) => trigger.kind)).toEqual(["schedule", "schedule"]);
  });

  it("creates, lists, and deletes a paused weekly routine through the dashboard API", async () => {
    const { automation } = makeDo([]);
    const response = await automation.fetch(new Request("https://internal/api/automations", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        id: "qa-routine", name: "QA weekly summary", prompt: "qa-routine: weekly summary", repoUrl: REPO,
        enabled: false, triggers: [{ kind: "schedule", cron: "0 9 * * 1", timezone: "Asia/Kolkata" }],
      }),
    }));
    expect(response.status).toBe(201);
    const created = await response.json() as { automation: Automation & { nextRunAt: number | null } };
    expect(created.automation).toMatchObject({ name: "QA weekly summary", enabled: false, nextRunAt: null, skipWhilePending: true });
    const list = await automation.fetch(new Request("https://internal/api/automations"));
    expect(await list.json()).toMatchObject({ automations: [{ id: "qa-routine", enabled: false, nextRunAt: null }] });
    const deleted = await automation.fetch(new Request("https://internal/api/automations/qa-routine", { method: "DELETE" }));
    expect(deleted.status).toBe(200);
    expect(await (await automation.fetch(new Request("https://internal/api/automations"))).json()).toEqual({ automations: [] });
  });
});


it("allows the next occurrence after a known pending approval expires", async () => {
  const item = createAutomation({ id: "expires", prompt: "Summarize", repoUrl: REPO,
    triggers: [{ kind: "schedule", cron: "*/5 * * * *" }],
  }).automation;
  const { automation, orchestrator, fetch, storage } = makeDo([item]);
  expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
  fetch.mockImplementation(async (request: Request) => {
    if (request.method === "GET") return Response.json({ approvals: [], decided: [], runs: [] });
    return Response.json({ approvalId: "next-approval" });
  });
  // Absence alone must not release an approval before its TTL.
  expect(await automation.tick(orchestrator, NOW + 5 * 60_000)).toEqual({ fired: 0 });
  expect(await automation.tick(orchestrator, NOW + 35 * 60_000)).toEqual({ fired: 0 });
  expect(await automation.tick(orchestrator, NOW + APPROVAL_TTL_MS + 5 * 60_000)).toEqual({ fired: 1 });
  const saved = (await storage.get<AutomationsState>("state"))?.items[0];
  expect(saved?.occurrences?.map((occurrence) => occurrence.outcome)).toEqual(["expired", "approval-pending"]);
});

describe("watched schedules", () => {
  afterEach(() => vi.unstubAllGlobals());

  function watchedAutomation(body = "Inspect the changed status output") {
    return createAutomation({
      id: "watch-routine", prompt: body, repoUrl: REPO,
      triggers: [{ kind: "schedule", cron: "*/5 * * * *", timezone: "UTC", watch: { kind: "url", url: "https://status.example.com/feed" } }],
    }).automation;
  }

  it("baselines first, stays quiet when unchanged, and wakes with bounded escaped output only after change", async () => {
    const scheduled = watchedAutomation();
    const { automation, storage, orchestrator, fetch } = makeDo([scheduled]);
    let output = "status one";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(output, { status: 200 })));

    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.some(([request]) => request.method === "POST")).toBe(false);
    let saved = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(saved?.watchStates?.t0?.outputHash).toMatch(/^[a-f0-9]{64}$/);
    expect(saved?.lastSkip?.reason).toContain("baseline");

    expect(await automation.tick(orchestrator, NOW + 5 * 60_000)).toEqual({ fired: 0 });
    expect(fetch.mock.calls.some(([request]) => request.method === "POST")).toBe(false);
    saved = (await storage.get<AutomationsState>("state"))?.items[0];
    expect(saved?.lastSkip?.reason).toContain("unchanged");
    const acknowledgedHash = saved?.watchStates?.t0?.outputHash;

    output = "status <changed> API_KEY=secretvalue123";
    expect(await automation.tick(orchestrator, NOW + 10 * 60_000)).toEqual({ fired: 1 });
    const post = fetch.mock.calls.find(([request]) => request.method === "POST");
    expect(post).toBeTruthy();
    const queued = JSON.parse(await post![0].clone().text()) as { task?: string };
    expect(queued.task).toContain("Watched output changed");
    expect(queued.task).toContain("&lt;changed&gt;");
    expect(queued.task).not.toContain("API_KEY=secretvalue123");
    const finalWatchState = (await storage.get<AutomationsState>("state"))?.items[0]?.watchStates?.t0;
    expect(finalWatchState?.lastChangedAt).toBe(NOW + 10 * 60_000);
    expect(finalWatchState?.outputHash).toMatch(/^[a-f0-9]{64}$/);
    expect(finalWatchState?.outputHash).not.toBe(acknowledgedHash);
  });

  it("uses a durable overlap lease so concurrent ticks do not double-probe or double-wake", async () => {
    const scheduled = watchedAutomation();
    const { automation, orchestrator } = makeDo([scheduled]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const watchFetch = vi.fn(async () => { await gate; return new Response("same", { status: 200 }); });
    vi.stubGlobal("fetch", watchFetch);
    const first = automation.tick(orchestrator, NOW);
    await vi.waitFor(() => expect(watchFetch).toHaveBeenCalledTimes(1));
    const second = await automation.tick(orchestrator, NOW);
    expect(second).toEqual({ fired: 0 });
    release();
    expect(await first).toEqual({ fired: 0 });
    expect(watchFetch).toHaveBeenCalledTimes(1);
  });
});

describe("conversation reminders and routine delivery in the workspace object", () => {
  function makeReminderDo(flags: Record<string, string> = { SHIBA_CONVERSATION_REMINDERS: "1" }, items: Automation[] = []) {
    const storage = new FakeStorage();
    storage.data.set("state", { items });
    const automation = new Automations({ storage } as unknown as DurableObjectState, { AUTOMATIONS_ENABLED: "true", ...flags } as unknown as Env);
    return { automation, storage };
  }

  async function create(automation: Automations, conversation: string, dueAt: number) {
    return automation.fetch(new Request("https://internal/internal/reminders", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation, createdBy: "agent", text: "Check the invoice", dueAt, onlyIfNoReply: true, anchorMessageId: "m1" }),
    }));
  }

  it("refuses to store a reminder while the flag is off", async () => {
    const { automation } = makeReminderDo({});
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    expect((await create(automation, "discord:9", NOW + 3_600_000)).status).toBe(409);
  });

  it("creates, lists per conversation, and cancels a reminder", async () => {
    const { automation } = makeReminderDo();
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    const created = await create(automation, "discord:9", NOW + 3_600_000);
    expect(created.status).toBe(201);
    const { reminder } = await created.json() as { reminder: { id: string } };
    await create(automation, "discord:other", NOW + 3_600_000);
    const listed = await (await automation.fetch(new Request("https://internal/internal/reminders?conversation=discord%3A9"))).json() as { reminders: unknown[] };
    expect(listed.reminders).toEqual([expect.objectContaining({ id: reminder.id, anchorMessageId: "m1", status: "scheduled" })]);
    const wrongConversation = await automation.fetch(new Request("https://internal/internal/reminders/cancel", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: reminder.id, conversation: "discord:other" }),
    }));
    expect(wrongConversation.status).toBe(404);
    expect((await automation.fetch(new Request(`https://internal/api/reminders/${reminder.id}`, { method: "DELETE" }))).status).toBe(200);
    const all = await (await automation.fetch(new Request("https://internal/api/reminders"))).json() as { reminders: { id: string; status: string }[] };
    expect(all.reminders.find((item) => item.id === reminder.id)?.status).toBe("cancelled");
  });

  it("delivers a due reminder through its conversation once and retries an unreachable one", async () => {
    const { automation, storage } = makeReminderDo();
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    await create(automation, "discord:9", NOW + 120_000);
    await create(automation, "discord:down", NOW + 120_000);
    const delivered = vi.fn(async () => Response.json({ status: "delivered" }));
    const resolve = vi.fn(async (conversation: string) => conversation === "discord:9"
      ? { fetch: delivered }
      : { fetch: async () => { throw new Error("unreachable"); } });
    expect(await automation.fireDueReminders(NOW + 60_000, resolve)).toBe(0);
    expect(await automation.fireDueReminders(NOW + 180_000, resolve)).toBe(1);
    expect(await automation.fireDueReminders(NOW + 240_000, resolve)).toBe(0);
    expect(delivered).toHaveBeenCalledOnce();
    const body = await (delivered.mock.calls[0] as unknown as [Request])[0].json();
    expect(body).toMatchObject({ text: "Check the invoice", onlyIfNoReply: true, anchorMessageId: "m1" });
    expect(await automation.fireDueReminders(NOW + 120_000 + 25 * 3_600_000, resolve)).toBe(1);
    const saved = await storage.get<{ conversation: string; status: string }[]>("conversation-reminders");
    expect(saved?.map((item) => [item.conversation, item.status])).toEqual([["discord:9", "delivered"], ["discord:down", "failed"]]);
  });

  it("stores verified delivery targets only on a scheduled routine", async () => {
    const scheduled = createAutomation({ id: "report", prompt: "Weekly report", repoUrl: REPO, triggers: [{ kind: "schedule", cron: "0 9 * * 1" }] }).automation;
    const manual = createAutomation({ id: "manual", prompt: "Manual", repoUrl: REPO, triggers: [{ kind: "manual" }] }).automation;
    const { automation, storage } = makeReminderDo({}, [scheduled, manual]);
    const put = (id: string, delivery: unknown[]) => automation.fetch(new Request(`https://internal/internal/automations/${id}/delivery`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delivery, owner: "Owner@Example.com" }),
    }));
    expect((await put("manual", [{ kind: "dashboard" }])).status).toBe(400);
    expect((await put("report", [{ kind: "email", address: "owner@example.com" }])).status).toBe(200);
    const saved = (await storage.get<AutomationsState>("state"))?.items.find((item) => item.id === "report");
    expect(saved).toMatchObject({ delivery: [{ kind: "email", address: "owner@example.com" }], deliveryOwner: "owner@example.com" });
    expect((await put("report", [])).status).toBe(200);
    const cleared = (await storage.get<AutomationsState>("state"))?.items.find((item) => item.id === "report");
    expect(cleared?.delivery).toBeUndefined();
    expect(cleared?.deliveryOwner).toBeUndefined();
  });
});
