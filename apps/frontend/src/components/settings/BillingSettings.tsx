import { workspaceBillingSchema, type WorkspaceBilling, type WorkspaceTopUp } from "@shiba/shared";
import type { JSX } from "react";
import { ToneChip, type ChipTone } from "../ToneChip";
import { ReadBoundary, SettingsCard, SettingsFacts, SettingsNote, SettingsPageFrame, UnavailableState } from "./SettingsPageChrome";
import { readSettingsJson, useSettingsRead } from "./settings-read";
import { formatDay } from "./WorkspaceSettings";

const TOP_UP_TONE: Record<WorkspaceTopUp["status"], ChipTone> = { succeeded: "ok", pending: "pending", failed: "danger", expired: "neutral" };
const TOP_UP_LABEL: Record<WorkspaceTopUp["status"], string> = { succeeded: "Paid", pending: "Waiting for payment", failed: "Failed", expired: "Expired" };

export const formatUsd = (value: number): string => `${value < 0 ? "−" : ""}$${Math.abs(value).toFixed(2)}`;

async function readBilling(workspaceId: string | undefined, signal: AbortSignal): Promise<WorkspaceBilling> {
  const path = workspaceId ? `/api/billing?workspace=${encodeURIComponent(workspaceId)}` : "/api/billing";
  const body = (await readSettingsJson(path, workspaceId, signal)) as { billing?: unknown };
  return workspaceBillingSchema.parse(body.billing);
}

export function BillingSettings({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const { state, reload } = useSettingsRead((signal) => readBilling(workspaceId, signal), workspaceId ?? "personal", `settings-billing:${workspaceId ?? "personal"}`);
  return (
    <SettingsPageFrame title="Billing" description={`Prepaid credit balance for ${workspaceId ? "this workspace" : "your personal workspace"}. This page only reads the ledger.`}>
      <ReadBoundary state={state} onRetry={reload} what="Billing">
        {(billing) =>
          !billing.enabled ? (
            <UnavailableState title="Billing is off on this deployment" reason="Credit billing is not configured here, so there is no balance to show. Runs are limited only by the spending limits in effect." />
          ) : (
            <>
              <SettingsCard title="Credits" aside={billing.mode === "test" ? <ToneChip tone="pending" label="Test mode" /> : undefined}>
                <SettingsFacts
                  facts={[
                    { label: "Balance", value: formatUsd(billing.balanceUsd) },
                    { label: "Credited", value: formatUsd(billing.creditedUsd) },
                    { label: "Spent", value: formatUsd(billing.spentUsd) },
                    { label: "In flight, not yet debited", value: formatUsd(billing.pendingUsd) },
                    { label: "Counting since", value: billing.since === null ? "No activity yet" : formatDay(billing.since) },
                    { label: "Status", value: billing.exhausted ? "Credits exhausted" : "Credits available" },
                  ]}
                />
              </SettingsCard>
              <SettingsCard title={`Top-up history (${billing.topUps.length})`}>
                {billing.topUps.length === 0 ? (
                  <p className="px-4 py-4 text-xs text-(--muted-foreground-1)">No top-ups have been recorded.</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col p-0">
                    {billing.topUps.map((topUp) => (
                      <li key={topUp.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-1) px-4 py-3 last:border-b-0">
                        <p className="text-sm tabular-nums text-(--fg)">
                          {formatUsd(topUp.amountUsd)}
                          <span className="ml-2 text-[12px] text-(--muted-foreground-2)">{formatDay(topUp.createdAt)}</span>
                        </p>
                        <ToneChip tone={TOP_UP_TONE[topUp.status]} label={TOP_UP_LABEL[topUp.status]} />
                      </li>
                    ))}
                  </ul>
                )}
              </SettingsCard>
            </>
          )
        }
      </ReadBoundary>
      <SettingsNote>Balances come from the credit ledger. Nothing on this page buys credits or changes spending limits.</SettingsNote>
    </SettingsPageFrame>
  );
}
