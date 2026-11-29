import type { RunSignal } from "@shiba/shared";
import type { SandboxOps } from "./runtime.js";
import {
  runScreenAction,
  type ScreenAction,
  type ScreenActionResult,
} from "./screen-control.js";

export type { ComputerPlacement } from "@shiba/shared";
import type { ComputerPlacement } from "@shiba/shared";

/** Who is driving the computer. `view` may only capture frames. */
export type ComputerActor = "agent" | "human" | "view";

/**
 * One computer-use surface behind every placement. Adapters own how an
 * action reaches a display; callers never see argv, transports, or leases.
 */
export interface Computer {
  readonly placement: ComputerPlacement;
  act(
    action: ScreenAction,
    actor: ComputerActor,
    signals?: RunSignal[],
  ): Promise<ScreenActionResult>;
}

/** The default placement: the approved run's Cloudflare sandbox desktop. */
export class SandboxComputer implements Computer {
  readonly placement = "cloud-sandbox" as const;

  constructor(private readonly ops: SandboxOps, private readonly display?: string | null) {}

  act(action: ScreenAction, actor: ComputerActor, signals?: RunSignal[]): Promise<ScreenActionResult> {
    return runScreenAction(this.ops, action, actor, signals, this.display);
  }
}

export type ComputerTargetResolution =
  | { ok: true; placement: ComputerPlacement }
  | {
      ok: false;
      status: 400 | 409;
      code: "computer_target_invalid" | "computer_target_unsupported";
      error: string;
    };

/**
 * Resolve the wire `target` field to a placement decision. `cloud` (or an
 * absent target) selects the run sandbox desktop. `local` names the paired
 * placements (desktop daemon, local container/VM, BYO VPS), none of which
 * has an adapter yet, so it fails closed with a typed code instead of
 * silently falling back to the cloud desktop.
 */
export function resolveComputerTarget(target: unknown): ComputerTargetResolution {
  if (target === undefined || target === "cloud") return { ok: true, placement: "cloud-sandbox" };
  if (target === "local") {
    return {
      ok: false,
      status: 409,
      code: "computer_target_unsupported",
      error:
        'Computer target "local" (paired desktop, local VM, or VPS) is not enabled yet. Use target "cloud" for the run sandbox desktop.',
    };
  }
  return {
    ok: false,
    status: 400,
    code: "computer_target_invalid",
    error: 'Computer target must be "cloud" or "local".',
  };
}
