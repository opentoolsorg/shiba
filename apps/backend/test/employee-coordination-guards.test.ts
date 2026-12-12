import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPLOYEE_COORDINATION_PRODUCTION_READY, employeeCoordinationUnavailable } from "../src/employee-coordination.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const authState = vi.hoisted(() => ({ userId: "alice@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: authState.authorized, userId: authState.userId }), isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
}));

function fixture() {
  const { database } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const send = async (path: string, method = "GET", body?: unknown) => {
    const url = `https://worker.test/api/collaboration${path}`;
    return handleCollaboration(
      new Request(url, {
        method,
        headers: { "content-type": "application/json", ...(method === "GET" ? {} : { origin: "https://worker.test" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  };
  return { env, send };
}

beforeEach(() => {
  authState.userId = "alice@example.test";
  authState.authorized = true;
});

describe("employee coordination guards", () => {
  it("keeps named employee coordination disabled with the explicit 501 response", async () => {
    expect(EMPLOYEE_COORDINATION_PRODUCTION_READY).toBe(false);
    const response = employeeCoordinationUnavailable();
    expect(response.status).toBe(501);
    expect(await response.json()).toEqual({
      error: "Named employee coordination is not available in this deployment.",
      code: "employee_coordination_disabled",
      executionAvailable: false,
    });
  });

  it("never lets a human session claim an employee identity on any room mutation", async () => {
    const f = fixture();
    const created = await (await f.send("/rooms", "POST", { title: "Guard room", visibility: "private" }))?.json() as { room: { roomId: string } };
    const roomId = created.room.roomId;
    for (const [path, body] of [
      [`/rooms/${roomId}/messages`, { actorId: "agent:writer", body: "I am the employee." }],
      [`/rooms/${roomId}/handoffs`, { actorId: "agent:writer", handoffId: "h1", taskId: "t1", recipientActorId: "human:alice@example.test" }],
      [`/rooms/${roomId}/coordination-deliveries`, { actorId: "agent:writer", deliveryId: "d1" }],
    ] as const) {
      const response = await f.send(path, "POST", body);
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({ error: "Agent identities are not callable from a human session." });
    }
  });

  it("has no route that turns the review-only ledger into execution", async () => {
    const f = fixture();
    for (const [path, method] of [["/coordination", "POST"], ["/coordination/execute", "POST"], ["/coordination/runs", "POST"], ["/coordination/receipts", "POST"]] as const) {
      expect(await f.send(path, method, {})).toMatchObject({ status: 404 });
    }
  });
});
