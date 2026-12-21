#!/usr/bin/env node
/** Merge the hand-maintained legacy v1 spec with zod-generated mobile/OpenAI additions, then add the words and examples. */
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

// The words and examples for every operation live in one file, whoever owns the operation's schema.
// They never change a schema: an entry for a parameter or an answer that the spec lacks stops the run.
interface Words { description?: string; example?: unknown }
interface OperationWords {
  operationId?: string; summary?: string; description?: string; tags?: string[];
  parameters?: (Words & { name: string; in: string })[]; requestBody?: Words; responses?: Record<string, Words>;
}
type Node = SpecObject & { content?: Record<string, SpecObject>; name?: string; in?: string };
const words = JSON.parse(readFileSync(resolve(root, "apps/backend/src/v1/openapi-words.json"), "utf8")) as {
  info: SpecObject; tags: SpecObject[]; paths: Record<string, Record<string, OperationWords>>;
};
const spec = base as typeof base & { info: SpecObject; tags: SpecObject[] };
const follow = (node: Node): Node => {
  let at: Node = node;
  while (typeof at.$ref === "string") at = at.$ref.slice(2).split("/").reduce<unknown>((value, key) => (value as SpecObject)[key], spec) as Node;
  return at;
};
const say = (node: Node, { description, example }: Words) => {
  if (description) node.description = description;
  const [type, media] = Object.entries(node.content ?? {}).find(([name]) => name === "application/json") ?? Object.entries(node.content ?? {})[0] ?? [];
  if (example === undefined || !type || !media || (type.startsWith("text/event") && typeof example !== "string")) return;
  delete media.examples;
  media.example = example;
};
Object.assign(spec.info, words.info);
spec.tags = words.tags;
const lost: string[] = [];
for (const [path, item] of Object.entries(words.paths)) for (const [method, entry] of Object.entries(item)) {
  const operation = spec.paths?.[path]?.[method] as (SpecObject & { parameters?: Node[]; requestBody?: Node; responses?: Record<string, Node> }) | undefined;
  if (!operation) { lost.push(`${method} ${path}`); continue; }
  operation.operationId ??= entry.operationId;
  operation.tags ??= entry.tags;
  if (entry.summary) operation.summary = entry.summary;
  if (entry.description) operation.description = entry.description;
  for (const { name, in: place, description, example } of entry.parameters ?? []) {
    const parameter = operation.parameters?.map(follow).find((one) => one.name === name && one.in === place);
    if (!parameter) { lost.push(`${method} ${path} parameter ${name}`); continue; }
    if (description) parameter.description = description;
    if (example !== undefined) parameter.example = example;
  }
  if (entry.requestBody && operation.requestBody) say(follow(operation.requestBody), entry.requestBody);
  for (const [status, answer] of Object.entries(entry.responses ?? {})) {
    const known = operation.responses?.[status];
    if (!known) { lost.push(`${method} ${path} answer ${status}`); continue; }
    // A shared answer is copied, so that each operation can have its own words.
    say(operation.responses![status] = structuredClone(follow(known)), answer);
  }
}
if (lost.length) {
  console.error(`openapi-words.json describes things the spec does not have: ${lost.join(", ")}`);
  process.exit(1);
}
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
