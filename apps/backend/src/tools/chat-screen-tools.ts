import { tool, type ToolSet } from "ai";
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
  screenClickInputSchema,
  screenKeyInputSchema,
  screenRunStepsInputSchema,
  screenScrollInputSchema,
  screenShotInputSchema,
  screenTypeInputSchema,
} from "@shiba/shared";
import { resolveComputerTarget } from "../computer.js";
import type { Env } from "../env.js";
import { readRunComputerScreenshot, saveRunComputerScreenshot } from "../run-computer-output.js";
import type { ScreenAction } from "../screen-control.js";

export function createChatScreenTools(env: Env, ctx: {
  userId: string;
  workspaceId: string;
  canUse?: (runId: string) => boolean;
  act: (runId: string, action: ScreenAction) => Promise<Response>;
}): ToolSet {
  const act = async (runId: string, action: ScreenAction) => {
    if (ctx.canUse && !ctx.canUse(runId)) return { error: "This message has not enabled that computer." };
    const response = await ctx.act(runId, action);
    return response.json() as Promise<{
      ok?: boolean; screenshotBase64?: string; data?: unknown; error?: string; paused?: boolean;
    }>;
  };
  const targetError = (target: unknown) => {
    const resolved = resolveComputerTarget(target);
    return resolved.ok ? null : { ok: false, code: resolved.code, error: resolved.error };
  };
  const perform = async (runId: string, target: unknown, action: ScreenAction) =>
    targetError(target) ?? act(runId, action);
  const capture = async (runId: string, target: unknown, action: ScreenAction) => {
    const failure = targetError(target);
    if (failure) return { ...failure, artifactId: undefined };
    const { screenshotBase64, ...result } = await act(runId, action);
    if (!screenshotBase64) return { ...result, artifactId: undefined };
    try {
      const file = await saveRunComputerScreenshot(env, { ...ctx, runId, screenshotBase64 });
      return { ok: true, ...file };
    } catch {
      return { ok: false, error: "The screenshot could not be saved to private Outputs.", artifactId: undefined };
    }
  };
  const captureModelOutput = async ({ input, output }: {
    input: { runId: string };
    output: { artifactId?: string } & Record<string, unknown>;
  }) => {
    const data = output.artifactId && (!ctx.canUse || ctx.canUse(input.runId)) ? await readRunComputerScreenshot(env, {
      ...ctx, runId: input.runId, artifactId: output.artifactId,
    }).catch(() => null) : null;
    return data ? { type: "content" as const, value: [
      { type: "text" as const, text: JSON.stringify(output) },
      { type: "image-data" as const, data, mediaType: "image/png" as const },
    ] } : { type: "text" as const, value: JSON.stringify(output) };
  };

  return {
    computer_screenshot: tool({
      description: "Capture the approved cloud computer and save the screenshot to private Outputs.",
      inputSchema: computerScreenshotInputSchema,
      execute: ({ runId, target }) => capture(runId, target, { type: "shot" }),
      toModelOutput: captureModelOutput,
    }),
    computer_click: tool({
      description: "Click by accessibility elementToken or pixel coordinate on the approved cloud computer. Requires human confirmation.",
      inputSchema: computerClickInputSchema,
      needsApproval: true,
      execute: ({ runId, target, ...input }) => perform(runId, target, {
        type: "click",
        ...(input.elementToken !== undefined ? { elementToken: input.elementToken } : { x: input.x, y: input.y }),
        ...(input.button !== undefined ? { button: input.button } : {}),
        ...(input.clicks !== undefined ? { clicks: input.clicks } : {}),
      ...(input.risk !== undefined ? { risk: input.risk } : {}),
      ...(input.confirm !== undefined ? { confirm: input.confirm } : {}),
      }),
    }),
    computer_drag: tool({
      description: "Drag on the approved cloud computer. Requires human confirmation.",
      inputSchema: computerDragInputSchema,
      needsApproval: true,
      execute: ({ runId, target, ...input }) => perform(runId, target, { type: "drag", ...input }),
    }),
    computer_type: tool({
      description: "Type non-secret text on the approved cloud computer. Never enter credentials. Requires human confirmation.",
      inputSchema: computerTypeInputSchema,
      needsApproval: true,
      execute: ({ runId, target, text }) => perform(runId, target, { type: "type", text }),
    }),
    computer_key: tool({
      description: "Send one or more keyboard shortcuts to the approved cloud computer. Requires human confirmation.",
      inputSchema: computerKeyInputSchema,
      needsApproval: true,
      execute: ({ runId, target, keys }) => perform(runId, target, { type: "key", keys }),
    }),
    computer_hotkey: tool({
      description: "Send one simultaneous keyboard chord to the approved cloud computer. Requires human confirmation.",
      inputSchema: computerHotkeyInputSchema,
      needsApproval: true,
      execute: ({ runId, target, keys }) => perform(runId, target, { type: "hotkey", keys }),
    }),
    computer_scroll: tool({
      description: "Scroll the approved cloud computer in this thread.",
      inputSchema: computerScrollInputSchema,
      execute: ({ runId, target, dx, dy }) => perform(runId, target, { type: "scroll", dx, dy }),
    }),
    computer_zoom: tool({
      description: "Capture the focused window on the approved cloud computer and save it to private Outputs.",
      inputSchema: computerZoomInputSchema,
      execute: ({ runId, target }) => capture(runId, target, { type: "zoom" }),
      toModelOutput: captureModelOutput,
    }),
    computer_list_windows: tool({
      description: "List visible windows on the approved cloud computer.",
      inputSchema: computerListWindowsInputSchema,
      execute: ({ runId, target }) => perform(runId, target, { type: "list_windows" }),
    }),
    computer_accessibility_tree: tool({
      description: "Read accessibility elements on the approved cloud computer. The current adapter exposes top-level windows as element tokens.",
      inputSchema: computerAccessibilityTreeInputSchema,
      execute: ({ runId, target }) => perform(runId, target, { type: "accessibility_tree" }),
    }),
    computer_launch_app: tool({
      description: "Launch or focus an approved application on the cloud computer. Requires human confirmation.",
      inputSchema: computerLaunchAppInputSchema,
      needsApproval: true,
      execute: ({ runId, target, app }) => perform(runId, target, { type: "launch_app", app }),
    }),
    computer_focus_window: tool({
      description: "Focus a window on the approved cloud computer. Requires human confirmation.",
      inputSchema: computerFocusWindowInputSchema,
      needsApproval: true,
      execute: ({ runId, target, window }) => perform(runId, target, { type: "focus_window", window }),
    }),
    screen_click: tool({
      description: "Compatibility alias for computer_click on the approved cloud computer in this thread. Requires human confirmation.",
      inputSchema: screenClickInputSchema,
      needsApproval: true,
      execute: ({ runId, ...input }) => act(runId, { type: "click", ...input }),
    }),
    screen_type: tool({
      description: "Compatibility alias for computer_type. Never enter credentials. Requires human confirmation.",
      inputSchema: screenTypeInputSchema,
      needsApproval: true,
      execute: ({ runId, text }) => act(runId, { type: "type", text }),
    }),
    screen_key: tool({
      description: "Compatibility alias for computer_key. Requires human confirmation.",
      inputSchema: screenKeyInputSchema,
      needsApproval: true,
      execute: ({ runId, keys }) => act(runId, { type: "key", keys }),
    }),
    screen_run_steps: tool({
      description: "Execute up to 12 validated cloud-computer actions in order under one desktop lock. Submit, buy, or delete clicks require risk plus confirm:true. Requires human confirmation.",
      inputSchema: screenRunStepsInputSchema,
      needsApproval: true,
      execute: async ({ runId, steps }) => {
        const { screenshotBase64, ...result } = await act(runId, { type: "steps", steps });
        if (!screenshotBase64) return { ...result, artifactId: undefined };
        try {
          const file = await saveRunComputerScreenshot(env, { ...ctx, runId, screenshotBase64 });
          return { ...result, ok: true, ...file };
        } catch {
          return { ...result, artifactId: undefined, screenshotError: "The final screenshot could not be saved to private Outputs." };
        }
      },
      toModelOutput: captureModelOutput,
    }),
    screen_scroll: tool({
      description: "Compatibility alias for computer_scroll.",
      inputSchema: screenScrollInputSchema,
      execute: ({ runId, dx, dy }) => act(runId, { type: "scroll", dx, dy }),
    }),
    screen_shot: tool({
      description: "Compatibility alias for computer_screenshot.",
      inputSchema: screenShotInputSchema,
      execute: async ({ runId }) => capture(runId, undefined, { type: "shot" }),
      toModelOutput: captureModelOutput,
    }),
  };
}
