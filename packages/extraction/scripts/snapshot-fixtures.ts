// Writes the parser's output for every fixture PDF into packages/domain/test/fixtures/*.txt.
// Domain tests run on these snapshots; extraction's own test fails if the parser output drifts.
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { pdfToText } from "../src/pdf.ts";

const root = new URL("../../../", import.meta.url);
const files = [
  "invoice-001.pdf",
  "invoice-001.v2.pdf",
  "lease-excerpt-001.pdf",
  "market-report-excerpt-001.pdf",
];
for (const f of files) {
  const { text } = await pdfToText(await readFile(new URL(`fixtures/documents/${f}`, root)));
  const out = new URL(`packages/domain/test/fixtures/${basename(f, ".pdf")}.txt`, root);
  await writeFile(out, text);
  console.log(`wrote ${out.pathname} (${text.length} chars)`);
}
