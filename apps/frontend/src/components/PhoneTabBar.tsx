import { useEffect, useState, useSyncExternalStore, type JSX, type Ref } from "react";
import { Bell, Home, ListChecks, MessageSquare, MoreHorizontal } from "lucide-react";
import { APP_AREAS, areaEntryView, areaForView, areaViewsForScope, type AppArea, type AppNavView } from "../app-navigation";

const TAB_ICONS: Partial<Record<AppArea, typeof Bell>> = {
  home: Home,
  "needs-you": Bell,
  chat: MessageSquare,
  work: ListChecks,
};
/** A person has no Home: their chat is the first page, so it is the first tab. */
const TEAM_TABS: readonly AppArea[] = ["home", "needs-you", "chat", "work"];
const PERSONAL_TABS: readonly AppArea[] = ["chat", "needs-you", "work"];

const TAB_CLASS =
  "relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-(--muted-foreground-2) hover:text-(--fg) aria-[current]:text-(--fg) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)";
const ICON_CLASS =
  "relative grid h-7 w-12 place-items-center rounded-full in-[[aria-current]]:bg-(--secondary-hover)";

/** Below `lg`, where the computer menu is hidden. */
const PHONE_WIDTH = "(max-width: 1023px)";
const usePhoneWidth = () =>
  useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(PHONE_WIDTH);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(PHONE_WIDTH).matches,
    () => false,
  );

/** A keyboard is at least this tall; the browser's own bars are not. */
const KEYBOARD_MIN_HEIGHT = 150;

/** True while the on-screen keyboard takes room from a text field, so the bar would sit on the message box. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !window.matchMedia("(pointer: coarse)").matches) return;
    let width = 0;
    let tallest = 0;
    const update = () => {
      // Multiplied by the scale, so a pinch zoom is not read as a keyboard.
      const currentWidth = Math.round(viewport.width * viewport.scale);
      const height = viewport.height * viewport.scale;
      if (currentWidth !== width) tallest = 0;
      width = currentWidth;
      tallest = Math.max(tallest, height);
      const writing = document.activeElement?.matches("textarea, input, [contenteditable='true']") ?? false;
      setOpen(writing && tallest - height > KEYBOARD_MIN_HEIGHT);
    };
    update();
    viewport.addEventListener("resize", update);
    return () => viewport.removeEventListener("resize", update);
  }, []);
  return open;
}

/** The phone's menu: the first pages, and More for the same list that the computer shows. */
export function PhoneTabBar({ activeView, teamSelected, needsYouCount, moreOpen, moreRef, onNavigate, onOpenMore }: {
  activeView: AppNavView;
  teamSelected: boolean;
  needsYouCount: number;
  moreOpen: boolean;
  moreRef: Ref<HTMLButtonElement>;
  onNavigate: (view: AppNavView) => void;
  onOpenMore: () => void;
}): JSX.Element | null {
  const phoneWidth = usePhoneWidth();
  const keyboardOpen = useKeyboardOpen();
  // Not drawn at all beside the computer menu, so each page has one button there.
  if (!phoneWidth || keyboardOpen) return null;
  const activeArea = areaForView(activeView).id;
  const tabs = teamSelected ? TEAM_TABS : PERSONAL_TABS;
  return (
    <nav
      aria-label="Main pages"
      className="flex shrink-0 border-t border-(--border-1) bg-(--card) pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {tabs.map((id) => {
        const area = APP_AREAS.find((item) => item.id === id);
        const Icon = TAB_ICONS[id];
        if (!area || !Icon || areaViewsForScope(area, teamSelected).length === 0) return null;
        const entry = areaEntryView(area, teamSelected);
        const waiting = id === "needs-you" ? needsYouCount : 0;
        return (
          <button
            key={id}
            type="button"
            className={TAB_CLASS}
            aria-current={activeArea === id ? (activeView === entry ? "page" : "true") : undefined}
            onClick={() => onNavigate(entry)}
          >
            <span className={ICON_CLASS}>
              <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
              {waiting > 0 ? (
                <span className="shiba-app-rail-badge absolute -top-1 left-7" aria-hidden="true">{waiting > 99 ? "99+" : waiting}</span>
              ) : null}
            </span>
            <span>{area.label}</span>
            {waiting > 0 ? <span className="sr-only">, {waiting} waiting</span> : null}
          </button>
        );
      })}
      <button
        ref={moreRef}
        type="button"
        className={TAB_CLASS}
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-current={tabs.includes(activeArea) ? undefined : "true"}
        onClick={onOpenMore}
      >
        <span className={ICON_CLASS}>
          <MoreHorizontal className="size-5" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span>More</span>
      </button>
    </nav>
  );
}
