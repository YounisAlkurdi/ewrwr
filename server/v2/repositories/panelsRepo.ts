import type { SQLInputValue } from "node:sqlite";
import {
  type AuditLogEntry,
  type PanelRecord,
  type ProjectSnapshot,
  type RevisionRecord,
  type SubLandmarkRecord,
  assertSafeId,
  assertSafeMediaUrl,
  nowIso,
} from "../domain/entities";
import {
  InvariantViolationError,
  NotFoundError,
  ValidationError,
} from "../domain/errors";
import {
  type SqlRow,
  asNullableNum,
  asNullableStr,
  asNum,
  asStr,
  assertNoSilentMediaWipe,
  genId,
  mapChapter,
  mapCharacter,
  mapEnvironment,
  mapMotionRule,
  mapOutfit,
  mapPanel,
  mapPropCard,
  mapRevision,
  mapSubLandmark,
  mapWorldFact,
  sanitizeBubbles,
} from "./rowMappers";
import { getProjectOp } from "./projectsChaptersRepo";
import type { RepoContext } from "./repoCore";

export function createPanelOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    chapterId: string;
    orderIndex: number;
    sceneIndex?: number;
    environmentId?: string | null;
    subLandmarkId?: string | null;
    shotType?: string;
    action?: string;
    englishVisualPrompt?: string;
    graspType?: string;
    activePropName?: string;
    imageUrl?: string | null;
    naturalWidth?: number | null;
    naturalHeight?: number | null;
    gateStatus?: string;
    bubbles?: unknown[];
    extra?: Record<string, unknown>;
  },
): PanelRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("panel");
  if (!Number.isInteger(input.orderIndex) || input.orderIndex < 0) {
    throw new ValidationError("orderIndex يجب أن يكون عدداً صحيحاً غير سالب.", {
      field: "orderIndex",
    });
  }
  const imageUrl = assertSafeMediaUrl(input.imageUrl, "imageUrl");
  const bubbles = sanitizeBubbles(input.bubbles ?? []);
  const now = nowIso();

  return ctx.withTransaction(() => {
    ctx.assertLiveProject(input.projectId);
    const ch = ctx.assertLiveChapter(input.chapterId);
    if (asStr(ch.project_id) !== input.projectId) {
      throw new InvariantViolationError("الفصل لا ينتمي لنفس المشروع.", {
        projectId: input.projectId,
        chapterId: input.chapterId,
      });
    }
    const envId = input.environmentId ? assertSafeId(input.environmentId, "environmentId") : null;
    const subId = input.subLandmarkId ? assertSafeId(input.subLandmarkId, "subLandmarkId") : null;
    ctx.assertValidPanelRefs(input.projectId, envId, subId);

    ctx.db
      .prepare(
        `INSERT INTO panels (
          id, project_id, chapter_id, order_index, scene_index, environment_id, sub_landmark_id,
          shot_type, action, english_visual_prompt, grasp_type, active_prop_name,
          image_url, natural_width, natural_height, gate_status, bubbles_json, extra_json,
          version, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
      )
      .run(
        id,
        input.projectId,
        input.chapterId,
        input.orderIndex,
        Number.isInteger(input.sceneIndex) ? (input.sceneIndex as number) : 0,
        envId,
        subId,
        typeof input.shotType === "string" ? input.shotType : "",
        typeof input.action === "string" ? input.action : "",
        typeof input.englishVisualPrompt === "string" ? input.englishVisualPrompt : "",
        typeof input.graspType === "string" && input.graspType.trim()
          ? input.graspType.trim()
          : "rest",
        typeof input.activePropName === "string" ? input.activePropName : "",
        imageUrl,
        typeof input.naturalWidth === "number" ? input.naturalWidth : null,
        typeof input.naturalHeight === "number" ? input.naturalHeight : null,
        typeof input.gateStatus === "string" && input.gateStatus.trim()
          ? input.gateStatus.trim()
          : "pending",
        JSON.stringify(bubbles),
        JSON.stringify(input.extra ?? {}),
        now,
        now,
      );
    ctx.logAudit(input.projectId, "panel", id, "create", 1, `order=${input.orderIndex}`);
    return mapPanel(ctx.db.prepare(`SELECT * FROM panels WHERE id = ?`).get(id) as SqlRow);
  });
}

export function getPanelOp(
  ctx: RepoContext,
  id: string,
  includeDeleted = false,
): PanelRecord {
  const row = ctx.db.prepare(`SELECT * FROM panels WHERE id = ?`).get(id) as SqlRow | undefined;
  if (!row || (!includeDeleted && row.deleted_at)) {
    throw new NotFoundError("اللوحة غير موجودة.", { id });
  }
  return mapPanel(row);
}

export function updatePanelOp(
  ctx: RepoContext,
  id: string,
  input: {
    version: number;
    orderIndex?: number;
    sceneIndex?: number;
    environmentId?: string | null;
    subLandmarkId?: string | null;
    shotType?: string;
    action?: string;
    englishVisualPrompt?: string;
    graspType?: string;
    activePropName?: string;
    imageUrl?: string | null;
    naturalWidth?: number | null;
    naturalHeight?: number | null;
    gateStatus?: string;
    bubbles?: unknown[];
    extra?: Record<string, unknown>;
    allowClearMedia?: boolean;
  },
): PanelRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("panels", id, "اللوحة");
    ctx.assertVersionMatch(existing, input.version, "اللوحة");
    const projectId = asStr(existing.project_id);

    const nextEnvId =
      input.environmentId !== undefined
        ? input.environmentId
          ? assertSafeId(input.environmentId, "environmentId")
          : null
        : asNullableStr(existing.environment_id);
    const nextSubId =
      input.subLandmarkId !== undefined
        ? input.subLandmarkId
          ? assertSafeId(input.subLandmarkId, "subLandmarkId")
          : null
        : asNullableStr(existing.sub_landmark_id);
    ctx.assertValidPanelRefs(projectId, nextEnvId, nextSubId);

    const nextImageUrl =
      input.imageUrl !== undefined
        ? assertSafeMediaUrl(input.imageUrl, "imageUrl")
        : asNullableStr(existing.image_url);
    assertNoSilentMediaWipe(
      asNullableStr(existing.image_url),
      nextImageUrl,
      input.allowClearMedia,
      `panel:${id}.imageUrl`,
    );

    const nextOrderIndex =
      input.orderIndex !== undefined ? input.orderIndex : asNum(existing.order_index, 0);
    if (!Number.isInteger(nextOrderIndex) || nextOrderIndex < 0) {
      throw new ValidationError("orderIndex يجب أن يكون عدداً صحيحاً غير سالب.", {
        field: "orderIndex",
      });
    }

    const nextBubbles =
      input.bubbles !== undefined
        ? JSON.stringify(sanitizeBubbles(input.bubbles))
        : asStr(existing.bubbles_json, "[]");

    const nextVersion = input.version + 1;
    const now = nowIso();
    ctx.db
      .prepare(
        `UPDATE panels
         SET order_index = ?, scene_index = ?, environment_id = ?, sub_landmark_id = ?,
             shot_type = ?, action = ?, english_visual_prompt = ?, grasp_type = ?, active_prop_name = ?,
             image_url = ?, natural_width = ?, natural_height = ?, gate_status = ?,
             bubbles_json = ?, extra_json = ?, version = ?, updated_at = ?
         WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .run(
        nextOrderIndex,
        input.sceneIndex !== undefined ? input.sceneIndex : asNum(existing.scene_index, 0),
        nextEnvId,
        nextSubId,
        input.shotType !== undefined ? String(input.shotType) : asStr(existing.shot_type),
        input.action !== undefined ? String(input.action) : asStr(existing.action),
        input.englishVisualPrompt !== undefined
          ? String(input.englishVisualPrompt)
          : asStr(existing.english_visual_prompt),
        input.graspType !== undefined ? String(input.graspType) : asStr(existing.grasp_type),
        input.activePropName !== undefined
          ? String(input.activePropName)
          : asStr(existing.active_prop_name),
        nextImageUrl,
        input.naturalWidth !== undefined ? input.naturalWidth : asNullableNum(existing.natural_width),
        input.naturalHeight !== undefined
          ? input.naturalHeight
          : asNullableNum(existing.natural_height),
        input.gateStatus !== undefined ? String(input.gateStatus) : asStr(existing.gate_status),
        nextBubbles,
        input.extra !== undefined ? JSON.stringify(input.extra) : asStr(existing.extra_json, "{}"),
        nextVersion,
        now,
        id,
        input.version,
      );
    ctx.logAudit(projectId, "panel", id, "update", nextVersion, `order=${nextOrderIndex}`);
    return getPanelOp(ctx, id);
  });
}

export function softDeletePanelOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): PanelRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("panels", id, "اللوحة");
    ctx.assertVersionMatch(existing, expectedVersion, "اللوحة");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE panels SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "panel",
      id,
      "soft_delete",
      nextVersion,
      `order=${existing.order_index}`,
    );
    return getPanelOp(ctx, id, true);
  });
}

export function restorePanelOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): PanelRecord {
  return ctx.withTransaction(() => {
    const row = ctx.db.prepare(`SELECT * FROM panels WHERE id = ?`).get(id) as SqlRow | undefined;
    if (!row) throw new NotFoundError("اللوحة غير موجودة.", { id });
    ctx.assertVersionMatch(row, expectedVersion, "اللوحة");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE panels SET deleted_at = NULL, version = ?, updated_at = ? WHERE id = ?`)
      .run(nextVersion, now, id);
    ctx.logAudit(
      asStr(row.project_id),
      "panel",
      id,
      "restore",
      nextVersion,
      `order=${row.order_index}`,
    );
    return getPanelOp(ctx, id);
  });
}

export function getProjectSnapshotOp(ctx: RepoContext, projectId: string): ProjectSnapshot {
  const project = getProjectOp(ctx, projectId);

  const chapterRows = ctx.db
    .prepare(`SELECT * FROM chapters WHERE project_id = ? AND deleted_at IS NULL ORDER BY number ASC`)
    .all(projectId) as SqlRow[];
  const revRows = ctx.db
    .prepare(`SELECT * FROM revisions WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const panelRows = ctx.db
    .prepare(`SELECT * FROM panels WHERE project_id = ? AND deleted_at IS NULL ORDER BY order_index ASC`)
    .all(projectId) as SqlRow[];
  const charRows = ctx.db
    .prepare(`SELECT * FROM characters WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const outfitRows = ctx.db
    .prepare(`SELECT * FROM outfits WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const envRows = ctx.db
    .prepare(`SELECT * FROM environments WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const subRows = ctx.db
    .prepare(`SELECT * FROM sub_landmarks WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const propRows = ctx.db
    .prepare(`SELECT * FROM prop_cards WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const factRows = ctx.db
    .prepare(`SELECT * FROM world_facts WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];
  const ruleRows = ctx.db
    .prepare(`SELECT * FROM motion_rules WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`)
    .all(projectId) as SqlRow[];

  const revsByCh = new Map<string, RevisionRecord[]>();
  for (const r of revRows) {
    const mapped = mapRevision(r);
    const list = revsByCh.get(mapped.chapterId) ?? [];
    list.push(mapped);
    revsByCh.set(mapped.chapterId, list);
  }

  const panelsByCh = new Map<string, PanelRecord[]>();
  for (const p of panelRows) {
    const mapped = mapPanel(p);
    const list = panelsByCh.get(mapped.chapterId) ?? [];
    list.push(mapped);
    panelsByCh.set(mapped.chapterId, list);
  }

  const subsByEnv = new Map<string, SubLandmarkRecord[]>();
  for (const s of subRows) {
    const mapped = mapSubLandmark(s);
    const list = subsByEnv.get(mapped.environmentId) ?? [];
    list.push(mapped);
    subsByEnv.set(mapped.environmentId, list);
  }

  return {
    project,
    chapters: chapterRows.map((c) => {
      const mapped = mapChapter(c);
      return {
        ...mapped,
        revisions: revsByCh.get(mapped.id) ?? [],
        panels: panelsByCh.get(mapped.id) ?? [],
      };
    }),
    characters: charRows.map(mapCharacter),
    outfits: outfitRows.map(mapOutfit),
    environments: envRows.map((e) => {
      const mapped = mapEnvironment(e);
      return {
        ...mapped,
        subLandmarks: subsByEnv.get(mapped.id) ?? [],
      };
    }),
    propCards: propRows.map(mapPropCard),
    worldFacts: factRows.map(mapWorldFact),
    motionRules: ruleRows.map(mapMotionRule),
  };
}

export function getAuditLogOp(
  ctx: RepoContext,
  projectId: string,
  limit = 50,
): AuditLogEntry[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = ctx.db
    .prepare(
      `SELECT id, project_id, entity_type, entity_id, action, version, detail, created_at
       FROM audit_log WHERE project_id = ? ORDER BY id DESC LIMIT ?`,
    )
    .all(projectId, safeLimit as SQLInputValue) as SqlRow[];
  return rows.map((r) => ({
    id: asNum(r.id),
    projectId: asNullableStr(r.project_id),
    entityType: asStr(r.entity_type),
    entityId: asStr(r.entity_id),
    action: asStr(r.action) as AuditLogEntry["action"],
    version: asNullableNum(r.version),
    detail: asStr(r.detail),
    createdAt: asStr(r.created_at),
  }));
}
