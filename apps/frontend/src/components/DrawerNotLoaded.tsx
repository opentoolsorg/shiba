import type { JSX } from "react";

/**
 * Stands in for the drawer when its code did not load, so the page behind it stays.
 * A reload is the way back: after an update of Shiba, the old file is gone.
 */
export function DrawerNotLoaded(): JSX.Element {
  return (
    <div
      role="alert"
      className="shiba-navigation-sheet fixed inset-y-0 left-0 z-50 items-start gap-3 text-sm"
    >
      <p>The menu did not load. Check your connection, then reload the page.</p>
      <button
        type="button"
        className="min-h-11 rounded-button bg-(--primary) px-4 font-medium text-(--primary-text) hover:bg-(--button-primary-hover)"
        onClick={() => window.location.reload()}
      >
        Reload
      </button>
    </div>
  );
}
