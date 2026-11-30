import { z } from "zod";

/** Reserved deep-link shapes for future native clients. They carry identifiers, never credentials. */

export const shibaDeepLinkEntitySchema = z.enum(["approvals", "threads", "computers"]);
export type ShibaDeepLinkEntity = z.infer<typeof shibaDeepLinkEntitySchema>;

const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((value) => !value.includes("/") && !value.includes("\\"), "id must be one path segment");

export function shibaSchemeLink(entity: ShibaDeepLinkEntity, id: string): string {
  const parsed = idSchema.parse(id);
  return `shiba://${entity}/${encodeURIComponent(parsed)}`;
}

export function shibaUniversalLink(
  origin: string,
  entity: ShibaDeepLinkEntity,
  id: string,
): string {
  const base = new URL(origin);
  if (
    base.protocol !== "https:" &&
    base.hostname !== "localhost" &&
    base.hostname !== "127.0.0.1"
  ) {
    throw new Error("Universal links require an HTTPS origin outside loopback development.");
  }
  const parsed = idSchema.parse(id);
  return new URL(`/links/${entity}/${encodeURIComponent(parsed)}`, base).toString();
}

export function shibaPairingSchemeLink(code: string): string {
  const parsed = z.string().trim().min(8).max(64).parse(code);
  return `shiba://pair?code=${encodeURIComponent(parsed)}`;
}

export function shibaPairingUniversalLink(origin: string, code: string): string {
  const base = new URL(origin);
  const url = new URL("/links/pair", base);
  url.searchParams.set("code", z.string().trim().min(8).max(64).parse(code));
  return url.toString();
}

export function parseShibaSchemeLink(
  value: string,
): { entity: ShibaDeepLinkEntity; id: string } | { pairCode: string } | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "shiba:") return null;
  if (url.host === "pair") {
    const code = url.searchParams.get("code") ?? "";
    return code.length >= 8 && code.length <= 64 ? { pairCode: code } : null;
  }
  const entity = shibaDeepLinkEntitySchema.safeParse(url.host);
  const raw = url.pathname.replace(/^\//, "");
  if (!entity.success || !raw) return null;
  try {
    return { entity: entity.data, id: idSchema.parse(decodeURIComponent(raw)) };
  } catch {
    return null;
  }
}

export function parseShibaUniversalLink(
  value: string,
): { entity: ShibaDeepLinkEntity; id: string } | { pairCode: string } | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1")
    return null;
  if (url.pathname === "/links/pair") {
    const code = url.searchParams.get("code") ?? "";
    return code.length >= 8 && code.length <= 64 ? { pairCode: code } : null;
  }
  const match = url.pathname.match(/^\/links\/(approvals|threads|computers)\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      entity: match[1] as ShibaDeepLinkEntity,
      id: idSchema.parse(decodeURIComponent(match[2] ?? "")),
    };
  } catch {
    return null;
  }
}
