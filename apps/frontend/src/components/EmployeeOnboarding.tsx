import { useRef, useState } from "react";
import { EMPLOYEE_TEMPLATES, type EmployeeTemplate } from "../employee-templates";
import { AgentAvatar } from "./AgentAvatar";
import { QUIET_BUTTON } from "./ui/button-classes";

export function EmployeeOnboarding({ onSelect, onSkip }: { onSelect: (template: EmployeeTemplate) => Promise<void>; onSkip: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const choose = async (template: EmployeeTemplate) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(template.id);
    setError(null);
    try { await onSelect(template); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not set up this agent. Try again."); }
    finally { pending.current = false; setBusy(null); }
  };
  return <section aria-label="Set up your AI employees" className="w-full border-b border-(--border-1) bg-(--bg) px-4 py-4 text-(--fg) sm:px-6">
    <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><div><h2 className="text-base font-medium">Set up your AI employees</h2><p className="mt-1 text-xs leading-5 text-(--muted-foreground-2)">Choose a role to start a thread. Work stays a draft until you approve.</p></div><button type="button" disabled={busy !== null} className={QUIET_BUTTON} onClick={onSkip}>Skip for now</button></div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{EMPLOYEE_TEMPLATES.map((template) => <button type="button" key={template.id} disabled={busy !== null} aria-pressed={busy === template.id} onClick={() => void choose(template)} className="flex min-h-11 items-start gap-2.5 rounded-lg bg-[color-mix(in_oklch,var(--surface-muted)_60%,transparent)] p-2.5 text-left transition-colors hover:bg-(--secondary) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:opacity-60"><AgentAvatar id={template.id} name={template.label} role={template.id} size={28} decorative className="mt-0.5 shrink-0" /><span className="min-w-0"><span className="block text-xs font-medium leading-5">{busy === template.id ? `Setting up ${template.label.toLowerCase()}…` : template.label}</span><span className="mt-0.5 block text-[12px] leading-4 text-(--muted-foreground-2)">{template.description}</span></span></button>)}</div>
      {error ? <p role="alert" className="mt-3 text-xs text-(--destructive)">{error}</p> : null}
    </div>
  </section>;
}
