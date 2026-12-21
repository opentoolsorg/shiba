import { readdir, readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";

const auth = vi.hoisted(() => ({ userId: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/request-auth.js")>()),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => auth.userId),
  resolveRequestIdentity: vi.fn(async () => ({ authorized: true, userId: auth.userId })),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: async () => ({ fetch: async () => Response.json({ runs: [] }) }),
}));

import { createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { creditedMicroUsd, reserveWorkspaceCredit } from "../src/workspace-billing.js";
import { handleWorkspaceBilling } from "../src/workspace-billing-routes.js";
import { hasLiveSubscription, readWorkspacePlan } from "../src/workspace-plans.js";

interface D1Runtime {
  getD1Database(name: string): Promise<D1Database>;
  dispose(): Promise<void>;
}
let runtime: D1Runtime;
let db: D1Database;

beforeAll(async () => {
  const require = createRequire(
    await realpath(new URL("../../../node_modules/wrangler/package.json", import.meta.url)),
  );
  const { Miniflare, convertV4MiniflareOptions } = require("miniflare") as {
    Miniflare: new (options: unknown) => D1Runtime;
    convertV4MiniflareOptions(options: Record<string, unknown>): unknown;
  };
  runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("fixture"); } }',
      compatibilityDate: "2026-06-01",
      host: "127.0.0.1",
      port: 0,
      inspectorPort: 0,
      cf: false,
      telemetry: { enabled: false },
      d1Databases: ["AGENT_AUDIT"],
    }),
  );
  db = await runtime.getD1Database("AGENT_AUDIT");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(migrations)).filter((entry) => entry.endsWith(".sql")).sort()) {
    const sql = (await readFile(new URL(name, migrations), "utf8"))
      .replace(/^\s*--.*$/gm, "")
      .replace(/\n/g, " ");
    await db.exec(sql);
  }
}, 60_000);
afterAll(async () => {
  await runtime?.dispose();
});

const WEBHOOK_SECRET = "whsec_test_secret";
const WORKSPACE = "ws_0123456789abcdef01234567";
const SUBJECT = `team:${WORKSPACE}`;
const PRICES = {
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_BUSINESS: "price_business",
  STRIPE_PRICE_SCALE: "price_scale",
};
const env = (overrides: Partial<Env> = {}) =>
  ({
    AGENT_AUDIT: db,
    STRIPE_SECRET_KEY: "sk_test_123",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    INTERNAL_SIGNING_KEY: "ab".repeat(32),
    WorkOrchestrator: {},
    ...PRICES,
    ...overrides,
  }) as unknown as Env;

async function sign(payload: string): Promise<string> {
  const timestamp = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`)),
  );
  return `t=${timestamp},v1=${[...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
async function webhook(
  type: string,
  object: Record<string, unknown>,
  created?: number,
): Promise<Response> {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type,
    created,
    data: { object },
  });
  return (await handleWorkspaceBilling(
    new Request("https://shiba.example/api/billing/stripe/webhook", {
      method: "POST",
      body: payload,
      headers: { "stripe-signature": await sign(payload) },
    }),
    env(),
  ))!;
}
const post = (path: string, body: unknown) =>
  handleWorkspaceBilling(
    new Request(`https://shiba.example${path}?workspace=${WORKSPACE}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { origin: "https://shiba.example", "content-type": "application/json" },
    }),
    env(),
  ) as Promise<Response>;

async function addMember(userId: string, role: string) {
  await db
    .prepare(
      "INSERT OR IGNORE INTO team_workspaces (tenant_id, workspace_id, name, version, created_at) VALUES ('self-hosted', ?, 'Acme', 1, 1)",
    )
    .bind(WORKSPACE)
    .run();
  await db
    .prepare(
      "INSERT OR REPLACE INTO team_workspace_memberships (tenant_id, workspace_id, user_id, role, status, version, joined_at) VALUES ('self-hosted', ?, ?, ?, 'active', 1, 1)",
    )
    .bind(WORKSPACE, userId, role)
    .run();
}
async function seedCustomer(customerId: string) {
  await db
    .prepare(
      "INSERT OR REPLACE INTO workspace_billing_accounts (owner, stripe_customer_id, created_at) VALUES (?, ?, 0)",
    )
    .bind(SUBJECT, customerId)
    .run();
}
const invoice = (
  periodStart: number,
  price = "price_business",
  extra: Record<string, unknown> = {},
) => ({
  id: `in_${periodStart}`,
  billing_reason: "subscription_cycle",
  customer: "cus_team",
  parent: {
    subscription_details: {
      subscription: "sub_1",
      metadata: { kind: "shiba_workspace_plan", shiba_subject: SUBJECT, shiba_plan: "business" },
    },
  },
  lines: {
    data: [
      {
        period: { start: periodStart, end: periodStart + 2_592_000 },
        pricing: { price_details: { price } },
      },
    ],
  },
  ...extra,
});

beforeEach(async () => {
  auth.userId = "owner@example.test";
  vi.unstubAllGlobals();
  for (const table of [
    "workspace_plans",
    "workspace_plan_checkouts",
    "workspace_billing_grants",
    "workspace_billing_pending",
    "workspace_billing_debits",
    "workspace_billing_topups",
    "workspace_billing_accounts",
    "team_workspace_invitations",
    "team_workspace_memberships",
    "team_workspaces",
  ]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
  await addMember("owner@example.test", "owner");
  await addMember("member@example.test", "member");
});

describe("workspace trial", () => {
  it("starts once for an owner and grants the trial credits", async () => {
    auth.userId = "member@example.test";
    expect((await post("/api/billing/plan/trial", {})).status).toBe(403);
    auth.userId = "owner@example.test";

    const started = (await (await post("/api/billing/plan/trial", {})).json()) as {
      plan: { plan: string; status: string; maxPeople: number };
    };
    expect(started.plan).toMatchObject({ plan: "trial", status: "trialing", maxPeople: 3 });
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(5_000_000);
    expect((await post("/api/billing/plan/trial", {})).status).toBe(409);
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(5_000_000);

    // Grants fund holds exactly like settled top-ups.
    expect(
      await reserveWorkspaceCredit(db, {
        subject: SUBJECT,
        runId: "run_1",
        amountMicroUsd: 1_000_000,
      }),
    ).toBe(true);
    expect(await readWorkspacePlan(db, SUBJECT, Date.now() + 15 * 86_400_000)).toMatchObject({
      status: "expired",
    });
  });

  it("adds missing trial credits on a retry", async () => {
    // A trial row whose credit grant never committed.
    await db
      .prepare(
        "INSERT INTO workspace_plans (owner, plan_id, status, max_people, stripe_subscription_id, period_end, trial_used, updated_at) VALUES (?, 'trial', 'trialing', 3, NULL, ?, 1, 0)",
      )
      .bind(SUBJECT, Date.now() + 86_400_000)
      .run();
    expect((await post("/api/billing/plan/trial", {})).status).toBe(409);
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(5_000_000);
    expect((await post("/api/billing/plan/trial", {})).status).toBe(409);
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(5_000_000);
  });

  it("is only for team workspaces", async () => {
    const personal = await handleWorkspaceBilling(
      new Request("https://shiba.example/api/billing/plan/trial", {
        method: "POST",
        body: "{}",
        headers: { origin: "https://shiba.example", "content-type": "application/json" },
      }),
      env(),
    );
    expect(personal!.status).toBe(400);
  });
});

describe("paid plans", () => {
  it("starts a subscription Checkout for a configured plan", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), body: String(init?.body) });
        return String(input).endsWith("/customers")
          ? Response.json({ id: "cus_team" })
          : Response.json({ id: "cs_plan", url: "https://checkout.stripe.com/c/pay/cs_plan" });
      }),
    );
    expect((await post("/api/billing/plan/checkout", { plan: "gold" })).status).toBe(400);
    expect(await (await post("/api/billing/plan/checkout", { plan: "business" })).json()).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_plan",
    });
    const session = new URLSearchParams(
      calls.find((call) => call.url.endsWith("/checkout/sessions"))!.body,
    );
    expect(session.get("mode")).toBe("subscription");
    expect(session.get("line_items[0][price]")).toBe("price_business");
    expect(session.get("subscription_data[metadata][shiba_subject]")).toBe(SUBJECT);
    expect(session.get("success_url")).toBe(
      "https://shiba.example/settings/?section=team&teamTab=settings&billing=success",
    );

    const unpriced = await handleWorkspaceBilling(
      new Request(`https://shiba.example/api/billing/plan/checkout?workspace=${WORKSPACE}`, {
        method: "POST",
        body: JSON.stringify({ plan: "scale" }),
        headers: { origin: "https://shiba.example", "content-type": "application/json" },
      }),
      env({ STRIPE_PRICE_SCALE: undefined }),
    );
    expect(unpriced!.status).toBe(503);
  });

  it("follows the subscription and grants each paid month once", async () => {
    await seedCustomer("cus_team");
    // The invoice can arrive before the Checkout event; its metadata names the workspace.
    expect(await (await webhook("invoice.paid", invoice(1_800_000_000))).json()).toMatchObject({
      granted: true,
    });
    expect(await (await webhook("invoice.paid", invoice(1_800_000_000))).json()).toMatchObject({
      granted: false,
    });
    await webhook("checkout.session.completed", {
      id: "cs_plan",
      mode: "subscription",
      subscription: "sub_1",
      customer: "cus_team",
      metadata: { kind: "shiba_workspace_plan", shiba_subject: SUBJECT, shiba_plan: "business" },
    });
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({
      plan: "business",
      status: "active",
      maxPeople: 15,
      periodEnd: 1_802_592_000_000,
    });
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(40_000_000);

    await webhook(
      "invoice.paid",
      invoice(1_802_592_000, "price_business", {
        parent: { subscription_details: { subscription: "sub_1", metadata: null } },
      }),
    );
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(80_000_000);
    // A mid-month upgrade bills a proration and grants nothing extra.
    const proration = await webhook(
      "invoice.paid",
      invoice(1_803_000_000, "price_scale", { billing_reason: "subscription_update" }),
    );
    expect(await proration.json()).toMatchObject({ granted: false });
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(80_000_000);
    expect((await post("/api/billing/plan/checkout", { plan: "scale" })).status).toBe(409);

    await webhook("customer.subscription.updated", {
      id: "sub_1",
      customer: "cus_team",
      status: "active",
      items: { data: [{ price: { id: "price_scale" }, current_period_end: 1_805_000_000 }] },
    });
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({ plan: "scale", maxPeople: 40 });
    await webhook("customer.subscription.deleted", {
      id: "sub_1",
      customer: "cus_team",
      status: "canceled",
    });
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({
      plan: "scale",
      status: "canceled",
    });
  });

  it("keeps one plan Checkout open per workspace", async () => {
    const calls: { url: string; body: string; key: string | null }[] = [];
    let sessions = 0;
    let listed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({
          url,
          body: String(init?.body),
          key: new Headers(init?.headers).get("idempotency-key"),
        });
        if (url.endsWith("/customers")) return Response.json({ id: "cus_team" });
        if (url.endsWith("/expire")) return Response.json({ status: "expired" });
        if (url.includes("/checkout/sessions?")) {
          // The first lookup finds a plan session that an earlier request lost.
          const lost = !listed;
          listed = true;
          return Response.json({
            data: lost
              ? [
                  { id: "cs_lost", metadata: { kind: "shiba_workspace_plan" } },
                  { id: "cs_topup", metadata: { kind: "other" } },
                ]
              : [],
          });
        }
        sessions += 1;
        return Response.json({
          id: `cs_${sessions}`,
          url: `https://checkout.stripe.com/c/pay/cs_${sessions}`,
        });
      }),
    );
    const created = () => calls.filter((call) => call.url.endsWith("/checkout/sessions"));

    // Two clicks at once: only one wins the claim and talks to Stripe.
    const racing = await Promise.all([
      post("/api/billing/plan/checkout", { plan: "business" }),
      post("/api/billing/plan/checkout", { plan: "business" }),
    ]);
    expect(racing.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(created()).toHaveLength(1);
    expect(calls.some((call) => call.url.endsWith("/checkout/sessions/cs_lost/expire"))).toBe(true);
    expect(calls.some((call) => call.url.endsWith("/checkout/sessions/cs_topup/expire"))).toBe(
      false,
    );
    expect(created()[0]!.key).toMatch(/^shiba-plan-checkout-/);
    expect(new URLSearchParams(created()[0]!.body).get("expires_at")).toMatch(/^\d+$/);

    // A later click for the same plan reuses the open session.
    expect(await (await post("/api/billing/plan/checkout", { plan: "business" })).json()).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_1",
    });
    expect(created()).toHaveLength(1);

    // Another plan ends the open session at Stripe before it opens a new one.
    expect(await (await post("/api/billing/plan/checkout", { plan: "scale" })).json()).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_2",
    });
    expect(calls.some((call) => call.url.endsWith("/checkout/sessions/cs_1/expire"))).toBe(true);
    expect(created()).toHaveLength(2);

    // Once Stripe expires the session, the next click opens a fresh one.
    await webhook("checkout.session.expired", {
      id: "cs_2",
      mode: "subscription",
      customer: "cus_team",
      metadata: { kind: "shiba_workspace_plan", shiba_subject: SUBJECT, shiba_plan: "scale" },
    });
    expect(await (await post("/api/billing/plan/checkout", { plan: "scale" })).json()).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_3",
    });
  });

  it("never brings back a replaced subscription", async () => {
    await seedCustomer("cus_team");
    const completed = (subscription: string, created: number) =>
      webhook(
        "checkout.session.completed",
        {
          id: `cs_${subscription}`,
          mode: "subscription",
          subscription,
          customer: "cus_team",
          metadata: {
            kind: "shiba_workspace_plan",
            shiba_subject: SUBJECT,
            shiba_plan: "business",
          },
        },
        created,
      );
    const deleted = (id: string, created: number) =>
      webhook(
        "customer.subscription.deleted",
        { id, customer: "cus_team", status: "canceled" },
        created,
      );
    await completed("sub_1", 1_800_000_000);
    await deleted("sub_1", 1_800_000_100);
    await completed("sub_2", 1_800_000_200);
    await deleted("sub_2", 1_800_000_300);
    // A late copy of the first subscription's Checkout event changes nothing.
    await completed("sub_1", 1_800_000_000);
    expect(await hasLiveSubscription(db, SUBJECT)).toBe(false);
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({ status: "canceled" });
  });

  it("keeps the claim when the save fails and Stripe does not confirm the expiry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/customers")) return Response.json({ id: "cus_team" });
        if (url.endsWith("/expire"))
          return Response.json({ error: { code: "api_error" } }, { status: 500 });
        if (url.includes("/checkout/sessions?")) return Response.json({ data: [] });
        // Stripe creates the session, then the Worker cannot write it down.
        await db
          .prepare("ALTER TABLE workspace_plan_checkouts RENAME TO workspace_plan_checkouts_away")
          .run();
        return Response.json({ id: "cs_kept", url: "https://checkout.stripe.com/c/pay/cs_kept" });
      }),
    );
    await expect(post("/api/billing/plan/checkout", { plan: "business" })).rejects.toThrow();
    await db
      .prepare("ALTER TABLE workspace_plan_checkouts_away RENAME TO workspace_plan_checkouts")
      .run();
    // The claim stays, so a second click cannot open another session yet.
    expect((await post("/api/billing/plan/checkout", { plan: "business" })).status).toBe(409);
  });

  it("ends a Stripe session whose claim another request took", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith("/customers")) return Response.json({ id: "cus_team" });
        if (url.endsWith("/expire")) return Response.json({ status: "expired" });
        if (url.includes("/checkout/sessions?")) return Response.json({ data: [] });
        // Stripe answers after the claim expired and another request took it.
        await db.prepare("UPDATE workspace_plan_checkouts SET claim_id='other'").run();
        return Response.json({ id: "cs_late", url: "https://checkout.stripe.com/c/pay/cs_late" });
      }),
    );
    const response = await post("/api/billing/plan/checkout", { plan: "business" });
    expect(response.status).toBe(409);
    expect(calls.some((url) => url.endsWith("/checkout/sessions/cs_late/expire"))).toBe(true);
  });

  it("never moves the plan back on a late or redelivered event", async () => {
    await seedCustomer("cus_team");
    const sub = (status: string, periodEnd: number) => ({
      id: "sub_1",
      customer: "cus_team",
      status,
      items: { data: [{ price: { id: "price_business" }, current_period_end: periodEnd }] },
    });
    // A trial converts. Checkout lands first with a newer event time than the
    // first invoice; the invoice still sets the paid period.
    await post("/api/billing/plan/trial", {});
    await webhook(
      "checkout.session.completed",
      {
        id: "cs_plan",
        mode: "subscription",
        subscription: "sub_1",
        customer: "cus_team",
        metadata: { kind: "shiba_workspace_plan", shiba_subject: SUBJECT, shiba_plan: "business" },
      },
      1_800_000_005,
    );
    await webhook(
      "invoice.paid",
      invoice(1_800_000_000, "price_business", { billing_reason: "subscription_create" }),
      1_800_000_001,
    );
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({
      status: "active",
      periodEnd: 1_802_592_000_000,
    });

    await webhook("customer.subscription.updated", sub("past_due", 1_805_000_000), 1_802_600_000);
    // An update that Stripe created earlier arrives late and changes nothing.
    await webhook("customer.subscription.updated", sub("active", 1_802_592_000), 1_802_000_000);
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({
      status: "past_due",
      periodEnd: 1_805_000_000_000,
    });

    // A cancellation that shortens the period still applies.
    await webhook("customer.subscription.updated", sub("active", 1_803_000_000), 1_802_700_000);
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({
      status: "active",
      periodEnd: 1_803_000_000_000,
    });
    await webhook(
      "customer.subscription.deleted",
      { id: "sub_1", customer: "cus_team", status: "canceled" },
      1_803_000_000,
    );
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({ status: "canceled" });

    // A redelivered invoice still grants its own month once, but cannot revive the plan.
    expect(
      await (await webhook("invoice.paid", invoice(1_802_592_000), 1_802_592_100)).json(),
    ).toMatchObject({ granted: true });
    await webhook("customer.subscription.updated", sub("active", 1_805_000_000), 1_803_000_100);
    expect(await readWorkspacePlan(db, SUBJECT)).toMatchObject({ status: "canceled" });
    expect(await hasLiveSubscription(db, SUBJECT)).toBe(false);
  });

  it("ignores plan events for a customer that is not the workspace's", async () => {
    await seedCustomer("cus_team");
    expect(
      await (
        await webhook(
          "invoice.paid",
          invoice(1_800_000_000, "price_business", { customer: "cus_other" }),
        )
      ).json(),
    ).toMatchObject({ ignored: true });
    expect(
      await (
        await webhook("invoice.paid", {
          id: "in_x",
          customer: "cus_team",
          subscription: "sub_unknown",
        })
      ).json(),
    ).toMatchObject({ ignored: true });
    expect(await creditedMicroUsd(db, SUBJECT)).toBe(0);
    expect(await readWorkspacePlan(db, SUBJECT)).toBeNull();
  });
});

describe("plan people limit", () => {
  it("counts members and pending invitations against the plan", async () => {
    // No plan: the existing limits only.
    await createTeamWorkspaceInvitation(env(), WORKSPACE, "owner@example.test", {
      email: "a@example.test",
      role: "member",
    });
    await post("/api/billing/plan/trial", {});
    // 2 members + 1 pending invitation fill the trial's 3 places.
    await expect(
      createTeamWorkspaceInvitation(env(), WORKSPACE, "owner@example.test", {
        email: "b@example.test",
        role: "member",
      }),
    ).rejects.toThrow("plan allows 3 people");

    await seedCustomer("cus_team");
    await webhook("invoice.paid", invoice(1_800_000_000));
    await expect(
      createTeamWorkspaceInvitation(env(), WORKSPACE, "owner@example.test", {
        email: "b@example.test",
        role: "member",
      }),
    ).resolves.toMatchObject({ invitation: { email: "b@example.test" } });
  });
});
