import type { JSX, ReactNode } from "react";
import { type CollaborationApi, type CollaborationExecutionHandoff, type Member, type MutateRoom, request, type RoomDetail } from "../../collaboration-client";
import { handoffElementId } from "./element-ids";
import { describeHandoffChain, handoffsLeftLabel, hopParticipantLabel } from "./handoff-chain";
import { memberLabel } from "./room-people";

/** The handoffs of the room, with the chain, the approval and the run of each. */
export function RoomHandoffList({ detail, workspaceId, activeRoomId, members, personLabel, busy, renderApproval, refresh, api, mutate }: {
  detail: RoomDetail;
  workspaceId?: string;
  activeRoomId: string;
  members: Member[];
  personLabel: (userId: string) => string;
  busy: boolean;
  renderApproval?: (handoff: CollaborationExecutionHandoff, refreshRoom: () => void) => ReactNode;
  refresh: (roomId: string) => Promise<void>;
  api: CollaborationApi;
  mutate: MutateRoom;
}): JSX.Element {
  return (
    <ul className="mt-3 flex flex-col gap-2">
      {detail.handoffs.map((handoff) => (
        <li
          key={handoff.handoffId}
          id={handoffElementId(workspaceId, activeRoomId, handoff.handoffId)}
          tabIndex={-1}
          className="rounded-lg border border-(--border-1) p-3 text-[12px] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)"
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="truncate">{handoff.taskId}</strong>
            <span>{handoff.status}</span>
          </div>
          <p className="mt-1 wrap-break-word text-(--muted-foreground-2)">
            {memberLabel(members.find((member) => member.actorId === handoff.senderActorId), "Former member")}
            {" handed to @"}{memberLabel(members.find((member) => member.actorId === handoff.recipientActorId), "Former member")}
          </p>
          {handoff.humanRequest && (
            <div className="my-2 border-t border-(--border-1) pt-2">
              <p className="font-semibold">Human assignment</p>
              <p className="mt-1 wrap-break-word">Assigned to {memberLabel(members.find((member) => member.actorId === handoff.recipientActorId), "Former member")}</p>
              <section aria-label="Assignment instructions"><p className="mt-1 whitespace-pre-wrap wrap-break-word">{handoff.humanRequest.instructions}</p></section>
              <p className="mt-1 wrap-break-word text-(--muted-foreground-2)">Requested by {personLabel(handoff.humanRequest.requestedByUserId)} · {handoff.humanRequest.messageCount} messages · {handoff.humanRequest.noteCount} notes</p>
              {handoff.humanRequest.messageCount + handoff.humanRequest.noteCount > 0 && <details className="mt-2"><summary className="min-h-11 cursor-pointer py-2">Frozen assignment context</summary><p className="whitespace-pre-wrap wrap-break-word">{handoff.humanRequest.task}</p></details>}
              <p className="mt-1 break-all font-mono text-[12px] text-(--muted-foreground-2)">SHA-256 {handoff.humanRequest.digest}</p>
            </div>
          )}
          {handoff.execution?.unavailable && !handoff.approvalId && <p className="my-2 text-(--muted-foreground-2)">Assignment context is unavailable. A source or membership changed.</p>}
          {(() => {
            const chain = describeHandoffChain(detail.handoffs, handoff.handoffId, members);
            return (
              <div className="mt-1 text-(--muted-foreground-2)">
                <ol aria-label="Handoff chain" className="flex flex-col gap-0.5">
                  {chain.earlierHopsHidden && <li className="text-(--muted-foreground-2)">Earlier handoffs are not shown</li>}
                  {chain.hops.map((hop, index) => (
                    <li key={hop.handoffId} className="wrap-break-word">
                      {index + 1}. {hopParticipantLabel(hop.from)} → {hopParticipantLabel(hop.to)} · {hop.status}
                    </li>
                  ))}
                </ol>
                <p className="mt-0.5">{handoffsLeftLabel(chain.left)} · a person sends each handoff</p>
              </div>
            );
          })()}
          {handoff.approvalId && (
            <div className="mt-1 border-t border-(--border-1) pt-1">
              <p>Approval: {handoff.execution?.approvalStatus ?? "unknown"}</p>
              {handoff.execution?.runStatus && (
                <p>Run: {handoff.execution.runStatus}</p>
              )}
              {handoff.execution?.error && (
                <p className="min-h-11 px-2 text-(--danger-fg)">
                  {handoff.execution.error}
                </p>
              )}
              {handoff.execution?.summary && (
                <p className="whitespace-pre-wrap">{handoff.execution.summary}</p>
              )}
              {handoff.execution?.pullUrl && (
                <a
                  href={handoff.execution.pullUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  View pull request
                </a>
              )}
              {handoff.execution?.unavailable && (
                <p>Run status is temporarily unavailable.</p>
              )}
            </div>
          )}
          {handoff.status === "active" && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void mutate(() =>
                  api(
                    `/api/collaboration/handoffs/${encodeURIComponent(handoff.handoffId)}/cancel`,
                    request("POST", {}),
                  ),
                )
              }
              className="mt-1 min-h-11 px-2 text-(--danger-fg)"
            >
              Take it back
            </button>
          )}
          {handoff.status === "active" && handoff.approvalId && handoff.execution?.approvalStatus === "pending" && renderApproval?.({ ...handoff, roomId: activeRoomId }, () => void refresh(activeRoomId))}
        </li>
      ))}
      {detail.handoffs.length === 0 && (
        <li className="text-[12px] text-(--muted-foreground-2)">No handoffs yet.</li>
      )}
    </ul>
  );
}
