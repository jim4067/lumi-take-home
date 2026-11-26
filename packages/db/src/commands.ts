/**
 * Write-side commands shared by the API, the seed and tests. None of them touch Redis: they leave
 * a version `queued` in Postgres and the caller enqueues after commit (or the reconciler does).
 */
import { randomUUID } from "node:crypto";
import type { DocType } from "@lomi/contracts";
import { sha256Hex } from "@lomi/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { blobs, documents, documentVersions } from "./schema.ts";

export type VersionRow = typeof documentVersions.$inferSelect;
export type DocumentRow = typeof documents.$inferSelect;

export interface CreatedVersion {
  document: DocumentRow;
  version: VersionRow;
  deduplicated: boolean;
  supersededVersionNo: number | null;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function storeBlob(tx: Tx, sha: string, bytes: Uint8Array) {
  await tx
    .insert(blobs)
    .values({ sha256: sha, bytes: Buffer.from(bytes), sizeBytes: bytes.byteLength })
    .onConflictDoNothing();
}

/**
 * New document + version 1. Identical bytes for the same doc type return the existing document
 * instead (no row, no job, no LLM call).
 */
export async function createDocument(
  db: Db,
  input: { id?: string; type: DocType; title: string; bytes: Uint8Array },
): Promise<CreatedVersion> {
  const sha = sha256Hex(input.bytes);
  return db.transaction(async (tx) => {
    // Serialise concurrent uploads of the same bytes so dedupe can't race.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`upload:${input.type}:${sha}`}))`);

    const [dupe] = await tx
      .select({ document: documents, version: documentVersions })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(and(eq(documents.type, input.type), eq(documentVersions.fileSha256, sha)))
      .limit(1);
    if (dupe) return { ...dupe, deduplicated: true, supersededVersionNo: null };

    await storeBlob(tx, sha, input.bytes);
    const [document] = await tx
      .insert(documents)
      .values({ id: input.id ?? `doc_${randomUUID()}`, type: input.type, title: input.title })
      .returning();
    const [version] = await tx
      .insert(documentVersions)
      .values({ documentId: document!.id, versionNo: 1, fileSha256: sha })
      .returning();
    const [updated] = await tx
      .update(documents)
      .set({ currentVersionId: version!.id })
      .where(eq(documents.id, document!.id))
      .returning();
    return {
      document: updated!,
      version: version!,
      deduplicated: false,
      supersededVersionNo: null,
    };
  });
}

/**
 * New version of an existing document. If an earlier version is still queued/extracting it is
 * superseded: kept and readable, but its worker's fenced commit will fail, so it writes nothing.
 * Carry-over will diff against the latest *extracted* version (base_version_id).
 */
export async function addVersion(
  db: Db,
  input: { documentId: string; bytes: Uint8Array },
): Promise<CreatedVersion | null> {
  const sha = sha256Hex(input.bytes);
  return db.transaction(async (tx) => {
    // Row lock on the document serialises concurrent uploads of new versions.
    const [document] = await tx
      .select()
      .from(documents)
      .where(eq(documents.id, input.documentId))
      .for("update");
    if (!document) return null;

    const [dupe] = await tx
      .select()
      .from(documentVersions)
      .where(
        and(eq(documentVersions.documentId, document.id), eq(documentVersions.fileSha256, sha)),
      )
      .limit(1);
    if (dupe) return { document, version: dupe, deduplicated: true, supersededVersionNo: null };

    await storeBlob(tx, sha, input.bytes);

    const superseded = await tx
      .update(documentVersions)
      .set({ status: "superseded", leaseExpiresAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(documentVersions.documentId, document.id),
          inArray(documentVersions.status, ["queued", "extracting"]),
        ),
      )
      .returning({ versionNo: documentVersions.versionNo });

    const [base] = await tx
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(
        and(eq(documentVersions.documentId, document.id), eq(documentVersions.status, "extracted")),
      )
      .orderBy(desc(documentVersions.versionNo))
      .limit(1);

    const [{ next } = { next: 1 }] = await tx
      .select({ next: sql<number>`coalesce(max(${documentVersions.versionNo}), 0) + 1` })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, document.id));

    const [version] = await tx
      .insert(documentVersions)
      .values({
        documentId: document.id,
        versionNo: next,
        fileSha256: sha,
        baseVersionId: base?.id ?? null,
      })
      .returning();
    const [updated] = await tx
      .update(documents)
      .set({ currentVersionId: version!.id, updatedAt: new Date() })
      .where(eq(documents.id, document.id))
      .returning();

    return {
      document: updated!,
      version: version!,
      deduplicated: false,
      supersededVersionNo: superseded[0]?.versionNo ?? null,
    };
  });
}

/** failed -> queued for the document's current version. Null if it isn't failed (caller: 409). */
export async function retryCurrentVersion(db: Db, documentId: string): Promise<VersionRow | null> {
  const [doc] = await db.select().from(documents).where(eq(documents.id, documentId));
  if (!doc?.currentVersionId) return null;
  const [v] = await db
    .update(documentVersions)
    .set({ status: "queued", lastError: null, autoRetries: 0, updatedAt: new Date() })
    .where(
      and(eq(documentVersions.id, doc.currentVersionId), eq(documentVersions.status, "failed")),
    )
    .returning();
  if (v)
    await db.update(documents).set({ updatedAt: new Date() }).where(eq(documents.id, documentId));
  return v ?? null;
}
