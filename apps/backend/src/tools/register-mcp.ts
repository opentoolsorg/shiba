import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Env } from "../env.js";
import type { ToolRegistry } from "../mcp-gateway.js";
import { registerAskUserTool } from "./ws08-ask-user.js";
import { registerAskUiTool } from "./ask-ui.js";
import { registerKnowledgeSearchTool } from "../knowledge/knowledge-tool.js";
import { browserClick, browserOpen, browserRead, browserRunSteps, browserScreenshot, browserSnapshot, browserToolError, browserType } from "./browser.js";
import { loginIdSchema } from "./browser-logins.js";
import { videoCapability, videoInputSchema } from "./video-gen.js";
import { generateImage } from "./image-gen.js";
import { imageInputSchema } from "./image-models.js";
import { WEB_SEARCH_DESCRIPTION, runWebSearch, webSearchConfigured, webSearchInputSchema, webSearchInputShape, webSearchQueries } from "./web-search.js";
import { browserStepsSchema } from "./browser-page.js";
import type { BrowserProfileRef } from "./browser-profiles.js";
import { DEFAULT_WEB_SEARCH_BUDGET, incrementToolUsage } from "./tool-usage-store.js";

function jsonResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

function runIdFromArgs(args: Record<string, unknown>, ctxRunId?: string): string {
  if (typeof args.runId === "string" && args.runId.trim()) return args.runId.trim();
  return ctxRunId?.trim() || "mcp-session";
}

function browserMcpKey(orgId: string | undefined, principal: string, runId: string, profile?: BrowserProfileRef) {
  return JSON.stringify(profile ? ["mcp-profile", profile.orgId, profile.employeeId, principal, runId] : ["mcp", orgId ?? "self-hosted", principal, runId]);
}

function browserProfileFor(ctx: { principal: { orgId?: string }; employeeContext?: { orgId: string; employeeId: string } }): BrowserProfileRef | undefined {
  const orgId = ctx.principal.orgId ?? "self-hosted";
  return ctx.employeeContext?.orgId === orgId ? ctx.employeeContext : undefined;
}

/** Single MCP registration entry for WS10 agent media tools. */
export function registerAgentMediaMcpTools(registry: ToolRegistry, env: Env): void {
  registerKnowledgeSearchTool(registry, env);
  registerAskUserTool(registry, env);
  registerAskUiTool(registry, env);

  registry.registerTool(
    "web_search",
    "api:read",
    async (args, ctx) => {
      const orgId = ctx.principal.orgId ?? "self-hosted";
      const input = webSearchInputSchema.safeParse(args);
      if (!input.success) return jsonResult({ ok: false, error: input.error.issues[0]?.message ?? "Invalid web search input." });
      // The budget key never comes from tool arguments: a caller could otherwise
      // pass a fresh value per call and spend the operator's search key without limit.
      // A UTC day is the window, so a long-lived API caller's cap refills on its own.
      const utcDay = new Date().toISOString().slice(0, 10);
      const budget = await incrementToolUsage(env, {
        orgId,
        runId: `api:${ctx.principal.principal}:${utcDay}`,
        toolName: "web_search",
        budgetLimit: DEFAULT_WEB_SEARCH_BUDGET,
        calls: webSearchQueries(input.data).length,
      });
      if (!budget.allowed) {
        return jsonResult({ ok: false, error: "Web search budget exceeded for this run." });
      }
      if (!webSearchConfigured(env)) {
        return jsonResult({ ok: false, unavailable: true, reason: "web search not configured" });
      }
      const result = await runWebSearch(env, input.data);
      return jsonResult(result as unknown as Record<string, unknown>);
    },
    {
      description: WEB_SEARCH_DESCRIPTION,
      inputSchema: webSearchInputShape,
      annotations: { readOnlyHint: true },
    },
  );

  const browserRunSchema = { runId: z.string().min(1).max(200).optional() };

  registry.registerTool(
    "browser_open",
    "api:read",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const key = browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx));
        const opened = await browserOpen(env, key, key, String(args.url ?? ""), browserProfileFor(ctx));
        return jsonResult({ ok: true, ...opened });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Open a URL in a per-run browser session (Workers Browser Rendering).",
      inputSchema: { ...browserRunSchema, url: z.string().url() },
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_read",
    "api:read",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const content = await browserRead(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx)));
        return jsonResult({ ok: true, ...content });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Read visible text from the active browser session.",
      inputSchema: browserRunSchema,
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool(
    "browser_click",
    "sandbox:exec",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const selector = typeof args.selector === "string" && args.selector ? args.selector : undefined;
        const ref = typeof args.ref === "string" && args.ref ? args.ref : undefined;
        const clicked = await browserClick(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx)), selector, { ...(ref ? { ref } : {}) });
        return jsonResult({ ok: true, ...clicked });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Click an element in the active browser session. Use dashboard chat for approval-required selectors.",
      inputSchema: { ...browserRunSchema, selector: z.string().min(1).max(500).optional(), ref: z.string().min(1).max(80).optional() },
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_type",
    "sandbox:exec",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const selector = typeof args.selector === "string" && args.selector ? args.selector : undefined;
        const ref = typeof args.ref === "string" && args.ref ? args.ref : undefined;
        const text = String(args.text ?? "");
        const typed = await browserType(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx)), selector, text, { ...(ref ? { ref } : {}) });
        return jsonResult({ ok: true, ...typed });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Type into an element. Use dashboard chat for approval-required selectors.",
      inputSchema: {
        ...browserRunSchema,
        selector: z.string().min(1).max(500).optional(),
        ref: z.string().min(1).max(80).optional(),
        text: z.string().max(2000),
      },
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_snapshot",
    "api:read",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const result = await browserSnapshot(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx)));
        return jsonResult({ ok: true, ...result });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Capture a redacted semantic page snapshot with fresh element references.",
      inputSchema: browserRunSchema,
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool(
    "browser_run_steps",
    "sandbox:exec",
    async (args, ctx) => {
      try {
        const parsed = browserStepsSchema.safeParse(args.steps);
        if (!parsed.success) return jsonResult({ ok: false, error: "Provide 1-12 bounded snapshot-reference browser steps." });
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const result = await browserRunSteps(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx)), parsed.data);
        return jsonResult({ ok: true, ...result });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Run a bounded batch of snapshot-reference browser actions. Disabled after saved sign-in.",
      inputSchema: { ...browserRunSchema, steps: browserStepsSchema },
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_close",
    "api:write",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const key = browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx));
        const { browserCommand } = await import("./browser-sessions.js");
        const closed = await browserCommand<{ closed: boolean }>(env, key, { kind: "close" });
        return jsonResult({ ok: true, ...closed });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Close the active browser session. Employee profile state remains encrypted for later approved use.",
      inputSchema: browserRunSchema,
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_screenshot",
    "api:read",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const key = browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, browserProfileFor(ctx));
        const shot = await browserScreenshot(env, key, key);
        return jsonResult({ ok: true, ...shot });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Capture a PNG screenshot from the active session into Outputs.",
      inputSchema: browserRunSchema,
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool("browser_sign_in", "api:write", async () => ({
    ...jsonResult({ status: "approval_required", error: "Use browser_sign_in in dashboard Chat so a person can approve this specific use. MCP cannot supply that approval." }),
    isError: true,
  }), {
    description: "Saved browser sign-in requires a human confirmation in dashboard Chat.",
    inputSchema: { loginId: loginIdSchema },
    annotations: { readOnlyHint: false },
  });

  if (videoCapability(env).enabled) {
    registry.registerTool("generate_video", "api:write", async () => jsonResult({
      ok: false, status: "approval_required",
      error: "Generate videos in dashboard chat and confirm the paid tool request there. MCP cannot approve spending.",
    }), {
      description: "Video generation requires a human confirmation in dashboard chat.",
      inputSchema: videoInputSchema.shape,
      annotations: { readOnlyHint: false },
    });
  }

  registry.registerTool(
    "generate_image",
    "api:write",
    async (args, ctx) => {
      const runId = runIdFromArgs(args, ctx.principal.principal);
      const parsed = imageInputSchema.safeParse(args);
      if (!parsed.success) return jsonResult({ ok: false, error: "Choose a prompt and supported image shape." });
      const result = await generateImage(env, { ...parsed.data, runId });
      return jsonResult(result as unknown as Record<string, unknown>);
    },
    {
      description: "Generate an image with a chosen style and shape. Returns a private storage key when no signed-in owner is available.",
      inputSchema: {
        ...browserRunSchema,
        ...imageInputSchema.shape,
      },
      annotations: { readOnlyHint: false },
    },
  );
}
