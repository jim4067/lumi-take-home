import {
  ApiError,
  DocType,
  DocumentDetail,
  DocumentSummary,
  ReviewRequest,
  UploadResponse,
  Value,
  VersionSummary,
} from "@lomi/contracts";
import { HttpResponse, http } from "msw";
import {
  applyMockReview,
  createMockDatabase,
  createNextVersion,
  createUploadedDocument,
  hashFile,
  refreshDatabase,
  toDocumentDetail,
  toDocumentSummary,
  type MockDatabase,
} from "./data";

function error(message: string, code: string, status: number) {
  return HttpResponse.json(ApiError.parse({ error: { code, message } }), { status });
}

function etag(value: string) {
  return { ETag: `W/"${value}"` };
}

export function createHandlers(database: MockDatabase = createMockDatabase()) {
  return [
    http.get("/api/documents", () => {
      refreshDatabase(database);
      const documents = database.documents.map(toDocumentSummary);
      const latest = documents.reduce(
        (value, document) => (value > document.updatedAt ? value : document.updatedAt),
        "",
      );
      return HttpResponse.json(DocumentSummary.array().parse(documents), {
        headers: etag(`${latest}-${documents.length}`),
      });
    }),

    http.post("/api/documents", async ({ request }) => {
      const form = await request.formData();
      const parsedType = DocType.safeParse(form.get("type"));
      const file = form.get("file");
      if (!parsedType.success)
        return error("Choose a supported document type.", "VALIDATION_ERROR", 400);
      if (!(file instanceof File)) return error("Choose a PDF document.", "VALIDATION_ERROR", 400);
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        return error("Only PDF documents are supported.", "NOT_A_PDF", 415);
      }
      const fileHash = await hashFile(file);
      const existing = database.documents.find(
        (document) =>
          document.type === parsedType.data &&
          document.versions.some((version) => version.fileHash === fileHash),
      );
      if (existing) {
        const matched = existing.versions.find((version) => version.fileHash === fileHash)!;
        return HttpResponse.json(
          UploadResponse.parse({
            document: toDocumentSummary(existing),
            version: VersionSummary.parse(matched),
            deduplicated: true,
            supersededVersionNo: null,
          }),
        );
      }
      const fileName = file.name.replace(/\.pdf$/i, "").replaceAll(/[-_]+/g, " ");
      const title = String(form.get("title") ?? "").trim() || fileName;
      const document = createUploadedDocument(parsedType.data, title, fileHash);
      database.documents.unshift(document);
      return HttpResponse.json(
        UploadResponse.parse({
          document: toDocumentSummary(document),
          version: document.versions[0],
          deduplicated: false,
          supersededVersionNo: null,
        }),
        { status: 202 },
      );
    }),

    http.get("/api/documents/:id", ({ params, request }) => {
      refreshDatabase(database);
      const document = database.documents.find((item) => item.id === params.id);
      if (!document) return error("Document not found.", "NOT_FOUND", 404);
      const rawVersion = new URL(request.url).searchParams.get("version");
      const requestedVersion = rawVersion === null ? undefined : Number(rawVersion);
      if (
        requestedVersion !== undefined &&
        (!Number.isInteger(requestedVersion) || requestedVersion < 1)
      ) {
        return error("Version must be a positive integer.", "VALIDATION_ERROR", 400);
      }
      const detail = toDocumentDetail(document, requestedVersion);
      if (!detail) return error("Document version not found.", "NOT_FOUND", 404);
      return HttpResponse.json(DocumentDetail.parse(detail), {
        headers: etag(`${detail.version.updatedAt}-${detail.progress?.pending ?? "idle"}`),
      });
    }),

    http.post("/api/documents/:id/versions", async ({ params, request }) => {
      refreshDatabase(database);
      const document = database.documents.find((item) => item.id === params.id);
      if (!document) return error("Document not found.", "NOT_FOUND", 404);
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return error("Choose a PDF document.", "VALIDATION_ERROR", 400);
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        return error("Only PDF documents are supported.", "NOT_A_PDF", 415);
      }
      const fileHash = await hashFile(file);
      const existing = document.versions.find((version) => version.fileHash === fileHash);
      if (existing) {
        return HttpResponse.json(
          UploadResponse.parse({
            document: toDocumentSummary(document),
            version: existing,
            deduplicated: true,
            supersededVersionNo: null,
          }),
        );
      }
      const { mockVersion, supersededVersionNo } = createNextVersion(document, fileHash);
      return HttpResponse.json(
        UploadResponse.parse({
          document: toDocumentSummary(document),
          version: mockVersion,
          deduplicated: false,
          supersededVersionNo,
        }),
        { status: 202 },
      );
    }),

    http.post("/api/documents/:id/retry", ({ params }) => {
      const document = database.documents.find((item) => item.id === params.id);
      if (!document) return error("Document not found.", "NOT_FOUND", 404);
      const current = document.versions.at(-1)!;
      if (current.status !== "failed")
        return error("Only a failed current version can be retried.", "STATE_CONFLICT", 409);
      current.status = "queued";
      current.lastError = null;
      current.attempt += 1;
      current.extractAt = Date.now() + 2200;
      current.updatedAt = new Date().toISOString();
      return HttpResponse.json({ version: VersionSummary.parse(current) }, { status: 202 });
    }),

    http.post("/api/values/:id/review", async ({ params, request }) => {
      let review: ReviewRequest;
      try {
        review = ReviewRequest.parse(await request.json());
      } catch {
        return error("The review value or note is invalid.", "VALIDATION_ERROR", 400);
      }
      const document = database.documents.find(
        (item) =>
          item.versions.at(-1)?.id &&
          item.valuesByVersion[item.versions.at(-1)!.versionNo]?.some(
            (value) => value.id === params.id,
          ),
      );
      if (!document) return error("Value not found on the current version.", "STATE_CONFLICT", 409);
      const value = applyMockReview(document, String(params.id), review);
      if (!value) return error("This version is no longer current.", "STATE_CONFLICT", 409);
      return HttpResponse.json(Value.parse(value));
    }),
  ];
}

export const handlers = createHandlers();
