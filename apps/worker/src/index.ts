import { createDb } from "@lomi/db";
import { AnthropicExtractor } from "@lomi/extraction";
import {
  createExtractQueue,
  enqueueExtraction,
  EXTRACT_QUEUE,
  redisConnection,
  type ExtractJobData,
} from "@lomi/queue";
import { Worker } from "bullmq";
import { pino } from "pino";
import { config } from "./config.ts";
import { processVersion } from "./pipeline.ts";
import { startReconciler } from "./reconcile.ts";

const log = pino({ level: config.logLevel, base: { svc: "worker" } });
const { db, close: closeDb } = createDb(config.databaseUrl, config.concurrency + 2);
const extractor = new AnthropicExtractor({ model: config.model });
const connection = redisConnection(config.redisUrl);
const queue = createExtractQueue(connection);

const worker = new Worker<ExtractJobData>(
  EXTRACT_QUEUE,
  async (job) => {
    const out = await processVersion(
      { db, extractor, log, leaseMs: config.leaseMs, heartbeatMs: config.heartbeatMs },
      job.data.versionId,
    );
    if (out.kind === "requeued") {
      // Best effort: if this enqueue is lost, the reconciler finds the `queued` row anyway.
      await enqueueExtraction(
        queue,
        { versionId: job.data.versionId, attempt: out.attempt },
        { delayMs: out.delayMs },
      );
    }
    return out;
  },
  // BullMQ's own connection must allow an offline queue / unlimited retries for blocking commands.
  {
    connection: { ...connection, maxRetriesPerRequest: null, enableOfflineQueue: true },
    concurrency: config.concurrency,
  },
);
worker.on("failed", (job, err) =>
  log.error({ err, jobId: job?.id }, "job crashed; lease expiry + reconciler will recover it"),
);
worker.on("error", (err) => log.warn({ err }, "worker connection error"));

log.info({ model: extractor.model, concurrency: config.concurrency }, "worker started");

// Boot-time pass recovers anything a crash, restart or FLUSHALL left behind; then periodic.
const stopReconciler = startReconciler({ db, queue, log }, config.reconcileEveryMs);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "shutting down: finishing active jobs (leases cover a hard kill)");
  stopReconciler();
  await worker.close();
  await queue.close();
  await closeDb();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
