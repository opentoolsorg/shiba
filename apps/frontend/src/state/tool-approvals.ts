import type { useAgentChat } from "@cloudflare/ai-chat/react";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { PendingApproval } from "../ui-helpers";

/** The person's decisions on the tool calls that wait in the open conversation. */
export function useToolApprovals({
  chat,
  pendingApprovals,
  setApprovalAnnouncement,
  setNotice,
}: {
  chat: Pick<ReturnType<typeof useAgentChat>, "addToolApprovalResponse">;
  pendingApprovals: PendingApproval[];
  setApprovalAnnouncement: Dispatch<SetStateAction<string>>;
  setNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const [decisions, setDecisions] = useState<Record<string, boolean>>({});
  const decidedRef = useRef<Set<string>>(new Set());

  // Drop decision bookkeeping for approvals that no longer wait on us.
  useEffect(() => {
    const waiting = new Set(pendingApprovals.map((approval) => approval.approvalId));
    for (const id of Array.from(decidedRef.current)) {
      if (!waiting.has(id)) decidedRef.current.delete(id);
    }
    setDecisions((current) => {
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const [id, approved] of Object.entries(current)) {
        if (waiting.has(id)) {
          next[id] = approved;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [pendingApprovals]);

  // One synchronous guard per approvalId: duplicate clicks are inert, and the
  // guard clears when the part leaves "waiting-approval".
  const decideApproval = useCallback(
    async (approvalId: string, approved: boolean) => {
      if (decidedRef.current.has(approvalId)) return;
      decidedRef.current.add(approvalId);
      setDecisions((current) => ({ ...current, [approvalId]: approved }));
      const tool = pendingApprovals.find((item) => item.approvalId === approvalId)?.tool;
      try {
        await chat.addToolApprovalResponse({ id: approvalId, approved });
        setApprovalAnnouncement(
          tool === "browser_sign_in"
            ? approved
              ? "Saved sign-in approved for this browser."
              : "Saved sign-in rejected. No saved credentials will be used."
            : tool === "generate_video"
              ? `Video generation ${approved ? "approved. Paid provider generation is now permitted." : "rejected. No video will be generated."}`
              : tool && ["screen_click", "screen_type", "screen_key"].includes(tool)
                ? `Screen input ${approved ? "approved" : "rejected"}.`
                : `Task ${approved ? "approved" : "rejected"}. ${
                    approved
                      ? "Sandbox execution is now permitted."
                      : "No sandbox will start for this tool call."
                  }`,
        );
        setNotice(null);
      } catch (decisionError) {
        // Decision failed: buttons re-enable for a retry.
        decidedRef.current.delete(approvalId);
        setDecisions((current) => {
          const next = { ...current };
          delete next[approvalId];
          return next;
        });
        setNotice(
          `${approved ? "Approval" : "Rejection"} could not be recorded: ${
            decisionError instanceof Error ? decisionError.message : String(decisionError)
          }`,
        );
      }
    },
    [chat, pendingApprovals],
  );
  return { decisions, decideApproval };
}
