import { useEffect, useMemo, useRef } from "react";
import type { Value } from "@lomi/contracts";
import { splitTextByEvidence, type TextSegment } from "../../lib/highlights";
import { markClass, valueKind, type ValueKind } from "../../components/review-meta";
import { cn } from "../../lib/cn";

interface DocumentTextProps {
  text: string | null;
  values: Value[];
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string, focus?: boolean) => void;
  onHover: (id: string | null) => void;
  versionNo: number;
}

/** Split offset-based segments into lines for line numbers; offsets are untouched. */
function toLines(segments: TextSegment[]) {
  const lines: TextSegment[][] = [[]];
  for (const segment of segments) {
    segment.text.split("\n").forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ ...segment, text: part });
    });
  }
  return lines;
}

const legend: Array<{ kind: ValueKind; label: string; swatch: string }> = [
  { kind: "changed", label: "Changed", swatch: "bg-pencil-2" },
  { kind: "pending", label: "Needs review", swatch: "bg-pencil" },
  { kind: "approved", label: "Approved", swatch: "h-2 border-b-[1.5px] border-ink" },
  {
    kind: "corrected",
    label: "Corrected",
    swatch: "h-2 border-b-[1.5px] border-dotted border-pencil-ink",
  },
  {
    kind: "carried",
    label: "Carried over",
    swatch: "tone-fine shadow-[inset_0_0_0_1px_var(--color-track)]",
  },
];

export function DocumentText({
  text,
  values,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
  versionNo,
}: DocumentTextProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const kindById = useMemo(() => new Map(values.map((v) => [v.id, valueKind(v)])), [values]);
  const lines = useMemo(
    () => (text === null ? [] : toLines(splitTextByEvidence(text, values))),
    [text, values],
  );
  const present = new Set(kindById.values());
  const scrollTarget = hoveredId ?? selectedId;

  useEffect(() => {
    const body = bodyRef.current;
    if (!scrollTarget || !body || body.scrollHeight <= body.clientHeight) return;
    const mark = Array.from(body.querySelectorAll<HTMLElement>("[data-value-ids]")).find((el) =>
      el.dataset.valueIds?.split(" ").includes(scrollTarget),
    );
    if (!mark) return;
    const bodyBox = body.getBoundingClientRect();
    const markBox = mark.getBoundingClientRect();
    if (markBox.top > bodyBox.top + 40 && markBox.bottom < bodyBox.bottom - 40) return;
    body.scrollTo({
      top: body.scrollTop + markBox.top - bodyBox.top - body.clientHeight / 2,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [scrollTarget]);

  if (text === null) {
    return (
      <aside className="border-[1.5px] border-ink" aria-label="Source document">
        <div className="tone h-64" />
        <p className="border-t-[1.5px] border-ink px-3.5 py-2.5 text-[13px] text-muted">
          The source text and its highlighted quotes appear after extraction.
        </p>
      </aside>
    );
  }

  return (
    <aside
      className="border-[1.5px] border-ink bg-paper lg:sticky lg:top-[84px]"
      aria-labelledby="source-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-[1.5px] border-ink px-3.5 py-2.5">
        <h2 id="source-heading" className="eyebrow">
          Source{" "}
          <span className="text-faint">
            · v{versionNo} · {lines.length} lines
          </span>
        </h2>
        <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted" aria-label="Legend">
          {legend
            .filter(
              (item) => present.has(item.kind) || (item.kind === "pending" && present.has("gap")),
            )
            .map((item) => (
              <li key={item.kind} className="flex items-center">
                <i
                  className={cn("mr-1.5 inline-block h-2.5 w-3", item.swatch)}
                  aria-hidden="true"
                />
                {item.label}
              </li>
            ))}
        </ul>
      </div>
      <div
        ref={bodyRef}
        className="relative max-h-[70vh] overflow-auto py-3.5 font-mono text-[12px] leading-[1.85] lg:max-h-[calc(100vh-160px)]"
      >
        <pre className="m-0 font-[inherit]">
          {lines.map((line, index) => {
            const on = selectedId !== null && line.some((s) => s.valueIds.includes(selectedId));
            return (
              <div key={index} className="grid grid-cols-[46px_minmax(0,1fr)]">
                <span
                  className={cn(
                    "relative border-r border-track pr-3 text-right select-none num",
                    on ? "font-medium text-ink" : "text-faint",
                  )}
                  aria-hidden="true"
                >
                  {index + 1}
                  {on && (
                    <span className="absolute top-1 -right-0.5 bottom-1 w-[3px] bg-pencil-ink" />
                  )}
                </span>
                <span className="pr-4 pl-3.5 whitespace-pre">
                  {line.length === 0
                    ? " "
                    : line.map((segment, segmentIndex) => {
                        if (segment.valueIds.length === 0) {
                          return <span key={segmentIndex}>{segment.text}</span>;
                        }
                        const ownerId =
                          selectedId && segment.valueIds.includes(selectedId)
                            ? selectedId
                            : hoveredId && segment.valueIds.includes(hoveredId)
                              ? hoveredId
                              : segment.valueIds[0];
                        const kind = kindById.get(ownerId) ?? "pending";
                        const isOn = ownerId === selectedId;
                        const isHover = ownerId === hoveredId && !isOn;
                        return (
                          <button
                            key={segmentIndex}
                            type="button"
                            data-value-ids={segment.valueIds.join(" ")}
                            aria-pressed={isOn}
                            className={cn(
                              "cursor-pointer py-px",
                              markClass[kind],
                              isOn && "outline-2 outline-offset-1 outline-ink",
                              isHover &&
                                "outline-[1.5px] outline-offset-1 outline-ink outline-dashed",
                            )}
                            onClick={() => onSelect(ownerId, true)}
                            onMouseEnter={() => onHover(ownerId)}
                            onMouseLeave={() => onHover(null)}
                          >
                            {segment.text}
                          </button>
                        );
                      })}
                </span>
              </div>
            );
          })}
        </pre>
      </div>
    </aside>
  );
}
