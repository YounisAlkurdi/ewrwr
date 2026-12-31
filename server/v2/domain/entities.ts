import crypto from "node:crypto";
import { ValidationError } from "./errors";

export type ChapterStatus = "planning" | "drafting" | "review" | "canon";
export type AssetCategory =
  | "side-landmark"
  | "physical-barrier"
  | "vehicle"
  | "prop"
  | "light-source";
export type BubbleKind = "speech" | "thought" | "narration" | "sfx";

export interface BaseEntity {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ProjectRecord extends BaseEntity {
  title: string;
  logline: string;
  metadata: Record<string, unknown>;
}

export interface ChapterRecord extends BaseEntity {
  projectId: string;
  number: number;
  title: string;
  arcName: string;
  status: ChapterStatus;
  activeRevisionId: string | null;
  planJson: Record<string, unknown>;
}

export interface RevisionRecord extends BaseEntity {
  projectId: string;
  chapterId: string;
  label: string;
  text: string;
  contentHash: string;
}

export interface BubbleRecord {
  id: string;
  kind: BubbleKind;
  speaker: string;
  text: string;
  extra: Record<string, unknown>;
}

export interface PanelRecord extends BaseEntity {
  projectId: string;
  chapterId: string;
  orderIndex: number;
  sceneIndex: number;
  environmentId: string | null;
  subLandmarkId: string | null;
  shotType: string;
  action: string;
  englishVisualPrompt: string;
  graspType: string;
  activePropName: string;
  imageUrl: string | null;
  naturalWidth: number | null;
  naturalHeight: number | null;
  gateStatus: string;
  bubbles: BubbleRecord[];
  extra: Record<string, unknown>;
}

export interface CharacterRecord extends BaseEntity {
  projectId: string;
  canonicalName: string;
  role: string;
  portraitUrl: string | null;
  expressionsSheetUrl: string | null;
  extra: Record<string, unknown>;
}

export interface OutfitRecord extends BaseEntity {
  projectId: string;
  characterId: string | null;
  name: string;
  description: string;
  referenceUrl: string | null;
  extra: Record<string, unknown>;
}

export interface EnvironmentRecord extends BaseEntity {
  projectId: string;
  name: string;
  normalizedKey: string;
  landmarks: string;
  englishDesc: string;
  lightingDefault: string;
  referenceUrl: string | null;
  referenceUpdatedAt: string | null;
  extra: Record<string, unknown>;
}

export interface SubLandmarkRecord extends BaseEntity {
  projectId: string;
  environmentId: string;
  name: string;
  normalizedKey: string;
  category: AssetCategory;
  descriptionAr: string;
  descriptionEn: string;
  referenceUrl: string | null;
  extra: Record<string, unknown>;
}

export interface PropCardRecord extends BaseEntity {
  projectId: string;
  name: string;
  normalizedKey: string;
  category: AssetCategory;
  canonicalDescAr: string;
  canonicalDescEn: string;
  defaultGrasp: string;
  heroImageUrl: string | null;
  extra: Record<string, unknown>;
}

export interface WorldFactRecord extends BaseEntity {
  projectId: string;
  fact: string;
  category: string;
  extra: Record<string, unknown>;
}

export interface MotionRuleRecord extends BaseEntity {
  projectId: string;
  shotName: string;
  description: string;
  extra: Record<string, unknown>;
}

export interface AuditLogEntry {
  id: number;
  projectId: string | null;
  entityType: string;
  entityId: string;
  action: "create" | "update" | "soft_delete" | "restore" | "migrate";
  version: number | null;
  detail: string;
  createdAt: string;
}

export interface ProjectSnapshot {
  project: ProjectRecord;
  chapters: Array<
    ChapterRecord & {
      revisions: RevisionRecord[];
      panels: PanelRecord[];
    }
  >;
  characters: CharacterRecord[];
  outfits: OutfitRecord[];
  environments: Array<
    EnvironmentRecord & {
      subLandmarks: SubLandmarkRecord[];
    }
  >;
  propCards: PropCardRecord[];
  worldFacts: WorldFactRecord[];
  motionRules: MotionRuleRecord[];
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function computeContentHash(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex").slice(0, 24);
}

/**
 * Normalizes Arabic & Latin names for deduplication (strips diacritics, zero-width chars,
 * extra spaces, and unifies Alef/Yaa/Taa Marbouta forms).
 */
export function normalizeEntityKey(raw: string): string {
  return String(raw || "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\uFEFF\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function assertNonEmptyString(value: unknown, fieldName: string, maxLen = 400): string {
  if (typeof value !== "string") {
    throw new ValidationError(`الحقل "${fieldName}" يجب أن يكون نصاً.`, { field: fieldName });
  }
  const cleaned = value.trim();
  if (!cleaned) {
    throw new ValidationError(`الحقل "${fieldName}" لا يمكن أن يكون فارغاً.`, { field: fieldName });
  }
  if (cleaned.length > maxLen) {
    throw new ValidationError(`الحقل "${fieldName}" يتجاوز الحد الأقصى (${maxLen}).`, { field: fieldName });
  }
  return cleaned;
}

export function assertSafeMediaUrl(value: unknown, fieldName = "imageUrl"): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") {
    throw new ValidationError(`الرابط "${fieldName}" غير صالح.`, { field: fieldName });
  }
  const t = value.trim();
  if (!t) return null;
  // Block javascript:, data:text/html, vbscript:, etc.
  if (t.startsWith("https://") || t.startsWith("http://") || t.startsWith("/api/media/")) {
    return t;
  }
  throw new ValidationError(`مخطط الرابط غير مسموح في "${fieldName}".`, { field: fieldName });
}

export function assertSafeId(value: unknown, fieldName = "id"): string {
  const s = assertNonEmptyString(value, fieldName, 160);
  if (/[\0\r\n]/.test(s)) {
    throw new ValidationError(`المعرّف "${fieldName}" يحتوي رموزاً غير مسموحة.`, { field: fieldName });
  }
  return s;
}

export function assertChapterNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 999) {
    throw new ValidationError("رقم الفصل يجب أن يكون عدداً صحيحاً بين 0 و999.", { field: "chapterNumber" });
  }
  return value;
}

export function assertPositiveVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ValidationError("رقم الإصدار (version) يجب أن يكون عدداً صحيحاً موجباً.", { field: "version" });
  }
  return value;
}

export function isPermanentCloudUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.trim().startsWith("https://");
}

export function sanitizeAssetCategory(raw: unknown): AssetCategory {
  if (
    raw === "side-landmark" ||
    raw === "physical-barrier" ||
    raw === "vehicle" ||
    raw === "prop" ||
    raw === "light-source"
  ) {
    return raw;
  }
  return "prop";
}

export function sanitizeChapterStatus(raw: unknown): ChapterStatus {
  if (raw === "planning" || raw === "drafting" || raw === "review" || raw === "canon") {
    return raw;
  }
  return "planning";
}

export function sanitizeBubbleKind(raw: unknown): BubbleKind {
  if (raw === "speech" || raw === "thought" || raw === "narration" || raw === "sfx") {
    return raw;
  }
  return "speech";
}

export function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function parseBubblesJson(raw: string | null | undefined): BubbleRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === "object"))
      .map((b, i) => ({
        id: typeof b.id === "string" && b.id.trim() ? b.id.trim() : `b-auto-${i}`,
        kind: sanitizeBubbleKind(b.kind),
        speaker: typeof b.speaker === "string" ? b.speaker : "",
        text: typeof b.text === "string" ? b.text : "",
        extra:
          b.extra && typeof b.extra === "object" && !Array.isArray(b.extra)
            ? (b.extra as Record<string, unknown>)
            : {},
      }));
  } catch {
    return [];
  }
}
