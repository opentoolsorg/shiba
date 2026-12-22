import { useCallback, useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";

/**
 * Keeps keyboard focus on the page when the focused card or request row goes away. Focus moves to the
 * card's own action, then to the heading of its section, then to `title`.
 */
export function useKeepFocus(title: RefObject<HTMLElement | null>) {
  const last = useRef<{ element: HTMLElement; box: Element; heading: HTMLElement | null } | null>(null);
  const place = useCallback((): HTMLElement | null => {
    const spot = last.current;
    if (!spot) return null;
    if (spot.element.isConnected) return spot.element;
    const action = spot.box.isConnected ? [...spot.box.querySelectorAll<HTMLElement>("a, button")].at(-1) : null;
    return action ?? (spot.heading?.isConnected ? spot.heading : title.current);
  }, [title]);
  // Runs after every render, because any of them can remove the focused element. A layout effect moves
  // focus in the same step as the removal, so no key press can land on an unfocused page.
  useLayoutEffect(() => {
    if (last.current && !last.current.element.isConnected && document.activeElement === document.body) place()?.focus({ preventScroll: true });
  });
  return {
    place,
    track: {
      onFocusCapture: ({ target }: FocusEvent<HTMLElement>) => {
        const box = target.closest("article, li");
        last.current = box ? { element: target, box, heading: box.closest("section")?.querySelector<HTMLElement>("h2[tabindex]") ?? null } : null;
      },
      // The person clicked away. A new window also blurs, but then the element stays the active one.
      onBlurCapture: ({ target, relatedTarget }: FocusEvent<HTMLElement>) => {
        if (!relatedTarget && document.activeElement !== target) last.current = null;
      },
    },
  };
}
