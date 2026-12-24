/** Ready employees for one type of business. A person picks one, reads and tests it, and then saves it. No AI call and no key is needed for that. */
import { AGENT_TEMPLATES, type AgentTemplate, BUSINESS_KITS, type BusinessType, OFFERED_BUSINESS_TYPES, STARTER_PACKS, type TeamStartStatus } from "@shiba/shared";
import { type JSX, useEffect, useState } from "react";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import { ACTION, FIELD, MUTED } from "./employee-styles";

export function ReadyEmployees({ workspaceId, disabled, onPick }: {
  workspaceId?: string;
  disabled: boolean;
  onPick: (template: AgentTemplate, sample: string | undefined) => void;
}): JSX.Element {
  const [picked, setPicked] = useState<BusinessType>();
  const [start, setStart] = useState<Pick<TeamStartStatus, "business" | "starterEmployees">>();
  useEffect(() => {
    if (!workspaceId) return;
    const abort = new AbortController();
    void teamWorkspaceRequest<{ start: TeamStartStatus }>(`/api/workspaces/${workspaceId}/start`, { signal: abort.signal, headers: teamWorkspaceHeaders(workspaceId) })
      .then((answer) => { if (!abort.signal.aborted) setStart(answer.start); })
      // The list works without the saved type: the person picks one.
      .catch(() => undefined);
    return () => abort.abort();
  }, [workspaceId]);
  const type = picked ?? start?.business?.type;
  const types = start?.business?.type === "local-business" ? [...OFFERED_BUSINESS_TYPES, "local-business" as const] : OFFERED_BUSINESS_TYPES;
  const employees = type ? STARTER_PACKS[type].employees.flatMap((id) => AGENT_TEMPLATES.filter((template) => template.id === id)) : [];
  return <section aria-label="Ready employees" className="flex w-full max-w-xl flex-col gap-3">
    <label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">Start with a ready employee
      <select value={type ?? ""} disabled={disabled} onChange={(event) => setPicked(event.target.value as BusinessType)} className={`${FIELD} min-h-11 text-sm font-normal`}>
        <option value="" disabled>Choose your type of business</option>
        {types.map((id) => <option key={id} value={id}>{STARTER_PACKS[id].name}</option>)}
      </select>
    </label>
    {employees.length ? <ul className="divide-y divide-(--border-1) rounded-(--radius-card) border border-(--border-1)">
      {employees.map((template) => <li key={template.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
        <span className="min-w-48 flex-1">
          <span className="block text-sm font-medium text-(--fg)">{template.name}</span>
          <span className={`block text-[13px] ${MUTED}`}>{start?.starterEmployees[template.id] === "removed" ? "Removed from this workspace before. If it is archived, restore it in Employees." : template.description}</span>
        </span>
        {start?.starterEmployees[template.id] === "active" ? <span className={`text-[13px] ${MUTED}`}>Already here</span>
          : start?.starterEmployees[template.id] ? null : <button type="button" disabled={disabled} aria-label={`Open ${template.name}`} className={ACTION} onClick={() => type && onPick(template, BUSINESS_KITS[type].samples[template.id])}>Open</button>}
      </li>)}
    </ul> : null}
  </section>;
}
