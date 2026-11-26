# Shared contract (BE ⇄ FE seam)

Both agents read this. **This file and `packages/contracts` are the only coupling between the backend and frontend.** If either side needs a change, change this file first, then the package, and tell the other side.

- The API is served under the base path **`/api`**. Dev: API on `http://localhost:3000`; Vite (`5173`) proxies `/api` there. Compose: `web` on `http://localhost:8080` (nginx), which proxies `/api` to `api:3000`.
- JSON everywhere except uploads (`multipart/form-data`).
- Errors always look like `{ "error": { "code": string, "message": string } }`, using the matching HTTP status (400 validation, 404 not found, 409 state conflict, 413 file too large, 415 not a PDF).
- **ETag:** every GET returns a weak `ETag`. The client sends `If-None-Match`, and the server returns `304` with an empty body when nothing changed. The browser handles this automatically for `fetch`; the FE doesn't have to do anything special.
- Timestamps are ISO-8601 strings in UTC. IDs are opaque strings (seeded docs keep their fixture ids, e.g. `doc-invoice-001`).

## Domain vocabulary

- **Document**: a stable identity (type + title). It has 1..n **versions**.
- **Version**: an immutable snapshot of one uploaded PDF (bytes + parsed text). `status`:
  - `queued`: waiting for a worker.
  - `extracting`: a worker holds a lease on it.
  - `extracted`: values exist and can be reviewed.
  - `failed`: `lastError` says why; it can be retried.
  - `superseded`: a newer version arrived before this one finished. It is kept and readable, never extracted.
- **Value**: one extracted field on one version.
  - A **gap** is a value with `value: null` and `gapReason` set. That happens when the LLM couldn't find the field, or when its quoted evidence wasn't found verbatim in the text.
- **Review**: approve, or correct. Corrections are **annotations**: the extracted `value` never changes; `effectiveValue` = the latest correction, otherwise `value`.
- **reviewStatus**: `pending | approved | corrected | carried_over`.
  - `carried_over` means a review was copied from the previous version because the value and its evidence didn't change.
  - Values with a non-null `previous` and `changed: true` are the ones a reviewer must look at after a re-extraction.

## Canonical value formats (what `value` / `correctedValue` look like)

| field type | canonical `value` | example (evidence → value) |
|---|---|---|
| string | trimmed text | `Invoice Number: INV-2025-0847` → `INV-2025-0847` |
| date | `YYYY-MM-DD` | `commencing on March 1, 2025` → `2025-03-01` |
| money | decimal string, no symbol/commas | `Total Due: $5,230.29` → `5230.29` |
| percent | decimal string, no `%` | `vacancy rate declined to 4.2%` → `4.2` |
| number | decimal string | `twenty-four (24) months` → `24` |

The UI formats these for display. The API validates `correctedValue` against the field type and returns 400 if it doesn't match.

## Endpoints

| Method & path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/documents` | – | `200 DocumentSummary[]` | Sorted by `updatedAt` desc. |
| `POST /api/documents` | multipart: `type` (`invoice`\|`lease`\|`market_report`), `title?`, `file` (PDF) | `202 UploadResponse` | Returns immediately and never waits for extraction. Identical bytes for the same type return the existing doc with `deduplicated: true` (`200`). |
| `POST /api/documents/:id/versions` | multipart: `file` | `202 UploadResponse` | Identical bytes to an existing version of this doc → `200`, `deduplicated: true`, no new version. If the previous version is `queued`/`extracting`, it becomes `superseded` and `supersededVersionNo` is set. |
| `GET /api/documents/:id` | query `?version=N` (optional; default current) | `200 DocumentDetail` | Old versions are read-only but fully readable. |
| `GET /api/documents/:id/progress` | query `?version=N` optional | `200 Progress` | |
| `POST /api/documents/:id/retry` | – | `202 { version: VersionSummary }` | 409 unless the current version is `failed`. |
| `POST /api/values/:id/review` | `ReviewRequest` JSON | `200 Value` | 409 if the value's version isn't the current one, or isn't `extracted`. Each call appends a review; the latest one wins. |
| `GET /api/health` | – | `200 { ok: true }` | |

## `packages/contracts/src/index.ts` (copy verbatim; BE agent creates the package)

```ts
import { z } from "zod";

export const DocType = z.enum(["invoice", "lease", "market_report"]);
export const FieldType = z.enum(["string", "date", "money", "number", "percent"]);
export const VersionStatus = z.enum(["queued", "extracting", "extracted", "failed", "superseded"]);
export const ReviewStatus = z.enum(["pending", "approved", "corrected", "carried_over"]);

export const Progress = z.object({
  versionNo: z.number().int(),
  total: z.number().int(),
  pending: z.number().int(),
  approved: z.number().int(),
  corrected: z.number().int(),
  carriedOver: z.number().int(),
  gaps: z.number().int(),     // informational: gaps also count in their reviewStatus bucket
  changed: z.number().int(),  // pending values whose previous version had a different value/evidence
});

export const VersionSummary = z.object({
  id: z.string(),
  versionNo: z.number().int(),
  status: VersionStatus,
  lastError: z.string().nullable(),
  attempt: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const DocumentSummary = z.object({
  id: z.string(),
  type: DocType,
  title: z.string(),
  currentVersion: VersionSummary,
  progress: Progress.nullable(), // null until the current version is extracted
  updatedAt: z.string(),
});

export const Review = z.object({
  id: z.string(),
  action: z.enum(["approve", "correct"]),
  correctedValue: z.string().nullable(),
  note: z.string().nullable(),
  carriedFromVersionNo: z.number().int().nullable(), // set when this review was carried over
  createdAt: z.string(),
});

export const PreviousValue = z.object({
  versionNo: z.number().int(),
  value: z.string().nullable(),
  effectiveValue: z.string().nullable(),
  evidence: z.string().nullable(),
  gapReason: z.string().nullable(),
  latestReview: Review.nullable(),
});

export const Value = z.object({
  id: z.string(),
  versionId: z.string(),
  field: z.string(),
  fieldType: FieldType,
  value: z.string().nullable(),          // null => gap
  effectiveValue: z.string().nullable(), // latest correction ?? value
  evidence: z.string().nullable(),       // exact quote as it appears in parsedText
  evidenceStart: z.number().int().nullable(), // char offsets into version.parsedText
  evidenceEnd: z.number().int().nullable(),
  gapReason: z.string().nullable(),
  reviewStatus: ReviewStatus,
  latestReview: Review.nullable(),
  previous: PreviousValue.nullable(),    // same field on the base version, if any
  changed: z.boolean(),                  // true => evidence or value differs from previous
});

export const DocumentDetail = z.object({
  document: z.object({ id: z.string(), type: DocType, title: z.string(), currentVersionNo: z.number().int() }),
  version: VersionSummary.extend({
    baseVersionNo: z.number().int().nullable(),
    parsedText: z.string().nullable(), // null until parsed
    isCurrent: z.boolean(),
  }),
  versions: z.array(VersionSummary),   // all versions, ascending
  values: z.array(Value),              // empty unless status === "extracted"
  progress: Progress.nullable(),
});

export const UploadResponse = z.object({
  document: DocumentSummary,
  version: VersionSummary,
  deduplicated: z.boolean(),
  supersededVersionNo: z.number().int().nullable(),
});

export const ReviewRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), note: z.string().max(2000).optional() }),
  z.object({ action: z.literal("correct"), correctedValue: z.string().min(1), note: z.string().max(2000).optional() }),
]);

export const ApiError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export type DocType = z.infer<typeof DocType>;
export type FieldType = z.infer<typeof FieldType>;
export type VersionStatus = z.infer<typeof VersionStatus>;
export type ReviewStatus = z.infer<typeof ReviewStatus>;
export type Progress = z.infer<typeof Progress>;
export type VersionSummary = z.infer<typeof VersionSummary>;
export type DocumentSummary = z.infer<typeof DocumentSummary>;
export type Review = z.infer<typeof Review>;
export type PreviousValue = z.infer<typeof PreviousValue>;
export type Value = z.infer<typeof Value>;
export type DocumentDetail = z.infer<typeof DocumentDetail>;
export type UploadResponse = z.infer<typeof UploadResponse>;
export type ReviewRequest = z.infer<typeof ReviewRequest>;

export const isActive = (s: VersionStatus) => s === "queued" || s === "extracting";
```

## Acceptance scenario both sides must satisfy
1. `docker compose up`, then open `http://localhost:8080`. Three seeded docs go `queued → extracting → extracted`.
2. Approve all 5 invoice values.
3. Upload `fixtures/documents/invoice-001.v2.pdf` as a new version of `doc-invoice-001`. It reaches `extracted` with progress `carriedOver: 3, pending: 2, changed: 2`. The pending ones are `due_date` and `total_amount`, and each shows its v1 value and v1 review.
4. Switch to v1: still readable, all approved.
