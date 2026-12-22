import type { JSX } from "react";
import type { AppCategory } from "./useAppsData";

/** Category filter. One row that scrolls sideways on a narrow screen, and wraps when there is room. */
export function AppCategoryChips({ categories, value, onChange }: {
  categories: readonly AppCategory[]; value: string | null; onChange: (id: string | null) => void;
}): JSX.Element | null {
  if (categories.length === 0) return null;
  return (
    <div role="group" aria-label="App categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] @lg:mx-0 @lg:flex-wrap @lg:overflow-visible @lg:px-0">
      {[{ id: null, name: "All" }, ...categories].map((category) => (
        <button
          key={category.id ?? "all"}
          type="button"
          aria-pressed={value === category.id}
          onClick={() => onChange(category.id)}
          className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-(--border-1) bg-(--card) px-3.5 text-[13px] font-medium whitespace-nowrap text-(--muted-foreground-1) transition-colors hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) aria-pressed:border-(--fg) aria-pressed:bg-(--inverse) aria-pressed:text-(--inverse-text)"
        >
          {category.name}
        </button>
      ))}
    </div>
  );
}
