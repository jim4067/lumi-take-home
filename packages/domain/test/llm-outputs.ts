import type { LlmField } from "../src/validate.ts";

/** What a well-behaved model returns for each fixture (canonical values, verbatim quotes). */
export const INVOICE_V1_OUT: LlmField[] = [
  {
    field: "invoice_number",
    value: "INV-2025-0847",
    evidence: "Invoice Number: INV-2025-0847",
    not_found_reason: null,
  },
  {
    field: "issue_date",
    value: "2025-09-14",
    evidence: "Issue Date: 2025-09-14",
    not_found_reason: null,
  },
  {
    field: "due_date",
    value: "2025-10-14",
    evidence: "Due Date: 2025-10-14",
    not_found_reason: null,
  },
  {
    field: "vendor_name",
    value: "Meridian Office Supplies LLC",
    evidence: "MERIDIAN OFFICE SUPPLIES LLC",
    not_found_reason: null,
  },
  {
    field: "total_amount",
    value: "5230.29",
    evidence: "Total Due: $5,230.29",
    not_found_reason: null,
  },
];

export const INVOICE_V2_OUT: LlmField[] = [
  {
    field: "invoice_number",
    value: "INV-2025-0847",
    evidence: "Invoice Number: INV-2025-0847",
    not_found_reason: null,
  },
  {
    field: "issue_date",
    value: "2025-09-14",
    evidence: "Issue Date: 2025-09-14",
    not_found_reason: null,
  },
  {
    field: "due_date",
    value: "2025-11-13",
    evidence: "Due Date: 2025-11-13",
    not_found_reason: null,
  },
  {
    field: "vendor_name",
    value: "Meridian Office Supplies LLC",
    evidence: "MERIDIAN OFFICE SUPPLIES LLC",
    not_found_reason: null,
  },
  {
    field: "total_amount",
    value: "6126.45",
    evidence: "Total Due: $6,126.45",
    not_found_reason: null,
  },
];

export const LEASE_OUT: LlmField[] = [
  {
    field: "tenant_name",
    value: "Dana Okafor",
    evidence: 'Dana Okafor ("Tenant")',
    not_found_reason: null,
  },
  {
    field: "monthly_rent",
    value: "2350.00",
    evidence: "monthly rent of $2,350.00",
    not_found_reason: null,
  },
  {
    field: "security_deposit",
    value: "3525.00",
    evidence: "the sum of $3,525.00 as a security deposit",
    not_found_reason: null,
  },
  {
    field: "lease_start",
    value: "2025-03-01",
    evidence: "commencing on March 1, 2025",
    not_found_reason: null,
  },
  // Model quotes across the wrapped line with a plain space; must still validate.
  {
    field: "term_months",
    value: "24",
    evidence: "twenty-four (24) months",
    not_found_reason: null,
  },
];

export const REPORT_OUT: LlmField[] = [
  {
    field: "report_quarter",
    value: "Q3 2025",
    evidence: "Reporting Period: Q3 2025",
    not_found_reason: null,
  },
  {
    field: "market_area",
    value: "Eastport-Harborview Submarket",
    evidence: "Market Area: Eastport-Harborview Submarket",
    not_found_reason: null,
  },
  {
    field: "vacancy_rate",
    value: "4.2",
    evidence: "The overall vacancy rate declined to 4.2%",
    not_found_reason: null,
  },
  {
    field: "average_rent_1br",
    value: "1985.00",
    evidence: "Average asking rent for a one-bedroom unit reached $1,985 per month",
    not_found_reason: null,
  },
  {
    field: "year_over_year_rent_growth",
    value: "3.8",
    evidence: "a year-over-year increase of 3.8%",
    not_found_reason: null,
  },
  // Not in the excerpt: the right answer is a gap with a reason.
  {
    field: "median_household_income",
    value: null,
    evidence: null,
    not_found_reason: "The excerpt does not mention household income.",
  },
];
