import type { ComponentProps, JSX } from "react";
import {
  Tabs,
  TabsList as SdkTabsList,
  TabsPanel as SdkTabsPanel,
  TabsTab as SdkTabsTab,
} from "@ui-sdk/react/tabs";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem as SdkSegmentedControlItem,
} from "@ui-sdk/react/segmented-control";

type WithClass<T> = Omit<T, "className"> & { className?: string };
const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" ");

const LIST = "flex gap-1 border-b border-[var(--border-1)]";
const TAB = "min-h-11 px-3 py-2 text-sm text-[var(--muted-foreground-1)] outline-none transition-colors hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] data-[selected]:border-b-2 data-[selected]:border-[var(--accent-border)] data-[selected]:font-medium data-[selected]:text-[var(--fg)] data-[disabled]:opacity-50 sm:min-h-9";
const PANEL = "outline-none";
const SEGMENTED = "relative inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-muted)] p-0.5 isolate";
const SEGMENTED_ITEM = "relative z-10 inline-flex min-h-10 items-center justify-center rounded-full px-3 text-sm text-[var(--muted-foreground-1)] outline-none transition-colors hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] data-[checked]:text-[var(--fg)] data-[disabled]:opacity-50";

export function TabsList({ className, ...props }: WithClass<ComponentProps<typeof SdkTabsList>>): JSX.Element | null {
  return <SdkTabsList className={join(LIST, className)} {...props} />;
}

export function TabsTab({ className, ...props }: WithClass<ComponentProps<typeof SdkTabsTab>>): JSX.Element | null {
  return <SdkTabsTab className={join(TAB, className)} {...props} />;
}

export function TabsPanel({ className, ...props }: WithClass<ComponentProps<typeof SdkTabsPanel>>): JSX.Element | null {
  return <SdkTabsPanel className={join(PANEL, className)} {...props} />;
}

export function SegmentedControlRoot({ className, ...props }: WithClass<ComponentProps<typeof SegmentedControl>>): JSX.Element | null {
  return <SegmentedControl className={join(SEGMENTED, className)} {...props} />;
}

export function SegmentedControlItem({ className, ...props }: WithClass<ComponentProps<typeof SdkSegmentedControlItem>>): JSX.Element | null {
  return <SdkSegmentedControlItem className={join(SEGMENTED_ITEM, className)} {...props} />;
}

export function SegmentedControlSelection({ className, ...props }: WithClass<ComponentProps<typeof SegmentedControlIndicator>>): JSX.Element | null {
  return <SegmentedControlIndicator className={join("absolute -z-10 rounded-full bg-[var(--card)] shadow-card transition-[top,left,width,height] duration-200 data-[activation-direction=none]:transition-none", className)} {...props} />;
}

export { Tabs, SegmentedControl, SegmentedControlIndicator };
