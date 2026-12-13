/**
 * Serving hosted page files.
 *
 * Isolation model. Without a separate host, page files share the dashboard's
 * origin, so every response carries `Content-Security-Policy: sandbox
 * allow-scripts` without `allow-same-origin`: the browser gives the page an
 * opaque origin, so its scripts cannot read dashboard cookies or storage,
 * cannot register a service worker, and cannot make credentialed same-origin
 * API calls (Shiba's mutations also require a same-origin `Origin`, which a
 * sandboxed page never sends). `connect-src`, `script-src` and friends are
 * pinned to the page's own file prefix, so page code cannot fetch other paths
 * or send data to other hosts. With `PAGES_HOST` set, files are served only on
 * that host, which adds a real origin boundary on top of the same headers.
 *
 * Because a sandboxed page's own file requests may not carry the dashboard
 * cookie, nothing here reads a session. Members open `/p/<pageId>/`, which
 * checks their session once and redirects to a short-lived view token path;
 * public links use the approved link token. Both resolve to one immutable
 * version, and a request path can only name a file in that version's manifest.
 */
import { HOSTED_PAGE_ENTRY, normalizeHostedPagePath } from "@shiba/shared";
import type { Env } from "../env.js";
import { isAuthorizedRequest, resolveUserId } from "../request-auth.js";
import {
  hostedPageAccess,
  hostedPagesEnabled,
  hostedPagesHost,
  hostedPagesOrigin,
  workspaceAllowsPublicPages,
} from "./hosted-pages-access.js";
import {
  getHostedPage,
  getHostedPageVersion,
  hostedPageObjectKey,
  hostedPagesBucket,
  mintHostedPageViewToken,
  resolveHostedPageShareToken,
  resolveHostedPageViewToken,
  type ResolvedHostedPageToken,
} from "./hosted-pages-store.js";

const TOKEN_PATH = /^\/p\/(v|s)\/([a-f0-9]{64})(\/.*)?$/;
const ENTRY_PATH = /^\/p\/(page_[a-f0-9]{24})\/?$/;

function notFound(): Response {
  return new Response("Not found.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** Strict response headers for one page file. Exported for tests and docs. */
export function hostedPageFileHeaders(input: { contentType: string; base: string; frameAncestors: string; size?: number }): Headers {
  const own = input.base;
  const headers = new Headers({
    "Content-Type": input.contentType,
    "Content-Disposition": "inline",
    "Content-Security-Policy": [
      "sandbox allow-scripts",
      "default-src 'none'",
      `script-src ${own} 'unsafe-inline'`,
      `style-src ${own} 'unsafe-inline'`,
      `img-src ${own} data: blob:`,
      `font-src ${own} data:`,
      `media-src ${own} data: blob:`,
      `connect-src ${own}`,
      "frame-src 'none'",
      "worker-src 'none'",
      "manifest-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${input.frameAncestors}`,
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
    "Cross-Origin-Opener-Policy": "same-origin",
    // The sandboxed page has an opaque origin, so its own fetch() of a data
    // file is cross-origin. Allow reads without credentials; never with them.
    "Access-Control-Allow-Origin": "*",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()",
    "X-Robots-Tag": "noindex, nofollow",
  });
  if (input.size !== undefined) headers.set("Content-Length", String(input.size));
  return headers;
}

function requestedFile(rest: string | undefined): string | null {
  if (rest === undefined || rest === "/") return HOSTED_PAGE_ENTRY;
  const relative = rest.slice(1);
  return normalizeHostedPagePath(relative.endsWith("/") ? `${relative}${HOSTED_PAGE_ENTRY}` : relative);
}

async function resolveToken(env: Env, kind: "v" | "s", token: string): Promise<ResolvedHostedPageToken | null> {
  if (kind === "s") {
    const resolved = await resolveHostedPageShareToken(env, token);
    return resolved && (await workspaceAllowsPublicPages(env, resolved.page.workspaceId)) ? resolved : null;
  }
  const resolved = await resolveHostedPageViewToken(env, token);
  if (!resolved?.userId) return null;
  // Membership is re-read for every file, so a removed member's open token stops working.
  return (await hostedPageAccess(env, resolved.page, resolved.userId)).view ? resolved : null;
}

function dashboardFrameAncestor(env: Env, url: URL, onPagesHost: boolean): string {
  if (!onPagesHost) return url.origin;
  const dashboard = env.WORKER_HOSTNAME?.trim();
  return dashboard ? `https://${dashboard}` : "'none'";
}

/** `/p/v/<token>/<path>` and `/p/s/<token>/<path>`: token capabilities, never a session. */
export async function serveHostedPageFile(request: Request, env: Env, options: { onPagesHost: boolean }): Promise<Response | null> {
  const url = new URL(request.url);
  const match = TOKEN_PATH.exec(url.pathname);
  if (!match) return null;
  if (!hostedPagesEnabled(env)) return notFound();
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  }
  const pagesHost = hostedPagesHost(env);
  if (pagesHost && !options.onPagesHost) {
    // Page files never render on the dashboard origin once a pages host exists.
    return new Response(null, { status: 308, headers: { Location: `https://${pagesHost}${url.pathname}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
  const [, kind, token, rest] = match as unknown as [string, "v" | "s", string, string | undefined];
  if (rest === undefined) {
    // Relative file references resolve against a trailing slash.
    return new Response(null, { status: 308, headers: { Location: `${url.pathname}/`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
  const path = requestedFile(rest);
  if (!path) return notFound();
  const resolved = await resolveToken(env, kind, token);
  if (!resolved) return notFound();
  const file = resolved.version.files.find((entry) => entry.path === path);
  if (!file) return notFound();
  const object = await hostedPagesBucket(env).get(hostedPageObjectKey(resolved.page.workspaceId, resolved.page.pageId, resolved.version.version, file.path));
  if (!object) return notFound();
  const headers = hostedPageFileHeaders({
    contentType: file.contentType,
    base: `${url.origin}/p/${kind}/${token}/`,
    frameAncestors: kind === "v" ? dashboardFrameAncestor(env, url, options.onPagesHost) : "'none'",
    size: file.size,
  });
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
}

function versionFromQuery(raw: string | null, page: { previewVersion: number | null; publishedVersion: number | null }): number | null {
  if (raw === null || raw === "" || raw === "preview") return page.previewVersion;
  if (raw === "published") return page.publishedVersion;
  return /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : null;
}

/** `/p/<pageId>/`: a signed-in member's entry point. Checks the session once, then hands off to a view token. */
export async function openHostedPage(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const match = ENTRY_PATH.exec(url.pathname);
  if (!match) return null;
  if (!hostedPagesEnabled(env)) return notFound();
  if (request.method !== "GET") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } });
  const userId = (await isAuthorizedRequest(request, env)) ? await resolveUserId(request, env) : null;
  if (!userId) {
    if ((request.headers.get("Accept") ?? "").includes("text/html")) {
      const next = encodeURIComponent(`/p/${match[1]}/`);
      return Response.redirect(new URL(`/?next=${next}`, url).toString(), 302);
    }
    return Response.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const page = await getHostedPage(env, match[1] ?? "");
  if (!page || !(await hostedPageAccess(env, page, userId)).view) return notFound();
  const version = versionFromQuery(url.searchParams.get("version"), page);
  if (version === null || !(await getHostedPageVersion(env, page.pageId, version))) return notFound();
  const token = await mintHostedPageViewToken(env, page, version, userId);
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${hostedPagesOrigin(env, request.url)}/p/v/${token}/`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** Everything a request to the separate pages host may reach: page files, nothing else. */
export async function servePagesHost(request: Request, env: Env): Promise<Response> {
  return (await serveHostedPageFile(request, env, { onPagesHost: true })) ?? notFound();
}

/** True when the request is addressed to the configured pages host. */
export function isPagesHostRequest(request: Request, env: Env): boolean {
  const host = hostedPagesHost(env);
  return host !== null && new URL(request.url).hostname.toLowerCase() === host;
}
