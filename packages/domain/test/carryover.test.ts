import { describe, expect, it } from "vitest";
import { computeCarryOver, type PreviousValue } from "../src/carryover.ts";
import { validateExtraction, type LlmField, type ValidatedValue } from "../src/validate.ts";
import { INVOICE_V1, INVOICE_V2 } from "./helpers.ts";
import { INVOICE_V1_OUT, INVOICE_V2_OUT } from "./llm-outputs.ts";

const v1 = validateExtraction({
  docType: "invoice",
  versionNo: 1,
  text: INVOICE_V1,
  fields: INVOICE_V1_OUT,
});
const v2 = (out: LlmField[] = INVOICE_V2_OUT) =>
  validateExtraction({ docType: "invoice", versionNo: 2, text: INVOICE_V2, fields: out });

/** v1 values as stored, every one reviewed (or not). */
const previous = (reviewed = true, vals: ValidatedValue[] = v1): PreviousValue[] =>
  vals.map((v) => ({
    id: `val-${v.field}`,
    field: v.field,
    value: v.value,
    evidence: v.evidence,
    gapReason: v.gapReason,
    latestReviewId: reviewed ? `rev-${v.field}` : null,
  }));

const decide = (prev: PreviousValue[], next = v2()) =>
  Object.fromEntries(
    computeCarryOver({ previous: prev, next, nextText: INVOICE_V2 }).map((d) => [d.field, d]),
  );

describe("invoice v1 -> v2 (the brief's acceptance scenario)", () => {
  it("re-queues exactly the two changed fields; the other three carry their reviews", () => {
    const d = decide(previous());
    const pending = Object.values(d)
      .filter((x) => x.reviewStatus === "pending")
      .map((x) => x.field)
      .toSorted();
    expect(pending).toEqual(["due_date", "total_amount"]);
    for (const f of ["invoice_number", "issue_date", "vendor_name"]) {
      expect(d[f]).toMatchObject({
        reviewStatus: "carried_over",
        changed: false,
        carryReviewId: `rev-${f}`,
      });
    }
    expect(d.due_date).toMatchObject({
      changed: true,
      previousValueId: "val-due_date",
      carryReviewId: null,
    });
    expect(d.total_amount).toMatchObject({ changed: true, previousValueId: "val-total_amount" });
  });

  it("is position-independent: v2 inserts a paragraph and shifts every offset, yet unchanged quotes still match", () => {
    const off1 = v1.find((v) => v.field === "vendor_name")!;
    const off2 = v2().find((v) => v.field === "invoice_number")!;
    expect(off2.evidenceStart).not.toBe(
      v1.find((v) => v.field === "invoice_number")!.evidenceStart,
    ); // shifted by "(REVISED)"
    expect(off1.evidenceStart).toBe(0);
    expect(decide(previous()).invoice_number!.reviewStatus).toBe("carried_over");
  });

  it("still carries when the model quotes a different line in v2, as long as the old quote is still there", () => {
    // v2 adds "supersedes the version issued on 2025-09-14", which the model might quote instead.
    const out = INVOICE_V2_OUT.map((f) =>
      f.field === "issue_date"
        ? { ...f, evidence: "supersedes the version issued on 2025-09-14" }
        : f,
    );
    expect(decide(previous(), v2(out)).issue_date!.reviewStatus).toBe("carried_over");
  });

  it("does not carry when the value is the same but the reviewed quote is gone", () => {
    const prev = previous().map((p) =>
      p.field === "vendor_name" ? { ...p, evidence: "MERIDIAN OFFICE SUPPLIES INC" } : p,
    );
    expect(decide(prev).vendor_name).toMatchObject({ reviewStatus: "pending", changed: true });
  });

  it("does not carry when the quote survives but the model now reads a different value", () => {
    const out = INVOICE_V2_OUT.map((f) =>
      f.field === "invoice_number" ? { ...f, value: "INV-2025-0848" } : f,
    );
    // value no longer matches its evidence -> it's a gap, which is also a change
    expect(decide(previous(), v2(out)).invoice_number).toMatchObject({
      reviewStatus: "pending",
      changed: true,
    });
  });

  it("unchanged but never reviewed: stays pending, but is not flagged as changed", () => {
    const d = decide(previous(false));
    expect(d.invoice_number).toMatchObject({
      reviewStatus: "pending",
      changed: false,
      carryReviewId: null,
    });
    expect(d.due_date).toMatchObject({ reviewStatus: "pending", changed: true });
  });

  it("a value that became a gap, or a gap that became a value, is a change", () => {
    const out = INVOICE_V2_OUT.map((f) =>
      f.field === "vendor_name" ? { ...f, value: null, evidence: null, not_found_reason: "x" } : f,
    );
    expect(decide(previous(), v2(out)).vendor_name).toMatchObject({
      changed: true,
      reviewStatus: "pending",
    });

    const v1Gap = v1.map((v) =>
      v.field === "vendor_name"
        ? ({
            ...v,
            value: null,
            evidence: null,
            evidenceStart: null,
            evidenceEnd: null,
            gapReason: "x",
          } as ValidatedValue)
        : v,
    );
    expect(decide(previous(true, v1Gap)).vendor_name).toMatchObject({
      changed: true,
      reviewStatus: "pending",
    });
  });

  it("a field with no previous counterpart is simply pending", () => {
    expect(decide([]).invoice_number).toMatchObject({
      previousValueId: null,
      changed: false,
      reviewStatus: "pending",
    });
  });
});
