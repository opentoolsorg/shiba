import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import type { SlackImportJob, SlackSyncState } from "@shiba/shared";
import { Card } from "../settings-ui";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS, readErrorText } from "../../polling";

function request(workspaceId: string, path: string, init?: RequestInit) {
  return fetch(path, { credentials: "same-origin", cache: "no-store", ...init, headers: { "X-Shiba-Workspace": workspaceId, ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
}
const rid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 24);

function outboundGuidance(status: string): string {
  if (status === "pending") return "Queued for the next durable sync retry.";
  if (status === "sending") return "Delivery is in progress; do not send another copy.";
  if (status === "unknown") return "Slack did not confirm the outcome. Shiba does not automatically repeat it because that could duplicate the reply.";
  if (status === "blocked") return "Reconnect the Slack installation or member account before this reply can send.";
  if (status === "failed") return "Slack rejected this reply. Correct the channel or account state before sending another reply.";
  return "Waiting for sync.";
}

const IMPORT_STATUS: Record<SlackImportJob["status"], string> = { running: "Copying", completed: "Copied", cancelled: "Stopped", failed: "Not finished" };
const ERROR_TEXT: Record<string, string> = {
  slack_import_channel_linked: "This channel is already linked to this room, and the link copies its history.",
  slack_import_running: "Shiba is copying this channel into this room now.",
  slack_import_not_running: "This copy already ended.",
  slack_import_unavailable: "This server cannot copy channels, because its import workflow is not set up.",
  slack_sync_installation_required: "An owner must first install the Shiba app in Slack, on this page.",
  slack_sync_unavailable: "Shiba could not do this now. Try again.",
  slack_sync_connection_disconnected: "Slack is no longer connected. Connect it again.",
  slack_sync_request_invalid: "Check the channel ID. It starts with C or G, such as C0123456789.",
  slack_sync_room_unavailable: "You are not in this room any more. Choose another room.",
};

export function SlackSyncSection({ workspaceId }: { workspaceId: string }): JSX.Element {
  const [state, setState] = useState<SlackSyncState | null>(null);
  const [rooms, setRooms] = useState<Array<{ roomId: string; title: string }>>([]);
  const [roomId, setRoomId] = useState("");
  const [channelId, setChannelId] = useState("");
  const [channelName, setChannelName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await request(workspaceId, "/api/slack/sync", { signal: AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS) });
      const body = await response.json() as SlackSyncState & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Slack sync unavailable.");
      setState(body); setLoadError(null);
    } catch (cause) { setLoadError(readErrorText(cause, "Slack sync unavailable.")); }
  }, [workspaceId]);
  useEffect(() => {
    const poll = createCompletionDrivenPoll({ intervalMs: 5_000, load, pause: documentVisibilityPause() });
    return () => poll.stop();
  }, [load]);
  useEffect(() => {
    void request(workspaceId, "/api/collaboration/rooms").then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { rooms?: Array<{ roomId: string; title: string }> };
      setRooms(body.rooms ?? []); if (!roomId && body.rooms?.[0]) setRoomId(body.rooms[0].roomId);
    }).catch(() => {});
  }, [workspaceId, roomId]);
  const post = async (path: string, body: unknown = {}) => {
    setBusy(true); setError(null);
    try {
      const response = await request(workspaceId, path, { method: "POST", body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({})) as { error?: string; authorizationUrl?: string };
      if (!response.ok) throw new Error(ERROR_TEXT[payload.error ?? ""] ?? payload.error ?? `Request failed (${response.status}).`);
      if (payload.authorizationUrl) window.location.assign(payload.authorizationUrl); else await load();
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); void load(); return false; } finally { setBusy(false); }
  };
  const clearChannel = () => { setChannelId(""); setChannelName(""); };
  const link = async (event: FormEvent) => { event.preventDefault(); if (await post("/api/slack/sync/links", { roomId, channelId: channelId.trim(), ...(channelName.trim() ? { channelName: channelName.trim() } : {}), history: true })) clearChannel(); };
  const copyOnce = async () => { if (await post("/api/slack/sync/imports", { roomId, channelId: channelId.trim() })) clearChannel(); };
  const connection = state?.connection ?? null, imports = state?.imports ?? [], shownError = error ?? loadError;
  return <Card>
    <div className="border-b border-(--border-1) px-5 py-4">
      <h3 className="text-sm font-semibold text-(--fg)">Slack channel sync</h3>
      <p className="mt-1 text-xs text-(--muted-foreground-2)">Keep one Slack channel and one Shiba room synchronized. Tokens remain encrypted in the Worker and are never shown here.</p>
    </div>
    <div className="space-y-4 px-5 py-4">
      {shownError ? <div role="alert" className="rounded-lg border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-[color-mix(in_oklch,var(--destructive)_8%,transparent)] px-3 py-2 text-xs text-(--destructive)">{shownError}</div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--border-1) bg-(--input) px-3 py-3">
        <div><div className="text-xs font-medium text-(--fg)">Workspace connection</div><div className="text-xs text-(--muted-foreground-2)">{connection ? `${connection.externalWorkspaceId} · ${connection.status}` : "Not connected"}</div></div>
        {state?.canManage ? <div className="flex gap-2">
          {!connection || connection.status !== "connected" ? <button type="button" disabled={busy} onClick={() => void post("/api/slack/sync/connect", { requestId: rid() })} className="rounded-full bg-(--primary) px-3 py-2 text-xs font-medium text-(--primary-text) disabled:opacity-50">Connect</button> : <button type="button" disabled={busy} onClick={() => void post("/api/slack/sync/disconnect")} className="rounded-full border border-(--border-2) px-3 py-2 text-xs text-(--fg) disabled:opacity-50">Disconnect</button>}
        </div> : null}
      </div>
      {connection?.status === "connected" ? <>
        {state?.canManage ? <form onSubmit={(event) => void link(event)} onChange={() => setError(null)} className="grid gap-2 rounded-lg border border-(--border-1) p-3 md:grid-cols-[1fr_1fr_1fr_auto_auto]">
          <select aria-label="Shiba room" value={roomId} onChange={(event) => setRoomId(event.target.value)} className="rounded-md border border-(--border-2) bg-(--input) px-3 py-2 text-xs text-(--fg)">{rooms.map((room) => <option key={room.roomId} value={room.roomId}>{room.title}</option>)}</select>
          <input aria-label="Slack channel ID" value={channelId} onChange={(event) => setChannelId(event.target.value)} placeholder="C0123456789" className="rounded-md border border-(--border-2) bg-(--input) px-3 py-2 text-xs text-(--fg)" />
          <input aria-label="Slack channel name" maxLength={160} value={channelName} onChange={(event) => setChannelName(event.target.value)} placeholder="#general (optional)" className="rounded-md border border-(--border-2) bg-(--input) px-3 py-2 text-xs text-(--fg)" />
          <button type="submit" disabled={busy || !roomId || !channelId.trim()} className="rounded-full bg-(--primary) px-3 py-2 text-xs font-medium text-(--primary-text) disabled:opacity-50">Link channel</button>
          <button type="button" disabled={busy || !roomId || !channelId.trim()} onClick={() => void copyOnce()} className="rounded-full border border-(--border-2) px-3 py-2 text-xs text-(--fg) disabled:opacity-50">Copy history once</button>
          <p className="text-[12px] text-(--muted-foreground-2) md:col-span-full"><strong>Link channel</strong> copies the history and then keeps both sides in sync. <strong>Copy history once</strong> copies the messages that are in Slack now, and nothing after that. Everyone in the room can read them.</p>
        </form> : null}
        {imports.length > 0 ? <section className="space-y-2" aria-label="Copied Slack channels">
          <div className="text-xs font-medium text-(--fg)">Copied channels</div>
          {imports.map((item) => <div key={item.jobId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--border-1) px-3 py-2">
            <div className="min-w-0"><div className="text-xs font-medium text-(--fg)">{item.slackChannelId} to {rooms.find((room) => room.roomId === item.roomId)?.title ?? "a room"}</div><div role="status" className="text-[12px] text-(--muted-foreground-2)">{IMPORT_STATUS[item.status]} · {item.importedCount} {item.importedCount === 1 ? "message" : "messages"}{item.error ? ` · ${item.error}` : ""}</div></div>
            {item.status === "running" ? <button type="button" aria-label={`Stop the copy of ${item.slackChannelId}`} disabled={busy} onClick={() => void post(`/api/slack/sync/imports/${encodeURIComponent(item.jobId)}/cancel`)} className="rounded-full border border-(--border-2) px-2 py-1.5 text-[12px] text-(--fg)">Stop</button> : null}
          </div>)}
        </section> : null}
        <div className="space-y-2">{(state?.links ?? []).map((item) => <div key={item.linkId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--border-1) px-3 py-2">
          <div className="min-w-0"><div className="text-xs font-medium text-(--fg)">{item.externalChannelName ?? item.externalChannelId}</div><div className="text-[12px] text-(--muted-foreground-2)">{item.state} · history {item.historyPercent}%{item.retryAfterAt && item.retryAfterAt > Date.now() ? " · rate limited" : ""}{item.lastError ? ` · ${item.lastError}` : ""}</div></div>
          {state?.canManage && item.state !== "unlinked" ? <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void post(`/api/slack/sync/links/${encodeURIComponent(item.linkId)}/backfill`, { resume: true })} className="rounded-full border border-(--border-2) px-2 py-1.5 text-[12px] text-(--fg)">Resume history</button><button type="button" disabled={busy} onClick={() => void post(`/api/slack/sync/links/${encodeURIComponent(item.linkId)}/unlink`)} className="rounded-full border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] px-2 py-1.5 text-[12px] text-(--destructive)">Unlink</button></div> : null}
        </div>)}{state?.links.length === 0 ? <div className="text-xs text-(--muted-foreground-2)">No linked channels yet.</div> : null}</div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--border-1) bg-(--input) px-3 py-3">
          <div><div className="text-xs font-medium text-(--fg)">Reply as yourself</div><div className="text-xs text-(--muted-foreground-2)">{state?.memberAccount?.status === "active" ? `Connected as Slack user ${state.memberAccount.externalUserId}` : "Connect your Slack account so room replies are sent as you."}</div></div>
          {state?.memberAccount?.status === "active" ? <button type="button" disabled={busy} onClick={() => void post("/api/slack/sync/member/disconnect", { requestId: rid(), action: "disconnect", consent: true })} className="rounded-full border border-(--border-2) px-3 py-2 text-xs text-(--fg)">Disconnect account</button> : <button type="button" disabled={busy} onClick={() => void post("/api/slack/sync/member/begin", { requestId: rid(), consent: true })} className="rounded-full bg-(--primary) px-3 py-2 text-xs font-medium text-(--primary-text) disabled:opacity-50">Connect Slack account</button>}
        </div>
        {state?.memberAccount?.status === "active" ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--border-1) bg-(--input) px-3 py-3">
          <div className="max-w-xl"><div className="text-xs font-medium text-(--fg)">Direct-message sync</div><div className="mt-1 text-xs leading-relaxed text-(--muted-foreground-2)">{state.memberAccount.dmOptIn ? "Enabled only for your account. Slack DMs are copied into private rooms visible to you, not the workspace." : "Off by default. Enabling it reauthorizes your Slack account with reviewed DM, file, and reaction scopes and starts near-live polling; Slack does not provide per-DM OAuth grants."}</div></div>
          {state.memberAccount.dmOptIn ? <button type="button" disabled={busy} onClick={() => void post("/api/slack/sync/member/dm", { requestId: rid(), enabled: false, consent: true })} className="rounded-full border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] px-3 py-2 text-xs text-(--destructive)">Revoke DM sync</button> : <button type="button" disabled={busy} onClick={() => void post("/api/slack/sync/member/dm/begin", { requestId: rid(), enabled: true, consent: true })} className="rounded-full border border-(--border-2) px-3 py-2 text-xs text-(--fg) disabled:opacity-50">Enable DM sync</button>}
        </div> : null}
        {(state?.dmLinks?.length ?? 0) > 0 ? <div className="rounded-lg border border-(--border-1) px-3 py-2 text-[12px] text-(--muted-foreground-2)">{state?.dmLinks?.length} private DM mirror{state?.dmLinks?.length === 1 ? "" : "s"} · {(state?.dmLinks ?? []).filter((item) => item.state === "syncing").length} syncing</div> : null}
        {state?.health ? <section className="rounded-lg border border-(--border-1) px-3 py-3" aria-label="Slack sync health">
          <div className="text-xs font-medium text-(--fg)">Sync health</div>
          <div className="mt-2 grid gap-2 text-[12px] text-(--muted-foreground-2) sm:grid-cols-3">
            <span>{state.health.eventVolume24h} events / 24h</span><span>{state.health.inboundBacklog} inbound backlog</span><span>{state.health.outboundPending + state.health.operationPending} outbound pending</span>
            <span>{state.health.rateLimitedLinks} rate limited</span><span>{state.health.pausedLinks} paused links</span><span>{state.health.outboundUnknown} uncertain deliveries</span>
          </div>
          {state.health.remediation.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-(--muted-foreground-2)">{state.health.remediation.slice(0, 3).map((item) => <li key={item}>{item}</li>)}</ul> : null}
        </section> : null}
        {(state?.outbound ?? []).filter((item) => item.status !== "sent").length > 0 ? <section className="space-y-2" aria-label="Pending outbound replies">
          <div className="text-xs font-medium text-(--fg)">Pending outbound replies</div>
          {(state?.outbound ?? []).filter((item) => item.status !== "sent").slice(0, 3).map((item) => <div key={item.outboundId} className="rounded-lg border border-(--border-1) bg-(--input) px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-(--fg)">Room reply {item.messageId}</div>
              <span className="rounded-full border border-(--border-2) px-2 py-0.5 text-[12px] capitalize text-(--muted-foreground-2)">{item.status}</span>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-(--muted-foreground-2)">{outboundGuidance(item.status)}{item.error ? ` Last error: ${item.error}` : ""}</p>
          </div>)}
        </section> : null}
      </> : null}
    </div>
  </Card>;
}
