import type { SpineEvent } from "@shiba/shared";
import { isDeviceActive } from "../device-auth.js";
import type { V1Context } from "./context.js";
import { readAllRuns } from "./runs.js";

const POLL_MS = 2_000;
// Device revocation is checked once at connect; long-lived streams re-check on this cadence.
const DEVICE_RECHECK_MS = 30_000;
const HEARTBEAT_MS = 15_000;
// Outbox kinds carry effect targets (channels, URLs); only resource events are public.
const PUBLIC_KIND = /^(run|approval)\./;
const KIND_STATUS: Record<string, string> = { "run.proposed": "waiting", "run.approved": "queued", "run.rejected": "rejected",
  "run.started": "running", "run.completed": "completed", "run.failed": "failed", "run.cancelled": "cancelled",
  "run.archived": "archived", "approval.requested": "pending" };

export interface Spine { events: SpineEvent[]; earliestSeq: number; latestSeq: number }
export interface Filters { projectId: string | null; threadId: string | null; runId: string | null; types: Set<string> | null }

export async function readSpine(ctx: Pick<V1Context, "forward">, since: number | null): Promise<Spine | Response> {
  const response = await ctx.forward("GET", since === null ? "/api/spine" : `/api/spine?since=${since}`);
  if (!response.ok) return response;
  return await response.json() as Spine;
}

// threads.ts publishes a thread's projectId as its repoUrl; events match it.
async function readProjects(ctx: Pick<V1Context, "forward">, into: Map<string, string>): Promise<Response | null> {
  const runs = await readAllRuns(ctx);
  if (runs instanceof Response) return runs;
  for (const run of runs) into.set(run.runId, run.repoUrl);
  return null;
}

export type PublicEvent = ReturnType<typeof publicEvent>;

function publicEvent(event: SpineEvent, projects: Map<string, string>) {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const status = typeof payload.result === "string" ? payload.result
    : typeof payload.status === "string" ? payload.status : KIND_STATUS[event.kind];
  const at = new Date(event.at).toISOString();
  const runId = event.runId ?? null;
  return { id: `evt_${event.seq}`, orgId: "self-hosted", projectId: runId === null ? null : projects.get(runId) ?? null,
    threadId: runId, runId, sequence: String(event.seq), type: event.kind,
    data: { id: event.runId ?? event.approvalId ?? event.commandId, ...(status ? { status } : {}) },
    occurredAt: at, publishedAt: at, cursor: String(event.seq) };
}

function matches(event: PublicEvent, filters: Filters) {
  return (filters.projectId === null || event.projectId === filters.projectId)
    && (filters.threadId === null || event.threadId === filters.threadId)
    && (filters.runId === null || event.runId === filters.runId)
    && (filters.types === null || filters.types.has(event.type));
}

// Pruned past the cursor: the seven-day contract maps to the spine's MAX_SPINE_EVENTS window.
export const expired = (spine: Spine, cursor: number | null) => cursor !== null && spine.earliestSeq > cursor + 1;
export const gone = () => Response.json({ ok: false, error: "cursor_expired" }, { status: 410 });

export async function project(ctx: Pick<V1Context, "forward">, spine: Spine, projects: Map<string, string>, filters: Filters) {
  const events = spine.events.filter((event) => PUBLIC_KIND.test(event.kind));
  if (events.some((event) => event.runId !== undefined && !projects.has(event.runId))) {
    const failed = await readProjects(ctx, projects);
    if (failed) return failed;
  }
  return events.map((event) => publicEvent(event, projects)).filter((event) => matches(event, filters));
}

export function eventFilters(params: URLSearchParams): Filters {
  const types = params.get("types");
  return { projectId: params.get("projectId"), threadId: params.get("threadId"), runId: params.get("runId"),
    types: types === null ? null : new Set(types.split(",").map((type) => type.trim()).filter(Boolean)) };
}

/** `limit` bounds a page; `cursor` (or Last-Event-ID on the stream) resumes after an event. */
export function eventPaging(params: URLSearchParams, lastEventId: string | null): { limit: number; start: number | null } | "invalid_limit" | "invalid_cursor" {
  const limitRaw = params.get("limit") ?? "100";
  if (!/^\d+$/.test(limitRaw) || Number(limitRaw) < 1 || Number(limitRaw) > 500) return "invalid_limit";
  const cursorRaw = lastEventId ?? params.get("cursor");
  if (cursorRaw !== null && !/^\d+$/.test(cursorRaw)) return "invalid_cursor";
  return { limit: Number(limitRaw), start: cursorRaw === null ? null : Number(cursorRaw) };
}

/** Only the SSE stream lives here; the JSON list and head routes are served by the Effect contract. */
export async function handleEvents(ctx: V1Context): Promise<Response | null> {
  if (ctx.url.pathname !== "/api/v1/events/stream") return null;
  if (ctx.request.method !== "GET") return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  const filters = eventFilters(ctx.url.searchParams);
  const paging = eventPaging(ctx.url.searchParams, ctx.request.headers.get("Last-Event-ID"));
  if (typeof paging === "string") return Response.json({ ok: false, error: paging }, { status: 400 });
  const { limit, start } = paging;
  const spine = await readSpine(ctx, start);
  if (spine instanceof Response) return spine;
  if (expired(spine, start)) return gone();
  const projects = new Map<string, string>();
  const events = await project(ctx, spine, projects, filters);
  if (events instanceof Response) return events;
  return sse(ctx, spine, events, start ?? 0, limit, projects, filters);
}

function sse(ctx: V1Context, first: Spine, initial: PublicEvent[], from: number, limit: number,
  projects: Map<string, string>, filters: Filters): Response {
  const encoder = new TextEncoder();
  let closed = false;
  let wake: (() => void) | undefined;
  const stop = () => { closed = true; wake?.(); };
  ctx.request.signal?.addEventListener("abort", stop);
  const loop = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    let cursor = from;
    let lastWrite = Date.now();
    let deviceCheckedAt = Date.now();
    let spine: Spine | Response = first;
    let batch: PublicEvent[] | Response = initial;
    try {
      while (!closed) {
        if (spine instanceof Response || batch instanceof Response) break;
        if (ctx.principal.device && Date.now() - deviceCheckedAt >= DEVICE_RECHECK_MS) {
          // A revoked or deleted device loses the stream; the client re-authenticates on resume.
          if (!(await isDeviceActive(ctx.env, ctx.principal.device.deviceId))) break;
          deviceCheckedAt = Date.now();
        }
        // Replay in limit-sized slices; the SSE id is the event cursor, so Last-Event-ID resumes exactly.
        const page = batch.slice(0, limit);
        for (const event of page) controller.enqueue(encoder.encode(`id: ${event.cursor}\ndata: ${JSON.stringify(event)}\n\n`));
        cursor = batch.length > limit ? Number(page.at(-1)!.cursor) : Math.max(cursor, spine.latestSeq);
        if (page.length > 0) lastWrite = Date.now();
        else if (Date.now() - lastWrite >= HEARTBEAT_MS) { controller.enqueue(encoder.encode(": heartbeat\n\n")); lastWrite = Date.now(); }
        if (batch.length <= limit) await new Promise<void>((resolve) => { const timer = setTimeout(resolve, POLL_MS); wake = () => { clearTimeout(timer); resolve(); }; });
        if (closed) break;
        // Each poll re-runs the signed forward, so a revoked session ends the stream.
        spine = await readSpine(ctx, cursor);
        if (spine instanceof Response || expired(spine, cursor)) break;
        batch = await project(ctx, spine, projects, filters);
      }
    } catch {
      // A thrown forward ends the stream; the client resumes with Last-Event-ID.
    } finally {
      ctx.request.signal?.removeEventListener("abort", stop);
      if (!closed) { closed = true; controller.close(); }
    }
  };
  const body = new ReadableStream<Uint8Array>({ start(controller) { void loop(controller); }, cancel: stop });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
}

/** Reads the spine from `start` and projects the events that pass the filters. */
export async function readEvents(ctx: Pick<V1Context, "forward">, start: number | null, filters: ReturnType<typeof eventFilters>): Promise<"expired" | Response | { spine: Spine; events: PublicEvent[] }> {
  const spine = await readSpine(ctx, start);
  if (spine instanceof Response) return spine;
  if (expired(spine, start)) return "expired";
  const events = await project(ctx, spine, new Map<string, string>(), filters);
  return events instanceof Response ? events : { spine, events };
}

/** One page. Nothing past the snapshot head matched, so a caller resumes from there rather than rescanning. */
export function eventPage({ spine, events }: { spine: Spine; events: PublicEvent[] }, start: number | null, limit: number) {
  const page = events.slice(0, limit);
  const last = page.at(-1);
  const hasMore = events.length > limit;
  return { events: page, hasMore, nextCursor: hasMore && last ? last.cursor : String(Math.max(start ?? 0, spine.latestSeq)) };
}
