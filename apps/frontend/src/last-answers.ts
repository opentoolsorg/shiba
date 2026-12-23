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

export function keepAnswer(key: string, answer: unknown): void {
  answers.delete(key);
  answers.set(key, answer);
  if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value!);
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
