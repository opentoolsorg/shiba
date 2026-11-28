/**
 * The Automations DO stub + durable delivery dedupe, shared by the webhook
 * fan-outs and the cron tick. Extracted from index.ts (PLAN.md §18.0).
 */
import type { Env } from "./env.js";
import { AUTOMATIONS_DO_NAME } from "./automation-runner.js";
import { AUTOMATION_WORKSPACE_HEADER } from "./platform/automations-scope.js";

/** Only the binding and scope flag decide where the automations object lives. */
type AutomationsStubEnv = Pick<Env, "Automations" | "SHIBA_SCOPED_DO">;

export function automationsStub(env: AutomationsStubEnv, workspaceId?: string) {
  const stub = env.Automations.get(env.Automations.idFromName(AUTOMATIONS_DO_NAME));
  if (env.SHIBA_SCOPED_DO !== "1") return stub;
  return {
    fetch(input: Request | string, init?: RequestInit) {
      const request = new Request(input, init);
      const headers = new Headers(request.headers);
      headers.delete(AUTOMATION_WORKSPACE_HEADER);
      if (workspaceId) headers.set(AUTOMATION_WORKSPACE_HEADER, workspaceId);
      return stub.fetch(new Request(request, { headers }));
    },
  };
}

/** Durable check-and-record for a retried delivery id. True = already seen. */
export async function seenDelivery(env: Env, key: string): Promise<boolean> {
  const response = await automationsStub(env).fetch(
    new Request("https://internal/internal/dedupe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    }),
  );
  if (!response.ok) throw new Error(`Delivery dedupe failed (${response.status}).`);
  const body = (await response.json().catch(() => ({}))) as { seen?: boolean };
  return body.seen === true;
}
