/**
 * Pure pattern finding: group repeated work events and estimate how much
 * time each group takes. No I/O, so every rule has a plain unit test.
 */
import {
  AGENT_BUILDER_LIMITS,
  type WorkEventSourceKind,
  type WorkEvidence,
  type WorkPatternCadence,
} from "@shiba/shared";

export interface WorkEvent {
  sourceKind: WorkEventSourceKind;
  sourceId: string;
  actorId: string;
  text: string;
  at: number;
}

export interface PatternCandidate {
  fingerprint: string;
  title: string;
  cadence: WorkPatternCadence;
  eventCount: number;
  weeks: number;
  actorCount: number;
  perWeek: number;
  minutesEach: number;
  hoursPerWeek: number;
  basis: string;
  evidence: WorkEvidence[];
  schedule: { cron: string; timezone: string };
}

const DAY_MS = 24 * 60 * 60_000;
const WEEK_MS = 7 * DAY_MS;
/** Word overlap needed to join two events. Lower than the routine suggestion's 0.8, because team work is phrased more freely. */
export const PATTERN_SIMILARITY = 0.5;

const STOP_WORDS = new Set([
  "a", "an", "and", "the", "to", "for", "of", "in", "on", "at", "by", "with", "from", "is", "are", "be",
  "please", "can", "you", "me", "my", "our", "we", "it", "this", "that", "these", "those", "i", "so", "as",
  "today", "tomorrow", "yesterday", "now", "new", "up", "out", "all", "any", "some", "do", "make",
]);

/** Minutes a person spends on one occurrence, before the length adjustment. */
const BASE_MINUTES: Record<WorkEventSourceKind, number> = {
  run: 30,
  learning_turn: 20,
  brain_claim: 45,
};

export function patternTokens(text: string): Set<string> {
  return new Set(
    text.toLowerCase()
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/\b\d+([.,:/-]\d+)*\b/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
  );
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function fingerprintOf(tokens: Iterable<string>): string {
  const text = [...tokens].sort().slice(0, 12).join(" ");
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return `p${hash.toString(36)}`;
}

/** Median gap between sorted times, in days. */
function medianGapDays(times: readonly number[]): number {
  if (times.length < 2) return Number.POSITIVE_INFINITY;
  const gaps = times.slice(1).map((time, index) => (time - times[index]!) / DAY_MS).sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[middle]! : (gaps[middle - 1]! + gaps[middle]!) / 2;
}

export function cadenceOf(times: readonly number[]): WorkPatternCadence {
  const gap = medianGapDays([...times].sort((a, b) => a - b));
  if (gap <= 1.5) return "daily";
  if (gap <= 10) return "weekly";
  if (gap <= 40) return "monthly";
  return "irregular";
}

function mostCommon(values: readonly number[], fallback: number): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = fallback;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && value < best)) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/**
 * A schedule one hour before the usual time of the work, in UTC. The owner
 * can change it before the test. Never more often than once a day.
 */
export function suggestedSchedule(times: readonly number[], cadence: WorkPatternCadence): { cron: string; timezone: string } {
  const dates = times.map((time) => new Date(time));
  const hour = (mostCommon(dates.map((date) => date.getUTCHours()), 9) + 23) % 24;
  if (cadence === "daily") return { cron: `0 ${hour} * * 1-5`, timezone: "UTC" };
  if (cadence === "monthly") return { cron: `0 ${hour} ${mostCommon(dates.map((date) => date.getUTCDate()), 1)} * *`, timezone: "UTC" };
  return { cron: `0 ${hour} * * ${mostCommon(dates.map((date) => date.getUTCDay()), 1)}`, timezone: "UTC" };
}

export function estimateMinutes(events: readonly WorkEvent[]): number {
  if (events.length === 0) return 0;
  const total = events.reduce((sum, event) => {
    const words = event.text.split(/\s+/).filter(Boolean).length;
    // Longer asks usually mean longer work; cap the extra at one hour.
    return sum + BASE_MINUTES[event.sourceKind] + Math.min(60, Math.floor(words / 20) * 5);
  }, 0);
  return Math.round(total / events.length);
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Group events, keep groups that repeat across weeks, and rank them by
 * estimated hours per week. `windowDays` is the scan window the events came from.
 */
export function findPatterns(
  events: readonly WorkEvent[],
  options: { windowDays?: number; limit?: number; similarity?: number } = {},
): PatternCandidate[] {
  const windowDays = options.windowDays ?? AGENT_BUILDER_LIMITS.scanWindowDays;
  const limit = options.limit ?? AGENT_BUILDER_LIMITS.maxPatternsPerScan;
  const similarity = options.similarity ?? PATTERN_SIMILARITY;
  const groups: Array<{ tokens: Set<string>; seed: string; events: WorkEvent[] }> = [];
  const ordered = [...events]
    .filter((event) => event.text.trim())
    .sort((a, b) => a.at - b.at || a.sourceId.localeCompare(b.sourceId));
  for (const event of ordered) {
    const tokens = patternTokens(event.text);
    if (tokens.size === 0) continue;
    let best: (typeof groups)[number] | undefined;
    let bestScore = 0;
    for (const group of groups) {
      const score = jaccard(group.tokens, tokens);
      if (score >= similarity && score > bestScore) {
        best = group;
        bestScore = score;
      }
    }
    if (best) best.events.push(event);
    else groups.push({ tokens, seed: event.text, events: [event] });
  }
  const weeksInWindow = Math.max(1, windowDays / 7);
  const candidates: PatternCandidate[] = [];
  for (const group of groups) {
    const times = group.events.map((event) => event.at);
    const weeks = new Set(times.map((time) => Math.floor(time / WEEK_MS))).size;
    if (group.events.length < AGENT_BUILDER_LIMITS.minEventsPerPattern || weeks < AGENT_BUILDER_LIMITS.minWeeksPerPattern) continue;
    const cadence = cadenceOf(times);
    const perWeek = Math.round((group.events.length / weeksInWindow) * 10) / 10;
    const minutesEach = estimateMinutes(group.events);
    const hoursPerWeek = Math.round((perWeek * minutesEach / 60) * 10) / 10;
    const actorCount = new Set(group.events.map((event) => event.actorId)).size;
    candidates.push({
      fingerprint: fingerprintOf(group.tokens),
      title: clip(group.seed, 80),
      cadence,
      eventCount: group.events.length,
      weeks,
      actorCount,
      perWeek,
      minutesEach,
      hoursPerWeek,
      basis: `${plural(group.events.length, "time")} in ${plural(weeks, "week")}, about ${perWeek} a week. About ${minutesEach} minutes each, estimated from the length of the work. An estimate, not a measurement.`,
      evidence: group.events.slice(-20).map((event) => ({
        sourceKind: event.sourceKind,
        sourceId: event.sourceId,
        at: event.at,
        excerpt: clip(event.text, AGENT_BUILDER_LIMITS.excerptChars),
      })),
      schedule: suggestedSchedule(times, cadence),
    });
  }
  return candidates
    .sort((a, b) => b.hoursPerWeek - a.hoursPerWeek || b.eventCount - a.eventCount || a.fingerprint.localeCompare(b.fingerprint))
    .slice(0, limit);
}
