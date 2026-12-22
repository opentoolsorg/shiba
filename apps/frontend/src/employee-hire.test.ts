import { describe, expect, it } from "vitest";
import { hireInstructions, suggestRole } from "./employee-hire";

describe("suggestRole", () => {
  it.each([
    ["I follow up with leads after calls", "sales"],
    ["Writing our newsletter and social media posts", "marketing"],
    ["Answering customer tickets", "support"],
    ["Scheduling and checking the inventory", "operations"],
    ["Sending invoices and chasing PAYMENTS", "finance"],
    ["Screening candidates for interviews", "hr"],
    ["Fixing bugs before we deploy", "engineering"],
  ])("reads %s as %s", (answer, role) => expect(suggestRole(answer)).toBe(role));

  it("matches whole words only, and gives no role when no word points to one", () => {
    // "leadership" holds "lead", and "address" holds "ad".
    for (const answer of ["", "Leadership", "Updating an address", "Many small things"]) expect(suggestRole(answer)).toBe("");
  });

  it("takes the role with the most words, and the first one when two are equal", () => {
    expect(suggestRole("Customer refunds, complaints and one invoice")).toBe("support");
    expect(suggestRole("One quote and one invoice")).toBe("sales");
  });
});

describe("hireInstructions", () => {
  it("puts the person's words first, then the rules of the role or the general ones", () => {
    const sales = hireInstructions("  Follow up with leads.  ", "sales");
    expect(sales.split("\n")[1]).toBe("Follow up with leads.");
    expect(sales).toContain("Do not invent contacts");
    expect(hireInstructions("Weekly report", "")).toContain("Never invent facts");
  });
});
