import { describe, expect, it, vi } from "vitest";
import { buildEmployeeDecisionData, parseEmployeeDecisionData } from "@shiba/shared";
import {
  chatEmployeeQueueExtras,
  chatEmployeeRosterText,
  isChatEmployeeRosterCommand,
  decideChatEmployeeToolApproval,
  notifyEmployeeToolApprovalInChat,
  resolveChatEmployeeFromText,
  stripChatEmployeeToken,
} from "../src/chat-employee.js";
import { queueChatRun } from "../src/chat-lane.js";
import { createCustomAgent, updateCustomAgent } from "../src/custom-agents-store.js";
import { replaceEmployeeToolGrants, requestEmployeeActionApproval } from "../src/employee-tool-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

describe("stripChatEmployeeToken", () => {
  it("removes bot:slug and returns the remainder", () => {
    expect(stripChatEmployeeToken("bot:marketing-bot draft the campaign")).toEqual({
      slug: "marketing-bot",
      remainder: "draft the campaign",
    });
  });
});

describe("chat employee roster", () => {
  it("recognizes roster commands and renders explicit routing syntax", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    await createCustomAgent(env, "self-hosted", "qa", { name: "QA", instructions: "Test carefully.", harness: "opencode" });
    expect(isChatEmployeeRosterCommand("employees")).toBe(true);
    expect(isChatEmployeeRosterCommand("roster")).toBe(true);
    expect(isChatEmployeeRosterCommand("employee:qa fix tests")).toBe(false);
    const roster = await chatEmployeeRosterText(env);
    expect(roster).toContain("QA (`employee:qa`)");
    expect(roster).toContain("Nothing runs before approval");
  });

  it("uses the team workspace roster when a workspace id is supplied", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    const workspaceId = "ws_bbbbbbbbbbbbbbbbbbbbbbbb";
    await createCustomAgent(env, `team:${workspaceId}`, "designer", { name: "Designer", instructions: "Design clearly.", harness: "opencode" });
    const roster = await chatEmployeeRosterText(env, workspaceId);
    expect(roster).toContain("employee:designer");
    expect(await chatEmployeeRosterText(env)).toBe("No employees are configured for this workspace yet. Create one in the dashboard, then route with `employee:<slug>`.");
  });
});

describe("resolveChatEmployeeFromText", () => {
  it("returns none when no token and no default", async () => {
    const { database } = customAgentD1();
    const result = await resolveChatEmployeeFromText({ AGENT_AUDIT: database }, "fix login");
    expect(result).toEqual({ kind: "none", taskText: "fix login" });
  });

  it("resolves a saved profile by slug", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    const agent = await createCustomAgent(env, "self-hosted", "research-bot", {
      name: "Research bot",
      instructions: "Research only.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/research",
    });
    const result = await resolveChatEmployeeFromText(env, `employee:${agent.slug} summarize findings`);
    expect(result).toMatchObject({
      kind: "ok",
      taskText: "summarize findings",
      orgId: "self-hosted",
      agent: { id: agent.id, slug: "research-bot" },
    });
  });
});

describe("chatEmployeeQueueExtras", () => {
  it("builds artifact-workspace queue fields when the profile has deliverables and no repo", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    const agent = await createCustomAgent(env, "self-hosted", "marketing-bot", {
      name: "Marketing bot",
      instructions: "Draft marketing assets.",
      harness: "opencode",
      expectedDeliverables: ["marketing/brief.md"],
    });
    const built = await chatEmployeeQueueExtras(env, agent, "self-hosted", "Write the launch brief", null);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.extras.executionTarget).toMatchObject({
      kind: "artifact-workspace",
      expectedDeliverables: ["marketing/brief.md"],
    });
    expect(built.extras.publishPullRequest).toBe(false);
    expect(built.task).toContain("Draft marketing assets.");
  });

  it("requires managed grants before queueing a policy-backed profile", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    const agent = await createCustomAgent(env, "self-hosted", "ops-bot", {
      name: "Ops bot",
      instructions: "Ops work.",
      harness: "opencode",
      toolScopes: ["mcp:shiba:run_status"],
    });
    const built = await chatEmployeeQueueExtras(
      env,
      agent,
      "self-hosted",
      "Check run",
      "https://github.com/example/repo",
    );
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error).toMatch(/tool policy/i);
  });
});

describe("queueChatRun employee wiring", () => {
  it("posts customAgentId and orgId to the orchestrator", async () => {
    const requests: Record<string, unknown>[] = [];
    const resolve = async () => ({
      fetch: async (request: Request) => {
        requests.push((await request.json()) as Record<string, unknown>);
        return Response.json({ approvalId: "appr-chat-employee" });
      },
    });
    const result = await queueChatRun(
      {} as never,
      {
        platform: "discord",
        threadKey: "discord:42",
        repoUrl: "https://github.com/example/repo",
        task: "Ship it",
        userId: "u1",
        orgId: "self-hosted",
        customAgentId: "cag-1",
        customAgentVersion: 2,
        employeeToolPolicyVersion: 2,
      },
      resolve,
    );
    expect(result).toMatchObject({ approvalId: "appr-chat-employee" });
    expect(requests[0]).toMatchObject({
      customAgentId: "cag-1",
      customAgentVersion: 2,
      employeeToolPolicyVersion: 2,
      orgId: "self-hosted",
      source: "discord",
    });
  });
});

describe("employee decision pointers", () => {
  it("round-trips emp-approve ids", () => {
    const id = "eap-a1b2c3d4e5f647a8b9c0d1e2f3a4b5c6";
    expect(parseEmployeeDecisionData(buildEmployeeDecisionData(true, id))).toEqual({
      approved: true,
      approvalId: id,
    });
    expect(parseEmployeeDecisionData(buildEmployeeDecisionData(false, id))).toEqual({ approved: false, approvalId: id });
    for (const invalid of ["", `${id}extra`, "a1b2c3d4-e5f6-47a8-b9c0-d1e2f3a4b5c6", "eap-not-hex"]) {
      expect(parseEmployeeDecisionData(buildEmployeeDecisionData(true, invalid))).toBeNull();
    }
  });
});

describe("notifyEmployeeToolApprovalInChat", () => {
  it.each([
    { label: "account-bound", accountId: "account-fixture", action: "send_email" },
    { label: "gmail_read", accountId: undefined, action: "gmail_read" },
    { label: "integrations.*", accountId: undefined, action: "integrations.execute" },
  ])("posts only dashboard Tool policy guidance for private $label approvals", async ({ accountId, action }) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).includes("conversations.info")
        ? Response.json({ ok: true, channel: { id: "C1", is_ext_shared: false } })
        : Response.json({ ok: true, channel: "C1", ts: "1758217392.000200" }),
    );
    try {
      await notifyEmployeeToolApprovalInChat({ SLACK_BOT_TOKEN: "fixture" } as import("../src/env.js").Env, {
        approvalId: "eap-fixture",
        employeeId: "employee-fixture",
        action,
        ...(accountId ? { accountId } : {}),
        payload: { messageIds: ["fixture-private-message"] },
        executionContextId: "slack:T1:C1:1758217392.000100",
        orgId: "self-hosted",
      });
      const posts = fetch.mock.calls.filter(([input]) => String(input).endsWith("/api/chat.postMessage"));
      expect(posts).toHaveLength(1);
      const body = JSON.parse(String(posts[0]?.[1]?.body));
      expect(body).toMatchObject({
        channel: "C1",
        thread_ts: "1758217392.000100",
        text: "A private employee tool call needs approval. The connected account owner can review it in the dashboard under What it may do.",
      });
      expect(body).not.toHaveProperty("blocks");
      expect(JSON.stringify(body)).not.toMatch(/fixture-private-message|eap-fixture|employee-fixture/);
    } finally {
      fetch.mockRestore();
    }
  });

  it.each([
    ["slack:T1:C1:1758217392.000100", "/api/chat.postMessage", { unfurl_links: false, unfurl_media: false }],
    ["discord:42", "/channels/42/messages", { flags: 4 }],
    ["telegram:42", "/sendMessage", { link_preview_options: { is_disabled: true } }],
  ])("shows the browser_open address in %s without a link preview, and marks a cut", async (executionContextId, endpoint, noPreview) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).includes("conversations.info")
        ? Response.json({ ok: true, channel: { id: "C1", is_ext_shared: false } })
        : Response.json({ ok: true, id: "1", channel: "C1", ts: "1758217392.000200", result: { message_id: 1 } }),
    );
    const card = async (url: string) => {
      fetch.mockClear();
      await notifyEmployeeToolApprovalInChat({ SLACK_BOT_TOKEN: "fixture", DISCORD_BOT_TOKEN: "fixture", TELEGRAM_BOT_TOKEN: "fixture" } as import("../src/env.js").Env, {
        approvalId: "eap-fixture",
        employeeId: "employee-fixture",
        action: "browser_open",
        payload: { a1: "", a2: "", a3: "", a4: "", a5: "", a6: "", a7: "", a8: "", url, profileId: "employee-fixture" },
        executionContextId,
        orgId: "self-hosted",
      });
      return JSON.parse(String(fetch.mock.calls.find(([input]) => String(input).endsWith(endpoint))?.[1]?.body)) as { content?: string; blocks?: Array<{ text?: { text: string } }> };
    };
    try {
      const url = `https://example.com/report?note=${"a".repeat(1400)}-end`;
      const whole = await card(url);
      expect(whole).toMatchObject(noPreview);
      expect(JSON.stringify(whole)).toContain(url);
      const cut = await card(`https://example.com/?${"&".repeat(4000)}-end`);
      expect(JSON.stringify(cut)).toMatch(/\d+ more char/);
      expect(cut.content?.length ?? 0).toBeLessThanOrEqual(2000);
      expect(cut.blocks?.[0]?.text?.text.length ?? 0).toBeLessThanOrEqual(3000);
    } finally {
      fetch.mockRestore();
    }
  });

  it("still posts the full approval card for a non-private approval", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).includes("conversations.info")
        ? Response.json({ ok: true, channel: { id: "C1", is_ext_shared: false } })
        : Response.json({ ok: true, channel: "C1", ts: "1758217392.000200" }),
    );
    try {
      await notifyEmployeeToolApprovalInChat({ SLACK_BOT_TOKEN: "fixture" } as import("../src/env.js").Env, {
        approvalId: "eap-fixture",
        employeeId: "employee-fixture",
        action: "send_email",
        payload: { subject: "Hi" },
        executionContextId: "slack:T1:C1:1758217392.000100",
        orgId: "self-hosted",
      });
      const posts = fetch.mock.calls.filter(([input]) => String(input).endsWith("/api/chat.postMessage"));
      expect(posts).toHaveLength(1);
      const body = JSON.parse(String(posts[0]?.[1]?.body));
      expect(Array.isArray(body.blocks)).toBe(true);
      expect(body.text).toContain("Employee action approval");
    } finally {
      fetch.mockRestore();
    }
  });
});

describe("decideChatEmployeeToolApproval", () => {
  it.each([
    { label: "account-bound", accountId: "account-fixture", action: "send_email" },
    { label: "gmail_read", accountId: undefined, action: "gmail_read" },
    { label: "integrations.*", accountId: undefined, action: "integrations.search_actions" },
  ])("refuses Slack decisions for private $label approvals and leaves them pending", async ({ accountId, action }) => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    const agent = await createCustomAgent(env, "self-hosted", "reader", {
      name: "Reader",
      instructions: "Read.",
      harness: "opencode",
    });
    const pending = await requestEmployeeActionApproval(env, {
      orgId: "self-hosted",
      employeeId: agent.id,
      employeeVersion: agent.version,
      actorId: "owner@example.test",
      connectionId: "conn-1",
      connectionGeneration: 1,
      capability: { kind: "mcp", id: `mcp:shiba:${action}` },
      action,
      ...(accountId ? { accountId } : {}),
      argumentDigest: "abc",
      payload: { messageIds: ["fixture-private-message"] },
      policyVersion: "employee-policy-current",
      expiresAt: Date.now() + 60_000,
      executionContextId: "slack:T1:C1:1758217392.000100",
    });
    for (const approved of [true, false]) {
      expect(await decideChatEmployeeToolApproval(env as import("../src/env.js").Env, {
        orgId: "self-hosted",
        threadKey: "slack:T1:C1:1758217392.000100",
        approvalId: pending.approvalId,
        approved,
        decidedBy: "slack:U1",
      })).toEqual({ ok: false, error: "Only the connected account owner can decide this approval in the dashboard under What it may do." });
    }
    expect(sqlite.prepare("SELECT status FROM employee_tool_approvals WHERE approval_id = ?").get(pending.approvalId)).toMatchObject({ status: "pending" });
  });

  it.each([true, false])("records a chat decision (%s) and refuses replay or reversal", async (approvedDecision) => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as const;
    const agent = await createCustomAgent(env, "self-hosted", "writer", {
      name: "Writer",
      instructions: "Write.",
      harness: "opencode",
    });
    const pending = await requestEmployeeActionApproval(env, {
      orgId: "self-hosted",
      employeeId: agent.id,
      employeeVersion: agent.version,
      actorId: "owner@example.test",
      connectionId: "conn-1",
      connectionGeneration: 1,
      capability: { kind: "mcp", id: "mcp:shiba:send_email" },
      action: "send_email",
      resourceId: "outbox",
      argumentDigest: "abc",
      payload: { mailbox: "outbox", subject: "Hi", body: "Draft" },
      policyVersion: "employee-policy-current",
      expiresAt: Date.now() + 60_000,
      executionContextId: "slack:T1:C1:1758217392.000100",
    });
    for (const threadKey of ["slack:T1:C2:1758217392.000100", "discord:42", "dashboard:owner"]) {
      expect(await decideChatEmployeeToolApproval(env as import("../src/env.js").Env, {
        orgId: "self-hosted",
        threadKey,
        approvalId: pending.approvalId,
        approved: true,
        decidedBy: "slack:U1",
      })).toMatchObject({ ok: false });
    }
    const decisionInput = {
      orgId: "self-hosted",
      approvalId: pending.approvalId,
      threadKey: "slack:T1:C1:1758217392.000100",
      approved: approvedDecision,
      decidedBy: "slack:U1",
    };
    const [approved, competing] = await Promise.all([
      decideChatEmployeeToolApproval(env as import("../src/env.js").Env, decisionInput),
      decideChatEmployeeToolApproval(env as import("../src/env.js").Env, { ...decisionInput, approved: !approvedDecision, decidedBy: "slack:U2" }),
    ]);
    expect(competing).toMatchObject({ ok: false });
    expect(approved).toEqual({ ok: true, status: approvedDecision ? "approved" : "denied" });
    for (const approved of [approvedDecision, !approvedDecision]) {
      expect(await decideChatEmployeeToolApproval(env as import("../src/env.js").Env, {
        orgId: "self-hosted",
        threadKey: "slack:T1:C1:1758217392.000100",
        approvalId: pending.approvalId,
        approved,
        decidedBy: "slack:U2",
      })).toMatchObject({ ok: false });
    }
  });
});


describe("employee approval chat ownership", () => {
  it.each([null, "dashboard:owner", "discord:43"])("refuses stored nonmatching context %s", async (executionContextId) => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as import("../src/env.js").Env;
    const agent = await createCustomAgent(env, "self-hosted", "writer", { name: "Writer", instructions: "Write.", harness: "opencode" });
    const pending = await requestEmployeeActionApproval(env, {
      orgId: "self-hosted", employeeId: agent.id, employeeVersion: agent.version,
      actorId: "owner@example.test", connectionId: "conn-1", connectionGeneration: 1,
      capability: { kind: "mcp", id: "mcp:shiba:send_email" }, action: "send_email",
      argumentDigest: "abc", payload: { subject: "Hi" }, policyVersion: "current",
      expiresAt: Date.now() + 60_000, ...(executionContextId ? { executionContextId } : {}),
    });
    expect(await decideChatEmployeeToolApproval(env, {
      orgId: "self-hosted", threadKey: "discord:42", approvalId: pending.approvalId,
      approved: true, decidedBy: "discord:42",
    })).toMatchObject({ ok: false });
    expect(sqlite.prepare("SELECT status FROM employee_tool_approvals WHERE approval_id = ?").get(pending.approvalId)).toMatchObject({ status: "pending" });
  });
});
