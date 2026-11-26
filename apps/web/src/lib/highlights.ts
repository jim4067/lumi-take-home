import type { Value } from "@lomi/contracts";

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  valueIds: string[];
}

export function splitTextByEvidence(text: string, values: Value[]): TextSegment[] {
  const spans = values
    .filter(
      (value): value is Value & { evidenceStart: number; evidenceEnd: number } =>
        value.evidenceStart !== null &&
        value.evidenceEnd !== null &&
        value.evidenceStart >= 0 &&
        value.evidenceEnd > value.evidenceStart &&
        value.evidenceStart < text.length,
    )
    .map((value) => ({
      id: value.id,
      start: value.evidenceStart,
      end: Math.min(value.evidenceEnd, text.length),
    }));

  const offsets = spans.flatMap((span) => [span.start, span.end]);
  const boundaries = Array.from(new Set([0, text.length, ...offsets]))
    .filter((offset) => offset >= 0 && offset <= text.length)
    .toSorted((a, b) => a - b);

  return boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1];
    return {
      text: text.slice(start, end),
      start,
      end,
      valueIds: spans
        .filter((span) => span.start <= start && span.end >= end)
        .map((span) => span.id),
    };
  });
}
