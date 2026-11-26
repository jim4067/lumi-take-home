/**
 * Evidence matching: the hallucination defense.
 *
 * "Verbatim" here means: the same characters in the same order, where we treat only these as
 * non-semantic (they're artefacts of PDF text extraction, not of the document's content):
 *   - whitespace runs, including line breaks from wrapped lines  -> one space
 *   - Unicode compatibility forms (NFKC: ligatures, non-breaking spaces, full-width digits)
 *   - typographic quotes and dashes                               -> ASCII ' " -
 * Case, punctuation, digits and word order are all significant. A quote that differs in any of
 * those is not evidence.
 *
 * Matching is position-independent (substring search), which is what lets carry-over survive the
 * whole document shifting between versions.
 */

const QUOTES: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‟": '"',
  "″": '"',
};
const DASHES = /[‐-―−﹘﹣－]/;

function normChar(ch: string): string {
  const n = ch.normalize("NFKC");
  if (n.length === 1) {
    if (QUOTES[n]) return QUOTES[n];
    if (DASHES.test(n)) return "-";
  }
  return n;
}

interface Normalized {
  text: string;
  /** For each char of `text`: [start, end) of the raw code point(s) it came from. */
  starts: number[];
  ends: number[];
}

/**
 * Normalises code point by code point while recording where each output char came from, so a
 * match in normalised space maps back to exact offsets in the raw stored text (for highlighting).
 * Both haystack and needle go through this same function, so per-code-point NFKC is consistent.
 */
function normalizeWithMap(raw: string): Normalized {
  const out: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let pendingSpaceAt = -1;
  let i = 0;
  for (const cp of raw) {
    const start = i;
    i += cp.length;
    const n = normChar(cp);
    if (/^\s+$/u.test(n)) {
      if (pendingSpaceAt < 0) pendingSpaceAt = start;
      continue;
    }
    if (pendingSpaceAt >= 0) {
      if (out.length > 0) {
        out.push(" ");
        starts.push(pendingSpaceAt);
        ends.push(start);
      }
      pendingSpaceAt = -1;
    }
    for (const c of n) {
      out.push(c);
      starts.push(start);
      ends.push(i);
    }
  }
  return { text: out.join(""), starts, ends };
}

export function normalizeForMatch(s: string): string {
  return normalizeWithMap(s).text;
}

export interface EvidenceSpan {
  start: number;
  end: number;
  /** The exact substring of the raw text, i.e. what we store as `evidence`. */
  text: string;
}

/** Finds `quote` in `rawText` (first occurrence). Returns raw offsets, or null if absent. */
export function locateEvidence(rawText: string, quote: string): EvidenceSpan | null {
  const needle = normalizeForMatch(quote);
  if (needle.length === 0) return null;
  const hay = normalizeWithMap(rawText);
  const at = hay.text.indexOf(needle);
  if (at < 0) return null;
  const start = hay.starts[at]!;
  const end = hay.ends[at + needle.length - 1]!;
  return { start, end, text: rawText.slice(start, end) };
}

/** Cheaper membership check when offsets aren't needed (carry-over). */
export function containsEvidence(rawText: string, quote: string): boolean {
  const needle = normalizeForMatch(quote);
  return needle.length > 0 && normalizeForMatch(rawText).includes(needle);
}
