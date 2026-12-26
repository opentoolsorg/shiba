/** Per-employee email routing control plane. Routing is off unless this module claims the address. */
import type { CustomAgentRecord } from "@shiba/shared";
import type { Env } from "./env.js";
import { claimEmployeeEmail, lookupEmployeeEmail, normalizeEmployeeEmailAddress, releaseEmployeeEmail, type EmailDirectoryEntry } from "./email-directory-do.js";
import { getCustomAgentById, updateCustomAgent } from "./custom-agents-store.js";
import { mailboxDirectoryStub, registeredMailbox } from "./mailbox-do.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCAL_PART_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const VERSION_CONFLICT = "Version conflict — reload and retry.";

export class EmployeeEmailError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function employeeEmailDomain(env: Env): string | null {
  const domain = env.EMPLOYEE_EMAIL_DOMAIN?.trim().toLowerCase().replace(/\.$/, "") ?? "";
  if (!domain) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) return null;
  return domain;
}

function normalizeSenders(input: unknown): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 50) throw new EmployeeEmailError("invalid_allowed_senders");
  const senders = input.map((value) => typeof value === "string" ? value.trim().toLowerCase() : "");
  if (senders.some((sender) => !EMAIL_RE.test(sender) || sender.length > 320) || new Set(senders).size !== senders.length) {
    throw new EmployeeEmailError("invalid_allowed_senders");
  }
  return senders;
}

function requireExpectedVersion(agent: CustomAgentRecord, expectedVersion?: number): void {
  if (expectedVersion !== undefined && agent.version !== expectedVersion) throw new Error(VERSION_CONFLICT);
}

async function registerEmployeeMailbox(env: Env, agent: CustomAgentRecord, address: string): Promise<void> {
  const response = await mailboxDirectoryStub(env).fetch(new Request("https://internal/internal/mailbox/mailboxes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address, label: agent.config.name, agent: null, source: "employee" }),
  }));
  if (!response.ok) throw new EmployeeEmailError("mailbox_registration_failed", 502);
}

export function employeeEmailConfigFor(entry: EmailDirectoryEntry | null, agent: CustomAgentRecord | null) {
  const routing = agent?.config.emailRouting;
  if (!entry || !agent || agent.archivedAt !== undefined || agent.deletedAt !== undefined || !routing?.enabled) return null;
  if (entry.orgId !== agent.orgId || entry.agentId !== agent.id) return null;
  if (normalizeEmployeeEmailAddress(routing.address) !== entry.address) return null;
  return { entry, agent, routing };
}

/** Resolve an enabled employee recipient, or null for both unknown and disabled states. */
export async function resolveEmployeeEmailRecipient(env: Env, address: string) {
  const domain = employeeEmailDomain(env);
  const normalized = normalizeEmployeeEmailAddress(address);
  if (!domain || !normalized || !normalized.endsWith(`@${domain}`)) return { inEmployeeDomain: false as const };
  const entry = await lookupEmployeeEmail(env, normalized);
  if (!entry) return { inEmployeeDomain: true as const, claim: null, recipient: null };
  const agent = await getCustomAgentById(env, entry.orgId, entry.agentId, { includeArchived: true });
  const valid = employeeEmailConfigFor(entry, agent);
  return { inEmployeeDomain: true as const, claim: entry, recipient: valid };
}

export async function enableEmployeeEmail(env: Env, agent: CustomAgentRecord, input: {
  localPart?: unknown;
  allowedSenders?: unknown;
  expectedVersion?: number;
}): Promise<CustomAgentRecord> {
  const domain = employeeEmailDomain(env);
  if (!domain) throw new EmployeeEmailError("employee_email_domain_unavailable", 503);
  if (!env.EmailDirectory) throw new EmployeeEmailError("email_directory_unavailable", 503);
  if (agent.orgId.startsWith("team:")) throw new EmployeeEmailError("team_employee_email_requires_trusted_intake", 409);
  const currentAgent = await getCustomAgentById(env, agent.orgId, agent.id);
  if (!currentAgent) throw new Error("Agent not found.");
  requireExpectedVersion(currentAgent, input.expectedVersion);
  agent = currentAgent;
  const existing = agent.config.emailRouting;
  const localPart = typeof input.localPart === "string" && input.localPart.trim()
    ? input.localPart.trim().toLowerCase()
    : existing?.address.split("@", 1)[0] ?? agent.slug;
  if (!LOCAL_PART_RE.test(localPart)) throw new EmployeeEmailError("invalid_email_local_part");
  const address = `${localPart}@${domain}`;
  const allowedSenders = normalizeSenders(input.allowedSenders ?? existing?.allowedSenders ?? []);

  const priorClaim = await lookupEmployeeEmail(env, address);
  const claimPreexisted = priorClaim?.orgId === agent.orgId && priorClaim.agentId === agent.id;
  // Claim before mutating the legacy mailbox registry. An operator-managed
  // mailbox is a hard conflict; an employee-provisioned row can safely be
  // reused by the employee that currently owns the routing claim.
  const claim = await claimEmployeeEmail(env, { address, orgId: agent.orgId, agentId: agent.id });
  const rollbackNewClaim = async () => {
    if (!claimPreexisted) await releaseEmployeeEmail(env, { address: claim.address, orgId: agent.orgId, agentId: agent.id }).catch(() => undefined);
  };
  let existingMailbox: Awaited<ReturnType<typeof registeredMailbox>>;
  try {
    existingMailbox = await registeredMailbox(env, address);
  } catch {
    await rollbackNewClaim();
    throw new EmployeeEmailError("mailbox_lookup_failed", 502);
  }
  if (existingMailbox && (existingMailbox.agent || existingMailbox.source !== "employee")) {
    await rollbackNewClaim();
    throw new EmployeeEmailError(existingMailbox.agent ? "mailbox_already_assigned" : "mailbox_already_registered", 409);
  }
  try {
    if (!existingMailbox) await registerEmployeeMailbox(env, agent, address);
    const updated = await updateCustomAgent(env, agent.orgId, agent.id, {
      ...agent.config,
      emailRouting: { enabled: true, address: claim.address, allowedSenders },
    }, agent.version, { keepTools: true });
    if (existing?.enabled && existing.address !== claim.address) {
      // The committed route is the live one. A transient old-claim cleanup
      // failure must not roll back the new claim; the stale row is already
      // undeliverable because it no longer matches the saved routing config.
      await releaseEmployeeEmail(env, { address: existing.address, orgId: agent.orgId, agentId: agent.id }).catch(() => undefined);
    }
    return updated;
  } catch (error) {
    await rollbackNewClaim();
    throw error;
  }
}

async function restoreStillActiveClaim(env: Env, agent: CustomAgentRecord, address: string): Promise<void> {
  const current = await getCustomAgentById(env, agent.orgId, agent.id, { includeArchived: true }).catch(() => null);
  const routing = current?.config.emailRouting;
  if (current && current.deletedAt === undefined && routing?.enabled && normalizeEmployeeEmailAddress(routing.address) === normalizeEmployeeEmailAddress(address)) {
    await claimEmployeeEmail(env, { address, orgId: agent.orgId, agentId: agent.id }).catch(() => undefined);
  }
}

export async function disableEmployeeEmail(env: Env, agent: CustomAgentRecord, expectedVersion?: number): Promise<CustomAgentRecord> {
  if (!agent.config.emailRouting) return agent;
  if (!env.EmailDirectory) throw new EmployeeEmailError("email_directory_unavailable", 503);
  const currentAgent = await getCustomAgentById(env, agent.orgId, agent.id);
  if (!currentAgent) throw new Error("Agent not found.");
  requireExpectedVersion(currentAgent, expectedVersion);
  agent = currentAgent;
  const routing = agent.config.emailRouting;
  if (!routing) return agent;
  // Fail closed first: the routing row disappears before the config write, so
  // a partial failure cannot leave mail deliverable to a disabled employee.
  await releaseEmployeeEmail(env, { address: routing.address, orgId: agent.orgId, agentId: agent.id });
  try {
    return await updateCustomAgent(env, agent.orgId, agent.id, {
      ...agent.config,
      emailRouting: { ...routing, enabled: false },
    }, agent.version, { keepTools: true });
  } catch (error) {
    // A racing unrelated profile update can win the D1 compare-and-swap after
    // the precheck. Restore the claim only if that winning config still keeps
    // this exact route enabled; never resurrect an intentionally disabled one.
    await restoreStillActiveClaim(env, agent, routing.address);
    throw error;
  }
}

/** Release routing before permanent deletion; restore it if deletion itself fails. */
export async function retireDeletedEmployeeEmail(env: Env, agent: CustomAgentRecord, deleteAgent: () => Promise<void>): Promise<void> {
  const routing = agent.config.emailRouting;
  if (!routing?.enabled || !env.EmailDirectory) {
    await deleteAgent();
    return;
  }
  await releaseEmployeeEmail(env, { address: routing.address, orgId: agent.orgId, agentId: agent.id });
  try {
    await deleteAgent();
  } catch (error) {
    await restoreStillActiveClaim(env, agent, routing.address);
    throw error;
  }
}
