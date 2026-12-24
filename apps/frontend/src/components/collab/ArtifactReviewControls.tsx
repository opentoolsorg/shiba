import { useCallback, useEffect, useState } from "react";

interface ArtifactReviewState {
  status: string;
  revision: number;
  note?: string;
}

function isArtifactReviewState(review: unknown): review is ArtifactReviewState {
  return !!review && typeof review === "object" &&
    "status" in review && typeof review.status === "string" &&
    "revision" in review && typeof review.revision === "number" &&
    Number.isSafeInteger(review.revision) && review.revision >= 0 &&
    (!("note" in review) || typeof review.note === "string");
}

export function ArtifactReviewControls({ artifactUrl, workspaceId }: { artifactUrl: string; workspaceId?: string }) {
  const reviewUrl = `${artifactUrl}/review`;
  const [review, setReview] = useState<ArtifactReviewState | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(true);
  const [reviewCurrent, setReviewCurrent] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch(reviewUrl, {
      credentials: "same-origin",
      headers: workspaceId ? { "X-Shiba-Workspace": workspaceId } : undefined,
      signal,
    });
    if (!res.ok) throw new Error("Could not load the latest review.");
    const data = (await res.json()) as { review?: ArtifactReviewState } | null;
    if (!isArtifactReviewState(data?.review)) throw new Error("Could not load the latest review.");
    return data.review;
  }, [reviewUrl, workspaceId]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then((latest) => {
      if (controller.signal.aborted) return;
      setReview(latest);
      setReviewCurrent(true);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Could not load the latest review.");
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [load]);
  const refresh = async (message = "") => {
    setReviewCurrent(false);
    setError(message);
    try {
      const latest = await load();
      if (review && latest.revision < review.revision) throw new Error("Review revision moved backwards.");
      setReview(latest);
      setReviewCurrent(true);
    } catch {
      setError(message ? `${message} Could not refresh the latest review.` : "Could not refresh the latest review.");
    }
  };
  const decide = async (status: "approved" | "changes_requested") => {
    if (busy || !reviewCurrent || !review) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(reviewUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}) },
        body: JSON.stringify({
          status,
          expectedRevision: review.revision,
          ...(status === "changes_requested" ? { note } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        deliverable?: { review?: ArtifactReviewState };
      } | null;
      if (!res.ok) {
        await refresh(data?.error ?? "Review could not be saved.");
        return;
      }
      const saved = data?.deliverable?.review;
      if (!isArtifactReviewState(saved) || saved.revision <= review.revision) throw new Error("Missing saved review revision.");
      setReview(saved);
      if (status === "changes_requested") setNote("");
    } catch {
      await refresh("The review may have been saved. Check the latest review before trying again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1 align-middle">
      {review && reviewCurrent && (
        <span>
          review: {review.status.replace(/_/g, " ")}
          {review.note ? ` — ${review.note}` : ""}
        </span>
      )}
      <button
        type="button"
        disabled={busy || !reviewCurrent}
        onClick={() => void decide("approved")}
        className="min-h-[44px] rounded-md border border-(--border-1) bg-(--card) px-1 underline disabled:opacity-50"
      >
        Approve revision
      </button>
      <input
        aria-label="Requested change note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="change note"
        className="min-h-[44px] w-28 rounded-md border border-(--border-1) bg-(--card) px-1"
      />
      <button
        type="button"
        disabled={busy || !reviewCurrent || !note.trim()}
        onClick={() => void decide("changes_requested")}
        className="min-h-[44px] rounded-md border border-(--border-1) bg-(--card) px-1 underline disabled:opacity-50"
      >
        Request change
      </button>
      {!reviewCurrent && !busy && (
        <button
          type="button"
          className="min-h-[44px] rounded-md border border-(--border-1) bg-(--card) px-1 underline"
          onClick={() => {
            setBusy(true);
            void refresh().finally(() => setBusy(false));
          }}
        >
          Refresh review
        </button>
      )}
      {error && <span role="status">{error}</span>}
    </span>
  );
}
