import { describe, expect, it } from "vitest";
import { draftedConfig, hireInstructions, suggestRole } from "./employee-hire";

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
  it("puts the person's words first, then the general rules and no text for work in a repository", () => {
    const text = hireInstructions("  I check the stock and order from suppliers.  ");
    expect(text.split("\n")[1]).toBe("I check the stock and order from suppliers.");
    expect(text).toContain("Never invent facts");
    expect(text).not.toMatch(/repository|runbook/);
  });
});

describe("draftedConfig", () => {
  it("keeps the example messages for the empty chat, and at most three", () => {
    const draft = { name: "Mina", title: "", instructions: "Draft replies.", roleTemplateId: null };
    expect(draftedConfig({ ...draft, examples: ["a", "b", "c", "d"] }).starterMessages).toEqual(["a", "b", "c"]);
    expect(draftedConfig({ ...draft, examples: [] })).not.toHaveProperty("starterMessages");
  });
});
