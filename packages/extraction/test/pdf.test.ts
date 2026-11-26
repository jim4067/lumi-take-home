import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { pdfToText } from "../src/pdf.ts";

const root = new URL("../../../", import.meta.url);

// Evidence offsets index into the stored parse. If the parser's output changes (library upgrade),
// these fail, and the domain snapshots must be regenerated deliberately (pnpm snapshot:fixtures).
describe("pdfToText matches the committed snapshots the domain tests run on", () => {
  it.each(["invoice-001", "invoice-001.v2", "lease-excerpt-001", "market-report-excerpt-001"])(
    "%s",
    async (name) => {
      const bytes = await readFile(new URL(`fixtures/documents/${name}.pdf`, root));
      const snapshot = await readFile(
        new URL(`packages/domain/test/fixtures/${name}.txt`, root),
        "utf8",
      );
      const { text, pages } = await pdfToText(bytes);
      expect(pages).toBe(1);
      expect(text).toBe(snapshot);
    },
  );

  it("rejects bytes that are not a PDF", async () => {
    await expect(pdfToText(new TextEncoder().encode("not a pdf"))).rejects.toThrow();
  });
});
