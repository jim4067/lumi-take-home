import { useEffect, useMemo, useRef } from "react";
import { FileSearch } from "lucide-react";
import type { Value } from "@lomi/contracts";
import { splitTextByEvidence } from "../../lib/highlights";
import { EmptyState } from "../../components/ui";
import { cn } from "../../lib/cn";

interface DocumentTextProps {
  text: string | null;
  values: Value[];
  selectedId: string | null;
  onSelect: (id: string, focus?: boolean) => void;
}

export function DocumentText({ text, values, selectedId, onSelect }: DocumentTextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const segments = useMemo(
    () => (text === null ? [] : splitTextByEvidence(text, values)),
    [text, values],
  );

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
      highlightBox.top < containerBox.top + 24 ||
      highlightBox.bottom > containerBox.bottom - 24
    ) {
      container.scrollTop += highlightBox.top - containerBox.top - container.clientHeight / 2;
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
      className="overflow-hidden rounded-xl border border-line bg-surface lg:sticky lg:top-6"
      aria-labelledby="source-heading"
    >
      <div className="border-b border-line px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="source-heading" className="text-sm font-semibold text-ink">
            Source text
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <span className="h-2.5 w-4 rounded-sm bg-highlight" aria-hidden="true" />
            Evidence
          </span>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted">
          Select a highlight to find its extracted value.
        </p>
      </div>
      <div
        ref={containerRef}
        className="max-h-[34rem] overflow-auto bg-paper p-5 lg:max-h-[calc(100vh-14rem)]"
      >
        <pre className="relative font-mono text-xs leading-6 whitespace-pre-wrap text-source">
          {segments.map((segment) => {
            if (segment.valueIds.length === 0) return segment.text;
            const selected = selectedId !== null && segment.valueIds.includes(selectedId);
            return (
              <button
                key={`${segment.start}-${segment.end}`}
                type="button"
                data-value-ids={segment.valueIds.join(" ")}
                aria-pressed={selected}
                className={cn(
                  "inline cursor-pointer rounded-sm bg-highlight text-source box-decoration-clone transition-colors duration-100 hover:bg-highlight-strong",
                  selected && "bg-accent text-white hover:bg-accent",
                )}
                onClick={() => {
                  const nextId =
                    selectedId && segment.valueIds.includes(selectedId)
                      ? selectedId
                      : segment.valueIds[0];
                  onSelect(nextId, true);
                }}
                onMouseEnter={() =>
                  onSelect(
                    selectedId && segment.valueIds.includes(selectedId)
                      ? selectedId
                      : segment.valueIds[0],
                  )
                }
              >
                {segment.text}
              </button>
            );
          })}
        </pre>
      </div>
    </section>
  );
}
