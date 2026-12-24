import { answersBelongTo } from "./last-answers";

type EarlyReads = { createdAt: number; account: string; reads: Record<string, Promise<Response>> };
const holder = globalThis as { __shibaEarlyReads?: EarlyReads };
const ACCOUNT_KEY = "shiba:signed-in-account";
const MAX_AGE_MS = 15_000;

let confirmed: EarlyReads | null = null;

/** Names the account whose reads browser/session-bootstrap.ts may start on the next page load. */
export function rememberSignedInAccount(account: string): void {
  try {
    localStorage.setItem(ACCOUNT_KEY, account);
  } catch {
    /* Storage is optional. */
  }
}

/** A signed-out browser must not start reads that can only fail. */
export function forgetSignedInAccount(): void {
  answersBelongTo(null);
  try {
    localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    /* Storage is optional. */
  }
}

/** The early answers left with an early session check that did not count, so they do not count either. */
export function dropEarlyReads(): void {
  delete holder.__shibaEarlyReads;
  confirmed = null;
}

/** The session check that left together with the early reads named `account`. */
export function confirmEarlyReads(account: string): void {
  answersBelongTo(account);
  const early = holder.__shibaEarlyReads;
  dropEarlyReads();
  if (early?.account === account) confirmed = early;
}

/**
 * Like fetch, but the first read of a path takes the answer that the page asked
 * for before this code loaded. Each answer is used once, for the same workspace
 * only. A failed one is asked again, so the caller sees the server's answer now.
 * A caller that stopped its request gets no early answer: fetch ends it.
 */
export function fetchEarly(path: string, init: RequestInit = {}): Promise<Response> {
  const workspaceId = new Headers(init.headers).get("X-Shiba-Workspace");
  const key = workspaceId ? `${path}@${workspaceId}` : path;
  const early = init.method === undefined ? confirmed?.reads[key] : undefined;
  if (!confirmed || !early || init.signal?.aborted) return fetch(path, init);
  delete confirmed.reads[key];
  if (Date.now() - confirmed.createdAt > MAX_AGE_MS) return fetch(path, init);
  // The body is read here, because the page script's time limit also ends a body that waits.
  return early
    .then(async (response) => (response.ok ? new Response(await response.text(), response) : null))
    .catch(() => null)
    .then((response) => (response && !init.signal?.aborted ? response : fetch(path, init)));
}
