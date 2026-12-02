// Run tools for external agents. Tool registration is generated from the
// orchestrator operation layer so MCP, employee-tool catalog discovery, and
// the authenticated UI HTTP routes share one action contract. There is
// deliberately no approve tool: approval decisions remain human operations.
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { orchestratorFor, orchestratorNameFor } from "./platform/do-resolver.js";
import { orgIdForRecord, type TokenRecord } from "./agent-tokens.js";
import { AGENT_PRINCIPAL_HEADER, approvalLinkFor, type RunMutationResult } from "@shiba/shared";
import type { Env } from "./env.js";
import { signInternalRequest } from "./edge-identity.js";
import {
  mcpExposedOperations,
  operationRequestPath,
  type OrchestratorOperationDefinition,
} from "./agents/orchestrator-operations.js";

import type { ToolRegistry } from "./mcp-gateway.js";

function jsonResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

async function orchestratorJson(env: Env, path: string, init: RequestInit | undefined, principal: TokenRecord): Promise<Record<string, unknown>> {
  const stub = await orchestratorFor(env, { workspaceId: orgIdForRecord(principal) });
  const request = new Request(`https://internal${path}`, init);
  // Vouched principal: the DO scopes run/approval reads and stamps
  // queuedBy on intakes, so one agent token can never see, cancel, or
  // archive another agent's runs.
  request.headers.set(AGENT_PRINCIPAL_HEADER, principal.principal);
  // Edge identity: sign the vouched principal so the DO can verify the
  // Worker minted it (no-op until INTERNAL_SIGNING_KEY is configured).
  await signInternalRequest(request, env);
  const res = await stub.fetch(request);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof body.error === "string" ? body.error : `orchestrator returned ${res.status}`);
  }
  return body;
}

function requestInitFor(
  operation: OrchestratorOperationDefinition,
  args: Record<string, unknown>,
  env: Env,
  principal: TokenRecord,
): RequestInit | undefined {
  if (operation.id !== "run.queue") return operation.http.method === "GET" ? undefined : { method: operation.http.method };
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Fields are picked, never spread: a caller-supplied `kind` would
    // let a sandbox:exec token mint an email approval.
    body: JSON.stringify({
      kind: "run",
      threadKey: orchestratorNameFor(env, { workspaceId: orgIdForRecord(principal) }),
      repoUrl: args.repoUrl,
      task: args.task,
      baseBranch: args.baseBranch,
      publishPullRequest: args.publishPullRequest,
      computer: args.computer,
      computerDisplay: args.computerDisplay,
      harness: args.harness,
      codingModel: args.codingModel,
      connectionId: args.connectionId,
      testCommand: args.testCommand,
      commandId: args.commandId,
    }),
  };
}

function projectResult(operation: OrchestratorOperationDefinition, body: Record<string, unknown>): Record<string, unknown> {
  if (operation.id === "run.queue") {
    const approvalId = String(body.approvalId);
    return {
      status: "pending_approval",
      approvalId,
      // resolveApproval mints the run as `agent-tool:<approvalId>`.
      runId: `agent-tool:${approvalId}`,
      approvalLink: approvalLinkFor(approvalId),
      note: "Nothing runs until a human approves this at approvalLink in the dashboard, or through the existing Slack approval lane. After approval, poll run_status with runId.",
      ...(body.deduped === true ? { deduped: true } : {}),
    };
  }
  if (operation.id === "run.cancel" || operation.id === "run.archive") {
    const run = typeof body.run === "object" && body.run !== null ? body.run as { runId?: unknown } : {};
    const acknowledgement: RunMutationResult = { ok: true, runId: typeof run.runId === "string" ? run.runId : "" };
    return acknowledgement;
  }
  if (operation.id === "run.list") return { runs: Array.isArray(body.runs) ? body.runs : [] };
  if (operation.id === "approval.list") {
    // Email approvals freeze message bodies — those stay behind email scopes.
    const runsOnly = (list: unknown) =>
      (Array.isArray(list) ? (list as Array<{ kind?: string; approvalId?: unknown }>) : []).filter((approval) => (approval.kind ?? "run") === "run");
    const withLinks = (list: unknown) => runsOnly(list).map((approval) =>
      typeof approval.approvalId === "string" ? { ...approval, approvalLink: approvalLinkFor(approval.approvalId) } : approval);
    return { approvals: withLinks(body.approvals), decided: withLinks(body.decided) };
  }
  return body;
}

export function registerRunTools(registry: ToolRegistry, env: Env): void {
  for (const operation of mcpExposedOperations()) {
    const exposure = operation.mcp;
    if (!exposure) continue;
    registry.registerTool(
      exposure.name,
      exposure.scope,
      async (args, ctx) => {
        const body = await orchestratorJson(
          env,
          operationRequestPath(operation, args),
          requestInitFor(operation, args, env, ctx.principal),
          ctx.principal,
        );
        return jsonResult(projectResult(operation, body));
      },
      {
        description: exposure.description,
        inputSchema: exposure.inputSchema,
        annotations: exposure.annotations,
      },
    );
  }
}
