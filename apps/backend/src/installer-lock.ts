/**
 * First-install Worker: every route is closed while the operator creates the
 * Access application and machine-caller bypasses. It re-exports the production
 * Durable Object and workflow classes so the locked upload carries the same
 * migration history as the real entrypoint.
 */
export * from "./index.js";

const HEADERS = {
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
  "x-shiba-bootstrap-lock": "1",
} as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/internal/health") {
      return json({ ok: true });
    }
    return json({ error: "Shiba deployment bootstrap is locked while access control is created." }, 403);
  },
  async queue(): Promise<void> {
    throw new Error("Shiba deployment bootstrap is locked; queued work is preserved for retry after the open deploy.");
  },
  async scheduled(): Promise<void> {},
  async email(): Promise<void> {},
};
