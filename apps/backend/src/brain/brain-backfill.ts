/**
 * Reads the files and notes a workspace had before it turned the brain on. New ones are read when
 * they are saved (`knowledge-ingestion.ts`); both ways go through `scheduleBrainExtraction`, which
 * records each version it queues (`brain-source-reads.ts`). A version whose job never finished is
 * queued again after a day.
 */
import type { BrainExtractMessage } from "@shiba/shared";
import type { Env } from "../env.js";
import { companyBrainEnabled, scheduleBrainExtraction } from "./brain-ingest.js";
import { BrainSourceReads } from "./brain-source-reads.js";

/** Uploads wait on the same queue, so one run adds only this many jobs to it. */
export const BRAIN_BACKFILL_PER_TICK = 20;
/** With no queue each job runs inside the scheduled run itself. */
const PER_TICK_WITHOUT_QUEUE = 2;

export async function tickBrainBackfill(env: Env): Promise<number> {
  if (!companyBrainEnabled(env) || !env.AGENT_AUDIT) return 0;
  const sources = await new BrainSourceReads(env.AGENT_AUDIT).unreadSources(
    env.INGEST_QUEUE ? BRAIN_BACKFILL_PER_TICK : PER_TICK_WITHOUT_QUEUE,
  );
  for (const source of sources) {
    const message: BrainExtractMessage = { type: "brain-extract", ...source };
    await scheduleBrainExtraction(env, message);
  }
  return sources.length;
}
