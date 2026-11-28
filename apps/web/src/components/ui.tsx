import type { ButtonHTMLAttributes, ReactNode } from "react";
import {
  Ban,
  Check,
  CircleDashed,
  Clock3,
  History,
  LoaderCircle,
  Pencil,
  TriangleAlert,
  ArrowLeftRight,
  type LucideIcon,
} from "lucide-react";
import type { Progress, VersionStatus } from "@lomi/contracts";
import { humanizeType } from "../lib/format";
import { cn } from "../lib/cn";
import { kindLabel, type ValueKind } from "./review-meta";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary = solid ink box, secondary = outlined box, ghost/link = underlined text. */
  variant?: "primary" | "secondary" | "ghost" | "link" | "danger" | "inverse";
  size?: "xs" | "sm" | "md";
  loading?: boolean;
  /** Keyboard shortcut shown in the right-hand cell (boxes) or as a key cap (links). */
  shortcut?: ReactNode;
}

export function Button({
  className,
  variant = "secondary",
  size = "md",
  loading = false,
  shortcut,
  disabled,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  const isLink = variant === "ghost" || variant === "link";
  const spinner = loading && (
    <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
  );
  if (isLink) {
    return (
      <button
        type={type}
        className={cn("link", className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {spinner}
        {children}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </button>
    );
  }
  return (
    <button
      type={type}
      className={cn(
        "btn",
        size !== "md" && "btn-sm",
        variant === "primary" && "btn-solid",
        variant === "inverse" && "btn-inverse",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      <span className="btn-lbl">
        {spinner}
        {children}
      </span>
      {shortcut && (
        <span className="btn-cell" aria-hidden="true">
          {shortcut}
        </span>
      )}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

const versionStatus: Record<VersionStatus, { label: string; icon: LucideIcon }> = {
  queued: { label: "Queued", icon: Clock3 },
  extracting: { label: "Extracting", icon: LoaderCircle },
  extracted: { label: "Extracted", icon: Check },
  failed: { label: "Failed", icon: TriangleAlert },
  superseded: { label: "Superseded", icon: History },
};

/** Version status: icon + word in plain ink; failure is bold, never colour alone. */
export function StatusChip({ status, suffix }: { status: VersionStatus; suffix?: string }) {
  const { label, icon: Icon } = versionStatus[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap",
        status === "failed" ? "font-semibold text-ink" : "text-muted",
        status === "extracting" && "text-pencil-ink",
      )}
      aria-live="polite"
    >
      <Icon
        className={cn("size-3.5", status === "extracting" && "motion-safe:animate-spin")}
        strokeWidth={2.4}
        aria-hidden="true"
      />
      {label}
      {suffix && <span className="text-faint">{suffix}</span>}
    </span>
  );
}

const kindIcon: Record<ValueKind, LucideIcon> = {
  gap: Ban,
  changed: ArrowLeftRight,
  pending: CircleDashed,
  approved: Check,
  corrected: Pencil,
  carried: History,
};

/** Open work is a blue-pencil label; finished work (approved/corrected) is a stamp. */
export function ReviewChip({
  kind,
  fresh = false,
  label,
}: {
  kind: ValueKind;
  fresh?: boolean;
  label?: string;
}) {
  const Icon = kindIcon[kind];
  const text = label ?? kindLabel[kind];
  if (kind === "approved" || kind === "corrected") {
    return (
      <span className={cn("stamp", fresh && "stamp-fresh")}>
        <Icon className="size-3" strokeWidth={2.6} aria-hidden="true" />
        {text}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "eyebrow inline-flex items-center gap-1.5 text-[10.5px] tracking-[0.14em] whitespace-nowrap",
        kind === "carried" ? "text-faint" : "text-pencil-ink",
      )}
    >
      <Icon className="size-3" strokeWidth={2.6} aria-hidden="true" />
      {text}
    </span>
  );
}

export function TypeBadge({ type }: { type: string }) {
  return <span className="eyebrow text-muted">{humanizeType(type)}</span>;
}

export function VersionTag({ versionNo, muted = false }: { versionNo: number; muted?: boolean }) {
  return (
    <span className={cn("tag num", muted ? "border-track text-muted" : "bg-ink text-paper")}>
      V{versionNo}
    </span>
  );
}

function ProgressBar({ progress, className }: { progress: Progress; className?: string }) {
  const pct = (count: number) => `${(count / Math.max(progress.total, 1)) * 100}%`;
  const reviewed = progress.total - progress.pending;
  return (
    <div
      className={cn("flex h-1.5 bg-track", className)}
      role="progressbar"
      aria-label={`${progress.approved} approved, ${progress.corrected} corrected, ${progress.carriedOver} carried over, ${progress.pending} pending`}
      aria-valuemin={0}
      aria-valuemax={progress.total}
      aria-valuenow={reviewed}
    >
      <span className="h-full bg-ink" style={{ width: pct(progress.approved) }} />
      <span className="h-full bg-pencil-ink" style={{ width: pct(progress.corrected) }} />
      <span className="tone-strong h-full" style={{ width: pct(progress.carriedOver) }} />
    </div>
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
    return (
      <div className="w-full">
        <p className="mb-2 text-[13px] text-faint">No values yet</p>
        <div className="h-1.5 bg-track" />
      </div>
    );
  }
  const reviewed = progress.total - progress.pending;
  const done = progress.total > 0 && progress.pending === 0;

  if (compact) {
    return (
      <div className="w-full">
        <div className="mb-2 flex items-center justify-between gap-3 text-[13px]">
          <span className="num">
            {reviewed}/{progress.total} reviewed
          </span>
          {done ? (
            <span className="inline-flex items-center gap-1 font-bold">
              <Check className="size-3" strokeWidth={3} aria-hidden="true" />
              Done
            </span>
          ) : progress.changed > 0 ? (
            <span className="inline-flex items-center gap-1 font-bold text-pencil-ink">
              <ArrowLeftRight className="size-3" strokeWidth={2.6} aria-hidden="true" />
              {progress.changed} changed
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-bold text-pencil-ink">
              <CircleDashed className="size-3" strokeWidth={2.6} aria-hidden="true" />
              {progress.pending} to review
              {progress.gaps > 0 && ` · ${progress.gaps} ${progress.gaps === 1 ? "gap" : "gaps"}`}
            </span>
          )}
        </div>
        <ProgressBar progress={progress} />
      </div>
    );
  }

  const swatch = "mr-1.5 inline-block h-2.5 w-3 align-[-1px]";
  return (
    <div className="w-full">
      <ProgressBar progress={progress} />
      <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted num">
        <span>
          <i className={cn(swatch, "bg-ink")} aria-hidden="true" />
          {progress.approved} approved
        </span>
        <span>
          <i className={cn(swatch, "bg-pencil-ink")} aria-hidden="true" />
          {progress.corrected} corrected
        </span>
        <span>
          <i className={cn(swatch, "tone-strong")} aria-hidden="true" />
          {progress.carriedOver} carried
        </span>
        <span>
          <i className={cn(swatch, "bg-track")} aria-hidden="true" />
          {progress.pending} pending
        </span>
      </div>
    </div>
  );
}

export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-3.5 bg-ink px-4 py-3.5 text-paper" role="alert">
      <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-bold">Something went wrong</p>
        <p className="mt-0.5 text-[13px] break-words opacity-75">{message}</p>
      </div>
      {onRetry && (
        <Button size="sm" variant="inverse" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  eyebrow,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="border-[1.5px] border-dashed border-ink px-7 py-9">
      {eyebrow && <p className="eyebrow text-muted">{eyebrow}</p>}
      <h2 className="mt-2 mb-1.5 text-[26px] leading-tight font-extrabold tracking-[-0.015em]">
        {title}
      </h2>
      <p className="text-muted">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

function Tone({ className, width }: { className: string; width?: string }) {
  return <div className={cn("tone mb-2.5", className)} style={width ? { width } : undefined} />;
}

export function DocumentSkeletons() {
  return (
    <div aria-label="Loading documents" aria-busy="true" className="border-t-[1.5px] border-ink">
      {[64, 52, 58].map((width) => (
        <div key={width} className="border-b border-track py-4">
          <Tone className="h-2.5 w-[18%]" />
          <Tone className="h-4" width={`${width}%`} />
          <Tone className="mb-0 h-1.5 w-[40%]" />
        </div>
      ))}
    </div>
  );
}

export function ValueSkeletons() {
  return (
    <div aria-label="Loading extracted values" aria-busy="true">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="border-b border-track px-4 py-4">
          <Tone className="h-2.5 w-[28%]" />
          <Tone className="mb-0 h-4 w-[45%]" />
        </div>
      ))}
    </div>
  );
}

export function ReviewNote({ note }: { note: string | null }) {
  if (!note) return null;
  return <p className="mb-3.5 border-l-2 border-track pl-2.5 text-[13px]">{note}</p>;
}
