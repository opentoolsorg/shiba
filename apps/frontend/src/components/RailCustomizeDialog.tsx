import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type JSX,
} from "react";
import { ArrowUp } from "lucide-react";
import { APP_AREAS, areaViewsForScope, type AppArea } from "../app-navigation";
import {
  ALWAYS_ON_RAIL,
  defaultRailLayout,
  isDefaultRailLayout,
  moveRailArea,
  readRailLayout,
  setRailAreaVisible,
  writeRailLayout,
  type RailLayout,
} from "../rail-layout";
import { viewButtonClass } from "./ui/button-classes";
import { SwitchControl, SwitchControlThumb } from "./ui/Controls";
import {
  Dialog,
  DialogBackdrop,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogIconClose,
  DialogTitle,
} from "./ui/Dialog";

type AreaIcon = ComponentType<{
  className?: string;
  strokeWidth?: number;
  "aria-hidden"?: boolean | "true";
}>;

function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** The viewer's rail layout, read once from localStorage and written back on every change. */
export function useRailLayout(): readonly [RailLayout, (next: RailLayout) => void] {
  const [layout, setLayout] = useState<RailLayout>(() => readRailLayout(browserStorage()));
  const update = useCallback((next: RailLayout) => {
    setLayout(next);
    writeRailLayout(browserStorage(), next);
  }, []);
  return [layout, update] as const;
}

const moveButtonClass =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-(--muted-foreground-2) transition-colors hover:bg-(--secondary-hover) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring) aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-(--muted-foreground-2)";

const doneButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-(--accent-border) bg-(--primary) px-4 text-[13px] font-medium text-(--primary-text) transition-opacity hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

export function RailCustomizeDialog({
  open,
  onOpenChange,
  layout,
  onLayoutChange,
  icons,
  teamWorkspaceSelected = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  layout: RailLayout;
  onLayoutChange: (next: RailLayout) => void;
  icons: Record<AppArea, AreaIcon>;
  teamWorkspaceSelected?: boolean;
}): JSX.Element {
  const baseId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [announcement, setAnnouncement] = useState("");
  // A moved row is re-inserted in the DOM, which can drop focus; put it back on the same button.
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (!refocus) return;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-move="${refocus}"]`)?.focus();
    setRefocus(null);
  }, [refocus]);
  // The layout is shared by every workspace, so an area with no team page stays listed and says why.
  const hiddenHere = (id: AppArea) =>
    APP_AREAS.some((area) => area.id === id && areaViewsForScope(area, teamWorkspaceSelected).length === 0);
  const label = (id: AppArea) => APP_AREAS.find((area) => area.id === id)?.label ?? id;

  function move(id: AppArea, offset: -1 | 1) {
    const next = moveRailArea(layout, id, offset);
    if (next === layout) return;
    onLayoutChange(next);
    const position = next.findIndex((entry) => entry.id === id) + 1;
    setAnnouncement(`${label(id)} moved to position ${position} of ${next.length}.`);
    setRefocus(`${id}:${offset}`);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop />
      <DialogContent className="max-w-sm">
        <DialogHeader className="items-center py-2 pr-2">
          <div className="min-w-0">
            <DialogTitle>Customize rail</DialogTitle>
            <DialogDescription className="mt-1">
              Choose which areas show on the left rail and in what order. Hidden areas stay in More.
            </DialogDescription>
          </div>
          <DialogIconClose />
        </DialogHeader>
        <DialogBody className="px-3 py-2">
          <ul ref={listRef} aria-label="Rail areas" className="flex flex-col">
            {layout.map((entry, index) => {
              const Icon = icons[entry.id];
              const name = label(entry.id);
              const locked = ALWAYS_ON_RAIL.has(entry.id);
              const reason = locked
                ? "Always shown: it holds Approvals."
                : hiddenHere(entry.id)
                  ? "Shows in your personal workspace only."
                  : null;
              const nameId = `${baseId}-${entry.id}-name`;
              const reasonId = `${baseId}-${entry.id}-reason`;
              const first = index === 0;
              const last = index === layout.length - 1;
              return (
                <li
                  key={entry.id}
                  className="flex min-h-11 items-center gap-2 border-b border-(--border-1) py-1 last:border-b-0"
                >
                  <Icon
                    className="size-4 shrink-0 text-(--muted-foreground-2)"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <span id={nameId} className="block text-[13px] font-medium">
                      {name}
                    </span>
                    {reason ? (
                      <span
                        id={reasonId}
                        className="block text-xs text-(--muted-foreground-2)"
                      >
                        {reason}
                      </span>
                    ) : null}
                  </div>
                  <SwitchControl
                    checked={entry.visible}
                    disabled={locked}
                    aria-labelledby={nameId}
                    aria-describedby={reason ? reasonId : undefined}
                    onCheckedChange={(checked) => {
                      onLayoutChange(setRailAreaVisible(layout, entry.id, checked));
                      setAnnouncement(
                        `${name} ${checked ? "shown on the rail" : "moved to More"}.`,
                      );
                    }}
                    className="motion-reduce:transition-none"
                  >
                    <SwitchControlThumb className="motion-reduce:transition-none" />
                  </SwitchControl>
                  <div className="flex shrink-0">
                    <button
                      type="button"
                      data-move={`${entry.id}:-1`}
                      aria-label={`Move ${name} up`}
                      aria-disabled={first || undefined}
                      className={moveButtonClass}
                      onClick={() => move(entry.id, -1)}
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-move={`${entry.id}:1`}
                      aria-label={`Move ${name} down`}
                      aria-disabled={last || undefined}
                      className={moveButtonClass}
                      onClick={() => move(entry.id, 1)}
                    >
                      <ArrowUp className="size-4 rotate-180" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p role="status" className="sr-only">
            {announcement}
          </p>
        </DialogBody>
        <DialogFooter className="justify-between px-3 py-3">
          <button
            type="button"
            className={`${viewButtonClass} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
            aria-disabled={isDefaultRailLayout(layout) || undefined}
            onClick={() => {
              if (isDefaultRailLayout(layout)) return;
              onLayoutChange(defaultRailLayout());
              setAnnouncement("Rail reset to the default layout.");
            }}
          >
            Reset to default
          </button>
          <DialogClose className={doneButtonClass}>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
