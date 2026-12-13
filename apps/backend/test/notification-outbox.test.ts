import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  processNotificationOutbox,
  queueWorkspaceNotification,
  registerNotificationEndpoint,
} from "../src/notifications/channel-fanout.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

function fixture(sendImpl: (message: unknown) => Promise<void>) {
  const db = customAgentD1();
  const sent: unknown[] = [];
  const env = {
    AGENT_AUDIT: db.database,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    BETTER_AUTH_VERIFICATION_FROM: "notifications@shiba.example",
    BETTER_AUTH_URL: "https://shiba.example",
    SEND_EMAIL: {
      send: async (message: unknown) => {
        sent.push(message);
        await sendImpl(message);
      },
    },
  } as unknown as Env;
  return { env, db, sent };
}

describe("notification outbox fanout", () => {
  it("queues workspace events off the hot path and delivers email with preference filtering", async () => {
    const { env, db, sent } = fixture(async () => {});
    await registerNotificationEndpoint(env, "owner@example.test", {
      channel: "email",
      endpoint: "owner@example.test",
    });
    await queueWorkspaceNotification(env, {
      workspaceId: "ws1",
      kind: "approval.requested",
      entityId: "approval-1",
      payload: { title: "Approval needed", body: "Review the deployment", secret: "must-not-copy" },
      userIds: ["owner@example.test"],
    });
    const queued = db.sqlite
      .prepare("SELECT payload_json,status FROM notification_outbox")
      .get() as { payload_json: string; status: string };
    expect(queued.status).toBe("pending");
    expect(queued.payload_json).not.toContain("must-not-copy");
    expect(sent).toHaveLength(0);

    expect(await processNotificationOutbox(env)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain("Review the deployment");
    expect(JSON.stringify(sent[0])).toContain("shiba://approvals/approval-1");
    expect(
      (db.sqlite.prepare("SELECT status FROM notification_outbox").get() as { status: string })
        .status,
    ).toBe("sent");
    expect(
      (db.sqlite.prepare("SELECT status FROM notification_deliveries").get() as { status: string })
        .status,
    ).toBe("sent");
  });

  it("delivers spend alerts with a link to the usage page", async () => {
    const { env, sent } = fixture(async () => {});
    await registerNotificationEndpoint(env, "owner@example.test", { channel: "email", endpoint: "owner@example.test" });
    await queueWorkspaceNotification(env, {
      workspaceId: "self-hosted",
      kind: "usage.alert",
      entityId: "usage_1",
      payload: { title: "Workspace credits 70% used", body: "$7.00 of $10.00 used." },
      userIds: ["owner@example.test"],
    });
    expect(await processNotificationOutbox(env)).toBe(1);
    expect(JSON.stringify(sent[0])).toContain("shiba://usage/usage_1");
  });

  it("honors the dashboard Agent approvals preference for team workspace fanout", async () => {
    const { env, db, sent } = fixture(async () => {});
    await registerNotificationEndpoint(env, "owner@example.test", {
      channel: "email",
      endpoint: "owner@example.test",
    });
    db.sqlite
      .prepare(
        "INSERT INTO workspace_notification_prefs(tenant_id,workspace_id,user_id,prefs_json,updated_at) VALUES(?,?,?,?,?)",
      )
      .run(
        "self-hosted",
        "ws-team",
        "owner@example.test",
        JSON.stringify({ mentions: true, threadReplies: true, agentApprovals: false }),
        1,
      );
    await queueWorkspaceNotification(env, {
      workspaceId: "team:ws-team",
      kind: "approval.requested",
      entityId: "approval-muted",
      payload: { title: "Approval needed", body: "This approval is muted" },
      userIds: ["owner@example.test"],
    });

    expect(await processNotificationOutbox(env)).toBe(1);
    expect(sent).toHaveLength(0);
    expect(db.sqlite.prepare("SELECT COUNT(*) AS count FROM notification_deliveries").get()!).toEqual({ count: 0 });
  });

  it("retries retryable endpoint failures without duplicating successful deliveries", async () => {
    let fail = true;
    const { env, db, sent } = fixture(async () => {
      if (fail) {
        fail = false;
        throw new Error("temporary");
      }
    });
    await registerNotificationEndpoint(env, "owner@example.test", {
      channel: "email",
      endpoint: "owner@example.test",
    });
    await queueWorkspaceNotification(env, {
      workspaceId: "ws1",
      kind: "run.completed",
      entityId: "thread-1",
      payload: {},
      userIds: ["owner@example.test"],
    });
    expect(await processNotificationOutbox(env)).toBe(0);
    expect(
      db.sqlite.prepare("SELECT status,retryable FROM notification_deliveries").get() as {
        status: string;
        retryable: number;
      },
    ).toEqual({ status: "failed", retryable: 1 });
    expect(
      db.sqlite.prepare("SELECT status,attempts FROM notification_outbox").get() as {
        status: string;
        attempts: number;
      },
    ).toEqual({ status: "pending", attempts: 1 });

    expect(await processNotificationOutbox(env)).toBe(1);
    expect(sent).toHaveLength(2);
    expect(
      (db.sqlite.prepare("SELECT status FROM notification_deliveries").get() as { status: string })
        .status,
    ).toBe("sent");
    expect(
      (db.sqlite.prepare("SELECT status FROM notification_outbox").get() as { status: string })
        .status,
    ).toBe("sent");

    expect(await processNotificationOutbox(env)).toBe(0);
    expect(sent).toHaveLength(2);
  });
});
