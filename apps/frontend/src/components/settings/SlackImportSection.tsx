import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import type { SlackImportJob } from "@shiba/shared";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../../polling";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { Card } from "../settings-ui";

interface RoomOption {
  roomId: string;
  title: string;
}

export function SlackImportSection({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [roomId, setRoomId] = useState("");
  const [slackTeamId, setSlackTeamId] = useState("");
  const [slackChannelId, setSlackChannelId] = useState("");
  const [job, setJob] = useState<SlackImportJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reloadRooms = useCallback(() => {
    void fetch("/api/collaboration/rooms", { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId) })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { rooms?: RoomOption[] };
        setRooms(body.rooms ?? []);
        if (!roomId && body.rooms?.[0]?.roomId) setRoomId(body.rooms[0].roomId);
      })
      .catch(() => {});
  }, [roomId, workspaceId]);

  useEffect(() => {
    reloadRooms();
  }, [reloadRooms]);

  const refreshJob = useCallback(
    (jobId: string) =>
      fetch(`/api/slack-import/${encodeURIComponent(jobId)}`, {
        credentials: "same-origin",
        cache: "no-store",
        headers: teamWorkspaceHeaders(workspaceId),
        signal: AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS),
      })
        .then(async (response) => {
          if (!response.ok) return;
          const body = (await response.json()) as { job?: SlackImportJob };
          if (body.job) setJob(body.job);
        })
        .catch(() => {}),
    [workspaceId],
  );

  useEffect(() => {
    if (!job?.jobId || job.status === "completed" || job.status === "cancelled" || job.status === "failed") {
      return;
    }
    const poll = createCompletionDrivenPoll({ intervalMs: 3_000, waitFirst: true, load: () => refreshJob(job.jobId), pause: documentVisibilityPause() });
    return () => poll.stop();
  }, [job?.jobId, job?.status, refreshJob]);

  const startImport = async (event: FormEvent) => {
    event.preventDefault();
    if (!roomId.trim() || !slackTeamId.trim() || !slackChannelId.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/slack-import", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
        body: JSON.stringify({
          roomId: roomId.trim(),
          slackTeamId: slackTeamId.trim(),
          slackChannelId: slackChannelId.trim(),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { job?: SlackImportJob; error?: string };
      if (!response.ok) throw new Error(body.error ?? `Import failed (${response.status}).`);
      if (body.job) setJob(body.job);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const cancelJob = async () => {
    if (!job?.jobId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/slack-import/${encodeURIComponent(job.jobId)}/cancel`, {
        method: "POST",
        credentials: "same-origin",
        headers: teamWorkspaceHeaders(workspaceId),
      });
      const body = (await response.json().catch(() => ({}))) as { job?: SlackImportJob; error?: string };
      if (!response.ok) throw new Error(body.error ?? `Cancel failed (${response.status}).`);
      if (body.job) setJob(body.job);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error ? <LoadErrorState message={error} onRetry={reloadRooms} /> : null}
      <Card>
        <form onSubmit={(event) => void startImport(event)} className="flex flex-col gap-3 px-4 py-4">
          <p className="text-xs text-(--muted-foreground-2)">
            Import Slack channel history into a collaboration room. Requires workspace Slack configuration.
          </p>
          <label className="flex flex-col gap-1 text-xs text-(--fg)">
            Target room
            <select
              aria-label="Slack import target room"
              value={roomId}
              onChange={(event) => setRoomId(event.target.value)}
              className="min-h-11 rounded-(--radius-control) border border-(--border-1) bg-(--input) px-2 text-sm"
            >
              {rooms.length === 0 ? <option value="">No rooms yet</option> : null}
              {rooms.map((room) => (
                <option key={room.roomId} value={room.roomId}>
                  {room.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-(--fg)">
            Slack team ID
            <input
              aria-label="Slack team ID"
              value={slackTeamId}
              onChange={(event) => setSlackTeamId(event.target.value)}
              className="min-h-11 rounded-(--radius-control) border border-(--border-1) bg-(--input) px-2 font-mono text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-(--fg)">
            Slack channel ID
            <input
              aria-label="Slack channel ID"
              value={slackChannelId}
              onChange={(event) => setSlackChannelId(event.target.value)}
              className="min-h-11 rounded-(--radius-control) border border-(--border-1) bg-(--input) px-2 font-mono text-sm"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !roomId || !slackTeamId.trim() || !slackChannelId.trim()}
            className="self-start rounded-full border border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] bg-(--primary-soft) px-3 py-2 text-xs font-semibold text-(--text-link) disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start Slack import"}
          </button>
        </form>
      </Card>
      {job ? (
        <Card>
          <div className="space-y-2 px-4 py-3 text-xs">
            <p className="font-mono text-(--fg)">Job {job.jobId}</p>
            <p className="text-(--muted-foreground-2)">
              Status: {job.status} · imported {job.importedCount}
              {job.cursorTs ? ` · cursor ${job.cursorTs}` : ""}
            </p>
            {(job.status === "pending" || job.status === "running") && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void cancelJob()}
                className="rounded-full border border-(--border-1) px-2 py-1 text-[12px]"
              >
                Cancel import
              </button>
            )}
          </div>
        </Card>
      ) : null}
    </div>
  );
}