/**
 * `/api/agent-builder/*`: suggested agents from a workspace's own repeated
 * work, replay tests on past cases, hiring in draft mode, edit capture, and
 * trusted mode (shadow enforcement only).
 *
 * Every write goes through Shiba's existing models: a hire is a normal custom
 * agent plus a routine, the routine starts disabled, and every run still
 * waits for a human approval.
 */
import {
  AGENT_BUILDER_LIMITS,
  type AgentProposal,
  editExampleInputSchema,
  proposalPatchSchema,
  replayOutputInputSchema,
  replayRatingInputSchema,
  TRUST_ENFORCEMENT,
  TRUST_RULES,
  type TrustableAction,
  trustGrantInputSchema,
  trustSettingsInputSchema,
} from "@shiba/shared";
import { automationsStub } from "../automations-stub.js";
import { createCustomAgent, getCustomAgentById, setCustomAgentArchived } from "../custom-agents-store.js";
import { countRecentOneTimeApprovals } from "../employee-tool-levels.js";
import type { Env } from "../env.js";
import { type ResolvedOrgAuth, resolveOrgForApiRequest } from "../org-request-auth.js";
import { d1LearningPort } from "../ports/learning/d1-adapter.js";
import { requireJsonContentType, requireSameOriginBrowserMutation, resolveUserId } from "../request-auth.js";
import { resolveRunStoreTarget } from "../runs-routes.js";
import { ownedWorkspaceRuns } from "../team-work-routes.js";
import { BuilderStore, builderId } from "./builder-store.js";
import { captureEdit } from "./edit-capture.js";
import { findPatterns } from "./pattern-cluster.js";
import { companyBrainEnabled } from "../brain/brain-ingest.js";
import { brainClaimEvents, learningTurnEvents, runEvents, runResultText, scanSince } from "./pattern-sources.js";
import { draftProposalFields } from "./proposal-draft.js";
import { proposalToAgent } from "./proposal-map.js";
import { allCasesRated, judgeReplay, pickReplayCases, replayTask } from "./replay.js";
import { applyTrustFallback } from "./trust-check.js";
import { ACTION_CAPABILITIES, evaluateActionTrust, evaluateRunTrust } from "./trust-score.js";
import { TrustStore } from "./trust-store.js";

const noStore = { "cache-control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });

interface Scope {
  auth: ResolvedOrgAuth;
  workspaceId: string;
  ownerId: string;
  admin: boolean;
}

function isAdmin(auth: ResolvedOrgAuth): boolean {
  if (auth.workspace) return auth.workspace.role !== "member";
  if (auth.principal) return auth.principal.scopes.includes("api:keys:admin");
  return true;
}

function stub(env: Env, workspaceId: string) {
  return automationsStub(env, env.SHIBA_SCOPED_DO === "1" ? workspaceId : undefined);
}

async function readBody(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}

/** Run a full scan for the caller: collect events, find patterns, draft up to 3 proposals. */
async function scan(request: Request, env: Env, scope: Scope, store: BuilderStore, now: number) {
  const since = scanSince(now);
  const target = await resolveRunStoreTarget(request, env, new URL(request.url));
  const runs = "error" in target ? [] : await ownedWorkspaceRuns(env, target.agentName, request.headers.get("X-Shiba-Workspace"));
  const db = env.AGENT_AUDIT;
  const events = [
    ...runEvents(runs, scope.ownerId, since),
    ...(await learningTurnEvents(db, scope.workspaceId, scope.ownerId, since).catch(() => [])),
  ];
  // Company brain claims join only while the brain is on, each through the brain's own access check.
  if (companyBrainEnabled(env)) events.push(...(await brainClaimEvents(env, scope.workspaceId, scope.ownerId, since).catch(() => [])));
  const candidates = findPatterns(events);
  const patterns = [];
  for (const candidate of candidates) {
    patterns.push({ pattern: await store.upsertPattern(scope.workspaceId, scope.ownerId, candidate, now), schedule: candidate.schedule });
  }
  await store.recordScan(scope.workspaceId, scope.ownerId, events.length, now);
  let drafted = 0;
  for (const { pattern, schedule } of patterns) {
    if (drafted >= AGENT_BUILDER_LIMITS.maxProposalsPerScan) break;
    if (pattern.status !== "open" || await store.proposalForPattern(pattern.id)) continue;
    const { fields } = await draftProposalFields(pattern, { ai: env.AI, ...(env.ORCHESTRATOR_MODEL ? { model: env.ORCHESTRATOR_MODEL } : {}) });
    const proposal: AgentProposal = {
      id: builderId("ap"),
      workspaceId: scope.workspaceId,
      patternId: pattern.id,
      ...fields,
      trigger: { kind: "schedule", ...schedule },
      estimate: { perWeek: pattern.perWeek, minutesEach: pattern.minutesEach, hoursPerWeek: pattern.hoursPerWeek, basis: pattern.basis },
      status: "proposed",
      createdAt: now,
      updatedAt: now,
    };
    if (await store.insertProposal(scope.ownerId, proposal)) {
      await store.setPatternStatus(pattern.id, "proposed", null, now);
      drafted += 1;
    }
  }
  return { eventCount: events.length, patternCount: patterns.length, drafted };
}

async function overview(scope: Scope, env: Env, store: BuilderStore, now: number) {
  const [patterns, proposals, lastScanAt, trustedMode] = await Promise.all([
    store.listPatterns(scope.workspaceId, scope.ownerId, now),
    store.listProposals(scope.workspaceId, scope.ownerId),
    store.lastScan(scope.workspaceId, scope.ownerId),
    new TrustStore(env.AGENT_AUDIT).trustedModeOn(scope.workspaceId),
  ]);
  return { patterns, proposals, lastScanAt, trustedMode, trustEnforcement: TRUST_ENFORCEMENT, admin: scope.admin };
}

/** Create the paused agent and routine a proposal maps to, once. */
async function ensurePausedAgent(env: Env, scope: Scope, store: BuilderStore, proposal: AgentProposal, now: number): Promise<AgentProposal | Response> {
  if (proposal.customAgentId && proposal.automationId) return proposal;
  const mapped = proposalToAgent(proposal);
  const agent = proposal.customAgentId
    ? await getCustomAgentById(env, scope.workspaceId, proposal.customAgentId)
    : await createCustomAgent(env, scope.workspaceId, mapped.slug, mapped.config);
  if (!agent) return json({ error: "agent_missing" }, 409);
  const response = await stub(env, scope.workspaceId).fetch(new Request("https://internal/api/automations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...mapped.routine, customAgentId: agent.id }),
  }));
  const body = await response.json().catch(() => ({})) as { automation?: { id?: string }; error?: string };
  if (!response.ok || !body.automation?.id) {
    await store.updateProposal(scope.ownerId, { ...proposal, customAgentId: agent.id, updatedAt: now }, proposal.status);
    return json({ error: "routine_create_failed", detail: body.error ?? `status ${response.status}` }, 502);
  }
  const next = { ...proposal, customAgentId: agent.id, automationId: body.automation.id, updatedAt: now };
  if (!(await store.updateProposal(scope.ownerId, next, proposal.status))) return json({ error: "proposal_changed" }, 409);
  return next;
}

async function startReplay(env: Env, scope: Scope, store: BuilderStore, proposal: AgentProposal, now: number): Promise<Response> {
  if (proposal.status !== "proposed" && proposal.status !== "testing") return json({ error: "proposal_not_testable" }, 409);
  const pattern = await store.getPattern(proposal.patternId, scope.workspaceId, scope.ownerId);
  if (!pattern) return json({ error: "pattern_missing" }, 409);
  const ready = await ensurePausedAgent(env, scope, store, proposal, now);
  if (ready instanceof Response) return ready;
  let cases = await store.listCases(ready.id);
  if (cases.length === 0) {
    for (const item of pickReplayCases(pattern, ready.id, now)) {
      const teamResult = item.sourceKind === "run" ? await runResultText(env.AGENT_AUDIT, item.sourceId) : null;
      await store.insertCase({ ...item, teamResult });
    }
    cases = await store.listCases(ready.id);
  }
  // One owner action approves the test; each run still mints its own dry-run approval.
  for (const item of cases.filter((entry) => entry.status === "pending")) {
    const response = await stub(env, scope.workspaceId).fetch(new Request(
      `https://internal/internal/automations/${encodeURIComponent(ready.automationId!)}/replay-run`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: replayTask(ready, item) }) },
    ));
    const body = await response.json().catch(() => ({})) as { approvalId?: string };
    await store.updateCase({
      ...item,
      approvalId: body.approvalId ?? null,
      status: response.ok ? "queued" : "skipped",
      updatedAt: now,
    });
  }
  const testing = { ...ready, status: "testing" as const, updatedAt: now };
  if (ready.status === "proposed") await store.updateProposal(scope.ownerId, testing, "proposed");
  return json({ proposal: ready.status === "proposed" ? testing : ready, cases: await store.listCases(ready.id) });
}

async function approve(env: Env, scope: Scope, store: BuilderStore, proposal: AgentProposal, now: number): Promise<Response> {
  if (!scope.admin) return json({ error: "admin_required" }, 403);
  if (proposal.status !== "tested" || !proposal.customAgentId || !proposal.automationId) return json({ error: "proposal_not_tested" }, 409);
  const response = await stub(env, scope.workspaceId).fetch(new Request(
    `https://internal/api/automations/${encodeURIComponent(proposal.automationId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      // Re-pin the reviewed agent version, then turn the routine on. Runs still need approval.
      body: JSON.stringify({ enabled: true, customAgentId: proposal.customAgentId, reviewCustomAgent: true }),
    },
  ));
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    return json({ error: "routine_enable_failed", detail: body.error ?? `status ${response.status}` }, 502);
  }
  const approved = { ...proposal, status: "approved" as const, updatedAt: now };
  if (!(await store.updateProposal(scope.ownerId, approved, "tested"))) return json({ error: "proposal_changed" }, 409);
  return json({ proposal: approved });
}

async function dismissProposal(env: Env, scope: Scope, store: BuilderStore, proposal: AgentProposal, now: number): Promise<Response> {
  if (proposal.status === "approved" || proposal.status === "dismissed") return json({ error: "proposal_closed" }, 409);
  if (proposal.automationId) {
    await stub(env, scope.workspaceId).fetch(new Request(`https://internal/api/automations/${encodeURIComponent(proposal.automationId)}`, { method: "DELETE" }))
      .catch(() => undefined);
  }
  if (proposal.customAgentId) await setCustomAgentArchived(env, scope.workspaceId, proposal.customAgentId, true).catch(() => undefined);
  const dismissed = { ...proposal, status: "dismissed" as const, updatedAt: now };
  if (!(await store.updateProposal(scope.ownerId, dismissed, proposal.status))) return json({ error: "proposal_changed" }, 409);
  await store.setPatternStatus(proposal.patternId, "dismissed", now + AGENT_BUILDER_LIMITS.dismissForMs, now);
  return json({ proposal: dismissed });
}

async function routineFor(env: Env, scope: Scope, automationId: string) {
  const response = await stub(env, scope.workspaceId).fetch(new Request(`https://internal/api/automations/${encodeURIComponent(automationId)}`));
  if (!response.ok) return null;
  const body = await response.json().catch(() => ({})) as {
    automation?: { id: string; customAgentPin?: { id: string; configSha256: string }; occurrences?: Array<{ status: string; updatedAt: number }> };
  };
  return body.automation ?? null;
}

/** Trust overview for one hired agent: grants, recent events and whether trust can be offered now. */
async function trustOverview(env: Env, scope: Scope, store: BuilderStore, employeeId: string, now: number): Promise<Response> {
  const trust = new TrustStore(env.AGENT_AUDIT);
  const proposal = (await store.listProposals(scope.workspaceId, scope.ownerId, ["approved"])).find((item) => item.customAgentId === employeeId);
  const routine = proposal?.automationId ? await routineFor(env, scope, proposal.automationId) : null;
  const edits = await store.listEdits(scope.workspaceId, employeeId, TRUST_RULES.recentRuns);
  const ratings = proposal ? (await store.listCases(proposal.id)).flatMap((item) => (item.rating ? [item.rating] : [])) : [];
  const inputs = { occurrences: routine?.occurrences ?? [], edits, replayRatings: ratings, now };
  const approvals = await countRecentOneTimeApprovals(env, { orgId: scope.workspaceId, employeeId, now }).catch(() => new Map<string, number>());
  const actionVerdicts = Object.fromEntries((Object.keys(ACTION_CAPABILITIES) as TrustableAction[]).map((action) => {
    const approvedActions = ACTION_CAPABILITIES[action].reduce((sum, id) => sum + (approvals.get(id) ?? 0), 0);
    return [action, evaluateActionTrust({ ...inputs, approvedActions })];
  }));
  return json({
    trustedMode: await trust.trustedModeOn(scope.workspaceId),
    enforcement: TRUST_ENFORCEMENT,
    automationId: routine?.id ?? null,
    runVerdict: evaluateRunTrust(inputs),
    actionVerdicts,
    grants: await trust.listGrants(scope.workspaceId, employeeId),
    events: await trust.listEvents(scope.workspaceId, employeeId, undefined, 50),
    edits: edits.map(({ before: _before, after: _after, ...rest }) => rest),
  });
}

async function grantTrust(request: Request, env: Env, scope: Scope, store: BuilderStore, employeeId: string, now: number): Promise<Response> {
  if (!scope.admin) return json({ error: "admin_required" }, 403);
  const trust = new TrustStore(env.AGENT_AUDIT);
  if (!(await trust.trustedModeOn(scope.workspaceId))) return json({ error: "trusted_mode_off" }, 409);
  const parsed = trustGrantInputSchema.safeParse(await readBody(request));
  if (!parsed.success) return json({ error: "invalid_grant", detail: parsed.error.issues[0]?.message }, 400);
  const proposal = (await store.listProposals(scope.workspaceId, scope.ownerId, ["approved"])).find((item) => item.customAgentId === employeeId);
  if (!proposal?.automationId) return json({ error: "agent_not_hired_by_builder" }, 404);
  const routine = await routineFor(env, scope, proposal.automationId);
  if (!routine?.customAgentPin) return json({ error: "routine_missing" }, 409);
  const edits = await store.listEdits(scope.workspaceId, employeeId, TRUST_RULES.recentRuns);
  const ratings = (await store.listCases(proposal.id)).flatMap((item) => (item.rating ? [item.rating] : []));
  const inputs = { occurrences: routine.occurrences ?? [], edits, replayRatings: ratings, now };
  let verdict = evaluateRunTrust(inputs);
  if (parsed.data.level === "trusted_actions" && parsed.data.scope) {
    const approvals = await countRecentOneTimeApprovals(env, { orgId: scope.workspaceId, employeeId, now }).catch(() => new Map<string, number>());
    const approvedActions = ACTION_CAPABILITIES[parsed.data.scope.action].reduce((sum, id) => sum + (approvals.get(id) ?? 0), 0);
    verdict = evaluateActionTrust({ ...inputs, approvedActions });
  }
  if (!verdict.eligible) return json({ error: "not_eligible", unmet: verdict.unmet }, 409);
  const grant = await trust.createGrant({
    workspaceId: scope.workspaceId,
    employeeId,
    automationId: routine.id,
    configSha256: routine.customAgentPin.configSha256,
    level: parsed.data.level,
    scope: parsed.data.scope ?? null,
    status: "offered",
    dailyCap: parsed.data.dailyCap ?? TRUST_RULES.defaultDailyCap,
  }, now);
  await trust.event({ grantId: grant.id, workspaceId: scope.workspaceId, employeeId, kind: "offered", actor: "trust:system", at: now });
  // The owner's own request is the yes: the offer becomes active in the same call.
  await trust.activate(grant, scope.ownerId, now);
  return json({ grant: await trust.getGrant(grant.id, scope.workspaceId) }, 201);
}

export async function handleAgentBuilder(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!/^\/api\/agent-builder(?:\/|$)/.test(url.pathname)) return null;
  const isRead = request.method === "GET";
  if (!isRead) {
    const csrf = requireSameOriginBrowserMutation(request);
    if (csrf) return csrf;
    const contentType = requireJsonContentType(request);
    if (contentType) return contentType;
  }
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (auth instanceof Response) return auth;
  if (auth.principal) return json({ error: "dashboard_session_required" }, 403);
  if (!env.AGENT_AUDIT) return json({ error: "storage_unavailable" }, 503);
  const ownerId = auth.workspace?.userId ?? (await resolveUserId(request, env));
  if (!ownerId) return json({ error: "authentication_required" }, 401);
  const scope: Scope = { auth, workspaceId: auth.orgId, ownerId, admin: isAdmin(auth) };
  const store = new BuilderStore(env.AGENT_AUDIT);
  const now = Date.now();
  const path = url.pathname.replace(/\/+$/, "");
  const decode = (raw: string) => {
    try { return decodeURIComponent(raw); } catch { return null; }
  };

  if (path === "/api/agent-builder") {
    if (!isRead) return json({ error: "method_not_allowed" }, 405);
    return json(await overview(scope, env, store, now));
  }
  if (path === "/api/agent-builder/scan") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const result = await scan(request, env, scope, store, now);
    return json({ ...result, ...(await overview(scope, env, store, now)) });
  }
  if (path === "/api/agent-builder/edits") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const parsed = editExampleInputSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: "invalid_edit" }, 400);
    if (!(await getCustomAgentById(env, scope.workspaceId, parsed.data.employeeId))) return json({ error: "agent_not_found" }, 404);
    const edit = await captureEdit({ store, learning: d1LearningPort(env.AGENT_AUDIT) }, scope, parsed.data, now);
    return json({ edit: { ...edit, before: undefined, after: undefined } }, 201);
  }
  if (path === "/api/agent-builder/trust/settings") {
    if (request.method !== "PUT") return json({ error: "method_not_allowed" }, 405);
    if (!scope.admin) return json({ error: "admin_required" }, 403);
    const parsed = trustSettingsInputSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: "invalid_settings" }, 400);
    await new TrustStore(env.AGENT_AUDIT).setTrustedMode(scope.workspaceId, parsed.data.trustedMode, scope.ownerId, now);
    return json({ trustedMode: parsed.data.trustedMode, enforcement: TRUST_ENFORCEMENT });
  }

  const patternMatch = /^\/api\/agent-builder\/patterns\/([^/]+)\/dismiss$/.exec(path);
  if (patternMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const id = decode(patternMatch[1]!);
    const pattern = id ? await store.getPattern(id, scope.workspaceId, scope.ownerId) : null;
    if (!pattern) return json({ error: "not_found" }, 404);
    await store.setPatternStatus(pattern.id, "dismissed", now + AGENT_BUILDER_LIMITS.dismissForMs, now);
    return json({ ok: true });
  }

  const proposalMatch = /^\/api\/agent-builder\/proposals\/([^/]+)(?:\/(test|approve|dismiss|cases))?$/.exec(path);
  if (proposalMatch) {
    const id = decode(proposalMatch[1]!);
    const proposal = id ? await store.getProposal(id, scope.workspaceId, scope.ownerId) : null;
    if (!proposal) return json({ error: "not_found" }, 404);
    const action = proposalMatch[2];
    if (!action) {
      if (isRead) return json({ proposal, cases: await store.listCases(proposal.id) });
      if (request.method !== "PATCH") return json({ error: "method_not_allowed" }, 405);
      if (proposal.status !== "proposed") return json({ error: "proposal_locked" }, 409);
      const parsed = proposalPatchSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "invalid_patch", detail: parsed.error.issues[0]?.message }, 400);
      const next = {
        ...proposal,
        ...(parsed.data.job ? { job: parsed.data.job } : {}),
        ...(parsed.data.trigger ? { trigger: parsed.data.trigger } : {}),
        ...(parsed.data.deliverables ? { deliverables: [...parsed.data.deliverables] } : {}),
        updatedAt: now,
      };
      if (!(await store.updateProposal(scope.ownerId, next, "proposed"))) return json({ error: "proposal_changed" }, 409);
      return json({ proposal: next });
    }
    if (action === "cases") {
      if (!isRead) return json({ error: "method_not_allowed" }, 405);
      return json({ cases: await store.listCases(proposal.id) });
    }
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (action === "test") return startReplay(env, scope, store, proposal, now);
    if (action === "approve") return approve(env, scope, store, proposal, now);
    return dismissProposal(env, scope, store, proposal, now);
  }

  const caseMatch = /^\/api\/agent-builder\/proposals\/([^/]+)\/cases\/([^/]+)\/(output|rate)$/.exec(path);
  if (caseMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const proposalId = decode(caseMatch[1]!);
    const caseId = decode(caseMatch[2]!);
    const proposal = proposalId ? await store.getProposal(proposalId, scope.workspaceId, scope.ownerId) : null;
    if (proposal?.status !== "testing") return json({ error: "not_found" }, 404);
    const cases = await store.listCases(proposal.id);
    const item = cases.find((entry) => entry.id === caseId);
    if (!item || item.status === "skipped") return json({ error: "not_found" }, 404);
    if (caseMatch[3] === "output") {
      const parsed = replayOutputInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "invalid_output" }, 400);
      const judge = item.teamResult ? await judgeReplay(env.AI, parsed.data.agentOutput, item.teamResult, env.ORCHESTRATOR_MODEL || undefined) : null;
      const next = { ...item, agentOutput: parsed.data.agentOutput, judge, status: "done" as const, updatedAt: now };
      await store.updateCase(next);
      return json({ case: next });
    }
    const parsed = replayRatingInputSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: "invalid_rating" }, 400);
    const next = { ...item, rating: parsed.data.rating, updatedAt: now };
    await store.updateCase(next);
    const updated = cases.map((entry) => (entry.id === next.id ? next : entry));
    let current = proposal;
    if (allCasesRated(updated)) {
      current = { ...proposal, status: "tested", updatedAt: now };
      await store.updateProposal(scope.ownerId, current, "testing");
    }
    return json({ case: next, proposal: current });
  }

  const trustEmployee = /^\/api\/agent-builder\/trust\/employees\/([^/]+)(?:\/(grants|draft-mode))?$/.exec(path);
  if (trustEmployee) {
    const employeeId = decode(trustEmployee[1]!);
    if (!employeeId || !(await getCustomAgentById(env, scope.workspaceId, employeeId))) return json({ error: "agent_not_found" }, 404);
    if (!trustEmployee[2]) {
      if (!isRead) return json({ error: "method_not_allowed" }, 405);
      return trustOverview(env, scope, store, employeeId, now);
    }
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (trustEmployee[2] === "grants") return grantTrust(request, env, scope, store, employeeId, now);
    if (!scope.admin) return json({ error: "admin_required" }, 403);
    // Return to draft mode: stop every grant of this agent at once.
    const trust = new TrustStore(env.AGENT_AUDIT);
    let stopped = 0;
    for (const grant of await trust.listGrants(scope.workspaceId, employeeId)) {
      if (await trust.stopGrant(grant, "owner_revoked", scope.ownerId, now)) stopped += 1;
    }
    return json({ stopped });
  }

  const grantMatch = /^\/api\/agent-builder\/trust\/grants\/([^/]+)\/(revoke|flag)$/.exec(path);
  if (grantMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const trust = new TrustStore(env.AGENT_AUDIT);
    const grantId = decode(grantMatch[1]!);
    const grant = grantId ? await trust.getGrant(grantId, scope.workspaceId) : null;
    if (!grant) return json({ error: "not_found" }, 404);
    if (grantMatch[2] === "revoke") {
      if (!scope.admin) return json({ error: "admin_required" }, 403);
      return json({ stopped: await trust.stopGrant(grant, "owner_revoked", scope.ownerId, now) });
    }
    // "This was wrong" on a trusted output: any member can stop that grant.
    const stopped = await applyTrustFallback(env.AGENT_AUDIT, { workspaceId: scope.workspaceId, employeeId: grant.employeeId },
      { kind: "owner_flagged", grantId: grant.id }, scope.ownerId, now);
    return json({ stopped });
  }

  return json({ error: "not_found" }, 404);
}
