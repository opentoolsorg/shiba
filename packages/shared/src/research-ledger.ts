/**
 * Canonical research source-ledger contract shared by the role template
 * (frontend), the deliverable instruction injection (backend runtime) and the
 * capture-time validator (backend). One source of truth so the three cannot
 * drift: the agent is told exactly what the verifier checks.
 */

/** Conservative id grammar: lowercase letter start, lowercase alphanumerics
 * and hyphens, max 32 chars. Unambiguous inside prose and never confusable
 * with ordinary Markdown link text. */
export const RESEARCH_SOURCE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * Extract bracketed source citations such as [s1] from report markdown.
 * A bracketed span only counts when it exactly matches the id grammar and is
 * not immediately followed by `(` — that excludes ordinary Markdown links
 * like [s1](https://…) as far as practical.
 */
export function extractBracketedSourceIds(markdown: string): string[] {
  const ids: string[] = [];
  const pattern = /\[([^\[\]]{1,34})\](?!\()/g;
  for (const match of markdown.matchAll(pattern)) {
    const inner = match[1]!;
    if (RESEARCH_SOURCE_ID_PATTERN.test(inner)) ids.push(inner);
  }
  return ids;
}

/** Canonical instructions every research lane receives — via the template for
 * new bots and via runtime injection for existing saved bots whose template
 * predates this contract. Keep in sync with docs/product/employee-deliverables.md. */
export const RESEARCH_LEDGER_INSTRUCTIONS = [
  "research/sources.json must be a JSON array of source records. In each record use exactly these keys:",
  '"id" — a short stable lowercase id matching [a-z][a-z0-9-]{0,31} (such as "s1"); ids must be unique across the ledger,',
  '"title", "url" or "path" (whichever applies), "accessedAt" (ISO date when known),',
  '"evidence" (what was actually used from the source), and "accessLimitations".',
  "An empty array is valid only when no sources were genuinely available, and the report must say so.",
  "Cite sources in research/report.md as bracketed ids — [s1], [s2] — exactly as recorded in the ledger.",
  "The verifier checks structural integrity only: well-formed unique ledger entries, every ledger id cited",
  "in the report in bracketed form, and every bracketed citation resolving to a ledger id.",
  "A bare id inside a longer word or id (s1 inside s10) does not count as a citation.",
].join("\n");
