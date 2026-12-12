/**
 * A small OpenAPI 3 (JSON) reader for custom API import. It proposes
 * operations for an admin to review; it never stores or enables anything.
 *
 * Supported: servers[0].url (with variable defaults), path and operation
 * parameters in path or query, JSON request bodies, local `#/...` $refs and
 * allOf of objects. Anything else (header or cookie parameters that are
 * required, non-JSON bodies, remote refs) skips that operation with a reason.
 */
import {
  CUSTOM_API_LIMITS,
  type CustomApiImportResult,
  type CustomApiMethod,
  type CustomApiOperationInput,
} from "@shiba/shared";
import { normalizeOperationInput, simplifySchema } from "./custom-api-schema.js";
import { InputError } from "./security.js";

const METHODS: readonly CustomApiMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const MAX_REF_DEPTH = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

class Resolver {
  private readonly root: Record<string, unknown>;
  constructor(root: Record<string, unknown>) {
    this.root = root;
  }

  /** Follow local refs only; a remote or circular ref resolves to null. */
  deref(value: unknown, seen: Set<string> = new Set()): unknown {
    if (!isRecord(value) || typeof value.$ref !== "string") return value;
    const ref = value.$ref;
    if (!ref.startsWith("#/") || seen.has(ref) || seen.size >= MAX_REF_DEPTH) return null;
    let current: unknown = this.root;
    for (const raw of ref.slice(2).split("/")) {
      const part = raw.replaceAll("~1", "/").replaceAll("~0", "~");
      if (!isRecord(current) || !Object.hasOwn(current, part)) return null;
      current = current[part];
    }
    return this.deref(current, new Set([...seen, ref]));
  }

  /** Inline refs and merge allOf so the schema simplifier sees plain objects. */
  schema(value: unknown, depth = 0, seen: Set<string> = new Set()): unknown {
    if (depth > 8) return {};
    if (isRecord(value) && typeof value.$ref === "string") {
      if (seen.has(value.$ref)) return {};
      return this.schema(this.deref(value), depth + 1, new Set([...seen, value.$ref]));
    }
    if (!isRecord(value)) return value;
    if (Array.isArray(value.allOf)) {
      const merged: Record<string, unknown> = { type: "object", properties: {}, required: [] as string[] };
      for (const part of value.allOf) {
        const resolved = this.schema(part, depth + 1, seen);
        if (!isRecord(resolved)) continue;
        if (isRecord(resolved.properties)) Object.assign(merged.properties as Record<string, unknown>, resolved.properties);
        if (Array.isArray(resolved.required)) (merged.required as string[]).push(...resolved.required.filter((name): name is string => typeof name === "string"));
      }
      if (typeof value.description === "string") merged.description = value.description;
      return merged;
    }
    const out: Record<string, unknown> = { ...value };
    if (isRecord(value.properties)) {
      out.properties = Object.fromEntries(Object.entries(value.properties).map(([name, item]) => [name, this.schema(item, depth + 1, seen)]));
    }
    if (value.items !== undefined) out.items = this.schema(value.items, depth + 1, seen);
    return out;
  }
}

function serverUrl(document: Record<string, unknown>): string | undefined {
  const server = Array.isArray(document.servers) ? document.servers[0] : undefined;
  if (!isRecord(server) || typeof server.url !== "string") return undefined;
  let url = server.url;
  if (isRecord(server.variables)) {
    for (const [name, variable] of Object.entries(server.variables)) {
      if (isRecord(variable) && typeof variable.default === "string") url = url.replaceAll(`{${name}}`, variable.default);
    }
  }
  // Relative servers depend on where the document was served from; the admin enters the base URL instead.
  return /^https:\/\//i.test(url) && !url.includes("{") ? url.replace(/\/+$/, "") : undefined;
}

/** operationId → lower snake key, e.g. listOrders → list_orders. */
export function operationKey(operationId: unknown, method: string, path: string): string {
  const source = typeof operationId === "string" && operationId.trim()
    ? operationId.trim()
    : `${method}_${path.replace(/\{([^}]+)\}/g, "by_$1")}`;
  let key = source
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(key)) key = `op_${key}`;
  return key.slice(0, 40).replace(/_+$/, "") || "op";
}

function uniqueKey(key: string, used: Set<string>): string {
  if (!used.has(key)) return key;
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `_${index}`;
    const candidate = `${key.slice(0, 40 - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return key;
}

function mergeParameters(resolver: Resolver, shared: unknown, own: unknown): Record<string, unknown>[] {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const list of [shared, own]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const parameter = resolver.deref(item);
      if (isRecord(parameter) && typeof parameter.name === "string" && typeof parameter.in === "string") {
        byKey.set(`${parameter.in}:${parameter.name}`, parameter);
      }
    }
  }
  return [...byKey.values()];
}

function operationFrom(
  resolver: Resolver, method: CustomApiMethod, path: string, pathItem: Record<string, unknown>, operation: Record<string, unknown>,
): Omit<CustomApiOperationInput, "key"> | string {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const parameter of mergeParameters(resolver, pathItem.parameters, operation.parameters)) {
    const name = parameter.name as string;
    if (parameter.in === "header" || parameter.in === "cookie") {
      if (parameter.required === true) return `needs a required ${parameter.in} parameter (${name})`;
      continue;
    }
    if (parameter.in !== "path" && parameter.in !== "query") continue;
    if (name === "body") return "has a parameter named body, which is reserved for the request body";
    const schema = simplifySchema(resolver.schema(parameter.schema));
    if (typeof parameter.description === "string" && !schema.description) schema.description = parameter.description.slice(0, 300);
    properties[name] = schema;
    if (parameter.in === "path" || parameter.required === true) required.push(name);
  }
  const requestBody = resolver.deref(operation.requestBody);
  if (isRecord(requestBody)) {
    const content = isRecord(requestBody.content) ? requestBody.content : {};
    const jsonType = Object.keys(content).find((type) => /^application\/(?:[\w.+-]+\+)?json\b/i.test(type));
    const media = jsonType ? content[jsonType] : undefined;
    if (isRecord(media)) {
      properties.body = simplifySchema(resolver.schema(media.schema ?? {}));
      if (requestBody.required === true) required.push("body");
    } else if (requestBody.required === true) {
      return "needs a non-JSON request body";
    }
  }
  const summary = typeof operation.summary === "string" ? operation.summary.trim() : "";
  const detail = typeof operation.description === "string" ? operation.description.trim() : "";
  return {
    method,
    pathTemplate: path,
    description: [summary, detail].filter(Boolean).join(" — ").slice(0, 500),
    paramsSchema: { type: "object", properties, ...(required.length ? { required } : {}) },
  };
}

/** Parse an OpenAPI 3 JSON document into proposed operations. */
export function importOpenApiDocument(raw: unknown): CustomApiImportResult {
  let document: unknown = raw;
  if (typeof raw === "string") {
    if (new TextEncoder().encode(raw).byteLength > CUSTOM_API_LIMITS.maxImportBytes) {
      throw new InputError("The OpenAPI document is larger than 512 KB.");
    }
    try { document = JSON.parse(raw); } catch { throw new InputError("The OpenAPI document is not valid JSON. Export it as JSON and try again."); }
  }
  if (!isRecord(document) || typeof document.openapi !== "string" || !document.openapi.startsWith("3.")) {
    throw new InputError("Only OpenAPI 3 documents are supported (the document needs \"openapi\": \"3.x\").");
  }
  if (!isRecord(document.paths)) throw new InputError("The OpenAPI document has no paths.");
  const resolver = new Resolver(document);
  const operations: CustomApiOperationInput[] = [];
  const skipped: CustomApiImportResult["skipped"] = [];
  const used = new Set<string>();
  for (const path of Object.keys(document.paths).sort()) {
    const pathItem = resolver.deref(document.paths[path]);
    if (!isRecord(pathItem)) continue;
    for (const method of METHODS) {
      const operation = pathItem[method.toLowerCase()];
      if (!isRecord(operation)) continue;
      if (operations.length >= CUSTOM_API_LIMITS.maxOperations) {
        skipped.push({ method, path, reason: `the import keeps the first ${CUSTOM_API_LIMITS.maxOperations} operations` });
        continue;
      }
      const proposed = operationFrom(resolver, method, path, pathItem, operation);
      if (typeof proposed === "string") {
        skipped.push({ method, path, reason: proposed });
        continue;
      }
      const key = uniqueKey(operationKey(operation.operationId, method, path), used);
      try {
        const normalized = normalizeOperationInput({ ...proposed, key });
        used.add(key);
        operations.push(normalized);
      } catch (error) {
        skipped.push({ method, path, reason: error instanceof Error ? error.message : "unsupported operation" });
      }
    }
  }
  const info = isRecord(document.info) ? document.info : {};
  const baseUrl = serverUrl(document);
  return {
    ...(baseUrl ? { baseUrl } : {}),
    ...(typeof info.title === "string" && info.title.trim() ? { title: info.title.trim().slice(0, 80) } : {}),
    operations,
    skipped,
  };
}
