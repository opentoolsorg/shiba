/**
 * Routine test runs (dry runs). A test run executes the routine once with
 * every write refused at the Worker boundary and recorded instead, so an
 * owner can see what a routine would do before it goes live.
 *
 * Classification is deliberately fail-closed: only an action that is known to
 * be read-only may proceed. Anything unrecognised is refused and reported.
 */
export const DRY_RUN_REFUSAL = "Test run: writes are blocked and were not executed.";

export type DryRunBlockedKind =
  | "repository_write"
  | "pull_request"
  | "connector_write"
  | "unknown_write";

export interface DryRunBlockedAction {
  /** The test run that refused this action. */
  runId: string;
  kind: DryRunBlockedKind;
  /** Host, path or action name — never a credential or request body. */
  target: string;
  at: number;
}

/** True when a test run may not perform this action. */
export function dryRunBlocksWrite(writeEffect: "read_only" | "may_mutate" | "unknown"): boolean {
  return writeEffect !== "read_only";
}

/** Only a replayable, non-mutating repository read may reach GitHub. */
export function dryRunAllowsRepositoryRequest(method: string, pathname: string): boolean {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD") return true;
  return verb === "POST" && pathname.toLowerCase().endsWith("/git-upload-pack");
}
