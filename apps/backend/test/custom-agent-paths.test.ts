import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { handleOrgAgents } from "../src/v1/org-agents.js";
import type { V1Context } from "../src/v1/context.js";

const mocks = vi.hoisted(() => ({
  authorized: true,
  authCalls: 0,
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  bootstrapProfiles: vi.fn(),
  listProfiles: vi.fn(),
  revokeProfiles: vi.fn(),
}));

vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => (mocks.authCalls += 1, mocks.authorized)
    ? { orgId: "org-a", principal: null }
    : Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("../src/custom-agents-store.js", () => ({
  listCustomAgents: mocks.list,
  getCustomAgentById: mocks.get,
  createCustomAgent: mocks.create,
  updateCustomAgent: mocks.update,
  deleteCustomAgent: mocks.remove,
}));
// The database here is an empty stand-in. team-routines.test.ts deletes the routines of an employee for real.
vi.mock("../src/team-routines-store.js", async (original) => ({
  ...await original<typeof import("../src/team-routines-store.js")>(),
  deleteRoutinesOfEmployee: async () => undefined,
}));
// employee-files.test.ts deletes the saved files of an employee for real.
vi.mock("../src/employee-files.js", async (original) => ({
  ...await original<typeof import("../src/employee-files.js")>(),
  deleteAllEmployeeFiles: async () => undefined,
}));
vi.mock("../src/tools/browser-profiles.js", () => ({
  bootstrapBrowserProfileState: mocks.bootstrapProfiles,
  listBrowserProfileStates: mocks.listProfiles,
  revokeBrowserProfileStates: mocks.revokeProfiles,
}));

const env = { AGENT_AUDIT: {} as D1Database } as unknown as Env;
const agent = {
  id: "cag-existing", orgId: "org-a", slug: "existing", version: 1,
  config: { name: "Existing", instructions: "Inspect", harness: "opencode" },
  createdAt: 1, updatedAt: 2,
};

function untouched() {
  for (const method of [mocks.list, mocks.get, mocks.create, mocks.update, mocks.remove]) {
    expect(method).not.toHaveBeenCalled();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorized = true;
  mocks.authCalls = 0;
  mocks.list.mockResolvedValue([agent]);
  mocks.get.mockResolvedValue(agent);
  mocks.remove.mockResolvedValue(undefined);
  mocks.revokeProfiles.mockResolvedValue(0);
});

describe("custom-agent route boundaries", () => {
  it.each([
    "/api/custom-agents-extra",
    "/api/custom-agents/cag-existing/extra",
    "/api/custom-agents/cag-existing/extra/",
    "/api/custom-agents//cag-existing",
    "/api/custom-agents//",
  ])("does not delete or read an agent through unsupported path %s", async (path) => {
    const response = await handleCustomAgents(new Request(`https://worker.test${path}`, { method: "DELETE", headers: { Origin: "https://worker.test" } }), env);
    expect(response?.status).toBe(404);
    untouched();
  });

  it.each(["%", "%E0%A4%A", "%FF", "cag%2Fexisting", "cag%5Cexisting"])(
    "rejects invalid or ambiguous encoded agent id %s without storage access",
    async (id) => {
      const response = await handleCustomAgents(new Request(`https://worker.test/api/custom-agents/${id}`, { method: "DELETE", headers: { Origin: "https://worker.test" } }), env);
      expect(response?.status).toBe(400);
      untouched();
    },
  );

  it("authenticates before decoding a potentially private resource id", async () => {
    mocks.authorized = false;
    const response = await handleCustomAgents(new Request("https://worker.test/api/custom-agents/%FF"), env);
    expect(response?.status).toBe(401);
    untouched();
  });

  it.each(["/api/custom-agents", "/api/custom-agents/"])("preserves collection GET at %s", async (path) => {
    const response = await handleCustomAgents(new Request(`https://worker.test${path}`), env);
    expect(response?.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(env, "org-a");
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it.each(["/api/custom-agents/cag-existing", "/api/custom-agents/cag-existing/"])(
    "preserves an exact single-agent GET at %s", async (path) => {
      const response = await handleCustomAgents(new Request(`https://worker.test${path}`), env);
      expect(response?.status).toBe(200);
      expect(mocks.get).toHaveBeenCalledWith(env, "org-a", "cag-existing", { includeArchived: true });
    },
  );

  it("preserves DELETE on the exact resource", async () => {
    const response = await handleCustomAgents(new Request("https://worker.test/api/custom-agents/cag-existing", { method: "DELETE", headers: { Origin: "https://worker.test" } }), env);
    expect(response?.status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(env, "org-a", "cag-existing");
  });

  it.each([
    ["/api/v1/org-agents/cag-existing/extra", 404],
    ["/api/v1/org-agents-extra", 404],
    ["/api/v1/org-agents/%E0%A4%A", 400],
  ])("applies the same route validation through alias %s", async (path, status) => {
    const request = new Request(`https://worker.test${path}`, { method: "DELETE", headers: { Origin: "https://worker.test" } });
    const context: V1Context = {
      request, url: new URL(request.url), env,
      principal: { principal: "owner", orgId: "org-a", scopes: ["api:read", "api:write"] },
      forward: vi.fn(),
    };
    expect((await handleOrgAgents(context))?.status).toBe(status);
    untouched();
  });

  it("does not reauthenticate an API-key principal already verified by the v1 dispatcher", async () => {
    const request = new Request("https://worker.test/api/v1/org-agents");
    const context: V1Context = {
      request, url: new URL(request.url), env,
      principal: { principal: "owner", orgId: "org-a", scopes: ["api:read"], apiKey: { principal: "owner", scopes: ["api:read"], created: 1, revoked: false, orgId: "org-a", kind: "api_key", keyId: "key_1" } },
      forward: vi.fn(),
    };
    expect((await handleOrgAgents(context))?.status).toBe(200);
    expect(mocks.authCalls).toBe(0);
  });

  it("rejects a workspace selector on an already-authenticated org-agent API-key request", async () => {
    const request = new Request("https://worker.test/api/v1/org-agents", { method: "POST", headers: { "content-type": "application/json", "X-Shiba-Workspace": `ws_${"a".repeat(24)}` }, body: "{}" });
    const context: V1Context = {
      request, url: new URL(request.url), env,
      principal: { principal: "owner", orgId: "org-a", scopes: ["api:write"], apiKey: { principal: "owner", scopes: ["api:write"], created: 1, revoked: false, orgId: "org-a", kind: "api_key", keyId: "key_1" } },
      forward: vi.fn(),
    };
    expect((await handleOrgAgents(context))?.status).toBe(403);
    untouched();
  });

  it("allows exact legacy HTTP profile revocation while keeping bootstrap HTTPS-only", async () => {
    mocks.revokeProfiles.mockResolvedValue(1);
    const encoded = encodeURIComponent("http://legacy.example");
    const revoked = await handleCustomAgents(new Request(`https://worker.test/api/custom-agents/cag-existing/browser-profiles?origin=${encoded}`, {
      method: "DELETE", headers: { Origin: "https://worker.test" },
    }), env);
    expect(revoked?.status).toBe(200);
    expect(mocks.revokeProfiles).toHaveBeenCalledWith(env, { orgId: "org-a", employeeId: "cag-existing" }, "http://legacy.example");

    const created = await handleCustomAgents(new Request("https://worker.test/api/custom-agents/cag-existing/browser-profiles", {
      method: "POST", headers: { Origin: "https://worker.test", "content-type": "application/json" }, body: JSON.stringify({ origin: "http://legacy.example" }),
    }), env);
    expect(created?.status).toBe(400);
    expect(mocks.bootstrapProfiles).not.toHaveBeenCalled();
  });

  it("leaves unrelated paths to their own handlers", async () => {
    expect(await handleCustomAgents(new Request("https://worker.test/api/other"), env)).toBeNull();
    untouched();
  });
});
