/**
 * Dashboard API for hosted pages (`/api/pages`). Human dashboard sessions
 * only: API keys and agent tokens are refused, and employees write previews
 * through the `publish_page` tool instead. Making a page readable by anyone
 * with the link is two separate human acts: a member requests one exact
 * version, and an owner or admin approves the request after reviewing the
 * same manifest digest.
 */
import type { HostedPageDetail, HostedPageSummary } from "@shiba/shared";
import { hostedPageTitleSchema, isTeamWorkspaceId } from "@shiba/shared";
import type { Env } from "../env.js";
import { resolveOrgForApiRequest } from "../org-request-auth.js";
import { requireApplicationJson, requireSameOriginBrowserMutation, resolveUserId } from "../request-auth.js";
import {
  canApproveInWorkspace,
  hostedPageAccess,
  hostedPagesEnabled,
  hostedPagesOrigin,
  workspaceAllowsPublicPages,
} from "./hosted-pages-access.js";
import {
  HostedPageError,
  addHostedPageVersion,
  createHostedPage,
  decideHostedPagePublish,
  deleteHostedPage,
  getHostedPage,
  listHostedPageRequests,
  listHostedPageVersions,
  listHostedPages,
  pendingHostedPageRequest,
  requestHostedPagePublish,
  setHostedPagePreview,
  unpublishHostedPage,
  type HostedPageRow,
} from "./hosted-pages-store.js";

const MAX_BODY_BYTES = 8 * 1024 * 1024;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new HostedPageError("The upload is too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) throw new HostedPageError("The upload is too large.", 413);
      parts.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function summary(env: Env, request: Request, page: HostedPageRow, userId: string): Promise<HostedPageSummary> {
  const access = await hostedPageAccess(env, page, userId);
  return {
    pageId: page.pageId,
    title: page.title,
    createdBy: page.createdBy,
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
    latestVersion: page.latestVersion,
    previewVersion: page.previewVersion,
    publishedVersion: page.publishedVersion,
    publishedAt: page.publishedAt,
    publishedBy: page.publishedBy,
    publicUrl: page.publishedVersion !== null && page.shareToken ? `${hostedPagesOrigin(env, request.url)}/p/s/${page.shareToken}/` : null,
    pendingRequest: await pendingHostedPageRequest(env, page.pageId),
    canApprove: access.approve,
    canManage: access.manage,
  };
}

async function detail(env: Env, request: Request, page: HostedPageRow, userId: string): Promise<HostedPageDetail> {
  return {
    ...(await summary(env, request, page, userId)),
    versions: await listHostedPageVersions(env, page.pageId),
    requests: await listHostedPageRequests(env, page.pageId),
  };
}

function versionNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export async function handleHostedPages(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/pages" && !url.pathname.startsWith("/api/pages/")) return null;
  if (!hostedPagesEnabled(env)) return json({ error: "Hosted pages are not enabled on this deployment." }, 404);
  if (!env.AGENT_AUDIT) return json({ error: "Page storage is unavailable." }, 503);
  const org = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (org instanceof Response) return org;
  if (org.principal) return json({ error: "Pages are managed from a signed-in dashboard session." }, 403);
  const userId = await resolveUserId(request, env);
  if (!userId) return json({ error: "Authentication required." }, 401);
  const blocked = requireSameOriginBrowserMutation(request);
  if (blocked) return blocked;
  const workspaceId = org.workspace?.workspaceId ?? org.orgId;
  try {
    return await route(request, env, url, workspaceId, userId);
  } catch (error) {
    if (error instanceof HostedPageError) return json({ error: error.message }, error.status);
    throw error;
  }
}

async function route(request: Request, env: Env, url: URL, workspaceId: string, userId: string): Promise<Response> {
  const mutation = request.method !== "GET";
  if (mutation && request.method !== "DELETE") {
    const typeError = requireApplicationJson(request);
    if (typeError) return typeError;
  }

  if (url.pathname === "/api/pages") {
    if (request.method === "GET") {
      // Personal scope lists only the caller's own pages; a team workspace lists every member's.
      const personal = !isTeamWorkspaceId(workspaceId);
      const rows = await listHostedPages(env, workspaceId, personal ? userId : undefined);
      return json({
        pages: await Promise.all(rows.map((row) => summary(env, request, row, userId))),
        canApprove: await canApproveInWorkspace(env, workspaceId, userId),
        publicLinksAllowed: await workspaceAllowsPublicPages(env, workspaceId),
      });
    }
    if (request.method === "POST") {
      const body = await readBody(request);
      const title = hostedPageTitleSchema.safeParse(body?.title);
      if (!body || !title.success) return json({ error: title.success ? "JSON body required." : title.error.issues[0]?.message }, 400);
      const created = await createHostedPage(env, { workspaceId, title: title.data, files: body.files, createdBy: userId, source: "upload" });
      return json({ page: await detail(env, request, created.page, userId) }, 201);
    }
    return json({ error: "Method not allowed." }, 405);
  }

  const match = url.pathname.match(/^\/api\/pages\/(page_[a-f0-9]{24})(\/[a-z-]+)?(?:\/(pgreq_[a-f0-9]{24}))?$/);
  if (!match) return json({ error: "Not found." }, 404);
  const [, pageId = "", action = "", requestId] = match;
  const page = await getHostedPage(env, pageId);
  // Pages from another workspace answer exactly like missing ones.
  if (!page || page.workspaceId !== workspaceId) return json({ error: "Page not found." }, 404);
  const access = await hostedPageAccess(env, page, userId);
  if (!access.view) return json({ error: "Page not found." }, 404);
  const manageOnly = () => json({ error: "Only the page's creator or a workspace owner or admin can change this page." }, 403);

  if (!action && !requestId) {
    if (request.method === "GET") return json({ page: await detail(env, request, page, userId) });
    if (request.method === "DELETE") {
      if (!access.manage) return manageOnly();
      await deleteHostedPage(env, page, userId);
      return json({ deleted: true });
    }
    return json({ error: "Method not allowed." }, 405);
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const body = (await readBody(request)) ?? {};

  if (action === "/versions" && !requestId) {
    if (!access.manage) return manageOnly();
    const title = body.title === undefined ? undefined : hostedPageTitleSchema.safeParse(body.title);
    if (title && !title.success) return json({ error: title.error.issues[0]?.message }, 400);
    const saved = await addHostedPageVersion(env, page, { files: body.files, createdBy: userId, source: "upload", ...(title ? { title: title.data } : {}) });
    return json({ page: await detail(env, request, saved.page, userId) }, 201);
  }
  if (action === "/preview" && !requestId) {
    if (!access.manage) return manageOnly();
    const version = versionNumber(body.version);
    if (version === null) return json({ error: "Choose a version." }, 400);
    return json({ page: await detail(env, request, await setHostedPagePreview(env, page, version), userId) });
  }
  if (action === "/publish-requests" && !requestId) {
    const version = versionNumber(body.version);
    if (version === null) return json({ error: "Choose the version to share." }, 400);
    if (!(await workspaceAllowsPublicPages(env, page.workspaceId))) {
      return json({ error: "Public links are turned off for this workspace." }, 403);
    }
    await requestHostedPagePublish(env, page, version, userId);
    return json({ page: await detail(env, request, page, userId) }, 201);
  }
  if (action === "/publish-requests" && requestId) {
    if (!access.approve) return json({ error: "Only a workspace owner or admin can approve a public link." }, 403);
    // The reviewer confirms they saw the exact manifest: same shape as other exact-payload approvals.
    const keys = Object.keys(body).sort().join(",");
    if (keys !== "approved,expectedManifestSha256,reviewed" || body.reviewed !== true || typeof body.approved !== "boolean" ||
      typeof body.expectedManifestSha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.expectedManifestSha256)) {
      return json({ error: "Send approved, reviewed: true and the manifest digest you reviewed." }, 400);
    }
    if (body.approved && !(await workspaceAllowsPublicPages(env, page.workspaceId))) {
      return json({ error: "Public links are turned off for this workspace." }, 403);
    }
    const decided = await decideHostedPagePublish(env, page, {
      requestId, decidedBy: userId, approved: body.approved, expectedManifestSha256: body.expectedManifestSha256,
    });
    return json({ page: await detail(env, request, decided.page, userId), request: decided.request });
  }
  if (action === "/unpublish" && !requestId) {
    if (!access.manage) return manageOnly();
    return json({ page: await detail(env, request, await unpublishHostedPage(env, page, userId), userId) });
  }
  return json({ error: "Not found." }, 404);
}
