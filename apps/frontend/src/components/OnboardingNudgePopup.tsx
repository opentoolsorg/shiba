import type { OnboardingStatus, OnboardingStepStatus } from "@shiba/shared";
import { useEffect, useId, useRef } from "react";

interface OnboardingNudgePopupProps {
  open: boolean;
  status: OnboardingStatus;
  onResume: (step: OnboardingStepStatus) => void;
  onDismiss: () => void;
}

export function OnboardingNudgePopup({ open, status, onResume, onDismiss }: OnboardingNudgePopupProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const visible = open && !status.complete;

  useEffect(() => {
    if (!visible) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const buttons = () => Array.from(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    buttons()[0]?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissRef.current();
      }
      if (event.key === "Tab") {
        const controls = buttons();
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-end justify-end p-4 sm:p-5">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} className="pointer-events-auto max-h-[calc(100dvh-2rem)] w-full max-w-xs overflow-y-auto rounded-xl border border-[var(--border-1)] bg-[var(--popover)] text-[var(--ink)] shadow-[var(--shadow-overlay)]">
        <div className="border-b border-[var(--line)] px-4 py-3">
          <h2 id={titleId} className="text-sm font-semibold">Your first task is waiting</h2>
          <p id={descriptionId} className="mt-1 text-xs leading-5 text-[var(--ink-2)]">Pick up where you left off. {status.remaining.length} setup steps remain.</p>
        </div>
        <details className="px-4 py-2 text-xs text-[var(--ink-2)]">
          <summary className="min-h-8 cursor-pointer list-none py-1 [&::-webkit-details-marker]:hidden">Review remaining steps</summary>
          <ul aria-label="Remaining setup steps" className="list-inside list-disc space-y-1 pb-2 pt-1">
            {status.remaining.map((step) => <li key={step.id}>{step.label}</li>)}
          </ul>
        </details>
        {status.nextStep ? <p className="px-4 pb-2 text-[11px] text-[var(--ink-2)]">Next: {status.nextStep.label}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] px-4 py-3">
          <button type="button" onClick={onDismiss} className="min-h-9 rounded-md px-2 text-xs text-[var(--ink-2)] hover:bg-[var(--panel-2)] hover:text-[var(--ink)]">Not now</button>
          {status.nextStep ? (
            <button type="button" onClick={() => { if (status.nextStep) onResume(status.nextStep); }} className="min-h-9 rounded-md bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-soft-hover)]">
              Continue setup
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
