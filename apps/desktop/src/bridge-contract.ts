/**
 * The desktop bridge contract: channel allowlist, payload caps, and the
 * handshake the preload publishes. Electron-free, so main, the tests, and the
 * dashboard types share one source. The sandboxed preload cannot require it —
 * it carries the same literals, and test/bridge-contract.test.ts fails when
 * the two drift.
 */

export const BRIDGE_VERSION = 1;

/** Channels the dashboard surface can invoke, plus the one main pushes on. */
export const DESKTOP_CHANNELS = {
  status: "desktop:status",
  /**
   * Compatibility only. Native pairing is deferred — the shell mints nothing —
   * so this answers with a fixed refusal that sends the user to the browser.
   */
  pair: "desktop:pair",
  unpair: "desktop:unpair",
  statusChanged: "desktop:status-changed",
  claudeLogin: "desktop:claude-login",
  /**
   * Compatibility only. An older dashboard calls this to hand over a PKCE
   * authorize URL; the shell has no receiver and no listener, so it answers
   * with a fixed refusal that sends the user back to the browser flow.
   */
  retiredCodexCallback: "desktop:codex-callback",
  /** Dashboard or quick panel: opens the capture overlay after a click in the page. */
  captureScreen: "desktop:capture-screen",
} as const;

export const SETUP_CHANNELS = {
  setUrl: "desktop:set-url",
} as const;

/** The quick panel window only; main checks the sender is that window on the panel path. */
export const PANEL_CHANNELS = {
  ready: "desktop:panel-ready",
  intent: "desktop:panel-intent",
  hide: "desktop:panel-hide",
  openApp: "desktop:panel-open-app",
} as const;

export const ALLOWED_CHANNELS: readonly string[] = [
  ...Object.values(DESKTOP_CHANNELS),
  ...Object.values(SETUP_CHANNELS),
  ...Object.values(PANEL_CHANNELS),
];

export const DESKTOP_CAPABILITIES = [
  "status",
  "unpair",
  "onStatus",
  "claudeLogin",
  "captureScreen",
] as const;

/** The dashboard path the quick panel window loads; the panel bridge exists only there. */
export const QUICK_PANEL_PATH = "/quick-panel/";

/** A deployment URL is an origin; anything longer is not one. */
export const MAX_DEPLOYMENT_URL_CHARS = 2048;

export type BridgeSurface = "dashboard" | "setup" | "quick-panel";

export interface BridgeHandshake {
  origin: string;
  bridgeVersion: number;
  appVersion: string;
  platform: string;
  surface: BridgeSurface;
}

export const HANDSHAKE_ARG = "--shiba-bridge=";

/** The single BrowserWindow argument that carries the handshake into the preload. */
export function encodeHandshake(handshake: BridgeHandshake): string {
  return `${HANDSHAKE_ARG}${JSON.stringify(handshake)}`;
}

/** Strict read of a preload argv; anything malformed returns null so the bridge stays hidden. */
export function parseHandshake(argv: readonly string[]): BridgeHandshake | null {
  const matches = argv.filter((arg) => arg.startsWith(HANDSHAKE_ARG));
  if (matches.length !== 1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse((matches[0] as string).slice(HANDSHAKE_ARG.length));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const value = parsed as Partial<BridgeHandshake>;
  const origin = absoluteOrigin(value.origin);
  if (!origin) return null;
  if (value.bridgeVersion !== BRIDGE_VERSION) return null;
  const appVersion = boundedText(value.appVersion, 64);
  const platform = boundedText(value.platform, 32);
  const surface =
    value.surface === "dashboard" || value.surface === "setup" || value.surface === "quick-panel"
      ? value.surface
      : null;
  if (!appVersion || !platform || !surface) return null;
  return { origin, bridgeVersion: BRIDGE_VERSION, appVersion, platform, surface };
}

/** A non-empty string capped at `max`; null otherwise. */
export function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > max) return null;
  if (value.includes("\0")) return null;
  return value;
}

function absoluteOrigin(value: unknown): string | null {
  const text = boundedText(value, MAX_DEPLOYMENT_URL_CHARS);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.username || url.password) return null;
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}
