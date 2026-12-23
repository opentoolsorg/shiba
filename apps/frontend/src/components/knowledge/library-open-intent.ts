/** Carries one thing from the Library to the page that opens it. */
import type { LibraryItem } from "@shiba/shared";

export type LibraryTarget = NonNullable<LibraryItem["open"]>;
const KEY = "shiba:library:open";

export function queueLibraryTarget(target: LibraryTarget): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(target));
  } catch {
    // Storage is optional: the page then opens on its newest entry.
  }
}

export function takeLibraryTarget(view: LibraryTarget["view"]): LibraryTarget | null {
  try {
    const target = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as LibraryTarget | null;
    if (target?.view !== view || typeof target.id !== "string") return null;
    window.sessionStorage.removeItem(KEY);
    return target;
  } catch {
    return null;
  }
}
