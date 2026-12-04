import type { JSX } from "react";
import { ArrowLeft, ArrowRight, LayoutDashboard, LayoutGrid, List } from "lucide-react";
import type { LibraryView } from "./model";

const VIEWS: Array<[LibraryView, string, typeof List]> = [["masonry", "Masonry view", LayoutDashboard], ["grid", "Grid view", LayoutGrid], ["list", "List view", List]];
const iconButton = "inline-flex size-8 items-center justify-center rounded-lg text-[var(--muted-foreground-2)] outline-none transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--fg)] focus-visible:ring-1 focus-visible:ring-[var(--border-3)] disabled:pointer-events-none disabled:opacity-40 touch:size-11";

type Props = {
  title: string; canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void;
  view: LibraryView; onView: (view: LibraryView) => void; selectMode: boolean; onSelectMode: () => void;
};

export function LibraryTopBar({ title, canBack, canForward, onBack, onForward, view, onView, selectMode, onSelectMode }: Props): JSX.Element {
  return <header className="flex min-h-[38px] shrink-0 items-center gap-1 border-b border-[var(--border-1)] px-2 py-1">
    <button type="button" aria-label="Back" title="Back" disabled={!canBack} onClick={onBack} className={iconButton}><ArrowLeft aria-hidden="true" size={16} /></button>
    <button type="button" aria-label="Forward" title="Forward" disabled={!canForward} onClick={onForward} className={iconButton}><ArrowRight aria-hidden="true" size={16} /></button>
    <h1 className="ml-1 min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--fg)]">{title}</h1>
    <div role="group" aria-label="View" className="flex gap-0.5">
      {VIEWS.map(([id, label, Icon]) => <button key={id} type="button" aria-label={label} title={label} aria-pressed={view === id} onClick={() => onView(id)} className={`${iconButton} ${view === id ? "bg-[var(--surface-subtle)] !text-[var(--fg)]" : ""}`}><Icon aria-hidden="true" size={16} /></button>)}
    </div>
    <button type="button" aria-pressed={selectMode} onClick={onSelectMode} className={`inline-flex h-8 items-center rounded-lg px-3 text-sm outline-none transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--fg)] focus-visible:ring-1 focus-visible:ring-[var(--border-3)] touch:h-11 ${selectMode ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)]"}`}>{selectMode ? "Done" : "Select"}</button>
  </header>;
}
