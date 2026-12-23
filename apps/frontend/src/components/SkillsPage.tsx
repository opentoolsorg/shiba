import type { JSX, ReactNode } from "react";
import { MainCard } from "./ui/ContextPanel";
import { SegmentedControlItem, SegmentedControlRoot, SegmentedControlSelection } from "./ui/Tabs";

/** `task`: a reviewed version that a person adds to one task. `work`: instructions that an employee finds by itself. */
export type SkillKind = "task" | "work";

const KINDS: ReadonlyArray<{ id: SkillKind; label: string; use: string; manager: string; member: string }> = [
  { id: "task", label: "For one task", use: "You add it to a task, and the approval records its exact text.",
    manager: "Review it and activate it first.", member: "An owner or admin activates it first." },
  { id: "work", label: "For all work", use: "An employee reads it when it helps the work.",
    manager: "Read it yourself before you enable it.", member: "An owner or admin writes it and enables it." },
];

/** What the page around a list of skills needs. Both lists share it, so a change of kind keeps the page still. */
export interface SkillsPageFrame {
  onKindChange?: (kind: SkillKind) => void;
  onOpenApps?: () => void;
  /** The host page already has the title. */
  embedded?: boolean;
}

/** The Skills page: one title, one line, the two kinds of skill, one button, then the list. */
export function SkillsPage({ kind, canManage, onKindChange, onOpenApps, embedded = false, action, label, children }: SkillsPageFrame & {
  kind: SkillKind;
  canManage: boolean;
  /** The one main button, "New skill". Absent while its form is open, or for a person who cannot write a skill. */
  action?: ReactNode;
  label?: string;
  children: ReactNode;
}): JSX.Element {
  const words = KINDS.find((item) => item.id === kind)!;
  return (
    <MainCard>
      <div className="shiba-dashboard-scroll">
        <section aria-label={label} className="shiba-dashboard-body text-(--fg)">
          <header className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              {embedded ? null : (
                <div className="min-w-0">
                  <h1 className="text-2xl font-semibold leading-tight">Skills</h1>
                  <p className="mt-1 text-sm text-(--muted-foreground-1)">Instructions that your AI employees can follow.</p>
                </div>
              )}
              {action}
            </div>
            <div className="flex flex-col items-start gap-2">
              {onKindChange ? (
                <SegmentedControlRoot aria-label="Kind of skill" value={kind} onValueChange={(next) => { if (next) onKindChange(next as SkillKind); }}>
                  <SegmentedControlSelection />
                  {KINDS.map((item) => <SegmentedControlItem key={item.id} value={item.id} className="text-[13px]">{item.label}</SegmentedControlItem>)}
                </SegmentedControlRoot>
              ) : null}
              <p className="text-[13px] text-(--muted-foreground-1)">{words.use} {canManage ? words.manager : words.member}</p>
            </div>
          </header>
          {children}
          <p className="text-[13px] text-(--muted-foreground-2)">
            A skill gives no access to an app, and it approves nothing.
            {onOpenApps ? <>{" "}<button type="button" onClick={onOpenApps} className="min-h-6 font-medium text-(--text-link) hover:underline focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11">Open Apps</button></> : null}
          </p>
        </section>
      </div>
    </MainCard>
  );
}
