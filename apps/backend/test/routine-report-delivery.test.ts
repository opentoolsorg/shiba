import { describe, expect, it, vi } from "vitest";
import type { DelegatedRun, RoutineDeliveryTarget } from "@shiba/shared";
import {
  deliverRoutineReport,
  routineRunDeliverable,
  verifyRoutineDeliveryTargets,
  type DeliveryAuthority,
  type RoutineReportTransport,
} from "../src/routine-report-delivery.js";

const OWNER = "owner@example.com";

function authority(overrides: Partial<DeliveryAuthority> = {}): DeliveryAuthority {
  return {
    slack: vi.fn(async () => ({ ok: true }) as const),
    teams: vi.fn(async () => ({ ok: true }) as const),
    isMember: vi.fn(async (_workspace: string, email: string) => email === "teammate@example.com"),
    ...overrides,
  };
}

function receiptStore() {
  const objects = new Map<string, string>();
  return {
    objects,
    bucket: {
      put: async (key: string, value: string, options?: R2PutOptions) => {
        if (options?.onlyIf && objects.has(key)) return null;
        objects.set(key, value);
        return { key };
      },
    } as unknown as R2Bucket,
  };
}

function transport(audience: "internal" | "external" | "unknown" = "internal"): RoutineReportTransport & Record<string, ReturnType<typeof vi.fn>> {
  return {
    slack: vi.fn(async () => undefined),
    teams: vi.fn(async () => undefined),
    email: vi.fn(async () => undefined),
    slackAudience: vi.fn(async () => audience),
  };
}

const enabled = { SHIBA_ROUTINE_DELIVERY: "1" };

describe("routine delivery target verification", () => {
  it("allows the dashboard target with the flag off", async () => {
    await expect(verifyRoutineDeliveryTargets({}, { targets: [{ kind: "dashboard" }], ownerEmail: null, orgId: "self-hosted" }, authority()))
      .resolves.toEqual({ ok: true });
  });

  it("refuses an external target while SHIBA_ROUTINE_DELIVERY is off", async () => {
    const verdict = await verifyRoutineDeliveryTargets({}, { targets: [{ kind: "email", address: OWNER }], ownerEmail: OWNER, orgId: "self-hosted" }, authority());
    expect(verdict).toEqual({ ok: false, error: expect.stringContaining("SHIBA_ROUTINE_DELIVERY") });
  });

  it("refuses external targets without an email identity", async () => {
    const verdict = await verifyRoutineDeliveryTargets(enabled, { targets: [{ kind: "email", address: OWNER }], ownerEmail: null, orgId: "self-hosted" }, authority());
    expect(verdict.ok).toBe(false);
  });

  it("refuses a target listed twice", async () => {
    const target: RoutineDeliveryTarget = { kind: "slack", channelId: "C123" };
    const verdict = await verifyRoutineDeliveryTargets(enabled, { targets: [target, target], ownerEmail: OWNER, orgId: "self-hosted" }, authority());
    expect(verdict).toEqual({ ok: false, error: "Each delivery target can be listed once." });
  });

  it("passes the Slack refusal through with the channel", async () => {
    const verdict = await verifyRoutineDeliveryTargets(enabled, { targets: [{ kind: "slack", channelId: "C123" }], ownerEmail: OWNER, orgId: "self-hosted" },
      authority({ slack: async () => ({ ok: false, error: "slack_destination_not_member" }) }));
    expect(verdict).toEqual({ ok: false, error: "Slack C123: slack_destination_not_member" });
  });

  it("passes the Teams refusal through", async () => {
    const verdict = await verifyRoutineDeliveryTargets(enabled, { targets: [{ kind: "teams", threadKey: "teams:19:abc" }], ownerEmail: OWNER, orgId: "self-hosted" },
      authority({ teams: async () => ({ ok: false, error: "teams_conversation_unknown" }) }));
    expect(verdict).toEqual({ ok: false, error: "Teams conversation: teams_conversation_unknown" });
  });

  it("allows the owner's own address and a member of the routine's team workspace", async () => {
    const check = authority();
    await expect(verifyRoutineDeliveryTargets(enabled, {
      targets: [{ kind: "email", address: OWNER }, { kind: "email", address: "teammate@example.com" }],
      ownerEmail: OWNER,
      orgId: "team:ws_0123456789abcdef01234567",
    }, check)).resolves.toEqual({ ok: true });
    expect(check.isMember).toHaveBeenCalledWith("ws_0123456789abcdef01234567", "teammate@example.com");
  });

  it("refuses an address outside the workspace", async () => {
    const verdict = await verifyRoutineDeliveryTargets(enabled, {
      targets: [{ kind: "email", address: "stranger@example.com" }], ownerEmail: OWNER, orgId: "self-hosted",
    }, authority());
    expect(verdict).toEqual({ ok: false, error: "stranger@example.com is not a member of this workspace." });
  });
});

describe("routine report delivery", () => {
  const routine = {
    id: "auto-1",
    name: "Weekly pipeline",
    deliveryOwner: OWNER,
    delivery: [
      { kind: "dashboard" },
      { kind: "slack", channelId: "C123" },
      { kind: "teams", threadKey: "teams:19:abc" },
      { kind: "email", address: OWNER },
    ] satisfies RoutineDeliveryTarget[],
  };

  it("posts each external target once, even when settle is retried", async () => {
    const { bucket } = receiptStore();
    const send = transport();
    const env = { ...enabled, ATTACHMENTS: bucket, WORKER_HOSTNAME: "shiba.example" };
    const input = { runId: "run-1", answer: "Pipeline grew 4%.", routine, orgId: "self-hosted", nowMs: 1 };
    const first = await deliverRoutineReport(env, input, { authority: authority(), transport: send });
    const retry = await deliverRoutineReport(env, input, { authority: authority(), transport: send });
    expect(first.map((item) => [item.target, item.status])).toEqual([
      ["slack:C123", "posted"], ["teams:19:abc", "posted"], [`email:${OWNER}`, "posted"],
    ]);
    expect(retry).toEqual([]);
    expect(send.slack).toHaveBeenCalledExactlyOnceWith("C123", expect.stringContaining("Pipeline grew 4%."));
    expect(send.teams).toHaveBeenCalledOnce();
    expect(send.email).toHaveBeenCalledExactlyOnceWith(OWNER, "Weekly pipeline: routine report", expect.stringContaining("Open in Shiba: https://shiba.example/work/"));
  });

  it("does nothing while the flag is off", async () => {
    const send = transport();
    const receipts = await deliverRoutineReport({ ATTACHMENTS: receiptStore().bucket }, { runId: "run-1", answer: "x", routine, orgId: "self-hosted" }, { authority: authority(), transport: send });
    expect(receipts).toEqual([]);
    expect(send.slack).not.toHaveBeenCalled();
  });

  it("records a skip and posts nothing when the owner's access no longer holds", async () => {
    const send = transport();
    const receipts = await deliverRoutineReport({ ...enabled, ATTACHMENTS: receiptStore().bucket },
      { runId: "run-1", answer: "x", routine: { ...routine, delivery: [{ kind: "slack", channelId: "C123" }] }, orgId: "self-hosted" },
      { authority: authority({ slack: async () => ({ ok: false, error: "slack_destination_not_member" }) }), transport: send });
    expect(receipts).toEqual([expect.objectContaining({ target: "slack:C123", status: "skipped", detail: "Slack C123: slack_destination_not_member" })]);
    expect(send.slack).not.toHaveBeenCalled();
  });

  it("never posts to a Slack channel shared outside the workspace", async () => {
    const send = transport("external");
    const receipts = await deliverRoutineReport({ ...enabled, ATTACHMENTS: receiptStore().bucket },
      { runId: "run-1", answer: "x", routine: { ...routine, delivery: [{ kind: "slack", channelId: "C123" }] }, orgId: "self-hosted" },
      { authority: authority(), transport: send });
    expect(receipts).toEqual([expect.objectContaining({ status: "skipped", detail: "The Slack channel is shared outside the workspace." })]);
    expect(send.slack).not.toHaveBeenCalled();
  });

  it("records a failed send without retrying it", async () => {
    const send = transport();
    vi.mocked(send.email).mockRejectedValueOnce(new Error("mail relay down"));
    const receipts = await deliverRoutineReport({ ...enabled, ATTACHMENTS: receiptStore().bucket },
      { runId: "run-1", answer: "x", routine: { ...routine, delivery: [{ kind: "email", address: OWNER }] }, orgId: "self-hosted" },
      { authority: authority(), transport: send });
    expect(receipts).toEqual([expect.objectContaining({ status: "failed", detail: "mail relay down" })]);
  });

  it("refuses to send without a receipt store", async () => {
    const send = transport();
    // No ATTACHMENTS binding: the receipt store is missing on purpose.
    const receipts = await deliverRoutineReport({ ...enabled } as unknown as Parameters<typeof deliverRoutineReport>[0],
      { runId: "run-1", answer: "x", routine: { ...routine, delivery: [{ kind: "email", address: OWNER }] }, orgId: "self-hosted" },
      { authority: authority(), transport: send });
    expect(receipts).toEqual([expect.objectContaining({ status: "skipped" })]);
    expect(send.email).not.toHaveBeenCalled();
  });

  it.each([
    ["a scheduled completed run", { routineRun: { automationId: "a", test: false }, status: "completed" }, true],
    ["a test run", { routineRun: { automationId: "a", test: true, dryRun: true }, status: "completed" }, false],
    ["a quiet run", { routineRun: { automationId: "a", test: false }, status: "completed", routineOutcome: { noUpdate: true } }, false],
    ["a failed run", { routineRun: { automationId: "a", test: false }, status: "error" }, false],
  ])("delivers %s: %s", (_label, run, expected) => {
    expect(routineRunDeliverable(run as unknown as DelegatedRun)).toBe(expected);
  });
});
