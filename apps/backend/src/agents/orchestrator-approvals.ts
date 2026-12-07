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
    // The shared helper owns the kind policy, so the resolver, the dashboard
    // card, and the frontend hash emitter compute one value: budget_override
    // hashes its held-run release decision, exact side-effect kinds hash their
    // frozen executor payloads, and run kinds hash `runApprovalInput`, the same
    // input the run mint stamps as evidence.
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
