import type { JSX } from "react";
import { HelpCircle } from "lucide-react";
import type { PendingApproval } from "../../ui-helpers";
import { ApprovalCard } from "../ApprovalCard";
import { HandoffCard, HandoffReport, handoffReason, type HandoffCardStatus } from "./HandoffCard";
import { RouterChip, type RouterCandidate } from "./RouterChip";
import { WorkCard } from "./WorkCard";

/** These kinds show their text inside a card, so the row does not print it a second time. */
export function isCardMessage(messageKind: string | undefined): boolean {
  return messageKind === "handoff" || messageKind === "handoff_report" || messageKind === "question_card";
}

export interface ThreadCardMessage {
  messageKind?: string;
  body: string;
  fromLabel?: string;
  toLabel?: string;
  approval?: PendingApproval;
  handoffStatus?: HandoffCardStatus;
  routerCandidates?: RouterCandidate[];
}

/**
 * Approval cards use ApprovalCard. Question cards use the same decision
 * surface once AskUserCard is exported beside it; until then the question
 * stays in the thread as a card the room can answer.
 */
export function MessageCards({
  message,
  onDecideApproval,
  onOpenThread,
  review,
  onReassign,
  reassignDisabled,
}: {
  message: ThreadCardMessage;
  onDecideApproval?: (approvalId: string, approved: boolean) => void;
  onOpenThread?: () => void;
  /** Opens the place where this task is approved. */
  review?: { label: string; onOpen: () => void };
  reassignDisabled?: boolean;
  onReassign?: (actorId: string) => void;
}): JSX.Element | null {
  if (message.messageKind === "approval_card" && message.approval && onDecideApproval) {
    return (
      <ApprovalCard
        approval={message.approval}
        decided={false}
        onDecideApproval={onDecideApproval}
      />
    );
  }
  if (message.messageKind === "question_card") {
    return (
      <div role="status" className="w-full">
        <WorkCard icon={HelpCircle} label="Question" title={message.body} meta={message.fromLabel ? `Asked by ${message.fromLabel}` : undefined} />
      </div>
    );
  }
  if (message.messageKind === "handoff") {
    const reason = handoffReason(message.body);
    return (
      <div className="w-full">
        <HandoffCard
          body={message.body}
          fromLabel={message.fromLabel}
          toLabel={message.toLabel}
          status={message.handoffStatus ?? "pending approval"}
          onOpenThread={onOpenThread}
          review={review}
        />
        {reason && onReassign ? (
          <RouterChip
            disabled={reassignDisabled}
            reason={reason}
            candidates={message.routerCandidates ?? []}
            runActive={message.handoffStatus === "working"}
            onReassign={onReassign}
          />
        ) : null}
      </div>
    );
  }
  if (message.messageKind === "handoff_report") {
    return <HandoffReport body={message.body} fromLabel={message.fromLabel} onOpenThread={onOpenThread} />;
  }
  return null;
}
