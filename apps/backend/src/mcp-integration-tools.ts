import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { INTEGRATION_OUTCOME_UNKNOWN_CODE, type IntegrationProviderExecuteResponse } from "@shiba/shared";
import { z } from "zod";
import type { Env } from "./env.js";
import { ToolNotSentError, type ToolRegistry } from "./mcp-gateway.js";
import { dispatchEmployeeToolForPrincipal } from "./employee-tool-routes.js";
import { wrapUntrusted } from "./mailbox-store.js";
import { getIntegrationProvider } from "./ports/connector/registry.js";

const service = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
/**
 * `account` names the connected account by its owner's nickname. It is a
 * check, not a selector: dispatch refuses the call unless the employee's
 * granted connection carries that nickname. Omitted means the granted account.
 */
const base = z.object({ toolkitSlug: service, employeeId: z.string().min(1).max(120).optional(), account: z.string().trim().min(1).max(40).optional() });
const search = base.extend({ query: z.string().max(200).optional(), limit: z.number().int().min(1).max(50).optional() }).strict();
/** The public MCP search carries the employee read identity as its own field, never inside the dispatched action args. */
const publicSearch = search.extend({ readRequestId: z.string().regex(/^[A-Za-z0-9_-]{1,96}$/).optional() });
const execute = base.extend({ toolSlug: z.string().min(1).max(200), arguments: z.record(z.string(), z.unknown()) }).strict();

export function integrationToolInput(name: string, args: unknown): boolean {
  return (name === "integrations.search_actions" ? publicSearch : execute).safeParse(args).success;
}
export const OUTCOME_UNKNOWN = { code: INTEGRATION_OUTCOME_UNKNOWN_CODE,
  guidance: "This action may have gone through. Do not send it again. Check the app first, or ask the person to check it." };
function result(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}
/** App text reaches the model only under the untrusted label. Status fields stay plain because the gateway reads them. */
function labelAppText({ output, error, ...rest }: IntegrationProviderExecuteResponse): Record<string, unknown> {
  return {
    ...rest,
    ...(output !== undefined ? { output: wrapUntrusted(typeof output === "string" ? output : JSON.stringify(output)) } : {}),
    ...(error !== undefined ? { error: wrapUntrusted(error) } : {}),
  };
}

/** An owner is supplied only by employee dispatch after current grants and approval pass. */
export function registerIntegrationTools(registry: ToolRegistry, env: Env, owner?: string, revalidate?: () => Promise<void>, approvedConnectionId?: string, signal?: AbortSignal, approvedUntil?: number): void {
  for (const name of ["integrations.search_actions", "integrations.execute"] as const) {
    const isSearch = name === "integrations.search_actions";
    registry.registerTool(name, isSearch ? "integrations:read" : "integrations:execute", async (args, context) => {
      const schema = !isSearch ? execute : owner ? search : publicSearch;
      if (!schema.safeParse(args).success) throw new Error("Invalid integration tool input.");
      if (!owner) {
        if (typeof args.employeeId !== "string") throw new Error("An employeeId with current integration grants is required.");
        const { readRequestId: requestedId, ...actionArgs } = args;
        // Every public search carries a read identity so an approval retry is
        // distinguishable from a new search even when the caller omits one.
        const readRequestId = isSearch ? (typeof requestedId === "string" ? requestedId : context.invocationId) : undefined;
        const response = await dispatchEmployeeToolForPrincipal(env, args.employeeId, context.principal, name, actionArgs,
          undefined, undefined, undefined, readRequestId);
        const body = await response.json() as Record<string, unknown>;
        const nested = body.result as CallToolResult | undefined;
        const receipt = nested?._meta?.["com.shiba/invocation"] as { replayed?: boolean; status?: string } | undefined;
        if (readRequestId) {
          body.readRequestId = readRequestId;
          if (body.status === "pending") body.status = "pending_approval";
          if (receipt?.replayed) body.status = "replayed";
        }
        // The public receipt must repeat the unknown outcome of the employee call, also on a replay.
        const unknown = !isSearch && receipt?.status === "unknown_outcome";
        if (unknown) Object.assign(body, OUTCOME_UNKNOWN);
        return { ...result(body), ...(!response.ok || nested?.isError || unknown ? { isError: true } : {}) };
      }
      if (isSearch) await revalidate?.();
      const provider = getIntegrationProvider(env);
      if (!provider.searchActions) throw new Error("Action discovery is unsupported by this provider.");
      const toolkitSlug = String(args.toolkitSlug);
      if (isSearch) return result({ actions: await provider.searchActions({ userId: owner, toolkitSlug,
        query: typeof args.query === "string" ? args.query : undefined, limit: typeof args.limit === "number" ? args.limit : 20 }) });
      if (!provider.executeTool) throw new Error("Action execution is unsupported by this provider.");
      try {
        await revalidate?.();
        // The service resource grant cannot be used to execute an action from another service.
        const actions = await provider.searchActions({ userId: owner, toolkitSlug, actionId: String(args.toolSlug), limit: 50 });
        if (!actions.some((action) => action.id === args.toolSlug && action.service === toolkitSlug)) throw new Error("Action does not belong to the granted integration.");
        await revalidate?.();
      } catch (error) {
        // These checks only read. The action itself has not been sent.
        throw new ToolNotSentError(error instanceof Error ? error.message : String(error));
      }
      const output = await provider.executeTool({ userId: owner, toolkitSlug, toolSlug: String(args.toolSlug), arguments: args.arguments as Record<string, unknown>, approvedConnectionId,
        ...(revalidate ? { beforeDispatch: revalidate } : {}), ...(signal ? { signal } : {}), ...(approvedUntil !== undefined ? { approvedUntil } : {}) });
      return { ...result({ ...labelAppText(output), ...(output.code === INTEGRATION_OUTCOME_UNKNOWN_CODE ? OUTCOME_UNKNOWN : {}) }), ...(!output.ok ? { isError: true } : {}) };
    }, {
      description: isSearch ? "Search actions on an employee-authorized connection. Requires employeeId and toolkitSlug. If pending approval, retry the same search with the returned readRequestId after approval. Omit the ID for a new search." : "Request an integration action using employee grants. The action runs at once when the employee has the Auto level for app actions. On Ask, it waits for a person to approve these exact arguments; retry after approval. On Auto, kinds that the employee settings hold, such as money and deletes, still wait. Optional account names the owner's account nickname (for example \"work Gmail\"); the call is refused unless the granted account has that nickname.",
      inputSchema: (isSearch ? publicSearch : execute).shape,
      annotations: { readOnlyHint: isSearch, destructiveHint: !isSearch },
    });
  }
}
