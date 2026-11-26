import { describe, expect, it } from "vitest";
import { canonicalize, findDates, valueMatchesEvidence } from "../src/values.ts";

describe("canonicalize", () => {
  it.each([
    ["money", "$5,230.29", "5230.29"],
    ["money", "2350", "2350.00"],
    ["money", "USD 1,985", "1985.00"],
    ["money", "5230.295", null],
    ["money", "about five grand", null],
    ["percent", "4.2%", "4.2"],
    ["percent", "3.80", "3.8"],
    ["number", "24", "24"],
    ["number", "twenty-four", null],
    ["date", "2025-09-14", "2025-09-14"],
    ["date", "March 1, 2025", "2025-03-01"],
    ["date", "1 Sept 2025", "2025-09-01"],
    ["date", "2025-02-30", null],
    ["date", "03/04/2025", null],
    ["string", "  INV-2025-0847 ", "INV-2025-0847"],
    ["string", "   ", null],
  ] as const)("%s %j -> %j", (type, input, out) => {
    expect(canonicalize(type, input)).toBe(out);
  });
});

describe("findDates", () => {
  it("finds ISO and written dates, ignores ambiguous numeric ones", () => {
    expect(findDates("commencing on March 1, 2025 and ending on February 28, 2027")).toEqual([
      "2025-03-01",
      "2027-02-28",
    ]);
    expect(findDates("Issue Date: 2025-09-14, paid 09/14/2025")).toEqual(["2025-09-14"]);
  });
});

describe("valueMatchesEvidence", () => {
  it.each([
    ["money", "5230.29", "Total Due: $5,230.29", true],
    ["money", "4815.00", "Total Due: $5,230.29", false],
    ["money", "1985.00", "one-bedroom unit reached $1,985 per month", true],
    ["percent", "4.2", "vacancy rate declined to 4.2%, down from 4.9%", true],
    ["percent", "4.5", "vacancy rate declined to 4.2%", false],
    ["number", "24", "twenty-four (24)\nmonths", true],
    ["date", "2025-03-01", "commencing on March 1, 2025", true],
    ["date", "2025-03-02", "commencing on March 1, 2025", false],
    ["string", "Dana Okafor", 'and Dana Okafor ("Tenant")', true],
    ["string", "Meridian Office Supplies LLC", "MERIDIAN OFFICE SUPPLIES LLC", true],
    ["string", "Dana Okafor", "Harborview Residential LP", false],
  ] as const)("%s %s in %j -> %s", (type, value, evidence, ok) => {
    expect(valueMatchesEvidence(type, value, evidence)).toBe(ok);
  });
});
