import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { DomainError, NotFoundError } from "../domain/errors";
import { auditChapterContinuity, evaluatePanelGate } from "../qa/continuityGate";
import type { StudioRepository } from "../repositories/studioRepository";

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
 * Thin Express router exposing Phase 3 zero-cost prompt compilation
 * and chapter preflight continuity checks.
 */
export function createPreflightRouter(repo: StudioRepository): Router {
  const router = express.Router();

  router.get(
    "/projects/:projectId/chapters/:chapterId/preflight",
    wrap((req, res) => {
      const snapshot = repo.getProjectSnapshot(asParam(req, "projectId"));
      const maxChars = Number(req.query.maxChars ?? 1350);
      const report = auditChapterContinuity(snapshot, asParam(req, "chapterId"), {
        maxChars: Number.isFinite(maxChars) ? maxChars : 1350,
      });
      res.json({ preflight: report });
    }),
  );

  router.get(
    "/projects/:projectId/panels/:panelId/compile-prompt",
    wrap((req, res) => {
      const snapshot = repo.getProjectSnapshot(asParam(req, "projectId"));
      const panelId = asParam(req, "panelId");
      const panel = snapshot.chapters.flatMap((c) => c.panels).find((p) => p.id === panelId);
      if (!panel) {
        throw new NotFoundError("اللوحة غير موجودة في المشروع.", { panelId });
      }
      const maxChars = Number(req.query.maxChars ?? 1350);
      const gate = evaluatePanelGate(snapshot, panel, {
        maxChars: Number.isFinite(maxChars) ? maxChars : 1350,
      });
      res.json({ gate });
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
    console.error("[v2 preflight router error]", message);
    res.status(500).json({ error: "خطأ داخلي في الخادم.", code: "INTERNAL_ERROR" });
  });

  return router;
}
