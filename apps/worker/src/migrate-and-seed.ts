/**
 * One-shot container step: apply migrations, then seed version 1 of each fixture document.
 * Idempotent: re-running finds the same bytes (dedupe by type + file sha) and does nothing.
 * Enqueueing is best-effort; anything not enqueued is picked up by the worker's reconciler.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DocType } from "@lomi/contracts";
import { createDb, createDocument, runMigrations } from "@lomi/db";
import { createExtractQueue, enqueueExtraction } from "@lomi/queue";
import { z } from "zod";

const Manifest = z.array(
  z.object({
    id: z.string(),
    type: DocType,
    title: z.string(),
    versions: z.array(z.object({ version: z.number(), file: z.string() })),
  }),
);

const fixturesDir =
  process.env.FIXTURES_DIR ?? new URL("../../../fixtures", import.meta.url).pathname;
const { db, close } = createDb(process.env.DATABASE_URL, 2);

await runMigrations(db);
console.log("migrations applied");

if (process.env.SEED !== "false") {
  const manifest = Manifest.parse(
    JSON.parse(await readFile(join(fixturesDir, "documents.json"), "utf8")),
  );
  const queue = createExtractQueue();
  queue.on("error", () => {});
  for (const doc of manifest) {
    const v1 = doc.versions.find((v) => v.version === 1)!; // brief: seed only version 1
    const bytes = new Uint8Array(await readFile(join(fixturesDir, v1.file)));
    const r = await createDocument(db, { id: doc.id, type: doc.type, title: doc.title, bytes });
    if (r.deduplicated) {
      console.log(`seed: ${doc.id} already present`);
      continue;
    }
    const enqueued = await enqueueExtraction(queue, {
      versionId: r.version.id,
      attempt: r.version.attempt,
    });
    console.log(`seed: ${doc.id} v1 queued${enqueued ? "" : " (reconciler will enqueue)"}`);
  }
  await queue.close().catch(() => {});
}
await close();
