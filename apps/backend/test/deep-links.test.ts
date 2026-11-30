import {
  parseShibaSchemeLink,
  parseShibaUniversalLink,
  shibaSchemeLink,
  shibaUniversalLink,
} from "@shiba/shared";
import { describe, expect, it } from "vitest";

describe("reserved deep links", () => {
  it("round-trips credential-free shiba and universal links", () => {
    const scheme = shibaSchemeLink("approvals", "approval 1");
    expect(scheme).toBe("shiba://approvals/approval%201");
    expect(parseShibaSchemeLink(scheme)).toEqual({ entity: "approvals", id: "approval 1" });
    expect(() => shibaUniversalLink("https://shiba.example", "threads", "thread/unsafe")).toThrow();
    expect(
      parseShibaUniversalLink("https://shiba.example/links/threads/thread%2Funsafe"),
    ).toBeNull();
    expect(
      parseShibaUniversalLink(shibaUniversalLink("https://shiba.example", "threads", "thread-1")),
    ).toEqual({ entity: "threads", id: "thread-1" });
  });
});
