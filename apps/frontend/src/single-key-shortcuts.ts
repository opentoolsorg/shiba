const SINGLE_KEY_STORAGE = "shiba:single-key-shortcuts";

// Fallback for when storage throws: the last choice made in this page load.
let singleKeyFallback = true;

export function singleKeyShortcutsEnabled(): boolean {
  try { return localStorage.getItem(SINGLE_KEY_STORAGE) !== "off"; } catch { return singleKeyFallback; }
}

export function setSingleKeyShortcutsEnabled(enabled: boolean): void {
  singleKeyFallback = enabled;
  try { localStorage.setItem(SINGLE_KEY_STORAGE, enabled ? "on" : "off"); } catch { /* the in-memory fallback above keeps the toggle working */ }
}
