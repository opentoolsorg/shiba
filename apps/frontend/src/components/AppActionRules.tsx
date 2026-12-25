import { type AppActionRule, IMPORTANT_ACTION_LABELS, type ImportantActionReason } from "@shiba/shared";
import { type JSX, useId, useState } from "react";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../team-workspaces-client";
import { SwitchControl, SwitchControlThumb } from "./ui/Controls";

const DETAILS: Record<ImportantActionReason, string> = {
  money: "Refunds, payments, discounts, prices, ad budgets and campaigns",
  delete: "Delete, cancel an order, merge customers, move to trash",
  bulk: "Bulk and batch changes",
  access: "Roles, invitations, webhooks and mail filters",
  free_form: "Free-form queries, proxy requests and unclassified changes.",
  message: "Emails, ticket replies and chat messages",
};
const MUTED = "text-(--muted-foreground-2)";

export interface AppActionRulesProps {
  employeeId: string;
  workspaceId?: string;
  rules: readonly AppActionRule[];
  canManage: boolean;
  onChange: (rules: AppActionRule[]) => void;
}

/** On Auto, the kinds of app action that still wait for a person. The Worker checks each change and each action again. */
export function AppActionRules({ employeeId, workspaceId, rules, canManage, onChange }: AppActionRulesProps): JSX.Element {
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const endpoint = `/api/employee-tools/${encodeURIComponent(employeeId)}`;
  const headers = teamWorkspaceHeaders(workspaceId);
  const save = async (kind: ImportantActionReason, ask: boolean) => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const body = await teamWorkspaceRequest<{ appRules: AppActionRule[] }>(`${endpoint}/levels`, {
        method: "PUT", headers, body: JSON.stringify({ capabilityId: `mcp:shiba:integrations.execute:${kind}`, level: ask ? "ask" : "auto" }),
      });
      onChange(body.appRules);
    } catch {
      setFailed(true);
      // The answer can get lost after the save. Show what is saved now.
      const current = await teamWorkspaceRequest<{ appRules?: AppActionRule[] }>(`${endpoint}/policy`, { headers }).catch(() => null);
      if (current?.appRules) onChange(current.appRules);
    } finally {
      setSaving(false);
    }
  };
  return <div role="group" aria-labelledby={`${id}-title`} aria-busy={saving} className="flex flex-col gap-2 text-xs">
    <div>
      <p id={`${id}-title`} className="font-medium text-(--fg)">Ask a person first for</p>
      <p className={MUTED}>These wait for approval, even on Auto. Shiba finds them by the name of the action, so it can miss an unusual one.</p>
    </div>
    <ul className="flex flex-col divide-y divide-(--border-1) rounded-button border border-(--border-1)">
      {rules.map(({ kind, level, locked }) => {
        const ask = level === "ask";
        return <li key={kind} className="flex min-h-11 items-center gap-3 p-3">
          <label htmlFor={`${id}-${kind}`} className="min-w-0 flex-1">
            <span className="block font-medium text-(--fg)">{IMPORTANT_ACTION_LABELS[kind]}</span>
            <span id={`${id}-${kind}-detail`} className={`block ${MUTED}`}>{DETAILS[kind]}</span>
          </label>
          {canManage ? <SwitchControl id={`${id}-${kind}`} aria-label={`Ask first: ${IMPORTANT_ACTION_LABELS[kind]}`} aria-describedby={`${id}-${kind}-detail`}
            checked={ask} disabled={saving || (ask && locked)} onCheckedChange={(next) => void save(kind, next)}
            className="h-5 w-9 shrink-0 bg-(--border-3) motion-reduce:transition-none disabled:opacity-60 data-checked:bg-(--primary)">
            <SwitchControlThumb className="size-4 motion-reduce:transition-none data-checked:translate-x-[18px]" />
          </SwitchControl> : <span className={MUTED}>{ask ? "Asks first" : "Runs"}</span>}
        </li>;
      })}
    </ul>
    {canManage && rules.some((rule) => rule.locked) ? <p className={MUTED}>Only a workspace owner or admin can turn off the approvals that are on by default.</p> : null}
    {failed ? <p role="alert" className="text-(--danger-fg)">The change was not confirmed. Check the switch and try again.</p> : null}
  </div>;
}
