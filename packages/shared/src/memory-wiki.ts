/**
 * Read-only memory-wiki wire contracts. The backend projects existing memory
 * fact/session rows into these shapes; the wiki never writes memory state.
 * Timestamps are epoch milliseconds and dates are UTC `yyyy-mm-dd`.
 */

export interface MemoryWikiClaim {
  id: string;
  text: string;
  factSource: string;
  agent: string;
  createdAt: number;
  /** Run id recovered from deterministic distilled fact ids, when present. */
  sourceRunId: string | null;
  /** Session row confirming that run id in this viewer's visible run history. */
  sourceSessionId: string | null;
  subjectId: string;
}

export interface MemoryWikiSubjectSummary {
  id: string;
  title: string;
  claimCount: number;
  runCount: number;
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface MemoryWikiSubject extends MemoryWikiSubjectSummary {
  runIds: string[];
  claims: MemoryWikiClaim[];
}

export interface MemoryWikiDayEntry {
  id: string;
  kind: "run" | "claim";
  at: number;
  title: string;
  summary: string;
  sourceRunId: string | null;
  claimIds: string[];
}

export interface MemoryWikiDaySummary {
  date: string;
  entryCount: number;
  runCount: number;
  claimCount: number;
}

export interface MemoryWikiDay extends MemoryWikiDaySummary {
  entries: MemoryWikiDayEntry[];
  claims: MemoryWikiClaim[];
}

export interface MemoryWikiAudit {
  filePath: "MEMORY.md";
  format: "unified-diff";
  /** The diff materializes the current generated file; it is not a mutation journal. */
  baseline: "empty-projection";
  diff: string;
  limitations: string[];
}

export interface MemoryWikiTotals {
  claims: number;
  subjects: number;
  runs: number;
  days: number;
}

export interface MemoryWikiIndexResponse {
  generatedAt: number;
  subjects: MemoryWikiSubjectSummary[];
  days: MemoryWikiDaySummary[];
  audit: MemoryWikiAudit;
  totals: MemoryWikiTotals;
}

export interface MemoryWikiSubjectResponse {
  generatedAt: number;
  subject: MemoryWikiSubject;
}

export interface MemoryWikiDayResponse {
  generatedAt: number;
  day: MemoryWikiDay;
}
