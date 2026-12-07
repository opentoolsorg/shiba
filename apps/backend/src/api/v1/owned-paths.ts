import { OpenApi } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";

const toMatcher = (template: string) =>
  new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}$`);

const owned = Object.entries(OpenApi.fromApi(ShibaApiV1).paths).map(([template, item]) => ({
  matcher: toMatcher(template),
  methods: new Set(Object.keys(item ?? {}).map((method) => method.toUpperCase())),
}));

/** Whether Effect serves this path, and which methods it declares there. */
export function ownedV1Path(pathname: string): { methods: ReadonlySet<string> } | null {
  return owned.find((entry) => entry.matcher.test(pathname)) ?? null;
}

/** The `error` code a malformed percent-encoded path answers with; legacy groups named it after the id they decode. */
const INVALID_ENCODING: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/v1\/threads\/[^/]+\/pr\/review\/findings\//, "invalid_id"],
  [/^\/api\/v1\/threads\//, "invalid_thread"],
  [/^\/api\/v1\/source-control\/github\/repositories\//, "invalid_repository"],
];

export function invalidEncodingError(pathname: string): string {
  return INVALID_ENCODING.find(([pattern]) => pattern.test(pathname))?.[1] ?? "invalid_operation";
}
