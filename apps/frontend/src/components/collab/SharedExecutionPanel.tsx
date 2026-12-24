import type { JSX, ReactNode } from "react";
import type { CollaborationExecutionHandoff, RoomDetail } from "../../collaboration-client";
import { hasApprovedRoomRun } from "./room-handoffs";

/** The Execution tab: read-only activity of the approved runs in the room. */
export function SharedExecutionPanel({ detail, activeRoomId, shown, canStartRuns, renderExecution }: {
  detail: RoomDetail;
  activeRoomId: string;
  /** The tab stays mounted, so the runs load only while it is open. */
  shown: boolean;
  canStartRuns: boolean;
  renderExecution?: (handoff: CollaborationExecutionHandoff) => ReactNode;
}): JSX.Element {
  return (
    <>
      <h3 className="mb-2 text-xs font-semibold">Shared execution</h3>
      <p className="mb-3 text-xs text-(--muted-foreground-2)">
        Read-only activity from approved room tasks. Computer control and private
        employee sessions are not shared here.
      </p>
      {shown &&
        detail.handoffs.map((handoff) => (
          <div
            key={handoff.handoffId}
            className="mb-3 min-w-0 rounded-md border border-(--border-1) p-3"
          >
            <h4 className="mb-2 wrap-break-word text-xs font-semibold">
              {handoff.taskId}
            </h4>
            {hasApprovedRoomRun(handoff) && renderExecution ? (
              renderExecution({ ...handoff, roomId: activeRoomId })
            ) : (
              <p className="text-xs text-(--muted-foreground-2)">
                {handoff.execution?.unavailable
                  ? "Run activity is unavailable for this room."
                  : hasApprovedRoomRun(handoff)
                    ? "Live execution view is not available in this surface."
                    : handoff.execution?.approvalStatus === "approved"
                      ? "Run activity has not been verified."
                      : "Waiting for a human-approved run."}
              </p>
            )}
          </div>
        ))}
      {detail.handoffs.length === 0 && (
        <p className="text-xs text-(--muted-foreground-2)">
          {canStartRuns ? "Request employee work to create an approval and share its results here." : "Results of approved employee work in this chat show here."}
        </p>
      )}
    </>
  );
}
