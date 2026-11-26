/**
 * The brief's failure drills, against real Postgres + real Redis:
 * FLUSHALL, a worker killed mid-extraction, Redis down at upload time, a dead job blocking re-add.
 */
import { readFileSync } from "node:fs";
import { createDocument, documentVersions, extractedValues } from "@lomi/db";
import { createTestDatabase, type TestDatabase } from "@lomi/db/testing";
import { FakeExtractor } from "@lomi/extraction";
import {
  createExtractQueue,
  enqueueExtraction,
  EXTRACT_QUEUE,
  extractJobId,
  redisConnection,
  type ExtractJobData,
  type ExtractQueue,
} from "@lomi/queue";
import { Worker } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { pino } from "pino";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { INVOICE_V1_OUT } from "../../../packages/domain/test/llm-outputs.ts";
import { processVersion } from "../src/pipeline.ts";
import { reconcileOnce } from "../src/reconcile.ts";

// Isolated Redis DB so tests never touch a dev worker's queue.
const redisUrl = (() => {
  const u = new URL(process.env.REDIS_URL ?? "redis://localhost:56379");
  u.pathname = "/15";
  return u.toString();
})();

const log = pino({ level: "silent" });
const V1 = new Uint8Array(
  readFileSync(new URL("../../../fixtures/documents/invoice-001.pdf", import.meta.url)),
);

let t: TestDatabase;
let queue: ExtractQueue;
let redis: Redis;
let worker: Worker<ExtractJobData> | null = null;
let n = 0;
let m = 0;

const model = () => new FakeExtractor(() => ({ fields: INVOICE_V1_OUT }), `fake-recovery-${++m}`);

async function newDoc() {
  const id = `doc-r${++n}`;
  const bytes = new Uint8Array([...V1, ...new TextEncoder().encode(`\n%${id}\n`)]);
  return (await createDocument(t.db, { id, type: "invoice", title: id, bytes })).version;
}
const row = async (id: string) =>
  (await t.db.select().from(documentVersions).where(eq(documentVersions.id, id)))[0]!;
const valueCount = async (id: string) =>
  (await t.db.select().from(extractedValues).where(eq(extractedValues.versionId, id))).length;
const ageQueued = (id: string) =>
  t.db
    .update(documentVersions)
    .set({ updatedAt: sql`now() - interval '1 minute'` })
    .where(eq(documentVersions.id, id));

function startWorker() {
  const extractor = model();
  worker = new Worker<ExtractJobData>(
    EXTRACT_QUEUE,
    async (job) => processVersion({ db: t.db, extractor, log }, job.data.versionId),
    {
      connection: {
        ...redisConnection(redisUrl),
        maxRetriesPerRequest: null,
        enableOfflineQueue: true,
      },
    },
  );
  return extractor;
}

async function until(cond: () => Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condition not met in time");
}

// A fresh database per test: the reconciler scans everything, so tests must not see each other.
beforeEach(async () => {
  t = await createTestDatabase();
});
beforeAll(async () => {
  queue = createExtractQueue(redisConnection(redisUrl));
  redis = new Redis(redisUrl);
  await redis.flushdb();
});
afterEach(async () => {
  await worker?.close();
  worker = null;
  await redis.flushdb();
  await t?.drop();
});
afterAll(async () => {
  await queue?.close();
  redis?.disconnect();
});

describe("Redis flush is not a disaster", () => {
  it("FLUSHALL with queued work: the reconciler re-enqueues from Postgres and everything completes", async () => {
    const a = await newDoc();
    const b = await newDoc();
    await enqueueExtraction(queue, { versionId: a.id, attempt: 0 });
    await enqueueExtraction(queue, { versionId: b.id, attempt: 0 });

    await redis.flushdb(); // the drill (scoped to our test DB)
    expect(await queue.getJob(extractJobId(a.id, 0))).toBeUndefined();

    await Promise.all([ageQueued(a.id), ageQueued(b.id)]);
    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ enqueued: 2 });

    startWorker();
    await until(
      async () =>
        (await row(a.id)).status === "extracted" && (await row(b.id)).status === "extracted",
    );
    expect(await valueCount(a.id)).toBe(5);
  });

  it("FLUSHALL mid-extraction + worker killed: lease expires, version re-queued, completes, no duplicates", async () => {
    const v = await newDoc();
    // A worker claimed it and then died (container killed): extracting, lease already expired.
    await t.db
      .update(documentVersions)
      .set({ status: "extracting", attempt: 1, leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(documentVersions.id, v.id));
    await redis.flushdb();

    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({
      leaseRequeued: 1,
      enqueued: 1,
    });
    expect(await row(v.id)).toMatchObject({ status: "queued", autoRetries: 1 });

    startWorker();
    await until(async () => (await row(v.id)).status === "extracted");
    expect(await row(v.id)).toMatchObject({ attempt: 2, lastError: null });
    expect(await valueCount(v.id)).toBe(5);
  });
});

describe("never stuck in extracting", () => {
  it("a worker that keeps dying exhausts the auto-retry budget and ends visibly failed", async () => {
    const v = await newDoc();
    await t.db
      .update(documentVersions)
      .set({
        status: "extracting",
        attempt: 3,
        autoRetries: 2,
        leaseExpiresAt: sql`now() - interval '1 second'`,
      })
      .where(eq(documentVersions.id, v.id));
    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ leaseFailed: 1 });
    expect(await row(v.id)).toMatchObject({
      status: "failed",
      lastError: expect.stringMatching(/retry manually/),
    });
  });

  it("a live lease is left alone", async () => {
    const v = await newDoc();
    await t.db
      .update(documentVersions)
      .set({ status: "extracting", attempt: 1, leaseExpiresAt: sql`now() + interval '1 minute'` })
      .where(eq(documentVersions.id, v.id));
    await reconcileOnce({ db: t.db, queue, log });
    expect(await row(v.id)).toMatchObject({ status: "extracting", autoRetries: 0 });
  });
});

describe("enqueue gaps", () => {
  it("Redis down at upload: version stays queued; the next reconcile enqueues it", async () => {
    const down = createExtractQueue(redisConnection("redis://localhost:1")); // nothing listens here
    down.on("error", () => {});
    const v = await newDoc();
    const started = Date.now();
    expect(await enqueueExtraction(down, { versionId: v.id, attempt: 0 })).toBe(false); // never throws...
    expect(Date.now() - started).toBeLessThan(2_000); // ...and never hangs the upload
    await down.close().catch(() => {});

    expect((await row(v.id)).status).toBe("queued");
    await ageQueued(v.id);
    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ enqueued: 1 });
    expect(await queue.getJob(extractJobId(v.id, 0))).toBeDefined();
  });

  it("recently queued versions are left to their uploader (grace period); live jobs aren't duplicated", async () => {
    const v = await newDoc();
    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ enqueued: 0 }); // within grace
    await enqueueExtraction(queue, { versionId: v.id, attempt: 0 });
    await ageQueued(v.id);
    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ enqueued: 0 }); // job is live
  });

  it("a dead (failed) job with the same id is replaced instead of blocking the re-add", async () => {
    const v = await newDoc();
    // A processor that crashes before claiming (e.g. DB briefly unreachable): the BullMQ job
    // ends `failed` while the version is still `queued` with the same attempt => same job id.
    worker = new Worker<ExtractJobData>(
      EXTRACT_QUEUE,
      async () => {
        throw new Error("db unreachable");
      },
      {
        connection: {
          ...redisConnection(redisUrl),
          maxRetriesPerRequest: null,
          enableOfflineQueue: true,
        },
      },
    );
    await enqueueExtraction(queue, { versionId: v.id, attempt: 0 });
    await until(
      async () => (await (await queue.getJob(extractJobId(v.id, 0)))?.getState()) === "failed",
    );
    await worker.close();
    worker = null;

    await ageQueued(v.id);
    expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({
      enqueued: 1,
      enqueueFailed: 0,
    });
    expect(await (await queue.getJob(extractJobId(v.id, 0)))!.getState()).toBe("waiting");

    startWorker();
    await until(async () => (await row(v.id)).status === "extracted");
  });
});

describe("single reconciler at a time", () => {
  it("while another replica holds the reconcile lock, a tick skips the Postgres pass", async () => {
    const other = await t.pool.connect();
    try {
      await other.query("begin");
      await other.query("select pg_advisory_xact_lock(74201)");
      expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ skipped: true });
      await other.query("commit");
      expect(await reconcileOnce({ db: t.db, queue, log })).toMatchObject({ skipped: false });
    } finally {
      other.release();
    }
  });
});
