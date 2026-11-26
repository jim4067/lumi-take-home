/**
 * Canonical value formats (see CONTRACT.md) and the value-vs-evidence consistency check.
 * Canonical strings make equality trivial: carry-over compares values with `===`.
 *
 *   string  -> whitespace-collapsed, trimmed            "INV-2025-0847"
 *   date    -> YYYY-MM-DD                               "2025-03-01"
 *   money   -> decimal, exactly 2 places, no symbols    "5230.29"
 *   percent -> decimal, no "%"                          "4.2"
 *   number  -> decimal                                  "24"
 */
import type { FieldType } from "@lomi/contracts";
import { normalizeForMatch } from "./evidence.ts";

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};
const MONTH_RE =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function isoDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const monthNo = (name: string) =>
  MONTHS[name.toLowerCase().slice(0, name.toLowerCase().startsWith("sept") ? 4 : 3)];

/** Every unambiguous date written in `text`, as ISO strings. Numeric D/M orders are skipped on
 *  purpose: "03/04/2025" is ambiguous, and guessing is exactly what we refuse to do. */
export function findDates(text: string): string[] {
  const found: string[] = [];
  const push = (v: string | null) => v && found.push(v);
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g))
    push(isoDate(+m[1]!, +m[2]!, +m[3]!));
  for (const m of text.matchAll(
    new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"),
  ))
    push(isoDate(+m[3]!, monthNo(m[1]!)!, +m[2]!));
  for (const m of text.matchAll(
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?,?\\s+(\\d{4})\\b`, "gi"),
  ))
    push(isoDate(+m[3]!, monthNo(m[2]!)!, +m[1]!));
  return found;
}

/** Numbers written in `text` ("$5,230.29" -> 5230.29, "twenty-four (24)" -> 24, "4.2%" -> 4.2). */
export function findNumbers(text: string): number[] {
  return [...text.matchAll(/(?<![\d.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)].map((m) =>
    Number(m[0].replaceAll(",", "")),
  );
}

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/**
 * Lenient input -> canonical string, or null if it isn't a valid value of that type.
 * Used for LLM output and for reviewer corrections alike, so "$5,230.29" typed by a reviewer is
 * stored as "5230.29" — the same form the extractor produces.
 */
export function canonicalize(type: FieldType, input: string): string | null {
  const s = input.replace(/\s+/g, " ").trim();
  if (s === "") return null;
  switch (type) {
    case "string":
      return s;
    case "date": {
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (iso) return isoDate(+iso[1]!, +iso[2]!, +iso[3]!);
      const all = findDates(s);
      return all.length === 1 ? all[0]! : null;
    }
    case "money": {
      const n = s
        .replace(/^(?:US\$|USD|\$)\s?/i, "")
        .replace(/\s?(?:USD)$/i, "")
        .replaceAll(",", "");
      if (!DECIMAL.test(n) || /\.\d{3,}$/.test(n)) return null;
      return Number(n).toFixed(2);
    }
    case "percent": {
      const n = s.replace(/\s?%$/, "").replaceAll(",", "");
      return DECIMAL.test(n) ? String(Number(n)) : null;
    }
    case "number": {
      const n = s.replaceAll(",", "");
      return DECIMAL.test(n) ? String(Number(n)) : null;
    }
  }
}

/**
 * Does the quoted evidence actually support the value? Catches the LLM quoting a real line but
 * reporting a different value (e.g. quoting the subtotal line for total_amount).
 */
export function valueMatchesEvidence(
  type: FieldType,
  canonicalValue: string,
  evidence: string,
): boolean {
  switch (type) {
    case "string":
      return normalizeForMatch(evidence)
        .toLowerCase()
        .includes(normalizeForMatch(canonicalValue).toLowerCase());
    case "date":
      return findDates(evidence).includes(canonicalValue);
    case "money":
    case "percent":
    case "number": {
      const want = Number(canonicalValue);
      return findNumbers(evidence).some((n) => n === want);
    }
  }
}
