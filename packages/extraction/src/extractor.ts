import type { DocType } from "@lomi/contracts";
import type { LlmField } from "@lomi/domain";

export interface ExtractionRequest {
  docType: DocType;
  text: string;
}

/** What gets stored on extraction_runs.prompt, so every run is reproducible and debuggable. */
export interface PromptRecord {
  model: string;
  system: string;
  user: string;
  promptHash: string;
  params: Record<string, unknown>;
}

/**
 * Failure is a value, not an exception: the worker turns this straight into a stored run and a
 * version status. `retryable` = transient (rate limit, 5xx, network/timeout) vs. permanent
 * (bad key, refusal, truncated or unparseable output).
 */
export type ExtractionResult =
  | {
      status: "succeeded";
      fields: LlmField[];
      prompt: PromptRecord;
      rawResponse: unknown;
      servedBy: string;
    }
  | {
      status: "failed";
      retryable: boolean;
      error: string;
      prompt: PromptRecord;
      rawResponse: unknown | null;
    };

export interface LlmExtractor {
  /** Requested model id; part of the LLM cache key. */
  readonly model: string;
  promptHash(docType: DocType): string;
  extract(req: ExtractionRequest): Promise<ExtractionResult>;
}
