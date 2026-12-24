import { useCallback, useEffect, useState } from "react";
import { memberIdentityLabel } from "../../team-workspaces-client";
import { EmptyState } from "../ui/EmptyState";

interface CoordinationMember {
  actorId: string;
  displayName: string;
  userId?: string;
  actorKind: "human" | "agent";
}

export interface CoordinationDelivery {
  deliveryId: string;
  roomId: string;
  sourceProposalId: string;
  sourceReviewApprovalId: string;
  requestingActorId: string;
  targetActorId: string;
  requestedByUserId: string;
  request: string;
  result: string;
  resultDigest: string;
  state: "pending" | "delivered";
  createdAt: number;
  deliveredAt: number | null;
  deliveredMessageId: string | null;
}

interface Props {
  roomId: string;
  workspaceId?: string;
  members: CoordinationMember[];
  onDelivered?: () => void;
}

function memberName(members: CoordinationMember[], actorId: string): string {
  const member = members.find((item) => item.actorId === actorId);
  return member ? member.displayName : actorId;
}

function when(at: number | null): string {
  return at === null ? "" : new Date(at).toLocaleString();
}

function workspaceHeaders(workspaceId?: string): Record<string, string> {
  return workspaceId ? { "X-Shiba-Workspace": workspaceId } : {};
}

async function readDeliveries(roomId: string, workspaceId?: string): Promise<CoordinationDelivery[]> {
  const response = await fetch(`/api/collaboration/rooms/${encodeURIComponent(roomId)}/coordination-deliveries`, { credentials: "same-origin", headers: workspaceHeaders(workspaceId) });
  const payload = (await response.json().catch(() => ({}))) as { deliveries?: CoordinationDelivery[]; error?: string };
  if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload.deliveries ?? [];
}

export function CoordinationAuditPanel({ roomId, workspaceId, members, onDelivered }: Props) {
  const [deliveries, setDeliveries] = useState<CoordinationDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDeliveries(await readDeliveries(roomId, workspaceId));
      setError("");
    } catch (cause) {
      setDeliveries([]);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [roomId, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const deliver = async (deliveryId: string) => {
    setBusy(deliveryId);
    try {
      const response = await fetch(`/api/collaboration/rooms/${encodeURIComponent(roomId)}/coordination-deliveries`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...workspaceHeaders(workspaceId) },
        body: JSON.stringify({ deliveryId }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
      await load();
      onDelivered?.();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  };

  return (
    <div data-testid="coordination-audit">
      <h3 className="mb-2 text-xs font-semibold">Coordination audit</h3>
      <p className="mb-3 text-xs text-(--ink-2)">
        Review-only results between employees. A person delivers each one into this room; nothing is sent outside Shiba.
      </p>
      {error && <p role="alert" className="mb-2 text-xs text-(--danger-fg)">{error}</p>}
      {loading ? (
        <p className="text-xs text-(--ink-2)">Loading coordination results…</p>
      ) : deliveries.length === 0 ? (
        <EmptyState title="No coordination results" description="When a reviewed employee request has a result, it appears here for you to deliver." />
      ) : (
        <ul className="flex flex-col gap-2">
          {deliveries.map((delivery) => (
            <li key={delivery.deliveryId} data-testid="coordination-entry" className="min-w-0 rounded-lg border border-(--line) bg-(--card) p-2 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <strong className="truncate">{memberName(members, delivery.requestingActorId)} → {memberName(members, delivery.targetActorId)}</strong>
                <span className="shrink-0 text-(--ink-2)">{delivery.state === "delivered" ? "Delivered" : "Needs delivery"}</span>
              </div>
              <p className="mt-1 wrap-break-word"><span className="font-semibold">Asked: </span>{delivery.request}</p>
              <p className="mt-1 wrap-break-word"><span className="font-semibold">Result: </span>{delivery.result}</p>
              <p className="mt-1 wrap-break-word text-(--ink-2)">
                Requested by {memberIdentityLabel(members.find((item) => item.actorKind === "human" && item.userId === delivery.requestedByUserId)?.displayName, delivery.requestedByUserId)} · recorded {when(delivery.createdAt)}
              </p>
              {delivery.state === "delivered" ? (
                <p className="mt-1 wrap-break-word text-(--ink-2)">Delivered to this room {when(delivery.deliveredAt)}</p>
              ) : (
                <button
                  type="button"
                  disabled={busy === delivery.deliveryId}
                  onClick={() => void deliver(delivery.deliveryId)}
                  className="mt-2 min-h-11 rounded-full border border-(--line) px-2 disabled:opacity-50"
                >
                  {busy === delivery.deliveryId ? "Delivering…" : "Deliver to room"}
                </button>
              )}
              <p className="mt-1 break-all font-mono text-[12px] text-(--ink-2)">Result SHA-256 {delivery.resultDigest}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
