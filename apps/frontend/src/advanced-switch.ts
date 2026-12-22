import { useSyncExternalStore } from "react";

/** One switch for the developer parts of Apps and Settings. Off until the person opens it, then kept in this browser. */
const STORAGE_KEY = "shiba.advanced";
const listeners = new Set<() => void>();
/** Holds the choice where the browser refuses storage. */
let fallback = false;

function read(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return fallback;
  }
}

function write(shown: boolean): void {
  fallback = shown;
  try {
    if (shown) localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // The choice then lasts until the page closes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAdvancedSwitch(): [boolean, (shown: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), write];
}
