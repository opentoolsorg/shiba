/**
 * Measures company brain extraction on the labelled texts in `cases.ts`, with the real model.
 * Run it before a change of the extraction prompt, the model or the split sizes, and after it:
 *
 *   pnpm eval:brain [--model=@cf/...] [--only=<case id>] [--save=<file>]
 *
 * It needs `wrangler login`. It starts a Worker on this computer and calls Workers AI in your
 * account, about 70 calls. It deploys nothing.
 *
 * Each run saves what the model answered, in `.verify/` when you name no file. After a change of
 * the scorer or a label, score the same answers again. This calls no model:
 *
 *   pnpm eval:brain --answers=<file>
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrainExtractedClaim } from "@shiba/shared";
import { EXTRACTION_CASES, type ExtractionCase } from "./cases.ts";
import { type CaseScore, scoreCase } from "./score.ts";

/**
 * The run fails below these. Runs on 2026-12-24 gave 0.93 to 0.97 for recall and 0.92 to 0.96 for
 * precision, so a score under the floor is a real loss. Raise them when extraction gets better.
 */
const FLOOR = { recall: 0.85, precision: 0.85 };
// From the process id, so two runs can compare models at the same time.
const PORT = 20_000 + (process.pid % 20_000);
const PARALLEL = 25;
/** A slower answer counts as a failed call, so one stuck call does not hold the run. */
const CALL_MS = 60_000;
/** A long text needs several calls, some of them one after the other. */
const LONG_TEXT_MS = 5 * CALL_MS;
const URL_BASE = `http://127.0.0.1:${PORT}/`;
const HERE = dirname(fileURLToPath(import.meta.url));

/** What extraction gave for one text. */
type Answer = { claims?: BrainExtractedClaim[]; error?: string };

const option = (name: string) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const isLong = (item: ExtractionCase) => item.id.startsWith("long");

async function ready(): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await fetch(URL_BASE).catch(() => null);
    if (response?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The local Worker did not start. Run `wrangler login`, then try again.");
}

async function extract(item: ExtractionCase): Promise<Answer> {
  try {
    const response = await fetch(URL_BASE, {
      method: "POST",
      body: JSON.stringify({ label: item.label, text: item.text, model: option("model") }),
      signal: AbortSignal.timeout(isLong(item) ? LONG_TEXT_MS : CALL_MS),
    });
    return (await response.json()) as Answer;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function askModel(cases: ExtractionCase[]): Promise<Record<string, Answer>> {
  const worker = spawn(
    "npx",
    ["wrangler", "dev", "--config", join(HERE, "wrangler.jsonc"), "--ip", "127.0.0.1", "--port", String(PORT), "--inspector-port", "0"],
    { stdio: "ignore", detached: true },
  );
  try {
    await ready();
    const answers: Record<string, Answer> = {};
    const queue = [...cases];
    const next = async (): Promise<void> => {
      for (let item = queue.shift(); item; item = queue.shift())
        answers[item.id] = await extract(item);
    };
    await Promise.all(Array.from({ length: PARALLEL }, next));
    return answers;
  } finally {
    if (worker.pid) process.kill(-worker.pid);
  }
}

/** Prints the scores of these texts. False when they are below the floor. */
function report(name: string, cases: ExtractionCase[], answers: Record<string, Answer>): boolean {
  const lines: string[] = [];
  let failed = 0;
  const scores = cases.map((item): CaseScore => {
    const { claims, error } = answers[item.id]!;
    if (!claims) {
      // A failed call finds nothing, so it lowers recall. The queue would retry it.
      failed++;
      lines.push(`${item.id}: failed ${error ?? "no answer"}`);
      return { found: 0, missed: item.facts, wrong: [], dated: 0, datedRight: 0 };
    }
    const score = scoreCase(item, claims);
    for (const fact of score.missed)
      lines.push(`${item.id}: missed ${fact.subject} / ${fact.predicate.join(" or ")} / ${fact.says}`);
    for (const claim of score.wrong)
      lines.push(`${item.id}: wrong ${claim.subject} / ${claim.predicate} / ${claim.object ?? claim.value}`);
    return score;
  });
  const sum = (pick: (score: CaseScore) => number) =>
    scores.reduce((total, score) => total + pick(score), 0);
  const found = sum((score) => score.found);
  const labelled = found + sum((score) => score.missed.length);
  const wrong = sum((score) => score.wrong.length);
  const recall = labelled ? found / labelled : 1;
  const precision = found + wrong ? found / (found + wrong) : 1;
  console.log(lines.sort().join("\n"));
  console.log(
    `\n${name}: ${scores.length} texts, ${failed} failed calls` +
      `\nrecall    ${recall.toFixed(3)} (${found} of ${labelled} labelled facts found)` +
      `\nprecision ${precision.toFixed(3)} (${wrong} claims without a label)` +
      `\ndates     ${sum((score) => score.datedRight)} of ${sum((score) => score.dated)} right\n`,
  );
  return recall >= FLOOR.recall && precision >= FLOOR.precision;
}

const only = option("only");
const cases = EXTRACTION_CASES.filter((item) => !only || item.id === only);
const saved = option("answers");
let answers: Record<string, Answer>;
if (saved) answers = JSON.parse(readFileSync(saved, "utf8")) as Record<string, Answer>;
else {
  const started = Date.now();
  answers = await askModel(cases);
  const file = resolve(
    option("save") ?? join(HERE, "../../../../.verify", `brain-extraction-${started}.json`),
  );
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(answers, null, 2));
  console.log(`${cases.length} texts in ${Math.round((Date.now() - started) / 1000)} s, answers saved in ${file}\n`);
}
// A text that is newer than the saved answers has no answer to score.
const answered = cases.filter((item) => answers[item.id]);
// Apart: the many facts of the long texts would hide a loss in the short ones.
const groups = {
  "short texts": answered.filter((item) => !isLong(item)),
  "long texts": answered.filter(isLong),
};
const passed = Object.entries(groups)
  .filter(([, group]) => group.length)
  .map(([name, group]) => report(name, group, answers));
if (!only && passed.includes(false)) {
  console.error(`Below the floor: recall ${FLOOR.recall}, precision ${FLOOR.precision}.`);
  process.exitCode = 1;
}
