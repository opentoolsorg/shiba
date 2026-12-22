import { describe, expect, it } from "vitest";
import { INTEGRATION_OUTCOME_UNKNOWN_CODE } from "@shiba/shared";
import type { ConnectorProvider } from "./provider.js";
import { ConnectorProviderError } from "./errors.js";

export interface ConnectorContractFixture {
  provider: ConnectorProvider;
  calls: Array<{ path: string; method: string; body: unknown }>;
  expectedExecuteBody?: unknown;
  expectedDelete?: { path: string; body: unknown };
}

export interface ConnectorContractFactory {
  configured: boolean;
  /** `status` answers every request; `execute` answers only the action request. */
  create(options?: { connected?: boolean; status?: number; execute?: () => Response }): Promise<ConnectorContractFixture>;
}

const connection = { userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.example.test" };

/** Register this same suite for each adapter, supplying a fake service transport. */
export function connectorProviderContract(name: string, factory: ConnectorContractFactory): void {
  describe(`${name} connector contract`, () => {
    it("declares its configuration and supported auth capabilities", async () => {
      const { provider } = await factory.create();
      expect(provider.capabilities.configured).toBe(factory.configured);
      expect(provider.capabilities.authTypes).toEqual(factory.configured ? ["oauth2"] : []);
      expect(provider.capabilities.actions).toBe(factory.configured);
      expect((await provider.health()).status).toBe(factory.configured ? "healthy" : "unconfigured");
    });

    it("lists apps with auth metadata or reports setup is required", async () => {
      const { provider } = await factory.create();
      const result = provider.listCatalog({ userId: "alice", limit: 8 });
      if (!factory.configured) {
        await expect(result).rejects.toMatchObject({ code: "not_configured" });
        return;
      }
      const page = await result;
      expect(page.items).toEqual([expect.objectContaining({ providerKey: "github", authTypes: ["oauth2"], connectable: true })]);
      expect(page).toMatchObject({ hasMore: false, nextCursor: null });
    });

    it("keeps connections scoped to the authenticated user", async () => {
      const { provider } = await factory.create({ connected: true });
      const result = provider.listConnections({ userId: "alice" });
      if (!factory.configured) {
        await expect(result).rejects.toMatchObject({ code: "not_configured" });
        return;
      }
      expect(await result).toEqual([expect.objectContaining({ identityLabel: "Alice", providerKey: "github", executionReady: true })]);
      expect(await provider.listConnections({ userId: "nobody" })).toEqual([]);
    });

    it("discovers actions or reports setup is required", async () => {
      const { provider } = await factory.create();
      const result = provider.searchActions({ userId: "alice", toolkitSlug: "github", limit: 10 });
      if (!factory.configured) {
        await expect(result).rejects.toMatchObject({ code: "not_configured" });
        return;
      }
      expect(await result).toEqual([expect.objectContaining({ id: "github.get_current_user", service: "github", inputSchema: { type: "object", properties: {} } })]);
    });

    it("starts connect with a redirect or fails closed when setup is absent", async () => {
      const { provider } = await factory.create();
      const result = await provider.beginConnect(connection);
      expect(result.ok).toBe(factory.configured);
      if (factory.configured) expect(result.redirectUrl).toBe("https://github.example.test/authorize");
      else expect(result.error).toBeTruthy();
    });

    it("revokes only the requested owner or reports setup is required", async () => {
      const fixture = await factory.create({ connected: true });
      const { provider, calls } = fixture;
      const result = provider.disconnect(connection);
      if (!factory.configured) {
        await expect(result).rejects.toMatchObject({ code: "not_configured" });
        expect(calls).toEqual([]);
        return;
      }
      try {
        await result;
      } catch (error) {
        // A provider may truthfully report that upstream token revocation is
        // asynchronous after account deletion. That is not delete-complete.
        if (!(error instanceof ConnectorProviderError && error.code === "revocation_pending")) throw error;
      }
      const deleteCall = calls.find((call) => call.method === "DELETE");
      expect(deleteCall).toBeTruthy();
      if (fixture.expectedDelete) expect({ path: deleteCall?.path, body: deleteCall?.body }).toEqual(fixture.expectedDelete);
    });

    it("refuses invocation without an approved connection before any action request", async () => {
      const { provider, calls } = await factory.create({ connected: true });
      expect(await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {} })).toMatchObject({ ok: false, status: "failed" });
      expect(calls.some((call) => call.method === "POST")).toBe(false);
    });

    it("honors the trusted permission hook before dispatch", async () => {
      const { provider, calls } = await factory.create({ connected: true });
      if (!factory.configured) {
        expect((await provider.executeTool({ userId: "alice", arguments: {}, toolSlug: "github.get_current_user", beforeDispatch: async () => { throw new Error("denied"); } })).ok).toBe(false);
        expect(calls).toEqual([]);
        return;
      }
      const account = (await provider.listConnections({ userId: "alice" }))[0]!;
      const result = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: account.id,
        beforeDispatch: async () => { throw new Error("denied"); },
      });
      expect(result.ok).toBe(false);
      expect(calls.some((call) => call.method === "POST")).toBe(false);
    });

    it("invokes an action only with the current approved connection", async () => {
      const fixture = await factory.create({ connected: true });
      const { provider, calls } = fixture;
      if (!factory.configured) {
        expect((await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: "missing" })).ok).toBe(false);
        return;
      }
      const account = (await provider.listConnections({ userId: "alice" }))[0]!;
      expect(await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: account.id })).toEqual({ ok: true, status: "completed", output: { login: "alice" } });
      const posts = calls.filter((call) => call.method === "POST");
      expect(posts).toHaveLength(1);
      expect(posts[0]?.path).toMatch(/actions|tools\/execute/);
      if (fixture.expectedExecuteBody !== undefined) expect(posts[0]?.body).toEqual(fixture.expectedExecuteBody);
    });

    it.each([
      ["HTTP 400", false, () => new Response("private upstream body", { status: 400 })],
      ["HTTP 429", false, () => new Response("private upstream body", { status: 429 })],
      ["HTTP 408", true, () => new Response("private upstream body", { status: 408 })],
      ["HTTP 409", true, () => new Response("private upstream body", { status: 409 })],
      ["HTTP 500", true, () => new Response("private upstream body", { status: 500 })],
      ["an invalid body", true, () => new Response("private upstream body")],
      ["a lost connection", true, () => { throw new Error("private upstream body"); }],
    ] as const)("after dispatch, %s has an unknown outcome: %s", async (_answer, unknown, execute) => {
      const { provider, calls } = await factory.create({ connected: true, execute });
      if (!factory.configured) return;
      const account = (await provider.listConnections({ userId: "alice" }))[0]!;
      const result = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: account.id });
      expect(result).toMatchObject({ ok: false, status: "failed" });
      expect(result.code).toBe(unknown ? INTEGRATION_OUTCOME_UNKNOWN_CODE : undefined);
      expect(result.error).not.toContain("private upstream body");
      expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    });

    it("keeps a refusal definite when the caller cancels while the answer arrives", async () => {
      const controller = new AbortController();
      const { provider } = await factory.create({ connected: true, execute: () => { controller.abort(); return new Response(null, { status: 400 }); } });
      if (!factory.configured) return;
      const account = (await provider.listConnections({ userId: "alice" }))[0]!;
      const result = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: account.id, signal: controller.signal });
      expect(result.status).toBe("failed");
      expect(result.code).toBeUndefined();
    });

    it("keeps a failure before dispatch definite", async () => {
      const { provider, calls } = await factory.create({ status: 500 });
      const result = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: "approved" });
      expect(result).toMatchObject({ ok: false, status: "failed" });
      expect(result.code).toBeUndefined();
      expect(calls.some((call) => call.method === "POST")).toBe(false);
    });

    it.each([[401, "auth_expired"], [403, "forbidden"], [429, "rate_limited"]] as const)("classifies HTTP %s without exposing upstream bodies", async (status, code) => {
      const { provider } = await factory.create({ status });
      await expect(provider.listConnections({ userId: "alice" })).rejects.toMatchObject({ code: factory.configured ? code : "not_configured" });
      await expect(provider.listConnections({ userId: "alice" })).rejects.not.toThrow("private upstream body");
    });
  });
}
