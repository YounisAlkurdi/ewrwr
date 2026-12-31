import type { DatabaseSync } from "node:sqlite";

export const V2_SCHEMA_VERSION = 1;

/**
 * Single-Source-of-Truth normalized SQLite schema for Sifr Studio v2.
 * Every mutable entity carries `version` (optimistic locking) and `deleted_at` (soft delete tombstones),
 * eliminating the 3-way JSON / localStorage / Firestore split-brain forever.
 */
export function applyV2Schema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      logline TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS chapters (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      title TEXT NOT NULL,
      arc_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planning',
      active_revision_id TEXT,
      plan_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_chapters_live_number
      ON chapters(project_id, number) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_chapters_project ON chapters(project_id, deleted_at);

    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      content_hash TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_revisions_chapter ON revisions(chapter_id, deleted_at);

    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      canonical_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'supporting',
      portrait_url TEXT,
      expressions_sheet_url TEXT,
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_characters_project ON characters(project_id, deleted_at);

    CREATE TABLE IF NOT EXISTS outfits (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      character_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      reference_url TEXT,
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_outfits_project ON outfits(project_id, deleted_at);

    CREATE TABLE IF NOT EXISTS environments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      landmarks TEXT NOT NULL DEFAULT '',
      english_desc TEXT NOT NULL DEFAULT '',
      lighting_default TEXT NOT NULL DEFAULT '',
      reference_url TEXT,
      reference_updated_at TEXT,
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_environments_project ON environments(project_id, deleted_at);

    CREATE TABLE IF NOT EXISTS sub_landmarks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'side-landmark',
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      reference_url TEXT,
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_landmarks_live_key
      ON sub_landmarks(environment_id, normalized_key) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_sub_landmarks_env ON sub_landmarks(environment_id, deleted_at);

    CREATE TABLE IF NOT EXISTS prop_cards (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'prop',
      canonical_desc_ar TEXT NOT NULL DEFAULT '',
      canonical_desc_en TEXT NOT NULL DEFAULT '',
      default_grasp TEXT NOT NULL DEFAULT 'palm-cradle',
      hero_image_url TEXT,
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_prop_cards_live_key
      ON prop_cards(project_id, normalized_key) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_prop_cards_project ON prop_cards(project_id, deleted_at);

    CREATE TABLE IF NOT EXISTS panels (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      order_index INTEGER NOT NULL,
      scene_index INTEGER NOT NULL DEFAULT 0,
      environment_id TEXT REFERENCES environments(id) ON DELETE SET NULL,
      sub_landmark_id TEXT REFERENCES sub_landmarks(id) ON DELETE SET NULL,
      shot_type TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT '',
      english_visual_prompt TEXT NOT NULL DEFAULT '',
      grasp_type TEXT NOT NULL DEFAULT 'rest',
      active_prop_name TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      natural_width INTEGER,
      natural_height INTEGER,
      gate_status TEXT NOT NULL DEFAULT 'pending',
      bubbles_json TEXT NOT NULL DEFAULT '[]',
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_panels_chapter_order ON panels(chapter_id, order_index, deleted_at);

    CREATE TABLE IF NOT EXISTS world_facts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      fact TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'world',
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS motion_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      shot_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      extra_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS asset_cache (
      cache_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      media_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      chapter_id TEXT REFERENCES chapters(id) ON DELETE CASCADE,
      stage TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      input_hash TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      error_code TEXT,
      error_message TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      version INTEGER,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_log(project_id, id DESC);

    CREATE TABLE IF NOT EXISTS store_meta (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_documents (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  db.prepare(
    `INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)`,
  ).run(V2_SCHEMA_VERSION, new Date().toISOString());
}
