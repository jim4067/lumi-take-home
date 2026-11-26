/**
 * The only thing that crosses Redis: "version X, attempt N may need work". Everything a user can
 * see lives in Postgres; a lost job is re-derived by the reconciler from `queued` rows.
 */
import { Queue, type ConnectionOptions } from "bullmq";

export const EXTRACT_QUEUE = "extract";

export interface ExtractJobData {
  versionId: string;
  attempt: number;
}

/** Deterministic id => re-adding the same (version, attempt) is a no-op while the job exists.
 *  BullMQ forbids ':' in custom ids. */
export const extractJobId = (versionId: string, attempt: number) => `${versionId}.a${attempt}`;

export function redisConnection(
  url = process.env.REDIS_URL ?? "redis://localhost:56379",
): ConnectionOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
    ...(u.pathname.length > 1 ? { db: Number(u.pathname.slice(1)) } : {}),
    // Fail fast instead of buffering commands forever when Redis is down: callers treat enqueue
    // as best-effort and the reconciler repairs it.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  };
}

export function createExtractQueue(connection: ConnectionOptions = redisConnection()) {
  return new Queue<ExtractJobData>(EXTRACT_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 1, // retry policy lives in Postgres, so a FLUSHALL can't erase it
      removeOnComplete: true,
      removeOnFail: { count: 1000 },
    },
  });
}

export type ExtractQueue = ReturnType<typeof createExtractQueue>;

/**
 * Best-effort enqueue. Never throws and never hangs: if Redis is unreachable BullMQ would wait for
 * the connection indefinitely, so we cap it. On failure the version simply stays `queued` in
 * Postgres and the reconciler enqueues it on its next tick, so an upload stays instant even with
 * Redis down.
 */
export async function enqueueExtraction(
  queue: ExtractQueue,
  job: ExtractJobData,
  opts: { delayMs?: number; timeoutMs?: number } = {},
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), opts.timeoutMs ?? 1_000);
  });
  try {
    const added = queue
      .add("extract", job, {
        jobId: extractJobId(job.versionId, job.attempt),
        delay: opts.delayMs ?? 0,
      })
      .then(() => true as const);
    added.catch(() => {}); // a late rejection after the timeout must not become unhandled
    return await Promise.race([added, timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
