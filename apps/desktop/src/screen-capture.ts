import type { DesktopScreenshot } from "@shiba/shared";
import type { CaptureRect, CaptureSelection } from "./capture-contract.js";

interface Size {
  width: number;
  height: number;
}

/** The workspace chat accepts attachments up to 20 MiB. */
export const MAX_SCREENSHOT_BYTES = 20 * 1024 * 1024;
/** Smaller than this is a stray click, not a region. */
export const MIN_REGION_DIP = 8;
const MAX_SOURCE_ID_CHARS = 128;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Strict read of what the overlay page sends; anything else cancels nothing and selects nothing. */
export function parseCaptureSelection(raw: unknown, windowIds: ReadonlySet<string>): CaptureSelection | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as { kind?: unknown; rect?: unknown; id?: unknown };
  if (value.kind === "screen") return { kind: "screen" };
  if (value.kind === "window") {
    if (typeof value.id !== "string" || value.id.length > MAX_SOURCE_ID_CHARS) return null;
    return windowIds.has(value.id) ? { kind: "window", id: value.id } : null;
  }
  if (value.kind === "region" && value.rect && typeof value.rect === "object") {
    const rect = value.rect as Partial<CaptureRect>;
    if (!finite(rect.x) || !finite(rect.y) || !finite(rect.width) || !finite(rect.height)) return null;
    if (rect.width < MIN_REGION_DIP || rect.height < MIN_REGION_DIP) return null;
    return { kind: "region", rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  }
  return null;
}

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/**
 * Maps a region in display DIPs onto the captured image's pixels, clamped to
 * the image. Null when nothing of the region lies on the image.
 */
export function regionToImageRect(rect: CaptureRect, display: Size, image: Size): CaptureRect | null {
  if (display.width <= 0 || display.height <= 0 || image.width <= 0 || image.height <= 0) return null;
  const sx = image.width / display.width;
  const sy = image.height / display.height;
  const left = clamp(Math.floor(rect.x * sx), image.width);
  const top = clamp(Math.floor(rect.y * sy), image.height);
  const right = clamp(Math.ceil((rect.x + rect.width) * sx), image.width);
  const bottom = clamp(Math.ceil((rect.y + rect.height) * sy), image.height);
  if (right - left < 1 || bottom - top < 1) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A name the chat upload accepts: letters, digits, dots, dashes; no colons. */
export function screenshotFileName(now: Date, extension: "png" | "jpg"): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `screenshot-${date}-${time}.${extension}`;
}

export interface EncodableImage {
  toPNG(): Uint8Array;
  toJPEG(quality: number): Uint8Array;
}

/** PNG when it fits the upload limit, else JPEG; null when even JPEG is too large. */
export function encodeScreenshot(image: EncodableImage, now: Date): DesktopScreenshot | null {
  const png = image.toPNG();
  if (png.byteLength > 0 && png.byteLength <= MAX_SCREENSHOT_BYTES) {
    return { name: screenshotFileName(now, "png"), type: "image/png", bytes: png };
  }
  const jpeg = image.toJPEG(85);
  if (jpeg.byteLength > 0 && jpeg.byteLength <= MAX_SCREENSHOT_BYTES) {
    return { name: screenshotFileName(now, "jpg"), type: "image/jpeg", bytes: jpeg };
  }
  return null;
}

export type ScreenAccessStatus = "not-determined" | "granted" | "denied" | "restricted" | "unknown";

/**
 * What the shell does before capturing. macOS reports a never-asked app as
 * "denied" too, so anything short of granted explains first and then lets the
 * first capture raise the system prompt; "restricted" is managed by policy.
 */
export type ScreenAccessStep = "capture" | "explain" | "open-settings";

export function screenAccessStep(platform: string, status: ScreenAccessStatus): ScreenAccessStep {
  if (platform !== "darwin" || status === "granted") return "capture";
  if (status === "restricted") return "open-settings";
  return "explain";
}

export const MAC_SCREEN_RECORDING_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

export const SCREEN_ACCESS_COPY = {
  explain: {
    message: "Allow Shiba to capture your screen?",
    detail:
      "Shiba takes a screenshot only when you ask for one: the screenshot shortcut, Take Screenshot in the menu, or the Screenshot button in Shiba. " +
      "You then select an area or a window, and only that image is attached to your message. Nothing is sent until you press Send.\n\n" +
      "macOS may now ask you to allow Screen Recording for Shiba. After you allow it, macOS may ask you to quit and reopen Shiba.",
    buttons: ["Continue", "Cancel"],
  },
  openSettings: {
    message: "Screen Recording is off for Shiba",
    detail:
      "macOS did not let Shiba capture the screen. To take screenshots, turn on Shiba in System Settings > Privacy & Security > Screen & System Audio Recording, then quit and reopen Shiba. " +
      "Shiba still captures only when you ask it to.",
    buttons: ["Open System Settings", "Cancel"],
  },
} as const;
