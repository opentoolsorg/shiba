import { describe, expect, it } from "vitest";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { regexFreeSchemaValidator } from "../src/external-mcp-schema-validator.js";

const validator = regexFreeSchemaValidator(new CfWorkerJsonSchemaValidator());

describe("regexFreeSchemaValidator", () => {
  it("does not run a catastrophic server-supplied pattern", () => {
    const check = validator.getValidator({ type: "object", properties: { slug: { type: "string", pattern: "^(a+)+$" } } });
    const started = performance.now();
    const result = check({ slug: `${"a".repeat(34)}b` });
    expect(performance.now() - started).toBeLessThan(500);
    expect(result.valid).toBe(true);
  });

  it("still enforces every other constraint, including under named properties", () => {
    const check = validator.getValidator({
      type: "object",
      properties: { pattern: { type: "string", maxLength: 3, pattern: "^(a+)+$" }, count: { type: "integer", minimum: 1 } },
      required: ["pattern"],
      patternProperties: { "^(x+)+$": { type: "string" } },
      additionalProperties: false,
    });
    expect(check({ pattern: "abc", count: 2 }).valid).toBe(true);
    expect(check({ pattern: "abcd" }).valid).toBe(false);
    expect(check({ pattern: "a", count: 0 }).valid).toBe(false);
    expect(check({ count: 1 }).valid).toBe(false);
  });
});
