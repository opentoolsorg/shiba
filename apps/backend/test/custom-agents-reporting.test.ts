import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CustomAgentConfig } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import {
  createCustomAgent,
  deleteCustomAgent,
  getCustomAgentById,
  getCustomAgentVersion,
  listCustomAgents,
  setCustomAgentArchived,
  updateCustomAgent,
} from "../src/custom-agents-store.js";
import type { Env } from "../src/env.js";
import {
  listEmployeeAccess,
  resolveEmployeeAccess,
  setEmployeeAccess,
} from "../src/governance/employee-access.js";
import {
  acceptTeamWorkspaceInvitation,
  changeTeamWorkspaceMember,
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const owner = "owner@example.test";
const member = "member@example.test";
const config = { name: "Scout", instructions: "Read before changing code." };
const employeeManager = (agentId: string) => ({ kind: "agent" as const, agentId });
const humanManager = (userId: string) => ({ kind: "user" as const, userId });

async function setup() {
  const env = { AGENT_AUDIT: customAgentD1().database } as Env;
  const { workspaceId } = await createTeamWorkspace(env, owner, { name: "Engineering" });
  const orgId = `team:${workspaceId}`;
  const seed = (slug: string, reportsTo?: CustomAgentConfig["reportsTo"]) =>
    createCustomAgent(env, orgId, slug, { ...config, reportsTo });
  async function inviteMember() {
    const { token } = await createTeamWorkspaceInvitation(env, workspaceId, owner, {
      email: member,
      role: "member",
    });
    await acceptTeamWorkspaceInvitation(env, member, token);
  }
  async function request(
    method: string,
    path: string,
    body: unknown,
    options?: {
      workspace?: string | null;
      actor?: string | null;
    },
  ) {
    const workspace = options?.workspace === undefined ? workspaceId : options.workspace;
    const actor = options?.actor === undefined ? owner : options.actor;
    const response = await handleCustomAgents(
      new Request(`http://localhost/api/custom-agents${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost",
          ...(actor ? { "CF-Access-Authenticated-User-Email": actor } : {}),
          ...(workspace ? { "X-Shiba-Workspace": workspace } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
    if (!response) throw new Error("Employee route did not handle the request");
    return response;
  }
  return { env, orgId, workspaceId, inviteMember, seed, request };
}

describe("employee reporting lines", () => {
  it("accepts a same-workspace active employee on create and clears the line on update", async () => {
    const { env, orgId, request, seed } = await setup();
    const manager = await seed("manager");
    const reportsTo = employeeManager(manager.id);
    const created = await request("POST", "", { slug: "report", config: { ...config, reportsTo } });
    expect(created.status).toBe(201);
    const { agent } = (await created.json()) as {
      agent: { id: string; config: CustomAgentConfig };
    };
    expect(agent.config.reportsTo).toEqual(reportsTo);

    const cleared = await request("PATCH", `/${agent.id}`, { config, expectedVersion: 1 });
    expect(cleared.status).toBe(200);
    expect(await getCustomAgentById(env, orgId, agent.id)).toMatchObject({ version: 2, config });
    expect((await getCustomAgentById(env, orgId, agent.id))?.config).not.toHaveProperty(
      "reportsTo",
    );
  });

  it("rejects missing, foreign, archived, and deleted direct managers identically on create and update", async () => {
    const { env, orgId, seed, request } = await setup();
    const report = await seed("report");
    const archived = await seed("archived");
    const deleted = await seed("deleted");
    const { workspaceId: foreignWorkspace } = await createTeamWorkspace(env, member, {
      name: "Foreign",
    });
    const foreign = await createCustomAgent(env, `team:${foreignWorkspace}`, "foreign", config);
    await setCustomAgentArchived(env, orgId, archived.id, true);
    await deleteCustomAgent(env, orgId, deleted.id);

    const error = {
      ok: false,
      error: "Choose an active employee in this workspace as the reporting manager.",
    };
    for (const id of ["cag-missing", foreign.id, archived.id, deleted.id]) {
      const next = { ...config, reportsTo: employeeManager(id) };
      const created = await request("POST", "", { slug: "rejected", config: next });
      const updated = await request("PATCH", `/${report.id}`, { config: next });
      for (const response of [created, updated]) {
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual(error);
      }
    }
    expect((await listCustomAgents(env, orgId)).map(({ id }) => id)).toEqual([report.id]);
    expect((await getCustomAgentById(env, orgId, report.id))?.version).toBe(1);

    const foreignWrite = await request(
      "POST",
      "",
      { slug: "denied", config },
      { workspace: foreignWorkspace },
    );
    expect(foreignWrite.status).toBe(404);
  });

  it("rejects self, closing a cycle, and joining an existing legacy cycle", async () => {
    const { env, orgId, seed, request } = await setup();
    const first = await seed("first");
    const second = await seed("second", employeeManager(first.id));
    const third = await seed("third", employeeManager(second.id));
    const patchManager = (target: string) =>
      request("PATCH", `/${first.id}`, {
        config: { ...config, reportsTo: employeeManager(target) },
      });

    const self = await patchManager(first.id);
    expect(self.status).toBe(400);
    expect(await self.json()).toMatchObject({ error: expect.stringContaining("themselves") });
    const cycle = await patchManager(third.id);
    expect(cycle.status).toBe(400);
    expect(await cycle.json()).toMatchObject({ error: expect.stringContaining("cycle") });
    expect((await getCustomAgentById(env, orgId, first.id))?.version).toBe(1);

    await updateCustomAgent(env, orgId, first.id, {
      ...config,
      reportsTo: employeeManager(third.id),
    });
    const legacyCycle = await request("POST", "", {
      slug: "rejected",
      config: { ...config, reportsTo: employeeManager(first.id) },
    });
    expect(legacyCycle.status).toBe(400);
    expect(await legacyCycle.json()).toMatchObject({ error: expect.stringContaining("cycle") });
  });

  it("accepts eight employee links, including the new edge, and refuses a ninth", async () => {
    const { seed, request } = await setup();
    let head = await seed("top");
    for (let hop = 1; hop <= 7; hop++) {
      head = await seed(`hop-${hop}`, employeeManager(head.id));
    }
    const eight = await request("POST", "", {
      slug: "eight",
      config: { ...config, reportsTo: employeeManager(head.id) },
    });
    expect(eight.status).toBe(201);
    const { agent } = (await eight.json()) as { agent: { id: string } };
    const nine = await request("POST", "", {
      slug: "nine",
      config: { ...config, reportsTo: employeeManager(agent.id) },
    });
    expect(nine.status).toBe(400);
    expect(await nine.json()).toMatchObject({ error: expect.stringContaining("8 employee links") });
  });

  it("rejects one of two reciprocal reporting writes that both passed preflight", async () => {
    const { env, orgId, seed, request } = await setup();
    const first = await seed("first");
    const second = await seed("second");
    const commit = env.AGENT_AUDIT.batch.bind(env.AGENT_AUDIT);
    let release: (() => void) | undefined;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    let waiting = 0;
    env.AGENT_AUDIT.batch = async <T>(statements: D1PreparedStatement[]) => {
      if (++waiting === 2) release?.();
      await ready;
      return commit<T>(statements);
    };

    const [aToB, bToA] = await Promise.all([
      request("PATCH", `/${first.id}`, {
        config: { ...config, reportsTo: employeeManager(second.id) },
      }),
      request("PATCH", `/${second.id}`, {
        config: { ...config, reportsTo: employeeManager(first.id) },
      }),
    ]);
    expect([aToB.status, bToA.status].sort()).toEqual([200, 409]);
    const [winner, loser] = aToB.ok ? [first, second] : [second, first];
    expect(await getCustomAgentById(env, orgId, winner.id)).toMatchObject({
      version: 2,
      config: { reportsTo: employeeManager(loser.id) },
    });
    expect(await getCustomAgentById(env, orgId, loser.id)).toMatchObject({ version: 1, config });
    expect(await getCustomAgentVersion(env, orgId, loser.id, 2)).toBeNull();
  });

  it("does not create a profile or version if the manager is archived before commit", async () => {
    const { env, orgId, seed, request } = await setup();
    const manager = await seed("manager");
    const commit = env.AGENT_AUDIT.batch.bind(env.AGENT_AUDIT);
    env.AGENT_AUDIT.batch = async <T>(statements: D1PreparedStatement[]) => {
      await setCustomAgentArchived(env, orgId, manager.id, true);
      return commit<T>(statements);
    };
    const response = await request("POST", "", {
      slug: "report",
      config: { ...config, reportsTo: employeeManager(manager.id) },
    });
    expect(response.status).toBe(409);
    expect(await listCustomAgents(env, orgId)).toEqual([]);
    expect(
      await env.AGENT_AUDIT.prepare(
        "SELECT COUNT(*) AS count FROM org_custom_agent_versions WHERE org_id = ?",
      )
        .bind(orgId)
        .first(),
    ).toEqual({ count: 1 });
  });

  it("validates new human assignments against current workspace membership", async () => {
    const { env, orgId, workspaceId, inviteMember, request, seed } = await setup();
    const elsewhere = "elsewhere@example.test";
    await createTeamWorkspace(env, elsewhere, { name: "Elsewhere" });
    await inviteMember();
    const other = await seed("other");
    const reportsTo = humanManager(member);
    expect(
      (await request("POST", "", { slug: "human-manager", config: { ...config, reportsTo } }))
        .status,
    ).toBe(201);

    await changeTeamWorkspaceMember(env, workspaceId, owner, member, {
      remove: true,
      expectedVersion: 1,
    });
    for (const id of [member, elsewhere, "missing@example.test", "non-human"]) {
      const denied = await request("PATCH", `/${other.id}`, {
        config: { ...config, reportsTo: humanManager(id) },
      });
      expect(denied.status).toBe(400);
      expect(await denied.json()).toMatchObject({
        error: expect.stringContaining("active member"),
      });
    }
    expect((await getCustomAgentById(env, orgId, other.id))?.version).toBe(1);
  });

  it("allows only the identified caller as a personal human manager", async () => {
    const { request } = await setup();
    expect(
      (
        await request(
          "POST",
          "",
          {
            slug: "personal",
            config: { ...config, reportsTo: humanManager(owner) },
          },
          { workspace: null },
        )
      ).status,
    ).toBe(201);
    for (const [actor, target] of [
      [owner, member],
      [null, "default"],
    ] as const) {
      const denied = await request(
        "POST",
        "",
        {
          slug: "rejected",
          config: { ...config, reportsTo: humanManager(target) },
        },
        { workspace: null, actor },
      );
      expect(denied.status).toBe(400);
      expect(await denied.json()).toMatchObject({
        error: expect.stringContaining("only assign yourself"),
      });
    }
  });

  it.each([employeeManager("cag-missing"), humanManager("removed@example.test")])(
    "preserves an unchanged legacy $kind edge on unrelated edits, and permits repair or clearing",
    async (reportsTo) => {
      const { env, orgId, seed, request } = await setup();
      const report = await seed("legacy", reportsTo);
      const manager = await seed("active-manager");
      const firstRead = await request("GET", `/${report.id}`, undefined);
      expect(firstRead.status).toBe(200);
      expect(await firstRead.json()).toMatchObject({ agent: { config: { reportsTo } } });

      const unrelated = await request("PATCH", `/${report.id}`, {
        config: { ...config, name: "Renamed legacy report", reportsTo: { ...reportsTo } },
      });
      expect(unrelated.status).toBe(200);
      expect(await unrelated.json()).toMatchObject({
        agent: {
          version: 2,
          config: {
            name: "Renamed legacy report",
            reportsTo,
          },
        },
      });

      const repaired = employeeManager(manager.id);
      const repair = await request("PATCH", `/${report.id}`, {
        config: { ...config, reportsTo: repaired },
      });
      expect(repair.status).toBe(200);
      expect(await repair.json()).toMatchObject({
        agent: { version: 3, config: { reportsTo: repaired } },
      });
      await updateCustomAgent(env, orgId, report.id, { ...config, reportsTo });
      expect((await request("PATCH", `/${report.id}`, { config })).status).toBe(200);
      expect((await getCustomAgentById(env, orgId, report.id))?.config).not.toHaveProperty(
        "reportsTo",
      );
    },
  );

  it("does not inherit access from a human manager", async () => {
    const { env, workspaceId, inviteMember, seed, request } = await setup();
    const report = await seed("report");
    await inviteMember();
    await setEmployeeAccess(env, workspaceId, report.id, owner, {
      principalKind: "user",
      principalId: member,
      level: "view",
    });
    const before = await listEmployeeAccess(env, workspaceId, report.id);
    expect(await resolveEmployeeAccess(env, workspaceId, report.id, member)).toBe("view");
    expect(
      (
        await request("PATCH", `/${report.id}`, {
          config: { ...config, reportsTo: humanManager(member) },
        })
      ).status,
    ).toBe(200);
    expect(await listEmployeeAccess(env, workspaceId, report.id)).toEqual(before);
    expect(await resolveEmployeeAccess(env, workspaceId, report.id, member)).toBe("view");
  });

  it("keeps reporting lines out of backend authority and execution consumers", () => {
    const source = fileURLToPath(new URL("../src/", import.meta.url));
    const readers = readdirSync(source, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
      .filter((path) => /\breportsTo\b/.test(readFileSync(resolve(source, path), "utf8")))
      .sort();
    expect(readers).toEqual(["custom-agents-reporting.ts", "custom-agents-schema.ts"]);
  });
});
