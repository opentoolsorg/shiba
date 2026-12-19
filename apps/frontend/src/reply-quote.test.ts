import { describe, expect, it } from "vitest";
import { quoteForReply, REPLY_QUOTE_MAX_LENGTH } from "./reply-quote";

describe("quoteForReply", () => {
  it("quotes each line and leaves room to type after it", () => {
    expect(quoteForReply("First line\n\nSecond line", "")).toBe(
      "> First line\n>\n> Second line\n\n",
    );
  });

  it("keeps the existing draft after the quote", () => {
    expect(quoteForReply("Ship it", "  Why Friday? ")).toBe("> Ship it\n\nWhy Friday?");
  });

  it("cuts a long reply to a marked excerpt", () => {
    const quoted = quoteForReply("a".repeat(REPLY_QUOTE_MAX_LENGTH + 50), "");
    expect(quoted).toBe(`> ${"a".repeat(REPLY_QUOTE_MAX_LENGTH)}…\n\n`);
  });

  it("leaves the draft alone for an empty reply", () => {
    expect(quoteForReply("   ", "draft")).toBe("draft");
  });
});
