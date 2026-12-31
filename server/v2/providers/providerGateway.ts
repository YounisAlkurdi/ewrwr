import { type ContentHashCache, buildCacheKey } from "../cache/contentHashCache";
import { type PanelRecord, type ProjectSnapshot, assertSafeMediaUrl } from "../domain/entities";
import { InvariantViolationError, ValidationError } from "../domain/errors";
import { type PanelGateReport, evaluatePanelGate } from "../qa/continuityGate";
import type { CostLedger } from "./costLedger";
import {
  type ImageProvider,
  type TextProvider,
  estimateTextCostUsd,
  estimateTokensRough,
  isRetryableProviderError,
  roundUsd,
} from "./providerTypes";

export interface GatewayTextResult {
  text: string;
  cacheKey: string;
  providerId: string;
  model: string;
  source: "cache" | "coalesced" | "computed";
  costUsd: number;
  savedUsd: number;
}

export interface GatewayImageResult {
  imageUrl: string;
  cacheKey: string;
  providerId: string;
  model: string;
  source: "cache" | "coalesced" | "computed";
  costUsd: number;
  savedUsd: number;
  gate: PanelGateReport;
}

/**
 * Unified, cost-disciplined gateway orchestrating:
 *   1. Phase 3 Pre-Generation Continuity Gate (blocks broken panels at $0)
 *   2. Phase 2 ContentHashCache + Single-Flight Coalescing ($0 cache hits)
 *   3. Hard per-project USD Budget Cap (no surprise bills)
 *   4. Primary -> Fallback failover strictly on retryable errors (fail fast on policy/input errors)
 *   5. Safe output validation before caching or charging
 */
export class ProviderGateway {
  private readonly cache: ContentHashCache;
  private readonly ledger: CostLedger;
  private readonly textProviders: TextProvider[];
  private readonly imageProviders: ImageProvider[];

  constructor(deps: {
    cache: ContentHashCache;
    ledger: CostLedger;
    textProviders?: TextProvider[];
    imageProviders?: ImageProvider[];
  }) {
    this.cache = deps.cache;
    this.ledger = deps.ledger;
    this.textProviders = deps.textProviders ?? [];
    this.imageProviders = deps.imageProviders ?? [];
  }

  async generateText(input: {
    projectId: string;
    chapterId?: string | null;
    prompt: string;
    system?: string;
    maxOutputTokens?: number;
    signal?: AbortSignal;
  }): Promise<GatewayTextResult> {
    if (this.textProviders.length === 0) {
      throw new InvariantViolationError("لا يوجد أي مزوّد نصوص (TextProvider) مهيأ.");
    }
    const cleanPrompt = input.prompt.trim();
    if (!cleanPrompt) {
      throw new ValidationError("الطلب النصي (prompt) لا يمكن أن يكون فارغاً.");
    }
    const primary = this.textProviders[0];
    const maxOut = input.maxOutputTokens ?? 512;
    const estInputTokens = estimateTokensRough(`${input.system ?? ""}\n${cleanPrompt}`);
    const estCost = estimateTextCostUsd(primary, estInputTokens, maxOut);

    const cacheKey = buildCacheKey({
      kind: "text-gen",
      model: this.textProviders.map((p) => `${p.id}:${p.model}`).join(">"),
      version: 1,
      prompt: cleanPrompt,
      params: { system: input.system ?? "", maxOut },
    });

    const result = await this.cache.getOrCompute(cacheKey, "text-gen", async () => {
      this.ledger.assertWithinBudget(input.projectId, estCost, {
        chapterId: input.chapterId,
        kind: "text",
        providerId: primary.id,
        model: primary.model,
        cacheKey,
      });

      let lastErr: unknown = null;
      for (const provider of this.textProviders) {
        try {
          const resp = await provider.generateText({
            prompt: cleanPrompt,
            system: input.system,
            maxOutputTokens: maxOut,
            signal: input.signal,
          });
          if (typeof resp.text !== "string" || !resp.text.trim()) {
            throw new ValidationError(`أعاد المزوّد "${provider.id}" نصاً فارغاً.`);
          }
          const actualCost = estimateTextCostUsd(provider, resp.inputTokens, resp.outputTokens);
          this.ledger.record({
            projectId: input.projectId,
            chapterId: input.chapterId,
            kind: "text",
            providerId: provider.id,
            model: provider.model,
            cacheKey,
            status: "charged",
            inputTokens: resp.inputTokens,
            outputTokens: resp.outputTokens,
            costUsd: actualCost,
            savedUsd: 0,
          });
          return {
            payload: {
              text: resp.text,
              providerId: provider.id,
              model: provider.model,
              costUsd: actualCost,
            },
          };
        } catch (err) {
          lastErr = err;
          this.ledger.record({
            projectId: input.projectId,
            chapterId: input.chapterId,
            kind: "text",
            providerId: provider.id,
            model: provider.model,
            cacheKey,
            status: "failed",
            note: err instanceof Error ? err.message : String(err),
          });
          if (!isRetryableProviderError(err)) {
            throw err;
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("فشلت كل مزوّدات النصوص.");
    });

    const p = result.entry.payload;
    const chargedCost = result.source === "computed" ? roundUsd(Number(p.costUsd ?? 0)) : 0;
    const savedUsd = result.source === "computed" ? 0 : roundUsd(Number(p.costUsd ?? estCost));

    if (result.source !== "computed") {
      this.ledger.record({
        projectId: input.projectId,
        chapterId: input.chapterId,
        kind: "text",
        providerId: String(p.providerId ?? primary.id),
        model: String(p.model ?? primary.model),
        cacheKey,
        status: "cached",
        costUsd: 0,
        savedUsd,
        note: result.source,
      });
    }

    return {
      text: String(p.text ?? ""),
      cacheKey,
      providerId: String(p.providerId ?? primary.id),
      model: String(p.model ?? primary.model),
      source: result.source,
      costUsd: chargedCost,
      savedUsd,
    };
  }

  async generatePanelImage(input: {
    snapshot: ProjectSnapshot;
    panel: PanelRecord;
    maxChars?: number;
    maxRefs?: number;
    signal?: AbortSignal;
  }): Promise<GatewayImageResult> {
    if (this.imageProviders.length === 0) {
      throw new InvariantViolationError("لا يوجد أي مزوّد صور (ImageProvider) مهيأ.");
    }
    const primary = this.imageProviders[0];
    const gate = evaluatePanelGate(input.snapshot, input.panel, {
      model: primary.model,
      maxChars: input.maxChars,
      maxRefs: input.maxRefs,
    });

    if (!gate.canGenerate) {
      this.ledger.record({
        projectId: input.snapshot.project.id,
        chapterId: input.panel.chapterId,
        kind: "image",
        providerId: primary.id,
        model: primary.model,
        cacheKey: gate.compiled.cacheKey,
        status: "blocked",
        note: gate.errors.map((e) => e.code).join(","),
      });
      throw new InvariantViolationError(
        `أوقفت بوابة الجودة توليد اللوحة #${input.panel.orderIndex}: ${gate.errors.map((e) => e.message).join(" | ")}`,
        { panelId: input.panel.id, errors: gate.errors },
      );
    }

    const cacheKey = gate.compiled.cacheKey;
    const result = await this.cache.getOrCompute(cacheKey, "panel-image", async () => {
      this.ledger.assertWithinBudget(input.snapshot.project.id, primary.costPerImageUsd, {
        chapterId: input.panel.chapterId,
        kind: "image",
        providerId: primary.id,
        model: primary.model,
        cacheKey,
      });

      let lastErr: unknown = null;
      for (const provider of this.imageProviders) {
        try {
          const resp = await provider.generateImage({
            prompt: gate.compiled.prompt,
            negativePrompt: gate.compiled.negativePrompt,
            referenceUrls: gate.compiled.referenceUrls,
            signal: input.signal,
          });
          const safeUrl = assertSafeMediaUrl(resp.imageUrl, "imageUrl");
          if (!safeUrl) {
            throw new ValidationError(`أعاد المزوّد "${provider.id}" رابط صورة فارغاً.`);
          }
          const actualCost = roundUsd(provider.costPerImageUsd);
          this.ledger.record({
            projectId: input.snapshot.project.id,
            chapterId: input.panel.chapterId,
            kind: "image",
            providerId: provider.id,
            model: provider.model,
            cacheKey,
            status: "charged",
            costUsd: actualCost,
            savedUsd: 0,
          });
          return {
            mediaUrl: safeUrl,
            payload: {
              providerId: provider.id,
              model: provider.model,
              costUsd: actualCost,
              naturalWidth: resp.naturalWidth ?? null,
              naturalHeight: resp.naturalHeight ?? null,
            },
          };
        } catch (err) {
          lastErr = err;
          this.ledger.record({
            projectId: input.snapshot.project.id,
            chapterId: input.panel.chapterId,
            kind: "image",
            providerId: provider.id,
            model: provider.model,
            cacheKey,
            status: "failed",
            note: err instanceof Error ? err.message : String(err),
          });
          if (!isRetryableProviderError(err)) {
            throw err;
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("فشلت كل مزوّدات الصور.");
    });

    const p = result.entry.payload;
    const chargedCost = result.source === "computed" ? roundUsd(Number(p.costUsd ?? 0)) : 0;
    const savedUsd = result.source === "computed" ? 0 : roundUsd(Number(p.costUsd ?? primary.costPerImageUsd));

    if (result.source !== "computed") {
      this.ledger.record({
        projectId: input.snapshot.project.id,
        chapterId: input.panel.chapterId,
        kind: "image",
        providerId: String(p.providerId ?? primary.id),
        model: String(p.model ?? primary.model),
        cacheKey,
        status: "cached",
        costUsd: 0,
        savedUsd,
        note: result.source,
      });
    }

    return {
      imageUrl: result.entry.mediaUrl ?? "",
      cacheKey,
      providerId: String(p.providerId ?? primary.id),
      model: String(p.model ?? primary.model),
      source: result.source,
      costUsd: chargedCost,
      savedUsd,
      gate,
    };
  }
}
