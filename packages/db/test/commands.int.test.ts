import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addVersion, createDocument, retryCurrentVersion } from "../src/commands.ts";
import { blobs, documentVersions } from "../src/schema.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const bytes = (s: string) => new TextEncoder().encode(`%PDF-1.4 ${s}`);
const setStatus = (id: string, status: "extracted" | "extracting" | "failed") =>
  t.db.update(documentVersions).set({ status }).where(eq(documentVersions.id, id));

describe("createDocument", () => {
  it("creates document + queued v1 and points current_version at it", async () => {
    const r = await createDocument(t.db, {
      id: "doc-a",
      type: "invoice",
      title: "A",
      bytes: bytes("a"),
    });
    expect(r).toMatchObject({
      deduplicated: false,
      version: { versionNo: 1, status: "queued", attempt: 0 },
    });
    expect(r.document.currentVersionId).toBe(r.version.id);
  });

  it("identical bytes + type returns the existing document: no new rows", async () => {
    const r = await createDocument(t.db, { type: "invoice", title: "again", bytes: bytes("a") });
    expect(r).toMatchObject({ deduplicated: true, document: { id: "doc-a" } });
    expect(
      await t.db.select().from(blobs).where(eq(blobs.sha256, r.version.fileSha256)),
    ).toHaveLength(1);
  });

  it("concurrent identical uploads produce exactly one document", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        createDocument(t.db, { type: "lease", title: "L", bytes: bytes("race") }),
      ),
    );
    expect(new Set(results.map((r) => r.document.id)).size).toBe(1);
    expect(results.filter((r) => !r.deduplicated)).toHaveLength(1);
  });
});

describe("addVersion", () => {
  it("dedupes identical bytes against any version of the document", async () => {
    const r = await addVersion(t.db, { documentId: "doc-a", bytes: bytes("a") });
    expect(r).toMatchObject({ deduplicated: true, version: { versionNo: 1 } });
  });

  it("returns null for an unknown document", async () => {
    expect(await addVersion(t.db, { documentId: "nope", bytes: bytes("x") })).toBeNull();
  });

  it("supersedes an in-flight version and bases carry-over on the latest extracted one", async () => {
    const v1 = (
      await createDocument(t.db, { id: "doc-s", type: "invoice", title: "S", bytes: bytes("s1") })
    ).version;
    await setStatus(v1.id, "extracted");

    const v2 = await addVersion(t.db, { documentId: "doc-s", bytes: bytes("s2") });
    expect(v2).toMatchObject({
      supersededVersionNo: null,
      version: { versionNo: 2, baseVersionId: v1.id },
    });
    await setStatus(v2!.version.id, "extracting"); // v2 is mid-extraction...

    const v3 = await addVersion(t.db, { documentId: "doc-s", bytes: bytes("s3") }); // ...when v3 arrives
    expect(v3).toMatchObject({
      supersededVersionNo: 2,
      version: { versionNo: 3, baseVersionId: v1.id },
    });
    expect(v3!.document.currentVersionId).toBe(v3!.version.id);

    const [old] = await t.db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, v2!.version.id));
    expect(old).toMatchObject({ status: "superseded", leaseExpiresAt: null }); // kept, never deleted
  });

  it("concurrent new versions get distinct numbers and only one stays active", async () => {
    await createDocument(t.db, { id: "doc-c", type: "invoice", title: "C", bytes: bytes("c1") });
    const rs = await Promise.all(
      ["c2", "c3", "c4"].map((s) => addVersion(t.db, { documentId: "doc-c", bytes: bytes(s) })),
    );
    expect(rs.map((r) => r!.version.versionNo).toSorted()).toEqual([2, 3, 4]);
    const active = await t.db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.documentId, "doc-c"));
    expect(active.filter((v) => v.status === "queued")).toHaveLength(1);
  });
});

describe("retryCurrentVersion", () => {
  it("only a failed current version can be retried, and it gets a fresh auto-retry budget", async () => {
    const { version } = await createDocument(t.db, {
      id: "doc-r",
      type: "invoice",
      title: "R",
      bytes: bytes("r"),
    });
    expect(await retryCurrentVersion(t.db, "doc-r")).toBeNull(); // queued, not failed

    await t.db
      .update(documentVersions)
      .set({ status: "failed", lastError: "boom", attempt: 3, autoRetries: 2 })
      .where(eq(documentVersions.id, version.id));
    expect(await retryCurrentVersion(t.db, "doc-r")).toMatchObject({
      status: "queued",
      lastError: null,
      autoRetries: 0,
      attempt: 3, // fencing token never goes backwards
    });
  });
});
