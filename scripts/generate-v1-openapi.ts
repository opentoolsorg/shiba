#!/usr/bin/env node
/** Merge the hand-maintained legacy v1 spec with zod-generated mobile/OpenAI additions. */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type SpecObject = Record<string, unknown>;
type Operations = Record<string, SpecObject>;
type EffectOperations = Record<string, SpecObject & { security?: unknown[] }>;

interface OpenApiMergeInput<T> {
  paths?: Record<string, T>;
  components?: { schemas?: Record<string, SpecObject>; securitySchemes?: Record<string, SpecObject> };
}

const root = resolve(new URL("..", import.meta.url).pathname);
const specPath = resolve(root, "apps/backend/src/v1/openapi.json");
const sourcePath = resolve(root, "apps/backend/src/v1/openapi-mobile.ts");
const check = process.argv.includes("--check");

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti") as typeof import("jiti");
const jiti = createJiti(import.meta.url, { interopDefault: true });
const { v1MobileOpenApiAddition } = await jiti.import<{
  v1MobileOpenApiAddition: { paths: Record<string, Operations>; schemas: Record<string, SpecObject> };
}>(sourcePath);
const { v1EffectOpenApi } = await jiti.import<{ v1EffectOpenApi: OpenApiMergeInput<EffectOperations> }>(
  resolve(root, "apps/backend/src/api/v1/openapi.ts"),
);

const baseText = readFileSync(specPath, "utf8");
const base = JSON.parse(baseText) as OpenApiMergeInput<Operations>;
// Effect owns the operations its contract declares (relative to the `/api/v1` server URL). Everything a previous
// run generated is dropped first, so edited schemas update and removed endpoints disappear. A path may mix
// methods: legacy operations stay hand-written until their group moves to Effect.
const prefix = "/api/v1";
const marker = "effect-httpapi";
const isGenerated = (entry: SpecObject) => entry?.["x-generated-by"] === marker;
for (const [path, item] of Object.entries(base.paths ?? {})) {
  const kept = Object.fromEntries(Object.entries(item).filter(([, operation]) => !isGenerated(operation)));
  if (Object.keys(kept).length) base.paths![path] = kept; else delete base.paths![path];
}
if (base.components?.schemas) base.components.schemas = Object.fromEntries(Object.entries(base.components.schemas).filter(([, schema]) => !isGenerated(schema)));
// Effect emits `security: []` (anonymous) for operations it does not secure; here auth is the global
// bearer/cookie requirement enforced by handleV1, so drop the override and inherit it.
const withGlobalSecurity = (item: EffectOperations) => Object.fromEntries(Object.entries(item).map(([method, operation]) =>
  [method, { ...Object.fromEntries(Object.entries(operation).filter(([key]) => key !== "security" || operation.security!.length > 0)), "x-generated-by": marker }]));
const effectPaths = Object.fromEntries(Object.entries(v1EffectOpenApi.paths ?? {}).map(([path, item]) =>
  [path.startsWith(prefix) ? path.slice(prefix.length) : path, withGlobalSecurity(item)]));
const effectSchemas = Object.fromEntries(Object.entries(v1EffectOpenApi.components?.schemas ?? {}).map(([name, schema]) =>
  [name, { ...schema, "x-generated-by": marker }]));
const conflicts = [
  ...Object.entries(effectPaths).flatMap(([path, item]) => Object.keys(item)
    .filter((method) => base.paths?.[path]?.[method])
    .map((method) => `${method.toUpperCase()} ${path}`)),
  ...Object.keys(effectSchemas).filter((name) => name in (base.components?.schemas ?? {})),
];
if (conflicts.length) {
  console.error(`Declared by both the Effect contract and the hand-written spec: ${conflicts.join(", ")}. Remove the hand-written entry.`);
  process.exit(1);
}
base.paths = { ...(base.paths ?? {}), ...v1MobileOpenApiAddition.paths };
for (const [path, item] of Object.entries(effectPaths)) base.paths[path] = { ...(base.paths[path] ?? {}), ...item };
base.components = base.components ?? {};
base.components.schemas = { ...(base.components.schemas ?? {}), ...v1MobileOpenApiAddition.schemas, ...effectSchemas };
base.components.securitySchemes = {
  ...(base.components.securitySchemes ?? {}),
  cookieAuth: { type: "apiKey", in: "cookie", name: "better-auth.session_token", description: "Dashboard same-origin session; org API keys remain the machine-client contract." },
};
const generated = `${JSON.stringify(base, null, 2)}\n`;
if (check) {
  if (generated !== baseText) {
    console.error("apps/backend/src/v1/openapi.json is stale; run pnpm openapi:generate");
    process.exit(1);
  }
  console.log("openapi.json is up to date");
} else {
  writeFileSync(specPath, generated);
  console.log(`wrote ${specPath}`);
}
