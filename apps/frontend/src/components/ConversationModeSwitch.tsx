import type { JSX } from "react";
import { MessageCircle, Workflow } from "lucide-react";
import type { ConversationMode } from "../conversation-mode";
import { SegmentedControlItem, SegmentedControlRoot, SegmentedControlSelection } from "./ui/Tabs";

export function ConversationModeSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: ConversationMode;
  onChange: (mode: ConversationMode) => void;
  disabled?: boolean;
}): JSX.Element {
  const copy = value === "chat"
    ? {
        title: "Shape the plan in Chat",
        body: "Use Chat to shape your plan. Switch to Work to review the same draft before requesting approval.",
        status: "Conversation, no task tools",
      }
    : {
        title: "Review before Work runs",
        body: "Review the draft, employee and execution target below. Submitting work requests human approval before execution.",
        status: "Approval-gated execution",
      };

  return (
    <div className="flex shrink-0 items-center">
      <SegmentedControlRoot aria-label="Conversation mode" value={value} onValueChange={(next) => onChange(next as ConversationMode)}>
        <SegmentedControlSelection />
        <SegmentedControlItem value="chat" disabled={disabled} className="min-h-11 gap-1.5 px-3 text-xs font-medium sm:min-h-9 touch:min-h-11">
          <MessageCircle className="size-4" aria-hidden="true" />
          Chat
        </SegmentedControlItem>
        <SegmentedControlItem value="work" disabled={disabled} className="min-h-11 gap-1.5 px-3 text-xs font-medium sm:min-h-9 touch:min-h-11">
          <Workflow className="size-4" aria-hidden="true" />
          Work
        </SegmentedControlItem>
      </SegmentedControlRoot>
      <div className="sr-only">
        <p>{copy.title}</p>
        <p>{copy.body}</p>
        <p>{copy.status}</p>
      </div>
    </div>
  );
}
