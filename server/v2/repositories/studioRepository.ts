import { DatabaseSync } from "node:sqlite";
import { applyV2Schema } from "../db/schema";
import {
  type AssetCategory,
  type AuditLogEntry,
  type ChapterRecord,
  type ChapterStatus,
  type CharacterRecord,
  type EnvironmentRecord,
  type MotionRuleRecord,
  type OutfitRecord,
  type PanelRecord,
  type ProjectRecord,
  type ProjectSnapshot,
  type PropCardRecord,
  type RevisionRecord,
  type SubLandmarkRecord,
  type WorldFactRecord,
  assertPositiveVersion,
  nowIso,
} from "../domain/entities";
import {
  ConflictError,
  InvariantViolationError,
  NotFoundError,
  ValidationError,
} from "../domain/errors";
import { type SqlRow, asNum, asStr } from "./rowMappers";
import { ALLOWED_TOMBSTONE_TABLES, type RepoContext, type TombstoneTable } from "./repoCore";
import {
  addRevisionOp,
  createChapterOp,
  createProjectOp,
  getProjectOp,
  listProjectsOp,
  restoreProjectOp,
  softDeleteChapterOp,
  softDeleteProjectOp,
  updateChapterOp,
  updateProjectOp,
} from "./projectsChaptersRepo";
import {
  createEnvironmentOp,
  createPropCardOp,
  createSubLandmarkOp,
  getEnvironmentOp,
  restoreEnvironmentOp,
  softDeleteCharacterOp,
  softDeleteEnvironmentOp,
  softDeleteOutfitOp,
  softDeletePropCardOp,
  softDeleteSubLandmarkOp,
  updateEnvironmentOp,
  updatePropCardOp,
  updateSubLandmarkOp,
  upsertCharacterOp,
  upsertMotionRuleOp,
  upsertOutfitOp,
  upsertWorldFactOp,
} from "./bibleRepo";
import {
  createPanelOp,
  getAuditLogOp,
  getPanelOp,
  getProjectSnapshotOp,
  restorePanelOp,
  softDeletePanelOp,
  updatePanelOp,
} from "./panelsRepo";

export type { TombstoneTable };

/**
 * Facade repository uniting the focused domain repositories
 * (projects/chapters, Bible entities, and panels/snapshots/audit)
 * over a single SQLite connection with nested-safe transactions.
 */
export class StudioRepository implements RepoContext {
  readonly db: DatabaseSync;
  private txDepth = 0;
  private savepointSeq = 0;

  constructor(dbPath: string = ":memory:") {
    this.db = new DatabaseSync(dbPath);
    applyV2Schema(this.db);
  }

  close(): void {
    this.db.close();
  }

  withTransaction<T>(fn: () => T): T {
    const isRoot = this.txDepth === 0;
    const spName = isRoot ? "" : `sp_${++this.savepointSeq}`;
    if (isRoot) {
      this.db.exec("BEGIN IMMEDIATE");
    } else {
      this.db.exec(`SAVEPOINT ${spName}`);
    }
    this.txDepth += 1;
    try {
      const result = fn();
      if (isRoot) {
        this.db.exec("COMMIT");
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${spName}`);
      }
      return result;
    } catch (err) {
      if (isRoot) {
        this.db.exec("ROLLBACK");
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
        this.db.exec(`RELEASE SAVEPOINT ${spName}`);
      }
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }

  logAudit(
    projectId: string | null,
    entityType: string,
    entityId: string,
    action: AuditLogEntry["action"],
    version: number | null,
    detail: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_log (project_id, entity_type, entity_id, action, version, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(projectId, entityType, entityId, action, version, detail, nowIso());
  }

  getRowState(table: TombstoneTable, id: string): "missing" | "live" | "deleted" {
    if (!ALLOWED_TOMBSTONE_TABLES.has(table)) {
      throw new ValidationError(`جدول غير مسموح: ${table}`);
    }
    const row = this.db
      .prepare(`SELECT deleted_at FROM ${table} WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!row) return "missing";
    return row.deleted_at ? "deleted" : "live";
  }

  assertLiveRow(table: TombstoneTable, id: string, label: string): SqlRow {
    const row = this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as SqlRow | undefined;
    if (!row) {
      throw new NotFoundError(`${label} غير موجود.`, { id });
    }
    if (row.deleted_at) {
      throw new ConflictError(`${label} محذوف (soft-deleted) ولا يمكن تعديله قبل الاستعادة.`, {
        id,
        deletedAt: row.deleted_at,
      });
    }
    return row;
  }

  assertVersionMatch(row: SqlRow, expectedVersion: number, label: string): void {
    assertPositiveVersion(expectedVersion);
    const actualVersion = asNum(row.version, 1);
    if (actualVersion !== expectedVersion) {
      throw new ConflictError(
        `تعارض إصدار في ${label}: الإصدار الحالي (${actualVersion}) يختلف عن المرسل (${expectedVersion}).`,
        { expectedVersion, actualVersion },
      );
    }
  }

  assertLiveProject(projectId: string): SqlRow {
    const row = this.db.prepare(`SELECT * FROM projects WHERE id = ?`).get(projectId) as SqlRow | undefined;
    if (!row || row.deleted_at) {
      throw new InvariantViolationError("المشروع المرتبط غير موجود أو محذوف.", { projectId });
    }
    return row;
  }

  assertLiveChapter(chapterId: string): SqlRow {
    const row = this.db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as SqlRow | undefined;
    if (!row || row.deleted_at) {
      throw new InvariantViolationError("الفصل المرتبط غير موجود أو محذوف.", { chapterId });
    }
    return row;
  }

  assertValidPanelRefs(
    projectId: string,
    environmentId: string | null,
    subLandmarkId: string | null,
  ): void {
    if (environmentId) {
      const env = this.db
        .prepare(`SELECT id, project_id, deleted_at FROM environments WHERE id = ?`)
        .get(environmentId) as SqlRow | undefined;
      if (!env) {
        throw new InvariantViolationError("المكان (environmentId) غير موجود.", { environmentId });
      }
      if (env.deleted_at) {
        throw new InvariantViolationError("لا يمكن ربط اللوحة بمكان محذوف.", { environmentId });
      }
      if (asStr(env.project_id) !== projectId) {
        throw new InvariantViolationError("المكان ينتمي لمشروع آخر.", { environmentId, projectId });
      }
    }

    if (subLandmarkId) {
      const sub = this.db
        .prepare(`SELECT id, project_id, environment_id, deleted_at FROM sub_landmarks WHERE id = ?`)
        .get(subLandmarkId) as SqlRow | undefined;
      if (!sub) {
        throw new InvariantViolationError("المعلم الفرعي (subLandmarkId) غير موجود.", { subLandmarkId });
      }
      if (sub.deleted_at) {
        throw new InvariantViolationError("لا يمكن ربط اللوحة بمعلم فرعي محذوف.", { subLandmarkId });
      }
      if (asStr(sub.project_id) !== projectId) {
        throw new InvariantViolationError("المعلم الفرعي ينتمي لمشروع آخر.", { subLandmarkId, projectId });
      }
      if (environmentId && asStr(sub.environment_id) !== environmentId) {
        throw new InvariantViolationError(
          "المعلم الفرعي لا يتبع للمكان المحدد في اللوحة.",
          { environmentId, subLandmarkId, actualEnvironmentId: sub.environment_id },
        );
      }
    }
  }

  // ==================== PROJECTS ====================
  listProjects(includeDeleted = false): ProjectRecord[] {
    return listProjectsOp(this, includeDeleted);
  }
  getProject(id: string, includeDeleted = false): ProjectRecord {
    return getProjectOp(this, id, includeDeleted);
  }
  createProject(input: Parameters<typeof createProjectOp>[1]): ProjectRecord {
    return createProjectOp(this, input);
  }
  updateProject(id: string, input: Parameters<typeof updateProjectOp>[2]): ProjectRecord {
    return updateProjectOp(this, id, input);
  }
  softDeleteProject(id: string, expectedVersion: number): ProjectRecord {
    return softDeleteProjectOp(this, id, expectedVersion);
  }
  restoreProject(id: string, expectedVersion: number): ProjectRecord {
    return restoreProjectOp(this, id, expectedVersion);
  }

  // ==================== CHAPTERS & REVISIONS ====================
  createChapter(input: Parameters<typeof createChapterOp>[1]): ChapterRecord {
    return createChapterOp(this, input);
  }
  updateChapter(id: string, input: Parameters<typeof updateChapterOp>[2]): ChapterRecord {
    return updateChapterOp(this, id, input);
  }
  softDeleteChapter(id: string, expectedVersion: number): ChapterRecord {
    return softDeleteChapterOp(this, id, expectedVersion);
  }
  addRevision(input: Parameters<typeof addRevisionOp>[1]): RevisionRecord {
    return addRevisionOp(this, input);
  }

  // ==================== CHARACTERS & OUTFITS ====================
  upsertCharacter(input: Parameters<typeof upsertCharacterOp>[1]): CharacterRecord {
    return upsertCharacterOp(this, input);
  }
  softDeleteCharacter(id: string, expectedVersion: number): CharacterRecord {
    return softDeleteCharacterOp(this, id, expectedVersion);
  }
  upsertOutfit(input: Parameters<typeof upsertOutfitOp>[1]): OutfitRecord {
    return upsertOutfitOp(this, input);
  }
  softDeleteOutfit(id: string, expectedVersion: number): OutfitRecord {
    return softDeleteOutfitOp(this, id, expectedVersion);
  }

  // ==================== ENVIRONMENTS & SUB-LANDMARKS ====================
  createEnvironment(input: Parameters<typeof createEnvironmentOp>[1]): EnvironmentRecord {
    return createEnvironmentOp(this, input);
  }
  getEnvironment(id: string, includeDeleted = false): EnvironmentRecord {
    return getEnvironmentOp(this, id, includeDeleted);
  }
  updateEnvironment(id: string, input: Parameters<typeof updateEnvironmentOp>[2]): EnvironmentRecord {
    return updateEnvironmentOp(this, id, input);
  }
  softDeleteEnvironment(id: string, expectedVersion: number): EnvironmentRecord {
    return softDeleteEnvironmentOp(this, id, expectedVersion);
  }
  restoreEnvironment(id: string, expectedVersion: number): EnvironmentRecord {
    return restoreEnvironmentOp(this, id, expectedVersion);
  }
  createSubLandmark(input: Parameters<typeof createSubLandmarkOp>[1]): SubLandmarkRecord {
    return createSubLandmarkOp(this, input);
  }
  updateSubLandmark(id: string, input: Parameters<typeof updateSubLandmarkOp>[2]): SubLandmarkRecord {
    return updateSubLandmarkOp(this, id, input);
  }
  softDeleteSubLandmark(id: string, expectedVersion: number): SubLandmarkRecord {
    return softDeleteSubLandmarkOp(this, id, expectedVersion);
  }

  // ==================== PROP CARDS ====================
  createPropCard(input: Parameters<typeof createPropCardOp>[1]): PropCardRecord {
    return createPropCardOp(this, input);
  }
  updatePropCard(id: string, input: Parameters<typeof updatePropCardOp>[2]): PropCardRecord {
    return updatePropCardOp(this, id, input);
  }
  softDeletePropCard(id: string, expectedVersion: number): PropCardRecord {
    return softDeletePropCardOp(this, id, expectedVersion);
  }

  // ==================== PANELS ====================
  createPanel(input: Parameters<typeof createPanelOp>[1]): PanelRecord {
    return createPanelOp(this, input);
  }
  getPanel(id: string, includeDeleted = false): PanelRecord {
    return getPanelOp(this, id, includeDeleted);
  }
  updatePanel(id: string, input: Parameters<typeof updatePanelOp>[2]): PanelRecord {
    return updatePanelOp(this, id, input);
  }
  softDeletePanel(id: string, expectedVersion: number): PanelRecord {
    return softDeletePanelOp(this, id, expectedVersion);
  }
  restorePanel(id: string, expectedVersion: number): PanelRecord {
    return restorePanelOp(this, id, expectedVersion);
  }

  // ==================== WORLD FACTS & MOTION RULES ====================
  upsertWorldFact(input: Parameters<typeof upsertWorldFactOp>[1]): WorldFactRecord {
    return upsertWorldFactOp(this, input);
  }
  upsertMotionRule(input: Parameters<typeof upsertMotionRuleOp>[1]): MotionRuleRecord {
    return upsertMotionRuleOp(this, input);
  }

  // ==================== SNAPSHOT & AUDIT ====================
  getProjectSnapshot(projectId: string): ProjectSnapshot {
    return getProjectSnapshotOp(this, projectId);
  }
  getAuditLog(projectId: string, limit = 50): AuditLogEntry[] {
    return getAuditLogOp(this, projectId, limit);
  }
}
