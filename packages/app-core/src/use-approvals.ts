import type { ApprovalListResponse } from "@shiba/sdk";
import { useCallback } from "react";
import { useAppCoreClient } from "./client.js";
import { type AsyncResourceState, useAsyncResource } from "./resource.js";

export type ApprovalList = ApprovalListResponse;
export type UseApprovalsResult = {
  state: AsyncResourceState<ApprovalList>;
  refresh: () => void;
  decide: (
    approvalId: string,
    input: {
      threadKey: string;
      approved: boolean;
      claimAction?: "queue" | "new_branch" | "cancel";
      expectedInputHash?: string;
    },
  ) => Promise<unknown>;
};

export function useApprovals(enabled = true): UseApprovalsResult {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource<ApprovalList>(
    enabled ? "approvals" : null,
    async () => (await client.approvals.list()) as ApprovalList,
  );
  const decide = useCallback(
    (
      approvalId: string,
      input: {
        threadKey: string;
        approved: boolean;
        claimAction?: "queue" | "new_branch" | "cancel";
        expectedInputHash?: string;
      },
    ) => client.approvals.decide(approvalId, input),
    [client],
  );
  return { state, refresh, decide };
}
