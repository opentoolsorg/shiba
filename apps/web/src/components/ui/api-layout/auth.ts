import type { ApiAuthView, ApiFieldView } from "@cloudflare/nimbus-docs/api";

/** Who holds each credential of the Shiba API, in plain words. Any other scheme keeps its own name. */
const CALLERS: Record<string, { name: string; text: string }> = {
  bearerAuth: { name: "API key or paired device", text: "Send the key or the device token as a Bearer token." },
  cookieAuth: { name: "Signed-in person", text: "The dashboard sends the session cookie by itself, from the same address." },
  streamTicket: { name: "Stream ticket", text: "A ticket for one thread that works for 60 seconds. Put it in the address." },
};
/** Paths that an organization API key can reach today (`bearerSafePath` in apps/backend/src/v1-routes.ts). Others answer 501 to it. */
const KEY_PATHS = /^\/(capabilities|model-providers|models|chat\/completions|(org-agents|employees|extensions\/skills)(\/.*)?)$/;

function authTypeLabel(a: ApiAuthView): string {
  if (a.type === "http") {
    // `ApiAuthView` doesn't carry the HTTP sub-scheme (basic vs bearer), and a
    // bearer token needn't declare a format — so only claim Bearer when a
    // `bearerFormat` proves it; otherwise stay generic rather than mislabel.
    return a.bearerFormat ? `HTTP Bearer (${a.bearerFormat})` : "HTTP";
  }
  if (a.type === "apiKey") return `API key${a.in ? ` in ${a.in}` : ""}`;
  if (a.type === "oauth2") return "OAuth 2.0";
  if (a.type === "openIdConnect") return "OpenID Connect";
  if (a.type === "mutualTLS") return "Mutual TLS";
  return a.type ?? a.scheme;
}

function authExample(a: ApiAuthView): string | null {
  if (!a.headerName) return null;
  const prefix = a.type === "http" && a.bearerFormat ? "Bearer " : "";
  return `${a.headerName}: ${prefix}<token>`;
}

// OpenAPI restricts scheme keys to [A-Za-z0-9._-]; belt-and-braces for a
// non-conformant spec.
const authAnchor = (scheme: string): string =>
  `auth-${scheme.replace(/[^A-Za-z0-9._-]/g, "-")}`;

interface AuthAgg {
  view: ApiAuthView;
  scopes: Set<string>;
  required: boolean;
}

const escapeHtml = (value: string): string => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const code = (value: string): string => `<code>${escapeHtml(value)}</code>`;

function toField(agg: AuthAgg, path?: string): ApiFieldView {
  const a = agg.view;
  const noKey = a.scheme === "bearerAuth" && path !== undefined && !KEY_PATHS.test(path);
  const caller = noKey
    ? { name: "Paired device", text: "Send the device token as a Bearer token. An organization API key gets <code>501</code> here for now." }
    : CALLERS[a.scheme];
  const scopes = [...agg.scopes];
  const example = authExample(a);
  const parts = [
    caller?.text ?? "",
    example ? code(example) : "",
    scopes.length > 0 ? `Scopes: ${scopes.map(code).join(", ")}` : "",
  ].filter(Boolean);
  return {
    coordinate: `auth:${a.scheme}`,
    name: caller?.name ?? a.scheme,
    type: authTypeLabel(a),
    required: agg.required,
    anchor: authAnchor(a.scheme),
    children: [],
    childCount: 0,
    truncated: false,
    descriptionHtml: parts.length > 0 ? (caller ? parts.join(" ") : parts.join(" · ")) : undefined,
  };
}

// Every distinct scheme across the alternatives as one field list. `auth` is
// `ApiAuthView[][]` (outer OR, inner AND): a scheme is `required` only when it
// appears in EVERY alternative, and scopes are unioned. First-seen order.
export function authFields(auth: ApiAuthView[][], path?: string): ApiFieldView[] {
  const order: string[] = [];
  const byScheme = new Map<string, AuthAgg>();
  for (const alt of auth) {
    for (const a of alt) {
      let agg = byScheme.get(a.scheme);
      if (!agg) {
        agg = { view: a, scopes: new Set(), required: true };
        byScheme.set(a.scheme, agg);
        order.push(a.scheme);
      }
      for (const s of a.scopes) agg.scopes.add(s);
    }
  }
  for (const [scheme, agg] of byScheme) {
    agg.required = auth.every((alt) => alt.some((a) => a.scheme === scheme));
  }
  return order.map((s) => toField(byScheme.get(s)!, path));
}
