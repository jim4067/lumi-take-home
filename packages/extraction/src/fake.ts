import type { DocType } from "@lomi/contracts";
import type { LlmField } from "@lomi/domain";
import type {
  ExtractionRequest,
  ExtractionResult,
  LlmExtractor,
  PromptRecord,
} from "./extractor.ts";
import { buildPrompt } from "./prompt.ts";

export type FakeResponse = { fields: LlmField[] } | { fail: string; retryable?: boolean };

/**
 * Deterministic extractor for tests and offline demos. `respond` decides per call, so tests can
 * script sequences like "fail transiently, then succeed" or block until released (crash tests).
 */
export class FakeExtractor implements LlmExtractor {
  readonly model: string;
  calls: ExtractionRequest[] = [];
  private readonly respond: (
    req: ExtractionRequest,
    call: number,
  ) => FakeResponse | Promise<FakeResponse>;

  constructor(
    respond: (req: ExtractionRequest, call: number) => FakeResponse | Promise<FakeResponse>,
    model = "fake-model",
  ) {
    this.respond = respond;
    this.model = model;
  }

  promptHash(docType: DocType): string {
    return buildPrompt(docType, "").promptHash;
  }

  async extract(req: ExtractionRequest): Promise<ExtractionResult> {
    this.calls.push(req);
    const built = buildPrompt(req.docType, req.text);
    const prompt: PromptRecord = {
      model: this.model,
      system: built.system,
      user: built.user,
      promptHash: built.promptHash,
      params: {},
    };
    const r = await this.respond(req, this.calls.length);
    if ("fail" in r) {
      return {
        status: "failed",
        retryable: r.retryable ?? false,
        error: r.fail,
        prompt,
        rawResponse: { fake: true, error: r.fail },
      };
    }
    return {
      status: "succeeded",
      fields: r.fields,
      prompt,
      rawResponse: { fake: true, fields: r.fields },
      servedBy: this.model,
    };
  }
}
