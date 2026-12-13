import { normalizeHostedPagePath } from "@shiba/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TokenRecord } from "../src/agent-tokens.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { dispatchEmployeeToolForPrincipal, handleEmployeeTools } from "../src/employee-tool-routes.js";
import { replaceEmployeeToolGrants } from "../src/employee-tool-store.js";
import type { Env } from "../src/env.js";
import { ORCHESTRATOR_PRINCIPAL } from "../src/codemode-principal.js";
import { createToolRegistry } from "../src/mcp-gateway.js";
import { registerAllMcpTools } from "../src/mcp-tool-registration.js";
import { handleHostedPages } from "../src/pages/hosted-pages-routes.js";
import { openHostedPage, serveHostedPageFile, servePagesHost } from "../src/pages/hosted-pages-serve.js";
import {
  acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const OUTSIDER = "outsider@example.test";
const ORIGIN = "https://shiba.example.test";

const state = vi.hoisted(() => ({ userId: "owner@example.test" as string | null }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => state.userId !== null,
  resolveUserId: async () => state.userId,
}));

function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key: string, value: Uint8Array) { objects.set(key, value); return { key } as unknown as R2Object; },
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes ? { body: bytes, arrayBuffer: async () => bytes.buffer.slice(0) } as unknown as R2ObjectBody : null;
    },
    async delete(key: string) { objects.delete(key); },
  };
}

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

const SITE = [
  { path: "index.html", content: "<!doctype html><link rel=stylesheet href=css/site.css><h1>Revenue</h1>" },
  { path: "css/site.css", content: "h1{color:teal}" },
  { path: "data.json", content: "{\"total\":42}" },
];

async function fixture(overrides: Record<string, unknown> = {}) {
  const { database, sqlite } = customAgentD1();
  const bucket = memoryBucket();
  const env = {
    AGENT_AUDIT: database, FILES: bucket, DASHBOARD_APPROVERS: OWNER, WorkOrchestrator: {}, SHIBA_HOSTED_PAGES: "1", ...overrides,
  } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Finance" }, 1);
  const workspaceId = workspace.workspaceId;
  const invite = await createTeamWorkspaceInvitation(env, workspaceId, OWNER, { email: MEMBER, role: "member" }, 2);
  await acceptTeamWorkspaceInvitation(env, MEMBER, invite.token, 3);
  const api = async (method: string, path: string, body?: unknown, as: string | null = state.userId) => {
    const previous = state.userId;
    state.userId = as;
    try {
      return await handleHostedPages(new Request(`${ORIGIN}${path}`, {
        method,
        headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Shiba-Workspace": workspaceId },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }), env);
    } finally {
      state.userId = previous;
    }
  };
  type PageBody = { page: { pageId: string; latestVersion: number; publishedVersion: number | null; publicUrl: string | null;
    pendingRequest: { requestId: string; manifestSha256: string } | null } };
  const create = async (files: unknown = SITE, as = MEMBER) => {
    const response = await api("POST", "/api/pages", { title: "Revenue", files }, as);
    return { response, body: (await response?.clone().json()) as PageBody };
  };
  /** Opens a page as a signed-in member and returns the view-token path it redirects to. */
  const open = async (pageId: string, as: string | null, accept = "text/html") => {
    state.userId = as;
    return openHostedPage(new Request(`${ORIGIN}/p/${pageId}/`, { headers: { Accept: accept } }), env);
  };
  const serve = (path: string, init?: RequestInit) => serveHostedPageFile(new Request(`${ORIGIN}${path}`, init), env, { onPagesHost: false });
  return { env, sqlite, bucket, workspaceId, api, create, open, serve };
}

describe("hosted page paths", () => {
  it("rejects traversal, absolute, encoded and disallowed paths", () => {
    for (const bad of ["../index.html", "a/../index.html", "/index.html", "a\\b.html", "%2e%2e/x.html", ".env", "./a.html", "a/./b.html",
      "run.exe", "index.html.", "a//b.html", ""]) {
      expect(normalizeHostedPagePath(bad), bad).toBeNull();
    }
    expect(normalizeHostedPagePath("css/site.css")).toBe("css/site.css");
  });
});

describe("hosted pages", () => {
  beforeEach(() => { state.userId = OWNER; });

  it("is invisible while the flag is off", async () => {
    const f = await fixture({ SHIBA_HOSTED_PAGES: "0" });
    expect((await f.api("GET", "/api/pages"))?.status).toBe(404);
    expect((await f.serve(`/p/v/${"a".repeat(64)}/`))?.status).toBe(404);
  });

  it("enforces file count, size and entry limits", async () => {
    const f = await fixture();
    const many = Array.from({ length: 51 }, (_, index) => ({ path: index ? `f${index}.txt` : "index.html", content: "x" }));
    expect((await f.create(many)).response?.status).toBe(400);
    expect((await f.create([{ path: "index.html", content: "x".repeat(2 * 1024 * 1024 + 1) }])).response?.status).toBe(413);
    expect((await f.create([{ path: "about.html", content: "x" }])).response?.status).toBe(400);
    expect((await f.create([{ path: "../index.html", content: "x" }])).response?.status).toBe(400);
    expect(f.bucket.objects.size).toBe(0);
  });

  it("requires a signed-in member to open a private page", async () => {
    const f = await fixture();
    const { body } = await f.create();
    const pageId = body.page.pageId;

    const anonymousHtml = await f.open(pageId, null);
    expect(anonymousHtml?.status).toBe(302);
    expect(anonymousHtml?.headers.get("Location")).toBe(`${ORIGIN}/?next=${encodeURIComponent(`/p/${pageId}/`)}`);
    expect((await f.open(pageId, null, "application/json"))?.status).toBe(401);
    expect((await f.open(pageId, OUTSIDER))?.status).toBe(404);

    const opened = await f.open(pageId, MEMBER);
    expect(opened?.status).toBe(302);
    const location = new URL(String(opened?.headers.get("Location")));
    expect(location.pathname).toMatch(/^\/p\/v\/[a-f0-9]{64}\/$/);
    expect((await f.serve(location.pathname))?.status).toBe(200);

    // Removing the member stops their already-issued view token.
    f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(f.workspaceId, MEMBER);
    expect((await f.serve(location.pathname))?.status).toBe(404);
  });

  it("serves only manifest files, with sandbox and no-credential headers", async () => {
    const f = await fixture();
    const { body } = await f.create();
    const base = new URL(String((await f.open(body.page.pageId, MEMBER))?.headers.get("Location"))).pathname;

    const css = await f.serve(`${base}css/site.css`);
    expect(css?.status).toBe(200);
    expect(css?.headers.get("Content-Type")).toBe("text/css; charset=utf-8");
    const csp = String(css?.headers.get("Content-Security-Policy"));
    expect(csp).toContain("sandbox allow-scripts;");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain(`connect-src ${ORIGIN}${base};`);
    expect(css?.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(css?.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(css?.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(css?.headers.get("Set-Cookie")).toBeNull();

    for (const path of [`${base}%2e%2e/index.html`, `${base}css%2F..%2Findex.html`, `${base}missing.html`, `${base}..%5Cindex.html`]) {
      // URL parsing folds dot segments out of the token prefix, so these never reach a page file.
      expect((await f.serve(path))?.status ?? 404, path).toBe(404);
    }
    expect((await f.serve(`${base}index.html`, { method: "POST" }))?.status).toBe(405);
  });

  it("publishes a link only after an owner approves the exact manifest, and unpublishes it", async () => {
    const f = await fixture();
    const { body } = await f.create();
    const pageId = body.page.pageId;
    expect(body.page.publicUrl).toBeNull();

    const requested = (await required(await f.api("POST", `/api/pages/${pageId}/publish-requests`, { version: 1 }, MEMBER)).json()) as typeof body;
    const pending = required(requested.page.pendingRequest);
    expect(requested.page.publicUrl).toBeNull();
    const decision = (approved: boolean, digest = pending.manifestSha256) =>
      ({ approved, reviewed: true, expectedManifestSha256: digest });

    expect((await f.api("POST", `/api/pages/${pageId}/publish-requests/${pending.requestId}`, decision(true), MEMBER))?.status).toBe(403);
    expect((await f.api("POST", `/api/pages/${pageId}/publish-requests/${pending.requestId}`, decision(true, "0".repeat(64)), OWNER))?.status).toBe(409);
    const approved = await f.api("POST", `/api/pages/${pageId}/publish-requests/${pending.requestId}`, decision(true), OWNER);
    expect(approved?.status).toBe(200);
    const publicUrl = required(((await required(approved).json()) as typeof body).page.publicUrl);
    const link = new URL(publicUrl).pathname;

    state.userId = null;
    const shared = await f.serve(`${link}index.html`);
    expect(shared?.status).toBe(200);
    expect(shared?.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");

    expect((await f.api("POST", `/api/pages/${pageId}/unpublish`, {}, MEMBER))?.status).toBe(200);
    expect((await f.serve(`${link}index.html`))?.status).toBe(404);
  });

  it("stops public links when the workspace turns them off", async () => {
    const f = await fixture();
    const { body } = await f.create();
    const pageId = body.page.pageId;
    const requested = (await required(await f.api("POST", `/api/pages/${pageId}/publish-requests`, { version: 1 }, MEMBER)).json()) as typeof body;
    const pending = required(requested.page.pendingRequest);
    const approved = await f.api("POST", `/api/pages/${pageId}/publish-requests/${pending.requestId}`,
      { approved: true, reviewed: true, expectedManifestSha256: pending.manifestSha256 }, OWNER);
    const link = new URL(required(((await required(approved).json()) as typeof body).page.publicUrl)).pathname;

    f.sqlite.prepare(`INSERT INTO workspace_sharing_policy(tenant_id,workspace_id,public_links_allowed,guest_invites_allowed,members_can_share,default_resource_access,version,updated_at)
      VALUES('self-hosted',?,0,1,1,'view',1,1)`).run(f.workspaceId);
    expect((await f.serve(`${link}index.html`))?.status).toBe(404);
    expect((await f.api("POST", `/api/pages/${pageId}/publish-requests`, { version: 1 }, MEMBER))?.status).toBe(403);
  });

  it("keeps page files off the dashboard origin when a pages host is set", async () => {
    const f = await fixture({ PAGES_HOST: "pages.example.test", WORKER_HOSTNAME: "shiba.example.test" });
    const { body } = await f.create();
    const location = new URL(String((await f.open(body.page.pageId, MEMBER))?.headers.get("Location")));
    expect(location.host).toBe("pages.example.test");

    const onDashboard = await f.serve(`${location.pathname}index.html`);
    expect(onDashboard?.status).toBe(308);
    expect(onDashboard?.headers.get("Location")).toBe(`https://pages.example.test${location.pathname}index.html`);
    const onPagesHost = await servePagesHost(new Request(`${location.origin}${location.pathname}index.html`), f.env);
    expect(onPagesHost.status).toBe(200);
    expect(onPagesHost.headers.get("Content-Security-Policy")).toContain("frame-ancestors https://shiba.example.test");
    expect((await servePagesHost(new Request(`${location.origin}/api/pages`), f.env)).status).toBe(404);
  });
});

describe("publish_page employee tool", () => {
  beforeEach(() => { state.userId = OWNER; });

  async function toolFixture() {
    const f = await fixture();
    const orgId = `team:${f.workspaceId}`;
    const capabilities = ["mcp:shiba:publish_page"];
    const employee = await createCustomAgent(f.env, orgId, `reporter-${Math.random().toString(16).slice(2, 8)}`, {
      name: "Reporter", instructions: "Build reports", harness: "opencode", toolScopes: capabilities,
    });
    await replaceEmployeeToolGrants(f.env, {
      orgId, employeeId: employee.id, employeeVersion: employee.version, actorId: MEMBER, role: "member",
      capabilityIds: capabilities, resourcesByCapability: { "mcp:shiba:publish_page": ["workspace"] },
    });
    const principal: TokenRecord = { kind: "agent", principal: MEMBER, orgId, scopes: ["knowledge:write"], created: 1, revoked: false };
    const call = (args: Record<string, unknown>) => dispatchEmployeeToolForPrincipal(f.env, employee.id, principal, "publish_page", args);
    const decide = async (approvalId: string) => {
      state.userId = OWNER;
      return handleEmployeeTools(new Request(`https://x/api/employee-tools/approvals/${approvalId}`, {
        method: "POST",
        headers: { "content-type": "application/json", "CF-Access-Authenticated-User-Email": OWNER, "X-Shiba-Workspace": f.workspaceId },
        body: JSON.stringify({ employeeId: employee.id, approved: true }),
      }), f.env);
    };
    return { ...f, orgId, principal, call, decide };
  }

  it("asks first, then saves a private preview that is never public", async () => {
    const f = await toolFixture();
    const args = { title: "Weekly revenue", files: SITE };
    const pending = await f.call(args);
    expect(pending.status).toBe(202);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM hosted_pages").get()).toEqual({ n: 0 });

    const { approvalId } = (await pending.json()) as { approvalId: string };
    expect((await f.decide(approvalId))?.status).toBe(200);
    const saved = await f.call(args);
    expect(saved.status).toBe(200);
    const result = ((await saved.json()) as { result: { structuredContent: { pageId: string; visibility: string } } }).result.structuredContent;
    expect(result.visibility).toBe("private");
    expect(f.sqlite.prepare("SELECT published_version, share_token, created_by FROM hosted_pages WHERE page_id=?").get(result.pageId))
      .toEqual({ published_version: null, share_token: null, created_by: MEMBER });
    expect(f.sqlite.prepare("SELECT source FROM hosted_page_versions WHERE page_id=?").get(result.pageId)).toEqual({ source: "employee" });
  });

  it("refuses a direct registry call outside employee dispatch", async () => {
    const f = await toolFixture();
    const registry = createToolRegistry(f.env);
    registerAllMcpTools(registry, f.env);
    for (const principal of [ORCHESTRATOR_PRINCIPAL, f.principal]) {
      const result = await registry.invoke("publish_page", { title: "Direct", files: SITE }, principal);
      expect(result.isError).toBe(true);
    }
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM hosted_pages").get()).toEqual({ n: 0 });
  });
});
