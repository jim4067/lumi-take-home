import { describe, expect, it } from "vitest";
import { reviewedInvoiceV2, summary } from "../test/fixtures";
import { documentRefetchInterval, documentsRefetchInterval } from "./queries";

describe("polling", () => {
  it("polls only while a list contains active versions", () => {
    expect(
      documentsRefetchInterval({
        state: { data: [summary("done", "extracted"), summary("failed", "failed")] },
      }),
    ).toBe(false);
    expect(documentsRefetchInterval({ state: { data: [summary("active", "queued")] } })).toBe(1500);
  });

  it("stops detail polling for completed versions", () => {
    expect(documentRefetchInterval({ state: { data: undefined } })).toBe(false);
    expect(documentRefetchInterval({ state: { data: reviewedInvoiceV2() } })).toBe(false);
  });
});
