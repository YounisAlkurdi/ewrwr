import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { sanitizeChapterStatus } from "../domain/entities";
import { ConflictError, DomainError, ValidationError } from "../domain/errors";
import {
  collectVersionManifest,
  patchProjectDocument,
  semanticJsonEqual,
  stripVolatileMetaKeys,
} from "../repositories/storeReadModel";
import type { StudioRepository } from "../repositories/studioRepository";

export type SyncPatchKind =
  | "project-meta"
  | "chapter"
  | "panel"
  | "environment"
  | "subLandmark"
  | "propCard"
  | "character"
  | "outfit"
  | "worldFact"
  | "motionRule";

export interface SyncPatchOp {
  projectId: string;
  kind: SyncPatchKind;
  entityId?: string;
  chapterId?: string;
  environmentId?: string;
  expectedVersion?: number;
  upsert?: boolean;
  allowClearMedia?: boolean;
  patch: Record<string, unknown>;
}

interface SqlVersionRow {
  id: string;
  version: number;
  updated_at?: string;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asOptStr(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asOptUrl(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v === "string") {
    const t = v.trim();
    return t ? t : null;
  }
  return undefined;
}

function safePositiveInt(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isInteger(v) && v >= 1) return v;
  return undefined;
}

function getLiveRowVersion(repo: StudioRepository, table: string, id: string): number | null {
  const row = repo.db
    .prepare(`SELECT version FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
    .get(id) as { version?: number } | undefined;
  return typeof row?.version === "number" ? row.version : null;
}

function applySingleOp(
  repo: StudioRepository,
  op: SyncPatchOp,
): { entityKey: string; id: string; version: number; skipped?: boolean } {
  const p = asObj(op.patch);
  const projectId = asStr(op.projectId).trim();
  if (!projectId) {
    throw new ValidationError("معرّف المشروع مطلوب في عملية المزامنة.");
  }

  const projState = repo.getRowState("projects", projectId);
  if (projState === "deleted") {
    throw new ConflictError("المشروع محذوف في النواة v2 ولا يمكن تحديثه.", { projectId });
  }
  if (projState === "missing") {
    // Project has not been migrated into v2 yet; skip cleanly without crashing.
    return { entityKey: `project:${projectId}`, id: projectId, version: 0, skipped: true };
  }

  switch (op.kind) {
    case "project-meta": {
      const current = repo.getProject(projectId);
      const expected = safePositiveInt(op.expectedVersion) ?? current.version;
      const mergedMeta: Record<string, unknown> = {
        ...current.metadata,
        ...(Object.prototype.hasOwnProperty.call(p, "seriesCoverUrl") ? { seriesCoverUrl: p.seriesCoverUrl } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "artStyleReferenceUrl")
          ? { artStyleReferenceUrl: p.artStyleReferenceUrl }
          : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "synopsis") ? { synopsis: p.synopsis } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "discovery") ? { discovery: p.discovery } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "outline") ? { outline: p.outline } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "seasonArcs") ? { seasonArcs: p.seasonArcs } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "styleProfile") ? { styleProfile: p.styleProfile } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "workflows") ? { workflows: p.workflows } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "activeWorkflowId") ? { activeWorkflowId: p.activeWorkflowId } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "marketPlan") ? { marketPlan: p.marketPlan } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, "plannerPrompts") ? { plannerPrompts: p.plannerPrompts } : {}),
      };
      const nextTitle = asOptStr(p.title);
      const nextLogline =
        typeof p.logline === "string"
          ? p.logline
          : p.synopsis && typeof p.synopsis === "object"
            ? asOptStr((p.synopsis as Record<string, unknown>).logline)
            : undefined;
      const hasSemanticChange =
        (nextTitle !== undefined && nextTitle !== current.title) ||
        (nextLogline !== undefined && nextLogline !== current.logline) ||
        !semanticJsonEqual(
          stripVolatileMetaKeys(current.metadata),
          stripVolatileMetaKeys(mergedMeta),
        );
      if (!hasSemanticChange) {
        return { entityKey: `project:${projectId}`, id: projectId, version: current.version };
      }
      const updated = repo.updateProject(projectId, {
        version: expected,
        title: nextTitle,
        logline: nextLogline,
        metadata: mergedMeta,
      });
      return { entityKey: `project:${projectId}`, id: projectId, version: updated.version };
    }

    case "chapter": {
      const chId = asStr(op.chapterId || op.entityId).trim();
      if (!chId) throw new ValidationError("معرّف الفصل مطلوب.");
      const existingVer = getLiveRowVersion(repo, "chapters", chId);
      if (existingVer === null) {
        if (!op.upsert) return { entityKey: `chapter:${chId}`, id: chId, version: 0, skipped: true };
        const created = repo.createChapter({
          id: chId,
          projectId,
          number: typeof p.number === "number" && Number.isInteger(p.number) ? p.number : 0,
          title: asStr(p.title).trim() || "فصل جديد",
          arcName: asStr(p.arcName),
          status: sanitizeChapterStatus(p.status),
          planJson: p.plan && typeof p.plan === "object" ? (p.plan as Record<string, unknown>) : undefined,
        });
        return { entityKey: `chapter:${chId}`, id: chId, version: created.version };
      }
      const updated = repo.updateChapter(chId, {
        version: safePositiveInt(op.expectedVersion) ?? existingVer,
        number: typeof p.number === "number" && Number.isInteger(p.number) ? p.number : undefined,
        title: asOptStr(p.title),
        arcName: asOptStr(p.arcName),
        status: p.status !== undefined ? sanitizeChapterStatus(p.status) : undefined,
        activeRevisionId: p.activeRevisionId === null ? null : asOptStr(p.activeRevisionId),
        planJson: p.plan && typeof p.plan === "object" ? (p.plan as Record<string, unknown>) : undefined,
      });
      return { entityKey: `chapter:${chId}`, id: chId, version: updated.version };
    }

    case "panel": {
      const panelId = asStr(op.entityId || p.id).trim();
      if (!panelId) throw new ValidationError("معرّف اللوحة مطلوب.");
      const existingVer = getLiveRowVersion(repo, "panels", panelId);
      if (existingVer === null) {
        const chId = asStr(op.chapterId || p.chapterId).trim();
        if (!op.upsert || !chId) {
          return { entityKey: `panel:${panelId}`, id: panelId, version: 0, skipped: true };
        }
        const chState = repo.getRowState("chapters", chId);
        if (chState !== "live") {
          return { entityKey: `panel:${panelId}`, id: panelId, version: 0, skipped: true };
        }
        const created = repo.createPanel({
          id: panelId,
          projectId,
          chapterId: chId,
          orderIndex: typeof p.orderIndex === "number" && Number.isInteger(p.orderIndex) ? p.orderIndex : 0,
          sceneIndex: typeof p.sceneIndex === "number" && Number.isInteger(p.sceneIndex) ? p.sceneIndex : 0,
          environmentId: asOptUrl(p.environmentId),
          subLandmarkId: asOptUrl(p.subLandmarkId),
          shotType: asOptStr(p.shotType),
          action: asOptStr(p.action),
          englishVisualPrompt: asOptStr(p.englishVisualPrompt),
          graspType: asOptStr(p.graspType),
          activePropName: asOptStr(p.activePropName),
          imageUrl: asOptUrl(p.imageUrl),
          naturalWidth: typeof p.naturalWidth === "number" ? p.naturalWidth : undefined,
          naturalHeight: typeof p.naturalHeight === "number" ? p.naturalHeight : undefined,
          gateStatus: asOptStr(p.gateStatus),
          bubbles: Array.isArray(p.bubbles) ? p.bubbles : undefined,
        });
        return { entityKey: `panel:${panelId}`, id: panelId, version: created.version };
      }
      const updated = repo.updatePanel(panelId, {
        version: safePositiveInt(op.expectedVersion) ?? existingVer,
        orderIndex: typeof p.orderIndex === "number" && Number.isInteger(p.orderIndex) ? p.orderIndex : undefined,
        sceneIndex: typeof p.sceneIndex === "number" && Number.isInteger(p.sceneIndex) ? p.sceneIndex : undefined,
        environmentId: p.environmentId === null ? null : asOptStr(p.environmentId),
        subLandmarkId: p.subLandmarkId === null ? null : asOptStr(p.subLandmarkId),
        shotType: asOptStr(p.shotType),
        action: asOptStr(p.action),
        englishVisualPrompt: asOptStr(p.englishVisualPrompt),
        graspType: asOptStr(p.graspType),
        activePropName: asOptStr(p.activePropName),
        imageUrl: asOptUrl(p.imageUrl),
        naturalWidth: typeof p.naturalWidth === "number" ? p.naturalWidth : undefined,
        naturalHeight: typeof p.naturalHeight === "number" ? p.naturalHeight : undefined,
        gateStatus: asOptStr(p.gateStatus),
        bubbles: Array.isArray(p.bubbles) ? p.bubbles : undefined,
        allowClearMedia: Boolean(op.allowClearMedia),
      });
      return { entityKey: `panel:${panelId}`, id: panelId, version: updated.version };
    }

    case "environment": {
      const envId = asStr(op.entityId || p.id).trim();
      if (!envId) throw new ValidationError("معرّف المكان مطلوب.");
      const existingVer = getLiveRowVersion(repo, "environments", envId);
      if (existingVer === null) {
        if (!op.upsert) return { entityKey: `environment:${envId}`, id: envId, version: 0, skipped: true };
        const created = repo.createEnvironment({
          id: envId,
          projectId,
          name: asStr(p.name).trim() || envId,
          landmarks: asStr(p.landmarks),
          englishDesc: asStr(p.englishDesc),
          lightingDefault: asStr(p.lightingDefault),
          referenceUrl: asOptUrl(p.referenceUrl),
        });
        return { entityKey: `environment:${envId}`, id: envId, version: created.version };
      }
      const updated = repo.updateEnvironment(envId, {
        version: safePositiveInt(op.expectedVersion) ?? existingVer,
        name: asOptStr(p.name),
        landmarks: asOptStr(p.landmarks),
        englishDesc: asOptStr(p.englishDesc),
        lightingDefault: asOptStr(p.lightingDefault),
        referenceUrl: asOptUrl(p.referenceUrl),
        allowClearMedia: Boolean(op.allowClearMedia),
      });
      return { entityKey: `environment:${envId}`, id: envId, version: updated.version };
    }

    case "subLandmark": {
      const subId = asStr(op.entityId || p.id).trim();
      const envId = asStr(op.environmentId || p.environmentId).trim();
      if (!subId) throw new ValidationError("معرّف المعلم الفرعي مطلوب.");
      const existingVer = getLiveRowVersion(repo, "sub_landmarks", subId);
      if (existingVer === null) {
        if (!op.upsert || !envId) return { entityKey: `subLandmark:${subId}`, id: subId, version: 0, skipped: true };
        const created = repo.createSubLandmark({
          id: subId,
          projectId,
          environmentId: envId,
          name: asStr(p.name).trim() || subId,
          descriptionAr: asStr(p.descriptionAr),
          descriptionEn: asStr(p.descriptionEn || p.englishDesc),
          referenceUrl: asOptUrl(p.referenceUrl),
        });
        return { entityKey: `subLandmark:${subId}`, id: subId, version: created.version };
      }
      const updated = repo.updateSubLandmark(subId, {
        version: safePositiveInt(op.expectedVersion) ?? existingVer,
        name: asOptStr(p.name),
        descriptionAr: asOptStr(p.descriptionAr),
        descriptionEn: asOptStr(p.descriptionEn ?? p.englishDesc),
        referenceUrl: asOptUrl(p.referenceUrl),
        allowClearMedia: Boolean(op.allowClearMedia),
      });
      return { entityKey: `subLandmark:${subId}`, id: subId, version: updated.version };
    }

    case "propCard": {
      const propId = asStr(op.entityId || p.id).trim();
      if (!propId) throw new ValidationError("معرّف الأداة مطلوب.");
      const existingVer = getLiveRowVersion(repo, "prop_cards", propId);
      if (existingVer === null) {
        if (!op.upsert) return { entityKey: `propCard:${propId}`, id: propId, version: 0, skipped: true };
        const created = repo.createPropCard({
          id: propId,
          projectId,
          name: asStr(p.name).trim() || propId,
          canonicalDescAr: asStr(p.canonicalDescAr),
          canonicalDescEn: asStr(p.canonicalDescEn),
          defaultGrasp: asStr(p.defaultGrasp, "palm-cradle"),
          heroImageUrl: asOptUrl(p.heroImageUrl),
        });
        return { entityKey: `propCard:${propId}`, id: propId, version: created.version };
      }
      const updated = repo.updatePropCard(propId, {
        version: safePositiveInt(op.expectedVersion) ?? existingVer,
        name: asOptStr(p.name),
        canonicalDescAr: asOptStr(p.canonicalDescAr),
        canonicalDescEn: asOptStr(p.canonicalDescEn),
        defaultGrasp: asOptStr(p.defaultGrasp),
        heroImageUrl: asOptUrl(p.heroImageUrl),
        allowClearMedia: Boolean(op.allowClearMedia),
      });
      return { entityKey: `propCard:${propId}`, id: propId, version: updated.version };
    }

    case "character": {
      const charId = asStr(op.entityId || p.id).trim();
      const name = asStr(p.canonicalName || p.name).trim();
      if (!charId || !name) return { entityKey: `character:${charId}`, id: charId, version: 0, skipped: true };
      const existingVer = getLiveRowVersion(repo, "characters", charId);
      if (existingVer !== null && op.expectedVersion !== undefined && op.expectedVersion !== existingVer) {
        throw new ConflictError("تعارض إصدار في بيانات الشخصية — حدّث الصفحة أو راجع التغيير.", {
          entity: "character",
          id: charId,
          expectedVersion: op.expectedVersion,
          currentVersion: existingVer,
        });
      }
      const rec = repo.upsertCharacter({
        id: charId,
        projectId,
        canonicalName: name,
        role: asStr(p.role, "supporting"),
        portraitUrl: asOptUrl(p.portraitUrl),
        expressionsSheetUrl: asOptUrl(p.expressionsSheetUrl),
        extra: {
          aliases: p.aliases,
          entityType: p.entityType,
          gender: p.gender,
          visualFixed: p.visualFixed,
          exclusions: p.exclusions,
          primaryGarment: p.primaryGarment,
          primaryColorHex: p.primaryColorHex,
          referenceApproved: p.referenceApproved,
        },
      });
      return { entityKey: `character:${charId}`, id: charId, version: rec.version };
    }

    case "outfit": {
      const outfitId = asStr(op.entityId || p.id).trim();
      const name = asStr(p.label || p.name).trim();
      if (!outfitId || !name) return { entityKey: `outfit:${outfitId}`, id: outfitId, version: 0, skipped: true };
      const existingVer = getLiveRowVersion(repo, "outfits", outfitId);
      if (existingVer !== null && op.expectedVersion !== undefined && op.expectedVersion !== existingVer) {
        throw new ConflictError("تعارض إصدار في بيانات الزي — حدّث الصفحة أو راجع التغيير.", {
          entity: "outfit",
          id: outfitId,
          expectedVersion: op.expectedVersion,
          currentVersion: existingVer,
        });
      }
      const rec = repo.upsertOutfit({
        id: outfitId,
        projectId,
        characterId: p.characterId === null ? null : asOptStr(p.characterId),
        name,
        description: asStr(p.frontDesc || p.description),
        referenceUrl: asOptUrl(p.referenceUrl),
      });
      return { entityKey: `outfit:${outfitId}`, id: outfitId, version: rec.version };
    }

    case "worldFact": {
      const id = asStr(op.entityId || p.id).trim();
      const fact = asStr(p.fact).trim();
      if (!id || !fact) return { entityKey: `worldFact:${id}`, id, version: 0, skipped: true };
      const rec = repo.upsertWorldFact({ id, projectId, fact, category: asStr(p.category, "world") });
      return { entityKey: `worldFact:${id}`, id, version: rec.version };
    }

    case "motionRule": {
      const id = asStr(op.entityId || p.id).trim();
      const shotName = asStr(p.shotName).trim();
      if (!id || !shotName) return { entityKey: `motionRule:${id}`, id, version: 0, skipped: true };
      const rec = repo.upsertMotionRule({
        id,
        projectId,
        shotName,
        description: asStr(p.narrativeUse || p.description),
      });
      return { entityKey: `motionRule:${id}`, id, version: rec.version };
    }

    default:
      throw new ValidationError(`نوع عملية مزامنة غير مدعوم: ${String(op.kind)}`);
  }
}

/**
 * Differential sync router for v2 SQLite with transactional batch application
 * and strict optimistic locking (HTTP 409 on stale versions).
 */
export function createSyncRouter(repo: StudioRepository): Router {
  const router = express.Router();
  router.use(express.json({ limit: "1mb" }));

  // Lightweight optimistic-lock version manifest (tiny payload!)
  router.get("/sync/versions", (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = typeof req.query.projectId === "string" ? req.query.projectId.trim() : undefined;
      res.json({
        ok: true,
        versions: collectVersionManifest(repo.db, projectId || undefined),
      });
    } catch (err) {
      next(err);
    }
  });

  // Apply one or more differential entity operations atomically
  router.post("/sync/patch", (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = asObj(req.body);
      const ops: SyncPatchOp[] = Array.isArray(body.ops)
        ? (body.ops as SyncPatchOp[])
        : body.projectId && body.kind
          ? [body as unknown as SyncPatchOp]
          : [];

      if (ops.length === 0) {
        throw new ValidationError("يجب تمرير عملية مزامنة واحدة على الأقل.");
      }
      if (ops.length > 200) {
        throw new ValidationError("تجاوزت الدفعة الحد الأقصى (200 عملية لكل طلب).");
      }

      const applied: Array<{ entityKey: string; id: string; version: number; skipped?: boolean }> = [];
      repo.withTransaction(() => {
        for (const op of ops) {
          const result = applySingleOp(repo, op);
          applied.push(result);
          if (!result.skipped) {
            patchProjectDocument(repo.db, {
              projectId: op.projectId,
              kind: op.kind,
              entityId: op.entityId,
              chapterId: op.chapterId,
              environmentId: op.environmentId,
              upsert: op.upsert,
              patch: asObj(op.patch),
            });
          }
        }
      });

      const versions: Record<string, number> = {};
      for (const item of applied) {
        if (!item.skipped && item.version > 0) {
          versions[item.entityKey] = item.version;
        }
      }

      res.json({
        ok: true,
        appliedCount: applied.filter((a) => !a.skipped).length,
        skippedCount: applied.filter((a) => a.skipped).length,
        versions,
        bytesReceived: Buffer.byteLength(JSON.stringify(req.body), "utf8"),
      });
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.status).json({
          error: err.message,
          code: err.code,
          details: err.details ?? null,
        });
        return;
      }
      next(err);
    }
  });

  return router;
}
