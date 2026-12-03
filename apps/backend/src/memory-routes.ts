/**
 * `/api/memory/*` — owner-scoped source library plus compatibility reads for
 * legacy facts/sessions. Legacy rows have no owner column, so only an exact
 * owner-to-agent name match is exposed; ambiguous global data is never merged.
 */
import type { Env } from "./env.js";
import {
  MEMORY_REGISTRY_NAME,
  memoryRegistryStub,
  memoryStub,
  ownerMemoryStub,
} from "./memory-do.js";
import { readMemoryUpload } from "./owner-memory-ingestion.js";
import { memoryWikiIndex, projectMemoryWiki, type MemoryWikiFactRow } from "./memory-wiki.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { hasSameOriginIntent, methodNotAllowed } from "./route-utils.js";
import { InputError } from "./security.js";

const MEMORY_DO_BASE = "https://internal/internal/memory";
const WIKI_MEMORY_LIMIT = 500;

async function readWikiRows(env: Env, legacyAgent: string): Promise<Response | { facts: MemoryWikiFactRow[]; sessions: import("@shiba/shared").SessionRecord[] }> {
  const query = new URLSearchParams({ agent: legacyAgent, limit: String(WIKI_MEMORY_LIMIT) });
  const registry = memoryRegistryStub(env);
  const [factsResponse, sessionsResponse] = await Promise.all([
    registry.fetch(`${MEMORY_DO_BASE}/facts?${query.toString()}`),
    registry.fetch(`${MEMORY_DO_BASE}/sessions?${query.toString()}`),
  ]);
  if (!factsResponse.ok || !sessionsResponse.ok) {
    return Response.json({ error: "Memory wiki source rows are unavailable." }, { status: 502 });
  }
  const factsBody = await factsResponse.json().catch(() => ({})) as { facts?: unknown };
  const sessionsBody = await sessionsResponse.json().catch(() => ({})) as { sessions?: unknown };
  const facts = (Array.isArray(factsBody.facts) ? factsBody.facts : [])
    .filter((fact): fact is MemoryWikiFactRow => typeof fact === "object" && fact !== null)
    .filter((fact) => fact.agent === legacyAgent);
  const sessions = (Array.isArray(sessionsBody.sessions) ? sessionsBody.sessions : [])
    .filter((session): session is import("@shiba/shared").SessionRecord => typeof session === "object" && session !== null)
    .filter((session) => session.agent === legacyAgent);
  return { facts, sessions };
}

function decodePathSegment(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
/** A pasted brief is small; bound it before the body is buffered. */
const MAX_CONTEXT_IMPORT_BYTES = 64_000;

export async function handleMemory(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;
  const factId = /^\/api\/memory\/facts\/([^/]+)$/.exec(pathname)?.[1];
  const ownerSources = /^\/api\/memory\/sources(?:\/[^/]+)?$/.test(pathname);
  const ownerDownload = /^\/api\/memory\/sources\/[^/]+\/download$/.test(pathname);
  const ownerProjects = /^\/api\/memory\/projects(?:\/[^/]+)?$/.test(pathname);
  const ownerRecall = pathname === "/api/memory/recall";
  const wikiIndex = pathname === "/api/memory/wiki";
  const wikiSubject = /^\/api\/memory\/wiki\/subjects\/([^/]+)$/.exec(pathname)?.[1];
  const wikiDay = /^\/api\/memory\/wiki\/daily\/([^/]+)$/.exec(pathname)?.[1];
  const wiki = wikiIndex || wikiSubject !== undefined || wikiDay !== undefined;
  if (
    pathname !== "/api/memory/facts" &&
    pathname !== "/api/memory/sessions" &&
    factId === undefined &&
    !ownerSources &&
    !ownerProjects &&
    !ownerRecall &&
    !ownerDownload &&
    !wiki
  ) {
    return null;
  }
  if (!(await isAuthorizedRequest(request, env))) {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }
  if (["POST", "PATCH", "DELETE"].includes(request.method) && !hasSameOriginIntent(request)) {
    return Response.json({ error: "Same-origin request required." }, { status: 403 });
  }
  if (env.Memory === undefined) {
    return Response.json({ error: "Memory is not provisioned yet." }, { status: 503 });
  }
  if (ownerSources || ownerProjects || ownerRecall || ownerDownload) {
    const userId = await resolveUserId(request, env);
    // The route has already passed its own auth check. A loopback-only
    // development session has no account identity, so it receives a
    // deliberately local partition that cannot collide with real accounts.
    const owner = userId ?? "local-development-owner";
    const stub = await ownerMemoryStub(env, owner);
    // Scope is derived exclusively from the verified dashboard identity;
    // never relay caller-supplied owner/workspace query params to the DO.
    const downloadQuery = new URLSearchParams();
    if (ownerDownload)
      for (const value of url.searchParams.getAll("version"))
        downloadQuery.append("version", value);
    const target = `https://internal${pathname.replace("/api/memory", "/internal/memory")}${ownerRecall ? url.search : ownerDownload ? `?${downloadQuery}` : ""}`;
    const init: RequestInit = { method: request.method };
    const contentType = request.headers.get("content-type");
    if (contentType !== null) init.headers = { "Content-Type": contentType };
    if (pathname === "/api/memory/sources/upload" && request.method === "POST") {
      try {
        const upload = await readMemoryUpload(request);
        init.body = upload.bytes as Uint8Array<ArrayBuffer>;
        init.headers = { "Content-Type": upload.mediaType, "X-Source-Filename": upload.filename };
      } catch (error) {
        if (error instanceof InputError)
          return Response.json({ error: error.message }, { status: 400 });
        throw error;
      }
    } else if (request.method === "POST" || request.method === "PATCH") {
      // Bound at the edge: a JSON source or imported brief is small, and the
      // DO's own byte check only sees the body after it has been buffered.
      // Only the import path is capped here: a notes or JSON source write keeps
      // the DO's own 40,000-byte check, which counts characters, not bytes.
      if (pathname === "/api/memory/sources/import") {
        const declared = request.headers.get("content-length");
        if (
          declared !== null &&
          /^\d+$/.test(declared) &&
          Number(declared) > MAX_CONTEXT_IMPORT_BYTES
        ) {
          return Response.json(
            { error: "This request is too large. Imported context must be at most 40000 bytes." },
            { status: 413 },
          );
        }
        init.body = await request.text();
        if (init.body.length > MAX_CONTEXT_IMPORT_BYTES) {
          return Response.json(
            { error: "This request is too large. Imported context must be at most 40000 bytes." },
            { status: 413 },
          );
        }
      } else {
        init.body = await request.text();
      }
    }
    const response = await stub.fetch(target, init);
    if (!ownerDownload) return response;
    const privateResponse = new Response(response.body, response);
    privateResponse.headers.set("Cache-Control", "private, no-store");
    privateResponse.headers.set("X-Content-Type-Options", "nosniff");
    return privateResponse;
  }
  // Legacy Memory facts and session records have only an agent name, not an
  // owner key. Treat exact identity-name matches as the only established
  // ownership relation. The loopback-only development session uses its one
  // local `default` agent partition; it never expands to the global registry.
  const userId = await resolveUserId(request, env);
  const legacyAgent = userId ?? "default";
  if (wiki && request.method !== "GET") return methodNotAllowed();
  if (legacyAgent === MEMORY_REGISTRY_NAME) {
    return Response.json(
      { error: "No owner-scoped legacy memory partition exists." },
      { status: 404 },
    );
  }
  if (wiki) {
    const rows = await readWikiRows(env, legacyAgent);
    if (rows instanceof Response) return rows;
    const projection = projectMemoryWiki(rows.facts, rows.sessions);
    if (wikiIndex) return Response.json(memoryWikiIndex(projection));
    if (wikiSubject !== undefined) {
      const id = decodePathSegment(wikiSubject);
      const subject = projection.subjects.find((item) => item.id === id);
      return subject
        ? Response.json({ generatedAt: projection.generatedAt, subject })
        : Response.json({ error: "Memory wiki subject not found." }, { status: 404 });
    }
    const date = decodePathSegment(wikiDay ?? "");
    if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json({ error: "Memory wiki day not found." }, { status: 404 });
    }
    const day = projection.days.find((item) => item.date === date);
    return day
      ? Response.json({ generatedAt: projection.generatedAt, day })
      : Response.json({ error: "Memory wiki day not found." }, { status: 404 });
  }
  if (factId !== undefined) {
    if (request.method !== "PATCH" && request.method !== "DELETE") return methodNotAllowed();
    // `pathname` is still percent-encoded — forward the segment verbatim:
    // the DO decodes once, so re-encoding here double-encodes caller ids
    // that legitimately contain escapable characters (`bank` allows them).
    return memoryStub(env, legacyAgent).fetch(`${MEMORY_DO_BASE}/facts/${factId}`, {
      method: request.method,
      headers: { "Content-Type": "application/json" },
      body: request.method === "PATCH" ? await request.text() : undefined,
    });
  }
  if (pathname === "/api/memory/facts" && request.method === "POST") {
    return memoryStub(env, legacyAgent).fetch(`${MEMORY_DO_BASE}/facts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await request.text(),
    });
  }
  if (request.method !== "GET") return methodNotAllowed();
  const stub = memoryRegistryStub(env);
  const query = new URLSearchParams();
  query.set("agent", legacyAgent);
  for (const key of ["limit"] as const) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== "") {
      query.set(key, value);
    }
  }
  if (pathname === "/api/memory/sessions") {
    return stub.fetch(`${MEMORY_DO_BASE}/sessions?${query.toString()}`);
  }
  // ?q= switches the route from a plain fact listing to recall (T9 contract:
  // hits ranked by score); the Memory DO mirrors mailbox's /emails/search.
  const q = url.searchParams.get("q")?.trim() ?? "";
  const path = q === "" ? `${MEMORY_DO_BASE}/facts` : `${MEMORY_DO_BASE}/facts/search`;
  if (q !== "") {
    query.set("q", q);
  }
  return stub.fetch(`${path}?${query.toString()}`);
}
