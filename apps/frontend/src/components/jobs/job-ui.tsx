import { Check, Copy } from "lucide-react";
import { type JSX, type ReactNode, useEffect, useId, useState } from "react";
import { viewButtonClass } from "../ui/button-classes";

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
