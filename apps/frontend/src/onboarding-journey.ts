/**
 * When the first-run flow may open by itself. Every input comes from state the
 * server already owns, so a reload or relaunch gives the same answer.
 *
 * A returned account opens the flow by itself only while it has no result yet:
 * anyone with a settled run, a finished journey, or a dismissal is left alone
 * and reaches the flow from the reminder instead.
 */
export function shouldOpenJourney(input: {
  activated: boolean;
  dismissed: boolean;
  hasSettledRun: boolean;
}): boolean {
  return !input.activated && !input.dismissed && !input.hasSettledRun;
}

/**
 * Views where an unfinished first run may open by itself. Chat is the default
 * landing, and the employees directory is where a new account arrives from a
 * direct link; Settings and operator surfaces stay untouched.
 */
export function opensFirstRunHere(view: string | null): boolean {
  return view === "threads" || view === "custom-agents";
}
