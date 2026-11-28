import type { Value } from "@lomi/contracts";

/**
 * What a value needs from the reviewer, derived from the API's reviewStatus plus gap/changed.
 * Blue-pencil kinds (gap, changed, pending) still need an editor; the rest are finished.
 */
export type ValueKind = "gap" | "changed" | "pending" | "approved" | "corrected" | "carried";

export function valueKind(value: Value): ValueKind {
  if (value.reviewStatus === "pending") {
    if (value.value === null) return "gap";
    return value.changed && value.previous ? "changed" : "pending";
  }
  if (value.reviewStatus === "approved") return "approved";
  if (value.reviewStatus === "corrected") return "corrected";
  return "carried";
}

export const needsReview = (kind: ValueKind) =>
  kind === "gap" || kind === "changed" || kind === "pending";

export const kindLabel: Record<ValueKind, string> = {
  gap: "Not found",
  changed: "Changed",
  pending: "Needs review",
  approved: "Approved",
  corrected: "Corrected",
  carried: "Carried over",
};

/** Source-text mark per kind: pencil wash while open, ink underline / screentone once done. */
export const markClass: Record<ValueKind, string> = {
  gap: "bg-pencil",
  changed: "bg-pencil-2",
  pending: "bg-pencil",
  approved: "underline decoration-[1.5px] underline-offset-4",
  corrected: "underline decoration-wavy decoration-pencil-ink underline-offset-4",
  carried: "tone-fine",
};
