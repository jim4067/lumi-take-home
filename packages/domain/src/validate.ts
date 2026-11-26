import type { DocType, FieldType } from "@lomi/contracts";
import { locateEvidence } from "./evidence.ts";
import { fieldSpecsFor } from "./fields.ts";
import { canonicalize, valueMatchesEvidence } from "./values.ts";

/** What the LLM returns per field (the structured-output schema lives in @lomi/extraction). */
export interface LlmField {
  field: string;
  value: string | null;
  evidence: string | null;
  not_found_reason: string | null;
}

/** A value ready to insert: either a validated value with located evidence, or a gap. */
export type ValidatedValue =
  | {
      field: string;
      fieldType: FieldType;
      value: string;
      evidence: string;
      evidenceStart: number;
      evidenceEnd: number;
      gapReason: null;
    }
  | {
      field: string;
      fieldType: FieldType;
      value: null;
      evidence: null;
      evidenceStart: null;
      evidenceEnd: null;
      gapReason: string;
    };

const gap = (field: string, fieldType: FieldType, gapReason: string): ValidatedValue => ({
  field,
  fieldType,
  value: null,
  evidence: null,
  evidenceStart: null,
  evidenceEnd: null,
  gapReason,
});

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Turns raw LLM output into storable values. Nothing the model says is trusted: every value must
 * (1) be a valid instance of its type, (2) quote evidence that occurs verbatim in *this version's*
 * text, and (3) be supported by that quote. Anything else becomes a gap with a reason — never a
 * guess. Always returns exactly one entry per expected field, in spec order.
 */
export function validateExtraction(input: {
  docType: DocType;
  versionNo: number;
  text: string;
  fields: readonly LlmField[];
}): ValidatedValue[] {
  const byField = new Map<string, LlmField>();
  for (const f of input.fields) if (!byField.has(f.field)) byField.set(f.field, f);

  return fieldSpecsFor(input.docType).map(({ field, type }) => {
    const out = byField.get(field);
    if (!out) return gap(field, type, "Not returned by the model");

    if (out.value === null || out.value.trim() === "") {
      return gap(field, type, out.not_found_reason?.trim() || "Not found in the document");
    }
    if (!out.evidence || out.evidence.trim() === "") {
      return gap(field, type, "Model returned a value without quoting evidence");
    }

    const value = canonicalize(type, out.value);
    if (value === null) return gap(field, type, `"${clip(out.value)}" is not a valid ${type}`);

    const span = locateEvidence(input.text, out.evidence);
    if (!span) {
      return gap(
        field,
        type,
        `Quoted evidence not found verbatim in v${input.versionNo} text: "${clip(out.evidence)}"`,
      );
    }
    if (!valueMatchesEvidence(type, value, span.text)) {
      return gap(
        field,
        type,
        `Value "${clip(value)}" is not supported by its evidence "${clip(span.text)}"`,
      );
    }

    return {
      field,
      fieldType: type,
      value,
      evidence: span.text,
      evidenceStart: span.start,
      evidenceEnd: span.end,
      gapReason: null,
    };
  });
}
