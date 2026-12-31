import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { DomainError, ValidationError } from "../domain/errors";
import type { CostLedger } from "../providers/costLedger";

function asParam(req: Request, key: string): string {
  const v = req.params[key];
  return typeof v === "string" ? v : "";
}

function wrap(handler: (req: Request, res: Response) => void) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      handler(req, res);
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Thin Express router exposing Phase 4 per-project budget caps and cost/savings ledger.
 */
export function createCostRouter(ledger: CostLedger): Router {
  const router = express.Router();
  router.use(express.json({ limit: "256kb" }));

  router.get(
    "/projects/:projectId/budget",
    wrap((req, res) => {
      res.json({ budget: ledger.getProjectSpendSummary(asParam(req, "projectId")) });
    }),
  );

  router.put(
    "/projects/:projectId/budget",
    wrap((req, res) => {
      if (!req.body || typeof req.body !== "object") {
        throw new ValidationError("محتوى الطلب غير صالح.");
      }
      const maxUsd = (req.body as Record<string, unknown>).maxUsd;
      const saved = ledger.setBudget(asParam(req, "projectId"), maxUsd as number);
      res.json({
        saved,
        budget: ledger.getProjectSpendSummary(asParam(req, "projectId")),
      });
    }),
  );

  router.get(
    "/projects/:projectId/ledger",
    wrap((req, res) => {
      const limit = Number(req.query.limit ?? 50);
      res.json({
        entries: ledger.getEntries(asParam(req, "projectId"), Number.isFinite(limit) ? limit : 50),
      });
    }),
  );

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        details: err.details ?? null,
      });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error("[v2 cost router error]", message);
    res.status(500).json({ error: "خطأ داخلي في الخادم.", code: "INTERNAL_ERROR" });
  });

  return router;
}
