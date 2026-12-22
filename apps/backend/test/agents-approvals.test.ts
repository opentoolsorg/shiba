import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@cloudflare/sandbox", () => ({
  ContainerProxy: class {},
  Sandbox: class {},
  proxyToSandbox: async () => null,
  getSandbox: () => ({ destroy: async () => {} }),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: async () => ({
    fetch: async () => new Response("{}", { status: 404 }),
  }),
  routeAgentRequest: async () => null,
}));
vi.mock("@cloudflare/think", () => ({
  Think: class {
    onStart() {}
    getTools() {
      return {};
    }
    onRequest() {
      return new Response(null, { status: 404 });
    }
  },
}));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: vi.fn() }) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("agents/mcp", () => ({
  createMcpHandler: () => ({
    fetch: async () => Response.json({ mcp: "served" }, { status: 200 }),
    notify: {},
  }),
}));

import worker from "../src/index.js";
import { handleMeta } from "../src/meta-routes.js";
import type { Env } from "../src/env.js";
import { TOKEN_PREFIX } from "../src/agent-tokens.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { SessionsSidebar } from "../../frontend/src/components/SessionsSidebar";
import { NeedsYouView } from "../../frontend/src/components/NeedsYouView";
import { buildNeedsYouItems } from "../../frontend/src/state/needs-you";

/** In-memory KV standing in for AGENT_TOKENS — stores JSON strings like the real binding. */
class FakeKV {
  readonly map = new Map<string, string>();
  constructor(records: Record<string, unknown> = {}) {
    for (const [key, record] of Object.entries(records)) {
      this.map.set(key, JSON.stringify(record));
    }
  }
  async get(key: string, opts?: { type?: string }) {
    const value = this.map.get(key);
    return value === undefined ? null : opts?.type === "json" ? JSON.parse(value) : value;
  }
  async put(key: string, value: string) {
    this.map.set(key, value);
  }
  async list(opts?: { prefix?: string; cursor?: string; limit?: number }) {
    const names = [...this.map.keys()]
      .filter((name) => name.startsWith(opts?.prefix ?? ""))
      .sort();
    return { keys: names.map((name) => ({ name })), list_complete: true, cursor: "", cacheStatus: null };
  }
}

const ctx = { waitUntil: (p: Promise<unknown>) => p } as unknown as ExecutionContext;

function envWithTokens(records: Record<string, unknown>): Env {
  return { AGENT_TOKENS: new FakeKV(records) } as unknown as Env;
}

describe("GET /api/agents", () => {
  it("returns the CLI catalog plus registered token principals with connection state", async () => {
    const env = envWithTokens({
      [`${TOKEN_PREFIX}a`]: {
        principal: "ci-bot",
        scopes: ["email:read", "memory:write"],
        created: 2000,
        revoked: false,
      },
      [`${TOKEN_PREFIX}b`]: {
        principal: "ci-bot",
        scopes: ["email:read"],
        created: 1000,
        revoked: true,
      },
      [`${TOKEN_PREFIX}c`]: {
        principal: "webhook",
        scopes: ["sandbox:exec"],
        created: 1500,
        revoked: true,
      },
    });
    const response = await worker.fetch(new Request("http://localhost/api/agents"), env, ctx);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      agents: Array<{ id: string }>;
      principals: Array<{ principal: string; scopes: string[]; created: number; live: boolean }>;
    };
    // The harness catalog is untouched — AgentsView consumes it unchanged.
    expect(body.agents.map((a) => a.id)).toContain("opencode");
    expect(body.principals).toEqual([
      { principal: "ci-bot", scopes: ["email:read", "memory:write"], created: 1000, live: true },
      { principal: "webhook", scopes: ["sandbox:exec"], created: 1500, live: false },
    ]);
  });

  it("scopes registered MCP principals to the verified selected workspace", async () => {
    const db = customAgentD1();
    const record = (principal: string, created: number, orgId?: string) => ({
      principal,
      scopes: ["mcp:external"],
      created,
      revoked: false,
      ...(orgId ? { orgId } : {}),
    });
    const env = {
      ...envWithTokens({
        [`${TOKEN_PREFIX}personal`]: record("personal-bot", 1000),
        [`${TOKEN_PREFIX}other`]: record("other-team-bot", 1200, "team:ws_other"),
      }),
      AGENT_AUDIT: db.database,
      REQUIRE_ACCESS: "1",
    } as Env;
    const workspace = await createTeamWorkspace(env, "owner@example.test", { name: "Org" });
    const kv = env.AGENT_TOKENS as unknown as FakeKV;
    kv.map.set(`${TOKEN_PREFIX}team`, JSON.stringify(record("team-bot", 1100, `team:${workspace.workspaceId}`)));
    kv.map.set(`${TOKEN_PREFIX}team-api`, JSON.stringify({ ...record("team-api-key", 1150, `team:${workspace.workspaceId}`), kind: "api_key" }));

    const personal = (await handleMeta(new Request("http://localhost/api/agents", {
      headers: { "CF-Access-Authenticated-User-Email": "owner@example.test" },
    }), env))!;
    expect(personal.status).toBe(200);
    expect((await personal.json() as { principals: Array<{ principal: string }> }).principals.map((item) => item.principal)).toEqual(["personal-bot"]);

    const team = (await handleMeta(new Request("http://localhost/api/agents", {
      headers: {
        "CF-Access-Authenticated-User-Email": "owner@example.test",
        "X-Shiba-Workspace": workspace.workspaceId,
      },
    }), env))!;
    expect(team.status).toBe(200);
    expect((await team.json() as { principals: Array<{ principal: string; created: number; live: boolean }> }).principals).toEqual([
      expect.objectContaining({ principal: "team-bot", created: 1100, live: true }),
    ]);

    const outsider = (await handleMeta(new Request("http://localhost/api/agents", {
      headers: {
        "CF-Access-Authenticated-User-Email": "outsider@example.test",
        "X-Shiba-Workspace": workspace.workspaceId,
      },
    }), env))!;
    expect(outsider.status).toBe(404);
  });

  it("degrades to an empty principal list when the token store is missing", async () => {
    const env = {} as Env;
    const response = await worker.fetch(new Request("http://localhost/api/agents"), env, ctx);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { agents: unknown[]; principals: unknown[] };
    expect(Array.isArray(body.agents)).toBe(true);
    expect(body.principals).toEqual([]);
  });
});

const noop = () => {};

describe("SessionsSidebar agents group", () => {
  const sidebarProps = {
    selectedId: "live",
    onSelect: noop,
    onNewTask: noop,
    connectionLabel: "Connected",
    connectionTone: "ok" as const,
  };

  it("renders an Employees group with principal, connection state, and scope summary", () => {
    const markup = renderToStaticMarkup(
      React.createElement(SessionsSidebar, {
        ...sidebarProps,
        sessions: [
          {
            id: "live",
            title: "Current session",
            repoName: "owner/repo",
            status: "live",
            updatedAt: Date.now(),
            live: true,
          },
        ],
        agents: [
          { principal: "ci-bot", scopes: ["email:read", "memory:write"], created: 1, live: true },
          { principal: "old-bot", scopes: ["sandbox:exec"], created: 2, live: false },
        ],
      }),
    );
    expect(markup).toContain('aria-label="Employees"');
    expect(markup).toContain("ci-bot");
    expect(markup).toContain("old-bot");
    expect(markup).toContain("email:read, memory:write");
    // Employees follow the session groups.
    expect(markup.indexOf('aria-label="Recent"')).toBeLessThan(
      markup.indexOf('aria-label="Employees"'),
    );
  });

  it("omits the Employees group when no principals are registered", () => {
    const markup = renderToStaticMarkup(
      React.createElement(SessionsSidebar, {
        ...sidebarProps,
        sessions: [],
        agents: [],
        selectedId: null,
      }),
    );
    expect(markup).not.toContain('aria-label="Employees"');
  });

  it("still renders the Employees group when the session list is empty", () => {
    const markup = renderToStaticMarkup(
      React.createElement(SessionsSidebar, {
        ...sidebarProps,
        sessions: [],
        agents: [
          { principal: "ci-bot", scopes: ["email:read"], created: 1, live: true },
        ],
        selectedId: null,
      }),
    );
    expect(markup).toContain("No recent tasks");
    expect(markup).toContain('aria-label="Employees"');
    expect(markup).toContain("ci-bot");
  });
});

describe("NeedsYouView unified pending list", () => {
  const renderList = (input: Partial<Parameters<typeof buildNeedsYouItems>[0]>, orchestratorName?: string) =>
    renderToStaticMarkup(
      React.createElement(NeedsYouView, {
        items: buildNeedsYouItems({
          toolApprovals: [],
          toolDecisions: {},
          storedApprovals: [],
          storedDecisions: {},
          tasks: [],
          sources: { requests: [], questions: [], problems: [] },
          ...input,
        }),
        onRefresh: noop,
        onOpenProblem: noop,
        onOpenTask: noop,
        onOpenRun: noop,
        approvals: {
          decisions: {},
          onDecide: noop,
          stored: {
            decisions: {},
            conflicts: {},
            receipts: {},
            decide: async () => ({ status: "ignored" as const }),
          },
          decided: [],
          orchestratorName,
        },
      }),
    );

  it("renders one pending list holding chat and stored approvals with agent names", () => {
    const markup = renderList(
      {
        toolApprovals: [
          {
            messageId: "m1",
            toolCallId: "tc1",
            approvalId: "apv-chat",
            tool: "delegate_coding_task",
            input: { task: "fix the build" },
          },
        ],
        storedApprovals: [
          {
            threadKey: "default",
            approvalId: "apv-email",
            repoUrl: "agent-a@shiba.dev",
            task: "Send email to alice@example.com: deploy?",
            status: "pending",
            createdAt: Date.now() - 60_000,
            kind: "email_send",
            payload: {
              mailbox: "agent-a@shiba.dev",
              to_addr: "alice@example.com",
              subject: "deploy?",
              body_text: "ok?",
            },
          },
          {
            threadKey: "slack:C123",
            approvalId: "apv-run",
            repoUrl: "https://github.com/o/r",
            task: "Fix lint",
            status: "pending",
            createdAt: Date.now() - 30_000,
            kind: "run",
            baseBranch: "main",
            publishPullRequest: true,
          },
        ],
      },
      "default",
    );
    // One merged group — not two separate sections.
    expect(markup).toContain("Waiting");
    expect(markup).not.toContain("Queued approvals");
    // Chat approval card: tool, args, the orchestrator name, and its actions.
    expect(markup).toContain("delegate_coding_task");
    expect(markup).toContain("fix the build");
    expect(markup).toContain("via default");
    // Stored cards: kind labels + agent line + frozen args.
    expect(markup).toContain("Email send");
    expect(markup).toContain("Actor");
    expect(markup).toContain("agent-a@shiba.dev");
    expect(markup).toContain("slack:C123");
    expect(markup).toContain("publishPullRequest");
    expect(markup.match(/Approve/g)?.length).toBeGreaterThanOrEqual(3);
    expect(markup).toContain("Reject");
  });

  it("falls back to the repoUrl mailbox when an email payload lacks mailbox", () => {
    const markup = renderList({
      storedApprovals: [
        {
          threadKey: "default",
          approvalId: "apv-del",
          repoUrl: "agent-b@shiba.dev",
          task: "Delete email eml-9",
          status: "pending",
          createdAt: Date.now(),
          kind: "email_delete",
          payload: { email_id: "eml-9" },
        },
      ],
    });
    expect(markup).toContain("Email delete");
    expect(markup).toContain("agent-b@shiba.dev");
  });
});
