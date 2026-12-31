import type { DatabaseSync } from "node:sqlite";
import type { AuditLogEntry } from "../domain/entities";
import type { SqlRow } from "./rowMappers";

export type TombstoneTable =
  | "projects"
  | "chapters"
  | "revisions"
  | "characters"
  | "outfits"
  | "environments"
  | "sub_landmarks"
  | "prop_cards"
  | "panels"
  | "world_facts"
  | "motion_rules";

export const ALLOWED_TOMBSTONE_TABLES: ReadonlySet<TombstoneTable> = new Set([
  "projects",
  "chapters",
  "revisions",
  "characters",
  "outfits",
  "environments",
  "sub_landmarks",
  "prop_cards",
  "panels",
  "world_facts",
  "motion_rules",
]);

export interface RepoContext {
  readonly db: DatabaseSync;
  withTransaction<T>(fn: () => T): T;
  logAudit(
    projectId: string | null,
    entityType: string,
    entityId: string,
    action: AuditLogEntry["action"],
    version: number | null,
    detail: string,
  ): void;
  getRowState(table: TombstoneTable, id: string): "missing" | "live" | "deleted";
  assertLiveRow(table: TombstoneTable, id: string, label: string): SqlRow;
  assertVersionMatch(row: SqlRow, expectedVersion: number, label: string): void;
  assertLiveProject(projectId: string): SqlRow;
  assertLiveChapter(chapterId: string): SqlRow;
  assertValidPanelRefs(
    projectId: string,
    environmentId: string | null,
    subLandmarkId: string | null,
  ): void;
}
