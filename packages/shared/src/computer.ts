/**
 * Computer-use wire contract (cua-driver style): one `Computer` surface with
 * explicit placements. `target` selects where input lands; `cloud` is the
 * approved run sandbox desktop and is the only placement enabled today.
 * `local` is reserved for paired machines (desktop daemon, local VM, VPS)
 * and resolves to a typed unsupported result until an adapter ships.
 */
import { z } from "zod";


/** Bounded desktop sizes a human may approve for a cloud computer run. */
export const COMPUTER_DISPLAYS = ["1024x768", "1280x800", "1440x900", "1920x1080"] as const;
export type ComputerDisplay = (typeof COMPUTER_DISPLAYS)[number];
export const DEFAULT_COMPUTER_DISPLAY: ComputerDisplay = "1280x800";
export const computerDisplaySchema = z.enum(COMPUTER_DISPLAYS);

/** The computer of a room task, as the live output of that task describes it to one reader. */
export const roomComputerSchema = z.object({ display: computerDisplaySchema.optional(), canControl: z.boolean() });
export type RoomComputer = z.infer<typeof roomComputerSchema>;

export interface ComputerDisplayDimensions {
  width: number;
  height: number;
}

/** Parse a bounded display preset; unknown values fail closed to the legacy default. */
export function computerDisplayDimensions(display?: string | null): ComputerDisplayDimensions {
  switch (display) {
    case "1024x768":
      return { width: 1024, height: 768 };
    case "1440x900":
      return { width: 1440, height: 900 };
    case "1920x1080":
      return { width: 1920, height: 1080 };
    case "1280x800":
    default:
      return { width: 1280, height: 800 };
  }
}

/** Click consequences the driver treats as risky and requires `confirm: true` for. */
export const RISKY_COMPUTER_CLICKS = ["submit", "buy", "delete"] as const;
export type RiskyComputerClick = (typeof RISKY_COMPUTER_CLICKS)[number];
export const riskyComputerClickSchema = z.enum(RISKY_COMPUTER_CLICKS);

/** Tool-level target selector. `cloud` = the run's approved CF sandbox desktop. */
export const COMPUTER_TARGETS = ["cloud", "local"] as const;
export type ComputerTarget = (typeof COMPUTER_TARGETS)[number];
export const computerTargetSchema = z.enum(COMPUTER_TARGETS);

/**
 * Placement names a target resolves to inside the backend. Only
 * `cloud-sandbox` has an adapter; the rest are declared so callers and docs
 * share one vocabulary.
 */
export const COMPUTER_PLACEMENTS = [
  "cloud-sandbox",
  "computer-session",
  "paired-desktop",
  "local-container",
  "vps",
] as const;
export type ComputerPlacement = (typeof COMPUTER_PLACEMENTS)[number];

/** Closed set of launchable applications inside the sandbox desktop image. */
export const COMPUTER_LAUNCH_APPS = ["browser"] as const;
export type ComputerLaunchApp = (typeof COMPUTER_LAUNCH_APPS)[number];

const computerRunId = z
  .string()
  .min(1)
  .describe("Run id whose computer to drive. The run must be running with an approved computer.");

const computerTarget = computerTargetSchema
  .optional()
  .describe(
    'Computer placement: "cloud" (default) uses the run\'s approved Cloudflare sandbox desktop. "local" targets a paired machine and is not yet available.',
  );

const pixel = z.number().int().describe("Pixel coordinate on the computer display.");

export const computerScreenshotInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
});

export const computerClickInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  x: pixel.optional().describe("Horizontal pixel coordinate. Required with y unless elementToken is supplied."),
  y: pixel.optional().describe("Vertical pixel coordinate. Required with x unless elementToken is supplied."),
  elementToken: z
    .string()
    .min(1)
    .max(240)
    .optional()
    .describe(
      "Accessibility element token returned by computer_accessibility_tree. Prefer this over pixels when available; the current cloud adapter issues window:<id> tokens.",
    ),
  button: z.enum(["left", "middle", "right"]).optional().describe("Mouse button. Defaults to left."),
  risk: riskyComputerClickSchema.optional().describe("Declare when this click submits a form, buys, or deletes. Such clicks require confirm:true."),
  confirm: z.literal(true).optional().describe("Required with risk to confirm a submit/buy/delete click."),
  clicks: z.number().int().min(1).max(3).optional().describe("Click count: 1 click, 2 double-click, 3 triple-click."),
}).refine(
  (value) =>
    (value.elementToken !== undefined && value.x === undefined && value.y === undefined) ||
    (value.elementToken === undefined && value.x !== undefined && value.y !== undefined),
  { message: "Supply either elementToken or both x and y." },
);

export const computerDragInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  x1: pixel.describe("Drag start X."),
  y1: pixel.describe("Drag start Y."),
  x2: pixel.describe("Drag end X."),
  y2: pixel.describe("Drag end Y."),
  button: z.enum(["left", "middle", "right"]).optional().describe("Mouse button held during the drag. Defaults to left."),
});

export const computerTypeInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  text: z.string().min(1).max(4000).describe("Literal text to type, sent verbatim and never interpreted."),
});

export const computerKeyInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  keys: z
    .string()
    .min(1)
    .describe('Key names, space-separated, e.g. "ctrl+s" or "Return".'),
});

export const computerHotkeyInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  keys: z
    .string()
    .min(1)
    .max(64)
    .refine((value) => !/\s/.test(value), { message: "A hotkey is a single chord, e.g. ctrl+shift+t." })
    .describe('One key chord, e.g. "ctrl+shift+t" or "Return".'),
});

export const computerScrollInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  dx: z.number().int().describe("Horizontal scroll pixels (negative = left)."),
  dy: z.number().int().describe("Vertical scroll pixels (negative = up)."),
});

export const computerZoomInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
});

export const computerListWindowsInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
});

export const computerAccessibilityTreeInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
});

export const computerLaunchAppInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  app: z.enum(COMPUTER_LAUNCH_APPS).describe("Application to launch or focus on the computer."),
});

export const computerFocusWindowInputSchema = z.object({
  runId: computerRunId,
  target: computerTarget,
  window: z
    .string()
    .min(1)
    .max(200)
    .describe("Window id (digits) or a substring of the window title to focus."),
});

export type ComputerScreenshotInput = z.infer<typeof computerScreenshotInputSchema>;
export type ComputerClickInput = z.infer<typeof computerClickInputSchema>;
export type ComputerDragInput = z.infer<typeof computerDragInputSchema>;
export type ComputerTypeInput = z.infer<typeof computerTypeInputSchema>;
export type ComputerKeyInput = z.infer<typeof computerKeyInputSchema>;
export type ComputerHotkeyInput = z.infer<typeof computerHotkeyInputSchema>;
export type ComputerScrollInput = z.infer<typeof computerScrollInputSchema>;
export type ComputerZoomInput = z.infer<typeof computerZoomInputSchema>;
export type ComputerListWindowsInput = z.infer<typeof computerListWindowsInputSchema>;
export type ComputerAccessibilityTreeInput = z.infer<typeof computerAccessibilityTreeInputSchema>;
export type ComputerLaunchAppInput = z.infer<typeof computerLaunchAppInputSchema>;
export type ComputerFocusWindowInput = z.infer<typeof computerFocusWindowInputSchema>;

/** Canonical computer_* MCP tool names, in registration order. */
export const COMPUTER_TOOL_NAMES = [
  "computer_screenshot",
  "computer_click",
  "computer_drag",
  "computer_type",
  "computer_key",
  "computer_hotkey",
  "computer_scroll",
  "computer_zoom",
  "computer_list_windows",
  "computer_accessibility_tree",
  "computer_launch_app",
  "computer_focus_window",
] as const;
export type ComputerToolName = (typeof COMPUTER_TOOL_NAMES)[number];
