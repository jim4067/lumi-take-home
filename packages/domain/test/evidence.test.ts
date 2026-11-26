import { describe, expect, it } from "vitest";
import { containsEvidence, locateEvidence, normalizeForMatch } from "../src/evidence.ts";
import { INVOICE_V1, LEASE } from "./helpers.ts";

describe("locateEvidence", () => {
  it("finds an exact line and returns offsets into the raw text", () => {
    const span = locateEvidence(INVOICE_V1, "Total Due: $5,230.29");
    expect(span).not.toBeNull();
    expect(INVOICE_V1.slice(span!.start, span!.end)).toBe("Total Due: $5,230.29");
  });

  it("treats a wrapped line break as a space (the lease wraps mid-sentence)", () => {
    const span = locateEvidence(LEASE, "twenty-four (24) months");
    expect(span?.text).toBe("twenty-four (24)\nmonths");
  });

  it("tolerates extra/odd whitespace in the quote", () => {
    expect(locateEvidence(INVOICE_V1, "  Invoice   Number:\tINV-2025-0847 ")?.text).toBe(
      "Invoice Number: INV-2025-0847",
    );
  });

  it("matches typographic quotes, dashes, NBSP and ligatures against their plain forms", () => {
    const raw = "Tenant “Dana Okafor” signs ﬁnal lease — term 24";
    expect(locateEvidence(raw, 'Tenant "Dana Okafor" signs final lease - term 24')?.text).toBe(raw);
  });

  it("maps offsets correctly after a multi-char NFKC expansion", () => {
    const raw = "ﬁ Total: $10";
    expect(locateEvidence(raw, "Total: $10")?.text).toBe("Total: $10");
  });

  it("rejects hallucinated or altered quotes", () => {
    expect(locateEvidence(INVOICE_V1, "Total Due: $5,320.29")).toBeNull(); // digits transposed
    expect(locateEvidence(INVOICE_V1, "Amount Due: $5,230.29")).toBeNull(); // re-worded label
    expect(locateEvidence(INVOICE_V1, "total due: $5,230.29")).toBeNull(); // case is significant
    expect(locateEvidence(INVOICE_V1, "Total Due $5,230.29")).toBeNull(); // punctuation is significant
  });

  it("rejects empty quotes", () => {
    expect(locateEvidence(INVOICE_V1, "")).toBeNull();
    expect(locateEvidence(INVOICE_V1, "   \n ")).toBeNull();
  });
});

describe("normalizeForMatch / containsEvidence", () => {
  it("collapses whitespace and trims", () => {
    expect(normalizeForMatch("  a \n\n b\t c  ")).toBe("a b c");
  });
  it("agrees with locateEvidence", () => {
    expect(containsEvidence(LEASE, "commencing on March 1, 2025")).toBe(true);
    expect(containsEvidence(LEASE, "commencing on March 2, 2025")).toBe(false);
  });
});
