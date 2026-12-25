import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { dashboardOrigin } from "../app-host-routing.js";
import { registerBrainMcpTools } from "../brain/brain-tool.js";
import type { Env } from "../env.js";
import { isTeamWorkspaceId } from "@shiba/shared";
import type { ToolCallContext, ToolRegistry } from "../mcp-gateway.js";
import { registerAskUserTool } from "./ws08-ask-user.js";
import { registerAskUiTool } from "./ask-ui.js";
import { registerKnowledgeSearchTool } from "../knowledge/knowledge-tool.js";
import { browserClick, browserOpen, browserRead, browserRunSteps, browserScreenshot, browserSnapshot, browserToolError, browserType, selectorIsCredential } from "./browser.js";
import { loginIdSchema } from "./browser-logins.js";
import { videoCapability, videoInputSchema } from "./video-gen.js";
import { generateImage } from "./image-gen.js";
import { imageInputSchema } from "./image-models.js";
import { WEB_SEARCH_DESCRIPTION, runWebSearch, webSearchConfigured, webSearchInputSchema, webSearchInputShape, webSearchQueries } from "./web-search.js";
import { browserStepsSchema, type BrowserSnapshot } from "./browser-page.js";
import type { BrowserProfileRef } from "./browser-profiles.js";
import { browserCommand, employeeBrowserKey } from "./browser-sessions.js";
import { DEFAULT_WEB_SEARCH_BUDGET, incrementToolUsage } from "./tool-usage-store.js";

function jsonResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

function runIdFromArgs(args: Record<string, unknown>, ctxRunId?: string): string {
  if (typeof args.runId === "string" && args.runId.trim()) return args.runId.trim();
  return ctxRunId?.trim() || "mcp-session";
}

/** Owns a browser that `/api/employee-tools/:id/call` opened, because that call has no conversation. */
const DIRECT_CALL_OWNER = "direct-call";

/** The browser of one call. An employee has one browser, and the conversation that opened it owns it. */
function browserFor(ctx: ToolCallContext, args: Record<string, unknown>): { key: string; owner?: string; profile?: BrowserProfileRef; approved?: true } {
  const { principal, employeeContext } = ctx;
  const orgId = principal.orgId ?? "self-hosted";
  if (employeeContext?.orgId !== orgId) {
    return { key: JSON.stringify(["mcp", orgId, principal.principal, runIdFromArgs(args, principal.principal)]) };
  }
  const profile = { orgId, employeeId: employeeContext.employeeId };
  return {
    key: employeeBrowserKey(profile, principal.principal),
    owner: employeeContext.conversationId ?? DIRECT_CALL_OWNER,
    profile,
    ...(employeeContext.approved ? { approved: true } : {}),
  };
}

/** Gives an employee a link to send when its page needs a person. */
function askPerson(env: Env, profile: BrowserProfileRef | undefined, snapshot: BrowserSnapshot) {
  const reason = snapshot.needsPerson;
  if (!profile || !reason) return {};
  let link: string;
  try {
    const url = new URL("/custom-agents/", dashboardOrigin(env));
    const workspaceId = profile.orgId.replace(/^team:/, "");
    url.searchParams.set("employee", profile.employeeId);
    url.searchParams.set("workspace", isTeamWorkspaceId(workspaceId) ? workspaceId : "personal");
    url.searchParams.set("section", "browser");
    link = url.href;
  } catch {
    return {};
  }
  return {
    needsPerson: {
      reason,
      link,
      next: "If the task needs this step, send the person this link and stop. Ask them to open it, select Take over, finish the step, then select Hand back. The browser waits 15 minutes. Do not close it. Never ask for a password or code in the chat.",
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
        const browser = browserFor(ctx, args);
        const opened = await browserOpen(env, browser, browser.key, String(args.url ?? ""), browser.profile);
        return jsonResult({ ok: true, ...askPerson(env, browser.profile, opened.snapshot), ...opened });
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
        const content = await browserRead(env, browserFor(ctx, args));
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
        const browser = browserFor(ctx, args);
        const clicked = await browserClick(env, browser, String(args.selector ?? ""), { approved: browser.approved });
        return jsonResult({ ok: true, ...askPerson(env, browser.profile, clicked.snapshot), ...clicked });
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
        const browser = browserFor(ctx, args);
        const selector = String(args.selector ?? "");
        // An approval covers the click or the text, never a password: a person types that through Take over.
        if (selectorIsCredential(selector)) throw new Error("Credential fields require saved sign-in or direct human takeover.");
        const typed = await browserType(env, browser, selector, String(args.text ?? ""), { approved: browser.approved });
        return jsonResult({ ok: true, ...askPerson(env, browser.profile, typed.snapshot), ...typed });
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
        const browser = browserFor(ctx, args);
        const shot = await browserScreenshot(env, browser, browser.key);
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

/** Browser tools for employee dispatch only. `/mcp` cannot supply the approval that a batch of steps needs. */
export function registerEmployeeBrowserTools(registry: ToolRegistry, env: Env): void {
  registry.registerTool(
    "browser_snapshot",
    "api:read",
    async (args, ctx) => {
      try {
        const browser = browserFor(ctx, args);
        const taken = await browserSnapshot(env, browser);
        return jsonResult({ ok: true, ...askPerson(env, browser.profile, taken.snapshot), ...taken });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "List the text and controls of the open page, with fresh element references for browser_run_steps.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool(
    "browser_run_steps",
    "sandbox:exec",
    async (args, ctx) => {
      try {
        const browser = browserFor(ctx, args);
        if (!browser.approved) throw new Error("browser_run_steps requires human approval.");
        const ran = await browserRunSteps(env, browser, args.steps);
        return jsonResult({ ok: true, ...askPerson(env, browser.profile, ran.snapshot), ...ran });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Run 1-12 clicks, text inputs, keys and waits on fresh snapshot references. Never use it for credentials.",
      inputSchema: { steps: browserStepsSchema },
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    "browser_close",
    "api:write",
    async (args, ctx) => {
      try {
        const closed = await browserCommand<{ closed: boolean }>(env, browserFor(ctx, args), { kind: "close" });
        return jsonResult({ ok: true, closed: closed.closed });
      } catch (error) {
        return jsonResult({ ok: false, ...browserToolError(error) });
      }
    },
    {
      description: "Close the browser when the work is done, so another conversation can use it. Saved sign-ins stay. Do not close it while a person is asked to help.",
      inputSchema: {},
      annotations: { readOnlyHint: false },
    },
  );
}
