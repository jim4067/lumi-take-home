import type {
  DocType,
  DocumentDetail,
  DocumentSummary,
  FieldType,
  Progress,
  ReviewRequest,
  Value,
  VersionSummary,
} from "@lomi/contracts";
import { isActive } from "@lomi/contracts";

export interface MockVersion extends VersionSummary {
  baseVersionNo: number | null;
  parsedText: string | null;
  fileHash: string;
  extractAt: number;
}

export interface MockDocument {
  id: string;
  type: DocType;
  title: string;
  updatedAt: string;
  versions: MockVersion[];
  valuesByVersion: Record<number, Value[]>;
}

export interface MockDatabase {
  documents: MockDocument[];
  createdAt: number;
}

const invoiceV1Text = `MERIDIAN OFFICE SUPPLIES LLC
482 Commerce Way, Suite 210
Eastport, CA 94702

INVOICE

Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-10-14
Payment Terms: Net 30

Bill To:
Lomi Labs Inc.
900 Mission Street, Floor 5
San Francisco, CA 94103

Description                              Qty     Unit Price      Amount
----------------------------------------------------------------------
Standing desk, model SD-400               4        $589.00    $2,356.00
Ergonomic chair, model EC-220             4        $412.50    $1,650.00
Monitor arm, dual, model MA-2             6         $89.00      $534.00
Delivery and assembly                     1        $275.00      $275.00
----------------------------------------------------------------------
                                              Subtotal:       $4,815.00
                                              Sales Tax (8.625%): $415.29
                                              Total Due:      $5,230.29

Please reference the invoice number on all payments.
Payments by ACH to the account on file. A late fee of 1.5% per month
applies to balances outstanding past the due date.`;

const invoiceV2Text = invoiceV1Text
  .replace("INVOICE\n", "INVOICE (REVISED)\n")
  .replace("Due Date: 2025-10-14", "Due Date: 2025-11-13")
  .replace("Payment Terms: Net 30", "Payment Terms: Net 60")
  .replace(
    "Ergonomic chair, model EC-220             4        $412.50    $1,650.00",
    "Ergonomic chair, model EC-220             6        $412.50    $2,475.00",
  )
  .replace("Subtotal:       $4,815.00", "Subtotal:       $5,640.00")
  .replace("Sales Tax (8.625%): $415.29", "Sales Tax (8.625%): $486.45")
  .replace("Total Due:      $5,230.29", "Total Due:      $6,126.45")
  .replace(
    "Please reference",
    "This revised invoice supersedes the version issued on 2025-09-14 and\nreflects two additional ergonomic chairs and updated payment terms.\nPlease reference",
  );

const leaseText = `RESIDENTIAL LEASE AGREEMENT (EXCERPT)

Premises: 1200 Harbor Street, Unit 4B, Eastport, CA 94701

1. PARTIES. This Lease Agreement is entered into between Harborview
Residential LP ("Landlord") and Dana Okafor ("Tenant").

2. TERM. The initial term of this Lease shall be twenty-four (24)
months, commencing on March 1, 2025 and ending on February 28, 2027,
unless terminated earlier in accordance with this Agreement.

3. RENT. Tenant shall pay Landlord monthly rent of $2,350.00, due on
the first day of each calendar month. Rent received after the fifth
day of the month is subject to a late charge of $75.00.

4. SECURITY DEPOSIT. Upon execution of this Agreement, Tenant shall
deposit with Landlord the sum of $3,525.00 as a security deposit,
to be held and disbursed in accordance with applicable law.`;

const marketText = `EASTPORT RENTAL MARKET REPORT (EXCERPT)
Prepared by Shoreline Market Analytics

Reporting Period: Q3 2025
Market Area: Eastport-Harborview Submarket

MARKET OVERVIEW

The Eastport-Harborview Submarket continued to tighten through the
third quarter. The overall vacancy rate declined to 4.2%, down from
4.9% in the prior quarter, driven by steady absorption of the two
projects delivered in late 2024 and no new completions this quarter.

Average asking rent for a one-bedroom unit reached $1,985 per month,
a year-over-year increase of 3.8%. Two-bedroom units averaged $2,540
per month over the same period. Concessions remain limited to
select lease-ups, with most stabilized properties offering none.

OUTLOOK
Shoreline Market Analytics expects vacancy to remain below 5%
through the next four quarters, with rent growth moderating toward
3% as affordability pressure builds at the upper end of the market.`;

function version(
  documentId: string,
  versionNo: number,
  now: number,
  fileHash: string,
  parsedText: string | null,
): MockVersion {
  const timestamp = new Date(now).toISOString();
  return {
    id: `${documentId}-v${versionNo}`,
    versionNo,
    status: "queued",
    lastError: null,
    attempt: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    baseVersionNo: versionNo === 1 ? null : versionNo - 1,
    parsedText,
    fileHash,
    extractAt: now + 2200,
  };
}

interface ValueInput {
  field: string;
  fieldType: FieldType;
  value: string | null;
  evidence?: string | null;
  gapReason?: string | null;
}

function makeValue(mockVersion: MockVersion, input: ValueInput): Value {
  const evidence = input.evidence ?? null;
  const evidenceStart =
    evidence && mockVersion.parsedText ? mockVersion.parsedText.indexOf(evidence) : -1;
  if (evidence && evidenceStart < 0) throw new Error(`Mock evidence not found: ${evidence}`);
  return {
    id: `${mockVersion.id}-${input.field}`,
    versionId: mockVersion.id,
    field: input.field,
    fieldType: input.fieldType,
    value: input.value,
    effectiveValue: input.value,
    evidence,
    evidenceStart: evidenceStart >= 0 ? evidenceStart : null,
    evidenceEnd: evidenceStart >= 0 && evidence ? evidenceStart + evidence.length : null,
    gapReason: input.gapReason ?? null,
    reviewStatus: "pending",
    latestReview: null,
    previous: null,
    changed: false,
  };
}

function invoiceFields(mockVersion: MockVersion, revised = false): Value[] {
  const inputs: ValueInput[] = [
    {
      field: "invoice_number",
      fieldType: "string",
      value: "INV-2025-0847",
      evidence: "Invoice Number: INV-2025-0847",
    },
    {
      field: "issue_date",
      fieldType: "date",
      value: "2025-09-14",
      evidence: "Issue Date: 2025-09-14",
    },
    {
      field: "due_date",
      fieldType: "date",
      value: revised ? "2025-11-13" : "2025-10-14",
      evidence: revised ? "Due Date: 2025-11-13" : "Due Date: 2025-10-14",
    },
    {
      field: "vendor_name",
      fieldType: "string",
      value: "MERIDIAN OFFICE SUPPLIES LLC",
      evidence: "MERIDIAN OFFICE SUPPLIES LLC",
    },
    {
      field: "total_amount",
      fieldType: "money",
      value: revised ? "6126.45" : "5230.29",
      evidence: revised ? "Total Due:      $6,126.45" : "Total Due:      $5,230.29",
    },
  ];
  return inputs.map((input) => makeValue(mockVersion, input));
}

function leaseFields(mockVersion: MockVersion): Value[] {
  const inputs: ValueInput[] = [
    {
      field: "tenant_name",
      fieldType: "string",
      value: "Dana Okafor",
      evidence: 'Dana Okafor ("Tenant")',
    },
    {
      field: "monthly_rent",
      fieldType: "money",
      value: "2350.00",
      evidence: "monthly rent of $2,350.00",
    },
    {
      field: "security_deposit",
      fieldType: "money",
      value: "3525.00",
      evidence: "the sum of $3,525.00 as a security deposit",
    },
    {
      field: "lease_start",
      fieldType: "date",
      value: "2025-03-01",
      evidence: "commencing on March 1, 2025",
    },
    { field: "term_months", fieldType: "number", value: "24", evidence: "twenty-four (24)" },
  ];
  return inputs.map((input) => makeValue(mockVersion, input));
}

function marketFields(mockVersion: MockVersion): Value[] {
  const inputs: ValueInput[] = [
    {
      field: "report_quarter",
      fieldType: "string",
      value: "Q3 2025",
      evidence: "Reporting Period: Q3 2025",
    },
    {
      field: "market_area",
      fieldType: "string",
      value: "Eastport-Harborview Submarket",
      evidence: "Market Area: Eastport-Harborview Submarket",
    },
    {
      field: "vacancy_rate",
      fieldType: "percent",
      value: "4.2",
      evidence: "vacancy rate declined to 4.2%",
    },
    {
      field: "average_rent_1br",
      fieldType: "money",
      value: "1985",
      evidence: "one-bedroom unit reached $1,985 per month",
    },
    {
      field: "year_over_year_rent_growth",
      fieldType: "percent",
      value: "3.8",
      evidence: "a year-over-year increase of 3.8%",
    },
    {
      field: "median_household_income",
      fieldType: "money",
      value: null,
      evidence: null,
      gapReason: "Median household income is not stated in this excerpt.",
    },
  ];
  return inputs.map((input) => makeValue(mockVersion, input));
}

function initialValues(type: DocType, mockVersion: MockVersion) {
  if (type === "invoice") return invoiceFields(mockVersion);
  if (type === "lease") return leaseFields(mockVersion);
  return marketFields(mockVersion);
}

function seedDocument(
  id: string,
  type: DocType,
  title: string,
  text: string,
  hash: string,
  now: number,
): MockDocument {
  const firstVersion = version(id, 1, now, hash, text);
  return {
    id,
    type,
    title,
    updatedAt: firstVersion.updatedAt,
    versions: [firstVersion],
    valuesByVersion: { 1: initialValues(type, firstVersion) },
  };
}

export function createMockDatabase(now = Date.now()): MockDatabase {
  return {
    createdAt: now,
    documents: [
      seedDocument(
        "doc-invoice-001",
        "invoice",
        "Invoice — Meridian Office Supplies",
        invoiceV1Text,
        "1624-52b3e369",
        now,
      ),
      seedDocument(
        "doc-lease-001",
        "lease",
        "Lease excerpt — 1200 Harbor Street, Unit 4B",
        leaseText,
        "1737-4fa86de7",
        now + 350,
      ),
      seedDocument(
        "doc-report-001",
        "market_report",
        "Market report excerpt — Eastport Rental Market, Q3",
        marketText,
        "1762-b10e0bd6",
        now + 700,
      ),
    ],
  };
}

export function refreshDatabase(database: MockDatabase, now = Date.now()) {
  for (const document of database.documents) {
    for (const mockVersion of document.versions) {
      if (!isActive(mockVersion.status)) continue;
      const nextStatus =
        now >= mockVersion.extractAt
          ? "extracted"
          : now >= mockVersion.extractAt - 1400
            ? "extracting"
            : "queued";
      if (nextStatus !== mockVersion.status) {
        mockVersion.status = nextStatus;
        mockVersion.updatedAt = new Date(now).toISOString();
        document.updatedAt = mockVersion.updatedAt;
      }
    }
  }
}

function calculateProgress(values: Value[], versionNo: number): Progress {
  return {
    versionNo,
    total: values.length,
    pending: values.filter((value) => value.reviewStatus === "pending").length,
    approved: values.filter((value) => value.reviewStatus === "approved").length,
    corrected: values.filter((value) => value.reviewStatus === "corrected").length,
    carriedOver: values.filter((value) => value.reviewStatus === "carried_over").length,
    gaps: values.filter((value) => value.value === null).length,
    changed: values.filter((value) => value.changed && value.reviewStatus === "pending").length,
  };
}

export function toDocumentSummary(document: MockDocument): DocumentSummary {
  const current = document.versions.at(-1)!;
  const {
    baseVersionNo: _base,
    parsedText: _text,
    fileHash: _hash,
    extractAt: _extractAt,
    ...summary
  } = current;
  return {
    id: document.id,
    type: document.type,
    title: document.title,
    currentVersion: summary,
    progress:
      current.status === "extracted"
        ? calculateProgress(document.valuesByVersion[current.versionNo] ?? [], current.versionNo)
        : null,
    updatedAt: document.updatedAt,
  };
}

export function toDocumentDetail(
  document: MockDocument,
  requestedVersion?: number,
): DocumentDetail | null {
  const mockVersion =
    requestedVersion === undefined
      ? document.versions.at(-1)
      : document.versions.find((item) => item.versionNo === requestedVersion);
  if (!mockVersion) return null;
  const current = document.versions.at(-1)!;
  const {
    baseVersionNo,
    parsedText,
    fileHash: _hash,
    extractAt: _extractAt,
    ...summary
  } = mockVersion;
  return {
    document: {
      id: document.id,
      type: document.type,
      title: document.title,
      currentVersionNo: current.versionNo,
    },
    version: {
      ...summary,
      baseVersionNo,
      parsedText,
      isCurrent: mockVersion.versionNo === current.versionNo,
    },
    versions: document.versions.map((item) => {
      const {
        baseVersionNo: _base,
        parsedText: _text,
        fileHash: _versionHash,
        extractAt: _versionExtract,
        ...versionSummary
      } = item;
      return versionSummary;
    }),
    values:
      mockVersion.status === "extracted"
        ? (document.valuesByVersion[mockVersion.versionNo] ?? [])
        : [],
    progress:
      mockVersion.status === "extracted"
        ? calculateProgress(
            document.valuesByVersion[mockVersion.versionNo] ?? [],
            mockVersion.versionNo,
          )
        : null,
  };
}

export async function hashFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return `${bytes.length}-${hash.toString(16)}`;
}

export function createUploadedDocument(
  type: DocType,
  title: string,
  fileHash: string,
  now = Date.now(),
) {
  const id = `doc-upload-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const text = type === "invoice" ? invoiceV1Text : type === "lease" ? leaseText : marketText;
  const mockVersion = version(id, 1, now, fileHash, text);
  const document: MockDocument = {
    id,
    type,
    title,
    updatedAt: mockVersion.updatedAt,
    versions: [mockVersion],
    valuesByVersion: { 1: initialValues(type, mockVersion) },
  };
  return document;
}

function previousValue(value: Value): NonNullable<Value["previous"]> {
  const versionNo = Number(value.versionId.match(/-v(\d+)/)?.[1] ?? 1);
  return {
    versionNo,
    value: value.value,
    effectiveValue: value.effectiveValue,
    evidence: value.evidence,
    gapReason: value.gapReason,
    latestReview: value.latestReview,
  };
}

export function createNextVersion(document: MockDocument, fileHash: string, now = Date.now()) {
  const previousVersion = document.versions.at(-1)!;
  const supersededVersionNo = isActive(previousVersion.status) ? previousVersion.versionNo : null;
  if (supersededVersionNo !== null) {
    previousVersion.status = "superseded";
    previousVersion.updatedAt = new Date(now).toISOString();
  }
  const versionNo = previousVersion.versionNo + 1;
  const text =
    document.type === "invoice" && versionNo === 2 ? invoiceV2Text : previousVersion.parsedText;
  const mockVersion = version(document.id, versionNo, now, fileHash, text);
  document.versions.push(mockVersion);
  document.updatedAt = mockVersion.updatedAt;

  if (document.type === "invoice" && versionNo === 2) {
    const previousValues = document.valuesByVersion[1];
    document.valuesByVersion[2] = invoiceFields(mockVersion, true).map((value) => {
      const previous = previousValues.find((item) => item.field === value.field)!;
      const changed = value.value !== previous.value || value.evidence !== previous.evidence;
      if (changed) return { ...value, previous: previousValue(previous), changed: true };
      const carriedReview = previous.latestReview
        ? { ...previous.latestReview, id: `${value.id}-carried-review`, carriedFromVersionNo: 1 }
        : null;
      return {
        ...value,
        reviewStatus: "carried_over" as const,
        latestReview: carriedReview,
        previous: previousValue(previous),
        changed: false,
      };
    });
  } else {
    document.valuesByVersion[versionNo] = (
      document.valuesByVersion[previousVersion.versionNo] ?? []
    ).map((previous) => ({
      ...makeValue(mockVersion, {
        field: previous.field,
        fieldType: previous.fieldType,
        value: previous.value,
        evidence: previous.evidence,
        gapReason: previous.gapReason,
      }),
      effectiveValue: previous.effectiveValue,
      reviewStatus: "carried_over" as const,
      latestReview: previous.latestReview
        ? {
            ...previous.latestReview,
            id: `${mockVersion.id}-${previous.field}-review`,
            carriedFromVersionNo: previousVersion.versionNo,
          }
        : null,
      previous: previousValue(previous),
      changed: false,
    }));
  }
  return { mockVersion, supersededVersionNo };
}

export function applyMockReview(
  document: MockDocument,
  valueId: string,
  request: ReviewRequest,
  now = Date.now(),
) {
  const current = document.versions.at(-1)!;
  if (current.status !== "extracted") return null;
  const values = document.valuesByVersion[current.versionNo] ?? [];
  const index = values.findIndex((value) => value.id === valueId);
  if (index < 0) return null;
  const value = values[index];
  const corrected = request.action === "correct";
  const updated: Value = {
    ...value,
    reviewStatus: corrected ? "corrected" : "approved",
    effectiveValue: corrected ? request.correctedValue : value.value,
    latestReview: {
      id: `review-${now}-${Math.random().toString(36).slice(2, 6)}`,
      action: request.action,
      correctedValue: corrected ? request.correctedValue : null,
      note: request.note ?? null,
      carriedFromVersionNo: null,
      createdAt: new Date(now).toISOString(),
    },
  };
  values[index] = updated;
  document.updatedAt = new Date(now).toISOString();
  return updated;
}
