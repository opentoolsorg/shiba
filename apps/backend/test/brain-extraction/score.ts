/** Compares extracted claims with the labels of one text. */
import type { BrainExtractedClaim } from "@shiba/shared";
import type { ExpectedFact, ExtractionCase } from "./cases.ts";

export interface CaseScore {
  /** Labelled facts the answer holds. */
  found: number;
  missed: ExpectedFact[];
  /** Claims no label supports. Free-text `note` and `decision` claims have no full labels, so they never count. */
  wrong: BrainExtractedClaim[];
  /** Found facts with a labelled date, and how many of them have the right date. */
  dated: number;
  datedRight: number;
}

const words = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/** One of the "a|b" options is in the text, with all its words in any order. "Ada" is not in "Canada". */
const holds = (text: string, options: string) => {
  const present = new Set(words(text).split(" "));
  return options.split("|").some((option) =>
    words(option)
      .split(" ")
      .every((word) => present.has(word)),
  );
};

function supports(fact: ExpectedFact, claim: BrainExtractedClaim): boolean {
  return (
    fact.predicate.includes(claim.predicate) &&
    // "Ada" and "Project Falcon" are the same subjects as "Ada Okafor" and "Falcon".
    fact.subject
      .split("|")
      .some((name) => holds(claim.subject, name) || holds(name, claim.subject)) &&
    holds(`${claim.value} ${claim.object ?? ""}`, fact.says)
  );
}

export function scoreCase(testCase: ExtractionCase, claims: BrainExtractedClaim[]): CaseScore {
  const score: CaseScore = { found: 0, missed: [], wrong: [], dated: 0, datedRight: 0 };
  for (const fact of testCase.facts) {
    const matches = claims.filter((claim) => supports(fact, claim));
    if (!matches.length) {
      score.missed.push(fact);
      continue;
    }
    score.found++;
    if (!fact.on) continue;
    score.dated++;
    if (matches.some((claim) => claim.statedOn === fact.on)) score.datedRight++;
  }
  const labels = [...testCase.facts, ...(testCase.fine ?? [])];
  score.wrong = claims.filter(
    (claim) =>
      claim.predicate !== "note" &&
      claim.predicate !== "decision" &&
      !labels.some((fact) => supports(fact, claim)),
  );
  return score;
}
