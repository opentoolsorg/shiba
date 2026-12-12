/**
 * `publish_page`: an employee saves a small static site as a new private
 * preview version of a hosted page. It never makes a page public; the result
 * says how a person shares it. Writes arrive only through an approved employee
 * tool dispatch (Ask by default), which is where the exact-payload approval
 * and per-actor grants are enforced; a direct `/mcp` call is refused.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { HOSTED_PAGE_LIMITS, hostedPageFilesInputSchema, hostedPageIdSchema, hostedPageTitleSchema } from "@shiba/shared";
import { z } from "zod";
import type { Env } from "../env.js";
import type { ToolCallContext, ToolRegistry } from "../mcp-gateway.js";
import { employeeDispatchRefusal, workspaceIdForOrg } from "../mcp-notes-tools.js";
import { hostedPageAccess, hostedPagesEnabled, workspacePageRole } from "./hosted-pages-access.js";
import { HostedPageError, addHostedPageVersion, createHostedPage, getHostedPage } from "./hosted-pages-store.js";

type SavedPage = Awaited<ReturnType<typeof createHostedPage>>;

export const PUBLISH_PAGE_TOOL = "publish_page" as const;
/** Pages are workspace content, so the write scope is the knowledge write scope notes use. */
export const PUBLISH_PAGE_SCOPE = "knowledge:write" as const;

/**
 * Employee approvals store the exact arguments in D1, whose rows stop near
 * 2 MB, so one tool call carries less than the 5 MiB a dashboard upload may.
 */
export const PUBLISH_PAGE_TOOL_MAX_CONTENT_CHARS = 1_000_000;

export const publishPageArgsSchema = z.strictObject({
  title: hostedPageTitleSchema.describe("Page title, one line."),
  files: hostedPageFilesInputSchema.describe(
    `The site's files: index.html at the root plus any css, js, json, csv, svg, image or font files it uses, at most ${HOSTED_PAGE_LIMITS.maxFiles} files and ${HOSTED_PAGE_LIMITS.maxTotalBytes / 1024 / 1024} MiB. Use relative links between files; remote scripts, styles and fetches are blocked, so inline or bundle everything. Images and fonts use encoding "base64".`,
  ),
  pageId: hostedPageIdSchema.optional().describe("Existing page to add a new preview version to. Omit to create a new page."),
}).refine(
  (input) => input.files.reduce((sum, file) => sum + file.content.length, 0) <= PUBLISH_PAGE_TOOL_MAX_CONTENT_CHARS,
  "publish_page carries at most 1,000,000 characters of file content per call. Make the page smaller, or upload it from the Pages view.",
);

export const PUBLISH_PAGE_TOOL_INPUTS = { [PUBLISH_PAGE_TOOL]: publishPageArgsSchema } as const;

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

async function publishPage(env: Env, args: Record<string, unknown>, ctx: ToolCallContext): Promise<CallToolResult> {
  if (!hostedPagesEnabled(env)) return errorResult("Hosted pages are not enabled on this deployment.");
  const parsed = publishPageArgsSchema.safeParse(args);
  if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid publish_page input.");
  const refused = employeeDispatchRefusal(ctx);
  if (refused) return refused;
  if (!env.AGENT_AUDIT) return errorResult("Page storage is not provisioned.");
  const workspaceId = workspaceIdForOrg(ctx.principal.orgId);
  const actor = ctx.principal.principal;
  if (!(await workspacePageRole(env, workspaceId, actor))) return errorResult("This workspace's pages are not available to this member.");
  const employeeId = ctx.employeeContext?.employeeId;
  try {
    let saved: SavedPage;
    if (parsed.data.pageId) {
      const page = await getHostedPage(env, parsed.data.pageId);
      const access = page && page.workspaceId === workspaceId ? await hostedPageAccess(env, page, actor) : null;
      if (!page || !access?.view) return errorResult("Page not found.");
      if (!access.manage) {
        return errorResult("Only the page's creator or a workspace owner or admin can add a version to this page.");
      }
      saved = await addHostedPageVersion(env, page, {
        files: parsed.data.files, createdBy: actor, source: "employee", title: parsed.data.title, ...(employeeId ? { employeeId } : {}),
      });
    } else {
      saved = await createHostedPage(env, {
        workspaceId, title: parsed.data.title, files: parsed.data.files, createdBy: actor, source: "employee", ...(employeeId ? { employeeId } : {}),
      });
    }
    const payload = {
      pageId: saved.page.pageId,
      title: saved.page.title,
      version: saved.version.version,
      files: saved.version.fileCount,
      totalBytes: saved.version.totalBytes,
      visibility: saved.page.publishedVersion === null ? "private" : "public link serves an earlier approved version",
      previewPath: `/p/${saved.page.pageId}/?version=${saved.version.version}`,
      next: "This is a private preview for workspace members. To share it with anyone who has the link, a person requests it in Pages and a workspace owner or admin approves that exact version.",
    };
    return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
  } catch (error) {
    if (error instanceof HostedPageError) return errorResult(error.message);
    throw error;
  }
}

export function registerPublishPageTool(registry: ToolRegistry, env: Env): void {
  registry.registerTool(
    PUBLISH_PAGE_TOOL,
    PUBLISH_PAGE_SCOPE,
    (args, ctx) => publishPage(env, args, ctx),
    {
      description:
        "Save a small static web page, dashboard or report (HTML, CSS, JS, JSON, images) as a private preview that workspace members can open. Never makes it public: sharing with anyone who has the link needs a workspace owner or admin to approve the exact version.",
      inputSchema: publishPageArgsSchema.shape,
    },
  );
}
