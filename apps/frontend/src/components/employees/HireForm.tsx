import { useEffect, useId, useRef, useState, type FormEvent, type JSX } from "react";
import type { EmployeeIdea, TeamWorkspaceMember } from "@shiba/shared";
import { suggestRole, type HireRole, type NewHire } from "../../employee-hire";
import { failureText } from "../../employee-builder-client";
import { EMPLOYEE_TEMPLATES } from "../../employee-templates";
import { ACTION, FIELD, MUTED, PRIMARY } from "./employee-styles";

export interface HireFormProps {
  busy: boolean;
  /** A longer form that this browser kept. It opens from the same button. */
  hasSavedDraft: boolean;
  onHire: (hire: NewHire) => void;
  /** Writes the employee from the answer, for the person to read and test. Rejects with words that the form shows. */
  onDraft?: (hire: NewHire) => Promise<void>;
  /** Asks for jobs that fit the business. The text is what the person typed so far. */
  onIdeas?: (business: string) => Promise<EmployeeIdea[]>;
  /** Opens the full form with what the person typed here. */
  onMoreOptions: (hire: NewHire) => void;
}

/** One question, then a name. The role comes from the answer and the person can change it. */
export function HireForm({ busy: saving, hasSavedDraft, onHire, onDraft, onIdeas, onMoreOptions }: HireFormProps): JSX.Element {
  const [answer, setAnswer] = useState("");
  const [name, setName] = useState("");
  // Null until the person picks a role; after that, a longer answer does not change it.
  const [picked, setPicked] = useState<HireRole | null>(null);
  const question = useRef<HTMLTextAreaElement | null>(null);
  const nameField = useRef<HTMLInputElement | null>(null);
  const [missing, setMissing] = useState<"answer" | "name" | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [ideas, setIdeas] = useState<EmployeeIdea[] | null>(null);
  const [thinking, setThinking] = useState(false);
  const about = useRef("");
  const [ideasError, setIdeasError] = useState("");
  const busy = saving || drafting;
  const roleHelp = useId();
  const missingHelp = useId();
  useEffect(() => { question.current?.focus({ preventScroll: true }); }, []);
  const suggested = suggestRole(answer);
  const role = picked ?? suggested;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const next = !answer.trim() ? "answer" : !name.trim() ? "name" : null;
    setMissing(next);
    if (next) (next === "answer" ? question : nameField).current?.focus();
    else onHire({ name, answer, role });
  };
  const draft = async () => {
    if (busy || !onDraft) return;
    if (!answer.trim()) {
      setMissing("answer");
      question.current?.focus();
      return;
    }
    setDrafting(true);
    setDraftError("");
    try {
      await onDraft({ name, answer, role, rolePicked: picked !== null });
    } catch (error) {
      setDraftError(failureText(error, "Shiba could not be reached. Try again."));
    } finally {
      setDrafting(false);
    }
  };
  const suggest = async () => {
    if (busy || thinking || !onIdeas) return;
    // A chosen idea is not a text about the business, so the earlier words go out again.
    const business = ideas?.some((idea) => idea.work === answer) ? about.current : answer.trim();
    about.current = business;
    setThinking(true);
    setIdeasError("");
    try {
      setIdeas(await onIdeas(business));
    } catch (error) {
      setIdeasError(failureText(error, "Shiba could not be reached. Try again."));
    } finally {
      setThinking(false);
    }
  };
  const problem = (field: "answer" | "name", text: string) => missing === field
    ? <p id={missingHelp} role="alert" className="text-xs text-(--destructive)">{text}</p> : null;
  const invalid = (field: "answer" | "name") => missing === field ? { "aria-invalid": true, "aria-describedby": missingHelp } : {};
  return <form aria-busy={busy} onSubmit={submit} className="flex w-full max-w-xl flex-col gap-5">
    <div className="flex flex-col gap-2"><label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">What takes your time every week?
      <textarea ref={question} value={answer} maxLength={2000} rows={4} disabled={busy} {...invalid("answer")} onChange={(event) => { setAnswer(event.target.value); setMissing(null); }}
        placeholder="I follow up with leads after each call." className={`${FIELD} resize-y`} />
    </label>
    {problem("answer", "Write what this employee must do.")}
    {onIdeas ? <>
      <button type="button" disabled={busy || thinking} onClick={() => void suggest()} className="min-h-11 self-start text-left text-[13px] font-medium text-(--text-link) hover:underline focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-60">{thinking ? "Looking at your business…" : ideas ? "Suggest other jobs" : "Not sure? Suggest jobs for my business"}</button>
      {ideasError ? <p role="alert" className="text-xs text-(--destructive)">{ideasError}</p> : null}
      <div aria-live="polite">{ideas ? <ul aria-label="Suggested jobs" className="flex flex-col gap-2">{ideas.map((idea) => <li key={idea.title}>
        <button type="button" disabled={busy} onClick={() => { setAnswer(idea.work); setMissing(null); question.current?.focus(); }} className={`${ACTION} h-auto w-full flex-col items-start gap-0.5 py-2 text-left whitespace-normal`}>
          <span className="font-medium">{idea.title}</span><span className={`text-[13px] font-normal ${MUTED}`}>{idea.work}</span>
        </button>
      </li>)}</ul> : null}</div>
    </> : null}</div>
    {answer.trim() ? <div>
      <label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">Role
        <select value={role} disabled={busy} aria-describedby={roleHelp} onChange={(event) => setPicked(event.target.value as HireRole)} className={`${FIELD} min-h-11`}>
          <option value="">General</option>
          {EMPLOYEE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
        </select>
      </label>
      <p id={roleHelp} className={`mt-1 text-xs ${MUTED}`}>{picked === null && suggested ? "Shiba picked this from your answer. " : ""}{EMPLOYEE_TEMPLATES.find((template) => template.id === role)?.description ?? "Helps with the work that you describe."}</p>
    </div> : null}
    <div className="flex flex-col gap-2"><label className="flex flex-col gap-2 text-sm font-medium text-(--fg)">Name
      <input ref={nameField} type="text" value={name} maxLength={120} disabled={busy} {...invalid("name")} onChange={(event) => { setName(event.target.value); setMissing(null); }} placeholder="For example, Pip" className={`${FIELD} min-h-11`} />
    </label>
    {problem("name", "Give the employee a name.")}</div>
    <p className={`text-xs ${MUTED}`}>{onDraft ? "Shiba writes the instructions, and you can change and test them before you save. Or create the employee now with your own words. " : "Its chat opens next. "}It starts no work, and it has no access to your apps until you give it.</p>
    {draftError ? <p role="alert" className="text-xs text-(--destructive)">{draftError}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      {onDraft ? <button type="button" disabled={busy} onClick={() => void draft()} className={PRIMARY}>{drafting ? "Writing the draft…" : "Draft with Shiba"}</button> : null}
      <button type="submit" disabled={busy} className={onDraft ? ACTION : PRIMARY}>{saving ? "Saving…" : "Create employee"}</button>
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
