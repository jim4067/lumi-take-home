import { describe, expect, it } from "vitest";
import { validateExtraction, type LlmField } from "../src/validate.ts";
import { INVOICE_V1, LEASE, REPORT } from "./helpers.ts";
import { INVOICE_V1_OUT, LEASE_OUT, REPORT_OUT } from "./llm-outputs.ts";

const run = (fields: LlmField[], text = INVOICE_V1, docType = "invoice" as const) =>
  validateExtraction({ docType, versionNo: 1, text, fields });
const byField = (vs: ReturnType<typeof run>, f: string) => vs.find((v) => v.field === f)!;
const withField = (f: string, patch: Partial<LlmField>) =>
  INVOICE_V1_OUT.map((x) => (x.field === f ? { ...x, ...patch } : x));

describe("validateExtraction on real fixture text", () => {
  it.each([
    ["invoice", INVOICE_V1, INVOICE_V1_OUT, 0],
    ["lease", LEASE, LEASE_OUT, 0],
    ["market_report", REPORT, REPORT_OUT, 1],
  ] as const)(
    "%s: every value validates, only true absences are gaps",
    (docType, text, out, gaps) => {
      const vs = validateExtraction({ docType, versionNo: 1, text, fields: out });
      expect(vs.filter((v) => v.value === null)).toHaveLength(gaps);
      for (const v of vs) {
        if (v.value !== null) expect(text.slice(v.evidenceStart, v.evidenceEnd)).toBe(v.evidence);
      }
    },
  );

  it("stores evidence as it appears in the document, not as the model typed it", () => {
    const v = byField(
      validateExtraction({ docType: "lease", versionNo: 1, text: LEASE, fields: LEASE_OUT }),
      "term_months",
    );
    expect(v.evidence).toBe("twenty-four (24)\nmonths");
  });

  it("keeps the model's reason for a field it couldn't find", () => {
    const vs = validateExtraction({
      docType: "market_report",
      versionNo: 1,
      text: REPORT,
      fields: REPORT_OUT,
    });
    expect(byField(vs, "median_household_income")).toMatchObject({
      value: null,
      gapReason: "The excerpt does not mention household income.",
    });
  });
});

describe("hallucination defense: anything unsupported becomes a gap, never a value", () => {
  it("evidence that does not appear verbatim in this version's text", () => {
    const v = byField(
      run(withField("total_amount", { evidence: "Total Due: $5,320.29", value: "5320.29" })),
      "total_amount",
    );
    expect(v.value).toBeNull();
    expect(v.gapReason).toMatch(/not found verbatim in v1 text/);
  });

  it("a real quote that does not support the reported value", () => {
    const v = byField(
      run(withField("total_amount", { evidence: "Subtotal: $4,815.00" })),
      "total_amount",
    );
    expect(v.value).toBeNull();
    expect(v.gapReason).toMatch(/not supported by its evidence/);
  });

  it("a value with no evidence", () => {
    expect(byField(run(withField("due_date", { evidence: null })), "due_date").gapReason).toMatch(
      /without quoting evidence/,
    );
  });

  it("a value that isn't valid for its type", () => {
    expect(
      byField(run(withField("due_date", { value: "next month" })), "due_date").gapReason,
    ).toMatch(/not a valid date/);
  });

  it("a field the model didn't return at all", () => {
    expect(
      byField(run(INVOICE_V1_OUT.filter((f) => f.field !== "vendor_name")), "vendor_name")
        .gapReason,
    ).toBe("Not returned by the model");
  });

  it("ignores unknown fields and returns exactly one entry per expected field, in spec order", () => {
    const vs = run([
      ...INVOICE_V1_OUT,
      { field: "bogus", value: "x", evidence: "INVOICE", not_found_reason: null },
    ]);
    expect(vs.map((v) => v.field)).toEqual([
      "invoice_number",
      "issue_date",
      "due_date",
      "vendor_name",
      "total_amount",
    ]);
  });

  it("canonicalizes loosely formatted model values", () => {
    expect(
      byField(run(withField("total_amount", { value: "$5,230.29" })), "total_amount").value,
    ).toBe("5230.29");
  });
});
