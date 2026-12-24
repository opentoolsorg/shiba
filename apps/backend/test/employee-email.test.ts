import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { fakeSqlStorage } from "./fixtures/do-sql-storage.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import type { Env } from "../src/env.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { createCustomAgent, deleteCustomAgent, getCustomAgentById, updateCustomAgent } from "../src/custom-agents-store.js";
import { EmailDirectory, lookupEmployeeEmail } from "../src/email-directory-do.js";
import { disableEmployeeEmail, enableEmployeeEmail, resolveEmployeeEmailRecipient, retireDeletedEmployeeEmail } from "../src/employee-email.js";
import { resolveEmployeeRunToolContext } from "../src/employee-run-tools.js";
import { replaceEmployeeToolGrants } from "../src/employee-tool-store.js";
import { Mailbox } from "../src/mailbox-do.js";

function addMailboxDirectory(env: Env): void {
  const db = new DatabaseSync(":memory:");
  const ctx = {
    id: { name: "__directory__" },
    storage: fakeSqlStorage(db),
    blockConcurrencyWhile: async (fn: () => Promise<unknown>) => fn(),
    waitUntil: () => {},
  };
  const object = new Mailbox(ctx as unknown as DurableObjectState, env);
  const directory = { fetch: (request: Request) => object.fetch(request) };
  env.Mailbox = {
    idFromName: (name: string) => ({ name }),
    get: () => directory,
  } as unknown as DurableObjectNamespace;
}

function addEmailDirectory(env: Env): void {
  const db = new DatabaseSync(":memory:");
  const ctx = {
    id: { name: "__email_directory__" },
    storage: fakeSqlStorage(db),
    blockConcurrencyWhile: async (fn: () => Promise<unknown>) => fn(),
    waitUntil: () => {},
  };
  const object = new EmailDirectory(ctx as unknown as DurableObjectState, env);
  const directory = { fetch: (request: Request) => object.fetch(request) };
  env.EmailDirectory = {
    idFromName: (name: string) => ({ name }),
    get: () => directory,
  } as unknown as DurableObjectNamespace;
}

function harness() {
  const env = {
    AGENT_AUDIT: customAgentD1().database,
    EMPLOYEE_EMAIL_DOMAIN: "agents.example.com",
  } as unknown as Env;
  addMailboxDirectory(env);
  addEmailDirectory(env);
  return env;
}

describe("per-employee email routing", () => {
  it("enables exactly one claimed address and resolves only the matching current config", async () => {
    const env = harness();
    const agent = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Triage mail." });
    const updated = await enableEmployeeEmail(env, agent, {
      localPart: "scout",
      allowedSenders: ["owner@example.com"],
    });
    expect(updated.config.emailRouting).toEqual({
      enabled: true,
      address: "scout@agents.example.com",
      allowedSenders: ["owner@example.com"],
    });
    const resolved = await resolveEmployeeEmailRecipient(env, "scout@agents.example.com");
    expect(resolved.inEmployeeDomain).toBe(true);
    expect(resolved.inEmployeeDomain && resolved.recipient?.agent.id).toBe(agent.id);
  });

  it("treats unknown and newly disabled addresses as the same negative routing result", async () => {
    const env = harness();
    const agent = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Triage mail." });
    for (const address of ["unknown@agents.example.com", "disabled@agents.example.com"]) {
      expect((await resolveEmployeeEmailRecipient(env, address)).inEmployeeDomain && true).toBe(true);
    }
    const enabled = await enableEmployeeEmail(env, agent, { localPart: "disabled" });
    expect((await resolveEmployeeEmailRecipient(env, "disabled@agents.example.com")).recipient).not.toBeNull();
    await disableEmployeeEmail(env, enabled, enabled.version);
    const unknown = await resolveEmployeeEmailRecipient(env, "unknown@agents.example.com");
    const disabled = await resolveEmployeeEmailRecipient(env, "disabled@agents.example.com");
    expect(unknown.recipient).toBeNull();
    expect(disabled.recipient).toBeNull();
  });

  it("refuses a second employee's claim while the first address remains owned", async () => {
    const env = harness();
    const first = await createCustomAgent(env, "org-a", "first", { name: "First", instructions: "One." });
    const second = await createCustomAgent(env, "org-a", "second", { name: "Second", instructions: "Two." });
    await enableEmployeeEmail(env, first, { localPart: "shared" });
    await expect(enableEmployeeEmail(env, second, { localPart: "shared" })).rejects.toThrow("email_address_taken");
    const resolved = await resolveEmployeeEmailRecipient(env, "shared@agents.example.com");
    expect(resolved.inEmployeeDomain && resolved.recipient?.agent.id).toBe(first.id);
  });

  it("keeps an active claim when a stale disable request conflicts", async () => {
    const env = harness();
    const agent = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Triage mail." });
    const enabled = await enableEmployeeEmail(env, agent, { localPart: "scout" });
    await updateCustomAgent(env, "org-a", agent.id, { ...enabled.config, instructions: "Updated elsewhere." }, enabled.version);
    await expect(disableEmployeeEmail(env, enabled, enabled.version)).rejects.toThrow("Version conflict");
    const resolved = await resolveEmployeeEmailRecipient(env, "scout@agents.example.com");
    expect(resolved.inEmployeeDomain && resolved.recipient?.agent.id).toBe(agent.id);
  });

  it("releases a renamed address and permanent deletion releases the current address", async () => {
    const env = harness();
    const agent = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Triage mail." });
    const enabled = await enableEmployeeEmail(env, agent, { localPart: "scout" });
    const renamed = await enableEmployeeEmail(env, enabled, { localPart: "research", expectedVersion: enabled.version });
    expect(renamed.config.emailRouting?.address).toBe("research@agents.example.com");
    expect(await lookupEmployeeEmail(env, "scout@agents.example.com")).toBeNull();
    expect(await lookupEmployeeEmail(env, "research@agents.example.com")).toMatchObject({ agentId: agent.id });
    await retireDeletedEmployeeEmail(env, renamed, () => deleteCustomAgent(env, "org-a", agent.id));
    expect(await lookupEmployeeEmail(env, "research@agents.example.com")).toBeNull();
  });
  it("keeps the employee's tools when the email route turns email on and off", async () => {
    const env = harness();
    const tool = "mcp:shiba:run_status";
    const { id } = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Triage mail.", toolScopes: [tool] });
    await replaceEmployeeToolGrants(env, {
      orgId: "org-a", employeeId: id, employeeVersion: 1, actorId: "owner@example.com", role: "operator",
      capabilityIds: [tool], resourcesByCapability: { [tool]: ["run-1"] },
    });
    for (const [enabled, employeeVersion] of [[true, 2], [false, 3]] as const) {
      const response = await handleCustomAgents(new Request(`https://x/api/custom-agents/${id}/email`, {
        method: "PUT", headers: { "content-type": "application/json", origin: "https://x" }, body: JSON.stringify({ enabled }),
      }), env, { orgId: "org-a", principal: null });
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({ agent: { version: employeeVersion }, emailRouting: { enabled } });
      expect(await resolveEmployeeRunToolContext(env, id, "org-a", "owner@example.com")).toMatchObject({
        employeeVersion, allowed: [tool], resources: { [tool]: ["run-1"] },
      });
    }
  });

  it("does not bring back tools that someone removed while email was being turned on", async () => {
    const env = harness();
    const agent = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Triage mail.", toolScopes: ["mcp:shiba:run_status"] });
    const mailboxes = env.Mailbox.get(env.Mailbox.idFromName("directory"));
    let removed = false;
    env.Mailbox = { idFromName: (name: string) => ({ name }), get: () => ({ fetch: async (request: Request) => {
      if (!removed) {
        removed = true;
        await updateCustomAgent(env, "org-a", agent.id, { ...agent.config, toolScopes: [] }, 1);
      }
      return mailboxes.fetch(request);
    } }) } as unknown as DurableObjectNamespace;

    await expect(enableEmployeeEmail(env, agent, { localPart: "scout" })).rejects.toThrow("Version conflict");
    expect(await getCustomAgentById(env, "org-a", agent.id)).toMatchObject({ version: 2, config: { toolScopes: [] } });
    expect(await lookupEmployeeEmail(env, "scout@agents.example.com")).toBeNull();
  });
});
