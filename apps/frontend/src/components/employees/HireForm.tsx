import { useEffect, useId, useRef, useState, type FormEvent, type JSX } from "react";
import type { TeamWorkspaceMember } from "@shiba/shared";
import { suggestRole, type HireRole, type NewHire } from "../../employee-hire";
import { EMPLOYEE_TEMPLATES } from "../../employee-templates";
import { ACTION, FIELD, MUTED, PRIMARY } from "./employee-styles";

export interface HireFormProps {
  busy: boolean;
  /** A longer form that this browser kept. It opens from the same button. */
  hasSavedDraft: boolean;
  onHire: (hire: NewHire) => void;
  /** Opens the full form with what the person typed here. */
  onMoreOptions: (hire: NewHire) => void;
}

/** One question, then a name. The role comes from the answer and the person can change it. */
export function HireForm({ busy, hasSavedDraft, onHire, onMoreOptions }: HireFormProps): JSX.Element {
  const [answer, setAnswer] = useState("");
  const [name, setName] = useState("");
  // Null until the person picks a role; after that, a longer answer does not change it.
  const [picked, setPicked] = useState<HireRole | null>(null);
  const question = useRef<HTMLTextAreaElement | null>(null);
  const roleHelp = useId();
  useEffect(() => { question.current?.focus({ preventScroll: true }); }, []);
  const suggested = suggestRole(answer);
  const role = picked ?? suggested;
  const ready = Boolean(answer.trim() && name.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !busy) onHire({ name, answer, role });
  };
  return <form aria-busy={busy} onSubmit={submit} className="flex w-full max-w-xl flex-col gap-5">
    <label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">What takes your time every week?
      <textarea ref={question} value={answer} maxLength={2000} rows={4} disabled={busy} onChange={(event) => setAnswer(event.target.value)}
        placeholder="I follow up with leads after each call." className={`${FIELD} resize-y`} />
    </label>
    {answer.trim() ? <div>
      <label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">Role
        <select value={role} disabled={busy} aria-describedby={roleHelp} onChange={(event) => setPicked(event.target.value as HireRole)} className={`${FIELD} min-h-11`}>
          <option value="">General</option>
          {EMPLOYEE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
        </select>
      </label>
      <p id={roleHelp} className={`mt-1 text-xs ${MUTED}`}>{picked === null && suggested ? "Shiba picked this from your answer. " : ""}{EMPLOYEE_TEMPLATES.find((template) => template.id === role)?.description ?? "Helps with the work that you describe."}</p>
    </div> : null}
    <label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">Name
      <input type="text" value={name} maxLength={120} disabled={busy} onChange={(event) => setName(event.target.value)} placeholder="Pip" className={`${FIELD} min-h-11`} />
    </label>
    <p className={`text-xs ${MUTED}`}>Its chat opens next. It starts no work, and it has no access to your apps until you give it.</p>
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" disabled={busy || !ready} className={PRIMARY}>{busy ? "Saving…" : "Create employee"}</button>
      <button type="button" disabled={busy} onClick={() => onMoreOptions({ name, answer, role })} className={ACTION}>{hasSavedDraft ? "Continue your saved draft" : "More options"}</button>
    </div>
  </form>;
}

/** What a team member sees in place of the form: who can do it. */
export function HireNotAllowed({ members }: { members: readonly TeamWorkspaceMember[] }): JSX.Element {
  const people = [...members.filter((member) => member.role === "owner"), ...members.filter((member) => member.role === "admin")].slice(0, 3);
  return <div role="status" className="max-w-xl text-sm text-(--fg)">
    <p>Only an owner or admin of this workspace can hire an employee.</p>
    <p className={`mt-1 ${MUTED}`}>Ask {people.length ? people.map((person) => person.displayName ?? person.userId).join(" or ") : "a workspace owner"}.</p>
  </div>;
}
