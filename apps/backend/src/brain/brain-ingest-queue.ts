/**
 * Brain extraction consumer on the shared ingest queue (`shiba-ingest`). Knowledge ingestion
 * (`knowledge/knowledge-ingest-queue.ts`) and provider sync (`sync-queue.ts`) share the queue;
 * each consumer ignores messages it cannot parse, and this one only takes `type: "brain-extract"`.
 */
import { registerQueueHandler } from "../platform/queues.js";
import { parseBrainExtractMessage, runBrainExtraction } from "./brain-ingest.js";

const INGEST_QUEUE_NAMES = ["shiba-ingest", "shiba-ingest-dogfood"] as const;

for (const queueName of INGEST_QUEUE_NAMES) {
  registerQueueHandler(queueName, async (message, env) => {
    const brain = parseBrainExtractMessage(message.body);
    if (!brain) return;
    await runBrainExtraction(env, brain);
  });
}
