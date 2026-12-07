import {
  listRunsInputSchema,
  queueRunInputSchema,
  runStatusInputSchema,
  type PendingApproval,
  type RunCommand,
  MAX_PENDING_APPROVALS,
} from "@shiba/shared";
import { MAX_APPROVED_TASK_CHARS } from "../task-limits.js";
import type { ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";

/**
 * Operation-layer contract for the room/coding orchestrator.
 *
 * The metadata is the single source used by the Durable Object router and by
 * MCP/tool exposure. `level` is the authority tier required before the action
 * may run; `effect` names the state-changing consequence; `callers` are the
 * surfaces that may reach it; `ceiling` is the hard bound enforced or owned by
 * the implementation; `affectedScope` marks the rare operation whose honest
 * blast radius is a run tree or the registry rather than one record. Exposure
 * never widens authority: MCP scope checks,
 * vouched-principal scoping, human approval, and the frozen-run invariants
 * remain in the handler path.
 */
export type OrchestratorOperationLevel = "read" | "operator" | "human-approval";
export type OrchestratorOperationEffect =
  | "read"
  | "approval-request"
  | "approval-decision"
  | "run-cancel"
  | "run-archive"
  | "run-clear";
export type OrchestratorOperationCaller = "ui" | "mcp" | "agent-tool";

export interface OrchestratorOperationCeiling {
  inputChars?: number;
  inputBytes?: number;
  outputItems?: number;
  pendingApprovals?: number;
  affectedRuns?: number;
  affectedRunTrees?: number;
  affectedApprovals?: number;
  affectedScope?: "run" | "run-tree" | "registry";
}

export interface OrchestratorOperationMcpExposure {
  name: string;
  scope: "sandbox:exec" | "runs:read";
  description: string;
  inputSchema: ZodRawShapeCompat;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
}

export interface OrchestratorOperationDefinition {
  id: string;
  version: 1;
  level: OrchestratorOperationLevel;
  effect: OrchestratorOperationEffect;
  callers: readonly OrchestratorOperationCaller[];
  ceiling: OrchestratorOperationCeiling;
  http: { method: "GET" | "POST" | "DELETE"; path: string };
  mcp?: OrchestratorOperationMcpExposure;
}

export const RUN_LIST_HARD_LIMIT = 500;

export const ORCHESTRATOR_OPERATIONS: readonly OrchestratorOperationDefinition[] = [
  {
    id: "run.queue",
    version: 1,
    level: "human-approval",
    effect: "approval-request",
    callers: ["ui", "mcp", "agent-tool"],
    ceiling: { inputChars: MAX_APPROVED_TASK_CHARS, pendingApprovals: MAX_PENDING_APPROVALS, affectedApprovals: 1 },
    http: { method: "POST", path: "/api/runs" },
    mcp: {
      name: "queue_run",
      scope: "sandbox:exec",
      description: "Queue a coding task on a GitHub repo as a pending approval. Never starts a run: a human approves it in the dashboard or Slack, then it runs with the requested or default harness and model.",
      inputSchema: queueRunInputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
  },
  {
    id: "run.list",
    version: 1,
    level: "read",
    effect: "read",
    callers: ["ui", "mcp", "agent-tool"],
    ceiling: { outputItems: RUN_LIST_HARD_LIMIT },
    http: { method: "GET", path: "/api/runs" },
    mcp: {
      name: "list_runs",
      scope: "runs:read",
      description: "List run records, newest first (default 20).",
      inputSchema: listRunsInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
  },
  {
    id: "run.clear",
    version: 1,
    level: "operator",
    effect: "run-clear",
    callers: ["ui"],
    ceiling: { outputItems: 0, affectedScope: "registry" },
    http: { method: "DELETE", path: "/api/runs" },
  },
  {
    id: "run.read",
    version: 1,
    level: "read",
    effect: "read",
    callers: ["ui", "mcp", "agent-tool"],
    ceiling: { outputItems: 1 },
    http: { method: "GET", path: "/api/runs/:runId" },
    mcp: {
      name: "run_status",
      scope: "runs:read",
      description: "Fetch one run record (status, result, pull request) by runId.",
      inputSchema: runStatusInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
  },
  {
    id: "run.cancel",
    version: 1,
    level: "operator",
    effect: "run-cancel",
    callers: ["ui", "mcp", "agent-tool"],
    ceiling: { affectedRunTrees: 1, affectedScope: "run-tree", outputItems: 1 },
    http: { method: "DELETE", path: "/api/runs/:runId" },
    mcp: {
      name: "cancel_run",
      scope: "sandbox:exec",
      description: "Cancel one visible run by runId. Agent principals can cancel only runs they queued; cancellation never bypasses the original approval fence. Returns an acknowledgement only, not run detail.",
      inputSchema: runStatusInputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
  },
  {
    id: "run.archive",
    version: 1,
    level: "operator",
    effect: "run-archive",
    callers: ["ui", "mcp", "agent-tool"],
    ceiling: { affectedRuns: 1, outputItems: 1 },
    http: { method: "POST", path: "/api/runs/:runId/archive" },
    mcp: {
      name: "archive_run",
      scope: "sandbox:exec",
      description: "Archive one visible retained run by runId. Agent principals can archive only terminal runs they queued. Returns an acknowledgement only, not run detail.",
      inputSchema: runStatusInputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
  },
  {
    id: "approval.list",
    version: 1,
    level: "read",
    effect: "read",
    callers: ["ui", "mcp", "agent-tool"],
    ceiling: { outputItems: MAX_PENDING_APPROVALS * 2 },
    http: { method: "GET", path: "/api/approvals" },
    mcp: {
      name: "list_approvals",
      scope: "runs:read",
      description: "List pending run approvals plus recently decided ones. Approving is a human act — there is no approve tool.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
  },
  {
    // Same authority tier and handler gates as approval.list: it serves one
    // record from that listing's principal-scoped view. No MCP tool —
    // list_approvals already returns every record an agent may see.
    id: "approval.read",
    version: 1,
    level: "read",
    effect: "read",
    callers: ["ui"],
    ceiling: { outputItems: 1 },
    http: { method: "GET", path: "/api/approvals/:approvalId" },
  },
  {
    id: "approval.resolve",
    version: 1,
    level: "human-approval",
    effect: "approval-decision",
    callers: ["ui"],
    ceiling: { affectedApprovals: 1 },
    http: { method: "POST", path: "/api/approvals" },
  },
];

export interface OrchestratorOperationHost {
  queueRun(request: Request, agentPrincipal: string | null, verification: { signed: boolean }): Promise<Response>;
  listRuns(url: URL, agentPrincipal: string | null): Promise<Response>;
  clearRuns(agentPrincipal: string | null): Promise<Response>;
  readRun(runId: string, agentPrincipal: string | null): Promise<Response>;
  cancelRun(runId: string, agentPrincipal: string | null): Promise<Response>;
  archiveRun(runId: string, agentPrincipal: string | null): Promise<Response>;
  listApprovals(agentPrincipal: string | null): Promise<Response>;
  resolveApproval(request: Request, agentPrincipal: string | null): Promise<Response>;
}

function operationPathSegments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function matchOperationPath(pattern: string, pathname: string): Record<string, string> | null {
  if (pathname.endsWith("/") || pathname.includes("//")) return null;
  const expected = operationPathSegments(pattern);
  const actual = operationPathSegments(pathname);
  if (expected.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < expected.length; index += 1) {
    const want = expected[index]!;
    const got = actual[index]!;
    if (want.startsWith(":")) params[want.slice(1)] = got;
    else if (want !== got) return null;
  }
  return params;
}

function decodePathParam(value: string, label: string): string | Response {
  try {
    return decodeURIComponent(value);
  } catch {
    return Response.json({ error: `Invalid ${label}.` }, { status: 400 });
  }
}

/** Dispatch only operations owned by the layer; unmatched routes keep their existing owners. */
export async function handleOrchestratorOperation(
  request: Request,
  url: URL,
  agentPrincipal: string | null,
  verification: { signed: boolean },
  host: OrchestratorOperationHost,
): Promise<Response | null> {
  const matches = ORCHESTRATOR_OPERATIONS
    .map((operation) => ({ operation, params: matchOperationPath(operation.http.path, url.pathname) }))
    .filter((match): match is { operation: OrchestratorOperationDefinition; params: Record<string, string> } => match.params !== null);
  if (matches.length === 0) return null;
  const selected = matches.find((match) => match.operation.http.method === request.method);
  if (!selected) return Response.json({ error: "Method not allowed." }, { status: 405 });
  const { operation, params } = selected;
  switch (operation.id) {
    case "run.queue":
      return host.queueRun(request, agentPrincipal, verification);
    case "run.list":
      return host.listRuns(url, agentPrincipal);
    case "run.clear":
      return host.clearRuns(agentPrincipal);
    case "run.read": {
      const runId = decodePathParam(params.runId ?? "", "run ID");
      return runId instanceof Response ? runId : host.readRun(runId, agentPrincipal);
    }
    case "run.cancel": {
      const runId = decodePathParam(params.runId ?? "", "run ID");
      return runId instanceof Response ? runId : host.cancelRun(runId, agentPrincipal);
    }
    case "run.archive": {
      const runId = decodePathParam(params.runId ?? "", "run ID");
      return runId instanceof Response ? runId : host.archiveRun(runId, agentPrincipal);
    }
    case "approval.list":
      return host.listApprovals(agentPrincipal);
    case "approval.read": {
      const approvalId = decodePathParam(params.approvalId ?? "", "approval ID");
      return approvalId instanceof Response
        ? approvalId
        : approvalFromListing(await host.listApprovals(agentPrincipal), approvalId);
    }
    case "approval.resolve":
      return host.resolveApproval(request, agentPrincipal);
    default:
      return Response.json({ error: "Operation not implemented." }, { status: 500 });
  }
}

/**
 * Narrow the approval.list response to one record so a read by id can never
 * see more, or anything other, than the listing would show the same
 * principal: the pending arm plus the decided tail is the whole visible set.
 */
async function approvalFromListing(listing: Response, approvalId: string): Promise<Response> {
  if (!listing.ok) return listing;
  const body = (await listing.json()) as { approvals?: PendingApproval[]; decided?: PendingApproval[] };
  const matches = [...(body.approvals ?? []), ...(body.decided ?? [])]
    .filter((item) => item.approvalId === approvalId);
  if (matches.length === 0) return Response.json({ error: "Approval not found." }, { status: 404 });
  // An id is a pointer to exactly one frozen input; never pick among duplicates.
  if (matches.length > 1) return Response.json({ error: "Approval ID is ambiguous." }, { status: 409 });
  return Response.json({ approval: matches[0] }, { headers: { "Cache-Control": "no-store" } });
}

/** Fetch-shaped orchestrator stub: the DO namespace stub and the injected test seams both fit. */
export interface OrchestratorFetcher {
  fetch(request: Request): Promise<Response>;
}

export type OrchestratorApprovalRead =
  | { status: "found"; approval: PendingApproval }
  | { status: "missing" }
  | { status: "unavailable"; httpStatus: number };

/**
 * Read one approval through the orchestrator's HTTP operation path, never DO
 * RPC, which would skip the principal, signature, and deleted-session gates.
 * `prepare` runs on the built request before it is sent (for callers that
 * sign it); `headers` carries surface markers such as the local-intake header.
 */
export async function readOrchestratorApproval(
  orchestrator: OrchestratorFetcher,
  approvalId: string,
  options: { headers?: HeadersInit; prepare?: (request: Request) => Promise<void> } = {},
): Promise<OrchestratorApprovalRead> {
  const request = new Request(
    `https://internal/api/approvals/${encodeURIComponent(approvalId)}`,
    options.headers ? { headers: options.headers } : undefined,
  );
  await options.prepare?.(request);
  const response = await orchestrator.fetch(request);
  if (response.status === 404) return { status: "missing" };
  if (!response.ok) return { status: "unavailable", httpStatus: response.status };
  const body = (await response.json().catch(() => null)) as { approval?: PendingApproval } | null;
  return body?.approval?.approvalId === approvalId
    ? { status: "found", approval: body.approval }
    : { status: "unavailable", httpStatus: response.status };
}

export function operationForMcpTool(name: string): OrchestratorOperationDefinition | undefined {
  return ORCHESTRATOR_OPERATIONS.find((operation) => operation.mcp?.name === name);
}

export function mcpExposedOperations(): readonly OrchestratorOperationDefinition[] {
  return ORCHESTRATOR_OPERATIONS.filter((operation) => operation.mcp !== undefined);
}

/** Build the concrete orchestrator URL for an MCP call without widening its fields. */
export function operationRequestPath(operation: OrchestratorOperationDefinition, args: Record<string, unknown>): string {
  if (operation.id === "run.list") {
    const limit = typeof args.limit === "number" && args.limit >= 1 ? Math.floor(args.limit) : 20;
    return `/api/runs?limit=${Math.min(limit, RUN_LIST_HARD_LIMIT)}`;
  }
  let path = operation.http.path;
  if (typeof args.runId === "string") path = path.replace(":runId", encodeURIComponent(args.runId));
  return path;
}

/** Metadata snapshot used by tests and docs; intentionally excludes handlers. */
export function operationCatalog() {
  return ORCHESTRATOR_OPERATIONS.map(({ id, version, level, effect, callers, ceiling, http, mcp }) => ({
    id, version, level, effect, callers, ceiling, http,
    ...(mcp ? { mcp: { name: mcp.name, scope: mcp.scope, annotations: mcp.annotations } } : {}),
  }));
}
