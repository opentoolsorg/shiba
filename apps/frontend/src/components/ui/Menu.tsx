import type { ComponentProps, JSX, ReactNode } from "react";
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

const POPUP = "pointer-events-auto z-50 max-h-[min(var(--available-height),28rem)] overflow-y-auto rounded-xl border border-[var(--border-1)] bg-[var(--popover)] text-sm text-[var(--fg)] shadow-overlay focus-visible:outline-none";
const ITEM = "flex min-h-11 w-full cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none data-[highlighted]:bg-[var(--secondary)] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 sm:min-h-9 touch:min-h-11";
const DESTRUCTIVE = "text-[var(--destructive)]";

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
      <MenuItemIndicator className="ml-auto text-[var(--text-link)]"><Check aria-hidden="true" className="size-4" /></MenuItemIndicator>
    </SdkCheckboxItem>
  );
}

export function MenuRadioItem({ className, children, ...props }: WithIndicator<ComponentProps<typeof SdkRadioItem>>): JSX.Element {
  return (
    <SdkRadioItem className={join(ITEM, className)} {...props}>
      {children}
      <MenuItemIndicator className="ml-auto text-[var(--text-link)]"><Check aria-hidden="true" className="size-4" /></MenuItemIndicator>
    </SdkRadioItem>
  );
}

export function MenuGroupLabel({ className, ...props }: WithClass<ComponentProps<typeof SdkGroupLabel>>): JSX.Element | null {
  return <SdkGroupLabel className={join("px-2.5 pb-1 pt-2 text-xs text-[var(--muted-foreground-2)]", className)} {...props} />;
}

export function MenuSeparator({ className, ...props }: WithClass<ComponentProps<typeof SdkSeparator>>): JSX.Element {
  return <SdkSeparator className={join("my-1 h-px bg-[var(--border-1)]", className)} {...props} />;
}

export function MenuSubTrigger({ className, ...props }: WithClass<ComponentProps<typeof SdkSubTrigger>>): JSX.Element | null {
  return <SdkSubTrigger className={join(ITEM, className)} {...props} />;
}

export function MenuSubContent({ className, flush, sideOffset = 4, collisionPadding = 8, ...props }: WithClass<ComponentProps<typeof SdkSubContent>> & { flush?: boolean }): JSX.Element | null {
  return <SdkSubContent sideOffset={sideOffset} collisionPadding={collisionPadding} className={join(POPUP, flush ? undefined : "p-1.5", className)} {...props} />;
}

export { Menu, MenuSub, MenuTrigger, MenuRadioGroup };
export const MenuGroup = SdkGroup;
