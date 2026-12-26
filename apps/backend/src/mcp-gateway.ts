/**
 * MCP gateway: a stateless MCP server built per
 * request by {@link createShibaMcpHandler} — `createMcpHandler` from
 * `agents/mcp` over an SDK v2 `McpServer` factory. No Durable Object is
 * involved; the `McpAgent` DO base class is deprecated since agents@0.23.0.
 *
 * Auth model: index.ts verifies the bearer token once per HTTP request and
 * forwards the verified {@link TokenRecord} inside the `x-shiba-principal`
 * header (client-supplied copies are stripped first). The handler's serving
 * is per-request and stateless, so the server instance a tool call runs on
 * only ever sees that one request — the callback re-reads the injected
 * header from `ctx.http?.req` (the request the transport dispatched) with
 * the factory's own `requestInfo` as fallback. The header can therefore
 * never arrive unverified: index.ts is the only caller and it always
 * rewrites the header before handing the request over.
 *
 * Tool calls: `registerTool(name, scope, handler)` stores a handler; every
 * dispatch wraps it in `requireScope` → handler → `audit`. `args_hash` is
 * the SHA-256 of the canonical (sorted-key) JSON args — a hash of the args,
 * never the args themselves, so an audit reader can compare calls without
 * learning what they contained.
 */
// agents/mcp and the SDK server load lazily (per /mcp request): evaluating
// them at Worker startup pushed deploys past the startup CPU limit.
import type {
  McpServer,
  CallToolResult as CallToolResultV2,
  McpRequestContext,
  ServerContext,
} from "@modelcontextprotocol/server";
import type { ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { ZodType } from "zod";
import { INTEGRATION_OUTCOME_UNKNOWN_CODE } from "@shiba/shared";
import {
  requireScope,
  ScopeError,
  orgIdForRecord,
  sha256Hex,
  SCOPES,
  type Scope,
  type TokenRecord,
} from "./agent-tokens.js";
import { audit } from "./audit.js";
import {
  beginCapabilityInvocation,
  finishCapabilityInvocation,
  mcpIdempotencyKey,
  type CapabilityInvocationReceipt,
} from "./capability-invocations.js";
import { registerAllMcpTools } from "./mcp-tool-registration.js";
import { errorResult } from "./mcp-tool-result.js";
import { registerExtensionSkillMcpPrompts } from "./mcp-skill-prompts.js";
import { registerExternalMcpTools } from "./external-mcp.js";
import type { Env } from "./env.js";
import { MCP_PRINCIPAL_HEADER } from "./mcp-principal.js";
import { redactSecrets } from "./security.js";
import { log } from "./obs/log.js";

/**
 * Worker-injected header carrying the verified TokenRecord JSON. The worker
 * deletes any client copy before setting it, so its presence always means
 * "verified upstream" — never a client claim.
 */
export { MCP_PRINCIPAL_HEADER } from "./mcp-principal.js";

/**
 * ByteString-safe JSON for the principal header: `Headers.set` rejects
 * values containing chars above Latin-1, so an unescaped non-ASCII
 * principal name (emoji, CJK) would throw at injection time and 500 every
 * `/mcp` call for that token. Escaping each such code unit as `\uXXXX`
 * keeps the header a plain JSON document {@link parsePrincipal} decodes
 * unchanged.
 */
export function encodePrincipal(record: TokenRecord): string {
  return JSON.stringify(record).replace(
    /[\u0100-\uFFFF]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Narrow env surface — the registry audits against the D1 binding. */
export type McpGatewayEnv = Env;

/** The employee that makes a call, vouched for by the Worker. `conversationId` stays the same for every turn; a run id does not. */
export interface ToolEmployeeContext {
  orgId: string;
  employeeId: string;
  conversationId?: string;
  /** The employee policy allowed this exact call: a person approved it, or the tool is on Auto. */
  approved?: true;
}

/** Per-call context a tool handler receives alongside its args. */
export interface ToolCallContext {
  env: McpGatewayEnv;
  employeeContext?: ToolEmployeeContext;
  /** The verified token record for this request. */
  principal: TokenRecord;
  /** Durable receipt identity for this logical dispatch; stable on receipt replays. */
  invocationId?: string;
  idempotencyKey?: string;
}

export type McpToolHandler = (
  args: Record<string, unknown>,
  ctx: ToolCallContext,
) => CallToolResult | Promise<CallToolResult>;

/** Optional metadata a tool publishes to MCP clients at registration. */
export interface ToolMeta {
  description?: string;
  inputSchema?: ZodRawShapeCompat;
  annotations?: ToolAnnotations;
}

export interface RegisteredTool {
  name: string;
  scope: Scope;
  handler: McpToolHandler;
  meta: ToolMeta;
}

export const MAX_MCP_TOOLS = 100;
export const MAX_MCP_INPUT_FIELDS = 64;

export interface ToolRegistry {
  registerTool(
    name: string,
    scope: Scope,
    handler: McpToolHandler,
    meta?: ToolMeta,
  ): void;
  /** Dispatch one call: scope check → handler → audit. Never throws. */
  invoke(
    name: string,
    args: unknown,
    principal: TokenRecord | null,
    options?: { idempotencyKey?: string; claimedInvocation?: CapabilityInvocationReceipt; employeeContext?: ToolEmployeeContext; unsettledWriteSince?: number; invocationBinding?: string },
  ): Promise<CallToolResult>;
  /** Every registered tool, registration order. */
  tools(): RegisteredTool[];
}

function receiptResult(
  result: CallToolResult,
  input: { invocationId: string; status: string; approvalId?: string; replayed?: boolean },
): CallToolResult {
  const existing = result._meta && typeof result._meta === "object"
    ? result._meta as Record<string, unknown>
    : {};
  return {
    ...result,
    _meta: {
      ...existing,
      "com.shiba/invocation": {
        invocationId: input.invocationId,
        status: input.status,
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
        ...(input.replayed ? { replayed: true } : {}),
      },
    },
  };
}

/** Sorted-key deep copy so the args hash ignores JSON key order. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonicalize((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * SHA-256 of the canonical tool args — the value stored as `args_hash`.
 * It covers the raw args (two calls with identical args hash identically),
 * but the row itself carries only the digest, never the args.
 */
export async function hashToolArgs(args: unknown): Promise<string> {
  return sha256Hex(JSON.stringify(canonicalize(args)));
}

/** Shape-check a JSON payload back into a TokenRecord (deny on any miss). */
function parsePrincipal(raw: string | null): TokenRecord | null {
  if (!raw) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.principal !== "string" ||
    !Array.isArray(record.scopes) ||
    !record.scopes.every((s) => typeof s === "string" && (SCOPES as readonly string[]).includes(s)) ||
    typeof record.created !== "number" || !Number.isFinite(record.created) || record.created < 0 ||
    typeof record.revoked !== "boolean"
  ) {
    return null;
  }
  if ("orgId" in record && (typeof record.orgId !== "string" || !record.orgId.trim())) return null;
  if ("kind" in record && record.kind !== "agent" && record.kind !== "api_key") return null;
  if ("expiresAt" in record && (typeof record.expiresAt !== "number" || !Number.isFinite(record.expiresAt))) return null;
  if ("label" in record && typeof record.label !== "string") return null;
  if ("keyId" in record && typeof record.keyId !== "string") return null;
  return {
    principal: record.principal,
    scopes: record.scopes as Scope[],
    created: record.created,
    revoked: record.revoked,
    ...(typeof record.orgId === "string" ? { orgId: record.orgId.trim() } : {}),
    ...(record.kind === "agent" || record.kind === "api_key" ? { kind: record.kind } : {}),
    ...(typeof record.label === "string" ? { label: record.label } : {}),
    ...(typeof record.keyId === "string" ? { keyId: record.keyId } : {}),
    ...(typeof record.expiresAt === "number" ? { expiresAt: record.expiresAt } : {}),
  };
}

/**
 * The verified principal attached to a request — reads the worker-injected
 * `x-shiba-principal` header. Returns null when absent or malformed so
 * callers deny instead of guessing. Exported for tests.
 */
export function principalFor(request: Request | null | undefined): TokenRecord | null {
  return parsePrincipal(request?.headers.get(MCP_PRINCIPAL_HEADER) ?? null);
}

/** A handler throws this only when it has not sent anything, so the receipt is `failed` and not unknown. */
export class ToolNotSentError extends Error {}

/**
 * Create the tool registry the gateway serves. Domain modules register
 * their tools here (email, memory, run tools) before the per-request
 * server publishes them.
 */
export function createToolRegistry(env: McpGatewayEnv): ToolRegistry {
  const tools = new Map<string, RegisteredTool>();
  return {
    registerTool(name, scope, handler, meta = {}) {
      if (tools.has(name)) throw new Error(`Duplicate MCP tool name "${name}".`);
      if (tools.size >= MAX_MCP_TOOLS) throw new Error("MCP tool registry capacity exceeded.");
      if (meta.inputSchema && Object.keys(meta.inputSchema).length > MAX_MCP_INPUT_FIELDS) {
        throw new Error(`MCP tool "${name}" input schema exceeds the field limit.`);
      }
      tools.set(name, { name, scope, handler, meta });
    },
    tools() {
      return [...tools.values()];
    },
    async invoke(name, args, principal, options = {}) {
      const caller = principal?.principal ?? "<unknown>";
      // args_hash is required on every audit row; args that cannot be
      // serialized (BigInt, circular refs) fail the call before a handler
      // or scope check ever runs, still under an `error` row.
      let argsHash: string;
      try {
        argsHash = await hashToolArgs(args);
      } catch (error) {
        const detail = redactSecrets(
          error instanceof Error ? error.message : String(error),
        );
        await audit(env, {
          principal: caller,
          tool: name,
          argsHash: "<unhashable>",
          outcome: "error",
          detail,
        });
        return errorResult(`Tool "${name}" failed: ${detail}`);
      }
      let invocationId: string | undefined;
      if (principal && !principal.revoked) {
        if (options.claimedInvocation) {
          const claimed = options.claimedInvocation;
          if (!options.idempotencyKey?.startsWith("employee-action:") ||
              claimed.principal !== caller || claimed.tool !== name || claimed.argsHash !== argsHash ||
              (claimed.status !== "in_progress" && claimed.status !== "unknown_outcome")) {
            return errorResult("The preclaimed tool invocation does not match this dispatch.");
          }
          invocationId = claimed.invocationId;
        } else {
          const begun = await beginCapabilityInvocation(env, {
            principal: caller,
            orgId: orgIdForRecord(principal),
            tool: name,
            argsHash: options.invocationBinding ? await hashToolArgs({ argsHash, binding: options.invocationBinding }) : argsHash,
            ...(options.invocationBinding ? { unsettledLegacyArgsHash: argsHash } : {}),
            ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
            ...(options.unsettledWriteSince !== undefined ? { unsettledWriteSince: options.unsettledWriteSince } : {}),
          });
          if (begun.kind === "failed") {
            return errorResult("Tool invocation could not be durably recorded; no tool was dispatched.");
          }
          if (begun.kind === "payload_conflict") {
            return errorResult("Idempotency key was already used with different tool arguments.");
          }
          if (begun.kind === "replay") {
            return receiptResult(
              { content: [{ type: "text", text: `Request replay suppressed; inspect invocation ${begun.receipt.invocationId} for its recorded status.` }] },
              {
                invocationId: begun.receipt.invocationId,
                status: begun.receipt.status,
                ...(begun.receipt.approvalId ? { approvalId: begun.receipt.approvalId } : {}),
                replayed: true,
              },
            );
          }
          invocationId = begun.receipt.invocationId;
        }
      }
      const tool = tools.get(name);
      if (!tool) {
        // An unknown name is still a tool call: audit it so an
        // authenticated principal probing the registry leaves a row.
        await audit(env, {
          principal: caller,
          tool: name,
          argsHash,
          outcome: "error",
          detail: "unknown tool",
        });
        if (invocationId) await finishCapabilityInvocation(env, { invocationId, status: "failed", errorCode: "unknown_tool" });
        return invocationId
          ? receiptResult(errorResult(`Unknown tool "${name}".`), { invocationId, status: "failed" })
          : errorResult(`Unknown tool "${name}".`);
      }
      try {
        requireScope(principal, tool.scope);
        const result = await tool.handler(
          (args ?? {}) as Record<string, unknown>,
          { env, principal: principal as TokenRecord,
            ...(invocationId ? { invocationId } : {}), ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
            ...(options.employeeContext ? { employeeContext: options.employeeContext } : {}) },
        );
        const status = result.structuredContent && typeof result.structuredContent === "object"
          ? (result.structuredContent as Record<string, unknown>).status
          : undefined;
        const structured = result.structuredContent && typeof result.structuredContent === "object"
          ? result.structuredContent as Record<string, unknown>
          : undefined;
        const approvalId = structured?.approvalId ?? structured?.approval_id;
        const isPendingApproval = !result.isError && status === "pending_approval";
        await audit(env, {
          principal: caller,
          tool: name,
          argsHash,
          outcome: result.isError ? "error" : isPendingApproval ? "pending_approval" : "ok",
          ...(isPendingApproval && typeof approvalId === "string" ? { detail: `approval_id:${approvalId}` } : {}),
        });
        const outcomeUnknown = result.isError === true && structured?.code === INTEGRATION_OUTCOME_UNKNOWN_CODE;
        const finalStatus = outcomeUnknown ? "unknown_outcome" : result.isError ? "failed" : isPendingApproval ? "pending_approval" : "succeeded";
        const saved = invocationId
          ? await finishCapabilityInvocation(env, {
              invocationId,
              status: finalStatus,
              ...(isPendingApproval && typeof approvalId === "string" ? { approvalId } : {}),
              ...(result.isError ? { errorCode: outcomeUnknown ? INTEGRATION_OUTCOME_UNKNOWN_CODE : "tool_error" } : {}),
            })
          : true;
        if (!saved && invocationId) {
          return receiptResult(errorResult("Tool result may be unknown because its receipt could not be committed."), {
            invocationId, status: "unknown_outcome",
          });
        }
        return invocationId
          ? receiptResult(result, {
              invocationId, status: finalStatus,
              ...(isPendingApproval && typeof approvalId === "string" ? { approvalId } : {}),
            })
          : result;
      } catch (error) {
        if (error instanceof ScopeError) {
          await audit(env, {
            principal: caller,
            tool: name,
            argsHash,
            outcome: "denied",
            detail: `missing scope: ${tool.scope}`,
          });
          if (invocationId) await finishCapabilityInvocation(env, { invocationId, status: "denied", errorCode: "missing_scope" });
          return invocationId
            ? receiptResult(errorResult(`Forbidden: missing scope "${tool.scope}".`), { invocationId, status: "denied" })
            : errorResult(`Forbidden: missing scope "${tool.scope}".`);
        }
        const detail = redactSecrets(
          error instanceof Error ? error.message : String(error),
        );
        await audit(env, {
          principal: caller,
          tool: name,
          argsHash,
          outcome: "error",
          detail,
        });
        const notSent = error instanceof ToolNotSentError;
        const status = notSent ? "failed" : "unknown_outcome";
        if (invocationId) await finishCapabilityInvocation(env, { invocationId, status, errorCode: notSent ? "not_sent" : "handler_threw" });
        const failed = errorResult(notSent ? `Tool "${name}" failed before it sent anything. ${detail}`
          : `Tool "${name}" failed; its external effect may be unknown. Check the invocation receipt before retrying. ${detail}`);
        return invocationId
          ? receiptResult(failed, { invocationId, status })
          : failed;
      }
    },
  };
}

/** Scope-filter before metadata/schema is exposed by MCP tools/list. */
export function visibleToolsForPrincipal(
  tools: readonly RegisteredTool[],
  principal: TokenRecord | null,
): RegisteredTool[] {
  if (!principal || principal.revoked || !Array.isArray(principal.scopes)) return [];
  const allowed = new Set(principal.scopes);
  return tools.filter((tool) => allowed.has(tool.scope)).slice(0, MAX_MCP_TOOLS);
}

/**
 * Build the per-request MCP server the stateless handler serves: a fresh
 * `McpServer` (SDK v2) with every registry tool published. The factory runs
 * once per HTTP request, so `mcpCtx.requestInfo` IS the request this
 * instance exists to serve — and each tool callback still re-reads the
 * injected principal from its own dispatch context (`ctx.http?.req`),
 * falling back to that same request.
 */
async function buildMcpServer(env: Env, mcpCtx: McpRequestContext): Promise<McpServer> {
  const { McpServer } = await import("@modelcontextprotocol/server");
  const server = new McpServer({ name: "shiba", version: "0.1.0" });
  const registry = createToolRegistry(env);
  registerAllMcpTools(registry, env);
  const principal = principalFor(mcpCtx.requestInfo);
  if (principal) {
    try { await registerExternalMcpTools(registry, env, principal); }
    catch { log.warn("External MCP capability catalog unavailable; upstream capabilities withheld."); }
  }
  for (const tool of visibleToolsForPrincipal(registry.tools(), principal)) {
    server.registerTool(
      tool.name,
      {
        description: tool.meta.description ?? tool.name,
        // SDK v2 types raw shapes as Record<string, z.ZodType>; the
        // registry carries the SDK v1 compat shape (same zod v4 values).
        inputSchema: tool.meta.inputSchema as
          | Record<string, ZodType>
          | undefined,
        annotations: tool.meta.annotations,
      },
          async (args: Record<string, unknown>, ctx: ServerContext) =>
        (await registry.invoke(
          tool.name,
          args,
          principalFor(ctx.http?.req ?? mcpCtx.requestInfo),
              { idempotencyKey: mcpIdempotencyKey(ctx.mcpReq._meta) },
        )) as CallToolResultV2,
    );
  }
  try {
    await registerExtensionSkillMcpPrompts(server, env, principal,
      (ctx) => principalFor(ctx.http?.req ?? mcpCtx.requestInfo));
  } catch {
    log.warn("MCP skill directory unavailable; skill prompts withheld.");
  }
  return server;
}

/**
 * The `/mcp` route handler. `createMcpHandler` (agents/mcp) wraps the SDK
 * v2 stateless entry: the factory builds a fresh server per request, the
 * legacy (2025-era) lane is served statelessly by the same definition, and
 * CORS/host/origin validation ride along. `route` is an exact-pathname
 * match inside the wrapper, so the caller passes the request's own
 * pathname to keep `/mcp/*` subpaths reachable (index.ts gates them all
 * behind bearer auth first). `env` is closed over per request — stateless
 * serving makes per-request construction the supported shape.
 */
export async function createShibaMcpHandler(env: Env, route: string) {
  const { createMcpHandler } = await import("agents/mcp");
  return createMcpHandler(
    (mcpCtx: McpRequestContext) => buildMcpServer(env, mcpCtx),
    { route },
  );
}
