import type { JSX, ReactNode, RefObject } from "react";
import { ExternalLink, Plus, Search } from "lucide-react";
import { appButtonClass, appFieldClass, appQuietButtonClass } from "./app-state";

export function AppsHeader({ search, titleRef, searchRef, onSearch, onAddCustom }: {
  search: string; titleRef: RefObject<HTMLHeadingElement | null>; searchRef: RefObject<HTMLInputElement | null>; onSearch: (value: string) => void; onAddCustom?: () => void;
}): JSX.Element {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 ref={titleRef} tabIndex={-1} className="text-2xl font-semibold text-(--fg) outline-hidden">Apps</h1>
          <p className="mt-1 text-sm text-(--muted-foreground-1)">Connect the tools you already use.</p>
        </div>
        <button type="button" onClick={onAddCustom} className={appButtonClass}><Plus className="size-4" aria-hidden="true" />Add custom</button>
      </div>
      <label className="relative block">
        <span className="sr-only">Search apps</span>
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-(--muted-foreground-2)" aria-hidden="true" />
        <input ref={searchRef} type="search" value={search} maxLength={200} onChange={(event) => onSearch(event.target.value)} placeholder="Search apps, such as Gmail or Shopify" className={`${appFieldClass} h-12 pl-10`} />
      </label>
    </header>
  );
}

/** One message box. `alert` is for problems; `status` is for progress. */
export function AppsMessage({ role, children, action }: { role?: "alert" | "status"; children: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-(--radius-card-sm) border border-(--border-1) bg-(--card) px-4 py-2">
      <p role={role} className={`min-w-0 py-1.5 text-sm wrap-anywhere ${role === "alert" ? "text-(--danger-fg)" : "text-(--fg)"}`}>{children}</p>
      {action}
    </div>
  );
}

/** What to do when an app is missing. Members ask their team; everyone else adds it. */
export function MissingAppHelp({ canAsk, suggestToComposio, onAsk, onAddCustom, children }: {
  canAsk: boolean; suggestToComposio: boolean; onAsk: () => void; onAddCustom?: () => void; children?: ReactNode;
}): JSX.Element {
  // Alone in an empty result it is the main action; next to a sentence it is a quiet link.
  const buttonClass = children ? appQuietButtonClass : appButtonClass;
  return (
    <div className="flex flex-col items-center gap-1 text-[13px] text-(--muted-foreground-1)">
      <div className="flex flex-wrap items-center justify-center">
        {children}
        {canAsk
          ? <button type="button" onClick={onAsk} className={buttonClass}>Ask for it</button>
          : <button type="button" onClick={onAddCustom} className={buttonClass}>Add it as a custom app</button>}
      </div>
      {suggestToComposio && !canAsk ? (
        <p>You can also suggest it on{" "}
          <a href="https://request.composio.dev/boards/tool-requests" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-(--text-link) underline underline-offset-2">
            Composio's public board<ExternalLink className="size-3.5" aria-hidden="true" /><span className="sr-only"> (opens a new tab)</span>
          </a>
        </p>
      ) : null}
    </div>
  );
}
