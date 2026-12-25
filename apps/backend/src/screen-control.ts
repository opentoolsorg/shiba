import { computerDisplayDimensions, RISKY_COMPUTER_CLICKS, type RiskyComputerClick, type RunSignal } from "@shiba/shared";
import { scopedExec } from "./exec-allowlist.js";
import { redactSecrets, shellJoin } from "./security.js";
import type { SandboxOps } from "./runtime.js";

export const SCREEN_INTAKE_PREFIX = "screen:";
/** Only the room screen route sends this, after it checked the room, the task and the person. */
export const ROOM_SCREEN_INTAKE_PREFIX = "room-screen:";

/** A person that the Worker vouched for. `room` says that they came through a shared room. */
export interface ScreenPerson { kind: "human"; id: string; room: boolean }

export function screenPerson(intake: string | null): ScreenPerson | null {
  for (const [prefix, room] of [[SCREEN_INTAKE_PREFIX, false], [ROOM_SCREEN_INTAKE_PREFIX, true]] as const) {
    const id = intake?.startsWith(prefix) ? intake.slice(prefix.length) : "";
    if (id) return { kind: "human", id, room };
  }
  return null;
}

export const SCREEN_FRAME_BASE64_LIMIT = 500_000;
const SCREEN_TIMEOUT_MS = 8_000;
const SCREEN_BATCH_TIMEOUT_MS = 30_000;
const MAX_SCROLL_DELTA = 100_000;
const MAX_TYPE_CHARS = 4_000;
const MAX_SCROLL_TICKS = 100;
const MAX_KEYS = 16;
const MAX_STEPS = 12;
const SCREEN_REQUEST_MAX_BYTES = 200_000;
const SCREENSHOT_PATH = "/tmp/shiba-screen.png";
const ZOOM_ARGV = [
  ["scrot", "-u", "-o", SCREENSHOT_PATH],
  ["base64", "-w0", SCREENSHOT_PATH],
];
/** Pseudo-argv the in-sandbox driver expands into window/app operations. */
const LAUNCH_APPS = new Set(["browser"]);
const MAX_WINDOW_SPEC_CHARS = 200;

/** xdotool mouse buttons. */
const BUTTON_IDS = { left: 1, middle: 2, right: 3 } as const;
type ButtonName = keyof typeof BUTTON_IDS;

export type ScreenClickAction = {
  type: "click";
  x?: number;
  y?: number;
  elementToken?: string;
  button?: ButtonName | 1 | 2 | 3;
  clicks?: number;
  /** Names a submit/buy/delete consequence; such clicks are invalid unless confirm is true. */
  risk?: RiskyComputerClick;
  confirm?: boolean;
};

export type ScreenStep =
  | ScreenClickAction
  | { type: "type"; text: string }
  | { type: "scroll"; dx: number; dy: number }
  | { type: "key"; keys: string }
  | { type: "shot" };

export type ScreenAction =
  | ScreenStep
  | { type: "drag"; x1: number; y1: number; x2: number; y2: number; button?: ButtonName | 1 | 2 | 3 }
  | { type: "hotkey"; keys: string }
  | { type: "zoom" }
  | { type: "list_windows" }
  | { type: "accessibility_tree" }
  | { type: "launch_app"; app: string }
  | { type: "focus_window"; window: string }
  | { type: "steps"; steps: ScreenStep[] };

/** Actions that answer with a captured frame instead of `{ ok }`. */
const FRAME_ACTIONS = new Set(["shot", "zoom"]);
/** Actions whose stdout is a JSON document the caller parses. */
const JSON_ACTIONS = new Set(["list_windows", "accessibility_tree", "launch_app", "focus_window"]);
const WINDOW_ELEMENT_TOKEN = /^window:(?:0|[1-9]\d{0,18})$/;

const SCREEN_EXEC_ALLOWLIST = [
  ["shiba-run-computer", "action"],
  ["shiba-run-computer", "steps"],
  ["shiba-run-computer", "control"],
  ["shiba-run-computer", "stream"],
] as const;

/** Input failed validation before it could become argv. */
export class ScreenActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScreenActionError";
  }
}

const coord = (value: unknown, name: string, max: number): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new ScreenActionError(`${name} must be an integer in [0, ${max}].`);
  }
  return value;
};

/** xdotool key names are a small closed alphabet — anything else refuses. */
const XDOTOOL_CHAIN_COMMANDS = new Set([
  "exec",
  "key",
  "type",
  "mousemove",
  "click",
  "getwindowfocus",
  "search",
  "selectwindow",
]);

const KEY_MODIFIER = /^(?:shift|alt|ctrl|meta|super)$/i;

const KEY_SINGLE =
  /^(?:[a-z0-9]|F(?:[1-9]|1[0-9]|2[0-9]|3[0-5])|Return|Escape|Tab|space|BackSpace|Delete|Insert|Home|End|Page_Up|Page_Down|Left|Right|Up|Down|Print|plus|minus)$/i;

function assertKeyChord(chord: string): void {
  const tokens = chord.split("+");
  if (tokens.length === 0 || tokens.some((token) => token === "")) {
    throw new ScreenActionError("Invalid key chord.");
  }
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (XDOTOOL_CHAIN_COMMANDS.has(lower)) {
      throw new ScreenActionError("Invalid key name.");
    }
    if (!(KEY_MODIFIER.test(token) || KEY_SINGLE.test(token))) {
      throw new ScreenActionError("Invalid key name.");
    }
  }
}

const buttonId = (button: ButtonName | 1 | 2 | 3 | undefined): number => {
  if (button === undefined) return 1;
  if (button === 1 || button === 2 || button === 3) return button;
  if (button === "left" || button === "middle" || button === "right") return BUTTON_IDS[button];
  throw new ScreenActionError("button must be left, middle, or right.");
};

const clickCount = (value: number | undefined): number => {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || value < 1 || value > 3) {
    throw new ScreenActionError("clicks must be an integer in [1, 3].");
  }
  return value;
};

const clickArgv = (button: number, clicks: number): string[] =>
  clicks === 1
    ? ["xdotool", "click", String(button)]
    : ["xdotool", "click", "--repeat", String(clicks), String(button)];

const windowSpec = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_WINDOW_SPEC_CHARS ||
    [...value].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    throw new ScreenActionError(`window must be a string of at most ${MAX_WINDOW_SPEC_CHARS} characters without control bytes.`);
  }
  return value;
};

const windowElementToken = (value: unknown): string => {
  if (typeof value !== "string" || !WINDOW_ELEMENT_TOKEN.test(value)) {
    throw new ScreenActionError("elementToken must be a window element token returned by computer_accessibility_tree.");
  }
  return value;
};

/**
 * `zod`-free structural validation — the caller is the DO, which already
 * holds the parsed body. Returns the argv arrays to exec, in order.
 * Pseudo-argv (`computer …`) is expanded by the in-sandbox driver, never
 * executed as a binary.
 */
export function screenActionArgv(action: Exclude<ScreenAction, { type: "steps" }>, display?: string | null): string[][] {
  switch (action.type) {
    case "click": {
      if (action.confirm !== undefined && action.confirm !== true) {
        throw new ScreenActionError("confirm must be true when present.");
      }
      if (action.risk !== undefined && !(RISKY_COMPUTER_CLICKS as readonly string[]).includes(action.risk)) {
        throw new ScreenActionError("risk must be submit, buy, or delete.");
      }
      if (action.risk !== undefined && action.confirm !== true) {
        throw new ScreenActionError("A submit, buy, or delete click requires confirm:true.");
      }
      const b = buttonId(action.button);
      const clicks = clickCount(action.clicks);
      if (action.elementToken !== undefined) {
        if (action.x !== undefined || action.y !== undefined) {
          throw new ScreenActionError("Supply either elementToken or both x and y.");
        }
        return [["computer", "click", windowElementToken(action.elementToken), String(clicks), String(b)]];
      }
      const dimensions = computerDisplayDimensions(display);
      const x = coord(action.x, "x", dimensions.width - 1);
      const y = coord(action.y, "y", dimensions.height - 1);
      return [
        ["xdotool", "mousemove", String(x), String(y)],
        clickArgv(b, clicks),
      ];
    }
    case "drag": {
      const dimensions = computerDisplayDimensions(display);
      const x1 = coord(action.x1, "x1", dimensions.width - 1);
      const y1 = coord(action.y1, "y1", dimensions.height - 1);
      const x2 = coord(action.x2, "x2", dimensions.width - 1);
      const y2 = coord(action.y2, "y2", dimensions.height - 1);
      const b = buttonId(action.button);
      return [
        [
          "xdotool", "mousemove", String(x1), String(y1),
          "mousedown", String(b),
          "mousemove", String(x2), String(y2),
          "mouseup", String(b),
        ],
      ];
    }
    case "type": {
      if (typeof action.text !== "string" || action.text.length === 0) {
        throw new ScreenActionError("text must be a non-empty string.");
      }
      if (action.text.length > MAX_TYPE_CHARS) {
        throw new ScreenActionError(`text is capped at ${MAX_TYPE_CHARS} characters.`);
      }
      if (action.text.includes("\0") || redactSecrets(action.text) !== action.text) {
        throw new ScreenActionError("Screen text must not contain credentials or control bytes.");
      }
      // End-of-options keeps leading-dash text literal for xdotool's parser.
      return [["xdotool", "type", "--delay", "15", "--", action.text]];
    }
    case "scroll": {
      if (typeof action.dx !== "number" || typeof action.dy !== "number") {
        throw new ScreenActionError("Scroll deltas must be integers.");
      }
      coord(Math.abs(action.dx), "|dx|", MAX_SCROLL_DELTA);
      coord(Math.abs(action.dy), "|dy|", MAX_SCROLL_DELTA);
      if (action.dx === 0 && action.dy === 0) {
        throw new ScreenActionError("a scroll needs a nonzero dx or dy.");
      }
      const argv: string[][] = [];
      // xdotool scrolls through button clicks: 4 up, 5 down, 6 left, 7 right.
      const ticks = (v: number) => Math.min(MAX_SCROLL_TICKS, Math.max(1, Math.round(v / 120) || 1));
      if (action.dy !== 0) {
        argv.push(["xdotool", "click", "--repeat", String(ticks(Math.abs(action.dy))), action.dy < 0 ? "4" : "5"]);
      }
      if (action.dx !== 0) {
        argv.push(["xdotool", "click", "--repeat", String(ticks(Math.abs(action.dx))), action.dx < 0 ? "6" : "7"]);
      }
      return argv;
    }
    case "key": {
      if (typeof action.keys !== "string" || !action.keys.trim()) {
        throw new ScreenActionError("keys must be a non-empty string.");
      }
      const keys = action.keys.trim().split(/\s+/);
      if (keys.length > MAX_KEYS) {
        throw new ScreenActionError(`at most ${MAX_KEYS} keys per call.`);
      }
      for (const key of keys) {
        assertKeyChord(key);
      }
      return [["xdotool", "key", ...keys]];
    }
    case "hotkey": {
      if (typeof action.keys !== "string" || /\s/.test(action.keys)) {
        throw new ScreenActionError("A hotkey is a single chord, e.g. ctrl+shift+t.");
      }
      assertKeyChord(action.keys);
      return [["xdotool", "key", action.keys]];
    }
    case "shot":
      return [
        ["scrot", "-o", SCREENSHOT_PATH],
        ["base64", "-w0", SCREENSHOT_PATH],
      ];
    case "zoom":
      return ZOOM_ARGV.map((argv) => [...argv]);
    case "list_windows":
      return [["computer", "windows"]];
    case "accessibility_tree":
      return [["computer", "tree"]];
    case "launch_app": {
      if (typeof action.app !== "string" || !LAUNCH_APPS.has(action.app)) {
        throw new ScreenActionError(`app must be one of: ${[...LAUNCH_APPS].join(", ")}.`);
      }
      return [["computer", "launch", action.app]];
    }
    case "focus_window":
      return [["computer", "focus", windowSpec(action.window)]];
    default:
      throw new ScreenActionError("Unknown screen action.");
  }
}

/** Validate either one action or a bounded `steps` batch before any input executes. */
export function validateScreenAction(action: ScreenAction, display?: string | null): void {
  if (action.type !== "steps") {
    screenActionArgv(action, display);
    return;
  }
  if (!Array.isArray(action.steps) || action.steps.length === 0 || action.steps.length > MAX_STEPS) {
    throw new ScreenActionError(`steps must contain 1-${MAX_STEPS} screen actions.`);
  }
  for (const step of action.steps) {
    if (
      step === null ||
      typeof step !== "object" ||
      Array.isArray(step) ||
      !["click", "type", "scroll", "key", "shot"].includes(step.type)
    ) {
      throw new ScreenActionError("steps must contain primitive screen actions.");
    }
    if (step.type === "click" && step.elementToken !== undefined) {
      throw new ScreenActionError("steps clicks must use x/y coordinates.");
    }
    screenActionArgv(step, display);
  }
}

export interface ScreenActionResult {
  ok: boolean;
  screenshotBase64?: string;
  steps?: number;
  /** Parsed JSON payload for window/app query actions. */
  data?: unknown;
  paused?: true;
}

export function decodeScreenPng(base64: string): Uint8Array<ArrayBuffer> | null {
  if (!base64.startsWith("iVBORw0KGgo") || base64.length > SCREEN_FRAME_BASE64_LIMIT) return null;
  try {
    const bytes = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    const end = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
    return bytes.length >= 45 && end.every((value, index) => bytes[bytes.length - end.length + index] === value)
      ? bytes : null;
  } catch {
    return null;
  }
}

export async function runScreenAction(
  ops: SandboxOps,
  action: ScreenAction,
  actor: "agent" | "human" | "view",
  signals?: RunSignal[],
  display?: string | null,
): Promise<ScreenActionResult> {
  validateScreenAction(action, display);
  const batched = action.type === "steps";
  const argv = batched
    ? ["shiba-run-computer", "steps", actor, JSON.stringify(action)]
    : ["shiba-run-computer", "action", actor, JSON.stringify(screenActionArgv(action, display))];
  const result = await scopedExec(
    ops, shellJoin(argv),
    { timeoutMs: batched ? SCREEN_BATCH_TIMEOUT_MS : SCREEN_TIMEOUT_MS, allowlist: SCREEN_EXEC_ALLOWLIST, signals, activeOnly: true,
      receiptLabel: `screen_${action.type}`, maxOutputChars: SCREEN_FRAME_BASE64_LIMIT + 4_096 },
  );
  if (result.exitCode !== 0) return { ok: false, ...(result.exitCode === 75 ? { paused: true } : {}) };
  if (batched) {
    let batch: { ok?: unknown; steps?: unknown; screenshotBase64?: unknown };
    try {
      batch = JSON.parse(result.stdout) as typeof batch;
    } catch {
      return { ok: false };
    }
    if (batch.ok !== true || typeof batch.steps !== "number" || batch.steps !== action.steps.length) return { ok: false };
    const screenshotBase64 = typeof batch.screenshotBase64 === "string" ? batch.screenshotBase64 : undefined;
    if (screenshotBase64 !== undefined && !decodeScreenPng(screenshotBase64)) return { ok: false };
    return { ok: true, steps: batch.steps, ...(screenshotBase64 !== undefined ? { screenshotBase64 } : {}) };
  }
  if (FRAME_ACTIONS.has(action.type)) {
    const screenshotBase64 = result.stdout.trim();
    return decodeScreenPng(screenshotBase64) ? { ok: true, screenshotBase64 } : { ok: false };
  }
  const jsonOutput = JSON_ACTIONS.has(action.type) || (action.type === "click" && action.elementToken !== undefined);
  if (jsonOutput) {
    try {
      const data = JSON.parse(result.stdout) as unknown;
      const ok = data !== null && typeof data === "object" && "ok" in data
        ? (data as { ok?: unknown }).ok === true
        : true;
      return { ok, data };
    } catch {
      return { ok: false };
    }
  }
  return { ok: true };
}

export async function setScreenControl(ops: SandboxOps, operation: "take" | "release", expiresAt: number): Promise<boolean> {
  const result = await scopedExec(ops, shellJoin(["shiba-run-computer", "control", operation, String(expiresAt)]), {
    timeoutMs: SCREEN_TIMEOUT_MS, allowlist: SCREEN_EXEC_ALLOWLIST, activeOnly: true,
  });
  return result.exitCode === 0;
}

export async function readScreenRequest(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(SCREEN_REQUEST_MAX_BYTES);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.byteLength > bytes.length) return null;
      bytes.set(part.value, used);
      used += part.value.byteLength;
    }
    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used)));
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown> : null;
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
