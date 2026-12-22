import { useCallback, useState } from "react";
import { MORE_MENU_AREAS, PRIMARY_RAIL_AREAS, type AppArea } from "./app-navigation";

/**
 * Per-viewer rail layout: which areas sit on the left rail and in what order. Areas that are not
 * on the rail live in its More menu. Pure functions so the shell can stay a thin renderer.
 */
export const RAIL_LAYOUT_STORAGE_KEY = "shiba:rail-layout:v1";

/** Every area a person may place on the rail, in the shipped order. Settings stays in the account menu. */
export const RAIL_ELIGIBLE_AREAS: readonly AppArea[] = [...PRIMARY_RAIL_AREAS, ...MORE_MENU_AREAS];

/** Work holds Approvals, so it can never be hidden from the rail. */
export const ALWAYS_ON_RAIL: ReadonlySet<AppArea> = new Set<AppArea>(["work"]);

export interface RailLayoutEntry {
  id: AppArea;
  visible: boolean;
}
export type RailLayout = readonly RailLayoutEntry[];

export function defaultRailLayout(): RailLayout {
  return RAIL_ELIGIBLE_AREAS.map((id) => ({ id, visible: PRIMARY_RAIL_AREAS.includes(id) }));
}

function isEligible(id: unknown): id is AppArea {
  return typeof id === "string" && (RAIL_ELIGIBLE_AREAS as readonly string[]).includes(id);
}

/**
 * Reads a stored layout. Unknown or repeated ids are dropped, missing areas are appended with
 * their shipped visibility, and anything unreadable falls back to the default.
 */
export function parseRailLayout(raw: string | null): RailLayout {
  if (raw === null) return defaultRailLayout();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return defaultRailLayout();
  }
  if (!Array.isArray(value)) return defaultRailLayout();
  const entries: RailLayoutEntry[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { id, visible } = item as { id?: unknown; visible?: unknown };
    if (!isEligible(id) || typeof visible !== "boolean") continue;
    if (entries.some((entry) => entry.id === id)) continue;
    entries.push({ id, visible: visible || ALWAYS_ON_RAIL.has(id) });
  }
  for (const fallback of defaultRailLayout()) {
    if (!entries.some((entry) => entry.id === fallback.id)) entries.push(fallback);
  }
  return entries;
}

export function readRailLayout(storage: Pick<Storage, "getItem"> | undefined): RailLayout {
  try {
    return parseRailLayout(storage?.getItem(RAIL_LAYOUT_STORAGE_KEY) ?? null);
  } catch {
    return defaultRailLayout();
  }
}

export function writeRailLayout(
  storage: Pick<Storage, "setItem"> | undefined,
  layout: RailLayout,
): void {
  try {
    storage?.setItem(RAIL_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // The layout is a per-viewer convenience; storage may be full or blocked.
  }
}

/** Moves one area a single step up (-1) or down (1). Out-of-range moves return the layout unchanged. */
export function moveRailArea(layout: RailLayout, id: AppArea, offset: -1 | 1): RailLayout {
  const from = layout.findIndex((entry) => entry.id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= layout.length) return layout;
  const next = [...layout];
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

export function setRailAreaVisible(layout: RailLayout, id: AppArea, visible: boolean): RailLayout {
  if (!visible && ALWAYS_ON_RAIL.has(id)) return layout;
  return layout.map((entry) => (entry.id === id ? { ...entry, visible } : entry));
}

/** Puts an area on the rail right after the icons already there, so a pin lands before "More". */
export function pinRailArea(layout: RailLayout, id: AppArea): RailLayout {
  const entry = layout.find((item) => item.id === id);
  if (!entry || entry.visible) return layout;
  const rest = layout.filter((item) => item.id !== id);
  let lastVisible = -1;
  rest.forEach((item, index) => {
    if (item.visible) lastVisible = index;
  });
  rest.splice(lastVisible + 1, 0, { id, visible: true });
  return rest;
}

/** Splits a layout into rail icons and More-menu areas, each in layout order. */
export function railPlacement(layout: RailLayout): { rail: AppArea[]; more: AppArea[] } {
  return {
    rail: layout.filter((entry) => entry.visible).map((entry) => entry.id),
    more: layout.filter((entry) => !entry.visible).map((entry) => entry.id),
  };
}

export function isDefaultRailLayout(layout: RailLayout): boolean {
  const shipped = defaultRailLayout();
  return layout.every(
    (entry, index) => entry.id === shipped[index]?.id && entry.visible === shipped[index]?.visible,
  );
}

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
