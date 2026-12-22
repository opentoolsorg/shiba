/**
 * Brain extraction consumer on the shared ingest queue (`shiba-ingest`). Knowledge ingestion
 * (`knowledge/knowledge-ingest-queue.ts`) and provider sync (`sync-queue.ts`) share the queue;
 * each consumer ignores messages it cannot parse, and this one only takes `type: "brain-extract"`.
 */
import { registerQueueHandler } from "../platform/queues.js";
import { parseBrainExtractMessage } from "./brain-ingest.js";
import { runBrainExtractionWrite } from "./brain-writer.js";

const INGEST_QUEUE_NAMES = ["shiba-ingest", "shiba-ingest-dogfood"] as const;

for (const queueName of INGEST_QUEUE_NAMES) {
  registerQueueHandler(queueName, async (message, env) => {
    const brain = parseBrainExtractMessage(message.body);
    if (!brain) return;
    // Runs through the workspace's writer, so its inserts never interleave with review actions.
    await runBrainExtractionWrite(env, brain);
  });
}
