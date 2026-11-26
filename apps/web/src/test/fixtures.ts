import type { DocumentSummary, Value, VersionStatus } from "@lomi/contracts";
import {
  applyMockReview,
  createMockDatabase,
  createNextVersion,
  refreshDatabase,
  toDocumentDetail,
  toDocumentSummary,
} from "../mocks/data";

export function summary(
  id: string,
  status: VersionStatus,
  pending = 0,
  updatedAt = "2026-01-01T00:00:00Z",
): DocumentSummary {
  return {
    id,
    type: "invoice",
    title: id,
    currentVersion: {
      id: `${id}-v1`,
      versionNo: 1,
      status,
      lastError: status === "failed" ? "Extraction failed" : null,
      attempt: 1,
      createdAt: updatedAt,
      updatedAt,
    },
    progress:
      status === "extracted"
        ? {
            versionNo: 1,
            total: 5,
            pending,
            approved: 5 - pending,
            corrected: 0,
            carriedOver: 0,
            gaps: 0,
            changed: 0,
          }
        : null,
    updatedAt,
  };
}

export function extractedInvoice() {
  const database = createMockDatabase(0);
  refreshDatabase(database, 5000);
  const document = database.documents[0];
  return {
    database,
    document,
    detail: toDocumentDetail(document, 1)!,
    summary: toDocumentSummary(document),
  };
}

export function reviewedInvoiceV2() {
  const fixture = extractedInvoice();
  for (const value of fixture.detail.values) {
    applyMockReview(
      fixture.document,
      value.id,
      { action: "approve", note: "Checked against source" },
      5500,
    );
  }
  createNextVersion(fixture.document, "1718-94a929a0", 6000);
  refreshDatabase(fixture.database, 9000);
  return toDocumentDetail(fixture.document, 2)!;
}

export function valueWithSpan(id: string, evidenceStart: number, evidenceEnd: number): Value {
  return {
    id,
    versionId: "version-1",
    field: id,
    fieldType: "string",
    value: id,
    effectiveValue: id,
    evidence: null,
    evidenceStart,
    evidenceEnd,
    gapReason: null,
    reviewStatus: "pending",
    latestReview: null,
    previous: null,
    changed: false,
  };
}
