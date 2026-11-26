/**
 * The API end to end, in-process (app.request), against real Postgres + Redis (db 15).
 * Extraction is driven by calling the worker pipeline directly with a fake model, so the HTTP
 * flow, the DB and the carry-over are all real.
 */
import { readFileSync } from "node:fs";
import {
  ApiError,
  DocumentDetail,
  DocumentSummary,
  Progress,
  UploadResponse,
  Value,
} from "@lomi/contracts";
import { createTestDatabase, type TestDatabase } from "@lomi/db/testing";
import { createExtractQueue, extractJobId, redisConnection, type ExtractQueue } from "@lomi/queue";
import { Redis } from "ioredis";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { INVOICE_V1_OUT, INVOICE_V2_OUT } from "../../../packages/domain/test/llm-outputs.ts";
import { FakeExtractor } from "../../../packages/extraction/src/fake.ts";
import { processVersion } from "../../worker/src/pipeline.ts";
import { createApp } from "../src/app.ts";

const redisUrl = (() => {
  const u = new URL(process.env.REDIS_URL ?? "redis://localhost:56379");
  u.pathname = "/15";
  return u.toString();
})();
const fixture = (f: string) =>
  readFileSync(new URL(`../../../fixtures/documents/${f}`, import.meta.url));
let tag = 0;
/** Unique bytes per upload (trailing PDF comment), same parsed text. */
const pdfFile = (f: string, name = f) =>
  new File([fixture(f), `\n%${++tag}\n`], name, { type: "application/pdf" });

let t: TestDatabase;
let queue: ExtractQueue;
let redis: Redis;
let app: ReturnType<typeof createApp>;
const model = new FakeExtractor(
  (r) => ({ fields: r.text.includes("(REVISED)") ? INVOICE_V2_OUT : INVOICE_V1_OUT }),
  "fake-api",
);
const log = pino({ level: "silent" });

beforeAll(async () => {
  t = await createTestDatabase();
  queue = createExtractQueue(redisConnection(redisUrl));
  redis = new Redis(redisUrl);
  await redis.flushdb();
  app = createApp({ db: t.db, queue });
});
afterAll(async () => {
  await redis?.flushdb();
  redis?.disconnect();
  await queue?.close();
  await t?.drop();
});

async function call<T>(
  schema: z.ZodType<T>,
  path: string,
  init?: RequestInit & { json?: unknown },
) {
  const { json, ...rest } = init ?? {};
  const res = await app.request(`/api${path}`, {
    ...rest,
    ...(json !== undefined
      ? { body: JSON.stringify(json), headers: { "content-type": "application/json" } }
      : {}),
  });
  const body = res.status === 304 ? null : await res.json();
  return { res, status: res.status, body: (res.ok ? schema.parse(body) : body) as T, raw: body };
}
const upload = (path: string, form: Record<string, string | File>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(form)) fd.append(k, v);
  return call(UploadResponse, path, { method: "POST", body: fd });
};
const extract = (versionId: string) =>
  processVersion({ db: t.db, extractor: model, log }, versionId);
const detail = (id: string, q = "") => call(DocumentDetail, `/documents/${id}${q}`);
const review = (valueId: string, json: unknown) =>
  call(Value, `/values/${valueId}/review`, { method: "POST", json });

describe("uploads", () => {
  it("POST /documents answers immediately with 202 queued and enqueues one job", async () => {
    const started = performance.now();
    const r = await upload("/documents", { type: "invoice", file: pdfFile("invoice-001.pdf") });
    expect(performance.now() - started).toBeLessThan(500);
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({
      deduplicated: false,
      version: { versionNo: 1, status: "queued" },
    });
    expect(r.body.document.title).toBe("invoice-001"); // from filename when no title given
    expect(await queue.getJob(extractJobId(r.body.version.id, 0))).toBeDefined();
  });

  it("re-uploading identical bytes is deduplicated: 200, same document, no new job", async () => {
    const file = pdfFile("lease-excerpt-001.pdf");
    const first = await upload("/documents", { type: "lease", title: "Lease", file });
    await redis.flushdb();
    const again = await upload("/documents", { type: "lease", title: "Lease again", file });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      deduplicated: true,
      document: { id: first.body.document.id },
    });
    expect(await redis.dbsize()).toBe(0);
  });

  it.each([
    ["not a PDF", { type: "invoice", file: new File(["hello"], "x.pdf") }, 415, "not_a_pdf"],
    ["unknown type", { type: "receipt", file: pdfFile("invoice-001.pdf") }, 400, "bad_type"],
    ["missing file", { type: "invoice" }, 400, "missing_file"],
  ] as const)("rejects %s", async (_n, form, status, code) => {
    const r = await upload("/documents", form as Record<string, string | File>);
    expect(r.status).toBe(status);
    expect(ApiError.parse(r.raw).error.code).toBe(code);
  });

  it("still answers 202 quickly when Redis is down (the reconciler will enqueue it)", async () => {
    const down = createExtractQueue(redisConnection("redis://localhost:1"));
    down.on("error", () => {});
    const offline = createApp({ db: t.db, queue: down });
    const fd = new FormData();
    fd.append("type", "invoice");
    fd.append("file", pdfFile("invoice-001.pdf"));
    const started = performance.now();
    const res = await offline.request("/api/documents", { method: "POST", body: fd });
    expect(res.status).toBe(202);
    expect(performance.now() - started).toBeLessThan(2_500);
    await down.close().catch(() => {});
  });
});

describe("the acceptance scenario over HTTP", () => {
  it("v1 extracted + approved -> upload v2 -> exactly 2 values to review, v1 still readable", async () => {
    const up = await upload("/documents", {
      type: "invoice",
      title: "Meridian",
      file: pdfFile("invoice-001.pdf"),
    });
    const docId = up.body.document.id;

    const queued = await detail(docId);
    expect(queued.body).toMatchObject({
      version: { status: "queued", isCurrent: true },
      values: [],
      progress: null,
    });

    await extract(up.body.version.id);
    const d1 = await detail(docId);
    expect(d1.body.values).toHaveLength(5);
    expect(d1.body.progress).toMatchObject({ total: 5, pending: 5, gaps: 0 });
    for (const v of d1.body.values) {
      expect(d1.body.version.parsedText!.slice(v.evidenceStart!, v.evidenceEnd!)).toBe(v.evidence);
      expect((await review(v.id, { action: "approve" })).status).toBe(200);
    }

    const up2 = await upload(`/documents/${docId}/versions`, {
      file: pdfFile("invoice-001.v2.pdf"),
    });
    expect(up2.status).toBe(202);
    expect(up2.body).toMatchObject({
      version: { versionNo: 2, status: "queued" },
      supersededVersionNo: null,
    });
    await extract(up2.body.version.id);

    const d2 = await detail(docId);
    expect(d2.body.version).toMatchObject({ versionNo: 2, baseVersionNo: 1, isCurrent: true });
    expect(d2.body.progress).toEqual({
      versionNo: 2,
      total: 5,
      pending: 2,
      approved: 0,
      corrected: 0,
      carriedOver: 3,
      gaps: 0,
      changed: 2,
    });
    const byField = Object.fromEntries(d2.body.values.map((v) => [v.field, v]));
    expect(byField.total_amount).toMatchObject({
      value: "6126.45",
      reviewStatus: "pending",
      changed: true,
      previous: {
        versionNo: 1,
        value: "5230.29",
        effectiveValue: "5230.29",
        latestReview: { action: "approve" },
      },
    });
    expect(byField.invoice_number).toMatchObject({
      reviewStatus: "carried_over",
      changed: false,
      latestReview: { action: "approve", carriedFromVersionNo: 1 },
    });

    // the list agrees
    const list = await call(z.array(DocumentSummary), "/documents");
    expect(list.body.find((d) => d.id === docId)).toMatchObject({
      currentVersion: { versionNo: 2, status: "extracted" },
      progress: { carriedOver: 3, pending: 2 },
    });

    // v1 is still fully readable and untouched...
    const old = await detail(docId, "?version=1");
    expect(old.body.version).toMatchObject({ versionNo: 1, isCurrent: false });
    expect(old.body.values.every((v) => v.reviewStatus === "approved")).toBe(true);
    // ...but read-only
    const stale = await review(old.body.values[0]!.id, { action: "approve" });
    expect(stale.status).toBe(409);
    expect(ApiError.parse(stale.raw).error.code).toBe("not_current");

    const p = await call(Progress, `/documents/${docId}/progress?version=1`);
    expect(p.body).toMatchObject({ versionNo: 1, approved: 5 });
  });
});

async function extractedInvoice() {
  const up = await upload("/documents", { type: "invoice", file: pdfFile("invoice-001.pdf") });
  await extract(up.body.version.id);
  return (await detail(up.body.document.id)).body;
}

describe("reviews", () => {
  it("a correction is an annotation: value kept, correction canonicalised, effectiveValue updated", async () => {
    const d = await extractedInvoice();
    const total = d.values.find((v) => v.field === "total_amount")!;
    const r = await review(total.id, {
      action: "correct",
      correctedValue: "$5,320.29",
      note: "typo on source",
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      value: "5230.29",
      effectiveValue: "5320.29",
      reviewStatus: "corrected",
      latestReview: { action: "correct", correctedValue: "5320.29", note: "typo on source" },
    });
    // the latest review wins
    expect((await review(total.id, { action: "approve" })).body).toMatchObject({
      reviewStatus: "approved",
      effectiveValue: "5230.29",
    });
  });

  it.each([
    [{ action: "correct", correctedValue: "next tuesday" }, 400, "bad_value"],
    [{ action: "correct" }, 400, "bad_review"],
    [{ action: "delete" }, 400, "bad_review"],
  ])("rejects %j", async (body, status, code) => {
    const d = await extractedInvoice();
    const due = d.values.find((v) => v.field === "due_date")!;
    const r = await review(due.id, body);
    expect(r.status).toBe(status);
    expect(ApiError.parse(r.raw).error.code).toBe(code);
  });

  it("unknown value -> 404", async () => {
    expect(
      (await review("00000000-0000-0000-0000-000000000000", { action: "approve" })).status,
    ).toBe(404);
  });
});

describe("versions, retry, caching", () => {
  it("a new version while the previous is still queued supersedes it", async () => {
    const up = await upload("/documents", { type: "invoice", file: pdfFile("invoice-001.pdf") });
    const up2 = await upload(`/documents/${up.body.document.id}/versions`, {
      file: pdfFile("invoice-001.v2.pdf"),
    });
    expect(up2.body).toMatchObject({ supersededVersionNo: 1, version: { versionNo: 2 } });
    const d = await detail(up.body.document.id, "?version=1");
    expect(d.body.version.status).toBe("superseded");
  });

  it("retry: 409 unless failed; failed -> 202 queued -> extracts", async () => {
    const up = await upload("/documents", { type: "invoice", file: pdfFile("invoice-001.pdf") });
    const id = up.body.document.id;
    expect((await call(z.any(), `/documents/${id}/retry`, { method: "POST" })).status).toBe(409);

    const broken = new FakeExtractor(
      () => ({ fail: "ANTHROPIC_API_KEY is not set" }),
      "fake-broken",
    );
    await processVersion({ db: t.db, extractor: broken, log }, up.body.version.id);
    expect((await detail(id)).body.version).toMatchObject({
      status: "failed",
      lastError: "ANTHROPIC_API_KEY is not set",
    });

    const r = await call(
      z.object({ version: z.object({ status: z.string() }) }),
      `/documents/${id}/retry`,
      { method: "POST" },
    );
    expect(r.status).toBe(202);
    expect(r.body.version.status).toBe("queued");
    await extract(up.body.version.id);
    expect((await detail(id)).body.version.status).toBe("extracted");
  });

  it("GET responses carry an ETag; an unchanged poll is a 304 with no body", async () => {
    const first = await app.request("/api/documents");
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\//);
    const again = await app.request("/api/documents", { headers: { "if-none-match": etag! } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
  });

  it("404s and bad params use the error shape", async () => {
    for (const [path, status] of [
      ["/documents/nope", 404],
      ["/documents/nope/progress", 404],
      ["/documents/doc-x?version=abc", 400],
      ["/nope", 404],
    ] as const) {
      const r = await app.request(`/api${path}`);
      expect(r.status, path).toBe(status);
      ApiError.parse(await r.json());
    }
  });
});
