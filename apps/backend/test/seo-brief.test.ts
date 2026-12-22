import { describe, expect, it, vi } from "vitest";
import type { JobPrompt } from "../src/jobs/job-model.js";
import type { PageFacts } from "../src/jobs/seo/page-reader.js";
import { pageChecks, runSeoBrief, type Search } from "../src/jobs/seo/seo-brief.js";

const page: PageFacts = {
  url: "https://shop.test/coat", title: "Clean a wool coat", description: "Brush it, then air it.", canonical: "https://www.shop.test/coat/", noindex: false, cut: false,
  headings: [{ level: 1, text: "Clean a wool coat" }], text: "Clean your wool coats with a soft brush. It takes 20 minutes.",
  words: 240, images: 1, imagesWithoutAlt: 0, dataTypes: ["Article"],
};
const input = { url: page.url, phrase: "how to clean a wool coat" };
const answer = {
  question: "How do I clean a wool coat at home?", title: "How to clean a wool coat at home", description: "Brush, spot clean and air a wool coat.",
  outline: [{ heading: "Brush first", points: ["Keep the 20 minutes.", "Wash it at 30 degrees."] }],
  missing: [{ text: "How to remove a stain", result: 2 }, { text: "When to use a cleaner", result: 9 }],
  links: [{ page: 1, why: "It sells the brush." }, { page: 4, why: "No such page." }, { page: 1, why: "Again." }],
};
const row = (title: string, url: string) => ({ title, url, snippet: `About ${title}` });
const search = vi.fn<Search>(async ({ domains }) => ({
  ok: true,
  results: domains
    ? [row("This page", "https://www.shop.test/coat"), row("Brushes", "https://shop.test/brushes")]
    : [row("Wool guide", "https://wool.test/guide"), row("Stains", "https://stains.test/")],
}));
const says = (value: unknown = answer) => vi.fn(async (_prompt: JobPrompt) => JSON.stringify(value));

describe("SEO brief job", () => {
  it("writes a brief, links only to pages that the search found and lists unsupported lines", async () => {
    const model = says();
    const result = await runSeoBrief(input, { page, search, model, workspaceGuidance: "Voice: calm." });
    expect(result).toMatchObject({
      kind: "seo_brief", phrase: input.phrase, page: { url: page.url, words: 240 },
      results: [{ title: "Wool guide", url: "https://wool.test/guide" }, { title: "Stains", url: "https://stains.test/" }],
      missing: [{ text: "How to remove a stain", source: { title: "Stains", url: "https://stains.test/" } }, { text: "When to use a cleaner", source: null }],
      links: [{ title: "Brushes", url: "https://shop.test/brushes", why: "It sells the brush." }],
      toCheck: ["Wash it at 30 degrees."],
    });
    expect(search.mock.calls.map(([query]) => query)).toEqual([{ query: input.phrase }, { query: input.phrase, domains: ["shop.test"] }]);
    const prompt = model.mock.calls[0]![0];
    expect(prompt.system).toContain("Voice: calm.");
    expect(prompt.user).toContain("It takes 20 minutes.");
    expect(prompt.user).not.toContain("This page");
  });

  it("uses only the page when there is no search or the search fails", async () => {
    const none = await runSeoBrief(input, { page, search: null, model: says(), workspaceGuidance: "" });
    expect(none).toMatchObject({ results: [], links: [], notes: ["Web search is not set up on this deployment, so this brief uses only the page."] });
    const down = await runSeoBrief(input, { page, search: async () => ({ ok: false, error: "Tavily search failed (500)." }), model: says(), workspaceGuidance: "" });
    expect(down.notes).toEqual([
      "The web search did not answer, so this brief does not compare the page with others.",
      "The search of this site did not answer, so there are no links to add.",
    ]);
  });

  it("writes a brief for a new page, and stops when the search has nothing for it", async () => {
    const model = says();
    const fresh = await runSeoBrief({ ...input, url: "" }, { page: null, search, model, workspaceGuidance: "" });
    expect(fresh).toMatchObject({ page: null, links: [] });
    model.mockClear();
    await expect(runSeoBrief({ ...input, url: "" }, { page: null, search: async () => ({ ok: true, results: [] }), model, workspaceGuidance: "" })).rejects.toThrow("found nothing");
    expect(model).not.toHaveBeenCalled();
  });

  it("keeps a brief that has a few bad items, and lists a small number that no source has", async () => {
    const result = await runSeoBrief(input, {
      page, search, workspaceGuidance: "",
      model: says({
        ...answer, title: "x".repeat(70), missing: ["How to dry it", { text: "How to remove a stain", result: "2" }], links: null,
        outline: [{ heading: "Care", points: "It has a warranty of 2 years." }, { heading: "Store it", points: ["", "Use a bag."] }, {}],
      }),
    });
    expect(result).toMatchObject({
      outline: [{ heading: "Care", points: ["It has a warranty of 2 years."] }, { heading: "Store it", points: ["Use a bag."] }],
      missing: [{ text: "How to dry it", source: null }, { source: { title: "Stains" } }], links: [],
      toCheck: ["It has a warranty of 2 years."],
    });
    expect(result.notes).toContain("The new title has 70 characters. Search results often cut a title after about 60.");
  });

  it("refuses an answer that is not a brief", async () => {
    await expect(runSeoBrief(input, { page, search, model: says({ question: "?" }), workspaceGuidance: "" })).rejects.toThrow("could not be read");
  });
});

describe("SEO page checks", () => {
  const states = (change: Partial<PageFacts>, phrase = input.phrase) =>
    Object.fromEntries(pageChecks({ ...page, ...change }, phrase).map((check) => [check.name, check]));

  it("finds nothing to fix on a good page", () => {
    expect(Object.values(states({})).map((check) => check.state)).toEqual(Array(8).fill("fine"));
  });

  it("finds what is wrong, with the reason", () => {
    const found = states({
      noindex: true, title: null, description: "x".repeat(200), headings: [], words: 12, images: 3, imagesWithoutAlt: 2, dataTypes: [], text: "A soft brush.",
    });
    expect(Object.fromEntries(Object.entries(found).map(([name, check]) => [name, check.state]))).toEqual({
      "Shown in search": "fix", Title: "fix", Description: "look", "Main heading": "fix", "Search phrase": "look", Text: "look", Pictures: "look", "Structured data": "look",
    });
    expect(found["Search phrase"]!.detail).toBe("Words that are not there. In the title: clean, wool, coat. In the main heading: clean, wool, coat. In the text: clean, wool, coat.");
    const only = states({ title: "Best apple", headings: [{ level: 1, text: "Best tax apps" }], text: "best tax app" }, "what is the best tax app");
    expect(only["Search phrase"]!.detail).toBe("Words that are not there. In the title: tax, app.");
    expect(states({ title: "ऊनी कोट", headings: [{ level: 1, text: "ऊनी कोट" }], text: "ऊनी कोट" }, "ऊनी कोट")["Search phrase"]!.state).toBe("fine");
    expect(states({ canonical: "https://shop.test/other" })["Shown in search"]!.state).toBe("look");
  });
});
