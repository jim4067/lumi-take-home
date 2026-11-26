import { extractText } from "unpdf";

export interface ParsedPdf {
  text: string;
  pages: number;
}

/** PDF bytes -> plain text (pages joined by "\n"). This exact string is stored per version and is
 *  what evidence offsets index into, so any change here must be re-checked against the snapshots.
 *  Passing raw bytes (not a proxy) lets unpdf own the pdf.js document lifecycle. */
export async function pdfToText(bytes: Uint8Array): Promise<ParsedPdf> {
  const { text, totalPages } = await extractText(new Uint8Array(bytes), { mergePages: true });
  return { text, pages: totalPages };
}
