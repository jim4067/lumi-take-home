import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Ban, Check, History, TriangleAlert } from "lucide-react";
import type { FieldType, Review, Value } from "@lomi/contracts";
import { Button, ReviewChip } from "../../components/ui";
import { valueKind } from "../../components/review-meta";
import { cn } from "../../lib/cn";
import { formatValue, humanizeField } from "../../lib/format";
import { validateCorrectedValue } from "../../lib/review";

interface ValueCardProps {
  value: Value;
  /** 1-based line of the quote in this version's text, if known. */
  line: number | null;
  versionNo: number;
  selected: boolean;
  hovered: boolean;
  correcting: boolean;
  canReview: boolean;
  saving: boolean;
  selectRef: (element: HTMLButtonElement | null) => void;
  onSelect: () => void;
  onHover: (hovering: boolean) => void;
  onApprove: () => void;
  onCorrectStart: () => void;
  onCorrectCancel: () => void;
  onCorrect: (correctedValue: string, note?: string) => Promise<void>;
}

function reviewWords(review: Review | null, fieldType: FieldType) {
  if (!review) return "not reviewed";
  if (review.action === "approve") return "approved";
  return `corrected to ${formatValue(review.correctedValue, fieldType)}`;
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
  const numeric = ["money", "number", "percent"].includes(value.fieldType);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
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
      onSubmit={submit}
      className="grid gap-3"
      aria-label={`Correct ${humanizeField(value.field)}`}
      aria-busy={saving}
      noValidate
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <label className="grid gap-1.5">
        <span className="eyebrow">Corrected value</span>
        <input
          ref={inputRef}
          className="field-input num"
          value={correctedValue}
          onChange={(event) => setCorrectedValue(event.target.value)}
          inputMode={numeric ? "decimal" : undefined}
          placeholder={
            { money: "6126.45", date: "2025-11-13", percent: "4.2", number: "24", string: "Value" }[
              value.fieldType
            ]
          }
          autoComplete="off"
          spellCheck={value.fieldType === "string"}
          disabled={saving}
          aria-invalid={error ? true : undefined}
          aria-describedby={`err-${value.id}`}
        />
        <span className="text-xs text-faint">
          {value.fieldType === "date"
            ? "Format: YYYY-MM-DD"
            : numeric
              ? "Plain number: no symbols or commas"
              : "Exact replacement text"}
        </span>
      </label>
      <label className="grid gap-1.5">
        <span className="eyebrow">
          Note <span className="font-normal tracking-normal text-faint normal-case">optional</span>
        </span>
        <input
          className="field-input"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={2000}
          disabled={saving}
          placeholder="Why it changed"
        />
      </label>
      <p
        id={`err-${value.id}`}
        className="flex min-h-[18px] items-center gap-1.5 text-[12.5px] font-semibold"
        aria-live="polite"
      >
        {error && (
          <>
            <TriangleAlert className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
            {error}
          </>
        )}
      </p>
      <div className="flex items-center gap-5">
        <Button type="submit" size="sm" variant="primary" shortcut="↵" loading={saving}>
          Save
        </Button>
        <Button variant="link" shortcut="Esc" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Quote({ children, mark }: { children: string; mark?: boolean }) {
  return (
    <code className="mt-0.5 block font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap">
      {mark ? <mark className="bg-pencil-2 text-inherit">{children}</mark> : children}
    </code>
  );
}

export function ValueCard({
  value,
  line,
  versionNo,
  selected,
  hovered,
  correcting,
  canReview,
  saving,
  selectRef,
  onSelect,
  onHover,
  onApprove,
  onCorrectStart,
  onCorrectCancel,
  onCorrect,
}: ValueCardProps) {
  const kind = valueKind(value);
  const field = humanizeField(value.field);
  const isGap = value.value === null;
  const previous = value.previous;
  const carriedFrom = value.latestReview?.carriedFromVersionNo ?? previous?.versionNo ?? null;

  // Stamp lands once when a value goes from open to approved/corrected while on screen.
  const lastKind = useRef(kind);
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const was = lastKind.current;
    lastKind.current = kind;
    if ((kind === "approved" || kind === "corrected") && was !== kind) {
      setFresh(true);
      const timer = window.setTimeout(() => setFresh(false), 500);
      return () => window.clearTimeout(timer);
    }
  }, [kind]);

  const chipLabel = isGap && kind === "approved" ? "Confirmed absent" : undefined;

  const compact =
    isGap && value.effectiveValue === null ? (
      <span className="text-muted">Not in document</span>
    ) : kind === "changed" && previous ? (
      <>
        <s className="text-faint decoration-pencil-ink decoration-2">
          {formatValue(previous.effectiveValue, value.fieldType)}
        </s>
        <ArrowRight className="size-3.5 text-pencil-ink" strokeWidth={2.4} aria-hidden="true" />
        <span>{formatValue(value.effectiveValue, value.fieldType)}</span>
      </>
    ) : (
      formatValue(value.effectiveValue, value.fieldType)
    );

  return (
    <article
      className={cn(
        "relative bg-paper transition-colors duration-100",
        selected
          ? "mt-3 mr-[5px] mb-[18px] border-[1.5px] border-ink px-4 pt-3.5 pb-4 shadow-[5px_5px_0_var(--color-ink)]"
          : "border-[1.5px] border-transparent border-b-track px-4 py-[13px] hover:bg-wash",
        hovered && !selected && "bg-wash",
      )}
      aria-labelledby={`field-${value.id}`}
      aria-current={selected || undefined}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <button
          ref={selectRef}
          type="button"
          onClick={onSelect}
          className={cn("min-w-0 text-left", selected ? "cursor-default" : "cursor-pointer")}
          aria-expanded={selected}
        >
          <span id={`field-${value.id}`} className="eyebrow block">
            {field}
            <span className="ml-1.5 font-mono text-[10.5px] font-normal tracking-normal text-faint normal-case">
              {value.fieldType}
            </span>
          </span>
          {!selected && (
            <span
              className={cn(
                "mt-[3px] flex flex-wrap items-center gap-2 text-base leading-snug num",
                kind === "carried" ? "font-medium text-muted" : "font-semibold",
              )}
            >
              {compact}
            </span>
          )}
        </button>
        <ReviewChip kind={kind} fresh={fresh} label={chipLabel} />
      </div>

      {selected && (
        <div className="pt-1">
          {isGap && value.effectiveValue === null ? (
            <div className="my-1.5 mb-4 grid grid-cols-[14px_1fr] border-[1.5px] border-dashed border-ink">
              <span className="tone" aria-hidden="true" />
              <div className="px-3.5 py-3">
                <p className="flex items-center gap-2 text-xl font-extrabold tracking-[-0.01em]">
                  <Ban className="size-4" strokeWidth={2.4} aria-hidden="true" />
                  Not in document
                </p>
                <p className="mt-1 text-muted">
                  {value.gapReason ?? "No value was found in the source document."}
                </p>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-1 mb-3 text-[34px] leading-[1.1] font-extrabold tracking-[-0.02em] break-words num">
                {formatValue(value.effectiveValue, value.fieldType)}
              </p>
              {kind === "corrected" && (
                <p className="-mt-1.5 mb-3 text-[13px] text-muted">
                  {isGap ? (
                    "Extracted as a gap"
                  ) : (
                    <>
                      Extracted as{" "}
                      <s className="decoration-pencil-ink decoration-2">
                        {formatValue(value.value, value.fieldType)}
                      </s>
                    </>
                  )}
                </p>
              )}
              {kind === "corrected" && value.latestReview?.note && (
                <p className="mb-3.5 border-l-2 border-track pl-2.5 text-[13px]">
                  {value.latestReview.note}
                </p>
              )}
            </>
          )}

          {value.changed && previous && value.evidence ? (
            <div className="mb-4 grid grid-cols-2 border border-track">
              <div className="min-w-0 bg-wash px-3 py-2.5">
                <p className="eyebrow text-[10px] text-faint">v{previous.versionNo}</p>
                <p className="my-1 text-base font-bold text-muted line-through decoration-pencil-ink decoration-2 num">
                  {formatValue(previous.effectiveValue, value.fieldType)}
                </p>
                {previous.evidence && <Quote>{previous.evidence}</Quote>}
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
                  <Check className="size-3" strokeWidth={2.6} aria-hidden="true" />v
                  {previous.versionNo} was {reviewWords(previous.latestReview, value.fieldType)}
                </p>
                {previous.latestReview?.note && (
                  <p className="mt-1 text-xs text-muted">“{previous.latestReview.note}”</p>
                )}
              </div>
              <div className="min-w-0 border-l border-track px-3 py-2.5">
                <p className="eyebrow text-[10px] text-faint">
                  v{versionNo}
                  {line !== null && ` · line ${line}`}
                </p>
                <p className="my-1 text-base font-bold num">
                  {formatValue(value.value, value.fieldType)}
                </p>
                <Quote mark>{value.evidence}</Quote>
              </div>
            </div>
          ) : (
            value.evidence && (
              <blockquote className="mb-4 border-l-[3px] border-pencil-2 py-0.5 pl-3">
                <span className="eyebrow text-[10px] text-faint">
                  Source{line !== null && ` · line ${line}`}
                </span>
                <Quote>{value.evidence}</Quote>
              </blockquote>
            )
          )}

          {kind === "carried" && (
            <p className="mb-3.5 flex items-center gap-2 text-[13px] text-muted">
              <History className="size-3.5 shrink-0" strokeWidth={2.4} aria-hidden="true" />
              Carried over from v{carriedFrom ?? "previous"}: same value, quote still present.
              Previously {reviewWords(value.latestReview, value.fieldType)}.
            </p>
          )}

          {canReview &&
            (correcting ? (
              <CorrectionForm
                value={value}
                saving={saving}
                onCancel={onCorrectCancel}
                onCorrect={onCorrect}
              />
            ) : (
              <div className="flex items-center gap-5">
                {(kind === "gap" || kind === "changed" || kind === "pending") && (
                  <Button
                    size="sm"
                    variant="primary"
                    shortcut="A"
                    onClick={onApprove}
                    loading={saving}
                  >
                    <Check className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
                    {kind === "gap" ? "Confirm absent" : "Approve"}
                  </Button>
                )}
                <Button variant="link" shortcut="C" onClick={onCorrectStart} disabled={saving}>
                  {isGap && value.effectiveValue === null ? "Supply value" : "Correct"}
                </Button>
              </div>
            ))}
        </div>
      )}
    </article>
  );
}
