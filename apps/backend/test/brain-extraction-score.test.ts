import type { BrainExtractedClaim } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import { EXTRACTION_CASES, type ExtractionCase } from "./brain-extraction/cases.js";
import { scoreCase } from "./brain-extraction/score.js";

const claim = (over: Partial<BrainExtractedClaim>): BrainExtractedClaim => ({
  subject: "Ada Okafor",
  subjectKind: "person",
  predicate: "owns",
  value: "the Billing service",
  ...over,
});
const testCase: ExtractionCase = {
  id: "x",
  label: "note",
  text: "",
  facts: [{ subject: "Ada Okafor", predicate: ["owns"], says: "billing", on: "2026-03-04" }],
  fine: [{ subject: "Ada Okafor", predicate: ["role"], says: "lead" }],
};

describe("brain extraction score", () => {
  it("counts a labelled fact once, by a shorter name too, and checks its date", () => {
    const claims = [claim({ subject: "Ada", statedOn: "2026-03-04" }), claim({ value: "Billing" })];
    expect(scoreCase(testCase, claims)).toEqual({ found: 1, missed: [], wrong: [], dated: 1, datedRight: 1 });
  });

  it("reports a missed fact and a claim with no label, but not a fine or free-text one", () => {
    const wrong = claim({ value: "Search" });
    const claims = [wrong, claim({ predicate: "role", value: "Lead" }), claim({ predicate: "note", value: "Hi" })];
    expect(scoreCase(testCase, claims)).toMatchObject({ found: 0, missed: testCase.facts, wrong: [wrong] });
  });

  it("matches words in any order, with accents, and in other scripts", () => {
    const hindi = EXTRACTION_CASES.find((item) => item.id === "hindi")!;
    const claims = [
      claim({ subject: "प्रिया शर्मा", predicate: "role", value: "सपोर्ट टीम की प्रमुख" }),
      claim({ subject: "प्रोजेक्ट लोटस", predicate: "deadline", value: "14 मई 2026" }),
    ];
    expect(scoreCase(hindi, claims)).toMatchObject({ found: 2, wrong: [] });
  });

  it("compares whole words, so a short name does not match inside a longer word", () => {
    const team = { ...testCase, facts: [{ subject: "Ada", predicate: ["team" as const], says: "sales" }] };
    const wrong = claim({ subject: "Canada office", predicate: "team", value: "Presales" });
    expect(scoreCase(team, [wrong])).toMatchObject({ found: 0, wrong: [wrong] });
    const right = claim({ subject: "Ada Okafor", predicate: "team", value: "Sales team" });
    expect(scoreCase(team, [right])).toMatchObject({ found: 1, wrong: [] });
  });

  // Right answers in the words that a model uses for these texts, word endings included.
  it.each<[string, Partial<BrainExtractedClaim>[]]>([
    ["hinglish", [{ subject: "Karan Mehta", value: "Billing service" }]],
    ["spanish", [
      { subject: "Laura Gómez", predicate: "role", value: "directora de compras" },
      { subject: "El proyecto Falcon", predicate: "status", value: "bloqueado" },
    ]],
    ["german", [
      { subject: "Lena Fischer", predicate: "role", value: "Projektleiterin" },
      { subject: "Jonas Berg", predicate: "team", value: "Personalteam" },
    ]],
    ["french", [{ subject: "projet Lotus", predicate: "deadline", value: "en septembre", statedOn: "2026-01-20" }]],
    ["portuguese", [{ subject: "A Zenith Foods", predicate: "customer_of", value: "cliente da Brightlane" }]],
    ["long-portuguese", [
      { subject: "Bruno Alves", predicate: "role", value: "diretor financeiro" },
      { subject: "Camila Rocha", value: "serviço de Cobrança" },
      { subject: "projeto Heron", predicate: "status", value: "suspenso" },
      { subject: "Rui Teixeira", predicate: "works_on", value: "projeto Lotus" },
      { subject: "projeto Lotus", predicate: "deadline", value: "30 de outubro de 2026" },
      { subject: "Helena Prado", predicate: "team", value: "equipe de Vendas" },
      { subject: "Rui Teixeira", predicate: "reports_to", value: "Tiago Moura" },
      { subject: "A Orion", predicate: "customer_of", value: "cliente da Brightlane" },
    ]],
    ["customer-status", [
      { subject: "Northwind", predicate: "status", value: "renewed for one year" },
      { subject: "Zenith Foods", predicate: "status", value: "cancelled" },
    ]],
  ])("finds every fact of the %s text", (id, claims) => {
    const item = EXTRACTION_CASES.find((entry) => entry.id === id)!;
    expect(scoreCase(item, claims.map(claim))).toMatchObject({ missed: [], wrong: [] });
  });

  it("has a unique id for every text", () => {
    expect(new Set(EXTRACTION_CASES.map((item) => item.id)).size).toBe(EXTRACTION_CASES.length);
  });
});
