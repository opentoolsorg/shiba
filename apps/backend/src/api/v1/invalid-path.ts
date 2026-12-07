/** The `error` code each owned route has always answered a malformed percent-encoded path with. */
const INVALID_PATH_ERRORS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/v1\/threads\/[^/]+\/usage$/, "invalid_thread"],
  [/^\/api\/v1\/threads\/[^/]+\/subagents$/, "invalid_id"],
  [/^\/api\/v1\/subagents\/[^/]+(?:\/messages)?$/, "invalid_id"],
];

export function invalidPathError(pathname: string): string {
  return INVALID_PATH_ERRORS.find(([pattern]) => pattern.test(pathname))?.[1] ?? "invalid_operation";
}
