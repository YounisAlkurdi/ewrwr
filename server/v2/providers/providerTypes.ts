import { DomainError } from "../domain/errors";

export interface TextGenerationRequest {
  prompt: string;
  system?: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface TextGenerationResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface TextProvider {
  readonly id: string;
  readonly model: string;
  readonly costPer1kInputUsd: number;
  readonly costPer1kOutputUsd: number;
  generateText(req: TextGenerationRequest): Promise<TextGenerationResponse>;
}

export interface ImageGenerationRequest {
  prompt: string;
  negativePrompt: string;
  referenceUrls: string[];
  signal?: AbortSignal;
}

export interface ImageGenerationResponse {
  imageUrl: string;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface ImageProvider {
  readonly id: string;
  readonly model: string;
  readonly costPerImageUsd: number;
  generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResponse>;
}

export class ProviderError extends DomainError {
  readonly retryable: boolean;
  readonly providerId: string;

  constructor(
    message: string,
    opts: { code: string; providerId: string; retryable: boolean; status?: number },
  ) {
    super(message, opts.code, opts.status ?? (opts.retryable ? 503 : 422), {
      providerId: opts.providerId,
      retryable: opts.retryable,
    });
    this.retryable = opts.retryable;
    this.providerId = opts.providerId;
  }
}

export function roundUsd(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount * 1_000_000) / 1_000_000;
}

export function estimateTextCostUsd(
  provider: Pick<TextProvider, "costPer1kInputUsd" | "costPer1kOutputUsd">,
  inputTokens: number,
  outputTokens: number,
): number {
  const safeIn = Math.max(0, inputTokens);
  const safeOut = Math.max(0, outputTokens);
  return roundUsd(
    (safeIn / 1000) * Math.max(0, provider.costPer1kInputUsd) +
      (safeOut / 1000) * Math.max(0, provider.costPer1kOutputUsd),
  );
}

export function estimateTokensRough(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export function isRetryableProviderError(err: unknown): boolean {
  if (err instanceof ProviderError) return err.retryable;
  if (err instanceof DomainError) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("503") ||
    msg.includes("502") ||
    msg.includes("econnreset")
  );
}
