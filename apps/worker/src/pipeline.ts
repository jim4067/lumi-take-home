/**
 * One extraction attempt for one version. Postgres is the only source of truth; the BullMQ job
 * that triggered this is just a wake-up call, so this function is safe to call any number of
 * times, concurrently, for the same version:
 *
 *   claim     queued -> extracting, attempt += 1, lease = now + 60 s   (only one caller wins)
 *   heartbeat extend the lease while we work; losing it means we were fenced or superseded
 *   parse     PDF -> text, stored once per version
 *   cache     same text + doc type + prompt + model already succeeded? reuse it, skip the LLM
 *   extract   LLM call, outside any transaction
 *   commit    one tx, first statement is the fence:
 *             extracting -> extracted WHERE attempt = ours; 0 rows => roll back, write nothing
 *
 * Expected failures (LLM/parse errors) become stored state (`failed` or re-`queued`). Unexpected
 * ones (DB down) propagate: the lease then expires and the reconciler re-queues the version.
 */
import type { DocType } from "@lomi/contracts";
import {
  documents,
  documentVersions,
  extractedValues,
  extractionRuns,
  reviews,
  blobs,
  type Db,
} from "@lomi/db";
import {
  computeCarryOver,
  sha256Hex,
  validateExtraction,
  type LlmField,
  type PreviousValue,
} from "@lomi/domain";
import {
  pdfToText,
  type ExtractionResult,
  type LlmExtractor,
  type PromptRecord,
} from "@lomi/extraction";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Logger } from "pino";

export interface PipelineDeps {
  db: Db;
  extractor: LlmExtractor;
  log: Logger;
  leaseMs?: number;
  heartbeatMs?: number;
  /** Automatic re-queues per manual try (transient LLM errors). */
  maxAutoRetries?: number;
  backoffMs?: (autoRetry: number) => number;
}

export type Outcome =
  | { kind: "skipped"; reason: string }
  | { kind: "extracted"; attempt: number; cacheHit: boolean; gaps: number; carried: number }
  | { kind: "failed"; attempt: number; error: string }
  | { kind: "requeued"; attempt: number; delayMs: number; error: string }
  | { kind: "fenced"; attempt: number };

class Fenced extends Error {}

const DEFAULTS = {
  leaseMs: 60_000,
  heartbeatMs: 20_000,
  maxAutoRetries: 2,
  backoffMs: (n: number) => 2_000 * 2 ** n,
};

export async function processVersion(deps: PipelineDeps, versionId: string): Promise<Outcome> {
  const cfg = { ...DEFAULTS, ...stripUndefined(deps) };
  const { db, extractor } = deps;
  const leaseSecs = cfg.leaseMs / 1000;

  // ── claim ────────────────────────────────────────────────────────────────────────────────
  const [claimed] = await db
    .update(documentVersions)
    .set({
      status: "extracting",
      attempt: sql`${documentVersions.attempt} + 1`,
      leaseExpiresAt: sql`now() + make_interval(secs => ${leaseSecs})`,
      lastError: null,
      updatedAt: sql`now()`,
    })
    .where(and(eq(documentVersions.id, versionId), eq(documentVersions.status, "queued")))
    .returning();
  if (!claimed)
    return { kind: "skipped", reason: "not queued (duplicate, stale or superseded job)" };

  const attempt = claimed.attempt;
  const log = deps.log.child({ versionId, attempt });
  const owned = and(
    eq(documentVersions.id, versionId),
    eq(documentVersions.attempt, attempt),
    eq(documentVersions.status, "extracting"),
  );
  log.info("claimed");

  // ── heartbeat ────────────────────────────────────────────────────────────────────────────
  let lost = false;
  const heartbeat = setInterval(() => {
    db.update(documentVersions)
      .set({ leaseExpiresAt: sql`now() + make_interval(secs => ${leaseSecs})` })
      .where(owned)
      .returning({ id: documentVersions.id })
      .then((rows) => {
        if (rows.length === 0 && !lost) {
          lost = true;
          log.warn("lease lost (superseded or fenced); this attempt will not commit");
        }
      })
      .catch((err: unknown) => log.warn({ err }, "heartbeat failed"));
  }, cfg.heartbeatMs);
  heartbeat.unref();

  try {
    const [doc] = await db
      .select({ type: documents.type })
      .from(documents)
      .where(eq(documents.id, claimed.documentId));
    const docType = doc!.type as DocType;

    // ── parse (once per version) ─────────────────────────────────────────────────────────
    let text = claimed.parsedText;
    let textSha = claimed.textSha256;
    if (text === null) {
      const [blob] = await db
        .select({ bytes: blobs.bytes })
        .from(blobs)
        .where(eq(blobs.sha256, claimed.fileSha256));
      try {
        text = (await pdfToText(blob!.bytes)).text;
      } catch (err) {
        const msg = `Could not read the PDF: ${err instanceof Error ? err.message : String(err)}`;
        return await finishFailed(null, { retryable: false, error: msg });
      }
      textSha = sha256Hex(text);
      await db.update(documentVersions).set({ parsedText: text, textSha256: textSha }).where(owned);
    }
    if (text.trim() === "") {
      return await finishFailed(null, {
        retryable: false,
        error: "The PDF has no extractable text (scanned image?). OCR is not supported.",
      });
    }

    // ── cache ─────────────────────────────────────────────────────────────────────────────
    const promptHash = extractor.promptHash(docType);
    const startedAt = new Date();
    const [cached] = await db
      .select({
        id: extractionRuns.id,
        output: extractionRuns.output,
        prompt: extractionRuns.prompt,
      })
      .from(extractionRuns)
      .where(
        and(
          eq(extractionRuns.textSha256, textSha!),
          eq(extractionRuns.docType, docType),
          eq(extractionRuns.promptHash, promptHash),
          eq(extractionRuns.model, extractor.model),
          eq(extractionRuns.status, "succeeded"),
        ),
      )
      .orderBy(desc(extractionRuns.finishedAt))
      .limit(1);

    let result: ExtractionResult;
    let cacheHitOfRunId: string | null = null;
    if (cached?.output) {
      cacheHitOfRunId = cached.id;
      result = {
        status: "succeeded",
        fields: cached.output as LlmField[],
        prompt: cached.prompt as PromptRecord,
        rawResponse: { cacheHitOfRunId: cached.id },
        servedBy: "cache",
      };
      log.info({ cacheHitOfRunId }, "LLM cache hit: identical text already extracted");
    } else {
      // ── extract (no transaction held across the network call) ───────────────────────────
      result = await extractor.extract({ docType, text });
    }

    const runBase = {
      versionId,
      attempt,
      docType,
      textSha256: textSha,
      promptHash,
      model: extractor.model,
      prompt: result.prompt,
      rawResponse: result.rawResponse ?? null,
      startedAt,
      cacheHitOfRunId,
    };

    if (result.status === "failed") return await finishFailed(runBase, result);

    // ── validate + carry-over (pure) ──────────────────────────────────────────────────────
    const values = validateExtraction({
      docType,
      versionNo: claimed.versionNo,
      text,
      fields: result.fields,
    });

    // ── commit (fenced) ──────────────────────────────────────────────────────────────────
    const committed = await db.transaction(async (tx) => {
      const [fence] = await tx
        .update(documentVersions)
        .set({ status: "extracted", leaseExpiresAt: null, lastError: null, updatedAt: sql`now()` })
        .where(owned)
        .returning({ id: documentVersions.id });
      if (!fence) throw new Fenced();

      const previous = claimed.baseVersionId ? await loadPrevious(tx, claimed.baseVersionId) : [];
      const decisions = new Map(
        computeCarryOver({ previous, next: values, nextText: text }).map((d) => [d.field, d]),
      );

      await tx.insert(extractionRuns).values({
        ...runBase,
        status: "succeeded",
        output: result.fields,
        servedBy: result.servedBy,
      });

      const inserted = await tx
        .insert(extractedValues)
        .values(
          values.map((v) => {
            const d = decisions.get(v.field)!;
            return {
              versionId,
              ...v,
              reviewStatus: d.reviewStatus,
              previousValueId: d.previousValueId,
              changed: d.changed,
            };
          }),
        )
        .onConflictDoNothing({ target: [extractedValues.versionId, extractedValues.field] })
        .returning({ id: extractedValues.id, field: extractedValues.field });

      const carry = inserted.flatMap((row) => {
        const from = decisions.get(row.field)?.carryReviewId;
        return from ? [{ valueId: row.id, from }] : [];
      });
      if (carry.length > 0) {
        const sources = await tx
          .select()
          .from(reviews)
          .where(
            inArray(
              reviews.id,
              carry.map((c) => c.from),
            ),
          );
        const byId = new Map(sources.map((s) => [s.id, s]));
        await tx.insert(reviews).values(
          carry.map(({ valueId, from }) => {
            const src = byId.get(from)!;
            return {
              valueId,
              action: src.action,
              correctedValue: src.correctedValue,
              note: src.note,
              carriedFromReviewId: src.id,
            };
          }),
        );
      }

      await tx
        .update(documents)
        .set({ updatedAt: sql`now()` })
        .where(eq(documents.id, claimed.documentId));
      return { carried: carry.length };
    });

    const gaps = values.filter((v) => v.value === null).length;
    log.info({ gaps, carried: committed.carried, cacheHit: cacheHitOfRunId !== null }, "extracted");
    return {
      kind: "extracted",
      attempt,
      cacheHit: cacheHitOfRunId !== null,
      gaps,
      carried: committed.carried,
    };
  } catch (err) {
    if (err instanceof Fenced) {
      log.warn("commit fenced: a newer attempt or a supersede owns this version; nothing written");
      return { kind: "fenced", attempt };
    }
    throw err;
  } finally {
    clearInterval(heartbeat);
  }

  /** Records the failed run and moves the version to `queued` (auto-retry) or `failed`. Fenced. */
  async function finishFailed(
    run: Omit<typeof extractionRuns.$inferInsert, "status"> | null,
    failure: { retryable: boolean; error: string },
  ): Promise<Outcome> {
    const retry = failure.retryable && claimed!.autoRetries < cfg.maxAutoRetries;
    const delayMs = retry ? cfg.backoffMs(claimed!.autoRetries) : 0;

    const ok = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(documentVersions)
        .set(
          retry
            ? {
                status: "queued",
                autoRetries: sql`${documentVersions.autoRetries} + 1`,
                leaseExpiresAt: null,
                lastError: `Retrying after: ${failure.error}`,
                updatedAt: sql`now()`,
              }
            : {
                status: "failed",
                leaseExpiresAt: null,
                lastError: failure.error,
                updatedAt: sql`now()`,
              },
        )
        .where(owned)
        .returning({ id: documentVersions.id });
      if (!row) return false;
      if (run)
        await tx.insert(extractionRuns).values({ ...run, status: "failed", error: failure.error });
      await tx
        .update(documents)
        .set({ updatedAt: sql`now()` })
        .where(eq(documents.id, claimed!.documentId));
      return true;
    });

    if (!ok) return { kind: "fenced", attempt };
    if (retry) {
      log.warn({ error: failure.error, delayMs }, "transient failure; re-queued");
      return { kind: "requeued", attempt, delayMs, error: failure.error };
    }
    log.error({ error: failure.error }, "extraction failed");
    return { kind: "failed", attempt, error: failure.error };
  }
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Values of the base version, each with the id of its latest review (if any). */
async function loadPrevious(tx: Tx, baseVersionId: string): Promise<PreviousValue[]> {
  const latest = tx
    .selectDistinctOn([reviews.valueId], { valueId: reviews.valueId, reviewId: reviews.id })
    .from(reviews)
    .where(
      inArray(
        reviews.valueId,
        tx
          .select({ id: extractedValues.id })
          .from(extractedValues)
          .where(eq(extractedValues.versionId, baseVersionId)),
      ),
    )
    .orderBy(reviews.valueId, desc(reviews.createdAt), desc(reviews.id))
    .as("latest");
  return tx
    .select({
      id: extractedValues.id,
      field: extractedValues.field,
      value: extractedValues.value,
      evidence: extractedValues.evidence,
      gapReason: extractedValues.gapReason,
      latestReviewId: latest.reviewId,
    })
    .from(extractedValues)
    .leftJoin(latest, eq(latest.valueId, extractedValues.id))
    .where(eq(extractedValues.versionId, baseVersionId));
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
