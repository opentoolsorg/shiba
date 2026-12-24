import { type ComponentProps, type JSX, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  Menu,
  MenuCheckboxItem as SdkCheckboxItem,
  MenuContent as SdkContent,
  MenuGroup as SdkGroup,
  MenuGroupLabel as SdkGroupLabel,
  MenuItem as SdkItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem as SdkRadioItem,
  MenuSeparator as SdkSeparator,
  MenuSub,
  MenuSubContent as SdkSubContent,
  MenuSubTrigger as SdkSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { Check } from "lucide-react";

type WithClass<T> = Omit<T, "className"> & { className?: string };
type WithIndicator<T> = Omit<WithClass<T>, "children"> & { children?: ReactNode };

const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" ");

const POPUP = "pointer-events-auto z-50 max-h-[min(var(--available-height),28rem)] overflow-y-auto rounded-xl border border-(--border-1) bg-(--popover) text-sm text-(--fg) shadow-overlay focus-visible:outline-hidden";
const ITEM = "flex min-h-11 w-full cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-hidden data-highlighted:bg-(--secondary) data-disabled:cursor-not-allowed data-disabled:opacity-50 sm:min-h-9 touch:min-h-11";
const DESTRUCTIVE = "text-(--destructive)";

export function MenuContent({ className, flush, sideOffset = 8, collisionPadding = 8, ...props }: WithClass<ComponentProps<typeof SdkContent>> & { flush?: boolean }): JSX.Element | null {
  return <SdkContent sideOffset={sideOffset} collisionPadding={collisionPadding} className={join(POPUP, flush ? undefined : "p-1.5", className)} {...props} />;
}

export function MenuItem({ className, destructive, ...props }: WithClass<ComponentProps<typeof SdkItem>>): JSX.Element | null {
  return <SdkItem destructive={destructive} className={join(ITEM, destructive ? DESTRUCTIVE : undefined, className)} {...props} />;
}

export function MenuCheckboxItem({ className, children, ...props }: WithIndicator<ComponentProps<typeof SdkCheckboxItem>>): JSX.Element {
  return (
    <SdkCheckboxItem className={join(ITEM, className)} {...props}>
      {children}
      <MenuItemIndicator className="ml-auto text-(--text-link)"><Check aria-hidden="true" className="size-4" /></MenuItemIndicator>
    </SdkCheckboxItem>
  );
}

export function MenuRadioItem({ className, children, ...props }: WithIndicator<ComponentProps<typeof SdkRadioItem>>): JSX.Element {
  return (
    <SdkRadioItem className={join(ITEM, className)} {...props}>
      {children}
      <MenuItemIndicator className="ml-auto text-(--text-link)"><Check aria-hidden="true" className="size-4" /></MenuItemIndicator>
    </SdkRadioItem>
  );
}

export function MenuGroupLabel({ className, ...props }: WithClass<ComponentProps<typeof SdkGroupLabel>>): JSX.Element | null {
  return <SdkGroupLabel className={join("px-2.5 pb-1 pt-2 text-xs text-(--muted-foreground-2)", className)} {...props} />;
}

export function MenuSeparator({ className, ...props }: WithClass<ComponentProps<typeof SdkSeparator>>): JSX.Element {
  return <SdkSeparator className={join("my-1 h-px bg-(--border-1)", className)} {...props} />;
}

export function MenuSubTrigger({ className, ...props }: WithClass<ComponentProps<typeof SdkSubTrigger>>): JSX.Element | null {
  return <SdkSubTrigger className={join(ITEM, className)} {...props} />;
}

export function MenuSubContent({ className, flush, sideOffset = 4, collisionPadding = 8, ...props }: WithClass<ComponentProps<typeof SdkSubContent>> & { flush?: boolean }): JSX.Element | null {
  return <SdkSubContent sideOffset={sideOffset} collisionPadding={collisionPadding} className={join(POPUP, flush ? undefined : "p-1.5", className)} {...props} />;
}

/**
 * A menu of a row in a list. Each menu has its own state and listeners, so a
 * list of 100 rows would start 200 of them. A row holds a plain button with the
 * same look, and the menu starts at the first press. `children` gives the
 * `MenuContent`. Pass `open` with `onOpenChange` when something else opens it too.
 */
export function RowMenu({ trigger, children, open, onOpenChange }: {
  trigger: ComponentProps<"button">;
  children: () => ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}): JSX.Element {
  const [started, setStarted] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  // It stays after its first use, so the focus has a button to return to.
  if (open && !started) setStarted(true);
  // The menu moves the focus into itself only for a press on its own button. So that button gets the first press again.
  useLayoutEffect(() => {
    if (!started || !pressed.current) return;
    pressed.current = false;
    button.current?.focus();
    button.current?.click();
  }, [started]);
  if (started || open) {
    return (
      <Menu {...(open === undefined ? {} : { open })} onOpenChange={onOpenChange}>
        <MenuTrigger {...trigger} ref={button} />
        {children()}
      </Menu>
    );
  }
  const start = () => { pressed.current = true; setStarted(true); };
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded={false}
      {...trigger}
      onClick={(event) => { trigger.onClick?.(event); start(); }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        event.stopPropagation();
        start();
      }}
    />
  );
}

export { Menu, MenuSub, MenuTrigger, MenuRadioGroup };
export const MenuGroup = SdkGroup;
