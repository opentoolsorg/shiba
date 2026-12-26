import { type AppActionRule, IMPORTANT_ACTION_LABELS, importantActionReasonSchema, type ImportantActionReason } from "@shiba/shared";
import { type JSX, useEffect, useId, useRef, useState } from "react";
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

/** A malformed success body is not confirmation of a policy change. */
export function parseAppActionRules(value: unknown): AppActionRule[] {
  if (!Array.isArray(value)) throw new Error("App action rules are missing.");
  const seen = new Set<ImportantActionReason>();
  return value.map((item) => {
    const kind = importantActionReasonSchema.safeParse(item?.kind);
    if (!kind.success || seen.has(kind.data) || (item?.level !== "ask" && item?.level !== "auto") || typeof item?.locked !== "boolean") {
      throw new Error("App action rules are invalid.");
    }
    seen.add(kind.data);
    return { kind: kind.data, level: item.level, locked: item.locked };
  });
}

/** On Auto, the kinds of app action that still wait for a person. The Worker checks each change and each action again. */
export function AppActionRules({ employeeId, workspaceId, rules, canManage, onChange }: AppActionRulesProps): JSX.Element {
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const endpoint = `/api/employee-tools/${encodeURIComponent(employeeId)}`;
  const headers = teamWorkspaceHeaders(workspaceId);
  const pending = useRef<AbortController | null>(null);
  // A response for a prior employee, workspace, or unmounted Auto panel must not update its parent.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scope change invalidates the pending rule save.
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, [employeeId, workspaceId]);
  const save = async (kind: ImportantActionReason, ask: boolean) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const active = () => !controller.signal.aborted && pending.current === controller;
    const verifiedRules = (value: unknown) => {
      const current = parseAppActionRules(value);
      if (rules.some((rule) => !current.some(({ kind }) => kind === rule.kind))) throw new Error("App action rules are incomplete.");
      return current;
    };
    setSaving(true);
    setFailed(false);
    try {
      const body = await teamWorkspaceRequest<{ appRules?: unknown }>(`${endpoint}/levels`, {
        method: "PUT", headers, signal: controller.signal, body: JSON.stringify({ capabilityId: `mcp:shiba:integrations.execute:${kind}`, level: ask ? "ask" : "auto" }),
      });
      if (active()) onChange(verifiedRules(body.appRules));
    } catch {
      if (!active()) return;
      setFailed(true);
      // The answer can get lost after the save. Show only a verified recovery response.
      try {
        const current = await teamWorkspaceRequest<{ appRules?: unknown }>(`${endpoint}/policy`, { headers, signal: controller.signal });
        if (active()) onChange(verifiedRules(current.appRules));
      } catch { /* Keep the last confirmed rules and show the unconfirmed error. */ }
    } finally {
      if (active()) {
        pending.current = null;
        setSaving(false);
      }
    }
  };
  return <div role="group" aria-labelledby={`${id}-title`} aria-busy={saving} className="flex flex-col gap-2 text-xs">
    <div>
      <p id={`${id}-title`} className="font-medium text-(--fg)">Ask a person first for</p>
      <p className={MUTED}>These wait for approval, even on Auto. Shiba checks the action name and input; unclassified changes ask by default. For the most control, choose Ask for App actions.</p>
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
