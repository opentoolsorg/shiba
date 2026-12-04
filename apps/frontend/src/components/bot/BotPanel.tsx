import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Tabs, TabsList, TabsTab } from "../ui/Tabs";

export const QUIET_BUTTON =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-[var(--muted-foreground-2)] hover:bg-[var(--secondary)] hover:text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

export const FIELD_CLASS =
  "min-h-9 w-full border border-[var(--border-1)] bg-[var(--card)] px-2 text-xs text-[var(--fg)] placeholder:text-[var(--muted-foreground-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

/**
 * One settings row that expands in place, like the profile drawer it mirrors.
 * A real button with aria-expanded/aria-controls so Tab, Enter and Space behave,
 * and the summary stays readable when collapsed.
 */
export function Disclosure({ label, summary, id, open, onOpenChange, children }: {
  label: string;
  summary?: string;
  id?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const generated = useId();
  const panelId = `bot-disclosure-${id ?? generated}`;
  return (
    <div className="py-0.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onOpenChange(!open)}
        className="group flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
      >
        <span className="shrink-0 text-xs font-medium text-[var(--muted-foreground-1)] transition-colors group-hover:text-[var(--fg)]">{label}</span>
        {summary && !open ? (
          <span className="ml-auto min-w-0 flex-1 truncate text-right text-[11px] text-[var(--muted-foreground-2)]">{summary}</span>
        ) : null}
        <ChevronRight
          aria-hidden="true"
          className={`ml-auto size-3.5 shrink-0 text-[var(--icon-muted)] motion-safe:transition-transform motion-safe:duration-150 ${open ? "rotate-90" : ""}`}
        />
      </button>
      <div id={panelId} hidden={!open} className="px-2 pb-3 pt-1">
        {children}
      </div>
    </div>
  );
}

export type BotPanelTab = "details" | "library" | "computer";

/**
 * What the panel's run and output lists actually cover. `state` keeps a read
 * that has not landed apart from a verified empty one, and the thread fields
 * say which conversation the rows came from: the dashboard reads runs per
 * session, so a bot's other threads are not in this list.
 */
export interface BotRunsScope {
  state: "loading" | "error" | "ready";
  threadName?: string;
  otherThreadCount: number;
}

/** The sentence that names the narrower coverage, or null when it is the whole bot. */
export function botRunsScopeNote(scope: BotRunsScope | undefined): string | null {
  if (!scope || scope.otherThreadCount === 0) return null;
  const threads = scope.otherThreadCount === 1 ? "1 other thread" : `${scope.otherThreadCount} other threads`;
  return `This employee's ${threads} keep their own runs; open one to see them.`;
}

export const BOT_TABS: readonly { id: BotPanelTab; label: string }[] = [
  { id: "details", label: "Details" },
  { id: "library", label: "Library" },
  { id: "computer", label: "Computer" },
];

export function BotTabList({ active, onChange, children }: { active: BotPanelTab; onChange: (tab: BotPanelTab) => void; children?: ReactNode }) {
  return (
    <Tabs className="flex min-h-0 flex-1 flex-col" value={active} onValueChange={(next) => { if (next) onChange(next as BotPanelTab); }}>
      <TabsList aria-label="Agent details tabs" className="gap-1 border-b-0 pt-1">
        {BOT_TABS.map((tab) => (
          <TabsTab
            key={tab.id}
            value={tab.id}
            className="min-h-11 rounded-md border-b-0 px-2.5 text-xs font-medium data-[selected]:shadow-[inset_0_-1px_0_var(--fg)]"
          >
            {tab.label}
          </TabsTab>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
}

export type BotNoticeTone = "ok" | "err" | "busy";

/** One status line per panel action, announced rather than only coloured. */
export function BotNotice({ notice }: { notice: { tone: BotNoticeTone; text: string } | null }) {
  if (!notice) return null;
  return (
    <p
      role={notice.tone === "err" ? "alert" : "status"}
      className={`px-1 text-[11px] leading-relaxed ${notice.tone === "err" ? "text-[var(--destructive)]" : "text-[var(--muted-foreground-2)]"}`}
    >
      {notice.text}
    </p>
  );
}

/** A load or empty state that says which one it is, so an empty list is never a mystery. */
export function BotSectionState({ tone = "info", children, retry }: { tone?: "info" | "error"; children: ReactNode; retry?: () => void }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 border border-dashed border-[var(--border-1)] px-3 py-4 text-[11px] ${tone === "error" ? "text-[var(--destructive)]" : "text-[var(--muted-foreground-2)]"}`}>
      <p role={tone === "error" ? "alert" : "status"} className="min-w-0 flex-1">{children}</p>
      {retry ? <button type="button" onClick={retry} className="underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">Retry</button> : null}
    </div>
  );
}

export const formatBytes = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
