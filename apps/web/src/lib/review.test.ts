import { describe, expect, it } from "vitest";
import { reviewedInvoiceV2, summary } from "../test/fixtures";
import { attentionBanner, sortDocuments, sortValues } from "./review";

describe("attention ordering", () => {
  it("puts failed, pending, active, then completed documents first", () => {
    const documents = [
      summary("done", "extracted", 0),
      summary("active", "extracting"),
      summary("queued", "queued"),
      summary("pending", "extracted", 2),
      summary("failed", "failed"),
    ];
    expect(sortDocuments(documents).map((document) => document.id)).toEqual([
      "failed",
      "pending",
      "active",
      "queued",
      "done",
    ]);
  });

  it("puts changed v2 values first and writes the reviewer banner", () => {
    const detail = reviewedInvoiceV2();
    expect(sortValues(detail.values).map((value) => value.field)).toEqual([
      "due_date",
      "total_amount",
      "invoice_number",
      "issue_date",
      "vendor_name",
    ]);
    expect(attentionBanner(detail)).toBe("2 values changed since v1 need review");
    expect(detail.progress).toMatchObject({ pending: 2, changed: 2, carriedOver: 3, approved: 0 });
  });

  it("celebrates a fully reviewed version", () => {
    const detail = reviewedInvoiceV2();
    const values = detail.values.map((value) => ({ ...value, reviewStatus: "approved" as const }));
    expect(
      attentionBanner({
        ...detail,
        values,
        progress: { ...detail.progress!, pending: 0, approved: 5, carriedOver: 0, changed: 0 },
      }),
    ).toBe("All 5 values reviewed");
  });
});
