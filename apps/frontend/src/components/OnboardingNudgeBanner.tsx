import type { OnboardingStatus, OnboardingStepStatus } from "@shiba/shared";
import { ChevronDown } from "lucide-react";
import { useState } from "react";

interface OnboardingNudgeBannerProps {
  status: OnboardingStatus;
  onResume: (step: OnboardingStepStatus) => void;
  onDismiss: () => void;
}

export function OnboardingNudgeBanner({ status, onResume, onDismiss }: OnboardingNudgeBannerProps) {
  const [dismissed, setDismissed] = useState(false);
  if (status.complete || dismissed) return null;

  return (
    <section aria-label="Setup reminder" className="flex h-9 shrink-0 items-center gap-2 overflow-visible border-b border-[var(--line)] px-3 text-xs text-[var(--muted-foreground-2)] sm:px-4">
      <h2 className="shrink-0 text-xs font-medium text-[var(--fg)]">Finish setup — {status.remaining.length} steps left</h2>
      {status.nextStep ? <span className="hidden min-w-0 flex-1 truncate sm:inline">Next: {status.nextStep.label}</span> : <span className="flex-1" />}
      <details className="group relative hidden shrink-0 sm:block">
        <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md px-1.5 text-[11px] text-[var(--muted-foreground-3)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] [&::-webkit-details-marker]:hidden">
          Steps
          <ChevronDown className="size-3 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="absolute right-0 top-8 z-40 min-w-56 rounded-lg border border-[var(--border-1)] bg-[var(--popover)] p-2 shadow-[var(--shadow-overlay)]">
          <ul aria-label="Remaining setup steps" className="flex flex-col gap-1 text-xs text-[var(--muted-foreground-2)]">
            {status.remaining.map((step) => <li key={step.id} className="rounded px-1.5 py-1">{step.label}</li>)}
          </ul>
        </div>
      </details>
      {status.nextStep ? (
        <button type="button" onClick={() => { if (status.nextStep) onResume(status.nextStep); }} className="min-h-8 shrink-0 rounded-md px-2 text-xs font-medium text-[var(--text-link)] hover:bg-[var(--primary-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
          Continue
        </button>
      ) : null}
      <button type="button" onClick={() => { setDismissed(true); onDismiss(); }} className="min-h-8 shrink-0 rounded-md px-2 text-xs text-[var(--muted-foreground-3)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
        Dismiss
      </button>
    </section>
  );
}
