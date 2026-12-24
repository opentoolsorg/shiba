import { startTransition, useEffect, useState } from "react";

/** About one screen of rows on a large display. */
const FIRST_ROWS = 40;

/**
 * How many rows a long list may draw now. The first draw holds one screen, so
 * the page shows at once. The rest follows in the background, where a click or
 * a key goes first. After that the list always draws all its rows.
 */
export function useRowLimit(rows: number): number {
  const [all, setAll] = useState(false);
  const more = !all && rows > FIRST_ROWS;
  useEffect(() => {
    if (more) startTransition(() => setAll(true));
  }, [more]);
  return all ? Number.POSITIVE_INFINITY : FIRST_ROWS;
}
