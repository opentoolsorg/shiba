/**
 * Shared route helpers for the per-surface handler modules: a JSON object
 * body or a 400; the list limit clamp every read surface shares.
 */
import { InputError, isRecord } from "./security.js";

export const MAX_LIST_LIMIT = 200;

export function clampedLimit(raw: string | null, fallback: number): number {
  const parsed = raw === null ? NaN : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_LIST_LIMIT) : fallback;
}

export function methodNotAllowed(): Response {
  return Response.json({ error: "Method not allowed." }, { status: 405 });
}

export function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

export function notFound(what = "Not found."): Response {
  return Response.json({ error: what }, { status: 404 });
}

/** The answer when an extension store refuses a change. */
export function mutationFailure(result: { ok: false; reason: string }): Response {
  const status = result.reason === "not_found" ? 404 : result.reason === "forbidden" ? 403 : 409;
  return Response.json({ ok: false, error: result.reason }, { status });
}

/** Cookie-authenticated writes need explicit same-origin intent, including native renderers. */
export function hasSameOriginIntent(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin &&
    request.headers.get("sec-fetch-site") !== "cross-site";
}

/** Same contract as the DO `jsonBody` — a JSON object or a 400. */
export async function jsonObjectBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new InputError("Request body is not valid JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new InputError("Request body must be a JSON object.");
  }
  return body as Record<string, unknown>;
}

/** The JSON object in the body, or null, so the route can pick its own error. */
export async function parseJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new InputError(`${field} must be a non-empty string.`);
  }
  return value;
}

/** Path segment decode — a malformed %escape is a 400, not a 500. */
export function pathParam(raw: string | undefined): string {
  try {
    return decodeURIComponent(raw ?? "");
  } catch {
    throw new InputError("Path parameter is not valid percent-encoding.");
  }
}

/** Decodes a record id from a path segment; null when it could not be one id. */
export function decodePathId(raw: string): string | null {
  try {
    const id = decodeURIComponent(raw);
    return id && id.length <= 160 && !/[\\/]/.test(id) && !id.includes("\0") ? id : null;
  } catch {
    return null;
  }
}
