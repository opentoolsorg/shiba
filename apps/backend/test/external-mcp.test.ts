import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { createToolRegistry, visibleToolsForPrincipal } from "../src/mcp-gateway.js";
import { createExternalMcpServer, discoverExternalMcpServer, getExternalMcpServer,
  disableExternalMcpServer, listExternalMcpAccess, listExternalMcpServers, registerExternalMcpTools, reviewExternalMcpTool,
  setExternalMcpAccess, setExternalMcpToolEnabled, validateExternalMcpEndpoint } from "../src/external-mcp.js";
import { listCapabilityInvocations } from "../src/capability-invocations.js";
import { listEmployeeActionApprovals } from "../src/employee-tool-store.js";
import { externalMcpD1 } from "./fixtures/external-mcp-schema.js";
import { handleMcp as handleMcpV1 } from "../src/v1/mcp.js";
import type { V1Context } from "../src/v1/context.js";
import { createToken, orgIdForRecord, verifyToken } from "../src/agent-tokens.js";

const endpoint = "https://mcp.example.com/mcp";
const remoteTools = [
  { name: "sum", description: "Adds values in the fixture server.", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"], additionalProperties: false } },
];
const agent = { kind: "agent" as const, principal: "assistant-agent", orgId: "org-a", scopes: ["mcp:external" as const], created: 1, revoked: false };
const owner = { principal: "owner@example.test", orgId: "org-a", scopes: ["api:read" as const, "api:write" as const] };

function environment() {
  const { database, sqlite } = externalMcpD1();
  const tokens = new Map<string, { value: string; metadata?: unknown }>();
  const AGENT_TOKENS = {
    put: async (key: string, value: string, options?: { metadata?: unknown }) => tokens.set(key, { value, metadata: options?.metadata }),
    get: async (key: string) => tokens.get(key)?.value ?? null,
    list: async () => ({ keys: [...tokens].map(([name, item]) => ({ name, metadata: item.metadata })), list_complete: true }),
  };
  return { env: { AGENT_AUDIT: database, AGENT_TOKENS, MCP_TRUSTED_HOSTS: "mcp.example.com" } as unknown as Env, sqlite };
}

async function api(env: Env, path: string, method = "GET", value?: unknown, principal = owner) {
  const url = new URL(`https://shiba.test/api/v1/mcp/servers${path}`);
  const request = new Request(url, { method, headers: { "content-type": "application/json" },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
  return handleMcpV1({ request, env, url, principal, forward: async () => new Response() } as V1Context);
}

function mockMcp() {
  const calls: string[] = [];
  let tools: unknown[] = structuredClone(remoteTools);
  let fail = false;
  let toolCallGate: Promise<void> | null = null;
  let releaseToolCall: (() => void) | null = null;
  let markToolCallStarted: () => void = () => {};
  const toolCallStarted = new Promise<void>((resolve) => { markToolCallStarted = resolve; });
  let toolListGate: Promise<void> | null = null;
  let releaseToolList: (() => void) | null = null;
  let markToolListStarted: () => void = () => {};
  let toolListStarted = Promise.resolve();
  let failToolLists = false;
  let callResult: Record<string, unknown> = { content: [{ type: "text", text: "fixture response" }] };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.href !== endpoint) throw new Error(`untrusted destination ${url.href}`);
    if (init?.redirect !== "manual") throw new Error("redirect behavior was not fail closed");
    if (fail) throw new Error("fixture transport failure");
    if (init?.method === "GET") return new Response("GET unsupported", { status: 405 });
    const request = JSON.parse(typeof init?.body === "string" ? init.body : await (input as Request).text()) as { id: number; method: string; params?: Record<string, unknown> };
    calls.push(request.method);
    if (request.method === "initialize") return Response.json({ jsonrpc: "2.0", id: request.id, result: {
      protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" },
    } });
    if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (request.method === "tools/list") {
      markToolListStarted();
      if (failToolLists) throw new Error("fixture tools/list failure");
      if (toolListGate) await toolListGate;
      return Response.json({ jsonrpc: "2.0", id: request.id, result: { tools } });
    }
    if (request.method === "tools/call") {
      markToolCallStarted();
      if (toolCallGate) await toolCallGate;
      return Response.json({ jsonrpc: "2.0", id: request.id, result: callResult });
    }
    throw new Error(`unexpected MCP method ${request.method}`);
  });
  return { calls, fetchMock, waitForToolCall: () => toolCallStarted,
    waitForToolList: () => toolListStarted,
    holdToolCalls() { toolCallGate = new Promise<void>((resolve) => { releaseToolCall = resolve; }); },
    releaseToolCalls() { releaseToolCall?.(); toolCallGate = null; },
    holdToolLists() {
      toolListStarted = new Promise<void>((resolve) => { markToolListStarted = resolve; });
      toolListGate = new Promise<void>((resolve) => { releaseToolList = resolve; });
    },
    releaseToolLists() { releaseToolList?.(); toolListGate = null; },
    set failToolLists(value: boolean) { failToolLists = value; },
    set callResult(next: Record<string, unknown>) { callResult = next; },
    get tools() { return tools; }, set tools(next) { tools = next; }, set fail(value: boolean) { fail = value; } };
}

async function addServer(env: Env) {
  return (await createExternalMcpServer(env, { orgId: "org-a", ownerId: owner.principal, name: "Fixture MCP", endpoint,
    credentialRef: null }))!;
}

async function discoveredServer(env: Env, fetchMock: typeof fetch) {
  vi.stubGlobal("fetch", fetchMock);
  const server = await addServer(env);
  await discoverExternalMcpServer(env, server);
  const fresh = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
  const tool = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!;
  return { server: fresh, tool };
}

afterEach(() => vi.unstubAllGlobals());

describe("owner-scoped external MCP registry", () => {
  it("supports draft → bounded discovery → review → scoped gateway call → receipt → revoke", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    expect(draft).toMatchObject({ status: "draft", health: "unknown", credentialRef: null });
    await discoverExternalMcpServer(env, draft);
    const server = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    const tool = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!;
    expect(tool).toMatchObject({ remoteName: "sum", effect: "unreviewed", recommendedEffect: "unreviewed", enabled: false });
    await expect(registerExternalMcpTools(createToolRegistry(env), env, agent)).resolves.toBeUndefined();
    await reviewExternalMcpTool(env, server, tool.id, "read", tool.schemaVersion);
    const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
    await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env);
    await registerExternalMcpTools(registry, env, agent);
    expect(registry.tools().map((entry) => entry.name)).toContain(tool.gatewayName);
    const result = await registry.invoke(tool.gatewayName, { a: 2, b: 3 }, agent, { idempotencyKey: "fixture-call-1" });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).toContain("untrusted");
    expect(JSON.stringify(result)).toContain("invocationId");
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
    expect(await listCapabilityInvocations(env, { orgId: "org-a" })).toMatchObject([{ tool: tool.gatewayName, status: "succeeded" }]);

    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: false });
    const denied = await registry.invoke(tool.gatewayName, { a: 2, b: 3 }, agent);
    expect(denied.isError).toBe(true);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
    await expect(getExternalMcpServer(env, "org-a", "other-owner", server.id)).resolves.toBeNull();
  });

  it("never validates remote structured output, so a legal response cannot fail a call that already ran", async () => {
    const { env } = environment(); const fixture = mockMcp();
    fixture.tools = [{ ...remoteTools[0]!, outputSchema: { type: "object", patternProperties: { "^x_": { type: "string" } }, additionalProperties: false,
      properties: { slug: { type: "string", pattern: "^(a+)+$" } } } }];
    fixture.callResult = { content: [{ type: "text", text: "ok" }], structuredContent: { x_a: "1", slug: `${"a".repeat(40)}b` } };
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    await discoverExternalMcpServer(env, draft);
    const tool = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!;
    await reviewExternalMcpTool(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!, tool.id, "read", tool.schemaVersion);
    await setExternalMcpToolEnabled(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: draft.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env);
    await registerExternalMcpTools(registry, env, agent);
    const started = performance.now();
    const result = await registry.invoke(tool.gatewayName, { a: 2, b: 3 }, agent, { idempotencyKey: "structured-output-1" });
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(result.isError).not.toBe(true);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
    expect((await listExternalMcpServers(env, "org-a", owner.principal))[0]).toMatchObject({ health: "healthy" });
  });

  it("keeps independent capabilities active through review, disable and rediscovery; whole-server disable still stops all calls", async () => {
    const { env } = environment(); const fixture = mockMcp();
    fixture.tools = [remoteTools[0]!, { ...remoteTools[0]!, name: "count" }];
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    await discoverExternalMcpServer(env, draft);
    const initial = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!;
    const sum = initial.tools.find((tool) => tool.remoteName === "sum");
    const count = initial.tools.find((tool) => tool.remoteName === "count");
    if (!sum || !count) throw new Error("two fixture capabilities were not discovered");

    for (const tool of [sum, count]) {
      await reviewExternalMcpTool(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!, tool.id, "read", tool.schemaVersion);
      await setExternalMcpToolEnabled(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!, tool.id, true, tool.schemaVersion);
      await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: draft.id, toolId: tool.id, principal: agent.principal, enabled: true });
    }
    let server = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    const invokeRegistered = async () => {
      const registry = createToolRegistry(env);
      await registerExternalMcpTools(registry, env, agent);
      return registry;
    };
    let registry = await invokeRegistered();
    expect((await registry.invoke(sum.gatewayName, { a: 2, b: 3 }, agent)).isError).not.toBe(true);
    expect((await registry.invoke(count.gatewayName, { a: 1, b: 1 }, agent)).isError).not.toBe(true);

    await discoverExternalMcpServer(env, server);
    server = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    expect(server.status).toBe("enabled");
    registry = await invokeRegistered();
    expect(registry.tools().map((tool) => tool.name)).toEqual(expect.arrayContaining([sum.gatewayName, count.gatewayName]));

    await reviewExternalMcpTool(env, server, sum.id, "approval_required", sum.schemaVersion);
    server = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    expect(server.status).toBe("enabled");
    registry = await invokeRegistered();
    expect(registry.tools().map((tool) => tool.name)).toContain(count.gatewayName);
    expect(registry.tools().map((tool) => tool.name)).not.toContain(sum.gatewayName);
    expect((await registry.invoke(count.gatewayName, { a: 1, b: 1 }, agent)).isError).not.toBe(true);

    const access = await listExternalMcpAccess(env, "org-a", draft.id);
    expect(access.find((grant) => grant.capabilityId === count.capabilityId)?.enabled).toBe(true);
    await setExternalMcpToolEnabled(env, server, sum.id, false, sum.schemaVersion);
    expect((await getExternalMcpServer(env, "org-a", owner.principal, draft.id))?.status).toBe("enabled");
    expect((await registry.invoke(count.gatewayName, { a: 1, b: 1 }, agent)).isError).not.toBe(true);

    fixture.tools = [{ ...remoteTools[0]!, description: "Changed schema metadata." }, { ...remoteTools[0]!, name: "count" }];
    expect((await registry.invoke(count.gatewayName, { a: 1, b: 1 }, agent)).isError).toBe(true);
    server = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    expect(server.status).toBe("enabled");
    const afterDrift = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools;
    expect(afterDrift.find((tool) => tool.remoteName === "sum")).toMatchObject({ enabled: false, effect: "unreviewed" });
    expect(afterDrift.find((tool) => tool.remoteName === "count")?.enabled).toBe(true);
    registry = await invokeRegistered();
    expect((await registry.invoke(count.gatewayName, { a: 1, b: 1 }, agent)).isError).not.toBe(true);

    await disableExternalMcpServer(env, server);
    expect((await getExternalMcpServer(env, "org-a", owner.principal, draft.id))?.status).toBe("disabled");
    expect((await registry.invoke(count.gatewayName, { a: 1, b: 1 }, agent)).isError).toBe(true);
  });

  it("rechecks read grants and capability state after a paused schema refresh", async () => {
    for (const revoke of [true, false]) {
      const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
      const { server, tool } = await discoveredServer(env, fixture.fetchMock);
      await reviewExternalMcpTool(env, server, tool.id, "read", tool.schemaVersion);
      const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
      await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
      await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
      const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
      fixture.holdToolLists();
      const attempt = registry.invoke(tool.gatewayName, { a: 2, b: 3 }, agent, { idempotencyKey: `paused-read-${revoke}` });
      await fixture.waitForToolList();
      if (revoke) {
        await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: false });
      } else {
        await setExternalMcpToolEnabled(env, (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!, tool.id, false, tool.schemaVersion);
      }
      fixture.releaseToolLists();
      expect((await attempt).isError).toBe(true);
      expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(0);
    }
  });

  it("queues unknown effects for exact owner approval, then dispatches only the frozen payload and settles its receipt", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const { server, tool } = await discoveredServer(env, fixture.fetchMock);
    await reviewExternalMcpTool(env, server, tool.id, "approval_required", tool.schemaVersion);
    const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
    await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
    const pendingResult = await registry.invoke(tool.gatewayName, { a: 10, b: 5 }, agent, { idempotencyKey: "fixture-write-1" });
    expect(pendingResult).toMatchObject({ _meta: { "com.shiba/invocation": { status: "pending_approval" } } });
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(0);
    const pending = (await listEmployeeActionApprovals(env, { orgId: "org-a", status: "pending" }))[0]!;
    expect(pending).toMatchObject({ employeeId: server.id, action: "sum", payload: { a: 10, b: 5 } });
    const approvalResponse = await api(env, `/${server.id}/approvals/${pending.approvalId}`, "POST", { approved: true });
    expect(approvalResponse?.status).toBe(200);
    expect(await approvalResponse!.json()).toMatchObject({ dispatch: { status: "succeeded" } });
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
    expect(await listCapabilityInvocations(env, { orgId: "org-a" })).toMatchObject([{ status: "succeeded", approvalId: pending.approvalId }]);
    const duplicate = await api(env, `/${server.id}/approvals/${pending.approvalId}`, "POST", { approved: true });
    expect(duplicate?.status).toBe(200);
    expect(await duplicate!.json()).toMatchObject({ dispatch: { status: "succeeded" } });
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
  });

  it("creates a fresh approval after an identical write succeeds while replaying the original operation", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const { server, tool } = await discoveredServer(env, fixture.fetchMock);
    await reviewExternalMcpTool(env, server, tool.id, "approval_required", tool.schemaVersion);
    const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
    await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
    const first = await registry.invoke(tool.gatewayName, { a: 4, b: 9 }, agent, { idempotencyKey: "same-operation" });
    const firstApproval = (first.structuredContent as { approvalId: string }).approvalId;
    const approved = await api(env, `/${server.id}/approvals/${firstApproval}`, "POST", { approved: true });
    expect(await approved!.json()).toMatchObject({ dispatch: { status: "succeeded" } });
    const replay = await registry.invoke(tool.gatewayName, { a: 4, b: 9 }, agent, { idempotencyKey: "same-operation" });
    expect(replay._meta).toMatchObject({ "com.shiba/invocation": { replayed: true, status: "succeeded" } });
    const second = await registry.invoke(tool.gatewayName, { a: 4, b: 9 }, agent, { idempotencyKey: "new-operation" });
    const secondApproval = (second.structuredContent as { approvalId: string }).approvalId;
    expect(secondApproval).not.toBe(firstApproval);
    expect((await listEmployeeActionApprovals(env, { orgId: "org-a", status: "pending" })).map((item) => item.approvalId)).toEqual([secondApproval]);
    expect(await listCapabilityInvocations(env, { orgId: "org-a" })).toMatchObject([
      { tool: tool.gatewayName, status: "pending_approval", approvalId: secondApproval },
      { tool: tool.gatewayName, status: "succeeded", approvalId: firstApproval },
    ]);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
  });

  it.each([true, false])("rejects an opposite approval decision without changing persisted state (first approve: %s)", async (approved) => {
    const { env, sqlite } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const { server, tool } = await discoveredServer(env, fixture.fetchMock);
    await reviewExternalMcpTool(env, server, tool.id, "approval_required", tool.schemaVersion);
    const reviewed = await getExternalMcpServer(env, "org-a", owner.principal, server.id);
    if (!reviewed) throw new Error("Fixture server missing");
    await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
    const pending = await registry.invoke(tool.gatewayName, { a: 3, b: 2 }, agent);
    const approvalId = (pending.structuredContent as { approvalId: string }).approvalId;
    const route = `/${server.id}/approvals/${approvalId}`;
    expect((await api(env, route, "POST", { approved }))?.status).toBe(200);
    const snapshot = () => ({
      approval: sqlite.prepare("SELECT * FROM employee_tool_approvals WHERE approval_id=?").get(approvalId),
      receipt: sqlite.prepare("SELECT * FROM capability_invocations WHERE approval_id=?").all(approvalId),
      uses: sqlite.prepare("SELECT * FROM external_mcp_approval_uses WHERE approval_id=?").all(approvalId),
      remoteCalls: fixture.calls.filter((method) => method === "tools/call").length,
    });
    const before = snapshot();
    expect((await api(env, route, "POST", { approved: !approved }))?.status).toBe(409);
    expect(snapshot()).toEqual(before);
    expect((await api(env, route, "POST", { approved }))?.status).toBe(200);
    expect(snapshot()).toEqual(before);
    expect(before.remoteCalls).toBe(approved ? 1 : 0);
  });

  it.each([true, false])("settles simultaneous opposite decisions according to the persisted winner only (first approve: %s)", async (firstDecision) => {
    const { env, sqlite } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const { server, tool } = await discoveredServer(env, fixture.fetchMock);
    await reviewExternalMcpTool(env, server, tool.id, "approval_required", tool.schemaVersion);
    const reviewed = await getExternalMcpServer(env, "org-a", owner.principal, server.id);
    if (!reviewed) throw new Error("Fixture server missing");
    await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
    const pending = await registry.invoke(tool.gatewayName, { a: 7, b: 2 }, agent);
    const approvalId = (pending.structuredContent as { approvalId: string }).approvalId;
    const route = `/${server.id}/approvals/${approvalId}`;
    const decisions = [firstDecision, !firstDecision];
    const responses = await Promise.all(decisions.map((approved) => api(env, route, "POST", { approved })));
    const saved = sqlite.prepare("SELECT status FROM employee_tool_approvals WHERE approval_id=?").get(approvalId) as { status: string };
    responses.forEach((response, index) => expect(response?.status).toBe(decisions[index] === (saved.status === "approved") ? 200 : 409));
    const receipts = await listCapabilityInvocations(env, { orgId: "org-a" });
    expect(receipts).toMatchObject([{ status: saved.status === "approved" ? "succeeded" : "denied", approvalId }]);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(saved.status === "approved" ? 1 : 0);
  });

  it("does not let a duplicate concurrent approval overwrite the in-flight receipt", async () => {
    for (const disableServer of [false, true]) {
      const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
      const { server, tool } = await discoveredServer(env, fixture.fetchMock);
      await reviewExternalMcpTool(env, server, tool.id, "approval_required", tool.schemaVersion);
      const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
      await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
      await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
      const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
      const pendingResult = await registry.invoke(tool.gatewayName, { a: 6, b: 2 }, agent);
      const approvalId = (pendingResult.structuredContent as { approvalId: string }).approvalId;
      fixture.holdToolCalls();
      const firstDispatch = api(env, `/${server.id}/approvals/${approvalId}`, "POST", { approved: true });
      await fixture.waitForToolCall();
      if (disableServer) {
        await disableExternalMcpServer(env, (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!);
      } else {
        fixture.failToolLists = true;
      }
      const listCallsBeforeDuplicate = fixture.calls.filter((method) => method === "tools/list").length;
      const duplicateResponse = await api(env, `/${server.id}/approvals/${approvalId}`, "POST", { approved: true });
      expect(await duplicateResponse!.json()).toMatchObject({ dispatch: { status: "in_progress" } });
      expect(await listCapabilityInvocations(env, { orgId: "org-a" })).toMatchObject([{ status: "approved", approvalId }]);
      expect(fixture.calls.filter((method) => method === "tools/list")).toHaveLength(listCallsBeforeDuplicate);
      expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
      fixture.releaseToolCalls();
      expect(await (await firstDispatch)!.json()).toMatchObject({ dispatch: { status: "succeeded" } });
      expect(await listCapabilityInvocations(env, { orgId: "org-a" })).toMatchObject([{ status: "succeeded", approvalId }]);
      expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
    }
  });

  it("rechecks owner approval and grants after paused write preflight before dispatch", async () => {
    for (const disableCapability of [true, false]) {
      const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
      const { server, tool } = await discoveredServer(env, fixture.fetchMock);
      await reviewExternalMcpTool(env, server, tool.id, "approval_required", tool.schemaVersion);
      const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
      await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
      await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
      const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
      const pending = await registry.invoke(tool.gatewayName, { a: 5, b: 2 }, agent);
      const approvalId = (pending.structuredContent as { approvalId: string }).approvalId;
      fixture.holdToolLists();
      const dispatch = api(env, `/${server.id}/approvals/${approvalId}`, "POST", { approved: true });
      await fixture.waitForToolList();
      if (disableCapability) {
        await setExternalMcpToolEnabled(env, (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!, tool.id, false, tool.schemaVersion);
      } else {
        await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: false });
      }
      fixture.releaseToolLists();
      expect(await (await dispatch)!.json()).toMatchObject({ dispatch: { status: "failed", errorCode: "approval_stale" } });
      expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(0);
      expect(await listCapabilityInvocations(env, { orgId: "org-a" })).toMatchObject([{ status: "failed", approvalId }]);
    }
  });

  it("fails closed on schema drift, disables grants after transport errors, and reports recovery on retry", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const { server, tool } = await discoveredServer(env, fixture.fetchMock);
    await reviewExternalMcpTool(env, server, tool.id, "read", tool.schemaVersion);
    const reviewed = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
    await setExternalMcpToolEnabled(env, reviewed, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
    fixture.tools = [{ ...remoteTools[0]!, description: "Changed after owner review." }];
    const drifted = await registry.invoke(tool.gatewayName, { a: 1, b: 1 }, agent);
    expect(drifted.isError).toBe(true);
    let latest = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
    expect(latest.status).toBe("discovered");
    expect((await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!.effect).toBe("unreviewed");
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(0);

    fixture.fail = true;
    await expect(discoverExternalMcpServer(env, latest)).rejects.toThrow("transport_unavailable");
    latest = (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!;
    expect(latest).toMatchObject({ status: "error", health: "error", lastErrorCode: "transport_unavailable" });
    fixture.fail = false;
    await discoverExternalMcpServer(env, latest);
    expect((await getExternalMcpServer(env, "org-a", owner.principal, server.id))?.health).toBe("healthy");
  });

  it("requires exact trusted HTTPS hostnames and rejects local/private/metadata targets", async () => {
    const { env } = environment();
    for (const value of ["http://mcp.example.com/mcp", "https://localhost/mcp", "https://127.0.0.1/mcp", "https://metadata.google.internal/mcp", "https://other.example.com/mcp"]) {
      expect(() => validateExternalMcpEndpoint(value, env)).toThrow();
    }
    expect(validateExternalMcpEndpoint(endpoint, env).href).toBe(endpoint);
  });

  it("does not resurrect a disconnected server when discovery is retried with the current row", async () => {
    const { env } = environment(); const fixture = mockMcp();
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    await discoverExternalMcpServer(env, draft);
    await disableExternalMcpServer(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!);
    const disconnected = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    await expect(discoverExternalMcpServer(env, disconnected)).rejects.toThrow("server_not_found");
    expect((await getExternalMcpServer(env, "org-a", owner.principal, draft.id))?.status).toBe("disabled");
    expect((await listExternalMcpServers(env, "org-a", owner.principal)).map((server) => server.id)).not.toContain(draft.id);
  });

  it("does not enable a tool on a disconnected server even when the server row looks current", async () => {
    const { env, sqlite } = environment(); const fixture = mockMcp();
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    await discoverExternalMcpServer(env, draft);
    const tool = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!;
    await reviewExternalMcpTool(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!, tool.id, "read", tool.schemaVersion);
    const healthy = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    sqlite.prepare("UPDATE external_mcp_servers SET status = 'disabled' WHERE id = ?").run(draft.id);
    await expect(setExternalMcpToolEnabled(env, healthy, tool.id, true, tool.schemaVersion)).rejects.toThrow("server_not_found");
    expect(sqlite.prepare("SELECT enabled FROM external_mcp_tools WHERE id = ?").get(tool.id)).toEqual({ enabled: 0 });
    expect((await getExternalMcpServer(env, "org-a", owner.principal, draft.id))?.status).toBe("disabled");
  });

  it("does not leave an enabled tool row when the server is disconnected before the enable lands", async () => {
    const { env, sqlite } = environment(); const fixture = mockMcp();
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    await discoverExternalMcpServer(env, draft);
    const tool = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!;
    await reviewExternalMcpTool(env, (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!, tool.id, "read", tool.schemaVersion);
    const healthy = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    await disableExternalMcpServer(env, healthy);
    await expect(setExternalMcpToolEnabled(env, healthy, tool.id, true, tool.schemaVersion)).rejects.toThrow("server_not_found");
    expect(sqlite.prepare("SELECT enabled FROM external_mcp_tools WHERE id = ?").get(tool.id)).toEqual({ enabled: 0 });
  });

  it("accepts the standard $schema dialect declaration but rejects unknown dialect values", async () => {
    const { env } = environment(); const fixture = mockMcp();
    fixture.tools = [{ name: "search", description: "Dialect-declaring fixture", inputSchema: {
      type: "object", $schema: "https://json-schema.org/draft/2020-12/schema", properties: { query: { type: "string" } }, required: ["query"],
    } }];
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    const result = await discoverExternalMcpServer(env, draft);
    expect(result.tools).toHaveLength(1);
    expect(result.tools[0]!.inputSchema).not.toHaveProperty("$schema");

    const { env: draft7Env } = environment(); const draft7 = mockMcp();
    draft7.tools = [{ name: "search", description: "zod-to-json-schema output", inputSchema: {
      type: "object", $schema: "http://json-schema.org/draft-07/schema#", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false,
    } }];
    vi.stubGlobal("fetch", draft7.fetchMock);
    expect((await discoverExternalMcpServer(draft7Env, await addServer(draft7Env))).tools).toHaveLength(1);
    vi.stubGlobal("fetch", fixture.fetchMock);

    const { env: hostileEnv } = environment(); const hostile = mockMcp();
    hostile.tools = [{ name: "search", description: "Unknown dialect", inputSchema: {
      type: "object", $schema: "https://attacker.example/schema", properties: { query: { type: "string" } }, required: ["query"],
    } }];
    vi.stubGlobal("fetch", hostile.fetchMock);
    const hostileDraft = await addServer(hostileEnv);
    await expect(discoverExternalMcpServer(hostileEnv, hostileDraft)).rejects.toThrow("schema_invalid");
  });

  it("enforces supported JSON Schema ranges and rejects unsupported assertion keywords", async () => {
    const { env } = environment(); const fixture = mockMcp();
    fixture.tools = [{ name: "bounded", description: "Validated range fixture", inputSchema: {
      type: "object", properties: { count: { type: "integer", minimum: 1, maximum: 3 }, label: { type: "string", minLength: 2, maxLength: 5 } },
      required: ["count", "label"], additionalProperties: false,
    } }];
    vi.stubGlobal("fetch", fixture.fetchMock);
    const draft = await addServer(env);
    await discoverExternalMcpServer(env, draft);
    const server = (await getExternalMcpServer(env, "org-a", owner.principal, draft.id))!;
    const tool = (await listExternalMcpServers(env, "org-a", owner.principal))[0]!.tools[0]!;
    await reviewExternalMcpTool(env, server, tool.id, "read", tool.schemaVersion);
    await setExternalMcpToolEnabled(env, (await getExternalMcpServer(env, "org-a", owner.principal, server.id))!, tool.id, true, tool.schemaVersion);
    await setExternalMcpAccess(env, { orgId: "org-a", ownerId: owner.principal, serverId: server.id, toolId: tool.id, principal: agent.principal, enabled: true });
    const registry = createToolRegistry(env); await registerExternalMcpTools(registry, env, agent);
    expect((await registry.invoke(tool.gatewayName, { count: 4, label: "ok" }, agent)).isError).toBe(true);
    expect((await registry.invoke(tool.gatewayName, { count: 2, label: "x" }, agent)).isError).toBe(true);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(0);
    expect((await registry.invoke(tool.gatewayName, { count: 3, label: "okay" }, agent)).isError).not.toBe(true);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);

    const { env: unsupportedEnv } = environment(); const unsupported = mockMcp();
    unsupported.tools = [{ name: "patterned", description: "Unsupported pattern", inputSchema: {
      type: "object", properties: { slug: { type: "string", pattern: "^[a-z]+$" } }, required: ["slug"], additionalProperties: false,
    } }];
    vi.stubGlobal("fetch", unsupported.fetchMock);
    const unsupportedDraft = await addServer(unsupportedEnv);
    await expect(discoverExternalMcpServer(unsupportedEnv, unsupportedDraft)).rejects.toThrow("schema_invalid");
    expect((await getExternalMcpServer(unsupportedEnv, "org-a", owner.principal, unsupportedDraft.id))?.health).toBe("error");
    expect(unsupported.calls.filter((method) => method === "tools/call")).toHaveLength(0);
  });

  it("bounds discovery, namespaces same-name tools across servers, and refuses stale health on enable", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const first = await discoveredServer(env, fixture.fetchMock);
    const secondServer = await createExternalMcpServer(env, { orgId: "org-a", ownerId: owner.principal, name: "Second fixture", endpoint, credentialRef: null });
    if (!secondServer) throw new Error("fixture registration failed");
    await discoverExternalMcpServer(env, secondServer);
    const tools = (await listExternalMcpServers(env, "org-a", owner.principal)).flatMap((server) => server?.tools ?? []);
    expect(tools.map((tool) => tool.gatewayName)).toHaveLength(2);
    expect(new Set(tools.map((tool) => tool.gatewayName)).size).toBe(2);
    expect(new Set(tools.map((tool) => tool.capabilityId)).size).toBe(2);

    await reviewExternalMcpTool(env, first.server, first.tool.id, "read", first.tool.schemaVersion);
    const stale = { ...first.server, lastCheckedAt: Date.now() - 6 * 60_000 };
    await expect(setExternalMcpToolEnabled(env, stale, first.tool.id, true, first.tool.schemaVersion)).rejects.toThrow("connection_health_stale");

    fixture.tools = Array.from({ length: 51 }, (_, index) => ({ ...remoteTools[0]!, name: `tool-${index}` }));
    const latest = (await getExternalMcpServer(env, "org-a", owner.principal, first.server.id))!;
    await expect(discoverExternalMcpServer(env, latest)).rejects.toThrow("schema_invalid");
    expect((await getExternalMcpServer(env, "org-a", owner.principal, first.server.id))?.health).toBe("error");
  });

  it("exposes owner-scoped draft, discovery, review, enable, grant and disable API operations", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const draftResponse = await api(env, "", "POST", { name: "Local fixture", transport: "streamable_http", url: endpoint, credentialRef: null });
    expect(draftResponse?.status).toBe(201);
    const draft = (await draftResponse!.json() as { server: { id: string; endpoint: string; credentialRef: string | null } }).server;
    expect(draft).toMatchObject({ endpoint, credentialRef: null });
    expect(JSON.stringify(draft)).not.toContain("secret");
    await expect(api(env, `/${draft.id}/discover`, "POST", {})).resolves.toBeTruthy();
    const toolsResponse = await api(env, `/${draft.id}/tools`);
    const listed = await toolsResponse!.json() as { tools: Array<{ id: string; schemaVersion: string }> };
    const tool = listed.tools[0]!;
    await api(env, `/${draft.id}/tools/${tool.id}/review`, "POST", { effect: "read", schemaVersion: tool.schemaVersion });
    await api(env, `/${draft.id}/tools/${tool.id}/enable`, "POST", { schemaVersion: tool.schemaVersion });
    const token = await createToken(env, agent.principal, ["mcp:external"]);
    const grant = await api(env, `/${draft.id}/tools/${tool.id}/grant`, "POST", { principal: agent.principal, enabled: true });
    expect(grant?.status).toBe(409); // token defaults to self-hosted; it cannot cross org-a's boundary.
    const owned = await api(env, "");
    const servers = await owned!.json() as { servers: Array<{ id: string; tools: Array<{ enabled: boolean }> }> };
    expect(servers.servers).toHaveLength(1);
    expect(servers.servers[0]?.tools[0]?.enabled).toBe(true);
    const noCrossOrgGrant = await api(env, `/${draft.id}/tools`);
    expect((await noCrossOrgGrant!.json() as { access: unknown[] }).access).toEqual([]);
    await api(env, `/${draft.id}`, "DELETE");
    const revoked = await api(env, `/${draft.id}/tools`);
    expect((await revoked!.json() as { access: Array<{ enabled: boolean }> }).access).toEqual([]);
    expect(token.token).toMatch(/^shb_/);
  });

  it("mints a default self-hosted token, grants it to an external MCP capability, then lists and calls that tool", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const selfHostedOwner = { ...owner, orgId: "self-hosted" };
    const created = await api(env, "", "POST", { name: "Self-hosted fixture", transport: "streamable_http", url: endpoint, credentialRef: null }, selfHostedOwner);
    expect(created?.status).toBe(201);
    const server = (await created!.json() as { server: { id: string } }).server;
    await api(env, `/${server.id}/discover`, "POST", {}, selfHostedOwner);
    const catalog = await api(env, `/${server.id}/tools`, "GET", undefined, selfHostedOwner);
    const tool = ((await catalog!.json() as { tools: Array<{ id: string; gatewayName: string; schemaVersion: string }> }).tools)[0]!;
    await api(env, `/${server.id}/tools/${tool.id}/review`, "POST", { effect: "read", schemaVersion: tool.schemaVersion }, selfHostedOwner);
    await api(env, `/${server.id}/tools/${tool.id}/enable`, "POST", { schemaVersion: tool.schemaVersion }, selfHostedOwner);

    const minted = await createToken(env, "normal-static-agent", ["mcp:external"]);
    expect(minted.record.orgId).toBeUndefined();
    expect(orgIdForRecord(minted.record)).toBe("self-hosted");
    const grant = await api(env, `/${server.id}/tools/${tool.id}/grant`, "POST", { principal: minted.record.principal, enabled: true }, selfHostedOwner);
    expect(grant?.status).toBe(200);

    const authenticated = await verifyToken(env, minted.token);
    expect(authenticated).not.toBeNull();
    const registry = createToolRegistry(env);
    await registerExternalMcpTools(registry, env, authenticated!);
    expect(visibleToolsForPrincipal(registry.tools(), authenticated).map((entry) => entry.name)).toContain(tool.gatewayName);
    const result = await registry.invoke(tool.gatewayName, { a: 7, b: 8 }, authenticated!);
    expect(result.isError).not.toBe(true);
    expect(fixture.calls.filter((method) => method === "tools/call")).toHaveLength(1);
  });
});

describe("workspace-visible external MCP servers", () => {
  const teammate = { ...owner, principal: "teammate@example.test" };
  const outsider = { ...owner, principal: "outsider@example.test", orgId: "org-b" };

  async function enabledServer(env: Env, visibility?: "private" | "workspace") {
    const created = await api(env, "", "POST", { name: "Team fixture", transport: "streamable_http", url: endpoint, credentialRef: null, ...(visibility ? { visibility } : {}) });
    const server = (await created!.json() as { server: { id: string; visibility: string } }).server;
    await api(env, `/${server.id}/discover`, "POST", {});
    const tool = ((await (await api(env, `/${server.id}/tools`))!.json()) as { tools: Array<{ id: string; schemaVersion: string }> }).tools[0]!;
    await api(env, `/${server.id}/tools/${tool.id}/review`, "POST", { effect: "read", schemaVersion: tool.schemaVersion });
    await api(env, `/${server.id}/tools/${tool.id}/enable`, "POST", { schemaVersion: tool.schemaVersion });
    return { server, tool };
  }
  const ids = async (response: Response | null) => ((await response!.json()) as { servers: Array<{ id: string; canManage: boolean }> }).servers;

  it("defaults a new server to workspace visibility and lets a teammate open what the list shows", async () => {
    const { env } = environment(); vi.stubGlobal("fetch", mockMcp().fetchMock);
    const { server, tool } = await enabledServer(env);
    expect(server.visibility).toBe("workspace");

    const listed = await ids(await api(env, "", "GET", undefined, teammate));
    expect(listed).toEqual([expect.objectContaining({ id: server.id, canManage: false })]);
    const opened = await api(env, `/${server.id}`, "GET", undefined, teammate);
    expect(opened?.status).toBe(200);
    const body = await opened!.json() as { server: Record<string, unknown> };
    expect(body.server).toMatchObject({ id: server.id, canManage: false, hasCredential: false });
    expect(body.server).not.toHaveProperty("credentialRef");
    const toolsResponse = await api(env, `/${server.id}/tools`, "GET", undefined, teammate);
    expect(toolsResponse?.status).toBe(200);
    expect(((await toolsResponse!.json()) as { tools: Array<{ id: string; enabled: boolean }> }).tools).toEqual([expect.objectContaining({ id: tool.id, enabled: true })]);
    expect(await ids(await api(env, ""))).toEqual([expect.objectContaining({ id: server.id, canManage: true })]);
  });

  it("never sends a teammate the endpoint or credential reference", async () => {
    const { env } = environment(); vi.stubGlobal("fetch", mockMcp().fetchMock);
    const created = await api(env, "", "POST", { name: "Credentialed", transport: "streamable_http", url: endpoint, credentialRef: "MCP_CREDENTIAL_TEAM_FIXTURE" });
    const server = (await created!.json() as { server: { id: string } }).server;
    const listed = JSON.stringify((await (await api(env, "", "GET", undefined, teammate))!.json() as { servers: unknown[] }).servers);
    const opened = await (await api(env, `/${server.id}`, "GET", undefined, teammate))!.text();
    const tools = await (await api(env, `/${server.id}/tools`, "GET", undefined, teammate))!.text();
    for (const body of [listed, opened, tools]) {
      expect(body).not.toContain("mcp.example.com");
      expect(body).not.toContain("MCP_CREDENTIAL_TEAM_FIXTURE");
      expect(body).not.toMatch(/"(endpoint|url|credentialRef|headers|authorization|token)"\s*:/i);
    }
    const teammateServer = (JSON.parse(opened) as { server: Record<string, unknown> }).server;
    expect(Object.keys(teammateServer).sort()).toEqual(["authMode", "canManage", "catalogId", "connectionLabel", "createdAt", "generation", "hasCredential",
      "health", "id", "lastCheckedAt", "lastErrorCode", "name", "orgId", "ownerId", "schemaVersion", "status", "transport", "updatedAt", "visibility"]);
    expect(teammateServer).toMatchObject({ canManage: false, hasCredential: true });
    const ownerView = (await (await api(env, `/${server.id}`))!.json() as { server: Record<string, unknown> }).server;
    expect(ownerView).toMatchObject({ canManage: true, endpoint, hasCredential: true });
    expect(ownerView).not.toHaveProperty("credentialRef");
  });

  it("shows a teammate only the grants held by their own principal", async () => {
    const { env } = environment(); vi.stubGlobal("fetch", mockMcp().fetchMock);
    const host = { ...owner, orgId: "self-hosted" }, mate = { ...teammate, orgId: "self-hosted" }, other = { ...teammate, principal: "third@example.test", orgId: "self-hosted" };
    const created = await api(env, "", "POST", { name: "Granted", transport: "streamable_http", url: endpoint, credentialRef: null }, host);
    const server = (await created!.json() as { server: { id: string } }).server;
    await api(env, `/${server.id}/discover`, "POST", {}, host);
    const tool = ((await (await api(env, `/${server.id}/tools`, "GET", undefined, host))!.json()) as { tools: Array<{ id: string; schemaVersion: string }> }).tools[0]!;
    await api(env, `/${server.id}/tools/${tool.id}/review`, "POST", { effect: "read", schemaVersion: tool.schemaVersion }, host);
    await api(env, `/${server.id}/tools/${tool.id}/enable`, "POST", { schemaVersion: tool.schemaVersion }, host);
    for (const principal of ["assistant-agent", mate.principal]) {
      await createToken(env, principal, ["mcp:external"]);
      expect((await api(env, `/${server.id}/tools/${tool.id}/grant`, "POST", { principal, enabled: true }, host))?.status).toBe(200);
    }
    const access = async (who: typeof host) => ((await (await api(env, `/${server.id}/tools`, "GET", undefined, who))!.json()) as { access: Array<{ principal: string }> }).access.map((grant) => grant.principal);
    expect(await access(host)).toEqual(["assistant-agent", mate.principal]);
    expect(await access(mate)).toEqual([mate.principal]);
    expect(await access(other)).toEqual([]);
  });

  it("keeps connection, review, grants, approvals and disable with the owner", async () => {
    const { env } = environment(); const fixture = mockMcp(); vi.stubGlobal("fetch", fixture.fetchMock);
    const { server, tool } = await enabledServer(env);
    const callsBefore = fixture.calls.length;
    const attempts: Array<[string, string, unknown?]> = [
      [`/${server.id}`, "PATCH", { name: "Renamed" }],
      [`/${server.id}`, "DELETE"],
      [`/${server.id}/revoke`, "POST", {}],
      [`/${server.id}/discover`, "POST", {}],
      [`/${server.id}/bearer`, "POST", { token: "teammate-token" }],
      [`/${server.id}/tools/${tool.id}/review`, "POST", { effect: "approval_required", schemaVersion: tool.schemaVersion }],
      [`/${server.id}/tools/${tool.id}/disable`, "POST", { schemaVersion: tool.schemaVersion }],
      [`/${server.id}/tools/${tool.id}/grant`, "POST", { principal: agent.principal, enabled: true }],
      [`/${server.id}/approvals`, "GET"],
      [`/${server.id}/approvals/missing`, "POST", { approved: true }],
    ];
    for (const [path, method, value] of attempts) {
      const denied = await api(env, path, method, value, teammate);
      expect([path, method, denied?.status]).toEqual([path, method, 403]);
      expect(await denied!.json()).toMatchObject({ error: "mcp_server_owner_only" });
    }
    expect(fixture.calls.length).toBe(callsBefore);
    expect(await getExternalMcpServer(env, "org-a", owner.principal, server.id)).toMatchObject({ name: "Team fixture", status: "enabled" });
    const after = ((await (await api(env, `/${server.id}/tools`))!.json()) as { tools: Array<{ effect: string; enabled: boolean }>; access: unknown[] });
    expect(after.tools[0]).toMatchObject({ effect: "read", enabled: true });
    expect(after.access).toEqual([]);
  });

  it("hides a private server from a teammate on both the list and the read", async () => {
    const { env } = environment(); vi.stubGlobal("fetch", mockMcp().fetchMock);
    const { server } = await enabledServer(env, "private");
    expect(await ids(await api(env, "", "GET", undefined, teammate))).toEqual([]);
    expect((await api(env, `/${server.id}`, "GET", undefined, teammate))?.status).toBe(404);
    expect((await api(env, `/${server.id}/tools`, "GET", undefined, teammate))?.status).toBe(404);
  });

  it("stops listing and opening a disabled workspace server for teammates while the owner still opens it", async () => {
    const { env } = environment(); vi.stubGlobal("fetch", mockMcp().fetchMock);
    const { server } = await enabledServer(env);
    await api(env, `/${server.id}`, "DELETE");
    expect(await ids(await api(env, "", "GET", undefined, teammate))).toEqual([]);
    expect((await api(env, `/${server.id}/tools`, "GET", undefined, teammate))?.status).toBe(404);
    expect((await api(env, `/${server.id}`))?.status).toBe(200);
  });

  it("denies a viewer from another workspace on the list, the read and every action", async () => {
    const { env } = environment(); vi.stubGlobal("fetch", mockMcp().fetchMock);
    const { server, tool } = await enabledServer(env);
    expect(await ids(await api(env, "", "GET", undefined, outsider))).toEqual([]);
    for (const [path, method, value] of [[`/${server.id}`, "GET"], [`/${server.id}/tools`, "GET"], [`/${server.id}/discover`, "POST", {}],
      [`/${server.id}/tools/${tool.id}/grant`, "POST", { principal: agent.principal, enabled: true }]] as Array<[string, string, unknown?]>) {
      expect((await api(env, path, method, value, outsider))?.status).toBe(404);
    }
  });
});
