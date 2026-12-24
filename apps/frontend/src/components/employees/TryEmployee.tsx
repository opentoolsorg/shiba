/** Shows how an employee answers before it is saved. A test has no apps, files or memory, and it saves nothing. */
import type { EmployeeTrialInput } from "@shiba/shared";
import { type JSX, useId, useRef, useState } from "react";
import { failureText, tryEmployee } from "../../employee-builder-client";
import { MarkdownPreview } from "../TaskDetailSections";
import { ACTION, FIELD, MUTED } from "./employee-styles";

export type TrialProfile = EmployeeTrialInput["employee"];

interface Answer {
  profile: string;
  text?: string;
  error?: string;
}
interface Trial {
  message: string;
  draft: Answer;
  live?: Answer;
}

const keyOf = (profile: TrialProfile) => JSON.stringify([profile.name, profile.title ?? "", profile.instructions, profile.responseStyle ?? "", profile.model ?? ""]);

function AnswerCard({ label, answer }: { label: string; answer: Answer }): JSX.Element {
  return <section aria-label={label} className="min-w-0 rounded-(--radius-card) border border-(--border-1) bg-(--panel) p-3">
    <h4 className={`text-xs font-medium ${MUTED}`}>{label}</h4>
    {answer.error ? <p role="alert" className="mt-1 text-sm text-(--destructive)">{answer.error}</p>
      : <div className="mt-1 min-w-0 wrap-anywhere text-sm text-(--fg)"><MarkdownPreview source={answer.text ?? ""} allowMailto={false} /></div>}
  </section>;
}

export function TryEmployee({ draft, live, examples = [], employeeId, workspaceId }: {
  /** What the form holds now. */
  draft: TrialProfile;
  /** The saved version. When it differs, one test asks both, so a person can compare them. */
  live?: TrialProfile;
  examples?: readonly string[];
  employeeId?: string;
  workspaceId?: string;
}): JSX.Element {
  const [message, setMessage] = useState("");
  const [trial, setTrial] = useState<Trial | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const help = useId();
  const compare = live !== undefined && keyOf(live) !== keyOf(draft);
  const ready = Boolean(draft.name.trim() && draft.instructions.trim() && message.trim());
  const ask = async (profile: TrialProfile): Promise<Answer> => {
    const key = keyOf(profile);
    try {
      return { profile: key, text: await tryEmployee({ employee: profile, message: message.trim(), ...(employeeId ? { employeeId } : {}) }, workspaceId) };
    } catch (error) {
      return { profile: key, error: failureText(error, "Shiba could not be reached. Try again.") };
    }
  };
  const run = async () => {
    if (busy || !ready) return;
    setBusy(true);
    const [answer, saved] = await Promise.all([ask(draft), compare ? ask(live) : undefined]);
    setTrial({ message: message.trim(), draft: answer, ...(saved ? { live: saved } : {}) });
    setBusy(false);
  };
  const changed = trial !== null && trial.draft.profile !== keyOf(draft);
  return <section aria-label="Test" className="flex min-w-0 flex-col gap-3">
    <div>
      <h3 className="text-sm font-semibold text-(--fg)">Test it</h3>
      <p id={help} className={`mt-1 text-xs ${MUTED}`}>Send a message as you would in a chat. A test has no apps, files or memory, and it saves nothing.{compare ? " It asks your draft and the saved version, so it counts as two." : ""}</p>
    </div>
    {examples.length ? <ul aria-label="Example messages" className="flex flex-col items-start gap-2">
      {examples.map((example) => <li key={example} className="max-w-full"><button type="button" disabled={busy} className={`${ACTION} h-auto py-2 text-left whitespace-pre-line`} onClick={() => { setMessage(example); field.current?.focus(); }}>{example}</button></li>)}
    </ul> : null}
    <textarea ref={field} aria-label="Test message" aria-describedby={help} rows={5} maxLength={8000} value={message} disabled={busy}
      onChange={(event) => setMessage(event.target.value)}
      // The page's own shortcut saves the form. Here it sends the test.
      onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void run(); } }}
      placeholder="Write a message, or pick an example." className={`${FIELD} resize-y text-sm`} />
    <div><button type="button" disabled={busy || !ready} onClick={() => void run()} className={ACTION}>{busy ? "Waiting for the answer…" : trial?.message === message.trim() ? "Test again" : "Send test"}</button></div>
    <div aria-live="polite" className="flex flex-col gap-2">
      {trial ? <>
        {changed ? <p className={`text-xs ${MUTED}`}>You changed the employee after this answer. Test it again to see the difference.</p> : null}
        <div className={`grid gap-3 ${trial.live ? "md:grid-cols-2" : ""}`}>
          <AnswerCard label={trial.live ? "Your draft" : "Answer"} answer={trial.draft} />
          {trial.live ? <AnswerCard label="Saved version" answer={trial.live} /> : null}
        </div>
      </> : null}
    </div>
  </section>;
}
