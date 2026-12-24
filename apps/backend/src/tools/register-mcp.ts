import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { dashboardOrigin } from "../app-host-routing.js";
import { registerBrainMcpTools } from "../brain/brain-tool.js";
import type { Env } from "../env.js";
import type { ToolRegistry } from "../mcp-gateway.js";
import { registerAskUserTool } from "./ws08-ask-user.js";
import { registerAskUiTool } from "./ask-ui.js";
import { registerKnowledgeSearchTool } from "../knowledge/knowledge-tool.js";
import { browserClick, browserOpen, browserRead, browserScreenshot, browserToolError, browserType } from "./browser.js";
import { loginIdSchema } from "./browser-logins.js";
import { videoCapability, videoInputSchema } from "./video-gen.js";
import { generateImage } from "./image-gen.js";
import { imageInputSchema } from "./image-models.js";
import { WEB_SEARCH_DESCRIPTION, runWebSearch, webSearchConfigured, webSearchInputSchema, webSearchInputShape, webSearchQueries } from "./web-search.js";
import type { BrowserSnapshot } from "./browser-page.js";
import type { BrowserProfileRef } from "./browser-profiles.js";
import { employeeBrowserKey } from "./browser-sessions.js";
import { DEFAULT_WEB_SEARCH_BUDGET, incrementToolUsage } from "./tool-usage-store.js";

function jsonResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

function runIdFromArgs(args: Record<string, unknown>, ctxRunId?: string): string {
  if (typeof args.runId === "string" && args.runId.trim()) return args.runId.trim();
  return ctxRunId?.trim() || "mcp-session";
}

function browserMcpKey(orgId: string | undefined, principal: string, runId: string, profile?: BrowserProfileRef) {
  return profile ? employeeBrowserKey(profile, principal) : JSON.stringify(["mcp", orgId ?? "self-hosted", principal, runId]);
}

function browserProfileFor(ctx: { principal: { orgId?: string }; employeeContext?: { orgId: string; employeeId: string } }): BrowserProfileRef | undefined {
  const orgId = ctx.principal.orgId ?? "self-hosted";
  return ctx.employeeContext?.orgId === orgId ? ctx.employeeContext : undefined;
}

/** Gives an employee a link to send when its page needs a person. */
function askPerson(env: Env, profile: BrowserProfileRef | undefined, snapshot: BrowserSnapshot) {
  const reason = snapshot.needsPerson;
  if (!profile || !reason) return {};
  let link: string;
  try {
    link = new URL(`/custom-agents/${profile.employeeId}`, dashboardOrigin(env)).href;
  } catch {
    return {};
  }
  return {
    needsPerson: {
      reason,
      link,
      next: "If the task needs this step, send the person this link and stop. Ask them to open the Computer tab, select Take over, finish the step, then select Hand back. The browser waits 15 minutes. Do not close it. Never ask for a password or code in the chat.",
    },
  };
}

/** Single MCP registration entry for WS10 agent media tools. */
export function registerAgentMediaMcpTools(registry: ToolRegistry, env: Env): void {
  registerKnowledgeSearchTool(registry, env);
  registerBrainMcpTools(registry, env);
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
        const profile = browserProfileFor(ctx);
        const key = browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, profile);
        const opened = await browserOpen(env, key, key, String(args.url ?? ""), profile);
        return jsonResult({ ok: true, ...askPerson(env, profile, opened.snapshot), ...opened });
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
        const selector = String(args.selector ?? "");
        const profile = browserProfileFor(ctx);
        const clicked = await browserClick(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, profile), selector);
        return jsonResult({ ok: true, ...askPerson(env, profile, clicked.snapshot), ...clicked });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Click an element in the active browser session. Use dashboard chat for approval-required selectors.",
      inputSchema: { ...browserRunSchema, selector: z.string().min(1).max(500) },
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_type",
    "sandbox:exec",
    async (args, ctx) => {
      try {
        const runId = runIdFromArgs(args, ctx.principal.principal);
        const selector = String(args.selector ?? "");
        const text = String(args.text ?? "");
        const profile = browserProfileFor(ctx);
        const typed = await browserType(env, browserMcpKey(ctx.principal.orgId, ctx.principal.principal, runId, profile), selector, text);
        return jsonResult({ ok: true, ...askPerson(env, profile, typed.snapshot), ...typed });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Type into an element. Use dashboard chat for approval-required selectors.",
      inputSchema: {
        ...browserRunSchema,
        selector: z.string().min(1).max(500),
        text: z.string().max(2000),
      },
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
