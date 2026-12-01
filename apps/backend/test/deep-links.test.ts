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

describe("native-link association contracts", () => {
  it("serves explicitly empty reserved association documents before native app ids exist", async () => {
    const {
      emptyAndroidAssetLinks,
      emptyAppleAppSiteAssociation,
      androidAssetLinksSchema,
      appleAppSiteAssociationSchema,
    } = await import("@shiba/shared");
    expect(appleAppSiteAssociationSchema.parse(emptyAppleAppSiteAssociation())).toEqual({
      applinks: { apps: [], details: [] },
    });
    expect(androidAssetLinksSchema.parse(emptyAndroidAssetLinks())).toEqual([]);
  });

  it("strips credentials and non-origin components from generated universal links", async () => {
    expect(
      shibaUniversalLink("https://user:pass@shiba.example/base?q=1#x", "computers", "c1"),
    ).toBe("https://shiba.example/links/computers/c1");
  });
});
