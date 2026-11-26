/**
 * Review carry-over between versions.
 *
 * A previous review carries over iff the *thing the reviewer looked at* is still there:
 *   - the new value equals the previous value (canonical strings, so `===`), AND
 *   - the previous evidence quote still occurs verbatim somewhere in the new version's text.
 *
 * Position-independent on purpose: we search for the old quote anywhere in the new text, never
 * compare offsets or line numbers, so it survives the whole document shifting (v2 of the invoice
 * adds a paragraph). Requiring *both* conditions means neither a re-worded source line nor the
 * LLM reading the same line differently can silently inherit a human's approval.
 */
import type { ReviewStatus } from "@lomi/contracts";
import { containsEvidence } from "./evidence.ts";
import type { ValidatedValue } from "./validate.ts";

export interface PreviousValue {
  id: string;
  field: string;
  value: string | null;
  evidence: string | null;
  gapReason: string | null;
  /** Latest review on that value (approve/correct/carried), if any. */
  latestReviewId: string | null;
}

export interface CarryOverDecision {
  field: string;
  previousValueId: string | null;
  changed: boolean;
  reviewStatus: Extract<ReviewStatus, "pending" | "carried_over">;
  /** When set, copy this review onto the new value (with carried_from_review_id = this id). */
  carryReviewId: string | null;
}

export function computeCarryOver(input: {
  previous: readonly PreviousValue[];
  next: readonly ValidatedValue[];
  nextText: string;
}): CarryOverDecision[] {
  const prevByField = new Map(input.previous.map((p) => [p.field, p]));

  return input.next.map((n): CarryOverDecision => {
    const prev = prevByField.get(n.field);
    if (!prev) {
      return {
        field: n.field,
        previousValueId: null,
        changed: false,
        reviewStatus: "pending",
        carryReviewId: null,
      };
    }
    const base = { field: n.field, previousValueId: prev.id };

    // Gap -> gap: nothing to carry (a reviewed gap is still a gap to look at), but it only counts
    // as "changed" if the reason changed.
    if (n.value === null || prev.value === null) {
      const bothGaps = n.value === null && prev.value === null;
      return {
        ...base,
        changed: !(bothGaps && n.gapReason === prev.gapReason),
        reviewStatus: "pending",
        carryReviewId: null,
      };
    }

    const unchanged =
      n.value === prev.value &&
      prev.evidence !== null &&
      containsEvidence(input.nextText, prev.evidence);

    if (!unchanged) return { ...base, changed: true, reviewStatus: "pending", carryReviewId: null };
    if (prev.latestReviewId) {
      return {
        ...base,
        changed: false,
        reviewStatus: "carried_over",
        carryReviewId: prev.latestReviewId,
      };
    }
    return { ...base, changed: false, reviewStatus: "pending", carryReviewId: null };
  });
}
