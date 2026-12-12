import { describe, expect, it, vi } from "vitest";

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async (request: Request) => !request.headers.has("authorization")),
  resolveUserId: vi.fn(async () => "owner@example.test"),
}));
vi.mock("../src/v1-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/v1-auth.js")>(),
  authorizeV1Request: vi.fn(async () => ({ orgId: "self-hosted", principal: "key-1", scopes: ["*"] })),
}));

import type { Env } from "../src/env.js";
import { handleCustomApis } from "../src/custom-api-routes.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const ORIGIN = "https://shiba.example.test";

function bindings(flagValue = "1"): Env {
  return { AGENT_AUDIT: customAgentD1().database, MODEL_CREDENTIAL_KEY: "ab".repeat(32), SHIBA_CUSTOM_API: flagValue } as unknown as Env;
}

function send(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json", origin: ORIGIN }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const statusApi = {
  name: "Status", baseUrl: "https://status.example.com", authScheme: "api_key_header", authConfig: { headerName: "X-Key" }, credential: "key_secret_1",
  operations: [
    { key: "get_status", method: "GET", pathTemplate: "/status/{service}", description: "Read one service status", paramsSchema: {} },
    { key: "post_incident", method: "POST", pathTemplate: "/incidents", description: "Open an incident", paramsSchema: {} },
  ],
};

describe("custom API routes", () => {
  it("answers a disabled snapshot and refuses writes while the flag is off", async () => {
    const env = bindings("0");
    expect(await (await handleCustomApis(send("/api/custom-apis"), env))?.json()).toEqual({ enabled: false, canManage: false, apis: [] });
    expect((await handleCustomApis(send("/api/custom-apis", "POST", statusApi), env))?.status).toBe(404);
  });

  it("refuses API keys", async () => {
    const response = await handleCustomApis(send("/api/custom-apis", "GET", undefined, { authorization: "Bearer shb_key" }), bindings());
    expect(response?.status).toBe(403);
  });

  it("saves an API without ever returning its credential", async () => {
    const env = bindings();
    const created = await handleCustomApis(send("/api/custom-apis", "POST", statusApi), env);
    expect(created?.status).toBe(201);
    const listed = await (await handleCustomApis(send("/api/custom-apis"), env))!.text();
    expect(listed).not.toContain("key_secret_1");
    expect(JSON.parse(listed)).toMatchObject({ enabled: true, canManage: true, apis: [{ name: "Status", credential: { configured: true, last4: "et_1" } }] });
    expect((await handleCustomApis(new Request(`${ORIGIN}/api/custom-apis`, {
      method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify(statusApi),
    }), env))?.status).toBe(403);
  });

  it("runs a test GET only after the admin confirms the exact previewed request", async () => {
    const env = bindings();
    const { api } = await (await handleCustomApis(send("/api/custom-apis", "POST", statusApi), env))!.json() as { api: { id: string; operations: Array<{ id: string }> } };
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ up: true }));
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const testPath = `/api/custom-apis/${api.id}/test`;
      const preview = await (await handleCustomApis(send(testPath, "POST", { operationId: api.operations[0]!.id, args: { service: "web" } }), env))!.json() as Record<string, unknown>;
      expect(preview).toMatchObject({ status: "preview", request: { method: "GET", url: "https://status.example.com/status/web" } });
      expect(fetchImpl).not.toHaveBeenCalled();

      const changed = await handleCustomApis(send(testPath, "POST", { operationId: api.operations[0]!.id, args: { service: "db" }, confirm: preview.confirm }), env);
      expect(changed?.status).toBe(409);
      expect(fetchImpl).not.toHaveBeenCalled();

      const ran = await handleCustomApis(send(testPath, "POST", { operationId: api.operations[0]!.id, args: { service: "web" }, confirm: preview.confirm }), env);
      expect(await ran?.json()).toMatchObject({ status: "succeeded", result: { status: 200 } });
      expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get("x-key")).toBe("key_secret_1");

      const write = await handleCustomApis(send(testPath, "POST", { operationId: api.operations[1]!.id, args: {} }), env);
      expect(write?.status).toBe(400);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sets per-employee levels and keeps writes off Auto", async () => {
    const env = bindings();
    const employee = await createCustomAgent(env, "self-hosted", "status-bot", { name: "Status bot", instructions: "Watch status." });
    const { api } = await (await handleCustomApis(send("/api/custom-apis", "POST", statusApi), env))!.json() as { api: { operations: Array<{ capabilityId: string }> } };
    const [read, write] = api.operations;
    const levels = await (await handleCustomApis(send(`/api/custom-apis/levels?employeeId=${employee.id}`), env))!.json();
    expect(levels).toMatchObject({ levels: [
      { capabilityId: read!.capabilityId, level: "ask", allowedLevels: ["ask", "auto", "off"] },
      { capabilityId: write!.capabilityId, level: "ask", allowedLevels: ["ask", "off"] },
    ] });
    expect((await handleCustomApis(send("/api/custom-apis/levels", "PUT", { employeeId: employee.id, capabilityId: write!.capabilityId, level: "auto" }), env))?.status).toBe(400);
    const set = await handleCustomApis(send("/api/custom-apis/levels", "PUT", { employeeId: employee.id, capabilityId: read!.capabilityId, level: "auto" }), env);
    expect(await set?.json()).toMatchObject({ levels: [{ capabilityId: read!.capabilityId, level: "auto" }, { level: "ask" }] });
  });

  it("proposes operations from an OpenAPI document without saving them", async () => {
    const env = bindings();
    const document = { openapi: "3.0.0", paths: { "/ping": { get: { operationId: "ping" } } } };
    const imported = await handleCustomApis(send("/api/custom-apis/import", "POST", { document: JSON.stringify(document) }), env);
    expect(await imported?.json()).toMatchObject({ operations: [{ key: "ping", method: "GET", pathTemplate: "/ping" }], skipped: [] });
    expect(await (await handleCustomApis(send("/api/custom-apis"), env))?.json()).toMatchObject({ apis: [] });
  });
});
