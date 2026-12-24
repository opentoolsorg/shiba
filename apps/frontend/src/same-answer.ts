const plain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Returns the next answer, but with every part that did not change taken from
 * the last one. When nothing changed, it returns the last answer itself. React
 * then sees the same objects and does not draw those rows again. Give it only
 * JSON-like data that no code changes in place.
 */
export function reuseSame<T>(last: unknown, next: T): T {
  if (Object.is(last, next)) return next;
  if (Array.isArray(last) && Array.isArray(next)) {
    // Rows can move, so a row is compared with the last row of the same place first, then with one of the same id.
    let byId: Map<unknown, unknown> | undefined;
    const rows = next.map((row, index) => {
      if (idOf(row) === idOf(last[index])) return reuseSame(last[index], row);
      byId ??= new Map(last.map((item) => [idOf(item), item]));
      return reuseSame(byId.get(idOf(row)), row);
    });
    return (rows.length === last.length && rows.every((row, index) => Object.is(row, last[index])) ? last : rows) as T;
  }
  if (!plain(last) || !plain(next)) return next;
  const keys = Object.keys(next);
  const result: Record<string, unknown> = {};
  for (const key of keys) result[key] = reuseSame(last[key], next[key]);
  const same = keys.length === Object.keys(last).length && keys.every((key) => key in last && Object.is(result[key], last[key]));
  return (same ? last : result) as T;
}

const ID_KEYS = ["id", "messageId", "roomId", "taskId", "providerKey"] as const;
function idOf(row: unknown): unknown {
  if (!plain(row)) return undefined;
  for (const key of ID_KEYS) if (typeof row[key] === "string") return row[key];
  return undefined;
}
