import { getAgentByName } from "agents/routing";
import { AUTOMATIONS_DO_NAME } from "../automation-runner.js";
import { LOCAL_DISPATCH_DO_NAME } from "@shiba/shared";
import type { Env } from "../env.js";

export interface DoScope {
  workspaceId?: string;
  threadKey?: string;
  ownerId?: string;
}

const DEFAULT_WORKSPACE = "self-hosted";
const DEFAULT_OWNER = "owner-default";

function scoped(env: Pick<Env, "SHIBA_SCOPED_DO">): boolean {
  return env.SHIBA_SCOPED_DO === "1";
}

export function orchestratorNameFor(env: Pick<Env, "SHIBA_SCOPED_DO">, scope: DoScope): string {
  if (!scoped(env)) return "default";
  const workspaceId = encodeURIComponent(scope.workspaceId?.trim() || DEFAULT_WORKSPACE);
  return scope.threadKey?.trim()
    ? `ws:${workspaceId}:thread:${encodeURIComponent(scope.threadKey.trim())}`
    : `ws:${workspaceId}`;
}

export function automationsNameFor(env: Pick<Env, "SHIBA_SCOPED_DO">, scope: DoScope): string {
  if (!scoped(env)) return AUTOMATIONS_DO_NAME;
  return `ws:${encodeURIComponent(scope.workspaceId?.trim() || DEFAULT_WORKSPACE)}`;
}

export function localDispatchNameFor(env: Pick<Env, "SHIBA_SCOPED_DO">, scope: DoScope): string {
  if (!scoped(env)) return LOCAL_DISPATCH_DO_NAME;
  return `dev:${encodeURIComponent(scope.ownerId?.trim() || DEFAULT_OWNER)}`;
}

export async function orchestratorFor(env: Env, scope: DoScope) {
  return getAgentByName(env.WorkOrchestrator, orchestratorNameFor(env, scope));
}

/**
 * One named orchestrator, for callers that only send requests. `getAgentByName` waits for a separate
 * start call first, but the SDK also starts the object inside `fetch`, so a read needs one trip.
 * A read that fails goes through `getAgentByName`: it repeats a start that the runtime interrupted
 * and reports a start that cannot work. A write always does, because it must not be sent twice.
 */
export function orchestratorStub(
  namespace: Env["WorkOrchestrator"],
  name: string,
): Pick<DurableObjectStub, "fetch"> {
  const startThenFetch: DurableObjectStub["fetch"] = async (input, init) =>
    (await getAgentByName(namespace, name)).fetch(input, init);
  return {
    async fetch(input, init) {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (method !== "GET") return startThenFetch(input, init);
      try {
        const response = await namespace.get(namespace.idFromName(name)).fetch(input, init);
        if (response.status !== 500) return response;
      } catch (error) {
        if ((error as { overloaded?: boolean } | null)?.overloaded) throw error;
      }
      return startThenFetch(input, init);
    },
  };
}

export function automationsFor(env: Env, scope: DoScope) {
  return env.Automations.get(env.Automations.idFromName(automationsNameFor(env, scope)));
}

export function localDispatchFor(env: Pick<Env, "LocalDispatch" | "SHIBA_SCOPED_DO">, scope: DoScope) {
  if (!env.LocalDispatch) throw new Error("LocalDispatch binding is not configured.");
  return env.LocalDispatch.get(env.LocalDispatch.idFromName(localDispatchNameFor(env, scope)));
}
