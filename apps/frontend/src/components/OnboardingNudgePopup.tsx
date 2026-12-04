import type { OnboardingStatus, OnboardingStepStatus } from "@shiba/shared";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/Dialog";

interface OnboardingNudgePopupProps {
  open: boolean;
  status: OnboardingStatus;
  onResume: (step: OnboardingStepStatus) => void;
  onDismiss: () => void;
}

export function OnboardingNudgePopup({ open, status, onResume, onDismiss }: OnboardingNudgePopupProps) {
  const visible = open && !status.complete;
  if (!visible) return null;

  return (
    <Dialog open={visible} onOpenChange={(next) => { if (!next) onDismiss(); }} closeOnOutsidePress={false}>
      <DialogContent position="none" className="fixed bottom-4 right-4 z-50 max-h-[calc(100dvh-2rem)] w-full max-w-xs overflow-y-auto rounded-xl bg-[var(--popover)] text-[var(--ink)] shadow-[var(--shadow-overlay)] sm:bottom-5 sm:right-5">
        <div className="border-b border-[var(--line)] px-4 py-3">
          <DialogTitle>Your first task is waiting</DialogTitle>
          <DialogDescription className="mt-1 leading-5 text-[var(--ink-2)]">Pick up where you left off. {status.remaining.length} setup steps remain.</DialogDescription>
        </div>
        <details className="px-4 py-2 text-xs text-[var(--ink-2)]">
          <summary className="min-h-8 cursor-pointer list-none py-1 [&::-webkit-details-marker]:hidden">Review remaining steps</summary>
          <ul aria-label="Remaining setup steps" className="list-inside list-disc space-y-1 pb-2 pt-1">
            {status.remaining.map((step) => <li key={step.id}>{step.label}</li>)}
          </ul>
        </details>
        {status.nextStep ? <p className="px-4 pb-2 text-[11px] text-[var(--ink-2)]">Next: {status.nextStep.label}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] px-4 py-3">
          <DialogClose className="min-h-9 rounded-md px-2 text-xs text-[var(--ink-2)] hover:bg-[var(--panel-2)] hover:text-[var(--ink)]">Not now</DialogClose>
          {status.nextStep ? (
            <button type="button" onClick={() => { if (status.nextStep) onResume(status.nextStep); }} className="min-h-9 rounded-md bg-[var(--primary)] px-3 text-xs font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-soft-hover)]">
              Continue setup
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
