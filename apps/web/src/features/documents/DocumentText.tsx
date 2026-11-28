import { useEffect, useMemo, useRef } from "react";
import { FileSearch } from "lucide-react";
import type { ReviewStatus, Value } from "@lomi/contracts";
import { splitTextByEvidence, type TextSegment } from "../../lib/highlights";
import { EmptyState } from "../../components/ui";
import { reviewMeta } from "../../components/review-meta";
import { cn } from "../../lib/cn";

interface DocumentTextProps {
  text: string | null;
  values: Value[];
  selectedId: string | null;
  onSelect: (id: string, focus?: boolean) => void;
  versionNo: number;
}

const legend: ReviewStatus[] = ["pending", "approved", "corrected", "carried_over"];

/** Split segments into lines so the sheet can show line numbers without touching offsets. */
function toLines(segments: TextSegment[]) {
  const lines: TextSegment[][] = [[]];
  for (const segment of segments) {
    const parts = segment.text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ ...segment, text: part });
    });
  }
  return lines;
}

export function DocumentText({ text, values, selectedId, onSelect, versionNo }: DocumentTextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const statusById = useMemo(
    () => new Map(values.map((value) => [value.id, value.reviewStatus])),
    [values],
  );
  const lines = useMemo(
    () => (text === null ? [] : toLines(splitTextByEvidence(text, values))),
    [text, values],
  );
  const quoted = values.filter((value) => value.evidenceStart !== null).length;

  useEffect(() => {
    if (!selectedId || !containerRef.current) return;
    const container = containerRef.current;
    const highlight = Array.from(container.querySelectorAll<HTMLElement>("[data-value-ids]")).find(
      (element) => element.dataset.valueIds?.split(" ").includes(selectedId),
    );
    if (!highlight) return;
    const containerBox = container.getBoundingClientRect();
    const highlightBox = highlight.getBoundingClientRect();
    if (
      highlightBox.top < containerBox.top + 48 ||
      highlightBox.bottom > containerBox.bottom - 48
    ) {
      container.scrollTo({
        top: container.scrollTop + highlightBox.top - containerBox.top - container.clientHeight / 2,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    }
  }, [selectedId]);

  if (text === null) {
    return (
      <section aria-label="Source document">
        <EmptyState
          icon={FileSearch}
          title="Source text is not ready"
          description="The parsed text and evidence highlights will appear here after extraction."
        />
      </section>
    );
  }

  return (
    <section
      className="overflow-hidden rounded-xl border border-line bg-sunken/70 lg:sticky lg:top-16"
      aria-labelledby="source-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
        <div className="flex items-baseline gap-2">
          <h2 id="source-heading" className="text-[13px] font-semibold text-ink">
            Source document
          </h2>
          <span className="font-mono text-[11px] text-muted">
            v{versionNo} · {quoted} quotes · {text.length.toLocaleString()} chars
          </span>
        </div>
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Highlight legend">
          {legend.map((status) => (
            <li key={status} className="inline-flex items-center gap-1 text-[11px] text-muted">
              <span
                className={cn("h-2.5 w-3 rounded-[2px]", reviewMeta[status].mark)}
                aria-hidden="true"
              />
              {reviewMeta[status].label}
            </li>
          ))}
        </ul>
      </div>
      <div
        ref={containerRef}
        className="max-h-[36rem] overflow-auto px-3 pb-3 lg:max-h-[calc(100vh-7.5rem)] sm:px-5 sm:pb-5"
      >
        <div className="paper-sheet mx-auto max-w-[46rem] rounded-sm py-6 pr-5 shadow-sheet sm:py-8 sm:pr-8">
          <pre className="font-mono text-[12px] leading-[1.75] text-source">
            {lines.map((line, lineIndex) => (
              <div key={lineIndex} className="grid grid-cols-[2.75rem_minmax(0,1fr)]">
                <span
                  className="pr-3 text-right text-[10px] leading-[2.1] text-faint/80 select-none tabular"
                  aria-hidden="true"
                >
                  {lineIndex + 1}
                </span>
                <span className="pl-4 whitespace-pre-wrap break-words">
                  {line.length === 0
                    ? " "
                    : line.map((segment, segmentIndex) => {
                        if (segment.valueIds.length === 0) {
                          return <span key={segmentIndex}>{segment.text}</span>;
                        }
                        const selected =
                          selectedId !== null && segment.valueIds.includes(selectedId);
                        const ownerId = selected ? selectedId : segment.valueIds[0];
                        const status = statusById.get(ownerId) ?? "pending";
                        return (
                          <button
                            key={segmentIndex}
                            type="button"
                            data-value-ids={segment.valueIds.join(" ")}
                            aria-pressed={selected}
                            title={reviewMeta[status].label}
                            className={cn(
                              "inline cursor-pointer rounded-[3px] text-source box-decoration-clone transition-[background-color,box-shadow,color] duration-150",
                              selected
                                ? "bg-accent text-white shadow-[0_0_0_2px_rgb(47_84_235/0.25)]"
                                : cn(reviewMeta[status].mark, "hover:brightness-95"),
                            )}
                            onClick={() => onSelect(ownerId, true)}
                            onMouseEnter={() => onSelect(ownerId)}
                          >
                            {segment.text}
                          </button>
                        );
                      })}
                </span>
              </div>
            ))}
          </pre>
        </div>
      </div>
    </section>
  );
}
