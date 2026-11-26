import type { DocumentDetail, DocumentSummary, FieldType, Value } from "@lomi/contracts";
import { isActive } from "@lomi/contracts";

function documentRank(document: DocumentSummary) {
  if (document.currentVersion.status === "failed") return 0;
  if ((document.progress?.pending ?? 0) > 0) return 1;
  if (isActive(document.currentVersion.status)) return 2;
  return 3;
}

export function sortDocuments(documents: DocumentSummary[]) {
  return documents.toSorted((a, b) => {
    const rank = documentRank(a) - documentRank(b);
    return rank || b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title);
  });
}

function valueRank(value: Value) {
  if (value.changed && value.reviewStatus === "pending") return 0;
  if (value.value === null && value.reviewStatus === "pending") return 1;
  if (value.reviewStatus === "pending") return 2;
  if (value.reviewStatus === "corrected") return 3;
  if (value.reviewStatus === "approved") return 4;
  return 5;
}

export function sortValues(values: Value[]) {
  return values.toSorted((a, b) => valueRank(a) - valueRank(b) || a.field.localeCompare(b.field));
}

export function attentionBanner(detail: DocumentDetail) {
  const progress = detail.progress;
  if (!progress || progress.total === 0) return "No extracted values to review yet";

  const changed = detail.values.filter(
    (value) => value.changed && value.reviewStatus === "pending",
  ).length;
  const gaps = detail.values.filter(
    (value) => value.value === null && value.reviewStatus === "pending",
  ).length;
  const gapText = gaps > 0 ? ` · ${gaps} ${gaps === 1 ? "gap" : "gaps"}` : "";

  if (changed > 0) {
    const version = detail.version.baseVersionNo;
    const since = version ? ` since v${version}` : "";
    return `${changed} ${changed === 1 ? "value" : "values"} changed${since} need${changed === 1 ? "s" : ""} review${gapText}`;
  }
  if (progress.pending > 0) {
    return `${progress.pending} ${progress.pending === 1 ? "value needs" : "values need"} review${gapText}`;
  }
  return `All ${progress.total} values reviewed`;
}

export function validateCorrectedValue(rawValue: string, fieldType: FieldType) {
  const value = rawValue.trim();
  if (!value) return "Enter a corrected value.";
  if (fieldType === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Use the date format YYYY-MM-DD.";
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      return "Enter a valid calendar date.";
    }
  }
  if (["money", "number", "percent"].includes(fieldType) && !/^-?\d+(?:\.\d+)?$/.test(value)) {
    return "Enter a decimal number without a currency symbol, percent sign, or commas.";
  }
  return null;
}
