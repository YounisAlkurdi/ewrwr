import express, { type NextFunction, type Request, type Response, type Router } from "express";
import type { ContentHashCache } from "../cache/contentHashCache";
import { assertSafeMediaUrl } from "../domain/entities";
import { DomainError, ValidationError } from "../domain/errors";
import type { CostLedger, LedgerStatus } from "../providers/costLedger";
import { roundUsd } from "../providers/providerTypes";
import { auditChapterContinuity } from "../qa/continuityGate";
import type { StudioRepository } from "../repositories/studioRepository";

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

/**
 * Thin Express router bridging workflowRunner generation nodes directly to:
 * - Phase 3 preflight continuity gate & minimal prompt compiler
 * - Phase 2 ContentHashCache ($0 instant reuse)
 * - Phase 4 CostLedger hard budget cap
 */
export function createGenerationGuardRouter(
  repo: StudioRepository,
  cache: ContentHashCache,
  ledger: CostLedger,
): Router {
  const router = express.Router();
  router.use(express.json({ limit: "512kb" }));

  // Zero-cost pre-generation check for a batch of panels
  router.post("/generation/check", (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = asObj(req.body);
      const projectId = asStr(b.projectId).trim();
      const chapterId = asStr(b.chapterId).trim();
      if (!projectId || !chapterId) {
        throw new ValidationError("معرّفا المشروع والفصل مطلوبان للفحص المسبق.");
      }

      if (repo.getRowState("projects", projectId) !== "live") {
        res.json({
          ok: true,
          skipped: true,
          reason: "PROJECT_NOT_IN_V2",
          budgetBlocked: false,
          budgetMessage: null,
          cachedPanels: [],
          blockedPanels: [],
          readyPanelIds: [],
          compiledByPanelId: {},
          estimatedTotalUsd: 0,
        });
        return;
      }

      const maxChars =
        typeof b.maxChars === "number" && Number.isFinite(b.maxChars) ? Math.max(200, Math.min(2000, b.maxChars)) : 900;
      const estimatedCostPerPanelUsd =
        typeof b.estimatedCostPerPanelUsd === "number" &&
        Number.isFinite(b.estimatedCostPerPanelUsd) &&
        b.estimatedCostPerPanelUsd >= 0
          ? b.estimatedCostPerPanelUsd
          : 0.04;
      const requestedIds = Array.isArray(b.panelIds)
        ? new Set(b.panelIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))
        : null;

      const snapshot = repo.getProjectSnapshot(projectId);
      const report = auditChapterContinuity(snapshot, chapterId, { maxChars });
      const targetPanels = requestedIds
        ? report.panels.filter((pn) => requestedIds.has(pn.panelId))
        : report.panels;

      const cachedPanels: Array<{ panelId: string; cacheKey: string; mediaUrl: string }> = [];
      const blockedPanels: Array<{ panelId: string; orderIndex: number; score: number; errors: string[] }> = [];
      const readyUncachedPanelIds: string[] = [];
      const compiledByPanelId: Record<
        string,
        { prompt: string; referenceUrls: string[]; cacheKey: string; estimatedTokens: number }
      > = {};

      for (const pn of targetPanels) {
        compiledByPanelId[pn.panelId] = {
          prompt: pn.compiled.prompt,
          referenceUrls: pn.compiled.referenceUrls,
          cacheKey: pn.compiled.cacheKey,
          estimatedTokens: pn.compiled.estimatedTokens,
        };

        // 1. Check $0 SQLite cache first (serves even if budget is exhausted!)
        const cached = cache.get(pn.compiled.cacheKey);
        if (cached?.mediaUrl) {
          cachedPanels.push({
            panelId: pn.panelId,
            cacheKey: pn.compiled.cacheKey,
            mediaUrl: cached.mediaUrl,
          });
          continue;
        }

        // 2. Hard continuity gate blocks broken panels at $0 before spending
        if (!pn.canGenerate) {
          blockedPanels.push({
            panelId: pn.panelId,
            orderIndex: pn.orderIndex,
            score: pn.score,
            errors: pn.errors.map((e) => e.message),
          });
          ledger.record({
            projectId,
            chapterId,
            kind: "image",
            providerId: "v2-preflight-gate",
            model: "continuity-gate",
            cacheKey: pn.compiled.cacheKey,
            status: "blocked",
            costUsd: 0,
            savedUsd: estimatedCostPerPanelUsd,
            note: `حُجبت اللوحة #${pn.orderIndex} قبل الصرف: ${pn.errors[0]?.code ?? "GATE_ERROR"}`,
          });
          continue;
        }

        readyUncachedPanelIds.push(pn.panelId);
      }

      // 3. Enforce hard project budget cap on uncached ready panels
      const estimatedTotalUsd = roundUsd(readyUncachedPanelIds.length * estimatedCostPerPanelUsd);
      const budget = ledger.getProjectSpendSummary(projectId);
      let budgetBlocked = false;
      let budgetMessage: string | null = null;

      if (
        budget.maxUsd !== null &&
        readyUncachedPanelIds.length > 0 &&
        roundUsd(budget.spentUsd + estimatedTotalUsd) > budget.maxUsd
      ) {
        budgetBlocked = true;
        budgetMessage = `توقف التوليد لتجاوز سقف ميزانية المشروع: المنفق $${budget.spentUsd.toFixed(4)} + المتوقع $${estimatedTotalUsd.toFixed(4)} يتجاوز السقف $${budget.maxUsd.toFixed(4)}.`;
        ledger.record({
          projectId,
          chapterId,
          kind: "image",
          providerId: "v2-budget-guard",
          model: "budget-cap",
          cacheKey: `budget:${chapterId}`,
          status: "blocked",
          costUsd: 0,
          savedUsd: 0,
          note: budgetMessage,
        });
      }

      res.json({
        ok: true,
        skipped: false,
        budget,
        budgetBlocked,
        budgetMessage,
        cachedPanels,
        blockedPanels,
        readyPanelIds: budgetBlocked ? [] : readyUncachedPanelIds,
        compiledByPanelId,
        estimatedTotalUsd,
      });
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.status).json({ error: err.message, code: err.code, details: err.details ?? null });
        return;
      }
      next(err);
    }
  });

  // Record generation result into ContentHashCache (only on success) and CostLedger
  router.post("/generation/record", (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = asObj(req.body);
      const projectId = asStr(b.projectId).trim();
      const cacheKey = asStr(b.cacheKey).trim();
      const outcomeRaw = asStr(b.outcome, "charged");
      if (!projectId || !cacheKey) {
        throw new ValidationError("projectId و cacheKey مطلوبان.");
      }
      const allowedStatuses = new Set<LedgerStatus>(["charged", "cached", "failed", "blocked"]);
      if (!allowedStatuses.has(outcomeRaw as LedgerStatus)) {
        throw new ValidationError("قيمة outcome غير صالحة.");
      }
      const outcome = outcomeRaw as LedgerStatus;
      const safeUrl =
        b.mediaUrl !== undefined && b.mediaUrl !== null && String(b.mediaUrl).trim() !== ""
          ? assertSafeMediaUrl(String(b.mediaUrl), "mediaUrl")
          : null;

      // Never cache failures or blocked outcomes
      if (outcome === "charged" && safeUrl) {
        cache.set({
          cacheKey,
          kind: "panel-image",
          payload: {
            panelId: asStr(b.panelId),
            providerId: asStr(b.providerId),
            model: asStr(b.model),
          },
          mediaUrl: safeUrl,
        });
      }

      ledger.record({
        projectId,
        chapterId: asStr(b.chapterId) || null,
        kind: b.kind === "text" ? "text" : "image",
        providerId: asStr(b.providerId, "unknown"),
        model: asStr(b.model, "unknown"),
        cacheKey,
        status: outcome,
        inputTokens: typeof b.inputTokens === "number" ? b.inputTokens : 0,
        outputTokens: typeof b.outputTokens === "number" ? b.outputTokens : 0,
        costUsd: typeof b.costUsd === "number" ? b.costUsd : 0,
        savedUsd: typeof b.savedUsd === "number" ? b.savedUsd : 0,
        note: asStr(b.note),
      });

      res.json({
        ok: true,
        cachedStored: outcome === "charged" && Boolean(safeUrl),
        budget: ledger.getProjectSpendSummary(projectId),
        cacheStats: cache.stats(),
      });
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.status).json({ error: err.message, code: err.code, details: err.details ?? null });
        return;
      }
      next(err);
    }
  });

  // Budget & optional ContentHashCache guard for non-panel assets (refs, poses, QC)
  router.post("/generation/check-budget", (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = asObj(req.body);
      const projectId = asStr(b.projectId).trim();
      const chapterId = asStr(b.chapterId).trim() || null;
      if (!projectId) {
        throw new ValidationError("معرّف المشروع مطلوب لفحص الميزانية.");
      }

      if (repo.getRowState("projects", projectId) !== "live") {
        res.json({
          ok: true,
          skipped: true,
          reason: "PROJECT_NOT_IN_V2",
          budgetBlocked: false,
          budgetMessage: null,
          cachedKeys: {},
          estimatedTotalUsd: 0,
        });
        return;
      }

      const estimatedTotalUsdRaw =
        typeof b.estimatedTotalUsd === "number" && Number.isFinite(b.estimatedTotalUsd) && b.estimatedTotalUsd >= 0
          ? roundUsd(b.estimatedTotalUsd)
          : 0;
      const cacheKeysRaw = Array.isArray(b.cacheKeys)
        ? b.cacheKeys.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        : [];
      const cachedKeys: Record<string, string> = {};
      for (const ck of cacheKeysRaw) {
        const hit = cache.get(ck.trim());
        if (hit?.mediaUrl) cachedKeys[ck.trim()] = hit.mediaUrl;
      }

      const budget = ledger.getProjectSpendSummary(projectId);
      const uncachedEstimate =
        cacheKeysRaw.length > 0 && estimatedTotalUsdRaw > 0
          ? roundUsd(
              estimatedTotalUsdRaw *
                Math.max(0, (cacheKeysRaw.length - Object.keys(cachedKeys).length) / cacheKeysRaw.length),
            )
          : estimatedTotalUsdRaw;

      let budgetBlocked = false;
      let budgetMessage: string | null = null;
      if (
        budget.maxUsd !== null &&
        uncachedEstimate > 0 &&
        roundUsd(budget.spentUsd + uncachedEstimate) > budget.maxUsd
      ) {
        budgetBlocked = true;
        budgetMessage = `توقف التوليد لتجاوز سقف ميزانية المشروع: المنفق $${budget.spentUsd.toFixed(4)} + المتوقع $${uncachedEstimate.toFixed(4)} يتجاوز السقف $${budget.maxUsd.toFixed(4)}.`;
        ledger.record({
          projectId,
          chapterId,
          kind: b.kind === "text" ? "text" : "image",
          providerId: asStr(b.scope, "v2-asset-guard"),
          model: "budget-cap",
          cacheKey: `budget-asset:${asStr(b.scope, "asset")}:${chapterId || "global"}`,
          status: "blocked",
          costUsd: 0,
          savedUsd: 0,
          note: budgetMessage,
        });
      }

      res.json({
        ok: true,
        skipped: false,
        budget,
        budgetBlocked,
        budgetMessage,
        cachedKeys,
        estimatedTotalUsd: uncachedEstimate,
      });
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.status).json({ error: err.message, code: err.code, details: err.details ?? null });
        return;
      }
      next(err);
    }
  });

  return router;
}
