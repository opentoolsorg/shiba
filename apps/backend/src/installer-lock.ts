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

/** A queue gives a job at least three tries, so a job survives 30 minutes of locked phases. */
const LOCKED_QUEUE_RETRY_SECONDS = 10 * 60;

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
  /** A new install has no consumer yet. An existing one keeps its consumers while it is locked. */
  async queue(batch: MessageBatch): Promise<void> {
    batch.retryAll({ delaySeconds: LOCKED_QUEUE_RETRY_SECONDS });
  },
  async scheduled(): Promise<void> {},
  async email(): Promise<void> {},
};
