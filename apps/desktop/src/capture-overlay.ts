import type { DesktopCaptureResult } from "@shiba/shared";
import type { DesktopCapturerSource, Display, IpcMain, IpcMainInvokeEvent, NativeImage } from "electron";
import { BrowserWindow, desktopCapturer, dialog, screen, shell, systemPreferences } from "electron";
import type { CaptureSelection, CaptureSession } from "./capture-contract.js";
import type { CaptureRequester } from "./page-capture-gate.js";
import { captureRequesterLabel } from "./page-capture-gate.js";
import { CAPTURE_CHANNELS } from "./capture-contract.js";
import {
  encodeScreenshot,
  MAC_SCREEN_RECORDING_SETTINGS_URL,
  parseCaptureSelection,
  regionToImageRect,
  SCREEN_ACCESS_COPY,
  screenAccessStep,
} from "./screen-capture.js";

export interface CaptureOverlayDeps {
  ipcMain: Pick<IpcMain, "handle">;
  preloadPath: string;
  pageUrl: string;
  platform: string;
  /** Own windows that must not appear in the picker, such as the quick panel. */
  excludedSourceIds(): string[];
  /** Runs before the screen is read, so the panel is not in the picture. */
  beforeCapture(): Promise<void>;
  afterCapture(): void;
  event(fields: { event: string; state?: string }): void;
}

interface ActiveCapture {
  window: BrowserWindow;
  session: CaptureSession;
  windowIds: ReadonlySet<string>;
  settle(selection: CaptureSelection | null): void;
}

const WINDOW_PREVIEW_WIDTH = 360;
const SCREEN_READ_MS = 10_000;
const WINDOW_READ_MS = 4_000;

/** Sources of one kind, or none when the read fails or outlasts the deadline. */
async function sourcesWithin(
  types: Array<"screen" | "window">,
  thumbnailSize: { width: number; height: number },
  deadlineMs: number,
): Promise<DesktopCapturerSource[]> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<DesktopCapturerSource[]>((resolve) => {
    timer = setTimeout(() => resolve([]), deadlineMs);
  });
  try {
    return await Promise.race([
      desktopCapturer.getSources({ types, thumbnailSize, fetchWindowIcons: false }).catch(() => []),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const jpegDataUrl = (image: NativeImage) => `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`;

/**
 * The shell-owned capture overlay. A caller can only open it; an image exists
 * only after the person selects a region, a window, or the whole screen in it.
 */
export function createCaptureOverlay(deps: CaptureOverlayDeps): {
  /** A page's request names its requester; the person's own shortcut, tray or menu capture passes none. */
  capture(requester?: CaptureRequester): Promise<DesktopCaptureResult>;
} {
  let running = false;
  let active: ActiveCapture | null = null;

  const fromOverlay = (event: IpcMainInvokeEvent): ActiveCapture | null => {
    const current = active;
    if (!current || current.window.isDestroyed()) return null;
    const contents = current.window.webContents;
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame) return null;
    try {
      const url = new URL(event.senderFrame.url);
      const expected = new URL(deps.pageUrl);
      return url.protocol === "file:" && url.pathname === expected.pathname ? current : null;
    } catch {
      return null;
    }
  };

  deps.ipcMain.handle(CAPTURE_CHANNELS.getSession, (event) => fromOverlay(event)?.session ?? null);
  deps.ipcMain.handle(CAPTURE_CHANNELS.select, (event, raw: unknown) => {
    const current = fromOverlay(event);
    if (!current) return false;
    const selection = parseCaptureSelection(raw, current.windowIds);
    if (!selection) return false;
    const { offset } = current.session;
    current.settle(
      selection.kind === "region"
        ? { kind: "region", rect: { ...selection.rect, x: selection.rect.x + offset.x, y: selection.rect.y + offset.y } }
        : selection,
    );
    return true;
  });
  deps.ipcMain.handle(CAPTURE_CHANNELS.cancel, (event) => {
    fromOverlay(event)?.settle(null);
  });

  async function screenAccessAllowed(): Promise<boolean> {
    if (deps.platform !== "darwin") return true;
    const step = screenAccessStep(deps.platform, systemPreferences.getMediaAccessStatus("screen"));
    if (step === "capture") return true;
    if (step === "explain") {
      const copy = SCREEN_ACCESS_COPY.explain;
      const { response } = await dialog.showMessageBox({
        type: "info",
        message: copy.message,
        detail: copy.detail,
        buttons: [...copy.buttons],
        defaultId: 0,
        cancelId: 1,
      });
      return response === 0;
    }
    await offerScreenSettings();
    return false;
  }

  async function offerScreenSettings(): Promise<void> {
    const copy = SCREEN_ACCESS_COPY.openSettings;
    const { response } = await dialog.showMessageBox({
      type: "warning",
      message: copy.message,
      detail: copy.detail,
      buttons: [...copy.buttons],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) void shell.openExternal(MAC_SCREEN_RECORDING_SETTINGS_URL);
  }

  function pick(
    display: Display,
    screenImage: NativeImage,
    windows: DesktopCapturerSource[],
    requester: CaptureRequester | undefined,
  ): Promise<CaptureSelection | null> {
    const overlay = new BrowserWindow({
      ...display.bounds,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      show: false,
      title: "Shiba Screenshot",
      backgroundColor: "#000000",
      webPreferences: {
        preload: deps.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    overlay.setAlwaysOnTop(true, "screen-saver");
    if (deps.platform === "darwin") overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    return new Promise((resolve) => {
      let settled = false;
      const current: ActiveCapture = {
        window: overlay,
        session: {
          screen: { preview: jpegDataUrl(screenImage), width: display.bounds.width, height: display.bounds.height },
          offset: { x: 0, y: 0 },
          windows: windows.map((source) => ({
            id: source.id,
            name: source.name,
            preview: jpegDataUrl(source.thumbnail.resize({ width: WINDOW_PREVIEW_WIDTH })),
          })),
          ...(requester ? { requesterLabel: captureRequesterLabel(requester) } : {}),
        },
        windowIds: new Set(windows.map((source) => source.id)),
        settle(selection) {
          if (settled) return;
          settled = true;
          if (active === current) active = null;
          resolve(selection);
          if (!overlay.isDestroyed()) overlay.destroy();
        },
      };
      active = current;
      overlay.once("ready-to-show", () => {
        const content = overlay.getContentBounds();
        current.session.offset = { x: content.x - display.bounds.x, y: content.y - display.bounds.y };
        overlay.show();
        overlay.focus();
      });
      overlay.on("closed", () => current.settle(null));
      overlay.webContents.on("render-process-gone", () => current.settle(null));
      void overlay.loadURL(deps.pageUrl).catch(() => current.settle(null));
    });
  }

  function imageFor(
    selection: CaptureSelection,
    display: Display,
    screenImage: NativeImage,
    windows: DesktopCapturerSource[],
  ): NativeImage | null {
    if (selection.kind === "screen") return screenImage;
    if (selection.kind === "window") return windows.find((source) => source.id === selection.id)?.thumbnail ?? null;
    const rect = regionToImageRect(selection.rect, display.bounds, screenImage.getSize());
    return rect ? screenImage.crop(rect) : null;
  }

  async function captureNow(requester: CaptureRequester | undefined): Promise<DesktopCaptureResult> {
    if (!(await screenAccessAllowed())) return { ok: false, code: "permission_denied" };
    await deps.beforeCapture();
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const thumbnailSize = {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    };
    // Screens and windows are separate reads: window thumbnails can be slow or
    // fail on some Linux sessions, and that must not cost the screen itself.
    const [screens, windowSources] = await Promise.all([
      sourcesWithin(["screen"], thumbnailSize, SCREEN_READ_MS),
      sourcesWithin(["window"], thumbnailSize, WINDOW_READ_MS),
    ]);
    if (deps.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") !== "granted") {
      await offerScreenSettings();
      return { ok: false, code: "permission_denied" };
    }
    const screenSource = screens.find((source) => source.display_id === String(display.id)) ?? screens[0];
    if (!screenSource || screenSource.thumbnail.isEmpty()) return { ok: false, code: "unavailable" };
    const excluded = new Set(deps.excludedSourceIds());
    const windows = windowSources.filter(
      (source) => !excluded.has(source.id) && source.name.trim().length > 0 && !source.thumbnail.isEmpty(),
    );
    const selection = await pick(display, screenSource.thumbnail, windows, requester);
    if (!selection) return { ok: false, code: "cancelled" };
    const image = imageFor(selection, display, screenSource.thumbnail, windows);
    if (!image || image.isEmpty()) return { ok: false, code: "unavailable" };
    const screenshot = encodeScreenshot(image, new Date());
    return screenshot ? { ok: true, screenshot } : { ok: false, code: "unavailable" };
  }

  return {
    async capture(requester) {
      if (running) {
        if (active && !active.window.isDestroyed()) active.window.focus();
        return { ok: false, code: "busy" };
      }
      running = true;
      try {
        const result = await captureNow(requester);
        deps.event({ event: "screenshot", state: result.ok ? "captured" : result.code });
        return result;
      } catch {
        deps.event({ event: "screenshot", state: "failed" });
        return { ok: false, code: "unavailable" };
      } finally {
        running = false;
        deps.afterCapture();
      }
    },
  };
}
