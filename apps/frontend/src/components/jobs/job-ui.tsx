import { Check, Copy } from "lucide-react";
import { type JSX, type ReactNode, useEffect, useId, useState } from "react";
import { JobRequestError } from "../../jobs-client";
import { AiSettingsButton } from "../AiSettingsButton";
import { useComposerModelGate } from "../ComposerModelGate";
import { primaryButtonClass, viewButtonClass } from "../ui/button-classes";

export const fieldClass =
  "w-full rounded-md border border-(--input-border) bg-(--card) px-3 py-2 text-sm text-(--fg) placeholder:text-(--muted-foreground-3) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:opacity-60";

export const cardClass = "rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4";

/** Label, control and hint. `children` receives the ids that tie them together. */
export function Field({ label, hint, children }: {
  label: string;
  hint?: string;
  children: (control: { id: string; "aria-describedby"?: string }) => ReactNode;
}): JSX.Element {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-(--fg)">{label}</label>
      {children({ id, ...(hint ? { "aria-describedby": hintId } : {}) })}
      {hint ? <p id={hintId} className="text-[13px] text-(--muted-foreground-2)">{hint}</p> : null}
    </div>
  );
}

/** Starts a job that needs AI. Without an AI key it waits, and says why beside it. */
export function StartAiJobButton({ disabled, children }: { disabled: boolean; children: ReactNode }): JSX.Element {
  const { blocked } = useComposerModelGate();
  const reasonId = useId();
  return (
    <>
      <button type="submit" className={primaryButtonClass} disabled={disabled || blocked} aria-describedby={blocked ? reasonId : undefined}>{children}</button>
      {blocked ? <span id={reasonId} className="text-[13px] text-(--muted-foreground-2)">This job needs an AI key.</span> : null}
    </>
  );
}

/** Why a job did not start: words, or what the request threw. */
export function JobError({ error }: { error: unknown }): JSX.Element | null {
  const { onConnect } = useComposerModelGate();
  if (!error) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-(--destructive)">{typeof error === "string" ? error : error instanceof Error ? error.message : "The job could not start."}</p>
      <AiSettingsButton code={error instanceof JobRequestError ? error.code : undefined} onOpen={onConnect} />
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }): JSX.Element {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(() => setState("copied"), () => setState("failed"));
  return (
    <button type="button" className={viewButtonClass} onClick={() => void copy()}>
      {state === "copied" ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      <span aria-live="polite">
        {state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : label}
      </span>
    </button>
  );
}

const show = (value: string | number | null) =>
  typeof value === "number" ? value.toLocaleString("en-US", { maximumFractionDigits: 4 }) : (value ?? "");

/** A small table that scrolls inside its card. */
export function DataGrid({ caption, columns, rows }: {
  caption: string;
  columns: string[];
  rows: (string | number | null)[][];
}): JSX.Element {
  return (
    <div className="max-h-96 overflow-auto rounded-(--radius-card) border border-(--border-1) bg-(--card)">
      <table className="w-full text-left text-[13px] text-(--fg)">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-(--muted-foreground-2)">
          <tr>{columns.map((column, index) => <th key={index} scope="col" className="whitespace-nowrap border-b border-(--border-1) px-3 py-2 font-medium">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-(--border-1) last:border-b-0">
              {row.map((value, position) => (
                <td key={position} className={`max-w-72 truncate px-3 py-2 ${typeof value === "number" ? "tabular-nums" : ""}`}>{show(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A plain list, or nothing when it is empty. */
export const Lines = ({ items }: { items: ReactNode[] }) =>
  items.length ? (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-(--fg)">
      {items.map((item, index) => <li key={index}>{item}</li>)}
    </ul>
  ) : null;
export const WebLink = ({ title, url }: { title: string; url: string }) => (
  <a href={url} target="_blank" rel="noreferrer" className="break-words underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-(--ring)">{title}</a>
);
