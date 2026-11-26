/**
 * Postgres is the system of record. Everything a user can see — versions, statuses, values,
 * reviews, extraction outcomes — lives here. Redis only holds wake-up calls that the reconciler
 * can rebuild from these tables.
 *
 * Shape: documents 1─n document_versions 1─n extracted_values 1─n reviews (append-only).
 * A version is an immutable snapshot; only its status/lease columns move.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Kept literal here (drizzle-kit loads this file standalone); test/enums.test.ts asserts they
// match @lomi/contracts so the API vocabulary and the DB can't drift.
export const docTypes = ["invoice", "lease", "market_report"] as const;
export const fieldTypes = ["string", "date", "money", "number", "percent"] as const;
export const versionStatuses = [
  "queued",
  "extracting",
  "extracted",
  "failed",
  "superseded",
] as const;
export const reviewStatuses = ["pending", "approved", "corrected", "carried_over"] as const;
export const reviewActions = ["approve", "correct"] as const;
export const runStatuses = ["succeeded", "failed"] as const;

export const docType = pgEnum("doc_type", docTypes);
export const fieldType = pgEnum("field_type", fieldTypes);
export const versionStatus = pgEnum("version_status", versionStatuses);
export const reviewStatus = pgEnum("review_status", reviewStatuses);
export const reviewAction = pgEnum("review_action", reviewActions);
export const runStatus = pgEnum("run_status", runStatuses);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** Content-addressed file storage: identical bytes are stored once, keyed by their sha256. */
export const blobs = pgTable("blobs", {
  sha256: text("sha256").primaryKey(),
  bytes: bytea("bytes").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  createdAt: createdAt(),
});

export const documents = pgTable("documents", {
  // text, not uuid: seeded documents keep their fixture ids (e.g. "doc-invoice-001").
  id: text("id").primaryKey(),
  type: docType("type").notNull(),
  title: text("title").notNull(),
  currentVersionId: uuid("current_version_id").references((): AnyPgColumn => documentVersions.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id),
    versionNo: integer("version_no").notNull(),
    fileSha256: text("file_sha256")
      .notNull()
      .references(() => blobs.sha256),
    status: versionStatus("status").notNull().default("queued"),
    parsedText: text("parsed_text"),
    textSha256: text("text_sha256"),
    /** Incremented on every claim; doubles as the fencing token for the final commit. */
    attempt: integer("attempt").notNull().default(0),
    /** Automatic re-queues used (transient LLM errors, lost workers). Reset by a manual retry, so
     *  the budget is per "try" while `attempt` stays monotonic for fencing. */
    autoRetries: integer("auto_retries").notNull().default(0),
    /** A worker owns an `extracting` version only while this is in the future. */
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    lastError: text("last_error"),
    /** Latest *extracted* version when this one was uploaded: what carry-over diffs against. */
    baseVersionId: uuid("base_version_id").references((): AnyPgColumn => documentVersions.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("document_versions_doc_version_uq").on(t.documentId, t.versionNo),
    // Re-uploading identical bytes is a no-op, enforced by the DB rather than a racy pre-check.
    uniqueIndex("document_versions_doc_file_uq").on(t.documentId, t.fileSha256),
    // At most one version per document in flight: supersede must happen before a new one queues.
    uniqueIndex("document_versions_one_active_uq")
      .on(t.documentId)
      .where(sql`${t.status} in ('queued', 'extracting')`),
    index("document_versions_status_updated_idx").on(t.status, t.updatedAt),
    index("document_versions_status_lease_idx").on(t.status, t.leaseExpiresAt),
  ],
);

export const extractionRuns = pgTable(
  "extraction_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => documentVersions.id),
    attempt: integer("attempt").notNull(),
    // Denormalised cache key: same text + type + prompt + model => reuse the response, skip the LLM.
    docType: docType("doc_type").notNull(),
    textSha256: text("text_sha256"),
    promptHash: text("prompt_hash").notNull(),
    model: text("model").notNull(),
    prompt: jsonb("prompt").notNull(),
    rawResponse: jsonb("raw_response"),
    /** Parsed model fields (LlmField[]) on success: what the cache reuses, provider-agnostic. */
    output: jsonb("output"),
    /** Model that actually answered (differs from `model` when a server-side fallback served). */
    servedBy: text("served_by"),
    status: runStatus("status").notNull(),
    error: text("error"),
    cacheHitOfRunId: uuid("cache_hit_of_run_id").references((): AnyPgColumn => extractionRuns.id),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("extraction_runs_version_attempt_uq").on(t.versionId, t.attempt),
    index("extraction_runs_cache_idx")
      .on(t.textSha256, t.docType, t.promptHash, t.model)
      .where(sql`${t.status} = 'succeeded'`),
  ],
);

export const extractedValues = pgTable(
  "extracted_values",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => documentVersions.id),
    field: text("field").notNull(),
    fieldType: fieldType("field_type").notNull(),
    /** Immutable after insert. Corrections live in `reviews` (annotation model). */
    value: text("value"),
    evidence: text("evidence"),
    evidenceStart: integer("evidence_start"),
    evidenceEnd: integer("evidence_end"),
    gapReason: text("gap_reason"),
    /** Denormalised from the latest review, written in the same tx, so /progress is one GROUP BY. */
    reviewStatus: reviewStatus("review_status").notNull().default("pending"),
    previousValueId: uuid("previous_value_id").references((): AnyPgColumn => extractedValues.id),
    changed: boolean("changed").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // The "extracting twice never duplicates values" guarantee.
    uniqueIndex("extracted_values_version_field_uq").on(t.versionId, t.field),
    index("extracted_values_version_status_idx").on(t.versionId, t.reviewStatus),
    // Exactly one of: a value, or a gap with a reason.
    check("extracted_values_value_xor_gap", sql`(${t.value} is null) <> (${t.gapReason} is null)`),
    check(
      "extracted_values_evidence_offsets",
      sql`(${t.evidenceStart} is null) = (${t.evidenceEnd} is null)
        and (${t.evidenceStart} is null or ${t.evidenceStart} < ${t.evidenceEnd})`,
    ),
  ],
);

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    valueId: uuid("value_id")
      .notNull()
      .references(() => extractedValues.id),
    action: reviewAction("action").notNull(),
    correctedValue: text("corrected_value"),
    note: text("note"),
    carriedFromReviewId: uuid("carried_from_review_id").references((): AnyPgColumn => reviews.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("reviews_value_created_idx").on(t.valueId, t.createdAt.desc()),
    check(
      "reviews_correction_has_value",
      sql`(${t.action} = 'correct') = (${t.correctedValue} is not null)`,
    ),
  ],
);
