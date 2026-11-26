import { readFileSync } from "node:fs";
import {
  addVersion,
  createDocument,
  documents,
  documentVersions,
  extractedValues,
  extractionRuns,
  retryCurrentVersion,
  reviews,
} from "@lomi/db";
import { createTestDatabase, type TestDatabase } from "@lomi/db/testing";
import { FakeExtractor, type FakeResponse } from "@lomi/extraction";
import { asc, eq } from "drizzle-orm";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INVOICE_V1_OUT, INVOICE_V2_OUT } from "../../../packages/domain/test/llm-outputs.ts";
import { processVersion, type PipelineDeps } from "../src/pipeline.ts";

const pdf = (f: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/documents/${f}`, import.meta.url)));
const V1 = pdf("invoice-001.pdf");
const V2 = pdf("invoice-001.v2.pdf");

/** Answers like a good model: v2 text gets v2 values. */
// Each fake gets its own model id so the LLM cache (keyed by model) never leaks between tests.
let m = 0;
const goodModel = () =>
  new FakeExtractor(
    (req) => ({ fields: req.text.includes("(REVISED)") ? INVOICE_V2_OUT : INVOICE_V1_OUT }),
    `fake-${++m}`,
  );

/** A model call that hangs until we release it (to interleave crashes, supersedes, re-claims). */
function gatedModel() {
  let release!: (r: FakeResponse) => void;
  const gate = new Promise<FakeResponse>((r) => (release = r));
  let entered!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  const extractor = new FakeExtractor(() => {
    entered();
    return gate;
  }, `fake-gated-${++m}`);
  return {
    extractor,
    started,
    release: (r: FakeResponse = { fields: INVOICE_V1_OUT }) => release(r),
  };
}

let t: TestDatabase;
const log = pino({ level: "silent" });
const deps = (
  extractor: PipelineDeps["extractor"],
  over: Partial<PipelineDeps> = {},
): PipelineDeps => ({
  db: t.db,
  extractor,
  log,
  backoffMs: () => 0,
  ...over,
});

/** Same PDF, unique bytes (trailing comment after %%EOF; the parsed text is unchanged), so
 *  upload dedupe doesn't hand every test the same document. */
let n = 0;
const unique = (bytes: Uint8Array, tag: string) =>
  new Uint8Array([...bytes, ...new TextEncoder().encode(`\n%${tag}\n`)]);
async function newInvoice(bytes = V1) {
  const id = `doc-${++n}`;
  return createDocument(t.db, { id, type: "invoice", title: "Invoice", bytes: unique(bytes, id) });
}
const versionRow = async (id: string) =>
  (await t.db.select().from(documentVersions).where(eq(documentVersions.id, id)))[0]!;
const valuesOf = (versionId: string) =>
  t.db
    .select()
    .from(extractedValues)
    .where(eq(extractedValues.versionId, versionId))
    .orderBy(asc(extractedValues.field));
const runsOf = (versionId: string) =>
  t.db.select().from(extractionRuns).where(eq(extractionRuns.versionId, versionId));

async function approveAll(versionId: string) {
  for (const v of await valuesOf(versionId)) {
    await t.db.insert(reviews).values({ valueId: v.id, action: "approve" });
    await t.db
      .update(extractedValues)
      .set({ reviewStatus: "approved" })
      .where(eq(extractedValues.id, v.id));
  }
}

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

describe("happy path", () => {
  it("extracts v1: stores text, values with offsets, and the prompt + raw response", async () => {
    const { version } = await newInvoice();
    const out = await processVersion(deps(goodModel()), version.id);
    expect(out).toMatchObject({ kind: "extracted", attempt: 1, gaps: 0, cacheHit: false });

    const v = await versionRow(version.id);
    expect(v).toMatchObject({ status: "extracted", leaseExpiresAt: null, lastError: null });
    expect(v.parsedText).toContain("Total Due: $5,230.29");

    const values = await valuesOf(version.id);
    expect(values).toHaveLength(5);
    for (const x of values)
      expect(v.parsedText!.slice(x.evidenceStart!, x.evidenceEnd!)).toBe(x.evidence);

    const [run] = await runsOf(version.id);
    expect(run).toMatchObject({
      status: "succeeded",
      attempt: 1,
      model: expect.stringMatching(/^fake-/),
    });
    expect((run!.prompt as { user: string }).user).toContain("Total Due: $5,230.29");
    expect(run!.output).toEqual(INVOICE_V1_OUT);
  });

  it("v2 after v1 is approved: exactly due_date + total_amount need review, 3 reviews carried", async () => {
    const { document, version: v1 } = await newInvoice();
    await processVersion(deps(goodModel()), v1.id);
    await approveAll(v1.id);

    const v2 = (await addVersion(t.db, { documentId: document.id, bytes: V2 }))!.version;
    const out = await processVersion(deps(goodModel()), v2.id);
    expect(out).toMatchObject({ kind: "extracted", carried: 3 });

    const values = await valuesOf(v2.id);
    const status = Object.fromEntries(values.map((x) => [x.field, [x.reviewStatus, x.changed]]));
    expect(status).toEqual({
      due_date: ["pending", true],
      invoice_number: ["carried_over", false],
      issue_date: ["carried_over", false],
      total_amount: ["pending", true],
      vendor_name: ["carried_over", false],
    });
    // every v2 value links to its v1 counterpart; carried reviews point at the originals
    const v1Ids = new Set((await valuesOf(v1.id)).map((x) => x.id));
    for (const x of values) expect(v1Ids.has(x.previousValueId!)).toBe(true);
    const carried = await t.db
      .select()
      .from(reviews)
      .innerJoin(extractedValues, eq(reviews.valueId, extractedValues.id))
      .where(eq(extractedValues.versionId, v2.id));
    expect(carried).toHaveLength(3);
    for (const r of carried) expect(r.reviews.carriedFromReviewId).not.toBeNull();

    // nothing from v1 was touched
    expect((await valuesOf(v1.id)).every((x) => x.reviewStatus === "approved")).toBe(true);
  });
});

describe("idempotency: the same version extracted twice never duplicates values", () => {
  it("a second job for an extracted version is skipped", async () => {
    const { version } = await newInvoice();
    const model = goodModel();
    await processVersion(deps(model), version.id);
    expect(await processVersion(deps(model), version.id)).toMatchObject({ kind: "skipped" });
    expect(model.calls).toHaveLength(1);
    expect(await valuesOf(version.id)).toHaveLength(5);
  });

  it("concurrent jobs for one version: exactly one claims it", async () => {
    const { version } = await newInvoice();
    const outs = await Promise.all(
      Array.from({ length: 5 }, () => processVersion(deps(goodModel()), version.id)),
    );
    expect(outs.filter((o) => o.kind === "extracted")).toHaveLength(1);
    expect(outs.filter((o) => o.kind === "skipped")).toHaveLength(4);
    expect(await valuesOf(version.id)).toHaveLength(5);
  });
});

describe("fencing: a stale attempt can never commit", () => {
  it("worker A stalls, its lease is reclaimed, B finishes; A's late result is discarded", async () => {
    const { version } = await newInvoice();
    const a = gatedModel();
    const runA = processVersion(deps(a.extractor), version.id);
    await a.started;

    // what the reconciler does when A's lease expires
    await t.db
      .update(documentVersions)
      .set({ status: "queued" })
      .where(eq(documentVersions.id, version.id));
    expect(await processVersion(deps(goodModel()), version.id)).toMatchObject({
      kind: "extracted",
      attempt: 2,
    });

    a.release({
      fields: INVOICE_V1_OUT.map((f) => ({ ...f, value: "WRONG", evidence: "INVOICE" })),
    });
    expect(await runA).toEqual({ kind: "fenced", attempt: 1 });
    const values = await valuesOf(version.id);
    expect(values).toHaveLength(5);
    expect(values.some((x) => x.value === "WRONG")).toBe(false);
    expect((await runsOf(version.id)).map((r) => r.attempt)).toEqual([2]);
  });

  it("a new version superseding an in-flight one: the old attempt writes nothing", async () => {
    const { document, version: v1 } = await newInvoice();
    const gate = gatedModel();
    const run = processVersion(deps(gate.extractor), v1.id);
    await gate.started;

    const v2 = await addVersion(t.db, { documentId: document.id, bytes: V2 });
    expect(v2).toMatchObject({ supersededVersionNo: 1 });

    gate.release();
    expect(await run).toMatchObject({ kind: "fenced" });
    expect(await versionRow(v1.id)).toMatchObject({ status: "superseded" });
    expect(await valuesOf(v1.id)).toHaveLength(0);
    expect(v2!.version.baseVersionId).toBeNull(); // nothing extracted to diff against
  });

  it("the heartbeat notices a lost lease", async () => {
    const { version } = await newInvoice();
    const gate = gatedModel();
    const run = processVersion(deps(gate.extractor, { heartbeatMs: 20 }), version.id);
    await gate.started;
    await t.db
      .update(documentVersions)
      .set({ status: "superseded" })
      .where(eq(documentVersions.id, version.id));
    await new Promise((r) => setTimeout(r, 80));
    gate.release();
    expect(await run).toMatchObject({ kind: "fenced" });
  });
});

describe("failure is a state, not an exception", () => {
  it("transient errors re-queue with a budget, then fail visibly; every attempt is recorded", async () => {
    const { version } = await newInvoice();
    const flaky = new FakeExtractor(
      () => ({ fail: "LLM rate limited (429)", retryable: true }),
      "fake-flaky",
    );
    const d = deps(flaky, { maxAutoRetries: 2 });

    expect(await processVersion(d, version.id)).toMatchObject({ kind: "requeued", attempt: 1 });
    expect(await versionRow(version.id)).toMatchObject({ status: "queued", autoRetries: 1 });
    expect(await processVersion(d, version.id)).toMatchObject({ kind: "requeued", attempt: 2 });
    expect(await processVersion(d, version.id)).toMatchObject({ kind: "failed", attempt: 3 });
    expect(await versionRow(version.id)).toMatchObject({
      status: "failed",
      lastError: "LLM rate limited (429)",
    });
    expect((await runsOf(version.id)).map((r) => r.status)).toEqual(["failed", "failed", "failed"]);
  });

  it("permanent error -> failed -> manual retry -> extracted", async () => {
    const { document, version } = await newInvoice();
    let calls = 0;
    const model = new FakeExtractor(
      () => (++calls === 1 ? { fail: "ANTHROPIC_API_KEY is not set" } : { fields: INVOICE_V1_OUT }),
      "fake-retry",
    );
    expect(await processVersion(deps(model), version.id)).toMatchObject({ kind: "failed" });
    expect(await retryCurrentVersion(t.db, document.id)).toMatchObject({ status: "queued" });
    expect(await processVersion(deps(model), version.id)).toMatchObject({
      kind: "extracted",
      attempt: 2,
    });
  });

  it("bytes that aren't a readable PDF fail with a reason (and never reach the LLM)", async () => {
    const { version } = await newInvoice(new TextEncoder().encode("%PDF-1.4 garbage"));
    const model = goodModel();
    const out = await processVersion(deps(model), version.id);
    expect(out).toMatchObject({ kind: "failed" });
    expect((await versionRow(version.id)).lastError).toMatch(/Could not read the PDF/);
    expect(model.calls).toHaveLength(0);
  });
});

describe("evidence validation in the full pipeline", () => {
  it("a hallucinated quote is stored as a gap with a reason, never as a value", async () => {
    const { version } = await newInvoice();
    const liar = new FakeExtractor(
      () => ({
        fields: INVOICE_V1_OUT.map((f) =>
          f.field === "total_amount"
            ? { ...f, value: "9999.99", evidence: "Total Due: $9,999.99" }
            : f,
        ),
      }),
      "fake-liar",
    );
    await processVersion(deps(liar), version.id);
    const [total] = (await valuesOf(version.id)).filter((x) => x.field === "total_amount");
    expect(total).toMatchObject({ value: null, evidence: null });
    expect(total!.gapReason).toMatch(/not found verbatim in v1 text/);
  });
});

describe("LLM cache", () => {
  it("identical text (same type, prompt, model) is extracted once; the second version reuses it", async () => {
    const model = goodModel();
    const { version: a } = await newInvoice();
    await processVersion(deps(model), a.id);

    // a different document whose PDF has identical text (e.g. re-saved file): insert directly
    await t.db.insert(documents).values({ id: "doc-cache", type: "invoice", title: "copy" });
    const [b] = await t.db
      .insert(documentVersions)
      .values({ documentId: "doc-cache", versionNo: 1, fileSha256: a.fileSha256 })
      .returning();

    expect(await processVersion(deps(model), b!.id)).toMatchObject({
      kind: "extracted",
      cacheHit: true,
    });
    expect(model.calls).toHaveLength(1);
    const [run] = await runsOf(b!.id);
    expect(run).toMatchObject({ status: "succeeded", servedBy: "cache" });
    expect(run!.cacheHitOfRunId).not.toBeNull();
    expect(await valuesOf(b!.id)).toHaveLength(5);
  });
});
