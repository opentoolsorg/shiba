import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeCustomAgentSlug } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { createCustomAgent, getCustomAgentById, getCustomAgentBySlug } from "../src/custom-agents-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const authState = vi.hoisted(() => ({ dashboard: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => authState.dashboard),
  resolveUserId: vi.fn(async () => "owner@example.test"),
}));
vi.mock("../src/v1-auth.js", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/v1-auth.js")>(), authorizeV1Request: vi.fn(async () => null) }));

beforeEach(() => { authState.dashboard = true; });

const config = { name: "Scout", instructions: "Read before changing code.", harness: "opencode" };
const request = (path: string, method: string, body?: unknown) => new Request(`https://x/api/custom-agents${path}`, {
  method, headers: { "content-type": "application/json", origin: "https://x" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const collisionQuery = readFileSync(new URL("../scripts/employee-slug-collisions.sql", import.meta.url), "utf8");

function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const collisions = () => sqlite.prepare(collisionQuery).all();
  return { env, sqlite, collisions };
}

describe("an employee slug can never look like an employee id", () => {
  it("rejects a slug shaped like an employee id at create, including another employee's id", async () => {
    const { env, sqlite } = fixture();
    const target = await createCustomAgent(env, "self-hosted", "target", config);
    const before = sqlite.prepare("SELECT COUNT(*) AS n FROM org_custom_agents").get() as { n: number };
    for (const slug of [target.id, target.id.toUpperCase(), ` ${target.id} `, `-${target.id}-`, `cag-${"0".repeat(24)}`]) {
      const response = await handleCustomAgents(request("", "POST", { slug, config }), env);
      expect(response?.status, slug).toBe(400);
    }
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM org_custom_agents").get()).toEqual(before);
    await expect(createCustomAgent(env, "self-hosted", target.id, config)).rejects.toThrow("Invalid slug.");
  });

  it("still accepts slugs that only resemble the id shape", async () => {
    const { env } = fixture();
    for (const slug of ["cag-scout", `cag-${"a".repeat(23)}`, `cag-${"a".repeat(25)}`.slice(0, 29), `cag-${"g".repeat(24)}`, "cag", "agent-cag"]) {
      const response = await handleCustomAgents(request("", "POST", { slug, config }), env);
      expect(response?.status, slug).toBe(201);
    }
  });

  it("never resolves a slug lookup to an id-shaped value", async () => {
    const { env } = fixture();
    const target = await createCustomAgent(env, "self-hosted", "target", config);
    expect(await getCustomAgentBySlug(env, "self-hosted", target.id)).toBeNull();
    expect(sanitizeCustomAgentSlug(target.id)).toBeNull();
    expect(sanitizeCustomAgentSlug("my bot")).toBe("my-bot");
  });

  it("cannot be changed through an edit, so an existing slug stays as created", async () => {
    const { env } = fixture();
    const created = await createCustomAgent(env, "self-hosted", "scout", config);
    const other = await createCustomAgent(env, "self-hosted", "other", config);
    const response = await handleCustomAgents(request(`/${created.id}`, "PATCH", { slug: other.id, config: { ...config, name: "Renamed" }, expectedVersion: 1 }), env);
    expect(response?.status).toBe(200);
    expect(await getCustomAgentById(env, "self-hosted", created.id)).toMatchObject({ slug: "scout", version: 2, config: { name: "Renamed" } });
  });
});

describe("the read-only slug collision check", () => {
  it("finds nothing in data created through the store", async () => {
    const { env, collisions } = fixture();
    await createCustomAgent(env, "self-hosted", "scout", config);
    await createCustomAgent(env, "team:ws_a", "writer", config);
    expect(collisions()).toEqual([]);
  });

  it("reports a stored slug shaped like another employee's id, and one that matches no employee, without changing anything", async () => {
    const { env, sqlite, collisions } = fixture();
    const victim = await createCustomAgent(env, "self-hosted", "victim", config);
    const squatter = await createCustomAgent(env, "self-hosted", "squatter", config);
    const stray = await createCustomAgent(env, "team:ws_a", "stray", config);
    const otherOrg = await createCustomAgent(env, "team:ws_b", "other-org", config);
    sqlite.prepare("UPDATE org_custom_agents SET slug=? WHERE id=?").run(victim.id, squatter.id);
    sqlite.prepare("UPDATE org_custom_agents SET slug=?, archived_at=5 WHERE id=?").run(`cag-${"1".repeat(24)}`, stray.id);
    sqlite.prepare("UPDATE org_custom_agents SET slug=? WHERE id=?").run(victim.id, otherOrg.id);
    const snapshot = sqlite.prepare("SELECT id, org_id, slug FROM org_custom_agents ORDER BY id").all();
    expect(collisions()).toEqual([
      { orgId: "self-hosted", employeeId: squatter.id, slug: victim.id, collidesWithEmployeeId: victim.id, archivedAt: null, deletedAt: null },
      { orgId: "team:ws_a", employeeId: stray.id, slug: `cag-${"1".repeat(24)}`, collidesWithEmployeeId: null, archivedAt: 5, deletedAt: null },
      { orgId: "team:ws_b", employeeId: otherOrg.id, slug: victim.id, collidesWithEmployeeId: null, archivedAt: null, deletedAt: null },
    ].sort((a, b) => (a.orgId + a.employeeId).localeCompare(b.orgId + b.employeeId)));
    expect(sqlite.prepare("SELECT id, org_id, slug FROM org_custom_agents ORDER BY id").all()).toEqual(snapshot);
  });
});
