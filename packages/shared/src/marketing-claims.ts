/**
 * Canonical marketing claims-ledger contract shared by the role template
 * (frontend), the deliverable instruction injection (backend runtime) and the
 * capture-time validator (backend). One source of truth so the three cannot
 * drift: the agent is told exactly what the verifier checks.
 */

/** Same conservative id grammar as the research source ledger: lowercase
 * letter start, lowercase alphanumerics and hyphens, max 32 chars. */
export const MARKETING_CLAIM_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * Extract bracketed claim citations such as [c1] from marketing markdown.
 * A bracketed span only counts when it exactly matches the id grammar and is
 * not immediately followed by `(` — that excludes ordinary Markdown links
 * like [c1](https://…) as far as practical.
 */
export function extractBracketedClaimIds(markdown: string): string[] {
  const ids: string[] = [];
  const pattern = /\[([^\[\]]{1,34})\](?!\()/g;
  for (const match of markdown.matchAll(pattern)) {
    const inner = match[1]!;
    if (MARKETING_CLAIM_ID_PATTERN.test(inner)) ids.push(inner);
  }
  return ids;
}

/** Required markdown sections in marketing/brief.md, matched as headings. */
export const MARKETING_BRIEF_REQUIRED_SECTIONS = [
  "audience and objective",
  "positioning",
  "supported claims",
  "unsupported claims",
  "evidence and checks",
] as const;

/** Required markdown sections in marketing/campaign.md, matched as headings. */
export const MARKETING_CAMPAIGN_REQUIRED_SECTIONS = [
  "copy",
  "alternatives",
  "calls to action",
  "review checklist",
] as const;

/** Canonical instructions every marketing lane receives — via the template for
 * new bots and via runtime injection for existing saved bots whose template
 * predates this contract. Keep in sync with docs/product/employee-deliverables.md. */
export const MARKETING_CLAIMS_INSTRUCTIONS = [
  "marketing/claims.json must be a JSON array of claim records. In each record use exactly these keys:",
  '"id" — a short stable lowercase id matching [a-z][a-z0-9-]{0,31} (such as "c1"); ids must be unique across the ledger,',
  '"claim" — one factual product or brand assertion made in the brief or campaign copy,',
  '"support" — a non-empty array of the supplied facts backing the claim: repository file paths or provided source URLs.',
  "A claim with empty or missing support is an unsupported claim and fails verification; list it under Unsupported claims instead.",
  "Cite claims in marketing/brief.md and marketing/campaign.md as bracketed ids — [c1], [c2] — exactly as recorded in the ledger.",
  "The verifier checks structural integrity only: well-formed unique ledger entries, every claim supported, every ledger id cited",
  "in bracketed form, every bracketed citation resolving to a ledger id, and the required sections present in both files.",
  "marketing/brief.md must carry these section headings: Audience and objective; Positioning; Supported claims; Unsupported claims; Evidence and checks.",
  "marketing/campaign.md must carry these section headings: Copy; Alternatives; Calls to action; Review checklist.",
  "A bare id inside a longer word or id (c1 inside c10) does not count as a citation.",
].join("\n");
