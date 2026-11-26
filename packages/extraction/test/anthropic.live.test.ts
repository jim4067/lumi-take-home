// Real Claude call against the fixtures, validated by the same domain code the worker uses.
// Opt-in (costs ~cents): pnpm --filter @lomi/extraction test:live
import { readFile } from "node:fs/promises";
import type { DocType } from "@lomi/contracts";
import { validateExtraction } from "@lomi/domain";
import { describe, expect, it } from "vitest";
import { AnthropicExtractor } from "../src/anthropic.ts";
import { pdfToText } from "../src/pdf.ts";

process.loadEnvFile?.(new URL("../../../.env", import.meta.url).pathname);
const root = new URL("../../../fixtures/documents/", import.meta.url);

describe.skipIf(!process.env.ANTHROPIC_API_KEY)("live extraction", () => {
  const extractor = new AnthropicExtractor({ model: process.env.LLM_MODEL });
  it.each([
    ["invoice-001.pdf", "invoice", 0],
    ["lease-excerpt-001.pdf", "lease", 0],
    ["market-report-excerpt-001.pdf", "market_report", 1],
  ] as [string, DocType, number][])("%s", async (file, docType, expectedGaps) => {
    const { text } = await pdfToText(await readFile(new URL(file, root)));
    const r = await extractor.extract({ docType, text });
    expect(r.status, r.status === "failed" ? r.error : "").toBe("succeeded");
    if (r.status !== "succeeded") return;
    const values = validateExtraction({ docType, versionNo: 1, text, fields: r.fields });
    console.table(
      values.map((v) => ({
        field: v.field,
        value: v.value,
        evidence: v.evidence,
        gap: v.gapReason,
      })),
    );
    expect(values.filter((v) => v.value === null)).toHaveLength(expectedGaps);
  });
});
