import { type ComponentProps, type ComponentType, type ReactElement, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { whenIdle } from "./lazy-view";

export interface MenuTriggerParts {
  /** What the button shows and its accessible name. */
  trigger: ComponentProps<"button">;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Keeps the menu library out of the first paint. A plain button with the same
 * look stands in until the menu's code is there. The code loads when the
 * browser is idle, or at the first sign that the person wants the menu. A press
 * on the stand-in is kept, and opens the menu when it arrives.
 */
export function lazyMenu<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): ((props: Omit<ComponentProps<T>, "triggerRef">) => ReactElement) & { preload: () => Promise<unknown>; isLoaded: () => boolean } {
  let ready: ComponentType<any> | null = null;
  const preload = async () => {
    const module = await load();
    ready = module.default;
    return module;
  };
  function LazyMenu(props: Omit<ComponentProps<T>, "triggerRef">): ReactElement {
    const [Ready, setReady] = useState(() => ready);
    const button = useRef<HTMLButtonElement>(null);
    const pressed = useRef(false);
    const focusAtPress = useRef<Element | null>(null);
    const focused = useRef(false);
    const start = useCallback(() => {
      preload().then(
        () => {
          const focus = document.activeElement;
          focused.current = button.current !== null && focus === button.current;
          // The person went on to another field, so the menu must not take the focus from it.
          if (!focused.current && focus !== document.body && focus !== focusAtPress.current) pressed.current = false;
          setReady(() => ready);
        },
        () => {
          if (pressed.current) toast.error("The menu did not load. Check your connection, then try again.");
          pressed.current = false;
        },
      );
    }, []);
    useEffect(() => (Ready ? undefined : whenIdle(start)), [Ready, start]);
    // The menu's own button took the place of the stand-in, so it gets the focus and the press.
    useLayoutEffect(() => {
      if (!Ready) return;
      if (focused.current || pressed.current) button.current?.focus();
      if (pressed.current) button.current?.click();
      focused.current = pressed.current = false;
    }, [Ready]);
    if (Ready) return <Ready {...props} triggerRef={button} />;
    const press = () => { pressed.current = true; focusAtPress.current = document.activeElement; start(); };
    return (
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={false}
        {...(props as unknown as MenuTriggerParts).trigger}
        ref={button}
        onPointerEnter={start}
        onFocus={start}
        // The code can arrive between the two halves of a click, so a mouse press counts from its start.
        onPointerDown={(event) => { if (event.button === 0 && event.pointerType !== "touch") press(); }}
        onClick={press}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          press();
        }}
      />
    );
  }
  return Object.assign(LazyMenu, { preload, isLoaded: () => ready !== null });
}
