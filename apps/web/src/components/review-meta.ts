import { ArrowRightLeft, Check, CircleDashed, Pencil, type LucideIcon } from "lucide-react";
import type { ReviewStatus } from "@lomi/contracts";

/** One source of truth for how each review status looks: chip, card rail, and source highlight. */
export const reviewMeta: Record<
  ReviewStatus,
  { label: string; icon: LucideIcon; text: string; soft: string; mark: string; rail: string }
> = {
  pending: {
    label: "Needs review",
    icon: CircleDashed,
    text: "text-pending",
    soft: "bg-pending-soft",
    mark: "bg-pending-mark",
    rail: "bg-pending",
  },
  approved: {
    label: "Approved",
    icon: Check,
    text: "text-success",
    soft: "bg-success-soft",
    mark: "bg-success-mark",
    rail: "bg-success",
  },
  corrected: {
    label: "Corrected",
    icon: Pencil,
    text: "text-corrected",
    soft: "bg-corrected-soft",
    mark: "bg-corrected-mark",
    rail: "bg-corrected",
  },
  carried_over: {
    label: "Carried over",
    icon: ArrowRightLeft,
    text: "text-carried",
    soft: "bg-carried-soft",
    mark: "bg-carried-mark",
    rail: "bg-carried",
  },
};
