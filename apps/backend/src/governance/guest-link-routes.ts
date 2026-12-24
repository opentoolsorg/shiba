import type { GuestLinkContent } from "@shiba/shared";
import { boundedBody } from "../bounded-body.js";
import type { Env } from "../env.js";
import { attachmentResponse } from "../files/attachment-response.js";
import { readStoredFile } from "../files/files-store.js";
import { filesBucket } from "../knowledge/knowledge-ingestion.js";
import { requireJsonContentType, requireSameOriginBrowserMutation } from "../request-auth.js";
import { openGuestLink } from "./guests-store.js";

const BODY_LIMIT = 1024;
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } });
const LINK_ENDED = "This link does not work any more. Ask the person who sent it for a new one.";

async function readToken(request: Request): Promise<string> {
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(await boundedBody(request.body, BODY_LIMIT)));
    const token = (body as { token?: unknown } | null)?.token;
    return typeof token === "string" ? token : "";
  } catch {
    return "";
  }
}

/** Open to everybody who holds a guest link. The token comes in the body, so no address or log has it. */
export async function handleGuestLink(request: Request, env: Env): Promise<Response | null> {
  const action = /^\/api\/guest\/(open|file)$/.exec(new URL(request.url).pathname)?.[1];
  if (!action || request.method !== "POST") return null;
  const denied = requireSameOriginBrowserMutation(request) ?? requireJsonContentType(request);
  if (denied) return denied;
  const limited = await env.AUTH_RATE_LIMIT?.limit({ key: `guest-link:${request.headers.get("CF-Connecting-IP") ?? "unknown"}` });
  if (limited?.success === false) return json({ error: "Too many requests. Try again in a minute." }, 429);

  const opened = await openGuestLink(env, await readToken(request));
  if (!opened) return json({ error: LINK_ENDED }, 404);
  const { item, ...from } = opened;
  if (action === "open" && item.kind === "file") {
    return json({ kind: "file", name: item.name, size: item.size, ...from } satisfies GuestLinkContent);
  }
  if (action === "open" && item.kind === "note") {
    const note = await filesBucket(env).get(item.r2Key);
    return note ? json({ kind: "note", name: item.name, markdown: await note.text(), ...from } satisfies GuestLinkContent) : json({ error: LINK_ENDED }, 404);
  }
  const file = item.kind === "file" ? await readStoredFile(env, item.id) : null;
  return file ? attachmentResponse(file.body, item.name, "application/octet-stream") : json({ error: LINK_ENDED }, 404);
}
