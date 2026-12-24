/** The draft that Shiba wrote from a person's words. They can correct it, answer its questions and test it. Nothing is saved before Create. */
import { EMPLOYEE_ANSWER_MAX_CHARS, EMPLOYEE_INSTRUCTIONS_MAX_CHARS, type AgentTemplate, type CustomAgentConfig, type HireDraft } from "@shiba/shared";
import { type JSX, useEffect, useRef, useState } from "react";
import { draftHire, failureText } from "../../employee-builder-client";
import { draftedConfig, type HireRole, type NewHire } from "../../employee-hire";
import { EMPLOYEE_TEMPLATES } from "../../employee-templates";
import { confirmAction } from "../ui/ConfirmDialog";
import { ChangeInstructions } from "./ChangeInstructions";
import { ACTION, FIELD, MUTED, PRIMARY } from "./employee-styles";
import { LinesToCheck } from "./LinesToCheck";
import { TryEmployee } from "./TryEmployee";

const LABEL = "flex flex-col gap-1 text-sm font-medium text-(--fg)";

/** A draft, and what the person did with it so far. */
export interface BuilderDraft {
  hire: NewHire;
  draft: HireDraft;
  given: { question: string; answer: string }[];
  name: string;
  title: string;
  role: HireRole;
  instructions: string;
  /** Started from a ready employee, and not from the person's words. */
  ready?: true;
}

/** A ready employee as a draft. It needs no AI call, so it opens at once and without a key. */
export function startReady(template: Pick<AgentTemplate, "name" | "description" | "instructions" | "roleTemplateId">, sample: string | undefined): BuilderDraft {
  const draft: HireDraft = { name: template.name, title: "", roleTemplateId: template.roleTemplateId ?? null, instructions: template.instructions, questions: [], examples: sample ? [sample] : [], apps: [], toCheck: [] };
  return { ...startBuilder({ name: "", answer: template.description, role: "" }, draft), ready: true };
}

/** The person's own name and role win over the ones that the model picked. */
export const startBuilder = (hire: NewHire, draft: HireDraft): BuilderDraft => ({
  hire, draft, given: [],
  name: hire.name.trim() || draft.name,
  title: draft.title,
  role: hire.rolePicked ? hire.role : draft.roleTemplateId ?? hire.role,
  instructions: draft.instructions,
});

export function EmployeeBuilder({ value, onChange, busy: saving, workspaceId, onCreate }: {
  value: BuilderDraft;
  onChange: (change: (current: BuilderDraft) => BuilderDraft) => void;
  busy: boolean;
  workspaceId?: string;
  onCreate: (config: CustomAgentConfig) => void;
}): JSX.Element {
  const { hire, draft, given, name, title, role, instructions, ready } = value;
  const edit = (change: Partial<BuilderDraft>) => onChange((current) => ({ ...current, ...change }));
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const busy = saving || drafting;
  const answered = draft.questions.flatMap((question) => {
    const answer = answers[question]?.trim();
    return answer ? [{ question, answer }] : [];
  });
  const redraft = async () => {
    if (busy || !answered.length) return;
    const edited = instructions !== draft.instructions;
    if (edited && !await confirmAction({
      title: "Write the instructions again?",
      description: "Shiba writes new instructions with your answers. Your own changes to the text are lost.",
      confirmLabel: "Write again",
      cancelLabel: "Keep my text",
    })) return;
    setDrafting(true);
    setError("");
    try {
      const all = [...given, ...answered].slice(-6);
      const next = await draftHire({ description: hire.answer.trim(), answers: all }, workspaceId);
      // A name or a title that the person typed stays.
      // Another draft can be open by now, and this answer is not for that one.
      onChange((current) => current.draft !== draft ? current : { ...current, given: all, draft: next, instructions: next.instructions, ...(title === draft.title ? { title: next.title } : {}) });
      setAnswers({});
      heading.current?.focus();
    } catch (failure) {
      setError(failureText(failure, "Shiba could not be reached. Try again."));
    } finally {
      setDrafting(false);
    }
  };
  const complete = Boolean(name.trim() && instructions.trim());
  // A line that the person removed or changed needs no check.
  const toCheck = draft.toCheck.filter((line) => instructions.includes(line));
  return <div className="flex w-full max-w-3xl flex-col gap-6" aria-busy={busy}>
    <div>
      <h2 ref={heading} tabIndex={-1} className="text-base font-semibold text-(--fg) focus:outline-hidden">Check the draft</h2>
      <p className={`mt-1 text-sm ${MUTED}`}>{ready ? "This one is ready to use. Change what does not fit your business, then test it." : "Shiba wrote this from your words. Change what is wrong, then test it."} It is not an employee yet. This tab keeps the draft until you save or discard it.</p>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={LABEL}>Name
        <input type="text" value={name} maxLength={120} disabled={busy} onChange={(event) => edit({ name: event.target.value })} className={`${FIELD} min-h-11 text-sm font-normal`} />
      </label>
      <label className={LABEL}>Job title
        <input type="text" value={title} maxLength={120} disabled={busy} onChange={(event) => edit({ title: event.target.value })} className={`${FIELD} min-h-11 text-sm font-normal`} />
      </label>
    </div>
    <label className={LABEL}>Role
      <select value={role} disabled={busy} onChange={(event) => edit({ role: event.target.value as HireRole })} className={`${FIELD} min-h-11 text-sm font-normal`}>
        <option value="">General</option>
        {EMPLOYEE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
      </select>
    </label>
    {draft.questions.length ? <section aria-label="Questions" className="flex flex-col gap-3 rounded-(--radius-card) border border-(--border-1) p-4">
      <p className="text-sm font-semibold text-(--fg)">Shiba asks</p>
      {draft.questions.map((question) => <label key={question} className={LABEL}>{question}
        <input type="text" value={answers[question] ?? ""} maxLength={EMPLOYEE_ANSWER_MAX_CHARS} disabled={busy} onChange={(event) => setAnswers({ ...answers, [question]: event.target.value })} className={`${FIELD} min-h-11 text-sm font-normal`} />
      </label>)}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !answered.length} onClick={() => void redraft()} className={ACTION}>{drafting ? "Writing again…" : "Use my answers"}</button>
        <p className={`text-xs ${MUTED}`}>You can also leave them empty.</p>
      </div>
      {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
    </section> : null}
    <label className={LABEL}>Instructions
      <textarea value={instructions} rows={14} maxLength={EMPLOYEE_INSTRUCTIONS_MAX_CHARS} disabled={busy} onChange={(event) => edit({ instructions: event.target.value })} className={`${FIELD} resize-y text-sm leading-6 font-normal`} />
    </label>
    <LinesToCheck lines={toCheck} />
    <ChangeInstructions instructions={instructions} workspaceId={workspaceId} disabled={busy} onAccept={(text) => edit({ instructions: text })} />
    {draft.apps.length ? <p className="text-sm text-(--fg)"><span className="font-medium">This work uses {draft.apps.join(", ")}.</span> <span className={MUTED}>Nothing is connected. Until you connect an app, paste the data into the chat.</span></p> : null}
    <div className="border-t border-(--border-1) pt-5">
      <TryEmployee draft={{ name: name.trim(), ...(title.trim() ? { title: title.trim() } : {}), instructions: instructions.trim() }} examples={draft.examples} workspaceId={workspaceId} />
    </div>
    <div className="flex flex-wrap items-center gap-3 border-t border-(--border-1) pt-5">
      <button type="button" disabled={busy || !complete} onClick={() => onCreate(draftedConfig({ name, title, instructions, roleTemplateId: role || null, examples: draft.examples }))} className={PRIMARY}>{saving ? "Saving…" : "Create employee"}</button>
      <p className={`text-xs ${MUTED}`}>Its chat opens next. It starts no work, and it has no access to your apps until you give it.</p>
    </div>
  </div>;
}
