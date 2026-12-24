import { useEffect, useState, useSyncExternalStore, type JSX, type Ref } from "react";
import { MoreHorizontal } from "lucide-react";
import { areaEntryView, areaForView, areasForScope, MORE_MENU_AREAS, type AppNavView } from "../app-navigation";
import { AREA_ICONS, NAV_ITEM_CLASS, NavItemFace } from "./NavItem";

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

/** The phone's menu: the main areas, and More for every page. */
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
  // A phone has room for five words, so Skills stays in More here.
  const tabs = areasForScope({ team: teamSelected }).filter((area) => area.id !== "settings" && area.id !== "skills" && !MORE_MENU_AREAS.includes(area.id));
  return (
    <nav
      aria-label="Main pages"
      className="flex shrink-0 border-t border-(--border-1) bg-(--card) pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {tabs.map((area) => {
        const entry = areaEntryView(area, teamSelected);
        return (
          <button
            key={area.id}
            type="button"
            className={`${NAV_ITEM_CLASS} flex-1`}
            aria-current={activeArea === area.id ? (activeView === entry ? "page" : "true") : undefined}
            onClick={() => onNavigate(entry)}
          >
            <NavItemFace icon={AREA_ICONS[area.id]} label={area.label} waiting={area.id === "agents" ? needsYouCount : 0} />
          </button>
        );
      })}
      <button
        ref={moreRef}
        type="button"
        className={`${NAV_ITEM_CLASS} flex-1`}
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-current={tabs.some((area) => area.id === activeArea) ? undefined : "true"}
        onClick={onOpenMore}
      >
        <NavItemFace icon={MoreHorizontal} label="More" />
      </button>
    </nav>
  );
}
