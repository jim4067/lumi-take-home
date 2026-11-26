import { z } from "zod";

export const DocType = z.enum(["invoice", "lease", "market_report"]);
export const FieldType = z.enum(["string", "date", "money", "number", "percent"]);
export const VersionStatus = z.enum(["queued", "extracting", "extracted", "failed", "superseded"]);
export const ReviewStatus = z.enum(["pending", "approved", "corrected", "carried_over"]);

export const Progress = z.object({
  versionNo: z.number().int(),
  total: z.number().int(),
  pending: z.number().int(),
  approved: z.number().int(),
  corrected: z.number().int(),
  carriedOver: z.number().int(),
  gaps: z.number().int(), // informational: gaps also count in their reviewStatus bucket
  changed: z.number().int(), // pending values whose previous version had a different value/evidence
});

export const VersionSummary = z.object({
  id: z.string(),
  versionNo: z.number().int(),
  status: VersionStatus,
  lastError: z.string().nullable(),
  attempt: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const DocumentSummary = z.object({
  id: z.string(),
  type: DocType,
  title: z.string(),
  currentVersion: VersionSummary,
  progress: Progress.nullable(), // null until the current version is extracted
  updatedAt: z.string(),
});

export const Review = z.object({
  id: z.string(),
  action: z.enum(["approve", "correct"]),
  correctedValue: z.string().nullable(),
  note: z.string().nullable(),
  carriedFromVersionNo: z.number().int().nullable(), // set when this review was carried over
  createdAt: z.string(),
});

export const PreviousValue = z.object({
  versionNo: z.number().int(),
  value: z.string().nullable(),
  effectiveValue: z.string().nullable(),
  evidence: z.string().nullable(),
  gapReason: z.string().nullable(),
  latestReview: Review.nullable(),
});

export const Value = z.object({
  id: z.string(),
  versionId: z.string(),
  field: z.string(),
  fieldType: FieldType,
  value: z.string().nullable(), // null => gap
  effectiveValue: z.string().nullable(), // latest correction ?? value
  evidence: z.string().nullable(), // exact quote as it appears in parsedText
  evidenceStart: z.number().int().nullable(), // char offsets into version.parsedText
  evidenceEnd: z.number().int().nullable(),
  gapReason: z.string().nullable(),
  reviewStatus: ReviewStatus,
  latestReview: Review.nullable(),
  previous: PreviousValue.nullable(), // same field on the base version, if any
  changed: z.boolean(), // true => evidence or value differs from previous
});

export const DocumentDetail = z.object({
  document: z.object({
    id: z.string(),
    type: DocType,
    title: z.string(),
    currentVersionNo: z.number().int(),
  }),
  version: VersionSummary.extend({
    baseVersionNo: z.number().int().nullable(),
    parsedText: z.string().nullable(), // null until parsed
    isCurrent: z.boolean(),
  }),
  versions: z.array(VersionSummary), // all versions, ascending
  values: z.array(Value), // empty unless status === "extracted"
  progress: Progress.nullable(),
});

export const UploadResponse = z.object({
  document: DocumentSummary,
  version: VersionSummary,
  deduplicated: z.boolean(),
  supersededVersionNo: z.number().int().nullable(),
});

export const ReviewRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), note: z.string().max(2000).optional() }),
  z.object({
    action: z.literal("correct"),
    correctedValue: z.string().min(1),
    note: z.string().max(2000).optional(),
  }),
]);

export const ApiError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export type DocType = z.infer<typeof DocType>;
export type FieldType = z.infer<typeof FieldType>;
export type VersionStatus = z.infer<typeof VersionStatus>;
export type ReviewStatus = z.infer<typeof ReviewStatus>;
export type Progress = z.infer<typeof Progress>;
export type VersionSummary = z.infer<typeof VersionSummary>;
export type DocumentSummary = z.infer<typeof DocumentSummary>;
export type Review = z.infer<typeof Review>;
export type PreviousValue = z.infer<typeof PreviousValue>;
export type Value = z.infer<typeof Value>;
export type DocumentDetail = z.infer<typeof DocumentDetail>;
export type UploadResponse = z.infer<typeof UploadResponse>;
export type ReviewRequest = z.infer<typeof ReviewRequest>;

export const isActive = (s: VersionStatus) => s === "queued" || s === "extracting";
