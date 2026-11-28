import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, ArrowRightLeft, Check, CircleSlash, Pencil } from "lucide-react";
import type { FieldType, Review, Value } from "@lomi/contracts";
import { Button, Kbd, ReviewChip, ReviewNote } from "../../components/ui";
import { reviewMeta } from "../../components/review-meta";
import { cn } from "../../lib/cn";
import { formatValue, humanizeField } from "../../lib/format";
import { validateCorrectedValue } from "../../lib/review";

interface ValueCardProps {
  value: Value;
  selected: boolean;
  correcting: boolean;
  canReview: boolean;
  saving: boolean;
  selectRef: (element: HTMLButtonElement | null) => void;
  onSelect: () => void;
  onApprove: () => void;
  onCorrectStart: () => void;
  onCorrectCancel: () => void;
  onCorrect: (correctedValue: string, note?: string) => Promise<void>;
}

function reviewDescription(review: Review | null, fieldType: FieldType) {
  if (!review) return "not reviewed";
  if (review.action === "approve") return "approved";
  return `corrected to ${formatValue(review.correctedValue, fieldType)}`;
}

function Evidence({ children, tone = "mark" }: { children: string | null; tone?: string }) {
  if (children === null) {
    return <p className="font-mono text-[11.5px] text-faint italic">No quote — nothing to cite.</p>;
  }
  return (
    <blockquote className="font-mono text-[11.5px] leading-5 break-words whitespace-pre-wrap text-source">
      <span className={cn("rounded-[3px] px-0.5 box-decoration-clone", tone)}>{children}</span>
    </blockquote>
  );
}

const inputClass =
  "w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink shadow-card transition-colors placeholder:text-faint focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 disabled:opacity-60";

function CorrectionForm({
  value,
  saving,
  onCancel,
  onCorrect,
}: {
  value: Value;
  saving: boolean;
  onCancel: () => void;
  onCorrect: (correctedValue: string, note?: string) => Promise<void>;
}) {
  const [correctedValue, setCorrectedValue] = useState(value.effectiveValue ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputType = value.fieldType === "date" ? "date" : "text";
  const numeric = ["money", "number", "percent"].includes(value.fieldType);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function submitCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateCorrectedValue(correctedValue, value.fieldType);
    if (validationError) {
      setError(validationError);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    try {
      await onCorrect(correctedValue.trim(), note.trim() || undefined);
    } catch (mutationError) {
      setError(
        mutationError instanceof Error ? mutationError.message : "Could not save the correction.",
      );
    }
  }

  return (
    <form
      onSubmit={submitCorrection}
      className="mt-4 space-y-3 rounded-lg border border-line bg-canvas/60 p-3.5"
      aria-label={`Correct ${humanizeField(value.field)}`}
      aria-busy={saving}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div>
          <label
            htmlFor={`correct-${value.id}`}
            className="mb-1 block text-xs font-medium text-ink"
          >
            Corrected value <span className="text-danger">*</span>
          </label>
          <input
            ref={inputRef}
            id={`correct-${value.id}`}
            type={inputType}
            inputMode={numeric ? "decimal" : undefined}
            value={correctedValue}
            onChange={(event) => setCorrectedValue(event.target.value)}
            onBlur={() => {
              if (correctedValue) setError(validateCorrectedValue(correctedValue, value.fieldType));
            }}
            className={cn(inputClass, "h-9 font-mono tabular")}
            autoComplete="off"
            spellCheck={value.fieldType !== "string"}
            required
            disabled={saving}
            aria-invalid={error ? true : undefined}
            aria-describedby={`correction-hint-${value.id}${error ? ` correction-error-${value.id}` : ""}`}
          />
          <p id={`correction-hint-${value.id}`} className="mt-1 text-[11px] text-muted">
            {value.fieldType === "date"
              ? "Format YYYY-MM-DD"
              : numeric
                ? "Plain decimal — no symbols or commas"
                : "Exact replacement text"}
          </p>
        </div>
        <div>
          <label htmlFor={`note-${value.id}`} className="mb-1 block text-xs font-medium text-ink">
            Note <span className="font-normal text-faint">optional</span>
          </label>
          <textarea
            id={`note-${value.id}`}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className={cn(inputClass, "min-h-9 resize-y py-2")}
            rows={1}
            maxLength={2000}
            disabled={saving}
            placeholder="Why is this being corrected?"
          />
        </div>
      </div>
      {error && (
        <p
          id={`correction-error-${value.id}`}
          className="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="primary" loading={saving}>
          Save correction
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <span className="ml-auto hidden items-center gap-1 text-[11px] text-faint sm:inline-flex">
          <Kbd>Esc</Kbd> to cancel
        </span>
      </div>
    </form>
  );
}

export function ValueCard({
  value,
  selected,
  correcting,
  canReview,
  saving,
  selectRef,
  onSelect,
  onApprove,
  onCorrectStart,
  onCorrectCancel,
  onCorrect,
}: ValueCardProps) {
  const isGap = value.value === null;
  const isChanged = value.changed && value.previous !== null;
  const meta = reviewMeta[value.reviewStatus];
  const quiet = value.reviewStatus === "carried_over" || value.reviewStatus === "approved";
  const carriedFrom =
    value.latestReview?.carriedFromVersionNo ?? value.previous?.versionNo ?? "previous";

  return (
    <article
      className={cn(
        "relative scroll-mt-20 overflow-hidden rounded-xl border bg-surface pl-5 pr-4 py-4 transition-[border-color,box-shadow,background-color] duration-150",
        selected
          ? "border-accent/60 shadow-[0_0_0_3px_rgb(47_84_235/0.12)]"
          : "border-line shadow-card hover:border-line-strong",
        quiet && !selected && "bg-surface/70",
      )}
      aria-labelledby={`field-${value.id}`}
      onMouseEnter={onSelect}
      onFocus={onSelect}
      data-selected={selected || undefined}
    >
      <span
        className={cn(
          "absolute inset-y-0 left-0 w-[3px]",
          isGap && value.reviewStatus === "pending" ? "bg-pending" : meta.rail,
        )}
        aria-hidden="true"
      />

      <div className="flex items-start justify-between gap-3">
        <button
          ref={selectRef}
          type="button"
          className="min-w-0 flex-1 cursor-pointer rounded-md text-left"
          onClick={onSelect}
          aria-pressed={selected}
          aria-label={`Select ${humanizeField(value.field)}`}
        >
          <span
            id={`field-${value.id}`}
            className="flex items-center gap-2 text-[11px] font-medium tracking-[0.06em] text-muted uppercase"
          >
            {humanizeField(value.field)}
            <span className="font-mono text-[10px] tracking-normal text-faint normal-case">
              {value.fieldType}
            </span>
          </span>
          <span
            className={cn(
              "mt-1 flex flex-wrap items-baseline gap-x-2.5 text-[22px] leading-tight font-semibold tracking-[-0.01em] break-words tabular",
              isGap ? "text-pending" : quiet ? "text-ink-soft" : "text-ink",
            )}
          >
            {isGap && value.effectiveValue === null ? (
              <span className="inline-flex items-center gap-1.5">
                <CircleSlash className="size-5" aria-hidden="true" />
                Not in document
              </span>
            ) : (
              formatValue(value.effectiveValue, value.fieldType)
            )}
            {value.reviewStatus === "corrected" && (
              <span className="text-sm font-normal text-faint line-through decoration-faint/70">
                {formatValue(value.value, value.fieldType)}
              </span>
            )}
          </span>
        </button>
        <ReviewChip status={value.reviewStatus} />
      </div>

      {isGap && (
        <p className="mt-3 rounded-md border border-pending/20 bg-pending-soft px-3 py-2 text-[13px] leading-5 text-ink">
          <span className="font-semibold text-pending">Gap · </span>
          {value.gapReason ?? "No value was found in the source document."}
        </p>
      )}

      {isChanged ? (
        <div className="mt-3 overflow-hidden rounded-lg border border-pending/25">
          <div className="flex items-center justify-between bg-pending-soft px-3 py-1.5 text-[11px] font-semibold text-pending">
            <span>Changed since v{value.previous?.versionNo}</span>
            <span className="font-normal">
              v{value.previous?.versionNo} was{" "}
              {reviewDescription(value.previous?.latestReview ?? null, value.fieldType)}
            </span>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch">
            <section
              className="bg-canvas/50 p-3"
              aria-label={`Previous ${humanizeField(value.field)}`}
            >
              <p className="text-[10px] font-semibold tracking-[0.08em] text-faint uppercase">
                Before · v{value.previous?.versionNo}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-muted line-through decoration-faint/60 tabular">
                {formatValue(value.previous?.effectiveValue ?? null, value.fieldType)}
              </p>
              <div className="mt-2">
                <Evidence tone="bg-sunken">{value.previous?.evidence ?? null}</Evidence>
              </div>
              <ReviewNote note={value.previous?.latestReview?.note ?? null} />
            </section>
            <div className="flex items-center border-x border-line bg-surface px-1.5 text-faint">
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </div>
            <section className="p-3" aria-label={`Current ${humanizeField(value.field)}`}>
              <p className="text-[10px] font-semibold tracking-[0.08em] text-pending uppercase">
                Now · this version
              </p>
              <p className="mt-0.5 text-sm font-semibold text-ink tabular">
                {formatValue(value.effectiveValue, value.fieldType)}
              </p>
              <div className="mt-2">
                <Evidence tone="bg-pending-mark">{value.evidence}</Evidence>
              </div>
            </section>
          </div>
        </div>
      ) : (
        !isGap && (
          <div className="mt-2.5 flex gap-2">
            <span className="mt-0.5 font-serif text-xl leading-none text-faint" aria-hidden="true">
              “
            </span>
            <Evidence tone={meta.mark}>{value.evidence}</Evidence>
          </div>
        )
      )}

      {value.reviewStatus === "carried_over" && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <ArrowRightLeft className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium text-ink-soft">Carried over from v{carriedFrom}</span> —
              same value, quote still present. Previously{" "}
              {reviewDescription(value.latestReview, value.fieldType)}.
            </span>
          </p>
          {canReview && !correcting && (
            <Button size="xs" variant="ghost" onClick={onCorrectStart} disabled={saving}>
              <Pencil className="size-3" aria-hidden="true" />
              Correct
            </Button>
          )}
        </div>
      )}
      {value.reviewStatus === "corrected" && <ReviewNote note={value.latestReview?.note ?? null} />}

      {canReview && !correcting && value.reviewStatus !== "carried_over" && (
        <div
          className={cn(
            "mt-3.5 flex flex-wrap items-center gap-2",
            quiet && !selected && "opacity-80",
          )}
        >
          <Button
            size="sm"
            variant={value.reviewStatus === "pending" ? "primary" : "secondary"}
            onClick={onApprove}
            disabled={saving || value.reviewStatus === "approved"}
            loading={saving}
          >
            <Check className="size-3.5" strokeWidth={2.5} aria-hidden="true" />
            {isGap ? "Confirm absent" : value.reviewStatus === "approved" ? "Approved" : "Approve"}
            {selected && value.reviewStatus !== "approved" && (
              <span className="ml-1 hidden opacity-60 sm:inline">A</span>
            )}
          </Button>
          <Button
            size="sm"
            variant={value.reviewStatus === "pending" ? "secondary" : "ghost"}
            onClick={onCorrectStart}
            disabled={saving}
          >
            <Pencil className="size-3" aria-hidden="true" />
            {isGap ? "Supply value" : "Correct"}
            {selected && <span className="ml-1 hidden opacity-50 sm:inline">C</span>}
          </Button>
        </div>
      )}

      {canReview && correcting && (
        <CorrectionForm
          value={value}
          saving={saving}
          onCancel={onCorrectCancel}
          onCorrect={onCorrect}
        />
      )}
    </article>
  );
}
