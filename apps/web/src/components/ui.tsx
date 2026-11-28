import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Check, CircleAlert, FileText, LoaderCircle, type LucideIcon } from "lucide-react";
import type { Progress, ReviewStatus, VersionStatus } from "@lomi/contracts";
import { humanizeType } from "../lib/format";
import { reviewMeta } from "./review-meta";
import { cn } from "../lib/cn";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "accent";
  size?: "xs" | "sm" | "md";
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
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-150 select-none active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0",
        size === "xs" && "h-7 px-2.5 text-xs",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-9 px-3.5 text-sm",
        variant === "primary" &&
          "bg-ink text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] hover:bg-ink-soft",
        variant === "accent" && "bg-accent text-white hover:bg-accent-hover",
        variant === "secondary" &&
          "border border-line-strong bg-surface text-ink shadow-card hover:border-faint hover:bg-canvas",
        variant === "ghost" && "text-muted hover:bg-sunken hover:text-ink",
        variant === "danger" && "bg-danger text-white hover:bg-danger-hover",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong border-b-2 bg-surface px-1 font-mono text-[10px] font-medium text-ink-soft">
      {children}
    </kbd>
  );
}

const statusLabels: Record<VersionStatus, string> = {
  queued: "Queued",
  extracting: "Extracting",
  extracted: "Extracted",
  failed: "Failed",
  superseded: "Superseded",
};

/** Version status: a dot (pulsing while active) plus the word, never colour alone. */
export function StatusChip({ status }: { status: VersionStatus }) {
  const active = status === "queued" || status === "extracting";
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        status === "queued" && "border-line bg-surface text-muted",
        status === "extracting" && "border-accent/25 bg-accent-soft text-accent",
        status === "extracted" && "border-success/20 bg-success-soft text-success",
        status === "failed" && "border-danger/25 bg-danger-soft text-danger",
        status === "superseded" && "border-line bg-subtle text-faint",
      )}
      aria-live="polite"
    >
      {status === "failed" ? (
        <CircleAlert className="size-3" aria-hidden="true" />
      ) : (
        <span className="relative flex size-1.5" aria-hidden="true">
          {active && (
            <span className="absolute inline-flex size-full rounded-full bg-current opacity-60 motion-safe:animate-ping" />
          )}
          <span className="relative inline-flex size-1.5 rounded-full bg-current" />
        </span>
      )}
      {statusLabels[status]}
    </span>
  );
}

export function ReviewChip({ status }: { status: ReviewStatus }) {
  const meta = reviewMeta[status];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        meta.soft,
        meta.text,
      )}
    >
      <Icon className="size-3" strokeWidth={2.5} aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function TypeBadge({ type }: { type: string }) {
  return (
    <span className="inline-flex w-fit items-center gap-1 rounded border border-line bg-surface px-1.5 py-px text-[11px] font-medium tracking-wide text-muted uppercase">
      <FileText className="size-3" aria-hidden="true" />
      {humanizeType(type)}
    </span>
  );
}

export function VersionTag({ versionNo, muted = false }: { versionNo: number; muted?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-px font-mono text-[11px] font-semibold tabular",
        muted ? "bg-subtle text-muted" : "bg-ink text-white",
      )}
    >
      v{versionNo}
    </span>
  );
}

const segmentsFor = (progress: Progress) => [
  { key: "approved", label: "approved", count: progress.approved, className: "bg-success" },
  { key: "corrected", label: "corrected", count: progress.corrected, className: "bg-corrected" },
  { key: "carried", label: "carried over", count: progress.carriedOver, className: "bg-carried" },
  { key: "pending", label: "pending", count: progress.pending, className: "bg-pending" },
];

export function ReviewProgress({
  progress,
  compact = false,
}: {
  progress: Progress | null;
  compact?: boolean;
}) {
  if (!progress) {
    return <p className="text-xs text-faint">Values appear after extraction</p>;
  }
  const reviewed = progress.total - progress.pending;
  const segments = segmentsFor(progress);
  const done = progress.total > 0 && progress.pending === 0;
  return (
    <div className="w-full min-w-40">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <p className="text-xs text-muted tabular">
          <span className="font-semibold text-ink">{reviewed}</span>/{progress.total} reviewed
        </p>
        {done ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success">
            <Check className="size-3" strokeWidth={3} aria-hidden="true" />
            Done
          </span>
        ) : (
          <span className="text-[11px] font-semibold text-pending tabular">
            {progress.pending} to review
          </span>
        )}
      </div>
      <div
        className="flex h-1.5 gap-px overflow-hidden rounded-full bg-sunken"
        role="progressbar"
        aria-label="Review progress"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={reviewed}
      >
        {segments.map((segment) =>
          segment.count > 0 ? (
            <span
              key={segment.key}
              className={cn("h-full transition-[width] duration-500 ease-out", segment.className)}
              style={{ width: `${(segment.count / progress.total) * 100}%` }}
              title={`${segment.count} ${segment.label}`}
            />
          ) : null,
        )}
      </div>
      {!compact && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted tabular">
          {segments.map((segment) => (
            <span key={segment.key} className="inline-flex items-center gap-1">
              <span className={cn("size-1.5 rounded-full", segment.className)} aria-hidden="true" />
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
    <div className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3" role="alert">
      <div className="flex items-start gap-3">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-danger">Something needs attention</p>
          <p className="mt-0.5 text-sm break-words text-ink">{message}</p>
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
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line-strong bg-surface/60 px-6 py-14 text-center">
      <span className="mb-4 rounded-lg border border-line bg-surface p-2.5 text-muted shadow-card">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

const pulse = "animate-pulse rounded bg-sunken motion-reduce:animate-none";

export function DocumentSkeletons() {
  return (
    <div
      className="overflow-hidden rounded-xl border border-line bg-surface shadow-card"
      aria-label="Loading documents"
      aria-busy="true"
    >
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="grid grid-cols-[1.6fr_0.6fr_1fr] items-center gap-8 border-b border-line px-5 py-4 last:border-0"
        >
          <div className="space-y-2">
            <div className={cn(pulse, "h-4 w-2/3")} />
            <div className={cn(pulse, "h-3 w-20")} />
          </div>
          <div className={cn(pulse, "h-5 w-24 rounded-full")} />
          <div className="space-y-2">
            <div className={cn(pulse, "h-3 w-1/2")} />
            <div className={cn(pulse, "h-1.5 w-full rounded-full")} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ValueSkeletons() {
  return (
    <div className="space-y-3" aria-label="Loading extracted values" aria-busy="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="space-y-3 rounded-xl border border-line bg-surface p-4">
          <div className="flex justify-between">
            <div className={cn(pulse, "h-3 w-28")} />
            <div className={cn(pulse, "h-5 w-20 rounded-full")} />
          </div>
          <div className={cn(pulse, "h-6 w-40")} />
          <div className={cn(pulse, "h-10")} />
        </div>
      ))}
    </div>
  );
}

export function ReviewNote({ note }: { note: string | null }) {
  if (!note) return null;
  return (
    <p className="mt-2 border-l-2 border-line-strong pl-2.5 text-xs leading-5 text-muted italic">
      “{note}”
    </p>
  );
}
