import { PAGES_ORIGIN } from "./waitlist.js";

/** The forms of the website. Its static host cannot forward them, so the browser posts straight to this Worker. */
const PATHS = new Set(["/api/waitlist", "/api/access-requests"]);
const CORS = { "Access-Control-Allow-Origin": PAGES_ORIGIN, Vary: "Origin" };

export function isWebsiteForm(request: Request): boolean {
  return PATHS.has(new URL(request.url).pathname) && request.headers.get("Origin") === PAGES_ORIGIN;
}

/** The browser asks this before it posts JSON from another origin. No cookie is allowed. */
export function websitePreflight(): Response {
  return new Response(null, { status: 204, headers: { ...CORS,
    "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
}

/** Lets the website read the answer, so the form can say what went wrong. */
export function withWebsiteCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
