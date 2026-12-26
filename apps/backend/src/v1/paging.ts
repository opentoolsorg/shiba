/** A decimal page size from 1 to 100, or null. */
export function pageLimit(value: string): number | null {
  const limit = Number(value);
  return /^\d+$/.test(value) && limit >= 1 && limit <= 100 ? limit : null;
}

/** The items after the one that `cursor` names; null when no item has that id. */
export function pageAfter<T>(items: T[], cursor: string | null, limit: number, idOf: (item: T) => string): { page: T[]; nextCursor: string | null } | null {
  const offset = cursor === null ? 0 : items.findIndex((item) => idOf(item) === cursor) + 1;
  if (cursor !== null && offset === 0) return null;
  const page = items.slice(offset, offset + limit);
  const last = page.at(-1);
  return { page, nextCursor: last !== undefined && offset + page.length < items.length ? idOf(last) : null };
}
