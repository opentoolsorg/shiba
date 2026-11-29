/**
 * Canonical computer_* MCP tools. These are the cua-driver-style contract:
 * agents call typed MCP tools, never a shell; the backend resolves an explicit
 * target to one Computer placement and forwards one validated action to the
 * orchestrator's serialization point.
 */
import type { ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  computerAccessibilityTreeInputSchema,
  computerClickInputSchema,
  computerDragInputSchema,
  computerFocusWindowInputSchema,
  computerHotkeyInputSchema,
  computerKeyInputSchema,
  computerLaunchAppInputSchema,
  computerListWindowsInputSchema,
  computerScreenshotInputSchema,
  computerScrollInputSchema,
  computerTypeInputSchema,
  computerZoomInputSchema,
  type ComputerPlacement,
} from "@shiba/shared";
import { resolveComputerTarget } from "./computer.js";
import type { Env } from "./env.js";
import { jsonResult, orchestratorScreen } from "./mcp-screen-tools.js";
import type { ToolRegistry } from "./mcp-gateway.js";
import type { ScreenAction } from "./screen-control.js";

function parseArgs<S extends z.ZodType>(schema: S, args: Record<string, unknown>): z.infer<S> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw new Error(`Invalid arguments: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function captureResult(body: Record<string, unknown>, placement: ComputerPlacement): CallToolResult {
  if (body.paused === true) return jsonResult({ placement, ...body });
  const data = typeof body.screenshotBase64 === "string" ? body.screenshotBase64 : "";
  if (!data) return jsonResult({ ok: false, placement, error: "No screenshot returned." }, true);
  return {
    content: [{ type: "image", data, mimeType: "image/png" }],
    structuredContent: { ok: true, placement, bytes: Math.floor((data.length * 3) / 4) },
  };
}

type ComputerInput = { runId: string; target?: unknown };

type ComputerToolSpec<S extends z.ZodType> = {
  name: string;
  schema: S;
  action: (input: z.infer<S>) => ScreenAction;
  capture?: boolean;
  readOnly?: boolean;
  description: string;
};

export function registerComputerTools(registry: ToolRegistry, env: Env): void {
  const register = <S extends z.ZodType>(spec: ComputerToolSpec<S>): void => {
    registry.registerTool(
      spec.name,
      "sandbox:exec",
      async (args, ctx) => {
        const input = parseArgs(spec.schema, args) as z.infer<S> & ComputerInput;
        const target = resolveComputerTarget(input.target);
        if (!target.ok) {
          return jsonResult({ ok: false, code: target.code, error: target.error }, true);
        }
        const body = await orchestratorScreen(env, input.runId, spec.action(input) as unknown as Record<string, unknown>, ctx.principal);
        if (spec.capture) return captureResult(body, target.placement);
        return jsonResult({ placement: target.placement, ...body });
      },
      {
        description: spec.description,
        inputSchema: (spec.schema as unknown as { shape: ZodRawShapeCompat }).shape,
        annotations: { readOnlyHint: spec.readOnly === true, destructiveHint: false },
      },
    );
  };

  const note =
    "Acts only on a running run with an approved cloud computer. Pauses while a person has control. Prefer computer_accessibility_tree elementToken targets over pixel coordinates when available.";

  register({
    name: "computer_screenshot",
    schema: computerScreenshotInputSchema,
    action: () => ({ type: "shot" }),
    capture: true,
    readOnly: true,
    description: `Capture the computer display as a PNG image. ${note}`,
  });
  register({
    name: "computer_click",
    schema: computerClickInputSchema,
    action: (input) => ({
      type: "click",
      ...(input.elementToken !== undefined
        ? { elementToken: input.elementToken }
        : { x: input.x, y: input.y }),
      ...(input.button !== undefined ? { button: input.button } : {}),
      ...(input.clicks !== undefined ? { clicks: input.clicks } : {}),
      ...(input.risk !== undefined ? { risk: input.risk } : {}),
      ...(input.confirm !== undefined ? { confirm: input.confirm } : {}),
    }),
    description: `Click once, twice, or three times by accessibility elementToken or pixel coordinate. ${note}`,
  });
  register({
    name: "computer_drag",
    schema: computerDragInputSchema,
    action: (input) => ({
      type: "drag", x1: input.x1, y1: input.y1, x2: input.x2, y2: input.y2,
      ...(input.button !== undefined ? { button: input.button } : {}),
    }),
    description: `Drag from one display coordinate to another. ${note}`,
  });
  register({
    name: "computer_type",
    schema: computerTypeInputSchema,
    action: (input) => ({ type: "type", text: input.text }),
    description: `Type literal non-secret text at the focused window. Never enter credentials. ${note}`,
  });
  register({
    name: "computer_key",
    schema: computerKeyInputSchema,
    action: (input) => ({ type: "key", keys: input.keys }),
    description: `Send one or more validated key chords in order. ${note}`,
  });
  register({
    name: "computer_hotkey",
    schema: computerHotkeyInputSchema,
    action: (input) => ({ type: "hotkey", keys: input.keys }),
    description: `Send one simultaneous key chord, such as ctrl+shift+t. ${note}`,
  });
  register({
    name: "computer_scroll",
    schema: computerScrollInputSchema,
    action: (input) => ({ type: "scroll", dx: input.dx, dy: input.dy }),
    description: `Scroll the focused window horizontally or vertically. ${note}`,
  });
  register({
    name: "computer_zoom",
    schema: computerZoomInputSchema,
    action: () => ({ type: "zoom" }),
    capture: true,
    readOnly: true,
    description: `Capture the focused window as a PNG image for a closer look. ${note}`,
  });
  register({
    name: "computer_list_windows",
    schema: computerListWindowsInputSchema,
    action: () => ({ type: "list_windows" }),
    readOnly: true,
    description: `List visible top-level windows with ids, titles, process ids, frames, and focus state. ${note}`,
  });
  register({
    name: "computer_accessibility_tree",
    schema: computerAccessibilityTreeInputSchema,
    action: () => ({ type: "accessibility_tree" }),
    readOnly: true,
    description:
      `Read the accessibility element tree. The current cloud adapter honestly exposes top-level windows as window:<id> element tokens rather than AT-SPI controls inside applications. ${note}`,
  });
  register({
    name: "computer_launch_app",
    schema: computerLaunchAppInputSchema,
    action: (input) => ({ type: "launch_app", app: input.app }),
    description: `Launch or focus an approved application on the computer. ${note}`,
  });
  register({
    name: "computer_focus_window",
    schema: computerFocusWindowInputSchema,
    action: (input) => ({ type: "focus_window", window: input.window }),
    description: `Focus a window by numeric id or title substring. ${note}`,
  });
}
