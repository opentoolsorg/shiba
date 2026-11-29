/**
 * Durable record of what a routine test run refused. Entries live with the
 * automation that owns the run, so the report needs no extra table and the
 * owner sees exactly what the routine would have done instead of a silent
 * refusal or a simulated success.
 *
 * Recording is best effort: it never converts a refused write into an
 * allowed one, and a store failure still refuses the write.
 */
import type { DryRunBlockedAction, DryRunBlockedKind } from "@shiba/shared";
import { automationsStub } from "./automations-stub.js";
import type { Env } from "./env.js";

export interface BlockedWriteInput {
  runId: string;
  automationId: string;
  kind: DryRunBlockedKind;
  /** Host, path or action name — never a credential or request body. */
  target: string;
  at?: number;
  /** Workspace scope of the automations object that owns the routine. */
  workspaceId?: string;
}

type RecorderEnv = Pick<Env, "SHIBA_SCOPED_DO"> & { Automations?: Env["Automations"] };

/** Store one refused write. Returns false when the ledger is unavailable. */
export async function recordBlockedWrite(
  env: RecorderEnv,
  input: BlockedWriteInput,
): Promise<boolean> {
  if (!env.Automations) return false;
  try {
    const response = await automationsStub({ Automations: env.Automations, SHIBA_SCOPED_DO: env.SHIBA_SCOPED_DO }, input.workspaceId).fetch(
      new Request("https://internal/internal/test-run-blocked", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          automationId: input.automationId,
          runId: input.runId,
          kind: input.kind,
          target: input.target.slice(0, 512),
          at: input.at ?? Date.now(),
        }),
      }),
    );
    return response.ok;
  } catch {
    return false;
  }
}

/** Blocked writes recorded for one run, in the order they were refused. */
export function blockedWritesFor(
  entries: readonly DryRunBlockedAction[] | undefined,
  runId: string,
): DryRunBlockedAction[] {
  return (entries ?? []).filter((entry) => entry.runId === runId);
}
