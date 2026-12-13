import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { callCustomApiAsEmployee, listCustomApiEmployeeActions } from "../src/custom-api-employee.js";
import { createCustomApi, deleteCustomApi, getCustomApi, readCustomApiSecret, updateCustomApi } from "../src/custom-api-store.js";
import { decideEmployeeActionApproval } from "../src/employee-tool-store.js";
import { setEmployeeToolLevel } from "../src/employee-tool-levels.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const ORG = "self-hosted";
const ACTOR = "owner@example.test";
const EMPLOYEE = "employee-1";

function setup(flagValue = "1") {
  const d1 = customAgentD1();
  const env = { AGENT_AUDIT: d1.database, MODEL_CREDENTIAL_KEY: "ab".repeat(32), SHIBA_CUSTOM_API: flagValue } as unknown as Env;
  return { d1, env };
}

async function shopApi(env: Env) {
  return createCustomApi(env, {
    orgId: ORG, actorId: ACTOR, name: "Shop", baseUrl: "https://shop.example.com/api", authScheme: "bearer", credential: "tok_live_secret",
    operations: [
      { key: "list_orders", method: "GET", pathTemplate: "/orders", description: "List orders",
        paramsSchema: { type: "object", properties: { status: { type: "string" } } } },
      { key: "refund_order", method: "POST", pathTemplate: "/orders/{id}/refund", description: "Refund an order",
        paramsSchema: { type: "object", properties: { body: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] } }, required: ["body"] } },
    ],
  });
}

const context = (fetchImpl: typeof fetch, executionContextId = "run_0123456789abcdef01234567") =>
  ({ orgId: ORG, employeeId: EMPLOYEE, employeeVersion: 1, actorId: ACTOR, executionContextId, fetchImpl });

describe("custom API store", () => {
  it("keeps the credential write-only and bumps the generation when the destination changes", async () => {
    const { env, d1 } = setup();
    const api = await shopApi(env);
    expect(api.credential).toEqual({ configured: true, last4: "cret" });
    expect(JSON.stringify(api)).not.toContain("tok_live_secret");
    expect(await readCustomApiSecret(env, ORG, api.id)).toBe("tok_live_secret");
    const [list, refund] = api.operations;
    expect(refund).toMatchObject({ effect: "write", toolName: `capi_${api.id.slice(5, 17)}_refund_order`, capabilityId: `api:custom:${api.id}:${refund!.id}` });

    const renamed = await updateCustomApi(env, { orgId: ORG, actorId: ACTOR, id: api.id, name: "Shop v2" });
    expect(renamed?.generation).toBe(1);
    const moved = await updateCustomApi(env, { orgId: ORG, actorId: ACTOR, id: api.id, baseUrl: "https://shop.example.com/api/v2",
      operations: [{ key: "list_orders", method: "GET", pathTemplate: "/orders", description: "List orders", paramsSchema: {} }] });
    expect(moved?.generation).toBe(2);
    expect(moved?.operations.map((operation) => operation.id)).toEqual([list!.id]);

    await setEmployeeToolLevel(env, { orgId: ORG, employeeId: EMPLOYEE, capabilityId: list!.capabilityId, level: "auto", setBy: ACTOR });
    expect(await deleteCustomApi(env, ORG, api.id)).toBe(true);
    expect(await getCustomApi(env, ORG, api.id)).toBeNull();
    expect(await readCustomApiSecret(env, ORG, api.id)).toBeNull();
    expect(d1.sqlite.prepare("SELECT COUNT(*) AS n FROM employee_tool_levels").get()).toEqual({ n: 0 });
  });

  it("refuses a private or plain-http base URL", async () => {
    const { env } = setup();
    for (const baseUrl of ["http://shop.example.com", "https://192.168.1.10/api", "https://metadata.google.internal"]) {
      await expect(createCustomApi(env, { orgId: ORG, actorId: ACTOR, name: `x${baseUrl.length}`, baseUrl, authScheme: "none" })).rejects.toThrow();
    }
  });
});

describe("custom API employee tools", () => {
  it("lists every operation at Ask by default and hides Off", async () => {
    const { env } = setup();
    const api = await shopApi(env);
    const actions = await listCustomApiEmployeeActions(env, ORG, EMPLOYEE);
    expect(actions.map((action) => [action.method, action.effect])).toEqual([["GET", "approval_required"], ["POST", "approval_required"]]);
    await setEmployeeToolLevel(env, { orgId: ORG, employeeId: EMPLOYEE, capabilityId: api.operations[1]!.capabilityId, level: "off", setBy: ACTOR });
    expect(await listCustomApiEmployeeActions(env, ORG, EMPLOYEE)).toHaveLength(1);
  });

  it("lists nothing while the flag is off", async () => {
    const { env } = setup("0");
    expect(await listCustomApiEmployeeActions(env, ORG, EMPLOYEE)).toEqual([]);
  });

  it("sends a write only after its requester approves the exact request, and only once", async () => {
    const { env } = setup();
    const api = await shopApi(env);
    const refund = api.operations[1]!;
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ refunded: true }));
    const args = { id: "ord_42", body: { amount: 12.5 } };

    const pending = await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, args);
    expect(pending).toMatchObject({ status: "pending_approval", request: {
      method: "POST", url: "https://shop.example.com/api/orders/ord_42/refund", body: { amount: 12.5 },
      auth: "Shiba adds the saved token as Authorization: Bearer.",
    } });
    expect(JSON.stringify(pending)).not.toContain("tok_live_secret");
    expect(fetchImpl).not.toHaveBeenCalled();
    const approvalId = pending.status === "pending_approval" ? pending.approvalId : "";

    // Asking again before a decision reuses the same pending approval and still sends nothing.
    expect(await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, args)).toMatchObject({ approvalId });
    expect(fetchImpl).not.toHaveBeenCalled();

    await decideEmployeeActionApproval(env, { orgId: ORG, employeeId: EMPLOYEE, approvalId, approved: true, decidedBy: ACTOR, requirePendingTransition: true });
    const done = await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, args);
    expect(done).toMatchObject({ status: "succeeded", result: { status: 200, body: { untrusted: '{"refunded":true}' } } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get("authorization")).toBe("Bearer tok_live_secret");

    expect(await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, args)).toMatchObject({ status: "replayed" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not use an approval for different arguments, another session, or a changed API", async () => {
    const { env } = setup();
    const api = await shopApi(env);
    const refund = api.operations[1]!;
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({}));
    const args = { id: "ord_42", body: { amount: 12.5 } };
    const pending = await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, args);
    const approvalId = pending.status === "pending_approval" ? pending.approvalId : "";
    await decideEmployeeActionApproval(env, { orgId: ORG, employeeId: EMPLOYEE, approvalId, approved: true, decidedBy: ACTOR, requirePendingTransition: true });

    expect(await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, { ...args, body: { amount: 999 } })).toMatchObject({ status: "pending_approval" });
    expect(await callCustomApiAsEmployee(env, context(fetchImpl, "run_ffffffffffffffffffffffff"), refund.toolName, args)).toMatchObject({ status: "pending_approval" });
    await updateCustomApi(env, { orgId: ORG, actorId: ACTOR, id: api.id, credential: "tok_rotated" });
    expect(await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, args)).toMatchObject({ status: "pending_approval" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("runs a GET set to Auto at once, and refuses tools set to Off", async () => {
    const { env } = setup();
    const api = await shopApi(env);
    const [list, refund] = api.operations;
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json([{ id: "ord_1" }]));
    await setEmployeeToolLevel(env, { orgId: ORG, employeeId: EMPLOYEE, capabilityId: list!.capabilityId, level: "auto", setBy: ACTOR });
    expect(await callCustomApiAsEmployee(env, context(fetchImpl), list!.toolName, { status: "open" })).toMatchObject({ status: "succeeded" });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("https://shop.example.com/api/orders?status=open");

    await setEmployeeToolLevel(env, { orgId: ORG, employeeId: EMPLOYEE, capabilityId: refund!.capabilityId, level: "off", setBy: ACTOR });
    expect(await callCustomApiAsEmployee(env, context(fetchImpl), refund!.toolName, { id: "1", body: { amount: 1 } })).toMatchObject({ ok: false, error: "tool_off" });
  });

  it("treats a stored Auto on a write as Ask", async () => {
    const { env } = setup();
    const api = await shopApi(env);
    const refund = api.operations[1]!;
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({}));
    await setEmployeeToolLevel(env, { orgId: ORG, employeeId: EMPLOYEE, capabilityId: refund.capabilityId, level: "auto", setBy: ACTOR });
    expect(await callCustomApiAsEmployee(env, context(fetchImpl), refund.toolName, { id: "1", body: { amount: 1 } })).toMatchObject({ status: "pending_approval" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects arguments outside the operation's schema", async () => {
    const { env } = setup();
    const api = await shopApi(env);
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({}));
    expect(await callCustomApiAsEmployee(env, context(fetchImpl), api.operations[0]!.toolName, { status: "open", host: "evil.example" }))
      .toMatchObject({ ok: false, error: "invalid_arguments" });
  });
});
