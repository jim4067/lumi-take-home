/**
 * The reconciler re-derives Redis from Postgres. It is why a FLUSHALL, a lost enqueue, Redis
 * being down during an upload, or a worker killed mid-extraction are all harmless:
 *
 *   1. `extracting` whose lease expired  -> the worker died. Back to `queued` (costs one
 *      auto-retry) or, if the budget is spent, `failed` with a reason the user can see.
 *   2. `queued` older than a grace period with no live BullMQ job -> enqueue it again.
 *
 * Runs on worker boot and every RECONCILE_EVERY_MS. A transaction-scoped advisory lock means only
 * one worker replica does the Postgres part per tick; duplicate enqueues are harmless anyway
 * because job ids are deterministic per (version, attempt).
 */
import { documents, documentVersions, type Db } from "@lomi/db";
import { enqueueExtraction, extractJobId, type ExtractQueue } from "@lomi/queue";
import { and, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { Logger } from "pino";

const LOCK_KEY = 74_201; // arbitrary constant shared by all worker replicas

export interface ReconcileDeps {
  db: Db;
  queue: ExtractQueue;
  log: Logger;
  maxAutoRetries?: number;
  queuedGraceMs?: number;
}

export interface ReconcileResult {
  skipped: boolean;
  leaseRequeued: number;
  leaseFailed: number;
  enqueued: number;
  enqueueFailed: number;
}

export async function reconcileOnce(deps: ReconcileDeps): Promise<ReconcileResult> {
  const { db, queue, log } = deps;
  const maxAutoRetries = deps.maxAutoRetries ?? 2;
  const graceSecs = (deps.queuedGraceMs ?? 10_000) / 1000;

  const db1 = await db.transaction(async (tx) => {
    const [{ locked } = { locked: false }] = (
      await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(${LOCK_KEY}) as locked`,
      )
    ).rows;
    if (!locked) return null;

    const expired = and(
      eq(documentVersions.status, "extracting"),
      lt(documentVersions.leaseExpiresAt, sql`now()`),
    );
    const requeued = await tx
      .update(documentVersions)
      .set({
        status: "queued",
        autoRetries: sql`${documentVersions.autoRetries} + 1`,
        leaseExpiresAt: null,
        lastError: "Worker stopped mid-extraction; retrying",
        updatedAt: sql`now()`,
      })
      .where(and(expired, lt(documentVersions.autoRetries, maxAutoRetries)))
      .returning({ id: documentVersions.id, documentId: documentVersions.documentId });
    const failed = await tx
      .update(documentVersions)
      .set({
        status: "failed",
        leaseExpiresAt: null,
        lastError: "Worker stopped mid-extraction repeatedly; retry manually",
        updatedAt: sql`now()`,
      })
      .where(and(expired, gte(documentVersions.autoRetries, maxAutoRetries)))
      .returning({ id: documentVersions.id, documentId: documentVersions.documentId });

    const touchedDocs = [...requeued, ...failed].map((r) => r.documentId);
    if (touchedDocs.length > 0) {
      await tx
        .update(documents)
        .set({ updatedAt: sql`now()` })
        .where(inArray(documents.id, touchedDocs));
    }

    // Everything queued long enough that its uploader/worker should already have enqueued it,
    // plus whatever we just re-queued.
    const stale = lt(documentVersions.updatedAt, sql`now() - make_interval(secs => ${graceSecs})`);
    const queued = await tx
      .select({ id: documentVersions.id, attempt: documentVersions.attempt })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.status, "queued"),
          requeued.length > 0
            ? or(
                stale,
                inArray(
                  documentVersions.id,
                  requeued.map((r) => r.id),
                ),
              )
            : stale,
        ),
      );
    return { requeued: requeued.length, failed: failed.length, queued };
  });

  if (!db1)
    return { skipped: true, leaseRequeued: 0, leaseFailed: 0, enqueued: 0, enqueueFailed: 0 };

  let enqueued = 0;
  let enqueueFailed = 0;
  for (const v of db1.queued) {
    try {
      const job = await queue.getJob(extractJobId(v.id, v.attempt));
      if (job) {
        const state = await job.getState();
        if (state !== "completed" && state !== "failed" && state !== "unknown") continue; // live job
        await job.remove(); // a dead job with our id would block the re-add
      }
    } catch {
      enqueueFailed++;
      continue;
    }
    if (await enqueueExtraction(queue, { versionId: v.id, attempt: v.attempt })) enqueued++;
    else enqueueFailed++;
  }

  const result = {
    skipped: false,
    leaseRequeued: db1.requeued,
    leaseFailed: db1.failed,
    enqueued,
    enqueueFailed,
  };
  if (db1.requeued || db1.failed || enqueued || enqueueFailed) log.info(result, "reconciled");
  return result;
}

/** Boot + periodic loop. Never overlaps itself; errors are logged, never fatal. */
export function startReconciler(deps: ReconcileDeps, everyMs: number): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await reconcileOnce(deps);
    } catch (err) {
      deps.log.warn({ err }, "reconcile tick failed; will retry next tick");
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  return () => clearInterval(timer);
}
