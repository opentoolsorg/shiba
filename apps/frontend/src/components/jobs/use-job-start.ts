import type { AgentJob } from "@shiba/shared";
import { useState } from "react";

/**
 * Starts one job, and holds its busy state and its error.
 * `onDone` runs after success and after failure, because a failed job is also listed.
 */
export function useJobStart(onDone: (job: AgentJob | null) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(start: () => Promise<AgentJob>) {
    setBusy(true);
    setError(null);
    try {
      onDone(await start());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The job could not start.");
      onDone(null);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}
