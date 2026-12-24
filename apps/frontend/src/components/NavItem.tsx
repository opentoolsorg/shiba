import type { JSX } from "react";
import { Activity, Blocks, BookOpen, Bot, Brain, ListChecks, Settings, Sparkles, Zap } from "lucide-react";
import type { AppArea } from "../app-navigation";

export const AREA_ICONS: Record<AppArea, typeof Bot> = {
  agents: Bot,
  files: BookOpen,
  extensions: Blocks,
  automations: Zap,
  work: ListChecks,
  memory: Brain,
  skills: Sparkles,
  activity: Activity,
  settings: Settings,
};

/** The button around a `NavItemFace`, in the computer's bar and in the phone's bar. */
export const NAV_ITEM_CLASS =
  "group/nav relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-(--muted-foreground-2) hover:text-(--fg) aria-[current]:text-(--fg) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)";

/** An icon with its word below. The word names the button, so the waiting count is read after it. */
export function NavItemFace({ icon: Icon, label, waiting = 0 }: { icon: typeof Bot; label: string; waiting?: number }): JSX.Element {
  return (
    <>
      <span className="relative grid h-7 w-11 place-items-center rounded-full group-hover/nav:bg-(--shiba-hover) group-aria-[current]/nav:bg-(--secondary-hover)">
        <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
        {waiting > 0 ? (
          <span className="shiba-app-rail-badge absolute -top-1 left-7" aria-hidden="true">{waiting > 99 ? "99+" : waiting}</span>
        ) : null}
      </span>
      <span>{label}</span>
      {waiting > 0 ? <span className="sr-only">, {waiting} waiting</span> : null}
    </>
  );
}
