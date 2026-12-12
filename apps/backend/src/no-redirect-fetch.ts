const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class RedirectRejectedError extends Error {
  constructor() {
    super("redirect_rejected");
    this.name = "RedirectRejectedError";
  }
}

/**
 * workerd only implements redirect "follow" and "manual" (redirect "error" throws a TypeError
 * unless a compatibility flag is set). "manual" plus an explicit rejection keeps the never-follow
 * boundary identical in workerd and undici.
 */
export async function fetchNoRedirect(
  fetchImpl: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetchImpl(input, { ...init, redirect: "manual" });
  if (response.type === "opaqueredirect" || response.status === 0 || REDIRECT_STATUSES.has(response.status)) {
    await response.body?.cancel().catch(() => {});
    throw new RedirectRejectedError();
  }
  return response;
}
