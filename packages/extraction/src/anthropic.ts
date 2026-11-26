import Anthropic, {
  APIConnectionError,
  APIError,
  AuthenticationError,
  InternalServerError,
  RateLimitError,
} from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { DocType } from "@lomi/contracts";
import type {
  ExtractionRequest,
  ExtractionResult,
  LlmExtractor,
  PromptRecord,
} from "./extractor.ts";
import { buildPrompt, outputSchemaFor } from "./prompt.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** The slice of the SDK we use, so tests can inject a stub without network access. */
export interface MessagesParseClient {
  beta: { messages: { parse: Anthropic["beta"]["messages"]["parse"] } };
}

export interface AnthropicExtractorOptions {
  apiKey?: string | undefined;
  model?: string | undefined;
  /** Per-request timeout. The worker's lease (60 s, heartbeated) is what bounds a stuck call. */
  timeoutMs?: number;
  client?: MessagesParseClient;
}

/**
 * Claude via structured outputs. Design choices:
 * - effort "low": one-page extraction is not a reasoning problem; verbatim copying is what matters.
 * - maxRetries 0: retry policy lives in Postgres (attempt counter + backoff), so a Redis flush or a
 *   worker restart can't lose it, and a single call never outlives its lease silently.
 * - fallbacks "default": if the model declines on a policy check, the API re-runs the request on a
 *   fallback model inside the same call; if that also declines we record a permanent failure.
 */
export class AnthropicExtractor implements LlmExtractor {
  readonly model: string;
  private readonly client: MessagesParseClient | null;
  private readonly timeoutMs: number;

  constructor(opts: AnthropicExtractorOptions = {}) {
    this.model = opts.model || DEFAULT_MODEL;
    this.timeoutMs = opts.timeoutMs ?? 45_000;
    const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
    this.client = opts.client ?? (apiKey ? new Anthropic({ apiKey, maxRetries: 0 }) : null);
  }

  promptHash(docType: DocType): string {
    return buildPrompt(docType, "").promptHash;
  }

  async extract({ docType, text }: ExtractionRequest): Promise<ExtractionResult> {
    const built = buildPrompt(docType, text);
    const params = {
      max_tokens: 4096,
      effort: "low",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    } as const;
    const prompt: PromptRecord = {
      model: this.model,
      system: built.system,
      user: built.user,
      promptHash: built.promptHash,
      params,
    };

    if (!this.client) {
      return {
        status: "failed",
        retryable: false,
        error: "ANTHROPIC_API_KEY is not set",
        prompt,
        rawResponse: null,
      };
    }

    try {
      const res = await this.client.beta.messages.parse(
        {
          model: this.model,
          max_tokens: params.max_tokens,
          betas: [...params.betas],
          fallbacks: params.fallbacks,
          system: built.system,
          messages: [{ role: "user", content: built.user }],
          output_config: {
            effort: params.effort,
            format: betaZodOutputFormat(outputSchemaFor(docType)),
          },
        },
        { timeout: this.timeoutMs },
      );

      // Always check why generation stopped before trusting the content.
      if (res.stop_reason === "refusal") {
        const why = res.stop_details?.category ? ` (${res.stop_details.category})` : "";
        return {
          status: "failed",
          retryable: false,
          error: `Model declined to extract${why}`,
          prompt,
          rawResponse: res,
        };
      }
      if (res.stop_reason === "max_tokens") {
        return {
          status: "failed",
          retryable: false,
          error: "Model output was truncated (max_tokens)",
          prompt,
          rawResponse: res,
        };
      }
      if (!res.parsed_output) {
        return {
          status: "failed",
          retryable: false,
          error: "Model output did not match the schema",
          prompt,
          rawResponse: res,
        };
      }
      return {
        status: "succeeded",
        fields: res.parsed_output.fields,
        prompt,
        rawResponse: res,
        servedBy: res.model,
      };
    } catch (err) {
      return { status: "failed", ...classify(err), prompt, rawResponse: errorBody(err) };
    }
  }
}

/** Transient errors are worth another attempt; everything else would fail the same way again. */
export function classify(err: unknown): { retryable: boolean; error: string } {
  // APIConnectionError (incl. timeouts) subclasses APIError in the TS SDK: check it first.
  if (err instanceof APIConnectionError)
    return { retryable: true, error: `LLM unreachable: ${err.message}` };
  if (err instanceof RateLimitError) return { retryable: true, error: "LLM rate limited (429)" };
  if (err instanceof InternalServerError) {
    return { retryable: true, error: `LLM provider error (${err.status ?? "5xx"})` };
  }
  if (err instanceof AuthenticationError)
    return { retryable: false, error: "LLM authentication failed: check ANTHROPIC_API_KEY" };
  if (err instanceof APIError) {
    return {
      retryable: false,
      error: `LLM request rejected (${err.status ?? "?"}): ${err.message}`,
    };
  }
  // Includes zod parse errors from the SDK helper: the response arrived but didn't fit the schema.
  return {
    retryable: false,
    error: `Extraction error: ${err instanceof Error ? err.message : String(err)}`,
  };
}

function errorBody(err: unknown): unknown {
  if (err instanceof APIError) return { status: err.status ?? null, error: err.error ?? null };
  return { error: err instanceof Error ? err.message : String(err) };
}
