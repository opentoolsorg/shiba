import { describe, expect, it, vi } from "vitest";
import { extractSourceClaims } from "../src/brain/brain-extract.js";
import {
  BRAIN_CONFLICT_WINDOW_MS,
  decideFreshness,
  type FreshnessClaim,
  reconcileSingleValue,
} from "../src/brain/brain-freshness.js";
import { canEndOwnership, openHandovers } from "../src/brain/brain-handover.js";
import { decideMatch, decideSameEntity, partialNameMatch } from "../src/brain/brain-match.js";
import { roomWindowSize } from "../src/brain/brain-rooms.js";
import type { BrainClaimRow } from "../src/brain/brain-store.js";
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

describe("brain changed owner", () => {
  /** An accepted fact that the whole workspace reads: this person owns Billing. */
  const owns = (person: string, statedAt: number, change: Partial<BrainClaimRow> = {}): BrainClaimRow => ({
    id: person,
    workspace_id: "ws",
    entity_id: person,
    subject: person,
    predicate: "owns",
    value: "Billing",
    object_entity_id: "billing",
    source_kind: "file",
    source_id: `file of ${person}`,
    source_version: 1,
    source_scope: "workspace",
    source_created_by: "ada",
    stated_at: statedAt,
    invalid_at: null,
    status: "current",
    supersedes: null,
    fingerprint: person,
    text_hash: person,
    confirmed_by: "ada",
    confirmed_at: 100,
    created_at: statedAt,
    verified_at: 100,
    ...change,
  });
  const asked = (claims: BrainClaimRow[]) =>
    openHandovers(claims).map(({ older, newer }) => [older.id, newer.id]);

  it.each<[string, Partial<BrainClaimRow>]>([
    ["is about another thing", { object_entity_id: "payments" }],
    ["names the same owner", { entity_id: "mei" }],
    ["has the same date", { stated_at: 10 }],
    ["is no longer current", { status: "history" }],
    ["is not about an owner", { predicate: "works_on" }],
    ["comes from a source that fewer people read", { source_kind: "room", source_id: "r1" }],
  ])("keeps the older owner when the newer fact %s", (_reason, change) => {
    const older = owns("mei", 10);
    expect(canEndOwnership({ older, newer: owns("omar", 20) })).toBe(true);
    expect(canEndOwnership({ older, newer: owns("omar", 20, change) })).toBe(false);
    expect(asked([older, owns("omar", 20, change)])).toEqual([]);
  });

  it("uses only the latest evidence per owner and object", () => {
    const first = owns("mei", 10, { id: "mei-first" });
    const middle = owns("omar", 20, { id: "omar" });
    const latest = owns("mei", 30, { id: "mei-latest" });
    expect(asked([first, middle, latest])).toEqual([["omar", "mei-latest"]]);
    expect(asked([first, owns("mei", 15, { id: "mei-second" }), middle])).toEqual([["mei-second", "omar"]]);
    const privateLatest = { ...latest, source_scope: "personal" as const, source_created_by: "alice" };
    expect(asked([first, middle, privateLatest])).toEqual([["mei-first", "omar"]]);
  });

  it("never compares facts that link to no record", () => {
    const unlinked = { object_entity_id: null };
    expect(asked([owns("mei", 10, unlinked), owns("omar", 20, unlinked)])).toEqual([]);
  });

  it("asks about each older owner once, next to the newest later owner, until a person says both own it", () => {
    const [mei, omar, sana] = [owns("mei", 10), owns("omar", 20), owns("sana", 30)];
    const payments = { object_entity_id: "payments" };
    const other = [owns("ada", 40, payments), owns("ben", 50, payments)];
    expect(asked([mei, omar, sana, ...other])).toEqual([["ada", "ben"], ["omar", "sana"], ["mei", "sana"]]);
    // Mei was checked after every other fact was accepted, and before Kim's was.
    const checked = { ...mei, verified_at: 200 };
    expect(asked([checked, omar])).toEqual([]);
    expect(asked([checked, omar, owns("kim", 15, { confirmed_at: 300 })])).toEqual([
      ["kim", "omar"],
      ["mei", "kim"],
    ]);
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

/** The claims of one short text, when the model gives this answer. */
const claimsOf = (answer: unknown) =>
  extractSourceClaims({ AI: { run: async () => answer } } as never, "file", "notes", "Ada leads Atlas.");

describe("brain extraction parsing", () => {
  it("keeps valid claims, drops invalid ones, and never accepts unknown predicates", async () => {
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
    expect(await claimsOf(text)).toEqual([
      {
        subject: "Ada Lovelace",
        subjectKind: "person",
        predicate: "role",
        value: "Head of engineering",
      },
      // No kind for the object, so its name stays as text with no link.
      {
        subject: "Ada Lovelace",
        subjectKind: "person",
        predicate: "works_on",
        value: "Leads it (Falcon)",
      },
    ]);
    await expect(claimsOf("no json here")).rejects.toThrow(/no list of claims/);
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
  it("reads the chat-completion shape", async () => {
    const claims = await claimsOf({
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
    await expect(claimsOf({ response: "" })).rejects.toThrow(/no text/);
  });

  it("skips a malformed claim and keeps the rest, in a whole answer and in a cut one", async () => {
    const claim = (subject: string) =>
      JSON.stringify({ subject, subjectKind: "person", predicate: "role", value: "Lead" });
    const malformed = ['{"subject":"B" "x"}', claim("C").replace("Lead", 'the "big" lead')];
    const list = `{"claims":[${[claim("Ada"), ...malformed, claim("Dee")].join(",")}`;
    for (const response of [`${list}]}`, list])
      expect((await claimsOf({ response })).map((item) => item.subject)).toEqual(["Ada", "Dee"]);
  });

  it("asks again when a claim does not close, because the claims after it cannot be read", async () => {
    const role = { subjectKind: "person", predicate: "role", value: "Lead" };
    const [ada, ben] = ["Ada", "Ben"].map((subject) => JSON.stringify({ subject, ...role }));
    const run = vi
      .fn()
      .mockResolvedValueOnce({ response: `{"claims":[${ada!.slice(0, -1)},${ben}]}` })
      .mockResolvedValueOnce({ response: `{"claims":[${ada},${ben}]}` });
    const claims = await extractSourceClaims({ AI: { run } } as never, "file", "notes", "Ada and Ben lead.");
    expect(claims.map((item) => item.subject)).toEqual(["Ada", "Ben"]);
  });

  it("never shows the model a secret that a NUL character splits", async () => {
    const run = vi.fn(async (_model: string, _input: unknown) => ({ response: '{"claims":[]}' }));
    const text = "Ada\u0000 leads Atlas. pass\u0000word=hunter2secret";
    await extractSourceClaims({ AI: { run } } as never, "file", "notes", text);
    const shown = JSON.stringify(run.mock.calls[0]![1]);
    expect(shown).toContain("Ada leads Atlas. [redacted]");
    expect(shown).not.toContain("hunter2secret");
  });

  it("keeps a link that names the other record only in object or only in value", async () => {
    const owns = { subject: "Ada", subjectKind: "person", predicate: "owns" };
    const claims = await claimsOf({
      response: JSON.stringify({
        claims: [
          { ...owns, object: "Atlas", objectKind: "project", statedOn: null, aliases: null },
          { ...owns, value: "Heron", objectKind: "project" },
        ],
      }),
    });
    expect(claims).toEqual([
      { ...owns, value: "Atlas", object: "Atlas", objectKind: "project" },
      { ...owns, value: "Heron", object: "Heron", objectKind: "project" },
    ]);
  });

  it("drops a date that the text does not give", async () => {
    const role = { subject: "Ada", subjectKind: "person", predicate: "role", value: "Lead" };
    const response = JSON.stringify({ claims: [{ ...role, statedOn: "2023-10-27" }] });
    expect(await claimsOf({ response })).toEqual([role]);
    const env = { AI: { run: async () => ({ response }) } } as never;
    const dated = await extractSourceClaims(env, "file", "notes", "On 27 October 2023 Ada became lead.");
    expect(dated).toEqual([{ ...role, statedOn: "2023-10-27" }]);
  });

  it("asks about each half when the list is full, so no fact past the limit is lost", async () => {
    const lines = Array.from({ length: 100 }, (_, i) => `Person${i} leads work in the office.`);
    const ai = {
      run: async (_model: string, input: { messages: Array<{ content: string }> }) => {
        const people = input.messages[1]!.content.match(/Person\d+/g) ?? [];
        const role = { subjectKind: "person", predicate: "role", value: "Lead" };
        return { response: JSON.stringify({ claims: people.map((subject) => ({ subject, ...role })) }) };
      },
    };
    const claims = await extractSourceClaims({ AI: ai } as never, "file", "notes", lines.join("\n"));
    expect(claims).toHaveLength(100);
  });

  it("asks again about each half of a long text when the answer is cut off", async () => {
    // One fact per line. The model stops after 40 facts, in the middle of the next one.
    const lines = Array.from({ length: 60 }, (_, i) => `Person${i} leads work. ${"x".repeat(70)}`);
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
    const claims = await extractSourceClaims({ AI: ai } as never, "file", "notes", lines.join("\n"));
    expect(claims.map((item) => item.subject)).toEqual(lines.map((line) => line.split(" ")[0]));
  });

  it("never has more than five calls open for one source, also when every part is halved", async () => {
    // Six parts. An answer has room for 20 people, so each part is halved twice.
    const lines = Array.from({ length: 360 }, (_, i) => `Person${i} leads work. ${"x".repeat(70)}`);
    let open = 0;
    let most = 0;
    const ai = {
      run: async (_model: string, input: { messages: Array<{ content: string }> }) => {
        open++;
        most = Math.max(most, open);
        await Promise.resolve();
        open--;
        const people = input.messages[1]!.content.match(/Person\d+/g) ?? [];
        const role = { subjectKind: "person", predicate: "role", value: "Lead" };
        const facts = people.map((subject) => JSON.stringify({ subject, ...role }));
        return { response: `{"claims":[${facts.slice(0, 20).join(",")}${facts.length > 20 ? "" : "]}"}` };
      },
    };
    const claims = await extractSourceClaims({ AI: ai } as never, "file", "notes", lines.join("\n"));
    expect(claims.map((item) => item.subject)).toEqual(lines.map((line) => line.split(" ")[0]));
    expect(most).toBe(5);
  });

  it("stops reading a source that already gave as many facts as one source may keep", async () => {
    const lines = Array.from({ length: 1_500 }, (_, i) => `Person${i} leads work. ${"x".repeat(100)}`);
    let peopleRead = 0;
    const ai = {
      run: async (_model: string, input: { messages: Array<{ content: string }> }) => {
        const people = input.messages[1]!.content.match(/Person\d+/g) ?? [];
        peopleRead += people.length;
        const role = { subjectKind: "person", predicate: "role", value: "Lead" };
        return { response: JSON.stringify({ claims: people.map((subject) => ({ subject, ...role })) }) };
      },
    };
    const claims = await extractSourceClaims({ AI: ai } as never, "file", "notes", lines.join("\n"));
    expect(claims).toHaveLength(400);
    expect(claims.at(-1)?.subject).toBe("Person399");
    expect(peopleRead).toBeLessThan(900);
  });

  it("stops reading after 8 minutes and keeps the facts found so far", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 40 parts, and each call takes 100 seconds. Five calls run at once, so a round takes 500.
    const text = Array.from({ length: 40 }, (_, part) => `Part${part} `.repeat(740)).join("\n");
    const ai = {
      run: vi.fn(async (_model: string, input: { messages: Array<{ content: string }> }) => {
        vi.setSystemTime(Date.now() + 100_000);
        const subject = /Part\d+/.exec(input.messages[1]!.content)![0];
        return { response: JSON.stringify({ claims: [{ subject, subjectKind: "person", predicate: "role", value: "Lead" }] }) };
      }),
    };
    const claims = await extractSourceClaims({ AI: ai } as never, "file", "notes", text).finally(() => vi.useRealTimers());
    expect(claims.length).toBeGreaterThan(0);
    expect(claims).toHaveLength(ai.run.mock.calls.length);
    expect(ai.run.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it("keeps a fact when only its date, its aliases or the kind of its link are wrong", async () => {
    const claims = await claimsOf({
      response: JSON.stringify({
        claims: [
          { subject: "Ada", subjectKind: "person", predicate: "role", value: "Lead", statedOn: "2026-03", aliases: "ada@example.test" },
          { subject: "Ada", subjectKind: "person", predicate: "reports_to", value: "manager", object: "Omar Haddad" },
          { subject: "Ada", subjectKind: "person", predicate: "works_on", value: "the atlas backend", object: "Atlas", objectKind: "company" },
          { subject: "Globex", subjectKind: "customer", predicate: "customer_of", value: "Enterprise plan, renews in March", object: "Shiba" },
          { subject: "Ada", subjectKind: "person", predicate: "owns", value: "two services", object: ["Atlas", "Falcon"] },
        ],
      }),
    });
    expect(claims.map(({ predicate, value, object }) => [predicate, value, object])).toEqual([
      ["role", "Lead", undefined],
      ["reports_to", "manager (Omar Haddad)", undefined],
      ["works_on", "the atlas backend", undefined],
      ["customer_of", "Enterprise plan, renews in March (Shiba)", undefined],
      ["owns", "two services", undefined],
    ]);
  });

  it("reads the list after the thinking, not a draft inside it", async () => {
    const list = '{"claims":[{"subject":"Ada","subjectKind":"person","predicate":"role","value":"Lead"}]}';
    // Some models leave out the first tag.
    for (const tag of ["<think>", ""]) {
      const claims = await claimsOf({ response: `${tag}Maybe {"claims": []}?</think>${list}` });
      expect(claims.map((item) => item.subject)).toEqual(["Ada"]);
    }
  });

  it("preserves a literal closing thinking tag inside a claim", async () => {
    const claims = await claimsOf({ response: JSON.stringify({
      claims: [
        { subject: "Parser", subjectKind: "project", predicate: "note", value: "Delimiter </think>" },
        { subject: "Ada", subjectKind: "person", predicate: "role", value: "Lead" },
      ],
    }) });
    expect(claims.map((item) => item.value)).toEqual(["Delimiter </think>", "Lead"]);
  });

  it("does not confuse wholly malformed claims with an empty list", async () => {
    await expect(claimsOf({ response: '{"claims":[{bad}]}' })).rejects.toThrow(/no valid claims/);
    await expect(claimsOf({ response: '{"claims":[]}' })).resolves.toEqual([]);
    // The model reads this text the same way each time, so an error would never end.
    const likes = '{"claims":[{"subject":"Ada","subjectKind":"person","predicate":"likes","value":"Tea"}]}';
    await expect(claimsOf({ response: likes })).resolves.toEqual([]);
  });

  it("reads no second half after the time is over: a file keeps its facts, a room window fails", async () => {
    const claim = '{"subject":"Ada","subjectKind":"person","predicate":"role","value":"Lead"}';
    const read = async (kind: "file" | "room") => {
      vi.useFakeTimers({ toFake: ["Date"] });
      // The first answer is cut, so the text is halved. The first half takes the rest of the time.
      const run = vi
        .fn()
        .mockResolvedValueOnce({ response: `{"claims":[${claim},` })
        .mockImplementationOnce(async () => {
          vi.setSystemTime(Date.now() + 9 * 60_000);
          return { response: `{"claims":[${claim}]}` };
        });
      const claims = extractSourceClaims({ AI: { run } } as never, kind, "notes", "Ada leads. ".repeat(400));
      return { claims: await claims.finally(() => vi.useRealTimers()), calls: run.mock.calls.length };
    };
    expect(await read("file")).toMatchObject({ claims: [{ subject: "Ada" }], calls: 2 });
    await expect(read("room")).rejects.toThrow(/whole window/);
  });

  it("keeps every fact of a room window, also above the limit of one file", async () => {
    let person = 0;
    const answer = () => ({
      claims: Array.from({ length: 55 }, () => ({ subject: `P${person++}`, subjectKind: "person", predicate: "role", value: "Lead" })),
    });
    const ai = { run: async () => ({ response: JSON.stringify(answer()) }) };
    const text = "Ada leads Atlas now.\n".repeat(2_800);
    expect((await extractSourceClaims({ AI: ai } as never, "room", "#ops", text)).length).toBeGreaterThan(400);
    expect(await extractSourceClaims({ AI: ai } as never, "file", "notes", text)).toHaveLength(400);
  });

  it("never accepts a partial answer as a completed room window", async () => {
    const response = '{"claims":[{"subject":"Ada","subjectKind":"person","predicate":"role","value":"Lead"},';
    await expect(extractSourceClaims({ AI: { run: async () => ({ response }) } } as never, "room", "chat", "Ada leads Atlas.")).rejects.toThrow(/incomplete answer/);
  });

  it("asks a short text again without thinking when its answer is cut, and keeps whole claims", async () => {
    const ai = {
      run: vi.fn(async (_model: string, _input: { chat_template_kwargs?: unknown }) => ({
        response:
          '{"claims":[{"subject":"Ada","subjectKind":"person","predicate":"role","value":"Lead"},{"subject":"B',
      })),
    };
    const claims = await extractSourceClaims({ AI: ai } as never, "file", "notes", "Ada leads Atlas.");
    expect(claims.map((item) => item.subject)).toEqual(["Ada"]);
    expect(ai.run.mock.calls.map(([, input]) => input.chat_template_kwargs)).toEqual([
      undefined,
      { enable_thinking: false },
    ]);
  });
});
