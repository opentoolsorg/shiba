import { describe, expect, it } from "vitest";
import { externalMcpErrorMessage } from "./external-mcp-errors";

describe("externalMcpErrorMessage", () => {
  it("explains known gateway error codes instead of showing the raw code", () => {
    expect(externalMcpErrorMessage("schema_invalid", "x")).toMatch(/input schema/);
    expect(externalMcpErrorMessage("external_mcp_unavailable", "x")).toMatch(/could not be reached/);
  });

  it("keeps unknown codes and falls back when none is returned", () => {
    expect(externalMcpErrorMessage("something_else", "x")).toBe("something_else");
    expect(externalMcpErrorMessage(undefined, "Request failed (500)")).toBe("Request failed (500)");
  });
});
