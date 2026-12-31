import type { DatabaseSync } from "node:sqlite";
import { nowIso } from "../domain/entities";

export interface V2VersionManifest {
  projects: Record<string, number>;
  chapters: Record<string, number>;
  panels: Record<string, number>;
  environments: Record<string, number>;
  subLandmarks: Record<string, number>;
  propCards: Record<string, number>;
  characters: Record<string, number>;
  outfits: Record<string, number>;
}

const VERSION_TABLES = new Set([
  "projects",
  "chapters",
  "panels",
  "environments",
  "sub_landmarks",
  "prop_cards",
  "characters",
  "outfits",
]);

function loadTableVersions(db: DatabaseSync, table: string, projectId?: string): Record<string, number> {
  if (!VERSION_TABLES.has(table)) return {};
  const rows = (
    projectId && table !== "projects"
      ? db
          .prepare(`SELECT id, version FROM ${table} WHERE project_id = ? AND deleted_at IS NULL`)
          .all(projectId)
      : db.prepare(`SELECT id, version FROM ${table} WHERE deleted_at IS NULL`).all()
  ) as unknown as Array<{ id: string; version: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (typeof r.id === "string" && typeof r.version === "number") {
      out[r.id] = r.version;
    }
  }
  return out;
}

/**
 * Single shared helper returning live optimistic-lock versions for all mutable entities.
 * Attached to v2/sync responses so single-tab saves never suffer stale-version 409s.
 */
export function collectVersionManifest(db: DatabaseSync, projectId?: string): V2VersionManifest {
  return {
    projects: loadTableVersions(db, "projects"),
    chapters: loadTableVersions(db, "chapters", projectId),
    panels: loadTableVersions(db, "panels", projectId),
    environments: loadTableVersions(db, "environments", projectId),
    subLandmarks: loadTableVersions(db, "sub_landmarks", projectId),
    propCards: loadTableVersions(db, "prop_cards", projectId),
    characters: loadTableVersions(db, "characters", projectId),
    outfits: loadTableVersions(db, "outfits", projectId),
  };
}

/**
 * Strips volatile timestamp keys (`v1UpdatedAt`, `updatedAt`) when comparing project
 * metadata semantically so dual-syncs never trigger spurious optimistic-lock bumps.
 */
export function stripVolatileMetaKeys(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(meta).sort()) {
    if (key === "v1UpdatedAt") continue;
    if (meta[key] !== undefined) {
      out[key] = meta[key];
    }
  }
  return out;
}

export function semanticJsonEqual(a: unknown, b: unknown): boolean {
  const normalize = (val: unknown): unknown => {
    if (val === undefined) return null;
    if (val === null || typeof val !== "object") return val;
    if (Array.isArray(val)) return val.map(normalize);
    const obj = val as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      if (obj[k] !== undefined) {
        sorted[k] = normalize(obj[k]);
      }
    }
    return sorted;
  };
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

export function getStoreMeta<T>(db: DatabaseSync, key: string, fallback: T): T {
  const row = db
    .prepare(`SELECT value_json FROM store_meta WHERE key = ?`)
    .get(key) as { value_json?: string } | undefined;
  if (!row?.value_json) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setStoreMeta(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO store_meta (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), nowIso());
}

export function saveProjectDocument(
  db: DatabaseSync,
  projectId: string,
  document: Record<string, unknown>,
): void {
  const cleanId = projectId.trim();
  if (!cleanId) return;
  db.prepare(
    `INSERT INTO project_documents (project_id, payload_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
  ).run(cleanId, JSON.stringify(document), nowIso());
}

export function getProjectDocument(
  db: DatabaseSync,
  projectId: string,
): Record<string, unknown> | null {
  const row = db
    .prepare(
      `SELECT d.payload_json
       FROM project_documents d
       INNER JOIN projects p ON p.id = d.project_id
       WHERE d.project_id = ? AND p.deleted_at IS NULL`,
    )
    .get(projectId) as { payload_json?: string } | undefined;
  if (!row?.payload_json) return null;
  try {
    const parsed = JSON.parse(row.payload_json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function listLiveProjectDocuments(db: DatabaseSync): Array<Record<string, unknown>> {
  const rows = db
    .prepare(
      `SELECT d.payload_json
       FROM project_documents d
       INNER JOIN projects p ON p.id = d.project_id
       WHERE p.deleted_at IS NULL
       ORDER BY p.created_at ASC, d.project_id ASC`,
    )
    .all() as unknown as Array<{ payload_json: string }>;
  const out: Array<Record<string, unknown>> = [];
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.payload_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        out.push(parsed as Record<string, unknown>);
      }
    } catch {
      // skip malformed read-model row
    }
  }
  return out;
}

export function getV2StoreRevision(db: DatabaseSync): number {
  const rev = getStoreMeta<number>(db, "revision", 0);
  return typeof rev === "number" && Number.isFinite(rev) ? rev : 0;
}

export function getV2StoreUpdatedAt(db: DatabaseSync): string {
  const ts = getStoreMeta<string>(db, "updatedAt", "");
  return typeof ts === "string" && ts ? ts : nowIso();
}

export function getV2DeletedProjectIds(db: DatabaseSync): string[] {
  const fromMeta = getStoreMeta<string[]>(db, "deletedProjectIds", []);
  const deletedRows = db
    .prepare(`SELECT id FROM projects WHERE deleted_at IS NOT NULL`)
    .all() as unknown as Array<{ id: string }>;
  const set = new Set<string>();
  for (const id of Array.isArray(fromMeta) ? fromMeta : []) {
    if (typeof id === "string" && id.trim()) set.add(id.trim());
  }
  for (const r of deletedRows) {
    if (typeof r.id === "string" && r.id.trim()) set.add(r.id.trim());
  }
  return Array.from(set);
}

export function setV2StoreState(
  db: DatabaseSync,
  params: { revision?: number; updatedAt?: string; deletedProjectIds?: string[] },
): void {
  if (typeof params.revision === "number" && Number.isFinite(params.revision)) {
    setStoreMeta(db, "revision", params.revision);
  }
  if (typeof params.updatedAt === "string" && params.updatedAt) {
    setStoreMeta(db, "updatedAt", params.updatedAt);
  }
  if (Array.isArray(params.deletedProjectIds)) {
    setStoreMeta(
      db,
      "deletedProjectIds",
      Array.from(new Set(params.deletedProjectIds.map((x) => x.trim()).filter(Boolean))).slice(-100),
    );
  }
}

/**
 * Applies a differential sync patch onto the cached lossless project document in SQLite
 * so v2-only reads stay immediately consistent even when no full v1 snapshot follows.
 */
export function patchProjectDocument(
  db: DatabaseSync,
  params: {
    projectId: string;
    kind: string;
    entityId?: string;
    chapterId?: string;
    environmentId?: string;
    upsert?: boolean;
    patch: Record<string, unknown>;
  },
): void {
  const doc = getProjectDocument(db, params.projectId);
  if (!doc) return;
  const p = params.patch;
  const asArr = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []);

  switch (params.kind) {
    case "project-meta": {
      Object.assign(doc, p);
      break;
    }
    case "chapter": {
      const chId = (params.chapterId || params.entityId || "").trim();
      if (!chId) return;
      const chapters = asArr(doc.chapters);
      const idx = chapters.findIndex((c) => c.id === chId);
      if (idx >= 0) {
        chapters[idx] = { ...chapters[idx], ...p };
      } else if (params.upsert) {
        chapters.push({ ...p, id: chId });
      }
      doc.chapters = chapters;
      break;
    }
    case "panel": {
      const chId = (params.chapterId || (typeof p.chapterId === "string" ? p.chapterId : "")).trim();
      const panId = (params.entityId || (typeof p.id === "string" ? p.id : "")).trim();
      if (!chId || !panId) return;
      const chapters = asArr(doc.chapters);
      const ch = chapters.find((c) => c.id === chId);
      if (!ch) return;
      const panels = asArr(ch.panels);
      const idx = panels.findIndex((pn) => pn.id === panId);
      if (idx >= 0) {
        panels[idx] = { ...panels[idx], ...p };
      } else if (params.upsert) {
        panels.push({ ...p, id: panId });
      }
      ch.panels = panels;
      break;
    }
    case "environment": {
      const envId = (params.entityId || (typeof p.id === "string" ? p.id : "")).trim();
      if (!envId) return;
      const envs = asArr(doc.environments);
      const idx = envs.findIndex((e) => e.id === envId);
      if (idx >= 0) {
        envs[idx] = { ...envs[idx], ...p };
      } else if (params.upsert) {
        envs.push({ ...p, id: envId });
      }
      doc.environments = envs;
      break;
    }
    case "subLandmark": {
      const envId = (params.environmentId || (typeof p.environmentId === "string" ? p.environmentId : "")).trim();
      const subId = (params.entityId || (typeof p.id === "string" ? p.id : "")).trim();
      if (!envId || !subId) return;
      const envs = asArr(doc.environments);
      const env = envs.find((e) => e.id === envId);
      if (!env) return;
      const subs = asArr(env.subLandmarks);
      const idx = subs.findIndex((s) => s.id === subId);
      if (idx >= 0) {
        subs[idx] = { ...subs[idx], ...p };
      } else if (params.upsert) {
        subs.push({ ...p, id: subId });
      }
      env.subLandmarks = subs;
      break;
    }
    case "propCard": {
      const propId = (params.entityId || (typeof p.id === "string" ? p.id : "")).trim();
      if (!propId) return;
      const props = asArr(doc.propCards);
      const idx = props.findIndex((pc) => pc.id === propId);
      if (idx >= 0) {
        props[idx] = { ...props[idx], ...p };
      } else if (params.upsert) {
        props.push({ ...p, id: propId });
      }
      doc.propCards = props;
      break;
    }
    case "character": {
      const charId = (params.entityId || (typeof p.id === "string" ? p.id : "")).trim();
      if (!charId) return;
      const chars = asArr(doc.characters);
      const idx = chars.findIndex((c) => c.id === charId);
      if (idx >= 0) {
        chars[idx] = { ...chars[idx], ...p };
      } else if (params.upsert) {
        chars.push({ ...p, id: charId });
      }
      doc.characters = chars;
      break;
    }
    case "outfit": {
      const outfitId = (params.entityId || (typeof p.id === "string" ? p.id : "")).trim();
      if (!outfitId) return;
      const outfits = asArr(doc.outfits);
      const idx = outfits.findIndex((o) => o.id === outfitId);
      if (idx >= 0) {
        outfits[idx] = { ...outfits[idx], ...p };
      } else if (params.upsert) {
        outfits.push({ ...p, id: outfitId });
      }
      doc.outfits = outfits;
      break;
    }
    default:
      return;
  }

  saveProjectDocument(db, params.projectId, doc);
}
