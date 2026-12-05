import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import type { SlackSyncState } from "@shiba/shared";
import { Card } from "../settings-ui";

function request(workspaceId: string, path: string, init?: RequestInit) {
  return fetch(path, { credentials: "same-origin", cache: "no-store", ...init, headers: { "X-Shiba-Workspace": workspaceId, ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
}
const rid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 24);

function outboundGuidance(status: string): string {
  if (status === "pending") return "Queued for the next durable sync retry.";
  if (status === "sending") return "Delivery is in progress; do not send another copy.";
  if (status === "unknown") return "Teams did not confirm the outcome. Shiba does not automatically repeat it because that could duplicate the reply.";
  if (status === "blocked") return "Reconnect the Teams connection or member account before this reply can send.";
  if (status === "failed") return "Microsoft Graph rejected this reply. Correct the channel or account state before sending another reply.";
  return "Waiting for sync.";
}

export function TeamsSyncSection({ workspaceId }: { workspaceId: string }): JSX.Element {
  const [state, setState] = useState<SlackSyncState | null>(null);
  const [rooms, setRooms] = useState<Array<{ roomId: string; title: string }>>([]);
  const [roomId, setRoomId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [channelId, setChannelId] = useState("");
  const [channelName, setChannelName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await request(workspaceId, "/api/teams/sync");
      const body = await response.json() as SlackSyncState & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Teams sync unavailable.");
      setState(body); setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Teams sync unavailable."); }
  }, [workspaceId]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 5000); return () => window.clearInterval(timer); }, [load]);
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
      if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status}).`);
      if (payload.authorizationUrl) window.location.assign(payload.authorizationUrl); else await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const link = async (event: FormEvent) => { event.preventDefault(); await post("/api/teams/sync/links", { roomId, teamId: teamId.trim(), channelId: channelId.trim(), ...(channelName.trim() ? { channelName: channelName.trim() } : {}), history: true }); setTeamId(""); setChannelId(""); setChannelName(""); };
  const connection = state?.connection ?? null;
  return <Card>
    <div className="border-b border-[var(--border-1)] px-5 py-4">
      <h3 className="text-sm font-semibold text-[var(--fg)]">Teams channel sync</h3>
      <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">Keep one Teams channel and one Shiba room synchronized. Tokens remain encrypted in the Worker and are never shown here.</p>
    </div>
    <div className="space-y-4 px-5 py-4">
      {error ? <div className="rounded-lg border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-[color-mix(in_oklch,var(--destructive)_8%,transparent)] px-3 py-2 text-xs text-[var(--destructive)]">{error}</div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-1)] bg-[var(--input)] px-3 py-3">
        <div><div className="text-xs font-medium text-[var(--fg)]">Workspace connection</div><div className="text-xs text-[var(--muted-foreground-2)]">{connection ? `${connection.externalWorkspaceId} · ${connection.status}` : "Not connected"}</div></div>
        {state?.canManage ? <div className="flex gap-2">
          {!connection || connection.status !== "connected" ? <button type="button" disabled={busy} onClick={() => void post("/api/teams/sync/connect", { requestId: rid() })} className="rounded-md bg-[var(--primary)] px-3 py-2 text-xs font-medium text-[var(--primary-foreground)] disabled:opacity-50">Connect</button> : <button type="button" disabled={busy} onClick={() => void post("/api/teams/sync/disconnect")} className="rounded-md border border-[var(--border-2)] px-3 py-2 text-xs text-[var(--fg)] disabled:opacity-50">Disconnect</button>}
        </div> : null}
      </div>
      {connection?.status === "connected" ? <>
        {state?.canManage ? <form onSubmit={(event) => void link(event)} className="grid gap-2 rounded-lg border border-[var(--border-1)] p-3 md:grid-cols-[1fr_1fr_1fr_1fr_auto]">
          <select aria-label="Shiba room" value={roomId} onChange={(event) => setRoomId(event.target.value)} className="rounded-md border border-[var(--border-2)] bg-[var(--input)] px-3 py-2 text-xs text-[var(--fg)]">{rooms.map((room) => <option key={room.roomId} value={room.roomId}>{room.title}</option>)}</select>
          <input aria-label="Teams team ID" value={teamId} onChange={(event) => setTeamId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" className="rounded-md border border-[var(--border-2)] bg-[var(--input)] px-3 py-2 text-xs text-[var(--fg)]" />
          <input aria-label="Teams channel ID" value={channelId} onChange={(event) => setChannelId(event.target.value)} placeholder="19:abcdef@thread.tacv2" className="rounded-md border border-[var(--border-2)] bg-[var(--input)] px-3 py-2 text-xs text-[var(--fg)]" />
          <input aria-label="Teams channel name" value={channelName} onChange={(event) => setChannelName(event.target.value)} placeholder="General (optional)" className="rounded-md border border-[var(--border-2)] bg-[var(--input)] px-3 py-2 text-xs text-[var(--fg)]" />
          <button type="submit" disabled={busy || !roomId || !teamId.trim() || !channelId.trim()} className="rounded-md bg-[var(--primary)] px-3 py-2 text-xs font-medium text-[var(--primary-foreground)] disabled:opacity-50">Link channel</button>
        </form> : null}
        <div className="space-y-2">{(state?.links ?? []).map((item) => <div key={item.linkId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-1)] px-3 py-2">
          <div className="min-w-0"><div className="text-xs font-medium text-[var(--fg)]">{item.externalChannelName ?? item.externalChannelId}</div><div className="text-[11px] text-[var(--muted-foreground-2)]">{item.state} · history {item.historyPercent}%{item.retryAfterAt && item.retryAfterAt > Date.now() ? " · rate limited" : ""}{item.lastError ? ` · ${item.lastError}` : ""}</div></div>
          {state?.canManage && item.state !== "unlinked" ? <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void post(`/api/teams/sync/links/${encodeURIComponent(item.linkId)}/backfill`, { resume: true })} className="rounded-md border border-[var(--border-2)] px-2 py-1.5 text-[11px] text-[var(--fg)]">Resume history</button><button type="button" disabled={busy} onClick={() => void post(`/api/teams/sync/links/${encodeURIComponent(item.linkId)}/unlink`)} className="rounded-md border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] px-2 py-1.5 text-[11px] text-[var(--destructive)]">Unlink</button></div> : null}
        </div>)}{state?.links.length === 0 ? <div className="text-xs text-[var(--muted-foreground-2)]">No linked channels yet.</div> : null}</div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-1)] bg-[var(--input)] px-3 py-3">
          <div><div className="text-xs font-medium text-[var(--fg)]">Reply as yourself</div><div className="text-xs text-[var(--muted-foreground-2)]">{state?.memberAccount?.status === "active" ? `Connected as Teams user ${state.memberAccount.externalUserId}` : "Connect your Teams account so room replies are sent as you."}</div></div>
          {state?.memberAccount?.status === "active" ? <button type="button" disabled={busy} onClick={() => void post("/api/teams/sync/member/disconnect", { requestId: rid(), action: "disconnect", consent: true })} className="rounded-md border border-[var(--border-2)] px-3 py-2 text-xs text-[var(--fg)]">Disconnect account</button> : <button type="button" disabled={busy} onClick={() => void post("/api/teams/sync/member/begin", { requestId: rid(), consent: true })} className="rounded-md bg-[var(--primary)] px-3 py-2 text-xs font-medium text-[var(--primary-foreground)] disabled:opacity-50">Connect Teams account</button>}
        </div>
        {state?.memberAccount?.status === "active" ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-1)] bg-[var(--input)] px-3 py-3">
          <div className="max-w-xl"><div className="text-xs font-medium text-[var(--fg)]">Direct-message sync</div><div className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground-2)]">{state.memberAccount.dmOptIn ? "Enabled only for your account. Teams chats are copied into private rooms visible to you, not the workspace." : "Off by default. Enabling it reauthorizes your Teams account with delegated chat read/write scope and starts near-live polling; Microsoft does not provide per-chat OAuth grants."}</div></div>
          {state.memberAccount.dmOptIn ? <button type="button" disabled={busy} onClick={() => void post("/api/teams/sync/member/dm", { requestId: rid(), enabled: false, consent: true })} className="rounded-md border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] px-3 py-2 text-xs text-[var(--destructive)]">Revoke DM sync</button> : <button type="button" disabled={busy} onClick={() => void post("/api/teams/sync/member/dm/begin", { requestId: rid(), enabled: true, consent: true })} className="rounded-md border border-[var(--border-2)] px-3 py-2 text-xs text-[var(--fg)] disabled:opacity-50">Enable DM sync</button>}
        </div> : null}
        {(state?.dmLinks?.length ?? 0) > 0 ? <div className="rounded-lg border border-[var(--border-1)] px-3 py-2 text-[11px] text-[var(--muted-foreground-2)]">{state?.dmLinks?.length} private DM mirror{state?.dmLinks?.length === 1 ? "" : "s"} · {(state?.dmLinks ?? []).filter((item) => item.state === "syncing").length} syncing</div> : null}
        {state?.health ? <section className="rounded-lg border border-[var(--border-1)] px-3 py-3" aria-label="Teams sync health">
          <div className="text-xs font-medium text-[var(--fg)]">Sync health</div>
          <div className="mt-2 grid gap-2 text-[11px] text-[var(--muted-foreground-2)] sm:grid-cols-3">
            <span>{state.health.eventVolume24h} events / 24h</span><span>{state.health.inboundBacklog} inbound backlog</span><span>{state.health.outboundPending + state.health.operationPending} outbound pending</span>
            <span>{state.health.rateLimitedLinks} rate limited</span><span>{state.health.pausedLinks} paused links</span><span>{state.health.outboundUnknown} uncertain deliveries</span>
          </div>
          {state.health.remediation.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">{state.health.remediation.slice(0, 3).map((item) => <li key={item}>{item}</li>)}</ul> : null}
        </section> : null}
        {(state?.outbound ?? []).filter((item) => item.status !== "sent").length > 0 ? <section className="space-y-2" aria-label="Pending outbound replies">
          <div className="text-xs font-medium text-[var(--fg)]">Pending outbound replies</div>
          {(state?.outbound ?? []).filter((item) => item.status !== "sent").slice(0, 3).map((item) => <div key={item.outboundId} className="rounded-lg border border-[var(--border-1)] bg-[var(--input)] px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-[var(--fg)]">Room reply {item.messageId}</div>
              <span className="rounded-full border border-[var(--border-2)] px-2 py-0.5 text-[11px] capitalize text-[var(--muted-foreground-2)]">{item.status}</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">{outboundGuidance(item.status)}{item.error ? ` Last error: ${item.error}` : ""}</p>
          </div>)}
        </section> : null}
      </> : null}
    </div>
  </Card>;
}
