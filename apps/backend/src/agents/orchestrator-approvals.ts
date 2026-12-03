import { storedApprovalInputHash } from "@shiba/shared";
import {
  putCommandReceipt,
  type CommandReceipt,
  type PendingApproval,
} from "../pending-approvals.js";
import type { OrchestratorState } from "./orchestrator.js";

export class OrchestratorApprovals {
  constructor(
    private readonly read: () => OrchestratorState,
    private readonly write: (state: OrchestratorState) => void,
  ) {}

  get list(): PendingApproval[] {
    return this.read()?.pendingApprovals ?? [];
  }

  replace(pendingApprovals: PendingApproval[]): void {
    this.write({ ...this.read(), pendingApprovals });
  }

  frozenRunHash(approvalId: string): string | undefined {
    const approval = this.list.find((item) => item.approvalId === approvalId);
    if (!approval) return undefined;
    // Delegate the kind policy to the shared helper so the resolver, the
    // dashboard card presentation, and the frontend hash emitter can never
    // drift apart again: budget_override copies the held run's frozen input
    // fields verbatim, so its hash is computable and meaningful, while kinds
    // like pr_publish intentionally carry none.
    return storedApprovalInputHash(approval) ?? undefined;
  }

  receipt(commandId: string): CommandReceipt | undefined {
    return this.read()?.commandReceipts?.[commandId];
  }

  withReceipt(receipt: CommandReceipt): Record<string, CommandReceipt> {
    return putCommandReceipt(this.read()?.commandReceipts ?? {}, receipt);
  }

  recordReceipt(receipt: CommandReceipt): void {
    this.write({ ...this.read(), commandReceipts: this.withReceipt(receipt) });
  }
}
