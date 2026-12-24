import { reuseSame } from "./same-answer";

/**
 * What each page last showed, so coming back to a page shows it at once while
 * the page asks the server again. It lives in this tab's memory only, and the
 * server's next answer always replaces it.
 */
const answers = new Map<string, unknown>();
const MAX_ANSWERS = 40;
let owner: string | null = null;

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
  const answer = await read();
  if (!signal.aborted && recallAnswer(key) === undefined) keepAnswer(key, answer);
}

/** Without a key, forgets every page. */
export function forgetAnswers(key?: string): void {
  if (key === undefined) answers.clear();
  else answers.delete(key);
}

/** Another account, or none, must never see what the last one saw. */
export function answersBelongTo(account: string | null): void {
  if (owner !== account) answers.clear();
  owner = account;
}
