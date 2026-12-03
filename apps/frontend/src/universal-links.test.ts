import { describe, expect, it } from "vitest";
import { universalLinkTarget } from "./universal-links";

describe("universal link continuation", () => {
  it("maps entity links into authenticated dashboard surfaces", () => {
    const thread = "123e4567-e89b-42d3-a456-426614174000";
    expect(universalLinkTarget(`/links/threads/${thread}`)).toBe(`/threads/?session=${thread}`);
    expect(universalLinkTarget("/links/approvals/approval-1")).toBe("/work/?view=board&task=approval-1&taskKind=approval&tab=approval");
    expect(universalLinkTarget("/links/approvals/pr-publish%3Arun-1")).toBe("/work/?view=board&task=pr-publish%3Arun-1&taskKind=approval&tab=approval");
    expect(universalLinkTarget("/links/computers/machine-1")).toBe("/settings/?tab=remote");
  });

  it("fails closed for malformed ids and unknown paths", () => {
    expect(universalLinkTarget("/links/threads/bad%2Fid")).toBeNull();
    expect(universalLinkTarget("/links/unknown/x")).toBeNull();
    expect(universalLinkTarget("/app/")).toBeNull();
  });
});
