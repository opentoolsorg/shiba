import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import type { V1Principal } from "../src/v1-auth.js";
import { handleV1 } from "../src/v1-routes.js";

vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(), routeAgentRequest: vi.fn().mockResolvedValue(null) }));

const principal = (over: Partial<V1Principal> = {}): V1Principal =>
  ({ principal: "user-1", orgId: "org-1", scopes: ["api:read", "api:write"], ...over });
const env = { CODING_MODEL: "anthropic/claude-sonnet-5-5", SHIBA_VIDEO_GENERATION: "0" } as unknown as Env;

async function call(path: string, method = "GET", who: V1Principal | null = principal()) {
  const response = await handleV1(new Request(`https://worker.test/api/v1${path}`, { method }), env, { authorize: async () => who });
  return { status: response?.status, body: response ? await response.json() : null };
}

describe("v1 system group", () => {
  it("serves /capabilities", async () => {
    const { status, body } = await call("/capabilities");
    expect(status).toBe(200);
    expect(body).toMatchSnapshot();
  });
  it("serves /capabilities for an API key", async () => {
    const { status, body } = await call("/capabilities", "GET", principal({ apiKey: { id: "k1" } } as unknown as Partial<V1Principal>));
    expect(status).toBe(200);
    expect(body).toMatchSnapshot();
  });
  it("serves /model-providers", async () => {
    const { status, body } = await call("/model-providers");
    expect(status).toBe(200);
    expect(body).toMatchSnapshot();
  });
  it("rejects a malformed operation id", async () => {
    expect(await call("/operations/%E0")).toEqual({ status: 400, body: { ok: false, error: "invalid_operation" } });
  });
  it("reports operation receipts as not implemented", async () => {
    expect(await call("/operations/x")).toEqual({ status: 501, body: {
      ok: false, error: "not_implemented", detail: "Command receipts are not exposed by the orchestrator read API." } });
  });
  it("rejects other methods", async () => {
    for (const path of ["/capabilities", "/model-providers", "/operations/x"]) {
      expect(await call(path, "POST"), path).toEqual({ status: 405, body: { ok: false, error: "method_not_allowed" } });
    }
  });
  it("still gates unauthenticated callers first", async () => {
    expect(await call("/capabilities", "GET", null)).toEqual({ status: 401, body: { _tag: "shiba/Unauthorized" } });
  });
});

describe("v1 system group path parity", () => {
  it.each([
    ["a long receipt id", `/operations/${"x".repeat(200)}`],
    ["a leading semicolon", "/operations/;draft"],
    ["an encoded id", "/operations/queue%3Aonce"],
  ])("answers %s with the JSON 501", async (_name, path) => {
    expect(await call(path)).toEqual({ status: 501, body: {
      ok: false, error: "not_implemented", detail: "Command receipts are not exposed by the orchestrator read API." } });
  });
});
