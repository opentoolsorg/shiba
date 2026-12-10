import { type JSX, useState } from "react";
import { X } from "lucide-react";

const DISMISSED_KEY = "shiba.emptyPersonalWorkspaceNotice";

function storedDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * An empty employee list in the personal workspace reads as "no access". This
 * says the workspace has no employees and where access comes from instead.
 * Dismissal lasts for the tab session; a new session asks again.
 */
export function EmptyPersonalWorkspaceNotice(): JSX.Element | null {
  const [dismissed, setDismissed] = useState(storedDismissed);
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage is unavailable in some privacy modes; the notice still hides for this render.
    }
  };
  return (
    <aside
      aria-label="Empty personal workspace"
      className="flex items-start gap-2 border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted-foreground-1)]"
    >
      <p className="min-w-0 flex-1 py-1">
        Your personal workspace has no employees. Hire one here, or get access from the Team members view.
      </p>
      <button
        type="button"
        aria-label="Dismiss notice"
        onClick={dismiss}
        className="-mr-1 inline-flex size-9 shrink-0 items-center justify-center rounded-button text-[var(--muted-foreground-1)] hover:bg-[var(--card-hover)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:size-11"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </aside>
  );
}
