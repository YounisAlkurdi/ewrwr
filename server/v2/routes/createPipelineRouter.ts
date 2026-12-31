import express, { type NextFunction, type Request, type Response, type Router } from "express";
import type { ContentHashCache } from "../cache/contentHashCache";
import { DomainError, ValidationError } from "../domain/errors";
import type { JobRunner } from "../pipeline/jobRunner";
import { assertPipelineStage } from "../pipeline/stateMachine";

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
 * Thin Express router exposing Phase 2 pipeline status, surgical invalidation,
 * crash recovery, and content-hash cache telemetry.
 */
export function createPipelineRouter(runner: JobRunner, cache: ContentHashCache): Router {
  const router = express.Router();
  router.use(express.json({ limit: "1mb" }));

  router.get(
    "/projects/:projectId/chapters/:chapterId/pipeline",
    wrap((req, res) => {
      const status = runner.getChapterPipelineStatus(
        asParam(req, "projectId"),
        asParam(req, "chapterId"),
      );
      res.json({ pipeline: status });
    }),
  );

  router.post(
    "/projects/:projectId/chapters/:chapterId/pipeline/invalidate",
    wrap((req, res) => {
      if (!req.body || typeof req.body !== "object") {
        throw new ValidationError("محتوى الطلب غير صالح.");
      }
      const stage = assertPipelineStage((req.body as Record<string, unknown>).stage);
      const invalidatedStages = runner.invalidateStage(
        asParam(req, "projectId"),
        asParam(req, "chapterId"),
        stage,
      );
      res.json({
        invalidatedStages,
        pipeline: runner.getChapterPipelineStatus(
          asParam(req, "projectId"),
          asParam(req, "chapterId"),
        ),
      });
    }),
  );

  router.post(
    "/projects/:projectId/chapters/:chapterId/pipeline/recover",
    wrap((req, res) => {
      const recovered = runner.recoverStuckJobs(asParam(req, "projectId"), 0);
      res.json({
        recoveredCount: recovered.length,
        recovered,
        pipeline: runner.getChapterPipelineStatus(
          asParam(req, "projectId"),
          asParam(req, "chapterId"),
        ),
      });
    }),
  );

  router.post(
    "/projects/:projectId/chapters/:chapterId/pipeline/record",
    wrap((req, res) => {
      if (!req.body || typeof req.body !== "object") {
        throw new ValidationError("محتوى الطلب غير صالح.");
      }
      const b = req.body as Record<string, unknown>;
      const stage = assertPipelineStage(b.stage);
      const status = String(b.status ?? "").trim() as
        | "pending"
        | "running"
        | "succeeded"
        | "failed"
        | "skipped"
        | "cancelled";
      const job = runner.recordExternalStageStatus({
        projectId: asParam(req, "projectId"),
        chapterId: asParam(req, "chapterId"),
        stage,
        status,
        inputHash: typeof b.inputHash === "string" ? b.inputHash : undefined,
        errorCode: typeof b.errorCode === "string" ? b.errorCode : b.errorCode === null ? null : undefined,
        errorMessage:
          typeof b.errorMessage === "string"
            ? b.errorMessage
            : b.errorMessage === null
              ? null
              : undefined,
      });
      res.json({
        ok: true,
        job,
        pipeline: runner.getChapterPipelineStatus(
          asParam(req, "projectId"),
          asParam(req, "chapterId"),
        ),
      });
    }),
  );

  router.get(
    "/cache/stats",
    wrap((_req, res) => {
      res.json({ stats: cache.stats() });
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
    console.error("[v2 pipeline router error]", message);
    res.status(500).json({ error: "خطأ داخلي في الخادم.", code: "INTERNAL_ERROR" });
  });

  return router;
}
