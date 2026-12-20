import { describe, expect, it } from "vitest";
import { parseBrainExtraction } from "../src/brain/brain-extract.js";
import {
  BRAIN_CONFLICT_WINDOW_MS,
  decideFreshness,
  type FreshnessClaim,
} from "../src/brain/brain-freshness.js";
import { decideMatch, decideSameEntity, partialNameMatch } from "../src/brain/brain-match.js";
import { brainAliasOf, brainNameKey } from "../src/brain/brain-text.js";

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
