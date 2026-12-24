import { useEffect, useState } from "react";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../polling";

/** A question an employee asked on one of the viewer's runs, still waiting for an answer. */
export interface PendingQuestion {
  runId: string;
  askId: string;
  prompt: string;
  updatedAt: number;
}

export function isPendingQuestion(value: unknown): value is PendingQuestion {
  const item = value as Partial<PendingQuestion> | null;
  return typeof item?.runId === "string" && typeof item.askId === "string" && typeof item.prompt === "string" && typeof item.updatedAt === "number";
}

/** Reads the personal Needs you questions; a failed read keeps the last known list. */
export function usePendingQuestions(enabled: boolean, intervalMs = 15_000): PendingQuestion[] {
  const [questions, setQuestions] = useState<PendingQuestion[]>([]);
  useEffect(() => {
    if (!enabled) {
      setQuestions([]);
      return;
    }
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch("/api/needs-you", { credentials: "same-origin", cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)]) });
        if (!response.ok) return;
        const body = await response.json() as { questions?: unknown[] };
        if (!controller.signal.aborted) setQuestions((body.questions ?? []).filter(isPendingQuestion));
      } catch {
        // Questions stay as last read; the run itself still shows its own state.
      }
    };
    const poll = createCompletionDrivenPoll({ intervalMs, load, pause: documentVisibilityPause() });
    return () => { controller.abort(); poll.stop(); };
  }, [enabled, intervalMs]);
  return questions;
}
