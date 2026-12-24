import { ChevronDown } from "lucide-react";

export const pillClass =
  "inline-flex items-center gap-1.5 text-xs text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) border border-(--border-1) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) px-2 py-1.5 min-h-11 rounded-button transition-colors cursor-pointer select-none max-w-[220px]";
export const pillLabelClass = "truncate font-medium";
export const menuRowClass =
  "w-full min-h-11 flex items-center gap-2.5 px-3 py-1.5 text-left text-xs text-(--fg) hover:bg-(--secondary-hover) transition-colors cursor-pointer";
export const sdkRowClass = "text-xs";
export const menuIconClass = "size-3.5 text-(--icon-muted) shrink-0";
export const menuCheckClass = "size-3.5 text-(--text-link) shrink-0";
export const sectionLabelClass =
  "text-xs font-medium text-(--muted-foreground-1)";
export const inputClass =
  "min-w-0 min-h-11 bg-(--input) border border-(--border-1) rounded-sm text-(--fg) px-2.5 py-1.5 text-base sm:text-xs focus:outline-hidden focus:border-(--accent-border) focus:ring-1 focus:ring-(--primary) placeholder-(--muted-foreground-1) transition-colors";

export const chevron = (
  <ChevronDown aria-hidden="true" className="size-3 text-(--icon-muted) shrink-0" />
);
