import { reuseSame } from "./same-answer";

/**
 * What each page last showed, so coming back to a page shows it at once while
 * the page asks the server again. It lives in this tab's memory only, and the
 * server's next answer always replaces it.
 */
const answers = new Map<string, unknown>();
const MAX_ANSWERS = 40;
let owner: string | null = null;
/** Clears the query client, which registers itself. An import here would put its library in the start files. */
let forgetOthers = () => {};
/** The read-ahead that still may keep its answer, for each key. A refused page takes its key out. */
const readingAhead = new Map<string, symbol>();

export function recallAnswer<T>(key: string): T | undefined {
  return answers.get(key) as T | undefined;
}

/** Returns the answer to show. What did not change is the last answer's own object, so the page does not draw it again. */
export function keepAnswer<T>(key: string, answer: T): T {
  const kept = reuseSame(answers.get(key), answer);
  answers.delete(key);
  answers.set(key, kept);
  if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value!);
  return kept;
}

/** Asks for a page's first answer before a person opens it. An answer that the page kept itself is newer, so it stays. */
export async function readAhead<T>(key: string, signal: AbortSignal, read: () => Promise<T>): Promise<void> {
  if (recallAnswer(key) !== undefined) return;
  const mine = Symbol(key);
  readingAhead.set(key, mine);
  try {
    const answer = await read();
    if (!signal.aborted && readingAhead.get(key) === mine && recallAnswer(key) === undefined) keepAnswer(key, answer);
  } finally {
    if (readingAhead.get(key) === mine) readingAhead.delete(key);
  }
}

/** Without a key, forgets every page. */
export function forgetAnswers(key?: string): void {
  if (key === undefined) {
    answers.clear();
    readingAhead.clear();
    forgetOthers();
  } else {
    answers.delete(key);
    readingAhead.delete(key);
  }
}

export function alsoForget(forget: () => void): void {
  forgetOthers = forget;
}

/** Another account, or none, must never see what the last one saw. */
export function answersBelongTo(account: string | null): void {
  if (owner !== account) forgetAnswers();
  owner = account;
}
