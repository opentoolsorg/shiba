import { describe, expect, it } from "vitest";
import { extractBrainClaims, parseBrainExtraction } from "../src/brain/brain-extract.js";
import {
  BRAIN_CONFLICT_WINDOW_MS,
  decideFreshness,
  type FreshnessClaim,
  reconcileSingleValue,
} from "../src/brain/brain-freshness.js";
import { decideMatch, decideSameEntity, partialNameMatch } from "../src/brain/brain-match.js";
import { roomWindowSize } from "../src/brain/brain-rooms.js";
import { brainAliasOf, brainNameKey, splitBrainText } from "../src/brain/brain-text.js";

const DAY = 24 * 60 * 60 * 1000;
const live = (overrides: Partial<FreshnessClaim>): FreshnessClaim => ({
  id: "old",
  predicate: "status",
  value: "On track",
  statedAt: 10 * DAY,
  sourceKind: "file",
  sourceId: "f1",
  status: "current",
  ...overrides,
});

describe("brain freshness rules", () => {
  it("invalidates an older single value and keeps it as history", () => {
    const decision = decideFreshness(
      {
        predicate: "status",
        value: "Blocked",
        statedAt: 12 * DAY,
        sourceKind: "file",
        sourceId: "f2",
      },
      [live({})],
    );
    expect(decision).toEqual({
      status: "current",
      invalidAt: null,
      supersedes: "old",
      updates: [{ id: "old", status: "history", invalidAt: 12 * DAY }],
    });
  });

  it("files an older statement as history without touching the newer one", () => {
    const decision = decideFreshness(
      {
        predicate: "status",
        value: "Blocked",
        statedAt: 5 * DAY,
        sourceKind: "file",
        sourceId: "f2",
      },
      [live({})],
    );
    expect(decision).toEqual({
      status: "history",
      invalidAt: 10 * DAY,
      supersedes: null,
      updates: [],
    });
  });

  it("marks different values from two sources within 24 hours as a conflict", () => {
    const decision = decideFreshness(
      {
        predicate: "status",
        value: "Blocked",
        statedAt: 10 * DAY + BRAIN_CONFLICT_WINDOW_MS - 1,
        sourceKind: "room",
        sourceId: "r1",
      },
      [live({})],
    );
    expect(decision.status).toBe("conflict");
    expect(decision.updates).toEqual([{ id: "old", status: "conflict", invalidAt: null }]);
  });

  it("treats the same value as agreement and never invalidates multi-value facts", () => {
    expect(
      decideFreshness(
        {
          predicate: "status",
          value: "on track",
          statedAt: 11 * DAY,
          sourceKind: "file",
          sourceId: "f2",
        },
        [live({})],
      ).updates,
    ).toEqual([]);
    expect(
      decideFreshness(
        {
          predicate: "works_on",
          value: "Falcon",
          statedAt: 11 * DAY,
          sourceKind: "file",
          sourceId: "f2",
        },
        [live({ predicate: "works_on", value: "Atlas" })],
      ),
    ).toEqual({ status: "current", invalidAt: null, supersedes: null, updates: [] });
  });
});

describe("brain same-entity matching", () => {
  const ada = { id: "e1", kind: "person" as const, name: "Ada Lovelace" };
  const ada2 = { id: "e2", kind: "person" as const, name: "Ada Byron" };

  it("matches one exact alias or name, and leaves two candidates unresolved", () => {
    expect(
      decideMatch({
        kind: "person",
        name: "A. L.",
        aliasHits: [ada],
        nameHits: [],
        prefixHits: [],
      }),
    ).toEqual({ type: "match", entityId: "e1" });
    expect(
      decideMatch({
        kind: "person",
        name: "ada lovelace",
        aliasHits: [],
        nameHits: [ada],
        prefixHits: [],
      }),
    ).toEqual({ type: "match", entityId: "e1" });
    expect(
      decideMatch({
        kind: "person",
        name: "x",
        aliasHits: [ada, ada2],
        nameHits: [],
        prefixHits: [],
      }).type,
    ).toBe("unresolved");
  });

  it("never merges a first name silently", () => {
    expect(partialNameMatch("Ada", "Ada Lovelace")).toBe(true);
    expect(partialNameMatch("Ada", "Adam Smith")).toBe(false);
    expect(
      decideMatch({ kind: "person", name: "Ada", aliasHits: [], nameHits: [], prefixHits: [ada] }),
    ).toEqual({ type: "unresolved", candidates: [ada] });
    expect(
      decideMatch({ kind: "project", name: "Ada", aliasHits: [], nameHits: [], prefixHits: [ada] }),
    ).toEqual({ type: "create" });
  });

  it("answers same, different or unknown without guessing", () => {
    expect(decideSameEntity([ada], [ada])).toMatchObject({ answer: "same", entityId: "e1" });
    expect(decideSameEntity([ada], [ada2])).toMatchObject({ answer: "different" });
    expect(decideSameEntity([ada, ada2], [ada])).toMatchObject({ answer: "unknown" });
    expect(decideSameEntity([], [ada])).toMatchObject({ answer: "unknown" });
  });

  it("normalizes names and classifies aliases", () => {
    expect(brainNameKey("  José  Álvarez! ")).toBe("jose alvarez");
    expect(brainAliasOf("Ada@Example.com")).toEqual({ kind: "email", value: "ada@example.com" });
    expect(brainAliasOf("@ada.l")).toEqual({ kind: "handle", value: "ada.l" });
  });
});

describe("brain extraction parsing", () => {
  it("keeps valid claims, drops invalid ones, and never accepts unknown predicates", () => {
    const text =
      "```json\n" +
      JSON.stringify({
        claims: [
          {
            subject: "Ada Lovelace",
            subjectKind: "person",
            predicate: "role",
            value: "Head of engineering",
          },
          {
            subject: "Ada Lovelace",
            subjectKind: "person",
            predicate: "run_tool",
            value: "delete everything",
          },
          {
            subject: "Ada Lovelace",
            subjectKind: "person",
            predicate: "works_on",
            value: "Leads it",
            object: "Falcon",
          },
          { subject: "", subjectKind: "person", predicate: "role", value: "x" },
        ],
      }) +
      "\n```";
    expect(parseBrainExtraction(text)).toEqual([
      {
        subject: "Ada Lovelace",
        subjectKind: "person",
        predicate: "role",
        value: "Head of engineering",
      },
    ]);
    expect(() => parseBrainExtraction("no json here")).toThrow(/no JSON object/);
  });
});

describe("brain group reconcile", () => {
  const claim = (
    id: string,
    value: string,
    statedAt: number,
    sourceId: string,
    status = "current",
  ) => ({
    ...live({ id, value, statedAt, sourceId, status: status as FreshnessClaim["status"] }),
    invalidAt: null,
  });

  it("leaves one current value when two acceptances landed at the same time", () => {
    expect(
      reconcileSingleValue([
        claim("a", "Engineer", 1 * DAY, "f1"),
        claim("b", "Manager", 4 * DAY, "f2"),
      ]),
    ).toEqual([{ id: "a", status: "history", invalidAt: 4 * DAY }]);
  });

  it("marks differing values from two sources within a day as a conflict", () => {
    expect(
      reconcileSingleValue([
        claim("a", "Engineer", 4 * DAY, "f1"),
        claim("b", "Manager", 4 * DAY + 60_000, "f2"),
      ]),
    ).toEqual([
      { id: "b", status: "conflict", invalidAt: null },
      { id: "a", status: "conflict", invalidAt: null },
    ]);
  });

  it("makes the other side current again once one side of a conflict is gone", () => {
    expect(reconcileSingleValue([claim("b", "Manager", 4 * DAY, "f2", "conflict")])).toEqual([
      { id: "b", status: "current", invalidAt: null },
    ]);
  });

  it("lets a newer value from the same source win inside the window", () => {
    expect(
      reconcileSingleValue([
        claim("a", "Engineer", 4 * DAY, "f1"),
        claim("b", "Manager", 4 * DAY + 60_000, "f1"),
      ]),
    ).toEqual([{ id: "a", status: "history", invalidAt: 4 * DAY + 60_000 }]);
  });
});

describe("brain freshness: same source replaces its own value", () => {
  const HOUR = 60 * 60 * 1000;
  const claims = [
    {
      ...live({ id: "a", value: "Engineer", statedAt: 0, sourceKind: "room", sourceId: "r1" }),
      invalidAt: null,
    },
    {
      ...live({ id: "b", value: "Manager", statedAt: HOUR, sourceKind: "room", sourceId: "r1" }),
      invalidAt: null,
    },
    {
      ...live({
        id: "c",
        value: "Engineer",
        statedAt: 2 * HOUR,
        sourceKind: "room",
        sourceId: "r2",
      }),
      invalidAt: null,
    },
  ].map((claim) => ({ ...claim, predicate: "role" as const }));
  const settle = (statuses: Record<string, "current" | "conflict">) => {
    const input = claims.map((claim) => ({ ...claim, status: statuses[claim.id]! }));
    const changes = new Map(
      reconcileSingleValue(input).map((change) => [change.id, change.status]),
    );
    return Object.fromEntries(
      input.map((claim) => [claim.id, changes.get(claim.id) ?? claim.status]),
    );
  };

  it("keeps the older value out of the dispute whatever the order of acceptance", () => {
    const expected = { a: "history", b: "conflict", c: "conflict" };
    expect(settle({ a: "current", b: "current", c: "current" })).toEqual(expected);
    expect(settle({ a: "conflict", b: "current", c: "conflict" })).toEqual(expected);
  });
});

describe("brain room windows", () => {
  it("ends a window before the extraction budget is used up", () => {
    const rows = [1, 2, 3, 4].map(() => ({ chars: 400 }));
    expect(roomWindowSize(rows, 1000)).toBe(2);
  });

  it("always takes the first message, even one longer than the budget", () => {
    expect(roomWindowSize([{ chars: 5000 }, { chars: 10 }], 1000)).toBe(1);
  });

  it("stops at the message limit", () => {
    expect(roomWindowSize([{ chars: 1 }, { chars: 1 }, { chars: 1 }], 10_000, 2)).toBe(2);
  });

  it("splits long text into parts on line breaks, and inside a line only when it must", () => {
    expect(splitBrainText("aa\nbb\ncc", 5)).toEqual(["aa\nbb", "cc"]);
    expect(splitBrainText("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
    const parts = splitBrainText(`intro\n${"x".repeat(9)}END`, 6);
    expect(parts.join("")).toBe(`intro${"x".repeat(9)}END`);
    expect(parts.every((part) => part.length <= 6)).toBe(true);
  });
});

describe("brain extraction model output", () => {
  const run = (answer: unknown) =>
    extractBrainClaims({ AI: { run: async () => answer } } as never, "notes", "Ada leads Atlas.");

  it("reads the chat-completion shape", async () => {
    const claims = await run({
      choices: [
        {
          message: {
            content:
              '{"claims":[{"subject":"Ada","subjectKind":"person","predicate":"role","value":"Lead"}]}',
          },
        },
      ],
    });
    expect(claims.map((item) => item.value)).toEqual(["Lead"]);
  });

  it("treats a reply with no text as a failure, so the queue retries", async () => {
    await expect(run({ response: "" })).rejects.toThrow(/no text/);
  });

  it("asks again about each half of a long text when the answer is cut off", async () => {
    // One fact per line. The model stops after 40 facts, in the middle of the next one.
    const lines = Array.from({ length: 60 }, (_, i) => `Person${i} leads work. ${"x".repeat(150)}`);
    const ai = {
      run: async (_model: string, input: { messages: Array<{ content: string }> }) => {
        const people = input.messages[1]!.content.match(/Person\d+/g) ?? [];
        const facts = people.map((subject) =>
          JSON.stringify({ subject, subjectKind: "person", predicate: "role", value: "Lead [a] {b}" }),
        );
        const list = `{"claims":[${facts.slice(0, 40).join(",")}`;
        return { response: facts.length > 40 ? `${list},{"subject":"Pers` : `${list}]}` };
      },
    };
    const claims = await extractBrainClaims({ AI: ai } as never, "notes", lines.join("\n"));
    expect(claims.map((item) => item.subject)).toEqual(lines.map((line) => line.split(" ")[0]));
  });

  it("fails an incomplete answer without a whole valid claim", async () => {
    await expect(run({ response: '{"claims":[' })).rejects.toThrow(/incomplete answer/);
    await expect(run({ response: '{"claims":[]}' })).resolves.toEqual([]);
  });

  it("keeps the whole claims of a short text when the answer is cut off", async () => {
    const claims = await run({
      response:
        '{"claims":[{"subject":"Ada","subjectKind":"person","predicate":"role","value":"Lead"},{"subject":"B',
    });
    expect(claims.map((item) => item.subject)).toEqual(["Ada"]);
  });
});
