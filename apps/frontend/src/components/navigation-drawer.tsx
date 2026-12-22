import { useId, type ComponentPropsWithRef, type JSX } from "react";
import { formatTimeAgo, statusLabel } from "../ui-helpers";
import type { SessionItem } from "./SessionsSidebar";
import { Dialog, DialogContent } from "./ui/Dialog";
import { ListboxOption, ListboxRoot } from "./ui/Listbox";

export { AgentSidebar } from "./AgentExperience";

/** The menu as a drawer, on a small screen. */
export function NavigationDrawer({ containerRef, onClose, ...props }: Omit<ComponentPropsWithRef<"aside">, "ref"> & {
  containerRef?: (node: HTMLElement | null) => void;
  onClose?: () => void;
}): JSX.Element {
  return (
    <Dialog defaultOpen modal="trap-focus" onOpenChange={(next) => { if (!next) onClose?.(); }}>
      <DialogContent
        position="none"
        ref={containerRef}
        {...props}
        className="shiba-navigation-sheet fixed inset-y-0 left-0 z-50 h-dvh max-h-none w-[min(340px,calc(100vw-1rem))] max-w-none rounded-none border-y-0 border-l-0 shadow-none"
      />
    </Dialog>
  );
}

export function navStatusDotClass(status: string, live?: boolean): string {
  if (live || status === "live" || status === "running") {
    return "bg-(--primary) animate-pulse-subtle";
  }
  if (status === "waiting-approval" || status === "pending") {
    return "bg-(--warning-fg)";
  }
  if (status === "completed") {
    return "bg-(--success)";
  }
  if (status === "unknown") {
    return "bg-(--attention)";
  }
  if (status === "error" || status === "aborted" || status === "cancelled") {
    return "bg-(--destructive)";
  }
  return "bg-(--muted-foreground-3)";
}

/** The person's threads in the drawer. The open thread can be picked again, to close the drawer. */
export function DrawerThreads({ sessions, selectedSessionId, onOpen }: {
  sessions: SessionItem[];
  selectedSessionId?: string | null;
  onOpen: (id: string) => void;
}): JSX.Element {
  const listId = useId();
  return (
    <ListboxRoot
      activation="manual"
      aria-label="Threads"
      value={selectedSessionId ?? null}
      onValueChange={(next: string | null) => {
        if (next) onOpen(next);
      }}
    >
      {sessions.map((session) => (
        <ListboxOption
          id={`${listId}-thread-${session.id}`}
          key={session.id}
          value={session.id}
          className="shiba-area-link flex cursor-pointer"
          onClick={() => {
            if (session.id === selectedSessionId) onOpen(session.id);
          }}
          onKeyDown={(event) => {
            if ((event.key === "Enter" || event.key === " ") && session.id === selectedSessionId) onOpen(session.id);
          }}
        >
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${navStatusDotClass(session.status, session.live)}`}
          />
          <span className="min-w-0">
            <span className="block truncate">{session.title || "Untitled thread"}</span>
            <span className="block truncate text-[12px] text-(--muted-foreground-3)">
              {[
                statusLabel(session.status),
                session.repoName,
                session.updatedAt > 0 ? formatTimeAgo(session.updatedAt) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
        </ListboxOption>
      ))}
    </ListboxRoot>
  );
}
