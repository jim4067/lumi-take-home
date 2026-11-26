/**
 * HTTP API (CONTRACT.md). Structural guarantee: this app cannot import @lomi/extraction, so no
 * request path can ever wait on the LLM. Uploads write Postgres, enqueue best-effort, return.
 */
import { DocType, ReviewRequest, type UploadResponse } from "@lomi/contracts";
import {
  addVersion,
  createDocument,
  documents,
  documentVersions,
  extractedValues,
  retryCurrentVersion,
  reviews,
  type CreatedVersion,
  type Db,
} from "@lomi/db";
import { canonicalize } from "@lomi/domain";
import { enqueueExtraction, type ExtractQueue } from "@lomi/queue";
import { eq, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { etag } from "hono/etag";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  getDocumentDetail,
  getDocumentSummary,
  getProgress,
  listDocuments,
  toVersionSummary,
  valuesFor,
} from "./read.ts";

export interface AppDeps {
  db: Db;
  queue: ExtractQueue;
  maxUploadBytes?: number;
  corsOrigins?: string[];
  onEnqueueFailed?: (versionId: string) => void;
}

const fail = (c: Context, status: ContentfulStatusCode, code: string, message: string) =>
  c.json({ error: { code, message } }, status);

/** `?version=N` -> number | undefined | "invalid" */
function versionParam(c: Context): number | undefined | "invalid" {
  const raw = c.req.query("version");
  if (raw === undefined) return undefined;
  return /^\d+$/.test(raw) ? Number(raw) : "invalid";
}

export function createApp(deps: AppDeps) {
  const { db, queue } = deps;
  const maxUploadBytes = deps.maxUploadBytes ?? 20 * 1024 * 1024;
  const api = new Hono();

  if (deps.corsOrigins?.length) api.use("*", cors({ origin: deps.corsOrigins }));
  // Weak ETag over the response body: polls that see no change cost a 304 and no payload.
  api.use("*", etag({ weak: true }));

  api.get("/health", async (c) => {
    await db.execute(sql`select 1`);
    return c.json({ ok: true as const });
  });

  // ── reads ───────────────────────────────────────────────────────────────────────────────
  api.get("/documents", async (c) => c.json(await listDocuments(db)));

  api.get("/documents/:id", async (c) => {
    const v = versionParam(c);
    if (v === "invalid") return fail(c, 400, "bad_version", "version must be a positive integer");
    const detail = await getDocumentDetail(db, c.req.param("id"), v);
    if (detail === "no-document") return fail(c, 404, "document_not_found", "No such document");
    if (detail === "no-version") return fail(c, 404, "version_not_found", "No such version");
    return c.json(detail);
  });

  api.get("/documents/:id/progress", async (c) => {
    const v = versionParam(c);
    if (v === "invalid") return fail(c, 400, "bad_version", "version must be a positive integer");
    const p = await getProgress(db, c.req.param("id"), v);
    return p ? c.json(p) : fail(c, 404, "not_found", "No such document or version");
  });

  // ── uploads ─────────────────────────────────────────────────────────────────────────────
  const limit = bodyLimit({
    maxSize: maxUploadBytes + 64 * 1024, // multipart overhead
    onError: (c) =>
      fail(c, 413, "file_too_large", `PDF must be at most ${maxUploadBytes / 1024 / 1024} MB`),
  });

  async function readPdf(
    c: Context,
  ): Promise<{ bytes: Uint8Array; name: string; form: Record<string, unknown> } | Response> {
    const ct = c.req.header("content-type") ?? "";
    if (!ct.startsWith("multipart/form-data"))
      return fail(c, 400, "bad_request", "Expected multipart/form-data");
    const form = await c.req.parseBody();
    const file = form.file;
    if (!(file instanceof File))
      return fail(c, 400, "missing_file", "A PDF file is required in the 'file' field");
    if (file.size > maxUploadBytes) return fail(c, 413, "file_too_large", "PDF is too large");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Trust the bytes, not the filename or the declared content type.
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
      return fail(c, 415, "not_a_pdf", "The file is not a PDF");
    }
    return { bytes, name: file.name, form };
  }

  async function respondUpload(c: Context, r: CreatedVersion) {
    if (!r.deduplicated) {
      const ok = await enqueueExtraction(queue, {
        versionId: r.version.id,
        attempt: r.version.attempt,
      });
      if (!ok) deps.onEnqueueFailed?.(r.version.id); // still fine: the reconciler will enqueue it
    }
    const body: UploadResponse = {
      document: (await getDocumentSummary(db, r.document.id))!,
      version: toVersionSummary(r.version),
      deduplicated: r.deduplicated,
      supersededVersionNo: r.supersededVersionNo,
    };
    return c.json(body, r.deduplicated ? 200 : 202);
  }

  api.post("/documents", limit, async (c) => {
    const pdf = await readPdf(c);
    if (pdf instanceof Response) return pdf;
    const type = DocType.safeParse(pdf.form.type);
    if (!type.success)
      return fail(c, 400, "bad_type", `type must be one of: ${DocType.options.join(", ")}`);
    const rawTitle = typeof pdf.form.title === "string" ? pdf.form.title.trim() : "";
    const title = rawTitle || pdf.name.replace(/\.pdf$/i, "") || `Untitled ${type.data}`;
    return respondUpload(
      c,
      await createDocument(db, { type: type.data, title: title.slice(0, 200), bytes: pdf.bytes }),
    );
  });

  api.post("/documents/:id/versions", limit, async (c) => {
    const pdf = await readPdf(c);
    if (pdf instanceof Response) return pdf;
    const r = await addVersion(db, { documentId: c.req.param("id"), bytes: pdf.bytes });
    return r ? respondUpload(c, r) : fail(c, 404, "document_not_found", "No such document");
  });

  api.post("/documents/:id/retry", async (c) => {
    const id = c.req.param("id");
    const [doc] = await db.select({ id: documents.id }).from(documents).where(eq(documents.id, id));
    if (!doc) return fail(c, 404, "document_not_found", "No such document");
    const v = await retryCurrentVersion(db, id);
    if (!v) return fail(c, 409, "not_failed", "Only a failed current version can be retried");
    await enqueueExtraction(queue, { versionId: v.id, attempt: v.attempt });
    return c.json({ version: toVersionSummary(v) }, 202);
  });

  // ── reviews ─────────────────────────────────────────────────────────────────────────────
  api.post("/values/:id/review", async (c) => {
    const parsed = ReviewRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(
        c,
        400,
        "bad_review",
        "Body must be {action:'approve'} or {action:'correct', correctedValue}",
      );
    }
    const body = parsed.data;
    const valueId = c.req.param("id");

    const outcome = await db.transaction(async (tx) => {
      // Lock the value so concurrent reviews serialise and review_status matches the latest review.
      const [row] = await tx
        .select({ value: extractedValues, version: documentVersions, doc: documents })
        .from(extractedValues)
        .innerJoin(documentVersions, eq(documentVersions.id, extractedValues.versionId))
        .innerJoin(documents, eq(documents.id, documentVersions.documentId))
        .where(eq(extractedValues.id, valueId))
        .for("update", { of: extractedValues });
      if (!row) return { error: [404, "value_not_found", "No such value"] as const };
      if (row.doc.currentVersionId !== row.version.id) {
        return {
          error: [
            409,
            "not_current",
            "This version is no longer current; review the latest version",
          ] as const,
        };
      }
      if (row.version.status !== "extracted") {
        return { error: [409, "not_extracted", "This version is not extracted"] as const };
      }

      let correctedValue: string | null = null;
      if (body.action === "correct") {
        correctedValue = canonicalize(row.value.fieldType, body.correctedValue);
        if (correctedValue === null) {
          return {
            error: [
              400,
              "bad_value",
              `"${body.correctedValue}" is not a valid ${row.value.fieldType}`,
            ] as const,
          };
        }
      }
      await tx
        .insert(reviews)
        .values({ valueId, action: body.action, correctedValue, note: body.note?.trim() || null });
      await tx
        .update(extractedValues)
        .set({
          reviewStatus: body.action === "approve" ? "approved" : "corrected",
          updatedAt: sql`now()`,
        })
        .where(eq(extractedValues.id, valueId));
      await tx
        .update(documents)
        .set({ updatedAt: sql`now()` })
        .where(eq(documents.id, row.doc.id));
      return { ok: true as const };
    });

    if ("error" in outcome && outcome.error) {
      const [status, code, message] = outcome.error;
      return fail(c, status, code, message);
    }
    const [value] = await valuesFor(db, { valueId });
    return c.json(value!);
  });

  // Error/404 handlers live on the root app: handlers on a mounted sub-app don't apply.
  const root = new Hono();
  root.onError((err, c) => {
    console.error(err);
    return fail(c, 500, "internal", "Something went wrong");
  });
  root.notFound((c) => fail(c, 404, "not_found", "No such route"));
  return root.route("/api", api);
}
