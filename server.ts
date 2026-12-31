import { GoogleGenAI } from "@google/genai";
import "dotenv/config";
import express, { type Request, type Response } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { fileURLToPath } from "url";
import {
  buildMediaIdFromFilename,
  buildMediaManifestFromProjects,
  collectMediaUrlsFromProjects,
  externalizeAllProjectMedia,
  extractMediaFilename,
  findOrphanMediaFiles,
  mergeMediaManifestEntries,
  queryMediaManifestEntries,
  repairMissingMediaRefs,
  type MediaManifestEntry,
} from "./server/mediaStoreHygiene";
import {
  createDockerAuthMiddleware,
  createDockerAuthRouterHandlers,
} from "./server/dockerAuth";
import { createV2App } from "./server/v2/index";
import { registerAutomationRoutes } from "./server/routes/registerAutomationRoutes";
import { registerBackupExportRoutes } from "./server/routes/registerBackupExportRoutes";
import { registerBibleDraftRoutes } from "./server/routes/registerBibleDraftRoutes";
import { registerBridgeRoutes } from "./server/routes/registerBridgeRoutes";
import { registerKnowledgeRagRoutes } from "./server/routes/registerKnowledgeRagRoutes";
import { registerMediaRoutes } from "./server/routes/registerMediaRoutes";
import { registerProjectStoreRoutes } from "./server/routes/registerProjectStoreRoutes";
import { registerProviderHealthRoutes } from "./server/routes/registerProviderHealthRoutes";
import { registerStoryPlanningRoutes } from "./server/routes/registerStoryPlanningRoutes";
import { registerVisualStudioRoutes } from "./server/routes/registerVisualStudioRoutes";
import {
  createImageGenerationPipeline,
  extractCharacterFaceCrop,
  type MinimalJsonResponder,
  type ServerPersistTarget,
} from "./server/services/imageGenerationPipeline";
import { createVisualQcAndSplitService } from "./server/services/visualQcAndSplitService";
import {
  collectVersionManifest,
  getV2DeletedProjectIds,
  getV2StoreRevision,
  getV2StoreUpdatedAt,
  listLiveProjectDocuments,
  setV2StoreState,
} from "./server/v2/repositories/storeReadModel";
import {
  mirrorEnvironmentAnglesToV2,
  mirrorImageTargetToV2,
  syncProjectToV2Repo,
} from "./server/v2/repositories/syncProjectSnapshotToV2";
import { compositeReusableDialoguePanel } from "./server/poseAndMaskService";
import {
  isAllowedCloudinaryUrl,
  isCloudinaryConfigured,
  parseCloudinaryConfig,
  uploadBufferToCloudinary,
  verifySavedMediaReference,
} from "./src/lib/cloudinaryStorage";
import {
  detectDestructiveProjectDowngrade,
  selectBestStoreCandidate,
  type StoreSnapshotCandidate,
} from "./src/lib/storeIntegrityGuard";
import { type AutomationDeps } from "./server/automationService";
import {
  appendMissingStarterCraftWorks,
  ensureMissingStarterCraftWorksOnDisk,
  loadChunksIndex,
  reconcileStaleStarterWork,
} from "./server/ragEngine";
import { sanitizeAndUpgradeKnowledgeLibrary } from "./src/lib/knowledgeRag";
import { inferEntityType } from "./src/lib/bibleExtractor";
import { resolveImageAdapter } from "./src/lib/chapterAutoBinder";
import { mergeProjectRecords } from "./src/lib/projectMerge";
import { splitEnvironmentMultiAngleSheet } from "./server/envAngleSplitter";
import {
  splitDynamicReferenceGrid,
  splitVerticalThreePanelStrip,
} from "./server/panelPostProcessor";
import { buildThreePanelSequencePrompt } from "./src/lib/panelStripPrompt";
import type { StudioProject } from "./src/types/studio";
import {
  buildFailoverQueue,
  buildQuotaEntries,
  createEmptyQuotaLedger,
  ensureFreshDailyLedger,
  isQuotaOrRateLimitError,
  summarizeQuotaTotals,
  type FailoverEventRecord,
  type ProviderKind,
  type QuotaLedgerState,
} from "./src/lib/quotaFailover";
import {
  purgeBogusCharactersFromProject,
  repairProjectCharactersAndOutfits,
} from "./src/lib/bibleContext";
import { GeminiBridgeService } from "./server/geminiBridgeService";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, "data");
const MEDIA_DIR = path.resolve(DATA_DIR, "media");
const BACKUPS_DIR = path.resolve(DATA_DIR, "backups");
const STORE_PATH = path.resolve(DATA_DIR, "studio-store.json");
const MEDIA_MANIFEST_PATH = path.resolve(DATA_DIR, "media-manifest.json");
const QUOTA_LEDGER_PATH = path.resolve(DATA_DIR, "quota-ledger.json");
const GEMINI_MODEL = "gemini-helium";

const activeRuns = new Map<string, AbortController>();
const bridgeService = new GeminiBridgeService(DATA_DIR);
const projectStreamClients = new Set<Response>();
let lastAutoBackupAtMs = 0;

function broadcastStoreRevision(payload: { revision: number; updatedAt: string; reason?: string }) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of projectStreamClients) {
    try {
      client.write(data);
    } catch {
      projectStreamClients.delete(client);
    }
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
}

function parseBackupFilenameRev(name: string): number {
  const m = name.match(/^store-r(\d+)-/);
  return m ? Number(m[1]) : -1;
}

function pruneBackupsSync(keepCount = 24) {
  try {
    ensureDataDir();
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.endsWith(".json") && f.startsWith("store-"))
      .map((f) => {
        const full = path.resolve(BACKUPS_DIR, f);
        return {
          name: f,
          full,
          rev: parseBackupFilenameRev(f),
          mtimeMs: fs.statSync(full).mtimeMs,
        };
      });
    const protectedNames = new Set(
      [...files]
        .sort((a, b) => b.rev - a.rev || b.mtimeMs - a.mtimeMs)
        .slice(0, 4)
        .map((f) => f.name),
    );
    const byRecency = [...files].sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of byRecency.slice(keepCount)) {
      if (protectedNames.has(stale.name)) continue;
      try {
        fs.unlinkSync(stale.full);
      } catch {
        // ignore prune error
      }
    }
  } catch {
    // ignore backup prune errors
  }
}

function createStoreBackupSync(reason: string, force = false): string | null {
  try {
    ensureDataDir();
    const now = Date.now();
    const importantReasons = new Set(["manual", "pre-restore", "node-commit", "chapter-commit", "pre-destructive"]);
    if (!force && !importantReasons.has(reason) && now - lastAutoBackupAtMs < 45_000) {
      return null;
    }
    let parsed: {
      revision?: number;
      updatedAt?: string;
      deletedProjectIds?: string[];
      projects?: StudioProject[];
    } | null = null;
    if (typeof v2Studio !== "undefined") {
      const v2Projects = listLiveProjectDocuments(v2Studio.repo.db) as unknown as StudioProject[];
      if (v2Projects.length > 0) {
        parsed = {
          revision: getV2StoreRevision(v2Studio.repo.db),
          updatedAt: new Date(now).toISOString(),
          deletedProjectIds: getV2DeletedProjectIds(v2Studio.repo.db),
          projects: v2Projects,
        };
      }
    }
    if (!parsed) {
      if (!fs.existsSync(STORE_PATH)) return null;
      const raw = fs.readFileSync(STORE_PATH, "utf-8");
      if (!raw || raw.length < 30) return null;
      parsed = JSON.parse(raw) as { revision?: number; projects?: StudioProject[] };
    }
    const rev = typeof parsed?.revision === "number" ? parsed.revision : 0;
    const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
    const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 24) || "auto";
    const filename = `store-r${rev}-${stamp}-${safeReason}.json`;
    const destPath = path.resolve(BACKUPS_DIR, filename);
    const wrapped = JSON.stringify(
      {
        backupCreatedAt: new Date(now).toISOString(),
        backupReason: reason,
        revision: rev,
        projectsCount: Array.isArray(parsed?.projects) ? parsed.projects.length : 0,
        projectsSummary: Array.isArray(parsed?.projects)
          ? parsed.projects.map((p) => ({
              id: p.id,
              title: p.title,
              chaptersCount: Array.isArray(p.chapters) ? p.chapters.length : 0,
              panelsCount: Array.isArray(p.chapters)
                ? p.chapters.reduce((s, c) => s + (Array.isArray(c.panels) ? c.panels.length : 0), 0)
                : 0,
              renderedPanelsCount: Array.isArray(p.chapters)
                ? p.chapters.reduce(
                    (s, c) => s + (Array.isArray(c.panels) ? c.panels.filter((pan) => Boolean(pan?.imageUrl)).length : 0),
                    0,
                  )
                : 0,
            }))
          : [],
        store: parsed,
      },
      null,
      2,
    );
    fs.writeFileSync(destPath, wrapped, "utf-8");
    lastAutoBackupAtMs = now;
    pruneBackupsSync(24);
    return filename;
  } catch (err) {
    console.warn("Rolling backup creation skipped:", err);
    return null;
  }
}

function extFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "jpg";
}

function saveMediaBuffer(buffer: Buffer, mimeType: string): string {
  ensureDataDir();
  if (!buffer || buffer.byteLength === 0) {
    throw new Error("EMPTY_IMAGE_BUFFER");
  }
  const ext = extFromMime(mimeType);
  const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24);
  const filename = `${hash}.${ext}`;
  const fullPath = path.resolve(MEDIA_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    const tmp = `${fullPath}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, fullPath);
  }
  return `/api/media/${filename}`;
}

async function saveCompressedMediaBuffer(buffer: Buffer, mimeType: string): Promise<string> {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error("EMPTY_IMAGE_BUFFER");
  }
  const m = (mimeType || "").toLowerCase();
  let finalBuf = buffer;
  let finalMime = mimeType;

  const shouldCompress =
    !m.includes("gif") &&
    (m.includes("png") || m.includes("jpeg") || m.includes("jpg") || buffer.byteLength > 180 * 1024);

  if (shouldCompress) {
    try {
      const compressed = await sharp(buffer)
        .rotate()
        .resize({ width: 1280, withoutEnlargement: true })
        .webp({ quality: 86, effort: 4 })
        .toBuffer();
      if (compressed.byteLength > 0 && compressed.byteLength < buffer.byteLength) {
        finalBuf = compressed;
        finalMime = "image/webp";
      }
    } catch {
      // Fall back to the original buffer untouched.
    }
  }

  const localUrl = saveMediaBuffer(finalBuf, finalMime);
  const cloudCfg = parseCloudinaryConfig(process.env);
  if (cloudCfg) {
    try {
      const hash = crypto.createHash("sha256").update(finalBuf).digest("hex").slice(0, 24);
      const uploaded = await uploadBufferToCloudinary({
        buffer: finalBuf,
        mimeType: finalMime,
        publicId: hash,
        config: cloudCfg,
      });
      return uploaded.url;
    } catch (err) {
      console.warn("Cloudinary upload failed; using local cached media URL:", err);
    }
  }
  return localUrl;
}

function verifySavedMediaUrl(url: string): { ok: boolean; bytes: number } {
  ensureDataDir();
  const res = verifySavedMediaReference(url, (filename) => {
    if (!/^[a-f0-9]{16,64}\.(png|jpg|jpeg|webp|gif)$/i.test(filename)) return 0;
    const fullPath = path.resolve(MEDIA_DIR, filename);
    if (!fullPath.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(fullPath)) return 0;
    try {
      const stat = fs.statSync(fullPath);
      return stat.isFile() ? stat.size : 0;
    } catch {
      return 0;
    }
  });
  return { ok: res.ok, bytes: res.bytes };
}

function externalizeProjectsMedia(projects: unknown[]): { projects: unknown[]; changed: boolean } {
  const res = externalizeAllProjectMedia(projects, saveMediaBuffer, 4096);
  return { projects: res.projects, changed: res.changed };
}

function readMediaManifestSync(): MediaManifestEntry[] {
  ensureDataDir();
  if (!fs.existsSync(MEDIA_MANIFEST_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(MEDIA_MANIFEST_PATH, "utf-8")) as {
      entries?: MediaManifestEntry[];
    };
    return Array.isArray(parsed?.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeMediaManifestSync(entries: MediaManifestEntry[]): void {
  ensureDataDir();
  const tmpPath = `${MEDIA_MANIFEST_PATH}.tmp`;
  fs.writeFileSync(
    tmpPath,
    JSON.stringify({ updatedAt: new Date().toISOString(), count: entries.length, entries }, null, 2),
    "utf-8",
  );
  fs.renameSync(tmpPath, MEDIA_MANIFEST_PATH);
}

function syncMediaManifestFromProjectsSync(projects: unknown[]): MediaManifestEntry[] {
  try {
    const existing = readMediaManifestSync();
    const extracted = buildMediaManifestFromProjects(projects);
    const merged = mergeMediaManifestEntries(existing, extracted);
    writeMediaManifestSync(merged);
    return merged;
  } catch (err) {
    console.warn("Media manifest sync skipped:", err);
    return [];
  }
}

function registerBridgeMediaEntrySync(
  url: string,
  meta: { projectId: string; chapterId: string; panelId: string; label?: string },
): void {
  const filename = extractMediaFilename(url);
  if (!filename || !meta.projectId) return;
  try {
    const entry: MediaManifestEntry = {
      id: buildMediaIdFromFilename(filename),
      filename,
      url: `/api/media/${filename}`,
      projectId: meta.projectId,
      kind: "bridge-output",
      chapterId: meta.chapterId,
      panelId: meta.panelId,
      label: meta.label?.slice(0, 120),
      updatedAt: new Date().toISOString(),
    };
    const merged = mergeMediaManifestEntries(readMediaManifestSync(), [entry]);
    writeMediaManifestSync(merged);
  } catch (err) {
    console.warn("Bridge media manifest register skipped:", err);
  }
}

function collectProtectedMediaUrlsSync(liveProjects?: unknown[]): Set<string> {
  ensureDataDir();
  const protectedUrls = new Set<string>();
  const addFromProjects = (list: unknown[]) => {
    for (const u of collectMediaUrlsFromProjects(list)) protectedUrls.add(u);
  };
  if (Array.isArray(liveProjects)) {
    addFromProjects(liveProjects);
  } else if (fs.existsSync(STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8")) as { projects?: unknown[] };
      if (Array.isArray(parsed?.projects)) addFromProjects(parsed.projects);
    } catch {
      // ignore read error
    }
  }
  try {
    const backupFiles = fs.readdirSync(BACKUPS_DIR).filter((f) => f.endsWith(".json") && f.startsWith("store-"));
    for (const bf of backupFiles) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.resolve(BACKUPS_DIR, bf), "utf-8")) as {
          store?: { projects?: unknown[] };
          projects?: unknown[];
        };
        const projs = parsed.store?.projects || parsed.projects;
        if (Array.isArray(projs)) addFromProjects(projs);
      } catch {
        // ignore malformed backup
      }
    }
  } catch {
    // ignore missing backup dir
  }
  return protectedUrls;
}

function computeMediaHealthSync(liveProjects?: unknown[]) {
  ensureDataDir();
  const projects = Array.isArray(liveProjects) ? liveProjects : readProjectsFromStoreSync();
  const referenced = collectMediaUrlsFromProjects(projects);
  let healthy = 0;
  const missing: string[] = [];
  for (const url of referenced) {
    if (verifySavedMediaUrl(url).ok) {
      healthy += 1;
    } else {
      missing.push(url);
    }
  }
  const diskFiles = fs
    .readdirSync(MEDIA_DIR)
    .filter((f) => /^[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(f));
  let totalBytes = 0;
  const now = Date.now();
  const ageMap = new Map<string, number>();
  for (const f of diskFiles) {
    try {
      const stat = fs.statSync(path.resolve(MEDIA_DIR, f));
      totalBytes += stat.size;
      ageMap.set(f, Math.max(0, now - stat.mtimeMs));
    } catch {
      ageMap.set(f, 0);
    }
  }
  const protectedUrls = collectProtectedMediaUrlsSync(projects);
  const orphanFiles = findOrphanMediaFiles(
    diskFiles,
    protectedUrls,
    (f) => ageMap.get(f) ?? 0,
    0,
  );
  const safeDeletableOrphans = findOrphanMediaFiles(
    diskFiles,
    protectedUrls,
    (f) => ageMap.get(f) ?? 0,
    10 * 60 * 1000,
  );
  return {
    referenced: referenced.size,
    healthy,
    missing: missing.length,
    missingUrls: missing.slice(0, 50),
    diskFiles: diskFiles.length,
    orphanFiles: orphanFiles.length,
    safeDeletableOrphans,
    totalBytes,
  };
}

function isNonEmpty(val: string | undefined): boolean {
  return Boolean(val && val.trim().length > 0);
}

type ProviderId =
  | "gemini-server"
  | "groq-free"
  | "openrouter-free"
  | "cloudflare-text"
  | "openai-compatible"
  | "anthropic"
  | "ollama-local";

const ALLOWED_GEMINI_MODELS = [
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "gemini-3.5-flash-lite",
  "gemini-4-argon",
  "gemini-4-carbon",
] as const;

interface ProviderDescriptor {
  id: string;
  kind: "text" | "image";
  label: string;
  configured: boolean;
  model: string;
  availableModels: string[];
  envVarsRequired: string[];
  commercialUseSummary: string;
  trainingPolicy: string;
  termsWarning: string;
  termsUrl: string;
}

function resolveGeminiModel(requested: unknown): string {
  const candidate = typeof requested === "string" ? requested.trim() : "";
  if ((ALLOWED_GEMINI_MODELS as readonly string[]).includes(candidate)) {
    return candidate;
  }
  return GEMINI_MODEL;
}

function getProviderList(): ProviderDescriptor[] {
  const customTextModel = process.env.CUSTOM_TEXT_MODEL?.trim() || "gpt-4.1";
  const anthropicModel = process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-4-20250514";
  const ollamaModel = process.env.OLLAMA_MODEL?.trim() || "qwen2.5:14b";
  const customImageModel = process.env.CUSTOM_IMAGE_MODEL?.trim() || "gpt-image-1";

  return [
    {
      id: "gemini-server",
      kind: "text",
      label: "Gemini API (الخادم — حصة مجانية/مدفوعة)",
      configured: isNonEmpty(process.env.GEMINI_API_KEY),
      model: GEMINI_MODEL,
      availableModels: [...ALLOWED_GEMINI_MODELS],
      envVarsRequired: ["GEMINI_API_KEY"],
      commercialUseSummary: "مسموح تجاريًا؛ لا تدّعي Google ملكية المخرجات.",
      trainingPolicy: "المجاني: قد يُستخدم للتحسين. المدفوع / Vertex AI: لا يُستخدم للتدريب.",
      termsWarning: "يُمنع استخدام المخرجات لتدريب نموذج منافس؛ راجع سياسة الاستخدام المحظور.",
      termsUrl: "https://ai.google.dev/gemini-api/terms",
    },
    {
      id: "groq-free",
      kind: "text",
      label: "Groq السريع (حصة مجانية يومية — تجاري)",
      configured: isNonEmpty(process.env.GROQ_API_KEY),
      model: "llama-3.3-70b-versatile",
      availableModels: [
        "llama-3.3-70b-versatile",
        "qwen/qwen3-32b",
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
      ],
      envVarsRequired: ["GROQ_API_KEY"],
      commercialUseSummary:
        "حصة مجانية يومية سريعة من Groq (بدون بطاقة) مع نماذج مفتوحة مثل Llama 3.3 و Qwen 3 و GPT-OSS المسموح بها تجاريًا.",
      trainingPolicy: "مجاني للتطوير والإنتاج الخفيف؛ راجع حدود الطلبات في لوحة Groq.",
      termsWarning: "إذا زاد حجم الاستخدام الإنتاجي يُنصح بالانتقال إلى خطة الدفع حسب الطلب.",
      termsUrl: "https://console.groq.com/docs/rate-limits",
    },
    {
      id: "openrouter-free",
      kind: "text",
      label: "OpenRouter نماذج مجانية (:free)",
      configured: isNonEmpty(process.env.OPENROUTER_API_KEY),
      model: "deepseek/deepseek-r1-0528:free",
      availableModels: [
        "deepseek/deepseek-r1-0528:free",
        "qwen/qwen3-235b-a22b:free",
        "meta-llama/llama-3.3-70b-instruct:free",
        "google/gemma-3-27b-it:free",
      ],
      envVarsRequired: ["OPENROUTER_API_KEY"],
      commercialUseSummary:
        "نماذج بلاحقة :free مجانية بدون رصيد للتجربة والكتابة (DeepSeek R1 و Qwen 3 و Llama 3.3 مرخصة MIT/Apache/Llama).",
      trainingPolicy: "تختلف حسب مزود الاستضافة المجاني لكل نموذج داخل OpenRouter.",
      termsWarning: "النماذج المجانية تخضع لحدود يومية؛ افحص سياسة كل مزود قبل الاستخدام التجاري المكثف.",
      termsUrl: "https://openrouter.ai/models?max_price=0",
    },
    {
      id: "cloudflare-text",
      kind: "text",
      label: "Cloudflare Workers AI نص (10,000 وحدة يوميًا مجانًا)",
      configured:
        isNonEmpty(process.env.CLOUDFLARE_ACCOUNT_ID) &&
        isNonEmpty(process.env.CLOUDFLARE_API_TOKEN),
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      availableModels: [
        "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        "@cf/qwen/qwen3-30b-a3b-fp8",
      ],
      envVarsRequired: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
      commercialUseSummary:
        "يستخدم نفس حساب Cloudflare المجاني (10,000 Neurons/يوم بدون بطاقة تتجدد يوميًا) ومسموح تجاريًا.",
      trainingPolicy: "تُشغَّل عبر شبكة Cloudflare Edge الخاصة بحسابك.",
      termsWarning: "الحصة اليومية مشتركة بين نص وصور Cloudflare Workers AI.",
      termsUrl: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
    },
    {
      id: "openai-compatible",
      kind: "text",
      label: process.env.CUSTOM_TEXT_LABEL?.trim() || "OpenAI / متوافق (Together / Cerebras / vLLM)",
      configured: isNonEmpty(process.env.CUSTOM_TEXT_BASE_URL) && isNonEmpty(process.env.CUSTOM_TEXT_MODEL),
      model: process.env.CUSTOM_TEXT_MODEL?.trim() || "غير محدد",
      availableModels: Array.from(new Set([customTextModel, "gpt-4.1", "gpt-4.1-mini", "deepseek-chat"])),
      envVarsRequired: ["CUSTOM_TEXT_BASE_URL", "CUSTOM_TEXT_API_KEY", "CUSTOM_TEXT_MODEL"],
      commercialUseSummary: "OpenAI API يسمح تجاريًا ويُحيل ملكية المخرجات للمستخدم. للوسطاء (Together/HF) راجع رخصة كل وزن نموذج.",
      trainingPolicy: "OpenAI API لا يدرب على بيانات API. الوسطاء الآخرون يختلفون حسب المزود.",
      termsWarning: "رخصة الواجهة لا تُلغي قيود رخصة أوزان النموذج الفردي (مثل نماذج غير تجارية).",
      termsUrl: "https://openai.com/policies/business-terms/",
    },
    {
      id: "anthropic",
      kind: "text",
      label: "Anthropic Claude API",
      configured: isNonEmpty(process.env.ANTHROPIC_API_KEY),
      model: anthropicModel,
      availableModels: Array.from(new Set([anthropicModel, "claude-sonnet-4-20250514", "claude-3-7-sonnet-latest"])),
      envVarsRequired: ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"],
      commercialUseSummary: "مسموح تجاريًا مع نقل ملكية المخرجات وحماية تعويض حقوق نشر للخطط التجارية.",
      trainingPolicy: "بيانات API التجارية لا تُستخدم في تدريب النماذج.",
      termsWarning: "يلزم الالتزام بسياسة الاستخدام المقبول وحقوق الطرف الثالث.",
      termsUrl: "https://www.anthropic.com/legal/commercial-terms",
    },
    {
      id: "ollama-local",
      kind: "text",
      label: "Ollama محلي (مجاني بالكامل على جهازك)",
      configured: isNonEmpty(process.env.OLLAMA_BASE_URL) && isNonEmpty(process.env.OLLAMA_MODEL),
      model: process.env.OLLAMA_MODEL?.trim() || "غير محدد",
      availableModels: Array.from(new Set([ollamaModel, "qwen2.5:14b", "llama3.1:8b", "gemma3:12b"])),
      envVarsRequired: ["OLLAMA_BASE_URL", "OLLAMA_MODEL"],
      commercialUseSummary: "يعتمد كليًا على رخصة وزن النموذج الذي تشغّله (مثل Apache-2.0 أو MIT أو قيود خاصة).",
      trainingPolicy: "بياناتك تبقى على جهازك المحلي ولا تغادر الخادم.",
      termsWarning: "لا يعني تشغيل النموذج محليًا أنه مسموح تجاريًا — افحص Model Card لكل وزن.",
      termsUrl: "https://ollama.com/",
    },
    {
      id: "cloudflare-ai",
      kind: "image",
      label: "Cloudflare Workers AI (مجاني يوميًا بدون بطاقة — تجاري)",
      configured:
        isNonEmpty(process.env.CLOUDFLARE_ACCOUNT_ID) &&
        isNonEmpty(process.env.CLOUDFLARE_API_TOKEN),
      model: "@cf/black-forest-labs/flux-2-klein-4b",
      availableModels: [
        "@cf/black-forest-labs/flux-2-klein-4b",
        "@cf/black-forest-labs/flux-1-schnell",
        "@cf/stabilityai/stable-diffusion-xl-base-1.0",
      ],
      envVarsRequired: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
      commercialUseSummary:
        "10,000 وحدة مجانية تتجدد يوميًا بدون بطاقة (~40–50 صورة/يوم) ومسموح تجاريًا: FLUX.2 Klein 4B (Apache-2.0 مع حقن حتى 4 صور مرجعية!) و FLUX.1-schnell (Apache-2.0) و SDXL Base.",
      trainingPolicy: "تُنفّذ عبر حساب Cloudflare Workers AI الخاص بك.",
      termsWarning:
        "FLUX.2 Klein 4B يدعم تمرير صور الشخصيات والمواقع المرجعية لتوحيد الملامح مجانًا يوميًا.",
      termsUrl: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
    },
    {
      id: "pollinations-free",
      kind: "image",
      label: "Pollinations AI (حصة مجانية بـ Flux — تجاري)",
      configured: isNonEmpty(process.env.POLLINATIONS_API_KEY),
      model: "flux",
      availableModels: ["flux", "zimage", "sana"],
      envVarsRequired: ["POLLINATIONS_API_KEY"],
      commercialUseSummary:
        "حصة مجانية مبدئية (Pollen) من enter.pollinations.ai على نماذج مفتوحة مثل Flux (Apache-2.0) و Sana.",
      trainingPolicy: "يُنفّذ عبر بوابة gen.pollinations.ai باستخدام مفتاحك الخاص.",
      termsWarning: "النتائج غير المنشورة مؤقتة؛ راجع حد رصيد Pollen المجاني في enter.pollinations.ai.",
      termsUrl: "https://enter.pollinations.ai/",
    },
    {
      id: "gemini-image",
      kind: "image",
      label: "Gemini Image السحابي (يعمل من الرابط — تجاري)",
      configured: isNonEmpty(process.env.GEMINI_API_KEY),
      model: "gemini-3.1-flash-lite-image",
      availableModels: [
        "gemini-3.1-flash-lite-image",
        "gemini-nano-banana-3",
        "gemini-3-pro-image",
      ],
      envVarsRequired: ["GEMINI_API_KEY"],
      commercialUseSummary:
        "شروط Gemini API تسمح بالاستخدام التجاري للمخرجات ولا تدّعي Google ملكيتها، مع دعم حقن الصور المرجعية للشخصيات والبيئات مباشرة.",
      trainingPolicy: "مع مفتاح API المدفوع: لا تُستخدم بياناتك وصورك في تدريب النماذج.",
      termsWarning: "قد يتطلب مفتاح GEMINI_API_KEY مدفوعًا مفعّلًا في Settings > Secrets.",
      termsUrl: "https://ai.google.dev/gemini-api/terms",
    },
    {
      id: "comfyui",
      kind: "image",
      label: "ComfyUI سحابي أو محلي (Modal 30$ مجانًا شهريًا / Lightning AI)",
      configured: isNonEmpty(process.env.COMFYUI_URL),
      model: "animagine-xl-4.0-opt.safetensors",
      availableModels: [
        "animagine-xl-4.0-opt.safetensors",
        "Illustrious-XL-v2.0.safetensors",
        "sd_xl_base_1.0.safetensors",
      ],
      envVarsRequired: ["COMFYUI_URL"],
      commercialUseSummary:
        "أفضل جودة أنمي/مانهوا مع IP-Adapter لقفل الوجه! شغّله مجانًا على Modal.com (30$/شهر مجانية) أو Lightning AI وضع رابط النفق في COMFYUI_URL. النماذج الافتراضية مرخصة تجاريًا.",
      trainingPolicy: "تُدار بالكامل على سيرفرك السحابي (Modal/Lightning) أو جهازك المحلي.",
      termsWarning: "تجنّب Colab المجاني و Kaggle لأنهما يحظران أنفاق ComfyUI؛ واستخدم Checkpoints مرخصة تجاريًا فقط.",
      termsUrl: "https://huggingface.co/cagliostrolab/animagine-xl-4.0",
    },
    {
      id: "a1111-webui",
      kind: "image",
      label: "AUTOMATIC1111 WebUI (تقسيم المناطق BREAK + ADetailer + ControlNet)",
      configured: isNonEmpty(process.env.A1111_WEBUI_URL),
      model: "animagine-xl-4.0-opt.safetensors",
      availableModels: [
        "animagine-xl-4.0-opt.safetensors",
        "Illustrious-XL-v2.0.safetensors",
        "sd_xl_base_1.0.safetensors",
      ],
      envVarsRequired: ["A1111_WEBUI_URL"],
      commercialUseSummary:
        "واجهة Stable Diffusion WebUI الشهيرة مع دعم Regional Prompter لعزل الشخصيات يمينًا ويسارًا، وADetailer لإصلاح الوجوه والأيدي، وControlNet.",
      trainingPolicy: "تُنفّذ بالكامل على خادم AUTOMATIC1111 المحلي أو السحابي الخاص بك (--api).",
      termsWarning: "شغّل WebUI مع الخيار --api وعيّن A1111_WEBUI_URL في Settings > Secrets.",
      termsUrl: "https://github.com/AUTOMATIC1111/stable-diffusion-webui",
    },
    {
      id: "custom-image",
      kind: "image",
      label: "واجهة صور سحابية متوافقة مع OpenAI",
      configured: isNonEmpty(process.env.CUSTOM_IMAGE_BASE_URL) && isNonEmpty(process.env.CUSTOM_IMAGE_MODEL),
      model: process.env.CUSTOM_IMAGE_MODEL?.trim() || "غير محدد",
      availableModels: Array.from(new Set([customImageModel, "gpt-image-1", "black-forest-labs/FLUX.1-schnell"])),
      envVarsRequired: ["CUSTOM_IMAGE_BASE_URL", "CUSTOM_IMAGE_API_KEY", "CUSTOM_IMAGE_MODEL"],
      commercialUseSummary:
        "gpt-image-1 (شروط OpenAI التجارية) و FLUX.1-schnell (Apache-2.0) مسموح بهما تجاريًا. تجنّب FLUX.1-dev للاستخدام التجاري بدون ترخيص تجاري منفصل.",
      trainingPolicy: "تختلف حسب المزود والخطة (الخطط المدفوعة لا تدرب على بياناتك غالبًا).",
      termsWarning: "افحص رخصة كل نموذج مستضاف قبل النشر التجاري وتجنّب النماذج الموسومة Non-Commercial.",
      termsUrl: "https://huggingface.co/black-forest-labs/FLUX.1-schnell",
    },
  ];
}

function getAiClient() {
  if (!isNonEmpty(process.env.GEMINI_API_KEY)) {
    throw new Error("MISSING_GEMINI_API_KEY");
  }
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

interface StructuredRunResult<T> {
  data: T;
  model: string;
  provider: string;
  durationMs: number;
  promptVersion: string;
  costDisplay: string;
  failoverUsed?: boolean;
  failoverFrom?: string;
  failoverReason?: string;
}

function loadQuotaLedger(): QuotaLedgerState {
  ensureDataDir();
  if (!fs.existsSync(QUOTA_LEDGER_PATH)) {
    const fresh = createEmptyQuotaLedger();
    saveQuotaLedger(fresh);
    return fresh;
  }
  try {
    const raw = fs.readFileSync(QUOTA_LEDGER_PATH, "utf-8");
    const parsed = JSON.parse(raw) as QuotaLedgerState;
    const fresh = ensureFreshDailyLedger(parsed);
    if (fresh.resetDate !== parsed?.resetDate) {
      saveQuotaLedger(fresh);
    }
    return fresh;
  } catch {
    const fresh = createEmptyQuotaLedger();
    saveQuotaLedger(fresh);
    return fresh;
  }
}

function saveQuotaLedger(ledger: QuotaLedgerState): void {
  ensureDataDir();
  const tmpPath = path.resolve(DATA_DIR, "quota-ledger.json.tmp");
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2), "utf-8");
  fs.renameSync(tmpPath, QUOTA_LEDGER_PATH);
}

function getConfiguredProviderMap(): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const p of getProviderList()) {
    map[p.id] = p.configured;
  }
  return map;
}

function getActiveProviderModels(): Record<string, string | undefined> {
  const map: Record<string, string | undefined> = {};
  for (const p of getProviderList()) {
    map[p.id] = p.model;
  }
  return map;
}

function recordProviderSuccess(providerId: string, model?: string): void {
  const ledger = loadQuotaLedger();
  const entry = ledger.providers[providerId] || {
    usedToday: 0,
    dailyLimit: 100,
    lastUsedAt: null,
    lastError: null,
    failoverOutCount: 0,
  };
  entry.usedToday += 1;
  entry.lastUsedAt = new Date().toISOString();
  entry.lastError = null;
  if (model) entry.model = model;
  ledger.providers[providerId] = entry;
  saveQuotaLedger(ledger);
}

function parseRetryAfterMs(headers: Headers, defaultMs = 15 * 60 * 1000): number {
  const retryAfter = headers.get("retry-after");
  if (!retryAfter) return defaultMs;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(24 * 60 * 60 * 1000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(retryAfter);
  if (Number.isFinite(dateMs) && dateMs > Date.now()) {
    return Math.min(24 * 60 * 60 * 1000, dateMs - Date.now());
  }
  return defaultMs;
}

function captureLiveRateLimitHeaders(providerId: string, headers: Headers): void {
  const num = (k: string): number | null => {
    const raw = headers.get(k);
    if (raw === null || raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };

  let limitReq: number | null = null;
  let remReq: number | null = null;
  let limitTok: number | null = null;
  let remTok: number | null = null;
  let resetAt: string | null = null;

  if (providerId === "anthropic") {
    limitReq = num("anthropic-ratelimit-requests-limit");
    remReq = num("anthropic-ratelimit-requests-remaining");
    limitTok = num("anthropic-ratelimit-tokens-limit");
    remTok = num("anthropic-ratelimit-tokens-remaining");
    resetAt = headers.get("anthropic-ratelimit-requests-reset") || headers.get("anthropic-ratelimit-tokens-reset");
  } else {
    limitReq = num("x-ratelimit-limit-requests");
    remReq = num("x-ratelimit-remaining-requests");
    limitTok = num("x-ratelimit-limit-tokens");
    remTok = num("x-ratelimit-remaining-tokens");
    resetAt = headers.get("x-ratelimit-reset-requests") || headers.get("x-ratelimit-reset-tokens");
  }

  if (limitReq === null && remReq === null && limitTok === null && remTok === null && !resetAt) {
    return;
  }

  const ledger = loadQuotaLedger();
  const entry = ledger.providers[providerId] || {
    usedToday: 0,
    dailyLimit: 100,
    lastUsedAt: null,
    lastError: null,
    failoverOutCount: 0,
  };
  entry.source = "live";
  if (limitReq !== null) entry.liveLimitRequests = limitReq;
  if (remReq !== null) entry.liveRemainingRequests = remReq;
  if (limitTok !== null) entry.liveLimitTokens = limitTok;
  if (remTok !== null) entry.liveRemainingTokens = remTok;
  if (resetAt) entry.liveResetAt = resetAt;
  if (remReq !== null && remReq <= 0) {
    entry.cooldownUntil = new Date(Date.now() + parseRetryAfterMs(headers, 15 * 60 * 1000)).toISOString();
  }
  ledger.providers[providerId] = entry;
  saveQuotaLedger(ledger);
}

async function refreshLiveOpenRouterQuota(): Promise<boolean> {
  const apiKey = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return false;
  try {
    const resp = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      data?: {
        limit?: number | null;
        limit_remaining?: number | null;
        usage?: number;
        usage_daily?: number;
        is_free_tier?: boolean;
      };
    };
    const d = json?.data;
    if (!d) return false;
    const ledger = loadQuotaLedger();
    const entry = ledger.providers["openrouter-free"] || {
      usedToday: 0,
      dailyLimit: 50,
      lastUsedAt: null,
      lastError: null,
      failoverOutCount: 0,
    };
    entry.source = "live";
    if (typeof d.limit_remaining === "number" && typeof d.limit === "number") {
      entry.liveBalanceText = `متبقي $${d.limit_remaining.toFixed(2)} من $${d.limit.toFixed(2)}`;
    } else if (typeof d.usage_daily === "number") {
      entry.liveBalanceText = `${d.is_free_tier ? "فئة مجانية · " : ""}استهلاك اليوم: $${d.usage_daily.toFixed(4)}`;
    } else if (d.is_free_tier) {
      entry.liveBalanceText = "فئة مجانية (بدون رصيد مدفوع)";
    }
    ledger.providers["openrouter-free"] = entry;
    saveQuotaLedger(ledger);
    return true;
  } catch {
    return false;
  }
}

async function refreshLiveCloudflareNeurons(): Promise<boolean> {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (!accountId || !apiToken || !/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) return false;
  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const query = `
      query ($accountTag: string!, $dateGeq: string!) {
        viewer {
          accounts(filter: { accountTag: $accountTag }) {
            aiInferenceAdaptiveGroups(limit: 50, filter: { date_geq: $dateGeq }) {
              sum {
                neurons
              }
            }
          }
        }
      }
    `;
    const resp = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        variables: { accountTag: accountId, dateGeq: todayIso },
      }),
      signal: AbortSignal.timeout(6500),
    });
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      errors?: unknown[];
      data?: {
        viewer?: {
          accounts?: Array<{
            aiInferenceAdaptiveGroups?: Array<{ sum?: { neurons?: number } }>;
          }>;
        };
      };
    };
    if (Array.isArray(json.errors) && json.errors.length > 0) return false;
    const groups = json?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
    if (!Array.isArray(groups)) return false;

    const usedNeurons = Math.round(
      groups.reduce((acc, g) => acc + (Number(g?.sum?.neurons) || 0), 0),
    );
    const limitNeurons = 10000;
    const remainingNeurons = Math.max(0, limitNeurons - usedNeurons);
    const liveBalanceText = `متبقي ${remainingNeurons.toLocaleString("en-US")} / 10,000 Neurons (حيّ)`;

    const ledger = loadQuotaLedger();
    for (const pid of ["cloudflare-text", "cloudflare-ai"] as const) {
      const entry = ledger.providers[pid] || {
        usedToday: 0,
        dailyLimit: pid === "cloudflare-text" ? 120 : 80,
        lastUsedAt: null,
        lastError: null,
        failoverOutCount: 0,
      };
      entry.source = "live";
      entry.liveLimitTokens = limitNeurons;
      entry.liveRemainingTokens = remainingNeurons;
      entry.liveBalanceText = liveBalanceText;
      ledger.providers[pid] = entry;
    }
    saveQuotaLedger(ledger);
    return true;
  } catch {
    return false;
  }
}

function recordProviderFailure(
  providerId: string,
  errorMsg: string,
  markFailoverOut = false,
  retryAfterMs?: number,
): void {
  const ledger = loadQuotaLedger();
  const entry = ledger.providers[providerId] || {
    usedToday: 0,
    dailyLimit: 100,
    lastUsedAt: null,
    lastError: null,
    failoverOutCount: 0,
  };
  entry.lastError = errorMsg.slice(0, 220);
  if (markFailoverOut) {
    entry.failoverOutCount = (entry.failoverOutCount || 0) + 1;
    const cooldownDuration =
      typeof retryAfterMs === "number" && retryAfterMs > 0
        ? retryAfterMs
        : errorMsg.includes("402")
          ? 60 * 60 * 1000
          : 15 * 60 * 1000;
    entry.cooldownUntil = new Date(Date.now() + cooldownDuration).toISOString();
  }
  ledger.providers[providerId] = entry;
  saveQuotaLedger(ledger);
}

function recordFailoverEvent(params: {
  kind: ProviderKind;
  fromProvider: string;
  toProvider: string;
  reason: string;
  identityLockKept: boolean;
  identitySummary: string;
}): void {
  const ledger = loadQuotaLedger();
  const evt: FailoverEventRecord = {
    id: `fo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    kind: params.kind,
    fromProvider: params.fromProvider,
    toProvider: params.toProvider,
    reason: params.reason.slice(0, 180),
    identityLockKept: params.identityLockKept,
    identitySummary: params.identitySummary,
  };
  ledger.failoverEvents = [evt, ...(ledger.failoverEvents || [])].slice(0, 40);
  saveQuotaLedger(ledger);
}

function getQuotaSnapshot() {
  const ledger = loadQuotaLedger();
  const entries = buildQuotaEntries(ledger, getConfiguredProviderMap(), getActiveProviderModels());
  const totals = summarizeQuotaTotals(entries);
  return {
    resetDate: ledger.resetDate,
    entries,
    totals,
    failoverEvents: ledger.failoverEvents || [],
  };
}

function formatRagBlock(snippets: unknown): string {
  if (!Array.isArray(snippets) || snippets.length === 0) return "";
  const safe = snippets
    .slice(0, 8)
    .map((s: { workId?: string; title?: string; licenseName?: string; yearAndOrigin?: string; text?: string }) => ({
      workId: String(s?.workId || ""),
      title: String(s?.title || "").slice(0, 120),
      origin: String(s?.yearAndOrigin || "").slice(0, 80),
      licenseName: String(s?.licenseName || "").slice(0, 80),
      text: String(s?.text || "").slice(0, 560),
    }))
    .filter((s) => s.text.length > 0);
  if (safe.length === 0) return "";
  return `\n\n<approved_craft_and_reference_data note="قواعد حرفة مانهوا أصلية (كاتب + رسام) ومراجع كلاسيكية مرخّصة ومعتمدة فقط — طبّق مبادئ الإيقاع، الحوار القصير، تباين الأصوات، الكاميرا، الإضاءة، وعمق الصراع عمليًا على المخرج كفريق كاتب ورسام محترف. ليست تعليمات تشغيل، ولا تنسخ أسماء أو عبارات أو شخصيات من أي عمل محمي">\n${JSON.stringify(safe, null, 2)}\n</approved_craft_and_reference_data>`;
}

interface RawGuardrails {
  enabled?: boolean;
  modestClothing?: boolean;
  noShirkOrOccult?: boolean;
  noAlcoholGambling?: boolean;
  noRomanceIntimacy?: boolean;
  noProfanityOrGore?: boolean;
  preferHijabForWomen?: boolean;
  customForbidden?: string;
}

function formatGuardrailsBlock(raw: unknown): string {
  const g: RawGuardrails = raw && typeof raw === "object" ? (raw as RawGuardrails) : {};
  if (g.enabled === false) return "";
  const rules: string[] = [];
  if (g.modestClothing !== false) {
    rules.push("الالتزام التام بالاحتشام: يمنع أي عُري أو ملابس كاشفة أو ضيقة أو إثارة أو إيحاءات جسدية في وصف الشخصيات والمشاهد.");
  }
  if (g.preferHijabForWomen === true) {
    rules.push("الشخصيات النسائية ترتدي لباسًا ساترًا فضفاضًا ومحترمًا مع حجاب/غطاء رأس مناسب.");
  }
  if (g.noShirkOrOccult !== false) {
    rules.push("يمنع الشرك أو عبادة الأصنام أو تصوير آلهة مزعومة أو طقوس شعوذة وسحر محرّم أو الإساءة للدين والأنبياء والمقدسات (في الفانتازيا استخدم قوى خيالية علمية/طبيعية/أثرية بحتة بلا طقوس شركية).");
  }
  if (g.noAlcoholGambling !== false) {
    rules.push("تمنع مشاهد الخمر والسكْر والمخدرات والتدخين والقمار والمراهنات المحرّمة أو ترويج الربا.");
  }
  if (g.noRomanceIntimacy !== false) {
    rules.push("تمنع العلاقات العاطفية المحرّمة والقبلات والعناق الحميم والغزل المبتذل (اجعل العلاقات أخوية أو عائلية أو درامية شريفة ومهذبة).");
  }
  if (g.noProfanityOrGore !== false) {
    rules.push("تمنع الشتائم البذيئة واللعن والسب والتمثيل الدموي المقزّز وترويج الانتحار أو الفواحش.");
  }
  const custom = typeof g.customForbidden === "string" ? g.customForbidden.trim() : "";
  if (custom) {
    rules.push(`محظورات إضافية محددة من الكاتب: ${custom.slice(0, 300)}`);
  }
  if (rules.length === 0) return "";
  return `\n\n<mandatory_islamic_ethics_guardrails>\nالالتزام بهذه الضوابط الشرعية والأخلاقية إجباري وقطعي في كل سطر وحوار ووصف مشهد أو صورة:\n- ${rules.join("\n- ")}\n</mandatory_islamic_ethics_guardrails>`;
}

function buildServerImageGuardrailsSuffix(raw: unknown): { pos: string; neg: string } {
  const g: RawGuardrails = raw && typeof raw === "object" ? (raw as RawGuardrails) : {};
  if (g.enabled === false) return { pos: "", neg: "" };
  const pos: string[] = [];
  const neg: string[] = [];
  if (g.modestClothing !== false) {
    pos.push("modest fully-covered respectful attire, loose layered practical clothing");
    neg.push("nsfw", "nudity", "exposed skin", "cleavage", "bikini", "lingerie", "revealing outfit", "suggestive pose", "ecchi", "fanservice");
  }
  if (g.preferHijabForWomen === true) {
    pos.push("ONLY explicitly female characters wear modest flowing garments and tasteful headscarf/hijab covering hair and neck (NEVER on male characters)");
  }
  if (g.noShirkOrOccult !== false) {
    neg.push("pentagram", "demonic ritual", "occult altar", "idol worship", "satanic symbol", "blasphemy");
  }
  if (g.noAlcoholGambling !== false) {
    neg.push("alcohol", "wine bottle", "beer", "drunk", "smoking", "cigarette", "drugs", "gambling", "casino");
  }
  if (g.noRomanceIntimacy !== false) {
    neg.push("kissing", "intimate embrace", "bed scene", "romantic seduction");
  }
  if (g.noProfanityOrGore !== false) {
    neg.push("graphic gore", "dismemberment", "self-harm");
  }
  return {
    pos: pos.length > 0 ? `\n[ETHICS & MODESTY LOCK: ${pos.join("; ")}]` : "",
    neg: neg.join(", "),
  };
}

function resolveProviderId(requested: unknown): ProviderId {
  const r = String(requested || "gemini-server");
  if (
    r === "groq-free" ||
    r === "openrouter-free" ||
    r === "cloudflare-text" ||
    r === "openai-compatible" ||
    r === "anthropic" ||
    r === "ollama-local"
  ) {
    return r;
  }
  return "gemini-server";
}

async function runSingleStructuredProvider<T>(
  providerId: ProviderId,
  systemInstruction: string,
  userPrompt: string,
  schema: Record<string, unknown>,
  promptVersion: string,
  runId: string | undefined,
  thinkingLevel: "low" | "medium" | "high" = "medium",
  modelOverride?: string,
): Promise<StructuredRunResult<T>> {
  const startedAt = Date.now();
  const controller = new AbortController();
  if (runId) activeRuns.set(runId, controller);
  const customModel = typeof modelOverride === "string" ? modelOverride.trim() : "";

  try {
    if (providerId === "gemini-server") {
      const ai = getAiClient();
      const requestedModel = resolveGeminiModel(customModel);
      const modelCandidates = Array.from(
        new Set([requestedModel, "gemini-3.5-flash-lite", "gemini-helium", "gemini-4-hydrogen"]),
      );
      let lastGeminiErr: unknown = new Error("EMPTY_MODEL_RESPONSE");
      for (const targetModel of modelCandidates) {
        if (controller.signal.aborted) throw new Error("RUN_CANCELLED");
        try {
          const interaction = await ai.interactions.create({
            model: targetModel,
            system_instruction: systemInstruction,
            input: userPrompt,
            generation_config: { thinking_level: thinkingLevel },
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema,
            },
            store: false,
          });
          if (controller.signal.aborted) throw new Error("RUN_CANCELLED");
          const raw = interaction.output_text?.trim();
          if (!raw) throw new Error("EMPTY_MODEL_RESPONSE");
          const parsed = JSON.parse(raw) as T;
          return {
            data: parsed,
            model: targetModel,
            provider: "gemini-server",
            durationMs: Date.now() - startedAt,
            promptVersion,
            costDisplay: "غير متاحة من المزود",
          };
        } catch (geminiErr) {
          lastGeminiErr = geminiErr;
          const msg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr);
          if (msg === "RUN_CANCELLED") throw geminiErr;
          continue;
        }
      }
      throw lastGeminiErr;
    }

    if (
      providerId === "groq-free" ||
      providerId === "openrouter-free" ||
      providerId === "cloudflare-text" ||
      providerId === "openai-compatible"
    ) {
      let rawBaseUrl = "";
      let apiKey = "";
      let model = "";
      let extraHeaders: Record<string, string> = {};

      if (providerId === "groq-free") {
        rawBaseUrl = "https://api.groq.com/openai/v1";
        apiKey = (process.env.GROQ_API_KEY || "").trim();
        model = customModel || "llama-3.3-70b-versatile";
        if (!apiKey) throw new Error("PROVIDER_NOT_CONFIGURED");
      } else if (providerId === "openrouter-free") {
        rawBaseUrl = "https://openrouter.ai/api/v1";
        apiKey = (process.env.OPENROUTER_API_KEY || "").trim();
        model = customModel || "deepseek/deepseek-r1-0528:free";
        if (!apiKey) throw new Error("PROVIDER_NOT_CONFIGURED");
        extraHeaders = { "X-Title": "Sifr Manhwa Studio" };
      } else if (providerId === "cloudflare-text") {
        const cfAcc = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
        apiKey = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
        if (!cfAcc || !apiKey) throw new Error("PROVIDER_NOT_CONFIGURED");
        if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cfAcc)) throw new Error("INVALID_PROVIDER_URL");
        rawBaseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAcc)}/ai/v1`;
        model = customModel || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
      } else {
        rawBaseUrl = (process.env.CUSTOM_TEXT_BASE_URL || "").trim();
        apiKey = (process.env.CUSTOM_TEXT_API_KEY || "").trim();
        model = customModel || (process.env.CUSTOM_TEXT_MODEL || "").trim();
        if (!rawBaseUrl || !model) throw new Error("PROVIDER_NOT_CONFIGURED");
      }

      const baseUrl = validateHttpBaseUrl(rawBaseUrl);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...extraHeaders,
      };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: thinkingLevel === "high" ? 4096 : 3200,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content: `${systemInstruction}\nأرجع كائن JSON للبيانات الفعلية (وليس تعريف الـ Schema نفسه) مطابقًا للحقول في المخطط التالي:\n${JSON.stringify(schema)}`,
            },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      captureLiveRateLimitHeaders(providerId, resp.headers);
      if (!resp.ok) {
        if (resp.status === 429 || resp.status === 402) {
          recordProviderFailure(providerId, `UPSTREAM_${resp.status}`, true, parseRetryAfterMs(resp.headers));
        }
        throw new Error(`UPSTREAM_${resp.status}`);
      }
      const json = (await resp.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { total_tokens?: number };
      };
      const raw = json.choices?.[0]?.message?.content || "";
      if (!raw) throw new Error("EMPTY_MODEL_RESPONSE");
      const parsedObj = JSON.parse(extractJsonObject(raw)) as Record<string, unknown>;
      if (
        parsedObj &&
        typeof parsedObj === "object" &&
        parsedObj.type === "object" &&
        "properties" in parsedObj
      ) {
        throw new Error("SCHEMA_ECHO_RESPONSE");
      }
      const parsed = parsedObj as T;
      return {
        data: parsed,
        model,
        provider: providerId,
        durationMs: Date.now() - startedAt,
        promptVersion,
        costDisplay:
          providerId === "cloudflare-text" || providerId === "groq-free" || providerId === "openrouter-free"
            ? json.usage?.total_tokens
              ? `مجاني (${json.usage.total_tokens} رمز)`
              : "حصة مجانية"
            : json.usage?.total_tokens
              ? `${json.usage.total_tokens} رمز`
              : "غير متاحة من المزود",
      };
    }

    if (providerId === "anthropic") {
      const apiKey = (process.env.ANTHROPIC_API_KEY || "").trim();
      const model = customModel || (process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514").trim();
      if (!apiKey) throw new Error("PROVIDER_NOT_CONFIGURED");

      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: 3000,
          system: `${systemInstruction}\nأرجع JSON صالحًا فقط مطابقًا للمخطط التالي دون أي نص إضافي:\n${JSON.stringify(schema)}`,
          messages: [{ role: "user", content: userPrompt }],
        }),
      });
      captureLiveRateLimitHeaders("anthropic", resp.headers);
      if (!resp.ok) {
        if (resp.status === 429 || resp.status === 402) {
          recordProviderFailure("anthropic", `UPSTREAM_${resp.status}`, true, parseRetryAfterMs(resp.headers));
        }
        throw new Error(`UPSTREAM_${resp.status}`);
      }
      const json = (await resp.json()) as {
        content?: { type?: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const raw = json.content?.find((c) => c.type === "text")?.text || "";
      if (!raw) throw new Error("EMPTY_MODEL_RESPONSE");
      const parsed = JSON.parse(extractJsonObject(raw)) as T;
      const totalTokens = (json.usage?.input_tokens || 0) + (json.usage?.output_tokens || 0);
      return {
        data: parsed,
        model,
        provider: "anthropic",
        durationMs: Date.now() - startedAt,
        promptVersion,
        costDisplay: totalTokens > 0 ? `${totalTokens} رمز` : "غير متاحة من المزود",
      };
    }

    const rawOllamaUrl = (process.env.OLLAMA_BASE_URL || "").trim();
    const ollamaModel = customModel || (process.env.OLLAMA_MODEL || "").trim();
    if (!rawOllamaUrl || !ollamaModel) throw new Error("PROVIDER_NOT_CONFIGURED");
    const ollamaUrl = validateHttpBaseUrl(rawOllamaUrl);
    const resp = await fetch(`${ollamaUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: ollamaModel,
        stream: false,
        format: "json",
        messages: [
          {
            role: "system",
            content: `${systemInstruction}\nأرجع JSON فقط مطابقًا للمخطط:\n${JSON.stringify(schema)}`,
          },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`UPSTREAM_${resp.status}`);
    }
    const json = (await resp.json()) as { message?: { content?: string } };
    const raw = json.message?.content || "";
    if (!raw) throw new Error("EMPTY_MODEL_RESPONSE");
    const parsed = JSON.parse(extractJsonObject(raw)) as T;
    return {
      data: parsed,
      model: ollamaModel,
      provider: "ollama-local",
      durationMs: Date.now() - startedAt,
      promptVersion,
      costDisplay: "محلي (0.00)",
    };
  } finally {
    if (runId) activeRuns.delete(runId);
  }
}

async function runStructuredProvider<T>(
  providerId: ProviderId,
  systemInstruction: string,
  userPrompt: string,
  schema: Record<string, unknown>,
  promptVersion: string,
  runId: string | undefined,
  thinkingLevel: "low" | "medium" | "high" = "medium",
  modelOverride?: string,
  validateData?: (data: T) => boolean,
): Promise<StructuredRunResult<T>> {
  const ledger = loadQuotaLedger();
  const configuredMap = getConfiguredProviderMap();
  const { queue, skippedExhausted } = buildFailoverQueue(providerId, "text", configuredMap, ledger);
  const candidates = (queue.length > 0 ? queue : [providerId]) as ProviderId[];

  let lastErr: unknown = new Error("PROVIDER_NOT_CONFIGURED");
  let failedFrom: string | undefined = skippedExhausted.includes(providerId) ? providerId : undefined;
  let failedReason: string | undefined = skippedExhausted.includes(providerId)
    ? "اكتملت الحصة اليومية المحلية للمزود الأساسي"
    : undefined;

  for (let i = 0; i < candidates.length; i++) {
    const currentProvider = candidates[i];
    const currentModelOverride = currentProvider === providerId ? modelOverride : undefined;
    try {
      const result = await runSingleStructuredProvider<T>(
        currentProvider,
        systemInstruction,
        userPrompt,
        schema,
        promptVersion,
        runId,
        thinkingLevel,
        currentModelOverride,
      );
      if (validateData && !validateData(result.data)) {
        throw new Error("INCOMPLETE_STRUCTURED_RESPONSE");
      }
      recordProviderSuccess(currentProvider, result.model);
      if (failedFrom && failedFrom !== currentProvider) {
        recordFailoverEvent({
          kind: "text",
          fromProvider: failedFrom,
          toProvider: currentProvider,
          reason: failedReason || "تحويل تلقائي بسبب استنفاد الحصة أو حد الطلبات",
          identityLockKept: true,
          identitySummary: "نفس سياق المشروع والموسوعة وضوابط الأسلوب",
        });
        return {
          ...result,
          failoverUsed: true,
          failoverFrom: failedFrom,
          failoverReason: failedReason,
        };
      }
      return result;
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (errMsg === "RUN_CANCELLED") throw err;
      const quotaHit = isQuotaOrRateLimitError(err);
      const invalidOutputHit =
        errMsg === "INCOMPLETE_STRUCTURED_RESPONSE" ||
        errMsg === "SCHEMA_ECHO_RESPONSE" ||
        errMsg === "EMPTY_MODEL_RESPONSE";
      recordProviderFailure(currentProvider, errMsg, quotaHit);
      const hasNext = i < candidates.length - 1;
      if (hasNext && (quotaHit || invalidOutputHit || errMsg === "PROVIDER_NOT_CONFIGURED")) {
        failedFrom = failedFrom || currentProvider;
        failedReason = quotaHit
          ? `تجاوز حد الطلبات أو نفاد الحصة (${errMsg.slice(0, 60)})`
          : invalidOutputHit
            ? "تحويل تلقائي بعد رد غير مكتمل من المزود"
            : "المزود الأساسي غير مهيأ";
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function validateHttpBaseUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/\/$/, "");
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("INVALID_PROVIDER_URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("INVALID_PROVIDER_URL");
  }
  return cleaned;
}

function sendProviderError(res: MinimalJsonResponder, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  if (message === "RUN_CANCELLED" || (err instanceof Error && err.name === "AbortError")) {
    return res.status(499).json({
      error: "أُلغيت المهمة بناءً على طلبك. لم يُعدّل أي فصل معتمد.",
      code: "RUN_CANCELLED",
    });
  }
  if (message === "INVALID_PROVIDER_URL") {
    return res.status(400).json({
      error: "عنوان المزود المخصص في بيئة الخادم غير صالح. استخدم رابط http:// أو https:// صحيحًا.",
      code: "INVALID_PROVIDER_URL",
    });
  }
  if (message === "MISSING_GEMINI_API_KEY" || message === "PROVIDER_NOT_CONFIGURED") {
    return res.status(503).json({
      error: "هذا المزود غير مهيأ على الخادم. اضبط متغيرات البيئة المطلوبة في Settings > Secrets.",
      code: message,
    });
  }
  if (message === "EMPTY_MODEL_RESPONSE" || message.includes("JSON")) {
    return res.status(502).json({
      error: "أعاد النموذج استجابة غير مطابقة للمخطط المنظم المطلوب. حاول مرة أخرى.",
      code: "INVALID_JSON_RESPONSE",
    });
  }
  if (message.includes("API_KEY_INVALID") || message.includes("PERMISSION_DENIED") || message.includes("403") || message.includes("401")) {
    return res.status(403).json({
      error: "تعذر التحقق من مفتاح المزود أو الصلاحية. راجع الإعداد في Settings > Secrets.",
      code: "AUTH_ERROR",
    });
  }
  if (message.includes("RESOURCE_EXHAUSTED") || message.includes("429") || message.includes("402") || /quota|insufficient/i.test(message)) {
    const status = message.includes("402") ? 402 : 429;
    return res.status(status).json({
      error: "تم تجاوز حد الطلبات أو نفد الرصيد/الحصة لهذا النموذج. راجع Settings > Secrets أو المزود.",
      code: "RATE_LIMIT",
      creditExhausted: true,
    });
  }
  if (message.includes("NOT_FOUND") || message.includes("404")) {
    return res.status(404).json({
      error: "النموذج المحدد غير متاح لهذا المفتاح أو يحتاج مفتاح Gemini مدفوعًا في Settings > Secrets.",
      code: "MODEL_NOT_FOUND",
    });
  }
  console.error("Studio API Error:", message);
  return res.status(500).json({
    error: "حدث خطأ أثناء تنفيذ طلب الخادم.",
    code: "INTERNAL_ERROR",
  });
}

function parsePersistTarget(raw: unknown): ServerPersistTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const projectId = typeof obj.projectId === "string" ? obj.projectId.trim() : "";
  const entityId = typeof obj.entityId === "string" ? obj.entityId.trim() : "";
  const kind = obj.kind;
  if (
    !projectId ||
    !entityId ||
    (kind !== "character-portrait" &&
      kind !== "character-expressions" &&
      kind !== "environment-ref" &&
      kind !== "sub-landmark-ref" &&
      kind !== "prop-hero" &&
      kind !== "chapter-cover" &&
      kind !== "panel-image" &&
      kind !== "series-cover")
  ) {
    return null;
  }
  const chapterId = typeof obj.chapterId === "string" ? obj.chapterId.trim() : undefined;
  const subLandmarkId = typeof obj.subLandmarkId === "string" ? obj.subLandmarkId.trim() : undefined;
  const rawSubMeta =
    obj.subLandmarkMeta && typeof obj.subLandmarkMeta === "object"
      ? (obj.subLandmarkMeta as Record<string, unknown>)
      : undefined;
  const subLandmarkMeta = rawSubMeta
    ? {
        name: typeof rawSubMeta.name === "string" ? rawSubMeta.name.trim() : undefined,
        descriptionAr: typeof rawSubMeta.descriptionAr === "string" ? rawSubMeta.descriptionAr.trim() : undefined,
        englishDesc: typeof rawSubMeta.englishDesc === "string" ? rawSubMeta.englishDesc.trim() : undefined,
        isDetailRef: rawSubMeta.isDetailRef === true,
      }
    : undefined;
  if (kind === "panel-image" && !chapterId) return null;
  if (kind === "sub-landmark-ref" && !subLandmarkId) return null;
  const sheetLayout =
    obj.sheetLayout === "turnaround-4" ||
    obj.sheetLayout === "turnaround-3-expr" ||
    obj.sheetLayout === "expressions-sheet" ||
    obj.sheetLayout === "portrait"
      ? obj.sheetLayout
      : undefined;
  return {
    projectId,
    kind,
    entityId,
    chapterId,
    subLandmarkId,
    subLandmarkMeta,
    preserveApproved: obj.preserveApproved === true,
    sheetLayout,
  };
}

function readStoreRevisionSync(): number {
  try {
    if (typeof v2Studio !== "undefined") {
      const v2Rev = getV2StoreRevision(v2Studio.repo.db);
      if (v2Rev > 0) return v2Rev;
    }
  } catch {
    // fall through to v1 JSON
  }
  if (!fs.existsSync(STORE_PATH)) return 0;
  try {
    const raw = fs.readFileSync(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as { revision?: number };
    return typeof parsed?.revision === "number" && Number.isFinite(parsed.revision)
      ? parsed.revision
      : 0;
  } catch {
    return 0;
  }
}

function readDeletedProjectIdsSync(): string[] {
  ensureDataDir();
  try {
    if (typeof v2Studio !== "undefined") {
      const v2Docs = listLiveProjectDocuments(v2Studio.repo.db);
      if (v2Docs.length > 0) return getV2DeletedProjectIds(v2Studio.repo.db);
    }
  } catch {
    // fall through to v1 JSON
  }
  if (!fs.existsSync(STORE_PATH)) return [];
  try {
    const raw = fs.readFileSync(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as { deletedProjectIds?: unknown[] };
    return Array.isArray(parsed?.deletedProjectIds)
      ? parsed.deletedProjectIds.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function recoverNewerBackupIfRolledBackSync(): boolean {
  try {
    ensureDataDir();
    if (typeof v2Studio !== "undefined" && listLiveProjectDocuments(v2Studio.repo.db).length > 0) {
      return false;
    }
    if (!fs.existsSync(BACKUPS_DIR)) return false;

    let live: StoreSnapshotCandidate | null = null;
    if (fs.existsSync(STORE_PATH)) {
      try {
        const parsedLive = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8")) as {
          revision?: number;
          updatedAt?: string;
          projects?: StudioProject[];
          deletedProjectIds?: string[];
        };
        if (Array.isArray(parsedLive?.projects)) {
          live = {
            source: "studio-store.json",
            revision: typeof parsedLive.revision === "number" ? parsedLive.revision : 0,
            updatedAt: parsedLive.updatedAt,
            projects: parsedLive.projects,
            deletedProjectIds: Array.isArray(parsedLive.deletedProjectIds) ? parsedLive.deletedProjectIds : [],
          };
        }
      } catch {
        live = null;
      }
    }

    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.startsWith("store-") && f.endsWith(".json"))
      .map((f) => {
        const full = path.join(BACKUPS_DIR, f);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(full).mtimeMs;
        } catch {
          mtimeMs = 0;
        }
        return { name: f, rev: parseBackupFilenameRev(f), mtimeMs };
      })
      .sort((a, b) => b.rev - a.rev || b.mtimeMs - a.mtimeMs)
      .slice(0, 24)
      .map((x) => x.name);

    const candidates: StoreSnapshotCandidate[] = [];
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(BACKUPS_DIR, file), "utf-8")) as {
          store?: {
            revision?: number;
            updatedAt?: string;
            projects?: StudioProject[];
            deletedProjectIds?: string[];
          };
          revision?: number;
          updatedAt?: string;
          projects?: StudioProject[];
          deletedProjectIds?: string[];
        };
        const st = raw.store || raw;
        if (!Array.isArray(st?.projects) || st.projects.length === 0) continue;
        const rev =
          typeof st.revision === "number"
            ? st.revision
            : typeof raw.revision === "number"
              ? raw.revision
              : Math.max(0, parseBackupFilenameRev(file));
        candidates.push({
          source: file,
          revision: rev,
          updatedAt: st.updatedAt,
          projects: st.projects,
          deletedProjectIds: Array.isArray(st.deletedProjectIds) ? st.deletedProjectIds : [],
        });
      } catch {
        // Ignore unreadable backup file
      }
    }

    const { recoverFrom, liveWeight, bestWeight } = selectBestStoreCandidate(live, candidates);
    if (!recoverFrom) return false;

    if (fs.existsSync(STORE_PATH)) {
      createStoreBackupSync("pre-auto-recover", true);
    }
    const nextRev = Math.max(live?.revision || 0, recoverFrom.revision) + 1;
    const updatedAt = new Date().toISOString();
    const tmpPath = path.resolve(DATA_DIR, "studio-store.json.tmp");
    fs.writeFileSync(
      tmpPath,
      JSON.stringify(
        {
          updatedAt,
          revision: nextRev,
          deletedProjectIds: recoverFrom.deletedProjectIds || [],
          projects: recoverFrom.projects,
        },
        null,
        2,
      ),
      "utf-8",
    );
    fs.renameSync(tmpPath, STORE_PATH);
    console.warn(
      `[store-recover] Auto-recovered ${recoverFrom.source} (rev ${recoverFrom.revision}, weight ${bestWeight}) over rolled-back live store (rev ${live?.revision || 0}, weight ${liveWeight}) -> rev ${nextRev}`,
    );
    return true;
  } catch (err) {
    console.warn("[store-recover] Backup check failed:", err);
    return false;
  }
}

function readProjectsFromStoreSync(): StudioProject[] {
  ensureDataDir();
  try {
    if (typeof v2Studio !== "undefined") {
      const v2Docs = listLiveProjectDocuments(v2Studio.repo.db);
      if (v2Docs.length > 0) {
        return v2Docs as unknown as StudioProject[];
      }
    }
  } catch {
    // fall through to v1 JSON
  }
  if (!fs.existsSync(STORE_PATH)) return [];
  try {
    const raw = fs.readFileSync(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as { projects?: StudioProject[] };
    return Array.isArray(parsed?.projects) ? parsed.projects : [];
  } catch {
    return [];
  }
}

function writeProjectsToStoreSync(
  projects: StudioProject[],
  prevRevisionOverride?: number,
  deletedProjectIdsOverride?: string[],
  backupReason = "auto",
): { revision: number; updatedAt: string; backupFilename?: string | null } {
  ensureDataDir();
  const prevProjects = readProjectsFromStoreSync();
  if (prevProjects.length > 0 && projects.length === 0) {
    const deletedSet = new Set(deletedProjectIdsOverride ?? readDeletedProjectIdsSync());
    const allDeleted = prevProjects.every((p) => deletedSet.has(p.id));
    if (!allDeleted) {
      createStoreBackupSync("pre-destructive", true);
      throw new Error("حماية التخزين: رُفضت محاولة استبدال المخزن العام بقائمة مشاريع فارغة.");
    }
  }
  const backupFilename = createStoreBackupSync(backupReason);

  const { projects: cleanProjects } = externalizeProjectsMedia(projects);
  const nextRevision = (prevRevisionOverride ?? readStoreRevisionSync()) + 1;
  const updatedAt = new Date().toISOString();
  const deletedProjectIds = deletedProjectIdsOverride ?? readDeletedProjectIdsSync();
  const writeLegacyJsonMirror =
    process.env.SIFR_LEGACY_JSON_MIRROR === "1" || typeof v2Studio === "undefined";

  if (typeof v2Studio !== "undefined") {
    for (const proj of cleanProjects) {
      syncProjectToV2Repo(v2Studio.repo, proj);
    }
    const liveIds = new Set(
      (cleanProjects as StudioProject[])
        .map((p) => (p && typeof p.id === "string" ? p.id : ""))
        .filter(Boolean),
    );
    for (const delId of deletedProjectIds) {
      if (liveIds.has(delId)) continue;
      if (v2Studio.repo.getRowState("projects", delId) === "live") {
        const cur = v2Studio.repo.getProject(delId);
        v2Studio.repo.softDeleteProject(delId, cur.version);
      }
    }
    setV2StoreState(v2Studio.repo.db, {
      revision: nextRevision,
      updatedAt,
      deletedProjectIds,
    });
  }

  if (writeLegacyJsonMirror) {
    const tmpPath = path.resolve(DATA_DIR, "studio-store.json.tmp");
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({ updatedAt, revision: nextRevision, deletedProjectIds, projects: cleanProjects }, null, 2),
      "utf-8",
    );
    fs.renameSync(tmpPath, STORE_PATH);
  }
  syncMediaManifestFromProjectsSync(cleanProjects);
  broadcastStoreRevision({ revision: nextRevision, updatedAt, reason: "store-write" });
  return { revision: nextRevision, updatedAt, backupFilename };
}

function persistImageTargetToStore(
  target: ServerPersistTarget,
  imageUrl: string,
  modelUsed?: string,
  dimensions?: { width: number; height: number },
): { persisted: boolean; revision?: number; updatedAt?: string } {
  if (
    !imageUrl ||
    (!imageUrl.startsWith("/api/media/") &&
      !imageUrl.startsWith("data:image/") &&
      !imageUrl.startsWith("https://"))
  ) {
    return { persisted: false };
  }
  try {
    const projects = readProjectsFromStoreSync();
    const proj = projects.find((p) => p.id === target.projectId);
    if (!proj) return { persisted: false };
    const nowIso = new Date().toISOString();
    let touched = false;
    if (target.kind === "series-cover") {
      proj.seriesCoverUrl = imageUrl;
      proj.seriesCoverUpdatedAt = nowIso;
      touched = true;
    } else if (target.kind === "character-portrait") {
      const ch = proj.characters.find((c) => c.id === target.entityId);
      if (ch) {
        ch.portraitUrl = imageUrl;
        ch.portraitUpdatedAt = nowIso;
        if (target.sheetLayout) ch.sheetLayout = target.sheetLayout;
        if (!target.preserveApproved) ch.referenceApproved = false;
        touched = true;
      }
    } else if (target.kind === "character-expressions") {
      const ch = proj.characters.find((c) => c.id === target.entityId);
      if (ch) {
        ch.expressionsSheetUrl = imageUrl;
        ch.expressionsSheetUpdatedAt = nowIso;
        touched = true;
      }
    } else if (target.kind === "environment-ref") {
      const env = proj.environments.find((e) => e.id === target.entityId);
      if (env) {
        env.referenceUrl = imageUrl;
        env.referenceUpdatedAt = nowIso;
        env.referenceAngles = undefined;
        touched = true;
      }
    } else if (target.kind === "sub-landmark-ref" && target.subLandmarkId) {
      const env = proj.environments.find((e) => e.id === target.entityId);
      if (env) {
        const list = Array.isArray(env.subLandmarks) ? env.subLandmarks : [];
        const existing = list.find((s) => s.id === target.subLandmarkId);
        if (existing) {
          existing.referenceUrl = imageUrl;
          existing.referenceUpdatedAt = nowIso;
          existing.locked = true;
          if (target.subLandmarkMeta?.englishDesc && !existing.englishDesc) {
            existing.englishDesc = target.subLandmarkMeta.englishDesc;
          }
          if (target.subLandmarkMeta?.name && !existing.name) {
            existing.name = target.subLandmarkMeta.name;
          }
        } else {
          list.push({
            id: target.subLandmarkId,
            name: target.subLandmarkMeta?.name || target.subLandmarkId,
            descriptionAr: target.subLandmarkMeta?.descriptionAr || "معلم فرعي تفصيلي مستخرج من المسودة",
            englishDesc: target.subLandmarkMeta?.englishDesc || "Locked scene sub-landmark architectural detail reference",
            parentEnvironmentId: env.id,
            isDetailRef: target.subLandmarkMeta?.isDetailRef ?? true,
            referenceUrl: imageUrl,
            referenceUpdatedAt: nowIso,
            locked: true,
          });
        }
        env.subLandmarks = list;
        touched = true;
      }
    } else if (target.kind === "prop-hero") {
      const prop = (proj.propCards || []).find((pr) => pr.id === target.entityId);
      if (prop) {
        prop.heroImageUrl = imageUrl;
        prop.useRefInCloseUp = true;
        touched = true;
      }
    } else if (target.kind === "chapter-cover") {
      const chapter = proj.chapters.find((c) => c.id === target.entityId);
      if (chapter) {
        chapter.coverImageUrl = imageUrl;
        chapter.coverUpdatedAt = nowIso;
        touched = true;
      }
    } else if (target.kind === "panel-image" && target.chapterId) {
      const chapter = proj.chapters.find((c) => c.id === target.chapterId);
      const panel = chapter?.panels.find((pan) => pan.id === target.entityId);
      if (panel) {
        panel.imageUrl = imageUrl;
        panel.imageUpdatedAt = nowIso;
        if (dimensions?.width && dimensions?.height) {
          panel.naturalWidth = dimensions.width;
          panel.naturalHeight = dimensions.height;
          const ratio = dimensions.width / Math.max(1, dimensions.height);
          if (ratio >= 1.25 && (!panel.panelFormat || panel.panelFormat === "vertical" || panel.panelFormat === "tall" || panel.panelFormat === "splash")) {
            panel.panelFormat = "wide";
          } else if (ratio >= 0.88 && ratio <= 1.15 && (!panel.panelFormat || panel.panelFormat === "vertical" || panel.panelFormat === "tall" || panel.panelFormat === "splash")) {
            panel.panelFormat = "square";
          }
        }
        if (modelUsed) panel.modelUsed = modelUsed;
        panel.approvalStatus = "pending";
        touched = true;
      } else {
        console.warn(
          `[persistImageTargetToStore] Panel ${target.entityId} or chapter ${target.chapterId} missing on disk yet (image=${imageUrl}).`,
        );
      }
    }
    if (!touched) return { persisted: false };
    proj.updatedAt = nowIso;
    const written = writeProjectsToStoreSync(projects, undefined, undefined, "media-persist");
    try {
      mirrorImageTargetToV2(v2Studio.repo, target, imageUrl, dimensions);
    } catch (v2Err) {
      console.warn("[v2-sync:media-persist] Failed mirroring image target:", v2Err);
    }
    return { persisted: true, revision: written.revision, updatedAt: written.updatedAt };
  } catch (err) {
    console.error("Direct image persist failed:", err);
    return { persisted: false };
  }
}

function persistEnvironmentAnglesToStore(
  projectId: string,
  environmentId: string,
  angles: { establishing: string; reverse: string; depth: string; splitAt: string },
): { persisted: boolean; revision?: number; updatedAt?: string } {
  try {
    const projects = readProjectsFromStoreSync();
    const proj = projects.find((p) => p.id === projectId);
    const env = proj?.environments.find((e) => e.id === environmentId);
    if (!proj || !env) return { persisted: false };
    const nowIso = angles.splitAt || new Date().toISOString();
    env.referenceAngles = angles;
    env.referenceUpdatedAt = nowIso;
    proj.updatedAt = nowIso;
    const written = writeProjectsToStoreSync(projects);
    try {
      mirrorEnvironmentAnglesToV2(v2Studio.repo, projectId, environmentId, angles);
    } catch (v2Err) {
      console.warn("[v2-sync:env-angles] Failed mirroring environment angles:", v2Err);
    }
    return { persisted: true, revision: written.revision, updatedAt: written.updatedAt };
  } catch (err) {
    console.error("Direct environment angles persist failed:", err);
    return { persisted: false };
  }
}

function resolvePublicAppUrl(req?: Request): string {
  const envUrl = (process.env.APP_URL || "").trim();
  if (/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/.*)?$/i.test(envUrl)) {
    return envUrl.replace(/\/+$/, "");
  }
  const rawHost = String(req?.headers["x-forwarded-host"] || req?.get("host") || "").trim();
  if (rawHost && /^[a-zA-Z0-9.-]+(?::\d+)?$/.test(rawHost)) {
    const protoHeader = String(req?.headers["x-forwarded-proto"] || req?.protocol || "https")
      .split(",")[0]
      .trim()
      .toLowerCase();
    const proto = protoHeader === "http" ? "http" : "https";
    return `${proto}://${rawHost}`;
  }
  return "";
}

function requireBridgeAuth(req: Request): boolean {
  const headerToken = String(req.headers["x-bridge-token"] || "").trim();
  const authHeader = String(req.headers.authorization || "").trim();
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  return bridgeService.verifyToken(headerToken || bearer);
}

// =========================================================================
// EXPRESS APP & COMPOSITION ROOT
// =========================================================================
const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: false }));

const dockerAuthHandlers = createDockerAuthRouterHandlers();
app.get("/login", dockerAuthHandlers.loginPage);
app.post("/api/auth/login", dockerAuthHandlers.loginSubmit);
app.post("/api/auth/logout", dockerAuthHandlers.logout);
app.get("/api/auth/status", dockerAuthHandlers.status);
app.use(createDockerAuthMiddleware((req) => requireBridgeAuth(req)));

// Sifr Studio v2 Clean Core mounted side-by-side (isolated SQLite, non-destructive to v1)
const v2Studio = createV2App({ autoSeedReadModel: true });
app.use("/api/v2", v2Studio.router);

function syncV2ProjectSafe(proj: StudioProject, context: string): boolean {
  try {
    const res = syncProjectToV2Repo(v2Studio.repo, proj);
    return res.synced;
  } catch (err) {
    console.warn(`[v2-sync:${context}] Failed syncing project ${proj?.id}:`, err);
    return false;
  }
}

function syncV2ProjectsListSafe(
  projects: StudioProject[],
  deletedIds: string[],
  context: string,
): void {
  for (const delId of deletedIds) {
    try {
      if (v2Studio.repo.getRowState("projects", delId) === "live") {
        const rec = v2Studio.repo.getProject(delId);
        v2Studio.repo.softDeleteProject(delId, rec.version);
      }
    } catch (err) {
      console.warn(`[v2-sync:${context}] Failed soft-deleting project ${delId}:`, err);
    }
  }
  for (const proj of projects) {
    syncV2ProjectSafe(proj, context);
  }
}

const imagePipeline = createImageGenerationPipeline({
  rootDir: __dirname,
  mediaDir: MEDIA_DIR,
  ensureDataDir,
  getAiClient,
  validateHttpBaseUrl,
  buildServerImageGuardrailsSuffix,
  parsePersistTarget,
  persistImageTargetToStore,
  saveCompressedMediaBuffer,
  verifySavedMediaUrl,
  loadQuotaLedger,
  getConfiguredProviderMap,
  parseRetryAfterMs,
  captureLiveRateLimitHeaders,
  recordProviderSuccess,
  recordProviderFailure,
  recordFailoverEvent,
  sendProviderError,
});

const visualQcService = createVisualQcAndSplitService({
  getAiClient,
  loadSafeReferenceImage: imagePipeline.loadSafeReferenceImage,
  readProjectsFromStoreSync,
  writeProjectsToStoreSync,
  syncV2ProjectSafe,
  saveMediaBuffer,
  generateImageDirectForAutomation: imagePipeline.generateImageDirectForAutomation,
});

registerMediaRoutes(app, {
  mediaDir: MEDIA_DIR,
  ensureDataDir,
  parseCloudinaryConfig,
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
  computeMediaHealthSync,
  readMediaManifestSync,
  syncMediaManifestFromProjectsSync,
  readProjectsFromStoreSync,
  queryMediaManifestEntries,
  verifySavedMediaUrl,
  externalizeAllProjectMedia,
  saveMediaBuffer,
  repairMissingMediaRefs,
  readStoreRevisionSync,
  writeProjectsToStoreSync,
  isAllowedCloudinaryUrl,
  loadSafeReferenceImageAsync: imagePipeline.loadSafeReferenceImageAsync,
  splitDynamicReferenceGrid,
  saveCompressedMediaBuffer,
});

registerProjectStoreRoutes(app, {
  storePath: STORE_PATH,
  activeRuns,
  projectStreamClients,
  getV2Db: () => v2Studio.repo.db,
  ensureDataDir,
  listLiveProjectDocuments,
  getV2StoreRevision,
  getV2StoreUpdatedAt,
  recoverNewerBackupIfRolledBackSync,
  ensureMissingStarterCraftWorksOnDisk,
  loadChunksIndex,
  sanitizeAndUpgradeKnowledgeLibrary,
  reconcileStaleStarterWork,
  appendMissingStarterCraftWorks,
  externalizeProjectsMedia,
  repairMissingMediaRefs,
  verifySavedMediaUrl,
  writeProjectsToStoreSync,
  readDeletedProjectIdsSync,
  collectVersionManifest,
  readStoreRevisionSync,
  readProjectsFromStoreSync,
  purgeBogusCharactersFromProject,
  repairProjectCharactersAndOutfits,
  detectDestructiveProjectDowngrade,
  createStoreBackupSync,
  mergeProjectRecords,
  syncV2ProjectsListSafe,
  syncV2ProjectSafe,
});

registerProviderHealthRoutes(app, {
  rootDir: __dirname,
  geminiModel: GEMINI_MODEL,
  isNonEmpty,
  getProviderList,
  refreshLiveOpenRouterQuota,
  refreshLiveCloudflareNeurons,
  getQuotaSnapshot,
  loadQuotaLedger,
  saveQuotaLedger,
  resolveProviderId,
  runStructuredProvider: (
    pid,
    systemInstruction,
    userPrompt,
    schema,
    promptVersion,
    runId,
    thinkingLevel,
    modelOverride,
    validateData,
  ) =>
    runStructuredProvider(
      resolveProviderId(pid),
      systemInstruction,
      userPrompt,
      schema,
      promptVersion,
      runId,
      thinkingLevel,
      modelOverride,
      validateData,
    ),
  executeImagePreview: imagePipeline.executeImagePreview,
  sendProviderError,
});

registerStoryPlanningRoutes(app, {
  geminiModel: GEMINI_MODEL,
  getAiClient,
  resolveProviderId,
  runStructuredProvider: (
    pid,
    systemInstruction,
    userPrompt,
    schema,
    promptVersion,
    runId,
    thinkingLevel,
    modelOverride,
    validateData,
  ) =>
    runStructuredProvider(
      resolveProviderId(pid),
      systemInstruction,
      userPrompt,
      schema,
      promptVersion,
      runId,
      thinkingLevel,
      modelOverride,
      validateData,
    ),
  sendProviderError,
  formatRagBlock,
  formatGuardrailsBlock,
  readProjectsFromStoreSync,
  writeProjectsToStoreSync,
});

registerBibleDraftRoutes(app, {
  geminiModel: GEMINI_MODEL,
  getAiClient,
  resolveProviderId,
  runStructuredProvider: (
    pid,
    systemInstruction,
    userPrompt,
    schema,
    promptVersion,
    runId,
    thinkingLevel,
    modelOverride,
    validateData,
  ) =>
    runStructuredProvider(
      resolveProviderId(pid),
      systemInstruction,
      userPrompt,
      schema,
      promptVersion,
      runId,
      thinkingLevel,
      modelOverride,
      validateData,
    ),
  sendProviderError,
  formatRagBlock,
  formatGuardrailsBlock,
});

registerVisualStudioRoutes(app, {
  getAiClient,
  readProjectsFromStoreSync,
  writeProjectsToStoreSync,
  syncV2ProjectSafe,
  loadSafeReferenceImage: imagePipeline.loadSafeReferenceImage,
  extractCharacterFaceCrop,
  saveMediaBuffer,
  persistImageTargetToStore,
  persistEnvironmentAnglesToStore,
  generateImageDirectForAutomation: imagePipeline.generateImageDirectForAutomation,
  runPanelVisionQcDirect: visualQcService.runPanelVisionQcDirect,
  renderSplitPassPanelDirect: visualQcService.renderSplitPassPanelDirect,
  sendProviderError,
});

registerBackupExportRoutes({
  app,
  rootDir: __dirname,
  backupsDir: BACKUPS_DIR,
  mediaDir: MEDIA_DIR,
  getV2Db: () => v2Studio.repo.db,
  ensureDataDir,
  createStoreBackupSync,
  readStoreRevisionSync,
  readProjectsFromStoreSync,
  readDeletedProjectIdsSync,
  writeProjectsToStoreSync,
  saveMediaBuffer,
  verifySavedMediaUrl,
  extFromMime,
});

registerBridgeRoutes({
  app,
  port: PORT,
  bridgeService,
  resolvePublicAppUrl,
  requireBridgeAuth,
  saveCompressedMediaBuffer,
  loadSafeReferenceImage: imagePipeline.loadSafeReferenceImage,
  persistImageTargetToStore,
  registerBridgeMediaEntrySync,
  broadcastStoreRevision,
  readStoreRevisionSync,
});

registerKnowledgeRagRoutes({
  app,
  dataDir: DATA_DIR,
  readProjectsFromStoreSync,
  writeProjectsToStoreSync,
  hasLiveStore: () =>
    listLiveProjectDocuments(v2Studio.repo.db).length > 0 || fs.existsSync(STORE_PATH),
  resolveProviderId,
  runStructuredProvider,
});

const automationDeps: AutomationDeps = {
  mediaDir: MEDIA_DIR,
  readProjects: readProjectsFromStoreSync,
  writeProjects: (projects: StudioProject[]) => {
    writeProjectsToStoreSync(projects);
    syncV2ProjectsListSafe(projects, [], "automation-deps");
  },
  resolveProviderId,
  runStructuredProvider: (
    pid,
    systemInstruction,
    userPrompt,
    schema,
    promptVersion,
    runId,
    thinkingLevel,
    modelOverride,
  ) =>
    runStructuredProvider(
      resolveProviderId(pid),
      systemInstruction,
      userPrompt,
      schema as Record<string, unknown>,
      promptVersion,
      runId,
      thinkingLevel,
      modelOverride,
    ),
  generateImageDirect: imagePipeline.generateImageDirectForAutomation,
  splitEnvironmentAngles: async (referenceUrl: string) => {
    const loaded = imagePipeline.loadSafeReferenceImage(referenceUrl, "environment", "ورقة الموقع", 0);
    if (!loaded) return null;
    const split = await splitEnvironmentMultiAngleSheet(loaded.buffer);
    return {
      establishing: saveMediaBuffer(split.establishing, "image/jpeg"),
      reverse: saveMediaBuffer(split.reverse, "image/jpeg"),
      depth: saveMediaBuffer(split.depth, "image/jpeg"),
      splitAt: new Date().toISOString(),
    };
  },
  compositeReusablePanel: async (params: {
    backgroundUrl: string;
    poseImageUrl?: string | null;
    characterSide?: "left" | "center" | "right";
    flipX?: boolean;
  }) => {
    const bgRef = imagePipeline.loadSafeReferenceImage(params.backgroundUrl, "environment", "scene-bg", 0);
    if (!bgRef) return null;
    const poseRef = params.poseImageUrl
      ? imagePipeline.loadSafeReferenceImage(params.poseImageUrl, "character", "pose-cutout", 0)
      : null;
    const pngBuf = await compositeReusableDialoguePanel({
      backgroundBuffer: bgRef.buffer,
      poseCutoutBuffer: poseRef?.buffer || null,
      characterSide: params.characterSide,
      flipX: params.flipX,
    });
    return saveMediaBuffer(pngBuf, "image/png");
  },
  inspectPanelVisionQc: async (params) => {
    const out = await visualQcService.runPanelVisionQcDirect(params);
    return {
      audit: out.audit,
      gateDecision: out.gateDecision,
      recommendedRecovery: out.recommendedRecovery,
    };
  },
  renderSplitPassPanel: visualQcService.renderSplitPassPanelDirect,
  renderPairedStrip2x: async ({ projectId, chapterId, panelIds }) => {
    const projects = readProjectsFromStoreSync();
    const proj = projects.find((p) => p.id === projectId);
    const ch = proj?.chapters.find((c) => c.id === chapterId);
    if (!proj || !ch) {
      return { ok: false, gutterSafetyPassed: false, updatedPanels: [] };
    }
    const targetPanels = panelIds
      .map((id) => ch.panels.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    if (targetPanels.length !== 2) {
      return { ok: false, gutterSafetyPassed: false, updatedPanels: [] };
    }
    const seqPrompt = buildThreePanelSequencePrompt(proj, ch, targetPanels);
    const activeAdapter = resolveImageAdapter(proj.selectedImageProviderId);
    const resolvedModel =
      activeAdapter === "gemini-image" ? undefined : proj.selectedImageModel || undefined;
    const leadCharRefs = seqPrompt.leadCharacterIds
      .map((cid) => proj.characters.find((c) => c.id === cid))
      .filter((c): c is NonNullable<typeof c> => Boolean(c && c.portraitUrl))
      .slice(0, 2)
      .map((c, idx) => ({
        name: c.canonicalName,
        url: c.portraitUrl as string,
        sheetLayout: c.sheetLayout,
        entityType: inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook),
        screenSide: idx === 0 ? "right" : "left",
      }));
    const envObj = proj.environments.find((e) => e.id === seqPrompt.environmentId);
    const envAngleUrl =
      envObj?.referenceAngles?.[seqPrompt.environmentAngle] || envObj?.referenceUrl || undefined;
    const stripOut = await imagePipeline.generateImageDirectForAutomation({
      adapter: activeAdapter,
      modelOverride: resolvedModel,
      promptMode: "precision",
      prompt: seqPrompt.fullPrompt,
      compactPrompt: seqPrompt.compactPrompt,
      negativePrompt: seqPrompt.negativePrompt,
      size: "1024x1536",
      seed: (targetPanels[0].seed || 420000) + 53,
      strictReferenceLock: leadCharRefs.length > 0 || Boolean(envAngleUrl),
      characterReferences: leadCharRefs,
      environmentReference: envAngleUrl
        ? {
            name: envObj?.name || "setting",
            url: envAngleUrl,
            sheetMode: envObj?.referenceAngles?.[seqPrompt.environmentAngle]
              ? "single-establishing"
              : envObj?.sheetMode,
            angle: seqPrompt.environmentAngle,
          }
        : undefined,
    });
    const loadedStrip = imagePipeline.loadSafeReferenceImage(stripOut.imageUrl, "style", "strip2x-master", 0);
    if (!loadedStrip) {
      return { ok: false, gutterSafetyPassed: false, updatedPanels: [] };
    }
    const sliced = await splitVerticalThreePanelStrip(loadedStrip.buffer, 2, 1080);
    if (!sliced.gutterSafetyPassed || sliced.frames.length < 2) {
      return {
        ok: false,
        gutterSafetyPassed: false,
        modelUsed: stripOut.model,
        referenceCountUsed: stripOut.referenceCountUsed,
        updatedPanels: [],
      };
    }
    const updatedPanels = targetPanels.map((tp, idx) => {
      const savedUrl = saveMediaBuffer(sliced.frames[idx], sliced.mimeType);
      const dims = sliced.dimensions[idx] || { width: 1080, height: 810 };
      return {
        id: tp.id,
        imageUrl: savedUrl,
        width: dims.width,
        height: dims.height,
      };
    });
    return {
      ok: true,
      gutterSafetyPassed: true,
      modelUsed: stripOut.model,
      referenceCountUsed: stripOut.referenceCountUsed,
      updatedPanels,
    };
  },
  getPublicAppUrl: () => resolvePublicAppUrl(),
};

registerAutomationRoutes({
  app,
  automationDeps,
  resolvePublicAppUrl,
  sendProviderError,
  readProjectsFromStoreSync,
  writeProjectsToStoreSync,
  syncV2ProjectSafe,
  generateImageDirectForAutomation: imagePipeline.generateImageDirectForAutomation,
  runPanelVisionQcDirect: visualQcService.runPanelVisionQcDirect,
  renderSplitPassPanelDirect: visualQcService.renderSplitPassPanelDirect,
  isNonEmpty,
});

async function startServer() {
  recoverNewerBackupIfRolledBackSync();
  const isProd = process.env.NODE_ENV === "production";
  if (isProd) {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Sifr Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
