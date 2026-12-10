import type { QuickPanelIntent } from "@shiba/shared";
import { BrowserWindow, screen } from "electron";
import { PANEL_CHANNELS, QUICK_PANEL_PATH } from "./bridge-contract.js";
import { createPanelIntentQueue } from "./panel-intents.js";

export interface QuickPanelDeps {
  preloadPath: string;
  configuredOrigin(): string;
  /** The quick-panel handshake, or nothing when the contract refuses it. */
  bridgeArguments(): string[];
  isMac: boolean;
  quitting(): boolean;
}

export interface QuickPanel {
  /** Opens the panel, or returns false when no Shiba address is configured. */
  show(): boolean;
  toggle(): boolean;
  hide(): void;
  dispatch(intent: QuickPanelIntent): boolean;
  /** The page subscribed to intents. */
  ready(): void;
  contents(): Electron.WebContents | null;
  isVisible(): boolean;
  mediaSourceId(): string | null;
  destroy(): void;
}

const WIDTH = 560;
const HEIGHT = 480;

/** A small always-on-top window that loads the dashboard's panel route from the configured origin. */
export function createQuickPanel(deps: QuickPanelDeps): QuickPanel {
  let win: BrowserWindow | null = null;
  const queue = createPanelIntentQueue((intent) => {
    if (win && !win.isDestroyed()) win.webContents.send(PANEL_CHANNELS.intent, intent);
  });

  function place(target: BrowserWindow): void {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const [width, height] = target.getSize();
    target.setPosition(
      Math.round(workArea.x + (workArea.width - width) / 2),
      Math.round(workArea.y + Math.max(0, (workArea.height - height) * 0.2)),
    );
  }

  function ensure(): BrowserWindow | null {
    if (win && !win.isDestroyed()) return win;
    const origin = deps.configuredOrigin();
    if (!origin) return null;
    const created = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      minWidth: 420,
      minHeight: 320,
      show: false,
      title: "Shiba Quick Panel",
      alwaysOnTop: true,
      skipTaskbar: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: {
        preload: deps.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        additionalArguments: deps.bridgeArguments(),
      },
    });
    created.setAlwaysOnTop(true, "floating");
    if (deps.isMac) created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    created.webContents.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) queue.reset();
    });
    created.on("close", (event) => {
      if (deps.quitting()) return;
      event.preventDefault();
      created.hide();
    });
    created.on("closed", () => {
      if (win === created) win = null;
      queue.reset();
    });
    win = created;
    void created.loadURL(`${origin}${QUICK_PANEL_PATH}`);
    return created;
  }

  function show(): boolean {
    const target = ensure();
    if (!target) return false;
    if (!target.isVisible()) place(target);
    target.show();
    target.focus();
    return true;
  }

  return {
    show,
    toggle() {
      if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) {
        win.hide();
        return true;
      }
      return show();
    },
    hide() {
      if (win && !win.isDestroyed()) win.hide();
    },
    dispatch(intent) {
      if (!show()) return false;
      queue.push(intent);
      return true;
    },
    ready: () => queue.ready(),
    contents: () => (win && !win.isDestroyed() ? win.webContents : null),
    isVisible: () => Boolean(win && !win.isDestroyed() && win.isVisible()),
    mediaSourceId: () => (win && !win.isDestroyed() ? win.getMediaSourceId() : null),
    destroy() {
      const old = win;
      win = null;
      queue.reset();
      old?.destroy();
    },
  };
}
