/**
 * Read models: Postgres rows -> contract DTOs. Every response is parsed against @lomi/contracts in
 * tests, so the shape the frontend sees is the shape CONTRACT.md promises.
 */
import type {
  DocumentDetail,
  DocumentSummary,
  FieldType,
  PreviousValue,
  Progress,
  Review,
  Value,
  VersionSummary,
} from "@lomi/contracts";
import { documents, documentVersions, extractedValues, reviews, type Db } from "@lomi/db";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

type VersionRow = typeof documentVersions.$inferSelect;
type ValueRow = typeof extractedValues.$inferSelect;

const iso = (d: Date) => d.toISOString();

export const toVersionSummary = (v: VersionRow): VersionSummary => ({
  id: v.id,
  versionNo: v.versionNo,
  status: v.status,
  lastError: v.lastError,
  attempt: v.attempt,
  createdAt: iso(v.createdAt),
  updatedAt: iso(v.updatedAt),
});

/** One GROUP BY for any number of versions (review_status is denormalised for exactly this). */
async function progressFor(db: Db, versions: VersionRow[]): Promise<Map<string, Progress>> {
  const extracted = versions.filter((v) => v.status === "extracted");
  if (extracted.length === 0) return new Map();
  const rows = await db
    .select({
      versionId: extractedValues.versionId,
      total: sql<number>`count(*)::int`,
      pending: sql<number>`(count(*) filter (where ${extractedValues.reviewStatus} = 'pending'))::int`,
      approved: sql<number>`(count(*) filter (where ${extractedValues.reviewStatus} = 'approved'))::int`,
      corrected: sql<number>`(count(*) filter (where ${extractedValues.reviewStatus} = 'corrected'))::int`,
      carriedOver: sql<number>`(count(*) filter (where ${extractedValues.reviewStatus} = 'carried_over'))::int`,
      gaps: sql<number>`(count(*) filter (where ${extractedValues.value} is null))::int`,
      changed: sql<number>`(count(*) filter (where ${extractedValues.changed} and ${extractedValues.reviewStatus} = 'pending'))::int`,
    })
    .from(extractedValues)
    .where(
      inArray(
        extractedValues.versionId,
        extracted.map((v) => v.id),
      ),
    )
    .groupBy(extractedValues.versionId);
  const no = new Map(extracted.map((v) => [v.id, v.versionNo]));
  return new Map(
    rows.map(({ versionId, ...p }) => [versionId, { versionNo: no.get(versionId)!, ...p }]),
  );
}

export async function listDocuments(db: Db, onlyId?: string): Promise<DocumentSummary[]> {
  const rows = await db
    .select({ doc: documents, version: documentVersions })
    .from(documents)
    .innerJoin(documentVersions, eq(documentVersions.id, documents.currentVersionId))
    .where(onlyId === undefined ? undefined : eq(documents.id, onlyId))
    .orderBy(desc(documents.updatedAt), asc(documents.id));
  const progress = await progressFor(
    db,
    rows.map((r) => r.version),
  );
  return rows.map(({ doc, version }) => ({
    id: doc.id,
    type: doc.type,
    title: doc.title,
    currentVersion: toVersionSummary(version),
    progress: progress.get(version.id) ?? null,
    updatedAt: iso(doc.updatedAt),
  }));
}

export async function getDocumentSummary(db: Db, id: string): Promise<DocumentSummary | null> {
  return (await listDocuments(db, id))[0] ?? null;
}

/** Latest review per value, with the version a carried review originally came from. */
async function latestReviews(db: Db, valueIds: string[]): Promise<Map<string, Review>> {
  if (valueIds.length === 0) return new Map();
  const latest = await db
    .selectDistinctOn([reviews.valueId])
    .from(reviews)
    .where(inArray(reviews.valueId, valueIds))
    .orderBy(reviews.valueId, desc(reviews.createdAt), desc(reviews.id));

  const sourceIds = latest.flatMap((r) => (r.carriedFromReviewId ? [r.carriedFromReviewId] : []));
  const origin = new Map<string, number>();
  if (sourceIds.length > 0) {
    const rows = await db
      .select({ reviewId: reviews.id, versionNo: documentVersions.versionNo })
      .from(reviews)
      .innerJoin(extractedValues, eq(extractedValues.id, reviews.valueId))
      .innerJoin(documentVersions, eq(documentVersions.id, extractedValues.versionId))
      .where(inArray(reviews.id, sourceIds));
    for (const r of rows) origin.set(r.reviewId, r.versionNo);
  }

  return new Map(
    latest.map((r) => [
      r.valueId,
      {
        id: r.id,
        action: r.action,
        correctedValue: r.correctedValue,
        note: r.note,
        carriedFromVersionNo: r.carriedFromReviewId
          ? (origin.get(r.carriedFromReviewId) ?? null)
          : null,
        createdAt: iso(r.createdAt),
      },
    ]),
  );
}

const effective = (v: ValueRow, review: Review | null) =>
  review?.action === "correct" ? review.correctedValue : v.value;

/** Values (with latest review, and previous-version counterpart + its review) for a version. */
export async function valuesFor(
  db: Db,
  where: { versionId: string } | { valueId: string },
): Promise<Value[]> {
  const rows = await db
    .select()
    .from(extractedValues)
    .where(
      "versionId" in where
        ? eq(extractedValues.versionId, where.versionId)
        : eq(extractedValues.id, where.valueId),
    )
    .orderBy(asc(extractedValues.createdAt), asc(extractedValues.field));
  if (rows.length === 0) return [];

  const prevIds = rows.flatMap((r) => (r.previousValueId ? [r.previousValueId] : []));
  const prevRows = prevIds.length
    ? await db
        .select({ value: extractedValues, versionNo: documentVersions.versionNo })
        .from(extractedValues)
        .innerJoin(documentVersions, eq(documentVersions.id, extractedValues.versionId))
        .where(inArray(extractedValues.id, prevIds))
    : [];
  const reviewsByValue = await latestReviews(db, [...rows.map((r) => r.id), ...prevIds]);
  const prevById = new Map(prevRows.map((p) => [p.value.id, p]));

  return rows.map((v): Value => {
    const latestReview = reviewsByValue.get(v.id) ?? null;
    const p = v.previousValueId ? prevById.get(v.previousValueId) : undefined;
    const prevReview = p ? (reviewsByValue.get(p.value.id) ?? null) : null;
    const previous: PreviousValue | null = p
      ? {
          versionNo: p.versionNo,
          value: p.value.value,
          effectiveValue: effective(p.value, prevReview),
          evidence: p.value.evidence,
          gapReason: p.value.gapReason,
          latestReview: prevReview,
        }
      : null;
    return {
      id: v.id,
      versionId: v.versionId,
      field: v.field,
      fieldType: v.fieldType as FieldType,
      value: v.value,
      effectiveValue: effective(v, latestReview),
      evidence: v.evidence,
      evidenceStart: v.evidenceStart,
      evidenceEnd: v.evidenceEnd,
      gapReason: v.gapReason,
      reviewStatus: v.reviewStatus,
      latestReview,
      previous,
      changed: v.changed,
    };
  });
}

export async function getDocumentDetail(
  db: Db,
  id: string,
  versionNo?: number,
): Promise<DocumentDetail | "no-document" | "no-version"> {
  const [doc] = await db.select().from(documents).where(eq(documents.id, id));
  if (!doc) return "no-document";
  const versions = await db
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.documentId, id))
    .orderBy(asc(documentVersions.versionNo));
  const current = versions.find((v) => v.id === doc.currentVersionId)!;
  const version =
    versionNo === undefined ? current : versions.find((v) => v.versionNo === versionNo);
  if (!version) return "no-version";

  const base = version.baseVersionId
    ? versions.find((v) => v.id === version.baseVersionId)
    : undefined;
  const values =
    version.status === "extracted" ? await valuesFor(db, { versionId: version.id }) : [];
  const progress = (await progressFor(db, [version])).get(version.id) ?? null;

  return {
    document: { id: doc.id, type: doc.type, title: doc.title, currentVersionNo: current.versionNo },
    version: {
      ...toVersionSummary(version),
      baseVersionNo: base?.versionNo ?? null,
      parsedText: version.parsedText,
      isCurrent: version.id === current.id,
    },
    versions: versions.map(toVersionSummary),
    values,
    progress,
  };
}

export async function getProgress(db: Db, id: string, versionNo?: number) {
  const detail = await db
    .select({ version: documentVersions })
    .from(documents)
    .innerJoin(
      documentVersions,
      versionNo === undefined
        ? eq(documentVersions.id, documents.currentVersionId)
        : and(
            eq(documentVersions.documentId, documents.id),
            eq(documentVersions.versionNo, versionNo),
          ),
    )
    .where(eq(documents.id, id));
  const v = detail[0]?.version;
  if (!v) return null;
  const p = (await progressFor(db, [v])).get(v.id);
  // Not yet extracted: all-zero counts rather than null, so the endpoint always has one shape.
  return (
    p ?? {
      versionNo: v.versionNo,
      total: 0,
      pending: 0,
      approved: 0,
      corrected: 0,
      carriedOver: 0,
      gaps: 0,
      changed: 0,
    }
  );
}
