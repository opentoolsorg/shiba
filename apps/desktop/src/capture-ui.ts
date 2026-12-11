import type { CaptureRect, CaptureSelection, CaptureSession } from "./capture-contract.js";

interface CaptureBridge {
  getSession(): Promise<CaptureSession | null>;
  select(selection: CaptureSelection): Promise<boolean>;
  cancel(): Promise<void>;
}

declare global {
  interface Window {
    shibaCapture?: CaptureBridge;
  }
}

const MIN_REGION = 8;
const bridge = window.shibaCapture;
const shot = document.querySelector<HTMLImageElement>("#shot");
const surface = document.querySelector<HTMLElement>("#surface");
const selectionBox = document.querySelector<HTMLElement>("#selection");
const wholeScreen = document.querySelector<HTMLButtonElement>("#whole-screen");
const pickWindow = document.querySelector<HTMLButtonElement>("#pick-window");
const cancel = document.querySelector<HTMLButtonElement>("#cancel");
const windowsPanel = document.querySelector<HTMLElement>("#windows");
const windowList = document.querySelector<HTMLUListElement>("#window-list");
const noWindows = document.querySelector<HTMLElement>("#no-windows");
const requester = document.querySelector<HTMLElement>("#requester");

let start: { x: number; y: number } | null = null;
let done = false;

function choose(selection: CaptureSelection): void {
  if (done || !bridge) return;
  done = true;
  void bridge.select(selection).then((accepted) => {
    if (!accepted) done = false;
  });
}

function dismiss(): void {
  if (done) return;
  done = true;
  void bridge?.cancel();
}

function rectFrom(a: { x: number; y: number }, b: { x: number; y: number }): CaptureRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function drawSelection(rect: CaptureRect | null): void {
  if (!selectionBox || !surface) return;
  selectionBox.hidden = !rect;
  surface.classList.toggle("selecting", Boolean(rect));
  if (!rect) return;
  selectionBox.style.left = `${rect.x}px`;
  selectionBox.style.top = `${rect.y}px`;
  selectionBox.style.width = `${rect.width}px`;
  selectionBox.style.height = `${rect.height}px`;
}

function renderWindows(session: CaptureSession): void {
  if (!windowList || !noWindows) return;
  noWindows.hidden = session.windows.length > 0;
  for (const choice of session.windows) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const preview = document.createElement("img");
    preview.src = choice.preview;
    preview.alt = "";
    const label = document.createElement("span");
    label.textContent = choice.name;
    button.append(preview, label);
    button.addEventListener("click", () => choose({ kind: "window", id: choice.id }));
    item.append(button);
    windowList.append(item);
  }
}

surface?.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || done) return;
  start = { x: event.clientX, y: event.clientY };
  surface.setPointerCapture(event.pointerId);
});

surface?.addEventListener("pointermove", (event) => {
  if (!start) return;
  drawSelection(rectFrom(start, { x: event.clientX, y: event.clientY }));
});

surface?.addEventListener("pointerup", (event) => {
  if (!start) return;
  const rect = rectFrom(start, { x: event.clientX, y: event.clientY });
  start = null;
  if (rect.width < MIN_REGION || rect.height < MIN_REGION) {
    drawSelection(null);
    return;
  }
  choose({ kind: "region", rect });
});

wholeScreen?.addEventListener("click", () => choose({ kind: "screen" }));
cancel?.addEventListener("click", dismiss);
pickWindow?.addEventListener("click", () => {
  if (!windowsPanel) return;
  windowsPanel.hidden = !windowsPanel.hidden;
  pickWindow.setAttribute("aria-expanded", String(!windowsPanel.hidden));
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (windowsPanel && !windowsPanel.hidden) {
      windowsPanel.hidden = true;
      pickWindow?.setAttribute("aria-expanded", "false");
      return;
    }
    dismiss();
  } else if (event.key === "Enter" && document.activeElement === document.body) {
    choose({ kind: "screen" });
  }
});

void bridge?.getSession().then((session) => {
  if (!session || !shot) {
    dismiss();
    return;
  }
  shot.src = session.screen.preview;
  shot.style.width = `${session.screen.width}px`;
  shot.style.height = `${session.screen.height}px`;
  shot.style.left = `${-session.offset.x}px`;
  shot.style.top = `${-session.offset.y}px`;
  if (requester && session.requesterLabel) {
    requester.textContent = session.requesterLabel;
    requester.hidden = false;
  }
  renderWindows(session);
});
