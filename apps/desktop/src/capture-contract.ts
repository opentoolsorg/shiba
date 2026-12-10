/** The capture overlay's bridge: a bundled page that only the shell's overlay window loads. */
export const CAPTURE_CHANNELS = {
  getSession: "capture:get-session",
  select: "capture:select",
  cancel: "capture:cancel",
} as const;

export interface CaptureWindowChoice {
  id: string;
  name: string;
  preview: string;
}

/** What the overlay draws: the frozen screen, where it sits, and the windows the user may pick. */
export interface CaptureSession {
  screen: { preview: string; width: number; height: number };
  /** Where the overlay's content area starts, relative to the display, in DIPs. */
  offset: { x: number; y: number };
  windows: CaptureWindowChoice[];
  /** Who asked, shown on the overlay; absent for the person's own shortcut, tray or menu capture. */
  requesterLabel?: string;
}

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CaptureSelection =
  | { kind: "region"; rect: CaptureRect }
  | { kind: "window"; id: string }
  | { kind: "screen" };
