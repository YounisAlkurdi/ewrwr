import crypto from "node:crypto";
import {
  type BubbleRecord,
  type ChapterRecord,
  type CharacterRecord,
  type EnvironmentRecord,
  type MotionRuleRecord,
  type OutfitRecord,
  type PanelRecord,
  type ProjectRecord,
  type PropCardRecord,
  type RevisionRecord,
  type SubLandmarkRecord,
  type WorldFactRecord,
  isPermanentCloudUrl,
  parseBubblesJson,
  parseJsonObject,
  sanitizeAssetCategory,
  sanitizeBubbleKind,
  sanitizeChapterStatus,
} from "../domain/entities";
import { InvariantViolationError, ValidationError } from "../domain/errors";

export type SqlRow = Record<string, unknown>;

export function genId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

export function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

export function asNullableStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function asNullableNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("UNIQUE constraint failed") || msg.includes("SQLITE_CONSTRAINT_UNIQUE");
}

export function assertNoSilentMediaWipe(
  existingUrl: string | null,
  nextUrl: string | null,
  allowClearMedia: boolean | undefined,
  entityLabel: string,
): void {
  if (allowClearMedia) return;
  if (isPermanentCloudUrl(existingUrl) && !isPermanentCloudUrl(nextUrl)) {
    throw new InvariantViolationError(
      `ممنوع مسح أو استبدال رابط صورة سحابية دائمة في "${entityLabel}" بدون تأكيد صريح (allowClearMedia: true).`,
      { entityLabel, existingUrl },
    );
  }
}

export function sanitizeBubbles(raw: unknown): BubbleRecord[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.map((item, idx) => {
    if (!item || typeof item !== "object") {
      throw new ValidationError(`الفقاعة رقم ${idx + 1} غير صالحة.`, { index: idx });
    }
    const obj = item as Record<string, unknown>;
    let id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `b-${idx + 1}`;
    if (seen.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    seen.add(id);
    const extraObj =
      obj.extra && typeof obj.extra === "object" && !Array.isArray(obj.extra)
        ? (obj.extra as Record<string, unknown>)
        : {};
    return {
      id,
      kind: sanitizeBubbleKind(obj.kind),
      speaker: typeof obj.speaker === "string" ? obj.speaker : "",
      text: typeof obj.text === "string" ? obj.text : "",
      extra: extraObj,
    };
  });
}

export function mapProject(row: SqlRow): ProjectRecord {
  return {
    id: asStr(row.id),
    title: asStr(row.title),
    logline: asStr(row.logline),
    metadata: parseJsonObject(asNullableStr(row.metadata_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapChapter(row: SqlRow): ChapterRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    number: asNum(row.number, 0),
    title: asStr(row.title),
    arcName: asStr(row.arc_name),
    status: sanitizeChapterStatus(row.status),
    activeRevisionId: asNullableStr(row.active_revision_id),
    planJson: parseJsonObject(asNullableStr(row.plan_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapRevision(row: SqlRow): RevisionRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    chapterId: asStr(row.chapter_id),
    label: asStr(row.label),
    text: asStr(row.text),
    contentHash: asStr(row.content_hash),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapCharacter(row: SqlRow): CharacterRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    canonicalName: asStr(row.canonical_name),
    role: asStr(row.role, "supporting"),
    portraitUrl: asNullableStr(row.portrait_url),
    expressionsSheetUrl: asNullableStr(row.expressions_sheet_url),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapOutfit(row: SqlRow): OutfitRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    characterId: asNullableStr(row.character_id),
    name: asStr(row.name),
    description: asStr(row.description),
    referenceUrl: asNullableStr(row.reference_url),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapEnvironment(row: SqlRow): EnvironmentRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    name: asStr(row.name),
    normalizedKey: asStr(row.normalized_key),
    landmarks: asStr(row.landmarks),
    englishDesc: asStr(row.english_desc),
    lightingDefault: asStr(row.lighting_default),
    referenceUrl: asNullableStr(row.reference_url),
    referenceUpdatedAt: asNullableStr(row.reference_updated_at),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapSubLandmark(row: SqlRow): SubLandmarkRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    environmentId: asStr(row.environment_id),
    name: asStr(row.name),
    normalizedKey: asStr(row.normalized_key),
    category: sanitizeAssetCategory(row.category),
    descriptionAr: asStr(row.description_ar),
    descriptionEn: asStr(row.description_en),
    referenceUrl: asNullableStr(row.reference_url),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapPropCard(row: SqlRow): PropCardRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    name: asStr(row.name),
    normalizedKey: asStr(row.normalized_key),
    category: sanitizeAssetCategory(row.category),
    canonicalDescAr: asStr(row.canonical_desc_ar),
    canonicalDescEn: asStr(row.canonical_desc_en),
    defaultGrasp: asStr(row.default_grasp, "palm-cradle"),
    heroImageUrl: asNullableStr(row.hero_image_url),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapPanel(row: SqlRow): PanelRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    chapterId: asStr(row.chapter_id),
    orderIndex: asNum(row.order_index, 0),
    sceneIndex: asNum(row.scene_index, 0),
    environmentId: asNullableStr(row.environment_id),
    subLandmarkId: asNullableStr(row.sub_landmark_id),
    shotType: asStr(row.shot_type),
    action: asStr(row.action),
    englishVisualPrompt: asStr(row.english_visual_prompt),
    graspType: asStr(row.grasp_type, "rest"),
    activePropName: asStr(row.active_prop_name),
    imageUrl: asNullableStr(row.image_url),
    naturalWidth: asNullableNum(row.natural_width),
    naturalHeight: asNullableNum(row.natural_height),
    gateStatus: asStr(row.gate_status, "pending"),
    bubbles: parseBubblesJson(asNullableStr(row.bubbles_json)),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapWorldFact(row: SqlRow): WorldFactRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    fact: asStr(row.fact),
    category: asStr(row.category, "world"),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}

export function mapMotionRule(row: SqlRow): MotionRuleRecord {
  return {
    id: asStr(row.id),
    projectId: asStr(row.project_id),
    shotName: asStr(row.shot_name),
    description: asStr(row.description),
    extra: parseJsonObject(asNullableStr(row.extra_json)),
    version: asNum(row.version, 1),
    createdAt: asStr(row.created_at),
    updatedAt: asStr(row.updated_at),
    deletedAt: asNullableStr(row.deleted_at),
  };
}
