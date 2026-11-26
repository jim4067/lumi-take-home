import { describe, expect, it } from "vitest";
import { valueWithSpan } from "../test/fixtures";
import { splitTextByEvidence } from "./highlights";

describe("evidence splitting", () => {
  it("splits overlapping and adjacent spans without dropping text", () => {
    const segments = splitTextByEvidence("abcdefgh", [
      valueWithSpan("a", 1, 4),
      valueWithSpan("b", 3, 5),
      valueWithSpan("c", 5, 6),
    ]);
    expect(segments.map(({ text, valueIds }) => ({ text, valueIds }))).toEqual([
      { text: "a", valueIds: [] },
      { text: "bc", valueIds: ["a"] },
      { text: "d", valueIds: ["a", "b"] },
      { text: "e", valueIds: ["b"] },
      { text: "f", valueIds: ["c"] },
      { text: "gh", valueIds: [] },
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe("abcdefgh");
  });

  it("handles adjacent spans and clips an end offset at the text boundary", () => {
    const segments = splitTextByEvidence("abcd", [
      valueWithSpan("a", 0, 2),
      valueWithSpan("b", 2, 20),
    ]);
    expect(segments).toEqual([
      { text: "ab", start: 0, end: 2, valueIds: ["a"] },
      { text: "cd", start: 2, end: 4, valueIds: ["b"] },
    ]);
  });
});
