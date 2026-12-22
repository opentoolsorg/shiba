import type { ContentDraftInput } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import { linesToCheck, runContentDraft } from "../src/jobs/content-draft.js";
import type { JobPrompt } from "../src/jobs/job-model.js";

const input: ContentDraftInput = {
  format: "social_post",
  brief: "We moved Acme's checkout in 14 days. Orders rose 9%. Lee said \"the team was calm the whole way\". Link: https://agency.test/acme",
  examples: "Last year we helped Birch grow by 40%.",
};
const says = (answer: unknown) => vi.fn(async (_prompt: JobPrompt) => JSON.stringify(answer));

describe("content draft job", () => {
  it("writes in the company voice and lists the lines that the brief does not support", async () => {
    const model = says({
      title: "A calm move",
      body: "We moved Acme's checkout in 14 days.\n\nOrders rose 9%. Birch grew by 40%.\n\n“The team was calm the whole way,” Lee said.\n\nRead it at https://agency.test/acme.",
    });
    const result = await runContentDraft(input, model, "Brand voice: short and dry.");
    expect(result).toMatchObject({ kind: "content_draft", format: "social_post", title: "A calm move" });
    // The 40% is only in an example, and an example is not a source of facts.
    expect(result.toCheck).toEqual(["Birch grew by 40%."]);
    expect(model.mock.calls[0]![0].system).toContain("Brand voice: short and dry.");
    expect(model.mock.calls[0]![0].user).toContain("Last year we helped Birch");
  });

  it("finds a new link and a new quote, and ignores list numbers", () => {
    const draft = "1. Start small.\n2. Keep going.\n\nSee https://other.test/page.\n\n\"We would do it again tomorrow\", says Lee.";
    expect(linesToCheck(draft, input.brief)).toEqual(["See https://other.test/page.", "\"We would do it again tomorrow\", says Lee."]);
  });

  it("finds a new quote of two sentences and a link that is only like the one in the brief", () => {
    const quote = "\u201cThe launch was a huge success. Customers loved every moment.\u201d said Lee.";
    expect(linesToCheck(quote, "Lee announced the launch.")).toEqual(["\u201cThe launch was a huge success.", "Customers loved every moment.\u201d said Lee."]);
    const brief = "See https://agency.test/Acme-private, please.";
    expect(linesToCheck("Read https://agency.test/Acme now.\nRead https://agency.test/acme-private now.\nRead https://agency.test/Acme-private.", brief)).toEqual([
      "Read https://agency.test/Acme now.",
      "Read https://agency.test/acme-private now.",
    ]);
  });

  it("fails in plain words when the answer has no text", async () => {
    await expect(runContentDraft(input, says({ title: "Only a title" }), "")).rejects.toThrow("Start the job again");
  });
});
