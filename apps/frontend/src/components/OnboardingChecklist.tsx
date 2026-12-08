import { useCallback, useEffect, useState, type JSX } from "react";
import { Check, X } from "lucide-react";
import { CHECKLIST_ITEMS, checklistVisible, readChecklist, writeChecklist, type ChecklistItemId, type ChecklistState } from "../onboarding-checklist";

function ProgressRing({ value }: { value: number }) {
  const circumference = 2 * Math.PI * 7;
  return <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0 -rotate-90">
    <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
    <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeDasharray={circumference} strokeDashoffset={circumference * (1 - value)} />
  </svg>;
}

/** "Get started n/6" in the rail footer, shown once setup is finished or skipped, until done or dismissed. */
export function OnboardingChecklist({ scope, derivedDone, onOpenItem, items = CHECKLIST_ITEMS, tipEnabled = true }: {
  scope: string | null;
  /** Items already complete because of real workspace state, regardless of clicks. */
  derivedDone: readonly ChecklistItemId[];
  onOpenItem: (id: ChecklistItemId) => void;
  /** The one-time floating tip sits beside the rail; in the mobile sheet it would cover neighboring controls. */
  tipEnabled?: boolean;
  /** Display order and scope; team workspaces lead with inviting a teammate and omit steps that cannot finish there. */
  items?: readonly typeof CHECKLIST_ITEMS[number][];
}): JSX.Element | null {
  const [state, setState] = useState<ChecklistState | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!scope) return;
    const sync = () => setState(readChecklist(scope));
    sync();
    window.addEventListener("shiba:onboarding-checklist", sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener("shiba:onboarding-checklist", sync); window.removeEventListener("storage", sync); };
  }, [scope]);
  const update = useCallback((change: (current: ChecklistState) => ChecklistState) => {
    if (!scope) return;
    const next = change(readChecklist(scope));
    writeChecklist(scope, next);
    setState(next);
  }, [scope]);
  if (!scope || !state || !checklistVisible(state, derivedDone, items)) return null;
  const doneAll = new Set<ChecklistItemId>([...state.done, ...derivedDone]);
  const done = new Set<ChecklistItemId>(items.filter((item) => doneAll.has(item.id)).map((item) => item.id));
  const progress = done.size / items.length;
  const showTooltip = tipEnabled && !state.tooltipSeen && !open;
  const openItem = (id: ChecklistItemId) => {
    // Opening a surface never completes its step; completion derives from real workspace state
    // (for invites: an actually created invitation), never from the click.
    setOpen(false);
    onOpenItem(id);
  };
  return (
    <div className="relative flex justify-center">
      <button
        type="button"
        aria-label={`Get started, ${done.size} of ${items.length} done`}
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && !state.tooltipSeen) update((current) => ({ ...current, tooltipSeen: true }));
        }}
        className="shiba-shell-icon"
      >
        <ProgressRing value={progress} />
      </button>
      {open ? (
        <div role="dialog" aria-label="Get started checklist" className="absolute bottom-full left-0 z-50 mb-2 w-72 rounded-[var(--radius-panel)] border border-[var(--border-1)] bg-[var(--card)] p-2 shadow-lg">
          <div className="flex items-center justify-between px-2 pb-1.5 pt-1">
            <p className="text-sm font-medium text-[var(--fg)]">Get started with Shiba</p>
            <button type="button" aria-label="Hide checklist" className="shiba-shell-icon"
              onClick={() => { update((current) => ({ ...current, dismissed: true })); setOpen(false); }}>
              <X className="size-3.5" />
            </button>
          </div>
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => openItem(item.id)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] text-[var(--fg)] hover:bg-[var(--secondary)]">
                  <span className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${done.has(item.id) ? "border-transparent bg-[var(--fg)] text-[var(--bg)]" : "border-[var(--border-1)]"}`}>
                    {done.has(item.id) ? <Check className="size-2.5" strokeWidth={3} /> : null}
                  </span>
                  <span className={done.has(item.id) ? "text-[var(--muted-foreground-2)] line-through" : ""}>{item.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {showTooltip ? (
        <div role="status" className="pointer-events-none absolute bottom-0 left-full z-50 ml-3 w-60 rounded-[var(--radius-panel)] border border-[var(--border-1)] bg-[var(--card)] p-3 text-xs shadow-lg">
          <p className="text-[13px] font-medium text-[var(--fg)]">Your setup checklist lives here</p>
          <p className="mt-1 text-[var(--muted-foreground-2)]">Finish the remaining setup steps whenever you are ready.</p>
          <button type="button" className="pointer-events-auto mt-2 rounded-md border border-[var(--border-1)] px-2 py-1 text-[var(--fg)]"
            onClick={() => update((current) => ({ ...current, tooltipSeen: true }))}>Got it</button>
        </div>
      ) : null}
    </div>
  );
}
