import { readFile, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  checkCreditAlerts, checkMonthlyBudgetAlert, crossedThresholds, estimateRunOutAt, monthlyBudgetReading, usageAlertMessage,
} from "../src/usage-alerts.js";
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

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 12, 12);
const workspaceId = "ws_0123456789abcdef01234567";
const team = teamBillingSubject(workspaceId).key;
const env = (overrides: Partial<Env> = {}) => ({
  AGENT_AUDIT: db, STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_test", SHIBA_USAGE_ALERTS: "1", ...overrides,
}) as unknown as Env;

async function addMember(userId: string, role: string) {
  await db.prepare("INSERT OR IGNORE INTO team_workspaces (tenant_id, workspace_id, name, version, created_at) VALUES ('self-hosted', ?, 'Acme', 1, 1)").bind(workspaceId).run();
  await db.prepare("INSERT OR REPLACE INTO team_workspace_memberships (tenant_id, workspace_id, user_id, role, status, version, joined_at) VALUES ('self-hosted', ?, ?, ?, 'active', 1, 1)")
    .bind(workspaceId, userId, role).run();
}
async function fund(subject: string, id: string, microUsd: number) {
  await db.prepare("INSERT OR IGNORE INTO workspace_billing_accounts (owner, stripe_customer_id, created_at) VALUES (?, NULL, 0)").bind(subject).run();
  await db.prepare("INSERT INTO workspace_billing_topups (id, owner, amount_micro_usd, status, created_at, public_id, stripe_session_id) VALUES (?, ?, ?, 'succeeded', 1, ?, ?)")
    .bind(id, subject, microUsd, `top_${id}`, id).run();
}
async function spend(subject: string, runId: string, microUsd: number, at: number) {
  await db.prepare("INSERT INTO workspace_billing_debits (entry_id, subject, run_id, amount_micro_usd, kind, recorded_at) VALUES (?, ?, ?, ?, 'run', ?)")
    .bind(`run_${subject}_${runId}`, subject, runId, microUsd, at).run();
}
async function inbox(): Promise<{ user_id: string; title: string; body: string }[]> {
  return (await db.prepare("SELECT user_id, title, body FROM workspace_notifications WHERE kind='usage_alert' ORDER BY user_id, created_at").all<{ user_id: string; title: string; body: string }>()).results;
}
async function outbox(): Promise<{ kind: string; user_ids_json: string }[]> {
  return (await db.prepare("SELECT kind, user_ids_json FROM notification_outbox ORDER BY created_at").all<{ kind: string; user_ids_json: string }>()).results;
}

beforeEach(async () => {
  for (const table of ["workspace_billing_debits", "workspace_billing_topups", "workspace_billing_accounts", "workspace_billing_pending",
    "workspace_usage_alerts", "team_workspace_memberships", "notification_outbox"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
  await db.prepare("DELETE FROM workspace_notifications WHERE kind='usage_alert'").run().catch(() => undefined);
});

describe("run-out estimate", () => {
  it("projects the remaining money at the trailing seven-day pace", () => {
    expect(estimateRunOutAt({ remainingUsd: 6, trailingUsd: 14, now })).toBe(now + 3 * DAY);
  });

  it("gives no date when nothing was spent in the window", () => {
    expect(estimateRunOutAt({ remainingUsd: 6, trailingUsd: 0, now })).toBeNull();
  });

  it("says now when nothing is left", () => {
    expect(estimateRunOutAt({ remainingUsd: 0, trailingUsd: 1, now })).toBe(now);
  });

  it("drops a monthly run-out date that falls after the budget resets", () => {
    const month = { totalUsd: 80, limitUsd: 100, startsAt: Date.UTC(2026, 11, 1), resetsAt: Date.UTC(2027, 0, 1) };
    expect(monthlyBudgetReading({ month, trailingUsd: 1, now })?.runOutAt).toBeNull();
    expect(monthlyBudgetReading({ month, trailingUsd: 70, now })?.runOutAt).toBe(now + 2 * DAY);
  });

  it("reports which thresholds a fraction reached", () => {
    expect([crossedThresholds(0.69), crossedThresholds(0.7), crossedThresholds(0.95)]).toEqual([[], [70], [70, 90]]);
  });

  it("names the amounts and the run-out day in the alert", () => {
    const message = usageAlertMessage({ source: "credits", period: "funded:1", limitUsd: 10, usedUsd: 7.5, remainingUsd: 2.5, usedFraction: 0.75, runOutAt: Date.UTC(2026, 11, 15) }, 70);
    expect(message).toEqual({
      title: "Workspace credits 70% used",
      body: "$7.50 of $10.00 used. At the last 7 days' pace it runs out around Dec 15, 2026 (UTC). Add credits in Analytics → Workspace credits.",
    });
  });
});

describe("credit alerts", () => {
  it("notifies a team's owners and admins once per threshold", async () => {
    await addMember("owner@example.test", "owner");
    await addMember("admin@example.test", "admin");
    await addMember("member@example.test", "member");
    await fund(team, "cs_1", 10_000_000);
    await spend(team, "r1", 7_500_000, now - DAY);

    expect(await checkCreditAlerts(env(), now)).toBe(1);
    expect(await checkCreditAlerts(env(), now + 60_000)).toBe(0);
    expect((await inbox()).map((row) => [row.user_id, row.title])).toEqual([
      ["admin@example.test", "Workspace credits 70% used"], ["owner@example.test", "Workspace credits 70% used"],
    ]);
    expect(await outbox()).toEqual([{ kind: "usage.alert", user_ids_json: JSON.stringify(["admin@example.test", "owner@example.test"]) }]);

    await spend(team, "r2", 1_600_000, now - 1000);
    expect(await checkCreditAlerts(env(), now)).toBe(1);
    expect((await inbox()).filter((row) => row.title === "Workspace credits 90% used")).toHaveLength(2);
    expect(await checkCreditAlerts(env(), now)).toBe(0);
  });

  it("sends one alert naming the highest threshold when both are crossed at once", async () => {
    const subject = personalBillingSubject("solo@example.test").key;
    await fund(subject, "cs_solo", 10_000_000);
    await spend(subject, "r1", 9_500_000, now - DAY);
    expect(await checkCreditAlerts(env(), now)).toBe(1);
    expect((await inbox()).map((row) => [row.user_id, row.title])).toEqual([["solo@example.test", "Workspace credits 90% used"]]);
    const claims = await db.prepare("SELECT threshold FROM workspace_usage_alerts ORDER BY threshold").all<{ threshold: number }>();
    expect(claims.results.map((row) => row.threshold)).toEqual([70, 90]);
  });

  it("starts a new period when credits are added", async () => {
    const subject = personalBillingSubject("solo@example.test").key;
    await fund(subject, "cs_a", 10_000_000);
    await spend(subject, "r1", 7_000_000, now - DAY);
    expect(await checkCreditAlerts(env(), now)).toBe(1);
    await fund(subject, "cs_b", 10_000_000);
    await spend(subject, "r2", 7_000_000, now - 1000);
    expect(await checkCreditAlerts(env(), now)).toBe(1);
    expect(await inbox()).toHaveLength(2);
  });

  it("stays quiet with the flag off", async () => {
    const subject = personalBillingSubject("solo@example.test").key;
    await fund(subject, "cs_off", 10_000_000);
    await spend(subject, "r1", 9_900_000, now - DAY);
    expect(await checkCreditAlerts(env({ SHIBA_USAGE_ALERTS: undefined }), now)).toBe(0);
    expect(await inbox()).toEqual([]);
  });
});

describe("monthly budget alerts", () => {
  const month = { totalUsd: 75, limitUsd: 100, startsAt: Date.UTC(2026, 11, 1), resetsAt: Date.UTC(2027, 0, 1) };
  const input = { storeName: "owner@example.test", ownerUserId: "owner@example.test", orgId: "self-hosted", month, trailingUsd: 70, now };

  it("tells the store's owner once per month", async () => {
    expect(await checkMonthlyBudgetAlert(env(), input)).toBe(70);
    expect(await checkMonthlyBudgetAlert(env(), input)).toBeNull();
    expect((await inbox()).map((row) => row.title)).toEqual(["Monthly budget 70% used"]);
    const nextMonth = { ...month, startsAt: Date.UTC(2027, 0, 1), resetsAt: Date.UTC(2027, 1, 1) };
    expect(await checkMonthlyBudgetAlert(env(), { ...input, month: nextMonth, now: Date.UTC(2027, 0, 20) })).toBe(70);
  });

  it("sends nothing for a store without a human owner", async () => {
    expect(await checkMonthlyBudgetAlert(env(), { ...input, ownerUserId: undefined })).toBeNull();
  });
});
