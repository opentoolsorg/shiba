import type { V1Context } from "./context.js";

export async function handleOpenApi(ctx: V1Context): Promise<Response | null> {
  if (ctx.url.pathname !== "/api/v1/openapi.json") return null;
  if (ctx.request.method !== "GET") {
    return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  }
  const { default: openApi } = await import("./openapi.json", { with: { type: "json" } });
  return Response.json(openApi, { headers: { "cache-control": "no-store" } });
}
