import { APIConnectionError, APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { AnthropicExtractor, type MessagesParseClient } from "../src/anthropic.ts";

const req = { docType: "invoice" as const, text: "Invoice Number: INV-1" };
const fields = [
  {
    field: "invoice_number",
    value: "INV-1",
    evidence: "Invoice Number: INV-1",
    not_found_reason: null,
  },
];

function stub(impl: () => unknown) {
  const parse = vi.fn(async () => impl());
  return { parse, client: { beta: { messages: { parse } } } as unknown as MessagesParseClient };
}
const message = (over: Record<string, unknown>) => ({
  model: "claude-opus-5-5",
  stop_reason: "end_turn",
  stop_details: null,
  parsed_output: { fields },
  content: [],
  ...over,
});

describe("AnthropicExtractor", () => {
  it("sends structured-output params and returns parsed fields", async () => {
    const { parse, client } = stub(() => message({}));
    const r = await new AnthropicExtractor({ client }).extract(req);
    expect(r).toMatchObject({ status: "succeeded", fields, servedBy: "claude-opus-5-5" });
    const [params] = parse.mock.calls[0] as unknown as [
      { model: string; fallbacks: unknown; output_config: { effort: string; format: unknown } },
    ];
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.output_config.effort).toBe("low");
    expect(params.output_config.format).toBeDefined();
    expect(params.fallbacks).toBe("default");
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("thinking");
  });

  it("records which model actually served the request (fallback)", async () => {
    const { client } = stub(() => message({ model: "claude-opus-5" }));
    expect(await new AnthropicExtractor({ client }).extract(req)).toMatchObject({
      servedBy: "claude-opus-5",
    });
  });

  it.each([
    [
      "refusal",
      message({ stop_reason: "refusal", stop_details: { category: "cyber" } }),
      /declined.*cyber/,
    ],
    ["truncation", message({ stop_reason: "max_tokens" }), /truncated/],
    ["unparseable output", message({ parsed_output: null }), /did not match the schema/],
  ])("%s is a permanent, recorded failure", async (_n, res, msg) => {
    const { client } = stub(() => res);
    const r = await new AnthropicExtractor({ client }).extract(req);
    expect(r).toMatchObject({ status: "failed", retryable: false });
    expect(r.status === "failed" && r.error).toMatch(msg);
    expect(r.rawResponse).toBe(res); // kept for debugging
  });

  const h = new Headers();
  it.each([
    ["429", APIError.generate(429, { error: { type: "rate_limit_error" } }, "slow down", h), true],
    [
      "529 overloaded",
      APIError.generate(529, { error: { type: "overloaded_error" } }, "busy", h),
      true,
    ],
    ["network", new APIConnectionError({ message: "ECONNRESET" }), true],
    ["timeout", new APIConnectionTimeoutError(), true],
    [
      "401",
      APIError.generate(401, { error: { type: "authentication_error" } }, "bad key", h),
      false,
    ],
    ["400", APIError.generate(400, { error: { type: "invalid_request_error" } }, "bad", h), false],
    ["unknown", new Error("boom"), false],
  ])("%s -> retryable=%s", async (_n, err, retryable) => {
    const { client } = stub(() => {
      throw err;
    });
    const r = await new AnthropicExtractor({ client }).extract(req);
    expect(r).toMatchObject({ status: "failed", retryable });
  });

  it("missing API key is a visible permanent failure, not a crash", async () => {
    const r = await new AnthropicExtractor({ apiKey: "" }).extract(req);
    expect(r).toMatchObject({
      status: "failed",
      retryable: false,
      error: "ANTHROPIC_API_KEY is not set",
    });
    expect(r.prompt.user).toContain("INV-1"); // prompt is still recorded
  });
});
