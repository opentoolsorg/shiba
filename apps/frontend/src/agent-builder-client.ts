/**
 * Dashboard client for `/api/agent-builder`. It renders what the Worker
 * returns; every decision (eligibility, scope, approval) stays on the Worker.
 */
import type { AgentProposal, ReplayCase, ReplayRating, TrustEvent, TrustGrant, WorkPattern } from "@shiba/shared";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

export interface AgentBuilderOverview {
  patterns: WorkPattern[];
  proposals: AgentProposal[];
  lastScanAt: number | null;
  trustedMode: boolean;
  trustEnforcement: "shadow";
  admin: boolean;
}

export interface TrustVerdict {
  eligible: boolean;
  unmet: string[];
  stats: { approvedRuns: number; problemRuns: number; largeEdits: number; checkedRuns: number };
}

export interface TrustOverview {
  trustedMode: boolean;
  enforcement: "shadow";
  automationId: string | null;
  runVerdict: TrustVerdict;
  actionVerdicts: Record<string, TrustVerdict>;
  grants: TrustGrant[];
  events: TrustEvent[];
}

export class AgentBuilderError extends Error {
  constructor(message: string, public readonly status: number, public readonly unmet: string[] = []) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  admin_required: "Only a workspace owner or admin can do this.",
  trusted_mode_off: "Turn on trusted mode for this workspace first.",
  not_eligible: "This agent has not earned trust yet.",
  proposal_not_tested: "Rate every replay case before you hire this agent.",
  proposal_changed: "This suggestion changed. Reload and try again.",
  routine_create_failed: "Shiba could not create the paused routine.",
  routine_enable_failed: "Shiba could not turn on the routine.",
};

async function call<T>(path: string, workspaceId: string | undefined, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? "GET";
  const response = await fetch(`/api/agent-builder${path}`, {
    method,
    headers: { ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...teamWorkspaceHeaders(workspaceId) },
    ...(method === "GET" ? {} : { body: JSON.stringify(init.body ?? {}) }),
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof body.error === "string" ? body.error : "request_failed";
    const unmet = Array.isArray(body.unmet) ? body.unmet.filter((item): item is string => typeof item === "string") : [];
    throw new AgentBuilderError(MESSAGES[code] ?? `Request failed (${response.status}).`, response.status, unmet);
  }
  return body as T;
}

export const agentBuilder = {
  overview: (workspaceId?: string) => call<AgentBuilderOverview>("", workspaceId),
  scan: (workspaceId?: string) => call<AgentBuilderOverview & { drafted: number; eventCount: number }>("/scan", workspaceId, { method: "POST" }),
  dismissProposal: (id: string, workspaceId?: string) => call<{ proposal: AgentProposal }>(`/proposals/${encodeURIComponent(id)}/dismiss`, workspaceId, { method: "POST" }),
  test: (id: string, workspaceId?: string) => call<{ proposal: AgentProposal; cases: ReplayCase[] }>(`/proposals/${encodeURIComponent(id)}/test`, workspaceId, { method: "POST" }),
  cases: (id: string, workspaceId?: string) => call<{ cases: ReplayCase[] }>(`/proposals/${encodeURIComponent(id)}/cases`, workspaceId),
  output: (id: string, caseId: string, agentOutput: string, workspaceId?: string) =>
    call<{ case: ReplayCase }>(`/proposals/${encodeURIComponent(id)}/cases/${encodeURIComponent(caseId)}/output`, workspaceId, { method: "POST", body: { agentOutput } }),
  rate: (id: string, caseId: string, rating: ReplayRating, workspaceId?: string) =>
    call<{ case: ReplayCase; proposal: AgentProposal }>(`/proposals/${encodeURIComponent(id)}/cases/${encodeURIComponent(caseId)}/rate`, workspaceId, { method: "POST", body: { rating } }),
  approve: (id: string, workspaceId?: string) => call<{ proposal: AgentProposal }>(`/proposals/${encodeURIComponent(id)}/approve`, workspaceId, { method: "POST" }),
  setTrustedMode: (trustedMode: boolean, workspaceId?: string) => call<{ trustedMode: boolean }>("/trust/settings", workspaceId, { method: "PUT", body: { trustedMode } }),
  trust: (employeeId: string, workspaceId?: string) => call<TrustOverview>(`/trust/employees/${encodeURIComponent(employeeId)}`, workspaceId),
  grantRuns: (employeeId: string, workspaceId?: string) =>
    call<{ grant: TrustGrant }>(`/trust/employees/${encodeURIComponent(employeeId)}/grants`, workspaceId, { method: "POST", body: { level: "trusted_runs" } }),
  draftMode: (employeeId: string, workspaceId?: string) =>
    call<{ stopped: number }>(`/trust/employees/${encodeURIComponent(employeeId)}/draft-mode`, workspaceId, { method: "POST" }),
  revoke: (grantId: string, workspaceId?: string) => call<{ stopped: boolean }>(`/trust/grants/${encodeURIComponent(grantId)}/revoke`, workspaceId, { method: "POST" }),
  flag: (grantId: string, workspaceId?: string) => call<{ stopped: number }>(`/trust/grants/${encodeURIComponent(grantId)}/flag`, workspaceId, { method: "POST" }),
};

/** "0 9 * * 1" in UTC as plain words. Falls back to the cron text. */
export function scheduleLabel(cron: string, timezone: string): string {
  const [minute, hour, dom, , dow] = cron.split(" ");
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${timezone}`;
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  if (dow === "1-5" && dom === "*") return `Weekdays at ${time}`;
  if (dom === "*" && /^\d$/.test(dow ?? "")) return `Every ${days[Number(dow)]} at ${time}`;
  if (/^\d+$/.test(dom ?? "") && dow === "*") return `Day ${dom} of each month at ${time}`;
  return `${cron} (${timezone})`;
}
