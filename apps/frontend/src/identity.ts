import { dropEarlyReads } from "./early-reads";
import { takeWhoamiBootstrap } from "./whoami-bootstrap";

export type IdentityIssue = "signin" | "unconfigured" | "unreachable" | "error";

/** Static dashboard tests set this. The browser never does, so first paint waits for /api/whoami. */
export function testAgentName(): string | null {
  const name = (globalThis as { __shibaTestAgent?: unknown }).__shibaTestAgent;
  return typeof name === "string" && name !== "" ? name : null;
}
export type AuthMode = "better-auth" | "access" | "none";

type IdentityResult =
  | { agent: string; auth?: AuthMode; teamMember?: boolean }
  | { issue: IdentityIssue; message: string; auth?: AuthMode };

export async function fetchIdentity(attempt = 0): Promise<IdentityResult> {
  const early = attempt === 0 ? takeWhoamiBootstrap() : null;
  if (!early) dropEarlyReads();
  let res: Response;
  try {
    // manual: Cloudflare Access answers an expired session with a cross-origin
    // login redirect, which would otherwise surface as an opaque CORS failure.
    res = await (early ??
      fetch("/api/whoami", {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      }));
  } catch {
    if (attempt < 1) return fetchIdentity(attempt + 1);
    return { issue: "unreachable", message: "Network error reaching /api/whoami." };
  }
  if (res.type === "opaqueredirect") {
    return { issue: "signin", message: "Sign-in required.", auth: "access" };
  }
  if (res.status === 401) {
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as { code?: unknown } | null;
    if (body?.code === "access_not_configured") {
      return { issue: "unconfigured", message: "Cloudflare Access is not configured." };
    }
    return body?.code === "better_auth"
      ? { issue: "signin", message: "Sign-in required.", auth: "better-auth" }
      : { issue: "signin", message: "Sign-in required." };
  }
  // Non-JSON means something other than the Worker answered (static host, dev proxy).
  const body = (await res.json().catch(() => null)) as {
    agent?: unknown;
    auth?: unknown;
    teamMember?: unknown;
  } | null;
  if (
    body === null ||
    res.status === 404 ||
    res.status === 502 ||
    res.status === 503 ||
    res.status === 504
  ) {
    if (attempt < 1) return fetchIdentity(attempt + 1);
    return { issue: "unreachable", message: `GET /api/whoami returned ${res.status}.` };
  }
  if (!res.ok) return { issue: "error", message: `GET /api/whoami failed with ${res.status}.` };
  const auth: AuthMode | undefined =
    body.auth === "better-auth" || body.auth === "access" || body.auth === "none"
      ? body.auth
      : undefined;
  return typeof body.agent === "string" && body.agent !== ""
    ? { agent: body.agent, auth, teamMember: body.teamMember === true }
    : { issue: "error", message: "The server did not return an agent identity." };
}
