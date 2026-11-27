import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRightLeft, Check, GitCompareArrows, Pencil, Quote, X } from "lucide-react";
import type { FieldType, Review, Value } from "@lomi/contracts";
import { Button, ReviewChip, ReviewNote } from "../../components/ui";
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
  if (!review) return "No review recorded";
  if (review.action === "approve") return "Approved";
  return `Corrected to ${formatValue(review.correctedValue, fieldType)}`;
}

function Evidence({ children }: { children: string | null }) {
  return (
    <blockquote className="rounded-lg border-l-2 border-highlight-strong bg-paper px-4 py-3 font-mono text-xs leading-5 whitespace-pre-wrap text-source">
      {children ?? "No evidence quote available."}
    </blockquote>
  );
}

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
      className="mt-5 space-y-4 border-t border-line pt-4"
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
      <div>
        <label
          htmlFor={`correct-${value.id}`}
          className="mb-1.5 block text-sm font-medium text-ink"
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
          className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink"
          autoComplete="off"
          spellCheck={value.fieldType !== "string"}
          required
          disabled={saving}
          aria-invalid={error ? true : undefined}
          aria-describedby={`correction-hint-${value.id}${error ? ` correction-error-${value.id}` : ""}`}
        />
        <p id={`correction-hint-${value.id}`} className="mt-1.5 text-xs text-muted">
          {value.fieldType === "date"
            ? "Use YYYY-MM-DD."
            : numeric
              ? "Use a decimal value without symbols or commas."
              : "Use the exact text that should replace this value."}
        </p>
      </div>
      <div>
        <label htmlFor={`note-${value.id}`} className="mb-1.5 block text-sm font-medium text-ink">
          Note <span className="font-normal text-muted">(optional)</span>
        </label>
        <textarea
          id={`note-${value.id}`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="min-h-20 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink"
          maxLength={2000}
          disabled={saving}
          placeholder="Why was this value corrected?"
        />
      </div>
      {error && (
        <p
          id={`correction-error-${value.id}`}
          className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger"
          role="alert"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={saving}>
          Save correction
        </Button>
        <Button size="sm" onClick={onCancel} disabled={saving}>
          <X className="size-4" aria-hidden="true" />
          Cancel
        </Button>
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
  return (
    <article
      className={cn(
        "scroll-mt-6 rounded-xl border bg-surface p-5 transition-colors duration-150",
        selected ? "border-accent" : "border-line",
        isGap && value.reviewStatus === "pending" && !selected && "border-warning/45",
        value.reviewStatus === "carried_over" && !selected && "bg-subtle/45",
      )}
      aria-labelledby={`field-${value.id}`}
      onMouseEnter={onSelect}
      onFocus={onSelect}
      data-selected={selected || undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <button
          ref={selectRef}
          type="button"
          className="min-w-0 flex-1 cursor-pointer rounded-md text-left"
          onClick={onSelect}
          aria-pressed={selected}
          aria-label={`Select ${humanizeField(value.field)}`}
        >
          <span id={`field-${value.id}`} className="block text-sm font-semibold text-ink">
            {humanizeField(value.field)}
          </span>
          <span
            className={cn(
              "mt-1.5 block text-2xl font-semibold tracking-tight break-words",
              isGap ? "text-warning" : "text-ink",
            )}
          >
            {formatValue(value.effectiveValue, value.fieldType)}
          </span>
        </button>
        <ReviewChip status={value.reviewStatus} />
      </div>

      {value.reviewStatus === "corrected" && (
        <div className="mt-3 text-sm text-muted">
          <span className="mr-2">Extracted value</span>
          <span className="line-through">{formatValue(value.value, value.fieldType)}</span>
        </div>
      )}

      {isGap && (
        <div className="mt-4 rounded-lg bg-warning-soft p-3 text-sm leading-5 text-warning">
          <span className="font-semibold">Gap: </span>
          {value.gapReason ?? "No value was found in the source document."}
        </div>
      )}

      {isChanged ? (
        <div className="mt-4 overflow-hidden rounded-lg border border-warning/30 bg-warning-soft/45">
          <h3 className="flex items-center gap-2 border-b border-warning/25 px-4 py-2.5 text-xs font-semibold text-warning">
            <GitCompareArrows className="size-4" aria-hidden="true" />
            Changed since v{value.previous?.versionNo}
          </h3>
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            <section aria-label={`Previous ${humanizeField(value.field)}`}>
              <p className="text-xs font-semibold tracking-wide text-muted uppercase">
                Before · v{value.previous?.versionNo}
              </p>
              <p className="mt-1.5 text-sm font-semibold text-ink">
                {formatValue(value.previous?.effectiveValue ?? null, value.fieldType)}
              </p>
              <div className="mt-3">
                <Evidence>{value.previous?.evidence ?? null}</Evidence>
              </div>
              <p className="mt-2 text-xs leading-5 text-muted">
                Previous review:{" "}
                {reviewDescription(value.previous?.latestReview ?? null, value.fieldType)}
              </p>
              <ReviewNote note={value.previous?.latestReview?.note ?? null} />
            </section>
            <section aria-label={`Current ${humanizeField(value.field)}`}>
              <p className="text-xs font-semibold tracking-wide text-accent uppercase">
                Now · current extraction
              </p>
              <p className="mt-1.5 text-sm font-semibold text-ink">
                {formatValue(value.effectiveValue, value.fieldType)}
              </p>
              <div className="mt-3">
                <Evidence>{value.evidence}</Evidence>
              </div>
            </section>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
            <Quote className="size-3.5" aria-hidden="true" />
            Source quote
          </div>
          <Evidence>{value.evidence}</Evidence>
        </div>
      )}

      {value.reviewStatus === "carried_over" && (
        <div className="mt-4 flex items-start gap-2 rounded-lg bg-subtle px-3 py-2.5 text-sm text-muted">
          <ArrowRightLeft className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium text-ink">
              Carried over from v
              {value.latestReview?.carriedFromVersionNo ?? value.previous?.versionNo ?? "previous"}
            </p>
            <p className="mt-0.5 text-xs leading-5">
              Previous review: {reviewDescription(value.latestReview, value.fieldType)}
            </p>
          </div>
        </div>
      )}
      {value.reviewStatus === "corrected" && <ReviewNote note={value.latestReview?.note ?? null} />}

      {canReview && !correcting && (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          {value.reviewStatus !== "carried_over" && (
            <Button
              size="sm"
              variant="primary"
              onClick={onApprove}
              disabled={saving || value.reviewStatus === "approved"}
              loading={saving}
            >
              <Check className="size-4" aria-hidden="true" />
              {isGap
                ? "Confirm absent"
                : value.reviewStatus === "approved"
                  ? "Approved"
                  : "Approve"}
            </Button>
          )}
          <Button size="sm" onClick={onCorrectStart} disabled={saving}>
            <Pencil className="size-3.5" aria-hidden="true" />
            {isGap ? "Supply value" : "Correct"}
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
