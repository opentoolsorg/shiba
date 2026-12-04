import type { ComponentProps, JSX } from "react";
import { Listbox, ListboxItem, type ListboxProps } from "@ui-sdk/react/listbox";

type WithClass<T> = T extends unknown ? Omit<T, "className"> & { className?: string } : never;
const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" ");

export function ListboxRoot({ className, ...props }: WithClass<ListboxProps<string, false>>): JSX.Element {
  return <Listbox className={join("outline-none", className)} {...props} />;
}

export function ListboxOption({ className, ...props }: WithClass<ComponentProps<typeof ListboxItem>>): JSX.Element | null {
  return <ListboxItem className={join("outline-none data-[highlighted]:bg-[var(--surface-subtle)] data-[selected]:bg-[var(--surface-subtle)]", className)} {...props} />;
}
