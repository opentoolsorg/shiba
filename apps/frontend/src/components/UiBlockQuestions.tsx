import { useEffect, useState } from "react";
import type { UiAnswer } from "@shiba/shared";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS, readErrorText } from "../polling";
import { UiBlockCard } from "./UiBlockCard";

interface Question { runId?: string; blockId: string; block: unknown; fallbackText: string; status: "pending" | "answered" | "cancelled"; answer?: UiAnswer }

/** `blockId` shows one question of the run instead of all of them. `shown` is false while the thread hides this part: it reads once, and polls only after it shows. */
export function UiBlockQuestions({ runId, sessionId, blockId, shown = true }: { runId: string; sessionId?: string; blockId?: string; shown?: boolean }) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const query = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
        const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/ui-blocks${query}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)]) });
        if (!response.ok) throw new Error(`Questions request failed: ${response.status}`);
        const body = await response.json() as { questions?: Question[] };
        if (!controller.signal.aborted) { setQuestions(body.questions ?? []); setError(null); }
      } catch (caught) {
        if (!controller.signal.aborted) setError(readErrorText(caught, "Questions could not be loaded."));
      }
    };
    const poll = shown ? createCompletionDrivenPoll({ intervalMs: 3000, load, pause: documentVisibilityPause() }) : undefined;
    if (!shown) void load();
    return () => { controller.abort(); poll?.stop(); };
  }, [runId, sessionId, shown]);
  return <section aria-label="Interactive questions">
    {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
    {questions.filter((question) => !blockId || question.blockId === blockId).map((question) => <UiBlockCard key={`${question.runId ?? runId}:${question.blockId}`} {...question} runId={question.runId ?? runId} sessionId={sessionId} />)}
  </section>;
}
