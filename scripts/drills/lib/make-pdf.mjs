#!/usr/bin/env node
// Writes a minimal one-page text PDF (Helvetica, uncompressed) to stdout: one line per argv
// entry. Drills use it to make invoices whose *text* is unique, so neither upload dedupe (file
// hash) nor the LLM result cache (text hash) can short-circuit a real extraction.
const lines = process.argv.slice(2);
const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
const content =
  "BT /F1 11 Tf 14 TL 50 760 Td\n" + lines.map((l) => `(${esc(l)}) Tj T*`).join("\n") + "\nET";

const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
];

let out = "%PDF-1.4\n";
const offsets = [];
objects.forEach((body, i) => {
  offsets.push(Buffer.byteLength(out, "latin1"));
  out += `${i + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = Buffer.byteLength(out, "latin1");
out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
process.stdout.write(Buffer.from(out, "latin1"));
