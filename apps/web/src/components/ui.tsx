import type { ButtonHTMLAttributes, ReactNode } from "react";
import {
  ArrowRightLeft,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock3,
  FileText,
  History,
  LoaderCircle,
  Pencil,
  type LucideIcon,
} from "lucide-react";
import type { Progress, ReviewStatus, VersionStatus } from "@lomi/contracts";
import { humanizeType } from "../lib/format";
import { cn } from "../lib/cn";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
}

export function Button({
  className,
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55",
        size === "sm" ? "px-3 py-2 text-xs" : "px-4 py-2.5 text-sm",
        variant === "primary" && "bg-accent text-white hover:bg-accent-hover",
        variant === "secondary" && "border border-line bg-surface text-ink hover:bg-subtle",
        variant === "ghost" && "text-muted hover:bg-subtle hover:text-ink",
        variant === "danger" && "bg-danger text-white hover:bg-danger-hover",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

const statusIcons: Record<VersionStatus, LucideIcon> = {
  queued: Clock3,
  extracting: LoaderCircle,
  extracted: CircleCheck,
  failed: CircleAlert,
  superseded: History,
};

const statusLabels: Record<VersionStatus, string> = {
  queued: "Queued",
  extracting: "Extracting",
  extracted: "Extracted",
  failed: "Failed",
  superseded: "Superseded",
};

export function StatusChip({ status }: { status: VersionStatus }) {
  const Icon = statusIcons[status];
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
        status === "queued" && "bg-subtle text-muted",
        status === "extracting" && "bg-accent-soft text-accent",
        status === "extracted" && "bg-success-soft text-success",
        status === "failed" && "bg-danger-soft text-danger",
        status === "superseded" && "bg-subtle text-muted",
      )}
      aria-live="polite"
    >
      <Icon
        className={cn("size-3.5", status === "extracting" && "motion-safe:animate-spin")}
        aria-hidden="true"
      />
      {statusLabels[status]}
    </span>
  );
}

const reviewIcons: Record<ReviewStatus, LucideIcon> = {
  pending: CircleDashed,
  approved: Check,
  corrected: Pencil,
  carried_over: ArrowRightLeft,
};

const reviewLabels: Record<ReviewStatus, string> = {
  pending: "Needs review",
  approved: "Approved",
  corrected: "Corrected",
  carried_over: "Carried over",
};

export function ReviewChip({ status }: { status: ReviewStatus }) {
  const Icon = reviewIcons[status];
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
        status === "pending" && "bg-warning-soft text-warning",
        status === "approved" && "bg-success-soft text-success",
        status === "corrected" && "bg-accent-soft text-accent",
        status === "carried_over" && "bg-subtle text-muted",
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {reviewLabels[status]}
    </span>
  );
}

export function TypeBadge({ type }: { type: string }) {
  return (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-md bg-subtle px-2 py-1 text-xs font-medium text-muted">
      <FileText className="size-3.5" aria-hidden="true" />
      {humanizeType(type)}
    </span>
  );
}

export function ReviewProgress({
  progress,
  compact = false,
}: {
  progress: Progress | null;
  compact?: boolean;
}) {
  if (!progress) {
    return <p className="text-sm text-muted">Values appear after extraction</p>;
  }
  const reviewed = progress.total - progress.pending;
  const segments = [
    { label: "approved", count: progress.approved, className: "bg-success" },
    { label: "corrected", count: progress.corrected, className: "bg-accent" },
    { label: "carried over", count: progress.carriedOver, className: "bg-carried" },
    { label: "pending", count: progress.pending, className: "bg-warning" },
  ];
  return (
    <div className="w-full min-w-40">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-ink">
          {reviewed} <span className="font-normal text-muted">of {progress.total} reviewed</span>
        </p>
        {progress.pending > 0 && (
          <span className="text-xs font-medium text-warning">{progress.pending} pending</span>
        )}
      </div>
      <div
        className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-subtle"
        role="progressbar"
        aria-label="Review progress"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={reviewed}
      >
        {segments.map((segment) =>
          segment.count > 0 ? (
            <span
              key={segment.label}
              className={cn("h-full", segment.className)}
              style={{ width: `${(segment.count / progress.total) * 100}%` }}
              title={`${segment.count} ${segment.label}`}
            />
          ) : null,
        )}
      </div>
      {!compact && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {segments.map((segment) => (
            <span key={segment.label}>
              {segment.count} {segment.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-danger/25 bg-danger-soft p-4" role="alert">
      <div className="flex items-start gap-3">
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-danger">Something needs attention</p>
          <p className="mt-1 text-sm break-words text-ink">{message}</p>
          {onRetry && (
            <Button className="mt-3" size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon: Icon = FileText,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line bg-surface px-6 py-16 text-center">
      <span className="mb-4 rounded-full bg-subtle p-3 text-muted">
        <Icon className="size-6" aria-hidden="true" />
      </span>
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-muted">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function DocumentSkeletons() {
  return (
    <div
      className="overflow-hidden rounded-xl border border-line bg-surface"
      aria-label="Loading documents"
      aria-busy="true"
    >
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="grid grid-cols-[1.5fr_0.7fr_1fr] gap-8 border-b border-line p-5 last:border-0"
        >
          <div className="space-y-3">
            <div className="h-4 w-2/3 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
            <div className="h-3 w-1/3 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
          </div>
          <div className="h-6 w-24 animate-pulse rounded-full bg-subtle motion-reduce:animate-none" />
          <div className="space-y-3">
            <div className="h-4 w-2/3 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
            <div className="h-2 w-full animate-pulse rounded-full bg-subtle motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ValueSkeletons() {
  return (
    <div className="space-y-4" aria-label="Loading extracted values" aria-busy="true">
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="space-y-4 rounded-xl border border-line bg-surface p-5">
          <div className="flex justify-between">
            <div className="h-4 w-32 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
            <div className="h-6 w-24 animate-pulse rounded-full bg-subtle motion-reduce:animate-none" />
          </div>
          <div className="h-8 w-40 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
          <div className="h-20 animate-pulse rounded-lg bg-subtle motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

export function ReviewNote({ note }: { note: string | null }) {
  if (!note) return null;
  return (
    <p className="mt-2 text-sm leading-5 text-muted">
      <span className="font-medium text-ink">Review note:</span> {note}
    </p>
  );
}
