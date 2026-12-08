import type { ComponentProps, JSX } from "react";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";

type WithClass<T> = Omit<T, "className"> & { className?: string };
const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" ");

export function RadioGroupRoot({ className, ...props }: WithClass<ComponentProps<typeof RadioGroup>>): JSX.Element {
  return <RadioGroup className={join("flex flex-wrap gap-2", className)} {...props} />;
}

export function RadioControl({ className, ...props }: WithClass<ComponentProps<typeof Radio>>): JSX.Element | null {
  return <Radio className={join("inline-flex items-center justify-center outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] data-[checked]:border-[var(--accent-border)]", className)} {...props} />;
}

export function RadioDot({ className, ...props }: WithClass<ComponentProps<typeof RadioIndicator>>): JSX.Element | null {
  return <RadioIndicator className={join("size-2.5 rounded-full bg-[var(--primary)]", className)} {...props} />;
}

export function SwitchControl({ className, ...props }: WithClass<ComponentProps<typeof Switch>>): JSX.Element {
  return <Switch className={join("inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-[var(--border-1)] bg-[var(--surface-muted)] px-0.5 outline-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] data-[checked]:bg-[var(--primary)] data-[disabled]:opacity-50", className)} {...props} />;
}

export function SwitchControlThumb({ className, ...props }: WithClass<ComponentProps<typeof SwitchThumb>>): JSX.Element | null {
  return <SwitchThumb className={join("size-5 rounded-full bg-[var(--card)] shadow-card transition-transform data-[checked]:translate-x-5", className)} {...props} />;
}

export function ToolbarRoot({ className, ...props }: WithClass<ComponentProps<typeof Toolbar>>): JSX.Element {
  return <Toolbar className={join("flex items-center gap-0.5", className)} {...props} />;
}

export function ToolbarControlButton({ className, ...props }: WithClass<ComponentProps<typeof ToolbarButton>>): JSX.Element | null {
  return <ToolbarButton className={join("inline-flex min-h-9 min-w-9 items-center justify-center rounded-md px-2 text-[var(--muted-foreground-1)] outline-none hover:bg-[var(--secondary)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] data-[disabled]:opacity-50", className)} {...props} />;
}

export function ToggleGroupRoot({ className, ...props }: WithClass<ComponentProps<typeof ToggleGroup<string>>>): JSX.Element {
  return <ToggleGroup className={join("flex flex-wrap items-center gap-2", className)} {...props} />;
}

export function ToggleChip({ className, ...props }: WithClass<ComponentProps<typeof Toggle>>): JSX.Element {
  return <Toggle className={join("inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs font-medium text-[var(--muted-foreground-1)] outline-none transition-colors hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] data-[pressed]:border-[var(--accent-border)] data-[pressed]:bg-[var(--primary-soft)] data-[pressed]:text-[var(--fg)] data-[disabled]:opacity-50", className)} {...props} />;
}
