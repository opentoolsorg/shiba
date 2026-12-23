/** A person says what must be different, and sees each changed line before the text in the form changes. */
import { EMPLOYEE_CHANGE_MAX_CHARS, type EmployeeChange } from "@shiba/shared";
import { type JSX, useEffect, useRef, useState } from "react";
import { draftChange, failureText } from "../../employee-builder-client";
import { diffTextLines, type TextDiffLine } from "../../text-diff";
import { ACTION, FIELD, MUTED, PRIMARY } from "./employee-styles";
import { LinesToCheck } from "./LinesToCheck";

const LINE: Record<TextDiffLine["kind"], { mark: string; words: string; look: string }> = {
  same: { mark: " ", words: "", look: MUTED },
  added: { mark: "+", words: "Added: ", look: "bg-[color-mix(in_oklch,var(--success)_14%,transparent)] text-(--fg)" },
  removed: { mark: "−", words: "Removed: ", look: "bg-[color-mix(in_oklch,var(--destructive)_12%,transparent)] text-(--fg) line-through" },
};

/** The changed lines with one line around each. A null stands for the lines in between, which are the same. */
function changedParts(before: string, after: string): (TextDiffLine | null)[] {
  const lines = diffTextLines(before, after) ?? [{ kind: "added" as const, text: after }];
  const near = (index: number) => [index - 1, index, index + 1].some((at) => lines[at] && lines[at].kind !== "same");
  return lines.flatMap((line, index) => (near(index) ? [line] : index === 0 || near(index - 1) ? [null] : []));
}

export function ChangeInstructions({ instructions, employeeId, workspaceId, disabled = false, onAccept }: {
  instructions: string;
  employeeId?: string;
  workspaceId?: string;
  /** True while the form writes something else into the same text. */
  disabled?: boolean;
  onAccept: (instructions: string) => void;
}): JSX.Element {
  const [request, setRequest] = useState("");
  const [proposal, setProposal] = useState<(EmployeeChange & { from: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // A person can go on in another field while Shiba writes. Then the focus stays there.
  useEffect(() => {
    const active = document.activeElement;
    if (proposal && (!active || active === document.body || box.current?.contains(active))) heading.current?.focus();
  }, [proposal]);
  const ask = async () => {
    if (busy || disabled || !request.trim() || !instructions.trim()) return;
    setBusy(true);
    setError("");
    setAccepted(false);
    try {
      const change = await draftChange({ instructions, change: request.trim(), ...(employeeId ? { employeeId } : {}) }, workspaceId);
      setProposal({ ...change, from: instructions });
    } catch (failure) {
      setError(failureText(failure, "Shiba could not be reached. Try again."));
    } finally {
      setBusy(false);
    }
  };
  const close = (use: boolean) => {
    if (use && proposal) {
      onAccept(proposal.instructions);
      setRequest("");
      setAccepted(true);
    }
    setProposal(null);
    // The buttons go away with the comparison, so the keyboard goes back to the request.
    field.current?.focus();
  };
  // The form changed while Shiba wrote, so accepting would drop those words.
  const outdated = proposal !== null && proposal.from !== instructions;
  const same = proposal !== null && proposal.instructions === proposal.from;
  return <div ref={box} className="flex min-w-0 flex-col gap-3">
    <label className="flex flex-col gap-1 text-sm font-semibold text-(--fg)">Ask for a change
      <textarea ref={field} rows={2} maxLength={EMPLOYEE_CHANGE_MAX_CHARS} value={request} disabled={busy || disabled} onChange={(event) => { setRequest(event.target.value); setAccepted(false); }}
        onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void ask(); } }}
        placeholder="Make the answers shorter, and always ask for the order number." className={`${FIELD} resize-y text-sm font-normal`} />
    </label>
    <div><button type="button" disabled={busy || disabled || !request.trim() || !instructions.trim()} onClick={() => void ask()} className={ACTION}>{busy ? "Writing the change…" : "Show the change"}</button></div>
    <p role="status" className="sr-only">{proposal ? "The change is ready to check." : ""}</p>
    {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
    {accepted ? <p role="status" className={`text-xs ${MUTED}`}>The new text is in the form. It is not saved yet.</p> : null}
    {proposal ? <div className="flex flex-col gap-3 rounded-(--radius-card) border border-(--border-1) p-3">
      <h4 ref={heading} tabIndex={-1} className="text-sm font-medium text-(--fg) focus:outline-hidden">{same ? "Shiba found nothing to change. Ask in other words." : proposal.summary}</h4>
      {same ? null : <ol aria-label="Changed lines" className="max-h-80 overflow-auto font-mono text-xs leading-5">
        {changedParts(proposal.from, proposal.instructions).map((line, index) => {
          if (!line) return <li key={index} className={`px-2 ${MUTED}`}><span aria-hidden="true">…</span><span className="sr-only">Lines without a change</span></li>;
          const { mark, words, look } = LINE[line.kind];
          return <li key={index} className={`flex gap-2 px-2 ${look}`}>
            <span aria-hidden="true" className="w-3 shrink-0 select-none">{mark}</span>
            <span className="min-w-0 whitespace-pre-wrap wrap-break-word"><span className="sr-only">{words}</span>{line.text || "\u00a0"}</span>
          </li>;
        })}
      </ol>}
      <LinesToCheck lines={proposal.toCheck} />
      {outdated ? <p role="alert" className="text-xs text-(--destructive)">You changed the instructions in the meantime. Ask for the change again, so your words are not lost.</p> : null}
      <div className="flex flex-wrap gap-2">
        {same || outdated ? null : <button type="button" disabled={disabled} className={PRIMARY} onClick={() => close(true)}>Use this text</button>}
        <button type="button" className={ACTION} onClick={() => close(false)}>{same || outdated ? "Close" : "Keep the old text"}</button>
      </div>
    </div> : null}
  </div>;
}
