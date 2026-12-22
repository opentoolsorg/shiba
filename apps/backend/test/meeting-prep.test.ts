import type { CallFollowupResult, MeetingPrepInput } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import { JobError, type JobPrompt } from "../src/jobs/job-model.js";
import { runMeetingPrep } from "../src/jobs/meeting-prep.js";
import { pageFacts } from "../src/jobs/seo/page-reader.js";
import type { WebSearchInput, WebSearchResponse } from "../src/tools/web-search.js";

const input: MeetingPrepInput = {
  invite: "Harbour Coffee: menu site review\nTuesday 10:00\nAsha Rao, Tom Lee",
  notes:
    "May 3. Asha asked for a lower price on hosting. We said we would send two options by May 10.",
  callJobId: "",
  company: "Harbour Coffee",
  website: "https://harbour.test/about",
};
const call: CallFollowupResult = {
  kind: "call_followup",
  recap: "The menu site goes live in June.",
  decisions: [{ text: "Drop the old menu", quote: null }],
  openQuestions: ["Who signs off the photos?"],
  promises: [
    {
      text: "Send the final photos",
      owner: "Tom",
      due: "Friday",
      quote: "Tom: You will have the final photos on Friday.",
    },
  ],
  email: { subject: "x", body: "y" },
};
const page = {
  ...pageFacts(
    "<title>About Harbour</title><main>Harbour Coffee has 12 shops. Mina Shah runs the kitchens.</main>",
    input.website,
  ),
  cut: false,
};
const answer = {
  purpose: "You review the menu site.",
  people: [
    { name: "Asha Rao", about: "Asked for a lower price." },
    "Tom Lee",
    { name: "Mina Shah", about: "Runs the kitchens." },
    { name: "Jon Invented", about: "CEO" },
  ],
  history: [
    { text: "Asha asked for a lower price.", quote: "Asha asked for a lower price on hosting." },
  ],
  open: [
    {
      text: "Send two hosting options",
      owner: "you",
      due: "May 10",
      quote: "we would send two options by May 10",
    },
    {
      text: "Send the final photos",
      owner: "Tom",
      due: "Friday",
      quote: "You will have the final photos",
    },
    { text: "Agree the budget of 900", quote: "The budget is not agreed yet." },
  ],
  company: [
    { text: "It has 12 shops.", source: 1 },
    { text: "It won an award in 2026.", source: "2" },
    { text: "It has no source.", source: 7 },
  ],
  questions: [
    "Which hosting option fits?",
    "Are the photos ready?",
    "Who signs off?",
    "A fourth one?",
  ],
};
const says = (value: unknown = answer) =>
  vi.fn(async (_prompt: JobPrompt) => JSON.stringify(value));
const search = vi.fn(
  async (_input: WebSearchInput): Promise<WebSearchResponse> => ({
    ok: true,
    results: [
      {
        title: "Coffee awards 2026",
        url: "https://news.test/awards",
        snippet: "Harbour Coffee won.",
      },
    ],
  }),
);

describe("meeting prep job", () => {
  it("proves each point with a line, keeps only known names and gives each company fact its page", async () => {
    const model = says();
    const result = await runMeetingPrep(input, {
      call,
      readWebsite: async () => page,
      search,
      model,
      workspaceGuidance: "Voice: calm.",
    });
    expect(result).toMatchObject({
      kind: "meeting_prep",
      people: [{ name: "Asha Rao" }, { name: "Tom Lee", about: null }, { name: "Mina Shah" }],
      history: [{ proof: { from: "notes", quote: "Asha asked for a lower price on hosting." } }],
      open: [
        {
          owner: "you",
          due: "May 10",
          proof: { from: "notes", quote: "We said we would send two options by May 10." },
        },
        { proof: { from: "call", quote: "Tom: You will have the final photos on Friday." } },
        { owner: null, due: null, proof: null },
      ],
      company: [
        {
          text: "It has 12 shops.",
          source: { title: "About Harbour", url: "https://harbour.test/about" },
        },
        { text: "It won an award in 2026.", source: { url: "https://news.test/awards" } },
      ],
      toCheck: ["Agree the budget of 900"],
    });
    expect(result.questions).toHaveLength(3);
    expect(result.notes).toEqual([
      "A search result can be about another company with the same name. Open the source before you use a fact.",
      "The website page has little text that Shiba can read. It can add its text with a script.",
      "Shiba left out a name that is not in your texts or on the website.",
      "Shiba left out a company fact that had no page.",
    ]);
    // Only the company goes to the search service. No person does.
    expect(search.mock.calls).toEqual([
      [{ query: "Harbour Coffee harbour.test", domains: ["-harbour.test"] }],
    ]);
    expect(model.mock.calls[0]![0].system).toContain("Voice: calm.");
  });

  it("does not trust an owner, a date or a line that only a model wrote", async () => {
    const model = says({
      purpose: "Pay 900 now.",
      open: [
        {
          text: "Send it",
          owner: "Tom Invented",
          due: "May 11",
          quote: "We said we would send two options by May 1",
        },
        { text: "Drop the old menu", owner: "null", quote: "Drop the old menu" },
        "Agree the price",
      ],
    });
    const paid = { ...page, text: `${page.text} Pay 900 now.` };
    const result = await runMeetingPrep(input, {
      call,
      readWebsite: async () => paid,
      search: null,
      model,
      workspaceGuidance: "",
    });
    expect(result.open).toEqual([
      { text: "Send it", owner: null, due: null, proof: null },
      { text: "Drop the old menu", owner: null, due: null, proof: null },
      { text: "Agree the price", owner: null, due: null, proof: null },
    ]);
    expect(result.toCheck).toEqual(["Pay 900 now."]);
  });

  it("matches a name by its complete words, in any order and without accents", async () => {
    const invite = "Planning also covers marketing\nRao, Asha; José Díaz";
    const model = says({ purpose: "Planning.", people: ["Asha Rao", "Jose Diaz", "Al", "Mark"] });
    const result = await runMeetingPrep(
      { ...input, invite, notes: "" },
      { call: null, readWebsite: null, search: null, model, workspaceGuidance: "" },
    );
    expect(result.people.map((person) => person.name)).toEqual(["Asha Rao", "Jose Diaz"]);
  });

  it("works from the invite alone, without a search", async () => {
    search.mockClear();
    const alone = { ...input, notes: "", company: "", website: "" };
    const result = await runMeetingPrep(alone, {
      call: null,
      readWebsite: null,
      search,
      model: says({ purpose: "You review the site.", people: null }),
      workspaceGuidance: "",
    });
    expect(result).toEqual({
      kind: "meeting_prep",
      purpose: "You review the site.",
      people: [],
      history: [],
      open: [],
      company: [],
      questions: [],
      toCheck: [],
      notes: [],
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("keeps the brief and says why when the website or the search does not answer", async () => {
    const readWebsite = async () => {
      throw new JobError("There is no page at this address.", 422);
    };
    const down = await runMeetingPrep(input, {
      call: null,
      readWebsite,
      search: async () => ({ ok: false }),
      model: says(),
      workspaceGuidance: "",
    });
    expect(down.company).toEqual([]);
    expect(down.notes.slice(0, 2)).toEqual([
      "Shiba did not use the website. There is no page at this address.",
      "The web search did not answer, so Shiba did not look up the company.",
    ]);
    const none = await runMeetingPrep(input, {
      call: null,
      readWebsite: null,
      search: null,
      model: says(),
      workspaceGuidance: "",
    });
    expect(none.notes[0]).toBe(
      "Web search is not set up on this deployment, so Shiba did not look up the company.",
    );
    const empty = await runMeetingPrep(input, {
      call: null,
      readWebsite: null,
      search: async () => ({ ok: true, results: [] }),
      model: says(),
      workspaceGuidance: "",
    });
    expect(empty.notes[0]).toBe("The web search found nothing for this company.");
  });

  it("refuses an answer without a purpose", async () => {
    await expect(
      runMeetingPrep(input, {
        call: null,
        readWebsite: null,
        search: null,
        model: says({ people: [] }),
        workspaceGuidance: "",
      }),
    ).rejects.toThrow("could not be read");
  });
});
