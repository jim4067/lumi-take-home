import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { blobs, documents, documentVersions, extractedValues, reviews } from "../src/schema.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** drizzle wraps driver errors; the Postgres constraint name lives on the cause. */
async function violation(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    const err = e as { cause?: { constraint?: string }; constraint?: string };
    return err.cause?.constraint ?? err.constraint;
  }
  throw new Error("expected a constraint violation");
}

async function seedDoc(id: string, fileContent: string) {
  const fileSha = sha(fileContent);
  await t.db
    .insert(blobs)
    .values({ sha256: fileSha, bytes: Buffer.from(fileContent), sizeBytes: fileContent.length })
    .onConflictDoNothing();
  await t.db.insert(documents).values({ id, type: "invoice", title: id });
  const [v] = await t.db
    .insert(documentVersions)
    .values({ documentId: id, versionNo: 1, fileSha256: fileSha })
    .returning();
  return v!;
}

describe("schema guarantees (enforced by Postgres, not app code)", () => {
  it("one value per (version, field): a second extraction of the same version cannot duplicate", async () => {
    const v = await seedDoc("doc-dup", "pdf-dup");
    const row = {
      versionId: v.id,
      field: "invoice_number",
      fieldType: "string" as const,
      value: "INV-1",
    };
    await t.db.insert(extractedValues).values(row);
    const again = await t.db.insert(extractedValues).values(row).onConflictDoNothing().returning();
    expect(again).toHaveLength(0);
    expect(await violation(t.db.insert(extractedValues).values(row))).toBe(
      "extracted_values_version_field_uq",
    );
  });

  it("identical bytes cannot become a second version of the same document", async () => {
    const v = await seedDoc("doc-file", "pdf-file");
    await t.db
      .update(documentVersions)
      .set({ status: "extracted" })
      .where(eq(documentVersions.id, v.id));
    expect(
      await violation(
        t.db
          .insert(documentVersions)
          .values({ documentId: "doc-file", versionNo: 2, fileSha256: v.fileSha256 }),
      ),
    ).toBe("document_versions_doc_file_uq");
  });

  it("at most one queued/extracting version per document (supersede must come first)", async () => {
    await seedDoc("doc-active", "pdf-active-1"); // v1 is queued
    const s2 = sha("pdf-active-2");
    await t.db.insert(blobs).values({ sha256: s2, bytes: Buffer.from("x"), sizeBytes: 1 });
    expect(
      await violation(
        t.db
          .insert(documentVersions)
          .values({ documentId: "doc-active", versionNo: 2, fileSha256: s2 }),
      ),
    ).toBe("document_versions_one_active_uq");

    await t.db
      .update(documentVersions)
      .set({ status: "superseded" })
      .where(eq(documentVersions.documentId, "doc-active"));
    await expect(
      t.db
        .insert(documentVersions)
        .values({ documentId: "doc-active", versionNo: 2, fileSha256: s2 }),
    ).resolves.toBeDefined();
  });

  it("a value is either present or a gap with a reason, never both or neither", async () => {
    const v = await seedDoc("doc-gap", "pdf-gap");
    const base = { versionId: v.id, fieldType: "money" as const };
    expect(await violation(t.db.insert(extractedValues).values({ ...base, field: "a" }))).toBe(
      "extracted_values_value_xor_gap",
    );
    expect(
      await violation(
        t.db.insert(extractedValues).values({ ...base, field: "b", value: "1", gapReason: "x" }),
      ),
    ).toBe("extracted_values_value_xor_gap");
    await expect(
      t.db
        .insert(extractedValues)
        .values({ ...base, field: "c", gapReason: "Not found in document" }),
    ).resolves.toBeDefined();
  });

  it("a correction must carry a corrected value; an approval must not", async () => {
    const v = await seedDoc("doc-review", "pdf-review");
    const [val] = await t.db
      .insert(extractedValues)
      .values({ versionId: v.id, field: "f", fieldType: "string", value: "x" })
      .returning();
    expect(
      await violation(t.db.insert(reviews).values({ valueId: val!.id, action: "correct" })),
    ).toBe("reviews_correction_has_value");
    expect(
      await violation(
        t.db.insert(reviews).values({ valueId: val!.id, action: "approve", correctedValue: "y" }),
      ),
    ).toBe("reviews_correction_has_value");
  });
});
