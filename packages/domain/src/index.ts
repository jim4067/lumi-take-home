export { FIELD_SPECS, fieldSpecsFor, fieldTypeOf, type FieldSpec } from "./fields.ts";
export {
  containsEvidence,
  locateEvidence,
  normalizeForMatch,
  type EvidenceSpan,
} from "./evidence.ts";
export { canonicalize, findDates, findNumbers, valueMatchesEvidence } from "./values.ts";
export { validateExtraction, type LlmField, type ValidatedValue } from "./validate.ts";
export { computeCarryOver, type CarryOverDecision, type PreviousValue } from "./carryover.ts";
export { sha256Hex } from "./hash.ts";
