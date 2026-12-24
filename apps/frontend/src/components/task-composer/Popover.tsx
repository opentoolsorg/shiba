import { type JSX, type ReactNode, useEffect, useRef } from "react";

export type PopoverKind = "menu" | "repo" | "branch" | "harness" | "model" | "effort" | "access" | "target" | "config" | "env" | "mention" | null;

/**
 * One popover surface anchored to its trigger. Panels open upward — the
 * composer docks at the viewport bottom, so a downward menu would clip.
 * Closes on Escape and on any pointerdown outside its wrapper.
 */
export function Popover({
  kind,
  open,
  onClose,
  labelledBy,
  returnFocusId = labelledBy,
  className = "",
  children,
}: {
  kind: Exclude<PopoverKind, null>;
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  returnFocusId?: string;
  className?: string;
  children: ReactNode;
}): JSX.Element | null {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    const panel = ref.current;
    if (panel) {
      const rect = panel.getBoundingClientRect();
      const shift = Math.max(16 - rect.left, Math.min(0, window.innerWidth - 16 - rect.right));
      panel.style.transform = `translateX(${shift}px)`;
      panel.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled), select:not(:disabled)")?.focus();
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // The trigger owns its toggle. Closing during pointer-down would make
      // its subsequent click reopen the popover instead of closing it.
      if (ref.current && !ref.current.contains(target) && !document.getElementById(labelledBy)?.contains(target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        document.getElementById(returnFocusId)?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose, labelledBy, returnFocusId]);
  if (!open) return null;
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: both roles name the popover with aria-labelledby; the model list holds buttons and a search field, so it is a dialog rather than a menu.
    <div
      ref={ref}
      role={kind === "model" ? "dialog" : "menu"}
      aria-labelledby={labelledBy}
      data-popover={kind}
      className={`absolute bottom-full mb-1.5 z-40 bg-(--popover) border border-(--border-1) rounded-overlay shadow-overlay max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto ${className}`}
    >
      {children}
    </div>
  );
}
