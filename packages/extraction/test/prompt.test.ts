import { describe, expect, it } from "vitest";
import { buildPrompt, outputSchemaFor, SYSTEM_PROMPT } from "../src/prompt.ts";

describe("prompt", () => {
  it("hash identifies prompt + schema + doc type, not the document text", () => {
    expect(buildPrompt("invoice", "a").promptHash).toBe(buildPrompt("invoice", "b").promptHash);
    expect(buildPrompt("invoice", "a").promptHash).not.toBe(buildPrompt("lease", "a").promptHash);
  });

  it("keeps the system prompt static and puts fields + document in the user turn", () => {
    const p = buildPrompt("lease", "LEASE TEXT");
    expect(p.system).toBe(SYSTEM_PROMPT);
    expect(p.user).toContain("- term_months (number)");
    expect(p.user).toContain("<document>\nLEASE TEXT\n</document>");
  });

  it("schema only allows the document type's real field names", () => {
    const schema = outputSchemaFor("invoice");
    const ok = { field: "total_amount", value: "1.00", evidence: "x", not_found_reason: null };
    expect(schema.safeParse({ fields: [ok] }).success).toBe(true);
    expect(schema.safeParse({ fields: [{ ...ok, field: "tenant_name" }] }).success).toBe(false);
  });
});
