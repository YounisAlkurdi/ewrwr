import {
  type ChapterRecord,
  type ChapterStatus,
  type ProjectRecord,
  type RevisionRecord,
  assertChapterNumber,
  assertNonEmptyString,
  assertSafeId,
  computeContentHash,
  nowIso,
  sanitizeChapterStatus,
} from "../domain/entities";
import {
  ConflictError,
  InvariantViolationError,
  NotFoundError,
} from "../domain/errors";
import {
  type SqlRow,
  asNullableStr,
  asNum,
  asStr,
  genId,
  isUniqueConstraintError,
  mapChapter,
  mapProject,
  mapRevision,
} from "./rowMappers";
import type { RepoContext } from "./repoCore";

export function listProjectsOp(ctx: RepoContext, includeDeleted = false): ProjectRecord[] {
  const rows = (
    includeDeleted
      ? ctx.db.prepare(`SELECT * FROM projects ORDER BY updated_at DESC`).all()
      : ctx.db.prepare(`SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY updated_at DESC`).all()
  ) as SqlRow[];
  return rows.map(mapProject);
}

export function getProjectOp(
  ctx: RepoContext,
  id: string,
  includeDeleted = false,
): ProjectRecord {
  const row = ctx.db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as SqlRow | undefined;
  if (!row || (!includeDeleted && row.deleted_at)) {
    throw new NotFoundError("المشروع غير موجود.", { id });
  }
  return mapProject(row);
}

export function createProjectOp(
  ctx: RepoContext,
  input: {
    id?: string;
    title: string;
    logline?: string;
    metadata?: Record<string, unknown>;
    deletedAt?: string | null;
  },
): ProjectRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("proj");
  const title = assertNonEmptyString(input.title, "title", 200);
  const logline = typeof input.logline === "string" ? input.logline : "";
  const metadataJson = JSON.stringify(input.metadata ?? {});
  const now = nowIso();
  const deletedAt = input.deletedAt ?? null;
  try {
    ctx.withTransaction(() => {
      ctx.db
        .prepare(
          `INSERT INTO projects (id, title, logline, metadata_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(id, title, logline, metadataJson, now, now, deletedAt);
      ctx.logAudit(id, "project", id, "create", 1, title);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError("معرّف المشروع مستخدم بالفعل.", { id });
    }
    throw err;
  }
  return getProjectOp(ctx, id, true);
}

export function updateProjectOp(
  ctx: RepoContext,
  id: string,
  input: {
    version: number;
    title?: string;
    logline?: string;
    metadata?: Record<string, unknown>;
  },
): ProjectRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("projects", id, "المشروع");
    ctx.assertVersionMatch(existing, input.version, "المشروع");
    const title =
      input.title !== undefined
        ? assertNonEmptyString(input.title, "title", 200)
        : asStr(existing.title);
    const logline = input.logline !== undefined ? String(input.logline) : asStr(existing.logline);
    const metadataJson =
      input.metadata !== undefined
        ? JSON.stringify(input.metadata)
        : asStr(existing.metadata_json, "{}");
    const nextVersion = input.version + 1;
    const now = nowIso();
    ctx.db
      .prepare(
        `UPDATE projects SET title = ?, logline = ?, metadata_json = ?, version = ?, updated_at = ?
         WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .run(title, logline, metadataJson, nextVersion, now, id, input.version);
    ctx.logAudit(id, "project", id, "update", nextVersion, title);
    return getProjectOp(ctx, id);
  });
}

export function softDeleteProjectOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): ProjectRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("projects", id, "المشروع");
    ctx.assertVersionMatch(existing, expectedVersion, "المشروع");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE projects SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(id, "project", id, "soft_delete", nextVersion, asStr(existing.title));
    return getProjectOp(ctx, id, true);
  });
}

export function restoreProjectOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): ProjectRecord {
  return ctx.withTransaction(() => {
    const row = ctx.db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as SqlRow | undefined;
    if (!row) throw new NotFoundError("المشروع غير موجود.", { id });
    ctx.assertVersionMatch(row, expectedVersion, "المشروع");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE projects SET deleted_at = NULL, version = ?, updated_at = ? WHERE id = ?`)
      .run(nextVersion, now, id);
    ctx.logAudit(id, "project", id, "restore", nextVersion, asStr(row.title));
    return getProjectOp(ctx, id);
  });
}

export function createChapterOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    number: number;
    title: string;
    arcName?: string;
    status?: ChapterStatus;
    planJson?: Record<string, unknown>;
  },
): ChapterRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("ch");
  const number = assertChapterNumber(input.number);
  const title = assertNonEmptyString(input.title, "title", 200);
  const status = sanitizeChapterStatus(input.status);
  const arcName = typeof input.arcName === "string" ? input.arcName : "";
  const planJson = JSON.stringify(input.planJson ?? {});
  const now = nowIso();

  try {
    ctx.withTransaction(() => {
      ctx.assertLiveProject(input.projectId);
      ctx.db
        .prepare(
          `INSERT INTO chapters (id, project_id, number, title, arc_name, status, active_revision_id, plan_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, NULL)`,
        )
        .run(id, input.projectId, number, title, arcName, status, planJson, now, now);
      ctx.logAudit(input.projectId, "chapter", id, "create", 1, `#${number} ${title}`);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError(`الفصل رقم ${number} موجود بالفعل في هذا المشروع.`, {
        projectId: input.projectId,
        number,
      });
    }
    throw err;
  }
  const row = ctx.db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(id) as SqlRow;
  return mapChapter(row);
}

export function updateChapterOp(
  ctx: RepoContext,
  id: string,
  input: {
    version: number;
    number?: number;
    title?: string;
    arcName?: string;
    status?: ChapterStatus;
    activeRevisionId?: string | null;
    planJson?: Record<string, unknown>;
  },
): ChapterRecord {
  try {
    return ctx.withTransaction(() => {
      const existing = ctx.assertLiveRow("chapters", id, "الفصل");
      ctx.assertVersionMatch(existing, input.version, "الفصل");
      const number =
        input.number !== undefined ? assertChapterNumber(input.number) : asNum(existing.number);
      const title =
        input.title !== undefined
          ? assertNonEmptyString(input.title, "title", 200)
          : asStr(existing.title);
      const arcName = input.arcName !== undefined ? String(input.arcName) : asStr(existing.arc_name);
      const status =
        input.status !== undefined
          ? sanitizeChapterStatus(input.status)
          : sanitizeChapterStatus(existing.status);
      const activeRevisionId =
        input.activeRevisionId !== undefined
          ? input.activeRevisionId
          : asNullableStr(existing.active_revision_id);
      const planJson =
        input.planJson !== undefined
          ? JSON.stringify(input.planJson)
          : asStr(existing.plan_json, "{}");
      const nextVersion = input.version + 1;
      const now = nowIso();
      ctx.db
        .prepare(
          `UPDATE chapters
           SET number = ?, title = ?, arc_name = ?, status = ?, active_revision_id = ?, plan_json = ?, version = ?, updated_at = ?
           WHERE id = ? AND version = ? AND deleted_at IS NULL`,
        )
        .run(
          number,
          title,
          arcName,
          status,
          activeRevisionId,
          planJson,
          nextVersion,
          now,
          id,
          input.version,
        );
      ctx.logAudit(
        asStr(existing.project_id),
        "chapter",
        id,
        "update",
        nextVersion,
        `#${number} ${title}`,
      );
      return mapChapter(ctx.db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(id) as SqlRow);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError("رقم الفصل مستخدم بالفعل في هذا المشروع.", { number: input.number });
    }
    throw err;
  }
}

export function softDeleteChapterOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): ChapterRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("chapters", id, "الفصل");
    ctx.assertVersionMatch(existing, expectedVersion, "الفصل");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE chapters SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "chapter",
      id,
      "soft_delete",
      nextVersion,
      asStr(existing.title),
    );
    return mapChapter(ctx.db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(id) as SqlRow);
  });
}

export function addRevisionOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    chapterId: string;
    label?: string;
    text: string;
    setActive?: boolean;
  },
): RevisionRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("rev");
  const label = typeof input.label === "string" ? input.label : "";
  const text = typeof input.text === "string" ? input.text : "";
  const contentHash = computeContentHash(text);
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
    ctx.db
      .prepare(
        `INSERT INTO revisions (id, project_id, chapter_id, label, text, content_hash, version, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
      )
      .run(id, input.projectId, input.chapterId, label, text, contentHash, now, now);
    if (input.setActive) {
      ctx.db
        .prepare(
          `UPDATE chapters SET active_revision_id = ?, version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(id, now, input.chapterId);
    }
    ctx.logAudit(input.projectId, "revision", id, "create", 1, `hash=${contentHash}`);
    return mapRevision(ctx.db.prepare(`SELECT * FROM revisions WHERE id = ?`).get(id) as SqlRow);
  });
}
