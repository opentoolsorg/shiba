/**
 * Custom API operation shapes: normalize what an admin enters or an OpenAPI
 * import proposes into one reviewed form, and check tool arguments against it.
 *
 * The parameter convention is fixed so a person can read an operation and
 * know where every argument goes: a `{name}` placeholder in the path takes the
 * property of that name, a property called `body` is the JSON request body,
 * and every other property is a query parameter.
 */
import {
  CUSTOM_API_LIMITS,
  CUSTOM_API_OPERATION_KEY_RE,
  isCustomApiMethod,
  type CustomApiOperationInput,
} from "@shiba/shared";
import { InputError } from "./security.js";

const MAX_DEPTH = 6;
const MAX_PROPERTIES = 64;
const MAX_ENUM = 32;
const MAX_DESCRIPTION = 500;
const MAX_PROPERTY_DESCRIPTION = 300;
const PROPERTY_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]{0,63})\}/g;
const PATH_CHARS = /^\/[A-Za-z0-9\-._~/{}:@!$&'()*+,;=]*$/;
const SCALAR_TYPES = new Set(["string", "number", "integer", "boolean"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Placeholder names in a path template, in order. */
export function pathPlaceholders(pathTemplate: string): string[] {
  return [...pathTemplate.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "");
}

export function normalizePathTemplate(raw: unknown): string {
  if (typeof raw !== "string") throw new InputError("Each operation needs a path, e.g. /orders/{id}.");
  const path = raw.trim();
  if (!path || path.length > 512 || !PATH_CHARS.test(path)) {
    throw new InputError(`Path ${JSON.stringify(path)} must start with / and use plain URL path characters.`);
  }
  const segments = path.split("/");
  if (segments.slice(1).some((segment, index) => segment === "." || segment === ".." || (segment === "" && index < segments.length - 2))) {
    throw new InputError(`Path ${JSON.stringify(path)} must not contain empty or dot segments.`);
  }
  // Every brace must belong to a whole placeholder.
  if (path.replace(PLACEHOLDER, "").includes("{") || path.replace(PLACEHOLDER, "").includes("}")) {
    throw new InputError(`Path ${JSON.stringify(path)} has a malformed {placeholder}.`);
  }
  const names = pathPlaceholders(path);
  if (new Set(names).size !== names.length) throw new InputError(`Path ${JSON.stringify(path)} repeats a placeholder.`);
  return path;
}

/**
 * Reduce a JSON schema to the subset Shiba shows and checks: type, description,
 * string enum, items, properties and required. Unsupported keywords are dropped,
 * so a schema can only become looser, never carry instructions the checker ignores.
 */
export function simplifySchema(schema: unknown, depth = 0): Record<string, unknown> {
  if (!isRecord(schema) || depth > MAX_DEPTH) return {};
  const out: Record<string, unknown> = {};
  let type = schema.type;
  if (Array.isArray(type)) type = type.find((item) => item !== "null");
  if (typeof schema.description === "string" && schema.description.trim()) {
    out.description = schema.description.trim().slice(0, MAX_PROPERTY_DESCRIPTION);
  }
  if (Array.isArray(schema.enum)) {
    const values = schema.enum.filter((value): value is string | number => typeof value === "string" || typeof value === "number").slice(0, MAX_ENUM);
    if (values.length) out.enum = values;
  }
  if (typeof type === "string" && SCALAR_TYPES.has(type)) {
    out.type = type;
    return out;
  }
  if (type === "array") {
    out.type = "array";
    if (isRecord(schema.items)) out.items = simplifySchema(schema.items, depth + 1);
    return out;
  }
  if (type === "object" || isRecord(schema.properties)) {
    out.type = "object";
    if (isRecord(schema.properties)) {
      const properties: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(schema.properties).slice(0, MAX_PROPERTIES)) {
        if (PROPERTY_NAME.test(name)) properties[name] = simplifySchema(value, depth + 1);
      }
      out.properties = properties;
      if (Array.isArray(schema.required)) {
        const required = schema.required.filter((name): name is string => typeof name === "string" && Object.hasOwn(properties, name));
        if (required.length) out.required = [...new Set(required)];
      }
    }
    return out;
  }
  return out;
}

/** Normalize one operation; throws InputError with an admin-readable reason. */
export function normalizeOperationInput(raw: unknown): CustomApiOperationInput {
  if (!isRecord(raw)) throw new InputError("Each operation must be an object.");
  const key = typeof raw.key === "string" ? raw.key.trim() : "";
  if (!CUSTOM_API_OPERATION_KEY_RE.test(key)) {
    throw new InputError(`Operation key ${JSON.stringify(key)} must be lower snake case, up to 40 characters, starting with a letter.`);
  }
  const method = typeof raw.method === "string" ? raw.method.trim().toUpperCase() : "";
  if (!isCustomApiMethod(method)) throw new InputError(`Operation ${key} needs a method: GET, POST, PUT, PATCH or DELETE.`);
  const pathTemplate = normalizePathTemplate(raw.pathTemplate);
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, MAX_DESCRIPTION) : "";
  const given = raw.paramsSchema === undefined ? { type: "object", properties: {} } : raw.paramsSchema;
  if (!isRecord(given)) throw new InputError(`Operation ${key} parameters must be a JSON-schema object.`);
  const simplified = simplifySchema({ ...given, type: "object" });
  const properties = { ...(simplified.properties as Record<string, unknown> | undefined ?? {}) };
  const required = new Set(Array.isArray(simplified.required) ? simplified.required as string[] : []);
  for (const name of pathPlaceholders(pathTemplate)) {
    const existing = properties[name];
    if (isRecord(existing) && existing.type !== undefined && !SCALAR_TYPES.has(String(existing.type))) {
      throw new InputError(`Path parameter ${name} in ${key} must be a string, number or boolean.`);
    }
    properties[name] = isRecord(existing) && existing.type ? existing : { ...(isRecord(existing) ? existing : {}), type: "string" };
    required.add(name);
  }
  if (Object.hasOwn(properties, "body")) {
    if (method === "GET") throw new InputError(`GET operation ${key} cannot take a request body.`);
    if (pathPlaceholders(pathTemplate).includes("body")) throw new InputError(`Operation ${key} cannot use "body" as a path parameter.`);
  }
  for (const [name, schema] of Object.entries(properties)) {
    if (name === "body" || pathPlaceholders(pathTemplate).includes(name)) continue;
    const type = isRecord(schema) ? schema.type : undefined;
    const itemType = isRecord(schema) && isRecord(schema.items) ? schema.items.type : undefined;
    if (type === "object" || (type === "array" && itemType !== undefined && !SCALAR_TYPES.has(String(itemType)))) {
      throw new InputError(`Query parameter ${name} in ${key} must be a scalar or a list of scalars. Put structured input under "body".`);
    }
  }
  const paramsSchema: Record<string, unknown> = {
    type: "object",
    properties,
    ...(required.size ? { required: [...required].sort() } : {}),
    additionalProperties: false,
  };
  if (new TextEncoder().encode(JSON.stringify(paramsSchema)).byteLength > CUSTOM_API_LIMITS.maxSchemaBytes) {
    throw new InputError(`Operation ${key} parameters are too large to review.`);
  }
  return { key, method, pathTemplate, description, paramsSchema };
}

export function normalizeOperationList(raw: unknown): CustomApiOperationInput[] {
  if (!Array.isArray(raw)) throw new InputError("operations must be a list.");
  if (raw.length > CUSTOM_API_LIMITS.maxOperations) {
    throw new InputError(`An API can have at most ${CUSTOM_API_LIMITS.maxOperations} operations.`);
  }
  const operations = raw.map(normalizeOperationInput);
  if (new Set(operations.map((operation) => operation.key)).size !== operations.length) {
    throw new InputError("Operation keys must be unique within an API.");
  }
  return operations;
}

function typeMatches(type: unknown, value: unknown): boolean {
  switch (type) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isSafeInteger(value);
    case "boolean": return typeof value === "boolean";
    case "array": return Array.isArray(value);
    case "object": return isRecord(value);
    default: return true;
  }
}

/**
 * Check arguments against a normalized schema. Returns the first problem as a
 * short message, or null. The top level rejects unknown properties so an
 * argument cannot become an unreviewed query parameter.
 */
export function checkArguments(schema: Record<string, unknown>, value: unknown, path = "arguments", depth = 0, strict = true): string | null {
  if (depth > MAX_DEPTH + 1) return `${path} is nested too deeply.`;
  if (!typeMatches(schema.type, value)) return `${path} must be ${String(schema.type)}.`;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value as string | number)) return `${path} must be one of ${schema.enum.join(", ")}.`;
  if (schema.type === "array" && Array.isArray(value) && isRecord(schema.items)) {
    if (value.length > 100) return `${path} has more than 100 items.`;
    for (const [index, item] of value.entries()) {
      const problem = checkArguments(schema.items, item, `${path}[${index}]`, depth + 1, false);
      if (problem) return problem;
    }
  }
  if (isRecord(value) && isRecord(schema.properties)) {
    const properties = schema.properties;
    for (const name of Array.isArray(schema.required) ? schema.required as string[] : []) {
      if (!Object.hasOwn(value, name)) return `${path}.${name} is required.`;
    }
    for (const [name, item] of Object.entries(value)) {
      const property = properties[name];
      if (!isRecord(property)) {
        if (strict) return `${path}.${name} is not a parameter of this operation.`;
        continue;
      }
      const problem = checkArguments(property, item, `${path}.${name}`, depth + 1, false);
      if (problem) return problem;
    }
  }
  return null;
}
