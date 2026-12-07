import { OpenApi } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";

const toMatcher = (template: string) =>
  new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}$`);

const owned = Object.entries(OpenApi.fromApi(ShibaApiV1).paths).map(([template, item]) => ({
  matcher: toMatcher(template),
  methods: new Set(Object.keys(item ?? {}).map((method) => method.toUpperCase())),
}));

/** Methods on an Effect-owned path that the legacy dispatcher still serves. */
const legacyMethodsByPath: ReadonlyArray<{ matcher: RegExp; methods: ReadonlySet<string> }> = [
  { matcher: /^\/api\/v1\/threads\/[^/]+$/, methods: new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]) },
  { matcher: /^\/api\/v1\/threads\/[^/]+\/messages$/, methods: new Set(["POST"]) },
];

/** Whether Effect serves this path, which methods it declares there, and which fall through to the legacy handlers. */
export function ownedV1Path(pathname: string): { methods: ReadonlySet<string>; legacyMethods: ReadonlySet<string> } | null {
  const entry = owned.find((candidate) => candidate.matcher.test(pathname));
  if (!entry) return null;
  return { methods: entry.methods, legacyMethods: legacyMethodsByPath.find((legacy) => legacy.matcher.test(pathname))?.methods ?? new Set() };
}
