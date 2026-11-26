"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isActive =
  exports.ApiError =
  exports.ReviewRequest =
  exports.UploadResponse =
  exports.DocumentDetail =
  exports.Value =
  exports.PreviousValue =
  exports.Review =
  exports.DocumentSummary =
  exports.VersionSummary =
  exports.Progress =
  exports.ReviewStatus =
  exports.VersionStatus =
  exports.FieldType =
  exports.DocType =
    void 0;
var zod_1 = require("zod");
exports.DocType = zod_1.z.enum(["invoice", "lease", "market_report"]);
exports.FieldType = zod_1.z.enum(["string", "date", "money", "number", "percent"]);
exports.VersionStatus = zod_1.z.enum(["queued", "extracting", "extracted", "failed", "superseded"]);
exports.ReviewStatus = zod_1.z.enum(["pending", "approved", "corrected", "carried_over"]);
exports.Progress = zod_1.z.object({
  versionNo: zod_1.z.number().int(),
  total: zod_1.z.number().int(),
  pending: zod_1.z.number().int(),
  approved: zod_1.z.number().int(),
  corrected: zod_1.z.number().int(),
  carriedOver: zod_1.z.number().int(),
  gaps: zod_1.z.number().int(), // informational: gaps also count in their reviewStatus bucket
  changed: zod_1.z.number().int(), // pending values whose previous version had a different value/evidence
});
exports.VersionSummary = zod_1.z.object({
  id: zod_1.z.string(),
  versionNo: zod_1.z.number().int(),
  status: exports.VersionStatus,
  lastError: zod_1.z.string().nullable(),
  attempt: zod_1.z.number().int(),
  createdAt: zod_1.z.string(),
  updatedAt: zod_1.z.string(),
});
exports.DocumentSummary = zod_1.z.object({
  id: zod_1.z.string(),
  type: exports.DocType,
  title: zod_1.z.string(),
  currentVersion: exports.VersionSummary,
  progress: exports.Progress.nullable(), // null until the current version is extracted
  updatedAt: zod_1.z.string(),
});
exports.Review = zod_1.z.object({
  id: zod_1.z.string(),
  action: zod_1.z.enum(["approve", "correct"]),
  correctedValue: zod_1.z.string().nullable(),
  note: zod_1.z.string().nullable(),
  carriedFromVersionNo: zod_1.z.number().int().nullable(), // set when this review was carried over
  createdAt: zod_1.z.string(),
});
exports.PreviousValue = zod_1.z.object({
  versionNo: zod_1.z.number().int(),
  value: zod_1.z.string().nullable(),
  effectiveValue: zod_1.z.string().nullable(),
  evidence: zod_1.z.string().nullable(),
  gapReason: zod_1.z.string().nullable(),
  latestReview: exports.Review.nullable(),
});
exports.Value = zod_1.z.object({
  id: zod_1.z.string(),
  versionId: zod_1.z.string(),
  field: zod_1.z.string(),
  fieldType: exports.FieldType,
  value: zod_1.z.string().nullable(), // null => gap
  effectiveValue: zod_1.z.string().nullable(), // latest correction ?? value
  evidence: zod_1.z.string().nullable(), // exact quote as it appears in parsedText
  evidenceStart: zod_1.z.number().int().nullable(), // char offsets into version.parsedText
  evidenceEnd: zod_1.z.number().int().nullable(),
  gapReason: zod_1.z.string().nullable(),
  reviewStatus: exports.ReviewStatus,
  latestReview: exports.Review.nullable(),
  previous: exports.PreviousValue.nullable(), // same field on the base version, if any
  changed: zod_1.z.boolean(), // true => evidence or value differs from previous
});
exports.DocumentDetail = zod_1.z.object({
  document: zod_1.z.object({
    id: zod_1.z.string(),
    type: exports.DocType,
    title: zod_1.z.string(),
    currentVersionNo: zod_1.z.number().int(),
  }),
  version: exports.VersionSummary.extend({
    baseVersionNo: zod_1.z.number().int().nullable(),
    parsedText: zod_1.z.string().nullable(), // null until parsed
    isCurrent: zod_1.z.boolean(),
  }),
  versions: zod_1.z.array(exports.VersionSummary), // all versions, ascending
  values: zod_1.z.array(exports.Value), // empty unless status === "extracted"
  progress: exports.Progress.nullable(),
});
exports.UploadResponse = zod_1.z.object({
  document: exports.DocumentSummary,
  version: exports.VersionSummary,
  deduplicated: zod_1.z.boolean(),
  supersededVersionNo: zod_1.z.number().int().nullable(),
});
exports.ReviewRequest = zod_1.z.discriminatedUnion("action", [
  zod_1.z.object({
    action: zod_1.z.literal("approve"),
    note: zod_1.z.string().max(2000).optional(),
  }),
  zod_1.z.object({
    action: zod_1.z.literal("correct"),
    correctedValue: zod_1.z.string().min(1),
    note: zod_1.z.string().max(2000).optional(),
  }),
]);
exports.ApiError = zod_1.z.object({
  error: zod_1.z.object({ code: zod_1.z.string(), message: zod_1.z.string() }),
});
var isActive = function (s) {
  return s === "queued" || s === "extracting";
};
exports.isActive = isActive;
