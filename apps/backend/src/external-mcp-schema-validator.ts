import type { jsonSchemaValidator } from "@modelcontextprotocol/sdk/validation";

const REGEX_KEYWORDS = new Set(["pattern", "patternProperties"]);
const NAMED_MAPS = new Set(["properties", "$defs", "definitions", "dependentSchemas"]);
const DATA_KEYWORDS = new Set(["enum", "const", "default", "examples"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(stripSchema);
  if (!isRecord(schema)) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (REGEX_KEYWORDS.has(key)) continue;
    if (DATA_KEYWORDS.has(key)) out[key] = value;
    else if (NAMED_MAPS.has(key) && isRecord(value)) out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, stripSchema(child)]));
    else out[key] = stripSchema(value);
  }
  return out;
}

/**
 * A remote server controls its output schema. A server-supplied regex runs as a native RegExp
 * inside the Worker, so a catastrophic pattern would burn its CPU budget. Regex keywords are
 * dropped before compilation; every other constraint is still enforced.
 */
export function regexFreeSchemaValidator(inner: jsonSchemaValidator): jsonSchemaValidator {
  return { getValidator: (schema) => inner.getValidator(stripSchema(schema) as typeof schema) };
}
