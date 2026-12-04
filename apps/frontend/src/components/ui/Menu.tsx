import {
  Menu as SdkMenu,
  MenuCheckboxItem as SdkMenuCheckboxItem,
  MenuContent as SdkMenuContent,
  MenuGroup as SdkMenuGroup,
  MenuGroupLabel as SdkMenuGroupLabel,
  MenuItem as SdkMenuItem,
  MenuItemIcon as SdkMenuItemIcon,
  MenuItemIndicator as SdkMenuItemIndicator,
  MenuRadioGroup as SdkMenuRadioGroup,
  MenuRadioItem as SdkMenuRadioItem,
  MenuSeparator as SdkMenuSeparator,
  MenuSub as SdkMenuSub,
  MenuSubContent as SdkMenuSubContent,
  MenuSubTrigger as SdkMenuSubTrigger,
  MenuTrigger as SdkMenuTrigger,
} from "@ui-sdk/react/menu";
import type { ComponentProps, JSX } from "react";

function cx(...values: Array<string | undefined | false>): string {
  return values.filter(Boolean).join(" ");
}

type Styled<T> = Omit<T, "className"> & { className?: string };
type MenuTriggerProps = Styled<ComponentProps<typeof SdkMenuTrigger>>;
type MenuContentProps = Styled<ComponentProps<typeof SdkMenuContent>>;
type MenuItemProps = Styled<ComponentProps<typeof SdkMenuItem>>;
type MenuCheckboxItemProps = Styled<ComponentProps<typeof SdkMenuCheckboxItem>>;
type MenuRadioItemProps = Styled<ComponentProps<typeof SdkMenuRadioItem>>;
type MenuItemIndicatorProps = Styled<ComponentProps<typeof SdkMenuItemIndicator>>;
type MenuGroupLabelProps = Styled<ComponentProps<typeof SdkMenuGroupLabel>>;
type MenuSeparatorProps = Styled<ComponentProps<typeof SdkMenuSeparator>>;
type MenuSubTriggerProps = Styled<ComponentProps<typeof SdkMenuSubTrigger>>;
type MenuSubContentProps = Styled<ComponentProps<typeof SdkMenuSubContent>>;

export const Menu = SdkMenu;
export const MenuGroup = SdkMenuGroup;
export const MenuSub = SdkMenuSub;
export const MenuItemIcon = SdkMenuItemIcon;

export function MenuTrigger({ className, ...props }: MenuTriggerProps): JSX.Element {
  return (
    <SdkMenuTrigger
      className={cx(
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        className,
      )}
      {...props}
    />
  );
}

export function MenuContent({ className, collisionPadding = 12, sideOffset = 6, ...props }: MenuContentProps): JSX.Element {
  return (
    <SdkMenuContent
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      className={cx(
        "z-50 max-h-[min(24rem,var(--available-height))] min-w-44 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-[var(--radius-overlay)] border border-[var(--border-1)] bg-[var(--popover)] p-1 text-sm text-[var(--fg)] shadow-[var(--sh-overlay)]",
        className,
      )}
      {...props}
    />
  );
}

const itemClass =
  "flex min-h-11 w-full cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--fg)] outline-none transition-colors data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--secondary-hover)]";

export function MenuItem({ className, ...props }: MenuItemProps): JSX.Element {
  return <SdkMenuItem className={cx(itemClass, className)} {...props} />;
}

export function MenuCheckboxItem({ className, ...props }: MenuCheckboxItemProps): JSX.Element {
  return <SdkMenuCheckboxItem className={cx(itemClass, className)} {...props} />;
}

export function MenuRadioItem({ className, ...props }: MenuRadioItemProps): JSX.Element {
  return <SdkMenuRadioItem className={cx(itemClass, className)} {...props} />;
}

export function MenuRadioGroup(props: ComponentProps<typeof SdkMenuRadioGroup>): JSX.Element {
  return <SdkMenuRadioGroup {...props} />;
}

export function MenuItemIndicator({ className, keepMounted = true, ...props }: MenuItemIndicatorProps): JSX.Element {
  return <SdkMenuItemIndicator keepMounted={keepMounted} className={cx("ml-auto inline-flex size-3.5 shrink-0 items-center justify-center text-[var(--text-link)] data-[unchecked]:invisible", className)} {...props} />;
}

export function MenuGroupLabel({ className, ...props }: MenuGroupLabelProps): JSX.Element {
  return <SdkMenuGroupLabel className={cx("px-2.5 pb-1 pt-2 text-[11px] font-medium text-[var(--muted-foreground-2)]", className)} {...props} />;
}

export function MenuSeparator({ className, ...props }: MenuSeparatorProps): JSX.Element {
  return <SdkMenuSeparator className={cx("my-1 border-t border-[var(--border-1)]", className)} {...props} />;
}

export function MenuSubTrigger({ className, ...props }: MenuSubTriggerProps): JSX.Element {
  return <SdkMenuSubTrigger className={cx(itemClass, className)} {...props} />;
}

export function MenuSubContent({ className, collisionPadding = 12, sideOffset = 4, ...props }: MenuSubContentProps): JSX.Element {
  return (
    <SdkMenuSubContent
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      className={cx(
        "z-50 max-h-[min(24rem,var(--available-height))] min-w-44 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-[var(--radius-overlay)] border border-[var(--border-1)] bg-[var(--popover)] p-1 text-sm text-[var(--fg)] shadow-[var(--sh-overlay)]",
        className,
      )}
      {...props}
    />
  );
}
