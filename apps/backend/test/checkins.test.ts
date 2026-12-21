import { DEFAULT_CHECKIN_PREFERENCES, type CheckinPreferences } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  buildDailyDigest,
  buildWeeklyDigest,
  type CheckinAudience,
  type CheckinSources,
  dueDailySlot,
  dueWeeklySlot,
} from "../src/notifications/checkins.js";
import { setCheckinPreferences } from "../src/notifications/checkins-store.js";
import { readCheckinSources, tickCheckins } from "../src/notifications/checkins-tick.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

// Monday 14 December 2026, 14:00 UTC = 09:00 in New York (EST) and 19:30 in Kolkata.
const MONDAY_14_UTC = Date.UTC(2026, 11, 14, 14, 0);
const HOUR = 60 * 60_000;

const prefs = (patch: Partial<CheckinPreferences> = {}): CheckinPreferences => ({
  ...DEFAULT_CHECKIN_PREFERENCES,
  enabled: true,
  timeZone: "America/New_York",
  ...patch,
});

const owner: CheckinAudience = { userId: "owner@example.test", role: "owner", teamScope: false, sharedApprover: false };

function sources(patch: Partial<CheckinSources> = {}): CheckinSources {
  return { queues: [], tasks: [], routines: [], credit: null, incompleteSources: [], ...patch };
}

describe("check-in slot math", () => {
  it("finds the local slot in the member's time zone and only inside its window", () => {
    expect(dueDailySlot(prefs(), MONDAY_14_UTC)).toBe("2026-12-14T09:00");
    expect(dueDailySlot(prefs(), MONDAY_14_UTC + 25 * 60_000)).toBe("2026-12-14T09:00");
    expect(dueDailySlot(prefs(), MONDAY_14_UTC + 30 * 60_000)).toBeNull();
    expect(dueDailySlot(prefs({ timeZone: "Asia/Kolkata", times: ["19:30"] }), MONDAY_14_UTC)).toBe("2026-12-14T19:30");
    expect(dueDailySlot(prefs({ enabled: false }), MONDAY_14_UTC)).toBeNull();
  });

  it("skips weekdays the member did not choose", () => {
    expect(dueDailySlot(prefs({ weekdays: [2, 3] }), MONDAY_14_UTC)).toBeNull();
  });

  it("schedules the weekly digest on its local weekday and time", () => {
    expect(dueWeeklySlot(prefs({ weeklyDigest: true }), MONDAY_14_UTC)).toBe("2026-12-14");
    expect(dueWeeklySlot(prefs({ weeklyDigest: true, weeklyDay: 5 }), MONDAY_14_UTC)).toBeNull();
  });
});

describe("check-in digest", () => {
  it("lists only approvals the member can decide, finished runs, tasks and today's schedules", () => {
    const digest = buildDailyDigest({
      now: MONDAY_14_UTC,
      since: MONDAY_14_UTC - 18 * HOUR,
      timeZone: "America/New_York",
      audience: owner,
      sources: sources({
        queues: [
          {
            name: "owner@example.test",
            owned: true,
            approvals: [{ approvalId: "a1", threadKey: "owner@example.test", task: "Ship the pricing page", status: "pending", createdAt: 1 }],
            decided: [],
            runs: [
              { runId: "r1", task: "Draft launch post", status: "completed", createdAt: 1, updatedAt: MONDAY_14_UTC - HOUR },
              { runId: "r2", task: "Old run", status: "completed", createdAt: 1, updatedAt: MONDAY_14_UTC - 30 * HOUR },
              { runId: "r3", task: "Fix flaky test", status: "error", createdAt: 1, updatedAt: MONDAY_14_UTC - 2 * HOUR },
            ],
          },
          {
            name: "default",
            owned: false,
            approvals: [{ approvalId: "a2", threadKey: "email:someone", task: "Shared email send", status: "pending", createdAt: 1 }],
            decided: [],
            runs: [{ runId: "r4", task: "Someone else's run", status: "completed", createdAt: 1, updatedAt: MONDAY_14_UTC - HOUR }],
          },
        ],
        tasks: [{ taskId: "t1", title: "Review onboarding copy", status: "in-review", reviewerId: "owner@example.test", waitingOn: [] }],
        routines: [
          { id: "auto1", name: "Weekly metrics", nextRunAt: MONDAY_14_UTC + 2 * HOUR },
          { id: "auto2", name: "Tomorrow's job", nextRunAt: MONDAY_14_UTC + 20 * HOUR },
        ],
      }),
    });
    expect(digest?.counts).toMatchObject({ approvals: 1, finished: 2, completed: 1, failed: 1, attention: 1, tasks: 1, upcoming: 1 });
    expect(digest?.body).toContain("Ship the pricing page");
    expect(digest?.body).not.toContain("Shared email send");
    expect(digest?.body).not.toContain("Someone else's run");
    expect(digest?.body).toContain("11:00 Weekly metrics");
    expect(digest?.title).toBe("Shiba check-in: 1 approval, 2 runs finished, 1 need a look, 1 task");
  });

  it("returns nothing when there is nothing to report, even with a healthy credit balance", () => {
    const input = { now: MONDAY_14_UTC, since: MONDAY_14_UTC - HOUR, timeZone: "UTC", audience: owner };
    expect(buildDailyDigest({ ...input, sources: sources({ credit: { balanceUsd: 40, exhausted: false } }) })).toBeNull();
    expect(buildDailyDigest({ ...input, sources: sources({ credit: { balanceUsd: 0, exhausted: true } }) })?.body)
      .toContain("Workspace credits are used up");
  });

  it("summarises the week with a labelled time-saved estimate", () => {
    const digest = buildWeeklyDigest({
      now: MONDAY_14_UTC,
      audience: { ...owner, teamScope: true },
      minutesSavedPerRun: 30,
      assumptionIsDefault: false,
      decidedRetentionLimit: 25,
      sources: sources({
        queues: [{
          name: "ws:team",
          owned: false,
          approvals: [],
          decided: [
            { approvalId: "d1", status: "approved", createdAt: MONDAY_14_UTC - 5 * HOUR, decidedAt: MONDAY_14_UTC - 5 * HOUR + 10 * 60_000 },
            { approvalId: "d2", status: "approved", createdAt: MONDAY_14_UTC - 4 * HOUR, decidedAt: MONDAY_14_UTC - 4 * HOUR + 30 * 60_000 },
            { approvalId: "d3", status: "rejected", createdAt: MONDAY_14_UTC - 3 * HOUR, decidedAt: MONDAY_14_UTC - 3 * HOUR + 60_000 },
          ],
          runs: [
            { runId: "r1", status: "completed", createdAt: 1, updatedAt: MONDAY_14_UTC - HOUR },
            { runId: "r2", status: "completed", createdAt: 1, updatedAt: MONDAY_14_UTC - 2 * HOUR, archivedAt: MONDAY_14_UTC },
            { runId: "r3", status: "completed", createdAt: 1, updatedAt: MONDAY_14_UTC - 9 * 24 * HOUR },
          ],
        }],
      }),
    });
    expect(digest).toMatchObject({ runsCompleted: 2, approvalsDecided: 3, medianApproveMs: 20 * 60_000, estimatedHoursSaved: 1 });
    expect(digest?.body).toContain("Median time to approve: 20 min.");
    expect(digest?.body).toContain("This is an estimate: 2 completed runs × 30 min per run, your workspace's assumption.");
  });
});

describe("check-in tick", () => {
  function fixture(flag = "1") {
    const db = customAgentD1();
    const env = { AGENT_AUDIT: db.database, SHIBA_CHECKINS: flag } as unknown as Env;
    return { env, db };
  }
  const scope = { tenantId: "self-hosted", workspaceId: "default", userId: "owner@example.test" };
  const busy = async () => sources({
    queues: [{
      name: "owner@example.test",
      owned: true,
      approvals: [{ approvalId: "a1", threadKey: "owner@example.test", task: "Approve deploy", status: "pending", createdAt: 1 }],
      decided: [],
      runs: [],
    }],
  });

  it("delivers a due check-in once per slot through the dashboard and the notification outbox", async () => {
    const { env, db } = fixture();
    await setCheckinPreferences(env, scope, { enabled: true, timeZone: "America/New_York" }, 1);
    expect(await tickCheckins(env, MONDAY_14_UTC, busy)).toEqual({ sent: 1, empty: 0, failed: 0 });
    expect(await tickCheckins(env, MONDAY_14_UTC + 5 * 60_000, busy)).toEqual({ sent: 0, empty: 0, failed: 0 });
    const notifications = db.sqlite.prepare("SELECT kind,title,body FROM workspace_notifications").all() as Array<{ kind: string; body: string }>;
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ kind: "check_in" });
    expect(notifications[0]?.body).toContain("Approve deploy");
    const outbox = db.sqlite.prepare("SELECT kind,user_ids_json FROM notification_outbox").all();
    expect(outbox).toEqual([{ kind: "checkin.digest", user_ids_json: JSON.stringify(["owner@example.test"]) }]);
  });

  it("records an empty slot without sending anything", async () => {
    const { env, db } = fixture();
    await setCheckinPreferences(env, scope, { enabled: true, timeZone: "America/New_York" }, 1);
    expect(await tickCheckins(env, MONDAY_14_UTC, async () => sources())).toEqual({ sent: 0, empty: 1, failed: 0 });
    expect(db.sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_notifications").get()).toEqual({ n: 0 });
    expect(db.sqlite.prepare("SELECT COUNT(*) AS n FROM notification_outbox").get()).toEqual({ n: 0 });
    expect(db.sqlite.prepare("SELECT status FROM checkin_deliveries").get()).toEqual({ status: "empty" });
  });

  it("sends nothing while SHIBA_CHECKINS is off", async () => {
    const { env, db } = fixture("0");
    await setCheckinPreferences(env, scope, { enabled: true, timeZone: "America/New_York" }, 1);
    expect(await tickCheckins(env, MONDAY_14_UTC, busy)).toEqual({ sent: 0, empty: 0, failed: 0 });
    expect(db.sqlite.prepare("SELECT COUNT(*) AS n FROM checkin_deliveries").get()).toEqual({ n: 0 });
  });

  it("reads shared schedules for the personal workspace only while automations are unscoped", async () => {
    const { env } = fixture();
    const nextRunAt = MONDAY_14_UTC + HOUR;
    env.Automations = {
      idFromName: () => "id",
      get: () => ({ fetch: async () => Response.json({ automations: [
        { id: "auto-a", name: "Daily sweep", prompt: "Sweep", triggers: [{ kind: "schedule", cron: "0 15 * * *" }], enabled: true, nextRunAt },
      ] }) }),
    } as never;
    const personal = await readCheckinSources(env, { ...scope, role: "owner", orgId: "self-hosted" }, MONDAY_14_UTC);
    expect(personal.routines).toEqual([{ id: "auto-a", name: "Daily sweep", nextRunAt }]);
    const team = await readCheckinSources(env, { ...scope, workspaceId: "ws", role: "owner", orgId: "team:ws" }, MONDAY_14_UTC);
    expect(team.routines).toEqual([]);
  });
});
