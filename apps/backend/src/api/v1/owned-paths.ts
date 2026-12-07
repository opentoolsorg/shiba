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
