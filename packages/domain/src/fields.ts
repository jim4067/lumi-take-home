import type { DocType, FieldType } from "@lomi/contracts";

export interface FieldSpec {
  field: string;
  type: FieldType;
}

/**
 * Mirror of fixtures/expected-fields.json, kept as code so it's typed and ships inside the
 * package (Docker images don't carry fixtures/). test/fields.test.ts fails if the two drift.
 */
export const FIELD_SPECS = {
  invoice: [
    { field: "invoice_number", type: "string" },
    { field: "issue_date", type: "date" },
    { field: "due_date", type: "date" },
    { field: "vendor_name", type: "string" },
    { field: "total_amount", type: "money" },
  ],
  lease: [
    { field: "tenant_name", type: "string" },
    { field: "monthly_rent", type: "money" },
    { field: "security_deposit", type: "money" },
    { field: "lease_start", type: "date" },
    { field: "term_months", type: "number" },
  ],
  market_report: [
    { field: "report_quarter", type: "string" },
    { field: "market_area", type: "string" },
    { field: "vacancy_rate", type: "percent" },
    { field: "average_rent_1br", type: "money" },
    { field: "year_over_year_rent_growth", type: "percent" },
    { field: "median_household_income", type: "money" },
  ],
} as const satisfies Record<DocType, readonly FieldSpec[]>;

export function fieldSpecsFor(type: DocType): readonly FieldSpec[] {
  return FIELD_SPECS[type];
}

export function fieldTypeOf(type: DocType, field: string): FieldType | undefined {
  return FIELD_SPECS[type].find((f) => f.field === field)?.type;
}
