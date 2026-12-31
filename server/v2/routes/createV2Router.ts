import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../domain/errors";
import type { StudioRepository } from "../repositories/studioRepository";

function asBody(req: Request): Record<string, unknown> {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    throw new ValidationError("محتوى الطلب (JSON body) غير صالح.");
  }
  return req.body as Record<string, unknown>;
}

function asVersionParam(req: Request): number {
  const raw = req.query.version ?? (req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>).version : undefined);
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) {
    throw new ValidationError("يجب تمرير رقم الإصدار (version) كعدد صحيح موجب.");
  }
  return num;
}

function asParamId(req: Request, key = "id"): string {
  const val = req.params[key];
  return typeof val === "string" ? val : "";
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
 * Thin Express v2 router over StudioRepository.
 * Maps typed DomainErrors directly to HTTP 400/404/409/422 with zero silent catches.
 */
export function createV2Router(repo: StudioRepository): Router {
  const router = express.Router();
  router.use(express.json({ limit: "2mb" }));

  // Projects
  router.get(
    "/projects",
    wrap((_req, res) => {
      res.json({ projects: repo.listProjects() });
    }),
  );

  router.post(
    "/projects",
    wrap((req, res) => {
      const b = asBody(req);
      const project = repo.createProject({
        id: typeof b.id === "string" ? b.id : undefined,
        title: b.title as string,
        logline: typeof b.logline === "string" ? b.logline : undefined,
        metadata: b.metadata && typeof b.metadata === "object" ? (b.metadata as Record<string, unknown>) : undefined,
      });
      res.status(201).json({ project });
    }),
  );

  router.get(
    "/projects/:id",
    wrap((req, res) => {
      res.json({ project: repo.getProject(asParamId(req)) });
    }),
  );

  router.get(
    "/projects/:id/snapshot",
    wrap((req, res) => {
      res.json({ snapshot: repo.getProjectSnapshot(asParamId(req)) });
    }),
  );

  router.patch(
    "/projects/:id",
    wrap((req, res) => {
      const b = asBody(req);
      const project = repo.updateProject(asParamId(req), {
        version: b.version as number,
        title: b.title as string | undefined,
        logline: b.logline as string | undefined,
        metadata: b.metadata && typeof b.metadata === "object" ? (b.metadata as Record<string, unknown>) : undefined,
      });
      res.json({ project });
    }),
  );

  router.delete(
    "/projects/:id",
    wrap((req, res) => {
      const project = repo.softDeleteProject(asParamId(req), asVersionParam(req));
      res.json({ project });
    }),
  );

  router.get(
    "/projects/:id/audit",
    wrap((req, res) => {
      const limit = Number(req.query.limit ?? 50);
      res.json({ entries: repo.getAuditLog(asParamId(req), Number.isFinite(limit) ? limit : 50) });
    }),
  );

  // Chapters
  router.post(
    "/projects/:id/chapters",
    wrap((req, res) => {
      const b = asBody(req);
      const chapter = repo.createChapter({
        projectId: asParamId(req),
        id: typeof b.id === "string" ? b.id : undefined,
        number: b.number as number,
        title: b.title as string,
        arcName: typeof b.arcName === "string" ? b.arcName : undefined,
        status: b.status as "planning" | "drafting" | "review" | "canon" | undefined,
      });
      res.status(201).json({ chapter });
    }),
  );

  // Environments
  router.post(
    "/projects/:id/environments",
    wrap((req, res) => {
      const b = asBody(req);
      const environment = repo.createEnvironment({
        projectId: asParamId(req),
        id: typeof b.id === "string" ? b.id : undefined,
        name: b.name as string,
        landmarks: typeof b.landmarks === "string" ? b.landmarks : undefined,
        englishDesc: typeof b.englishDesc === "string" ? b.englishDesc : undefined,
        lightingDefault: typeof b.lightingDefault === "string" ? b.lightingDefault : undefined,
        referenceUrl: b.referenceUrl as string | null | undefined,
      });
      res.status(201).json({ environment });
    }),
  );

  router.patch(
    "/environments/:id",
    wrap((req, res) => {
      const b = asBody(req);
      const environment = repo.updateEnvironment(asParamId(req), {
        version: b.version as number,
        name: b.name as string | undefined,
        landmarks: b.landmarks as string | undefined,
        englishDesc: b.englishDesc as string | undefined,
        lightingDefault: b.lightingDefault as string | undefined,
        referenceUrl: b.referenceUrl as string | null | undefined,
        allowClearMedia: Boolean(b.allowClearMedia),
      });
      res.json({ environment });
    }),
  );

  router.delete(
    "/environments/:id",
    wrap((req, res) => {
      const environment = repo.softDeleteEnvironment(asParamId(req), asVersionParam(req));
      res.json({ environment });
    }),
  );

  router.post(
    "/environments/:id/restore",
    wrap((req, res) => {
      const environment = repo.restoreEnvironment(asParamId(req), asVersionParam(req));
      res.json({ environment });
    }),
  );

  // Sub-landmarks
  router.post(
    "/environments/:id/sub-landmarks",
    wrap((req, res) => {
      const b = asBody(req);
      const env = repo.getEnvironment(asParamId(req));
      const subLandmark = repo.createSubLandmark({
        projectId: env.projectId,
        environmentId: env.id,
        id: typeof b.id === "string" ? b.id : undefined,
        name: b.name as string,
        descriptionAr: typeof b.descriptionAr === "string" ? b.descriptionAr : undefined,
        descriptionEn: typeof b.descriptionEn === "string" ? b.descriptionEn : undefined,
        referenceUrl: b.referenceUrl as string | null | undefined,
      });
      res.status(201).json({ subLandmark });
    }),
  );

  router.delete(
    "/sub-landmarks/:id",
    wrap((req, res) => {
      const subLandmark = repo.softDeleteSubLandmark(asParamId(req), asVersionParam(req));
      res.json({ subLandmark });
    }),
  );

  // Props
  router.post(
    "/projects/:id/props",
    wrap((req, res) => {
      const b = asBody(req);
      const propCard = repo.createPropCard({
        projectId: asParamId(req),
        id: typeof b.id === "string" ? b.id : undefined,
        name: b.name as string,
        canonicalDescAr: typeof b.canonicalDescAr === "string" ? b.canonicalDescAr : undefined,
        canonicalDescEn: typeof b.canonicalDescEn === "string" ? b.canonicalDescEn : undefined,
        heroImageUrl: b.heroImageUrl as string | null | undefined,
      });
      res.status(201).json({ propCard });
    }),
  );

  router.delete(
    "/props/:id",
    wrap((req, res) => {
      const propCard = repo.softDeletePropCard(asParamId(req), asVersionParam(req));
      res.json({ propCard });
    }),
  );

  // Panels
  router.post(
    "/chapters/:id/panels",
    wrap((req, res) => {
      const b = asBody(req);
      const chapterRow = repo.db
        .prepare(`SELECT project_id, deleted_at FROM chapters WHERE id = ?`)
        .get(asParamId(req)) as { project_id?: string; deleted_at?: string | null } | undefined;
      if (!chapterRow?.project_id) {
        throw new NotFoundError("الفصل غير موجود.", { id: asParamId(req) });
      }
      if (chapterRow.deleted_at) {
        throw new ConflictError("الفصل محذوف ولا يمكن إضافة لوحات إليه.", { id: asParamId(req) });
      }
      const panel = repo.createPanel({
        projectId: chapterRow.project_id,
        chapterId: asParamId(req),
        id: typeof b.id === "string" ? b.id : undefined,
        orderIndex: typeof b.orderIndex === "number" ? b.orderIndex : 0,
        sceneIndex: typeof b.sceneIndex === "number" ? b.sceneIndex : 0,
        environmentId: b.environmentId as string | null | undefined,
        subLandmarkId: b.subLandmarkId as string | null | undefined,
        shotType: typeof b.shotType === "string" ? b.shotType : undefined,
        action: typeof b.action === "string" ? b.action : undefined,
        imageUrl: b.imageUrl as string | null | undefined,
        bubbles: Array.isArray(b.bubbles) ? b.bubbles : undefined,
      });
      res.status(201).json({ panel });
    }),
  );

  router.patch(
    "/panels/:id",
    wrap((req, res) => {
      const b = asBody(req);
      const panel = repo.updatePanel(asParamId(req), {
        version: b.version as number,
        orderIndex: b.orderIndex as number | undefined,
        environmentId: b.environmentId as string | null | undefined,
        subLandmarkId: b.subLandmarkId as string | null | undefined,
        action: b.action as string | undefined,
        imageUrl: b.imageUrl as string | null | undefined,
        bubbles: Array.isArray(b.bubbles) ? b.bubbles : undefined,
        allowClearMedia: Boolean(b.allowClearMedia),
      });
      res.json({ panel });
    }),
  );

  router.delete(
    "/panels/:id",
    wrap((req, res) => {
      const panel = repo.softDeletePanel(asParamId(req), asVersionParam(req));
      res.json({ panel });
    }),
  );

  // Error middleware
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
    console.error("[v2 router error]", message);
    res.status(500).json({ error: "خطأ داخلي في الخادم.", code: "INTERNAL_ERROR" });
  });

  return router;
}
