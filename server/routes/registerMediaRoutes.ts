import type { Express, Request, Response } from "express";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import type { MediaManifestEntry } from "../mediaStoreHygiene";
import type { StudioProject } from "../../src/types/studio";

export interface MediaRoutesDeps {
  mediaDir: string;
  ensureDataDir: () => void;
  parseCloudinaryConfig: (env: NodeJS.ProcessEnv) => {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
    folder: string;
  } | null;
  isCloudinaryConfigured: (env: NodeJS.ProcessEnv) => boolean;
  uploadBufferToCloudinary: (params: {
    buffer: Buffer;
    mimeType: string;
    publicId?: string;
    config: {
      cloudName: string;
      apiKey: string;
      apiSecret: string;
      folder: string;
    };
  }) => Promise<{ url: string }>;
  computeMediaHealthSync: (liveProjects?: unknown[]) => {
    referenced: number;
    healthy: number;
    missing: number;
    diskFiles: number;
    orphanFiles: number;
    totalBytes: number;
    safeDeletableOrphans: string[];
  };
  readMediaManifestSync: () => MediaManifestEntry[];
  syncMediaManifestFromProjectsSync: (projects: unknown[]) => MediaManifestEntry[];
  readProjectsFromStoreSync: () => StudioProject[];
  queryMediaManifestEntries: (
    entries: MediaManifestEntry[],
    filter: {
      id?: string;
      projectId?: string;
      entityId?: string;
      chapterId?: string;
      panelId?: string;
      kind?: string;
    },
  ) => MediaManifestEntry[];
  verifySavedMediaUrl: (url: string) => { ok: boolean; bytes: number };
  externalizeAllProjectMedia: (
    projects: unknown[],
    saveBuffer: (buffer: Buffer, mimeType: string) => string,
    minBytes?: number,
  ) => { projects: unknown[]; changed: boolean; externalizedCount: number };
  saveMediaBuffer: (buffer: Buffer, mimeType: string) => string;
  repairMissingMediaRefs: (
    projects: unknown[],
    existsCheck: (filename: string) => boolean,
  ) => { projects: unknown[]; changed: boolean; repairedCount: number };
  readStoreRevisionSync: () => number;
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    prevRevisionOverride?: number,
    deletedProjectIdsOverride?: string[],
    backupReason?: string,
  ) => { revision: number; updatedAt: string; backupFilename?: string | null };
  isAllowedCloudinaryUrl: (url: string) => boolean;
  loadSafeReferenceImageAsync: (
    url: string,
    kind: "character" | "environment" | "style" | "pose",
    name: string,
    idx: number,
  ) => Promise<{ buffer: Buffer; mimeType: string } | null>;
  splitDynamicReferenceGrid: (
    buf: Buffer,
    itemCount: 1 | 2 | 3 | 4,
    targetWidth: number,
  ) => Promise<{
    frames: Buffer[];
    mimeType: string;
    layout: string;
    strategy: string;
    gutterSafetyPassed: boolean;
    cutRiskReason?: string;
    dimensions: Array<{ width: number; height: number }>;
  }>;
  saveCompressedMediaBuffer: (buffer: Buffer, mimeType: string) => Promise<string>;
}

export function registerMediaRoutes(app: Express, deps: MediaRoutesDeps) {
  const {
    mediaDir,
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
    loadSafeReferenceImageAsync,
    splitDynamicReferenceGrid,
    saveCompressedMediaBuffer,
  } = deps;

  app.get("/api/media/cloud-status", (_req: Request, res: Response) => {
    const cfg = parseCloudinaryConfig(process.env);
    return res.json({
      ok: true,
      provider: cfg ? "cloudinary" : "local",
      configured: isCloudinaryConfigured(process.env),
      folder: cfg?.folder || "sifr-studio",
    });
  });

  app.post("/api/media/sync-cloudinary", async (req: Request, res: Response) => {
    const cfg = parseCloudinaryConfig(process.env);
    if (!cfg) {
      return res.json({
        ok: true,
        configured: false,
        uploadedMap: {},
        uploadedCount: 0,
        skippedCount: 0,
        failedCount: 0,
      });
    }
    const rawUrls: unknown[] = Array.isArray(req.body?.urls) ? req.body.urls.slice(0, 150) : [];
    const uniqueLocalUrls = Array.from(
      new Set(
        rawUrls
          .filter((u): u is string => typeof u === "string")
          .map((u) => u.trim())
          .filter((u) => /^\/api\/media\/[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(u)),
      ),
    );

    ensureDataDir();
    const uploadedMap: Record<string, string> = {};
    let uploadedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    const workerCount = Math.min(4, Math.max(1, uniqueLocalUrls.length));
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < uniqueLocalUrls.length) {
        const idx = cursor++;
        const url = uniqueLocalUrls[idx];
        const filename = url.replace("/api/media/", "").trim();
        const abs = path.resolve(mediaDir, filename);
        if (!abs.startsWith(mediaDir + path.sep) || !fs.existsSync(abs)) {
          skippedCount += 1;
          continue;
        }
        try {
          const rawBuf = fs.readFileSync(abs);
          if (!rawBuf || rawBuf.byteLength === 0) {
            skippedCount += 1;
            continue;
          }
          const ext = path.extname(filename).toLowerCase();
          const origMime =
            ext === ".png"
              ? "image/png"
              : ext === ".webp"
                ? "image/webp"
                : ext === ".gif"
                  ? "image/gif"
                  : "image/jpeg";
          let uploadBuf = rawBuf;
          let uploadMime = origMime;
          if (!origMime.includes("gif") && (origMime !== "image/webp" || rawBuf.byteLength > 260 * 1024)) {
            try {
              const webpBuf = await sharp(rawBuf)
                .rotate()
                .resize({ width: 1280, withoutEnlargement: true })
                .webp({ quality: 86, effort: 4 })
                .toBuffer();
              if (webpBuf.byteLength > 0 && webpBuf.byteLength < rawBuf.byteLength) {
                uploadBuf = webpBuf;
                uploadMime = "image/webp";
              }
            } catch {
              // Keep original buffer
            }
          }
          const stem = path.basename(filename, ext);
          const result = await uploadBufferToCloudinary({
            buffer: uploadBuf,
            mimeType: uploadMime,
            publicId: stem,
            config: cfg,
          });
          uploadedMap[url] = result.url;
          uploadedCount += 1;
        } catch (err) {
          console.warn(`Cloudinary sync failed for ${filename}:`, err);
          failedCount += 1;
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    return res.json({
      ok: true,
      configured: true,
      uploadedMap,
      uploadedCount,
      skippedCount,
      failedCount,
    });
  });

  app.get("/api/media/health", (_req: Request, res: Response) => {
    try {
      const health = computeMediaHealthSync();
      return res.json({
        ok: true,
        referenced: health.referenced,
        healthy: health.healthy,
        missing: health.missing,
        diskFiles: health.diskFiles,
        orphanFiles: health.orphanFiles,
        totalBytes: health.totalBytes,
      });
    } catch (err) {
      console.error("Media health check failed:", err);
      return res.status(500).json({ error: "تعذّر فحص سلامة الصور على الخادم." });
    }
  });

  app.get("/api/media/manifest", (req: Request, res: Response) => {
    try {
      let entries = readMediaManifestSync();
      if (entries.length === 0) {
        entries = syncMediaManifestFromProjectsSync(readProjectsFromStoreSync());
      }
      const filtered = queryMediaManifestEntries(entries, {
        id: typeof req.query.id === "string" ? req.query.id.trim() : undefined,
        projectId: typeof req.query.projectId === "string" ? req.query.projectId.trim() : undefined,
        entityId: typeof req.query.entityId === "string" ? req.query.entityId.trim() : undefined,
        chapterId: typeof req.query.chapterId === "string" ? req.query.chapterId.trim() : undefined,
        panelId: typeof req.query.panelId === "string" ? req.query.panelId.trim() : undefined,
        kind: typeof req.query.kind === "string" ? req.query.kind.trim() : undefined,
      }).map((entry) => ({
        ...entry,
        existsOnDisk: verifySavedMediaUrl(entry.url).ok,
      }));
      return res.json({
        ok: true,
        count: filtered.length,
        entries: filtered,
      });
    } catch (err) {
      console.error("Media manifest lookup failed:", err);
      return res.status(500).json({ error: "تعذّر قراءة فهرس معرّفات الصور." });
    }
  });

  app.get("/api/media/:filename", (req: Request, res: Response) => {
    const filename = String(req.params.filename || "");
    if (!/^[a-f0-9]{16,64}\.(png|jpg|jpeg|webp|gif)$/i.test(filename)) {
      return res.status(400).json({ error: "اسم ملف غير صالح." });
    }
    ensureDataDir();
    const fullPath = path.resolve(mediaDir, filename);
    if (!fullPath.startsWith(mediaDir + path.sep) || !fs.existsSync(fullPath)) {
      return res.status(404).json({ error: "الملف غير موجود." });
    }
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.sendFile(fullPath);
  });

  app.post("/api/media/verify-batch", (req: Request, res: Response) => {
    const rawUrls = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const healthy: Record<string, boolean> = {};
    const missing: string[] = [];
    for (const raw of rawUrls) {
      if (typeof raw !== "string") continue;
      const url = raw.trim();
      if (!url.startsWith("/api/media/")) continue;
      const check = verifySavedMediaUrl(url);
      healthy[url] = check.ok;
      if (!check.ok) missing.push(url);
    }
    return res.json({
      ok: true,
      healthy,
      missing,
      totalChecked: Object.keys(healthy).length,
    });
  });

  app.post("/api/media/cleanup", (req: Request, res: Response) => {
    try {
      ensureDataDir();
      const deleteOrphans = req.body?.deleteOrphans !== false;
      const rawProjects = readProjectsFromStoreSync();
      const migrated = externalizeAllProjectMedia(rawProjects, saveMediaBuffer, 4096);
      const repaired = repairMissingMediaRefs(
        migrated.projects,
        (filename) => verifySavedMediaUrl(`/api/media/${filename}`).ok,
      );

      let revision = readStoreRevisionSync();
      if (migrated.changed || repaired.changed) {
        const written = writeProjectsToStoreSync(
          repaired.projects as StudioProject[],
          revision,
          undefined,
          "media-repair",
        );
        revision = written.revision;
      }

      let deletedOrphans = 0;
      let freedBytes = 0;
      if (deleteOrphans) {
        const health = computeMediaHealthSync(repaired.projects);
        for (const orphanName of health.safeDeletableOrphans) {
          if (!/^[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(orphanName)) continue;
          const abs = path.resolve(mediaDir, orphanName);
          if (!abs.startsWith(mediaDir + path.sep) || !fs.existsSync(abs)) continue;
          try {
            const stat = fs.statSync(abs);
            fs.unlinkSync(abs);
            deletedOrphans += 1;
            freedBytes += stat.size;
          } catch {
            // skip locked file
          }
        }
      }

      const afterHealth = computeMediaHealthSync(repaired.projects);
      return res.json({
        ok: true,
        externalizedCount: migrated.externalizedCount,
        repairedLinksCount: repaired.repairedCount,
        deletedOrphans,
        freedBytes,
        revision,
        health: {
          referenced: afterHealth.referenced,
          healthy: afterHealth.healthy,
          missing: afterHealth.missing,
          diskFiles: afterHealth.diskFiles,
          orphanFiles: afterHealth.orphanFiles,
          totalBytes: afterHealth.totalBytes,
        },
      });
    } catch (err) {
      console.error("Media cleanup failed:", err);
      return res.status(500).json({ error: "تعذّر تنظيف وإصلاح ملفات الصور." });
    }
  });

  app.post("/api/studio/slice-grid", async (req: Request, res: Response) => {
    try {
      const rawImage = typeof req.body?.imageDataUrl === "string" ? req.body.imageDataUrl.trim() : "";
      const itemCountRaw = Math.round(Number(req.body?.itemCount) || 1);
      const itemCount = Math.min(4, Math.max(1, itemCountRaw)) as 1 | 2 | 3 | 4;
      const targetWidth = Math.min(1400, Math.max(512, Math.round(Number(req.body?.targetWidth) || 800)));

      let buf: Buffer | null = null;
      if (rawImage.startsWith("/api/media/")) {
        const filename = rawImage.replace("/api/media/", "").trim();
        if (/^[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(filename)) {
          const fullPath = path.resolve(mediaDir, filename);
          if (fullPath.startsWith(mediaDir + path.sep) && fs.existsSync(fullPath)) {
            buf = fs.readFileSync(fullPath);
          }
        }
      } else if (isAllowedCloudinaryUrl(rawImage)) {
        const loaded = await loadSafeReferenceImageAsync(rawImage, "style", "grid-slice", 0);
        buf = loaded?.buffer || null;
      } else if (rawImage.startsWith("data:image/")) {
        const comma = rawImage.indexOf(",");
        if (comma > 0) buf = Buffer.from(rawImage.slice(comma + 1), "base64");
      }
      if (!buf || buf.byteLength === 0) {
        return res.status(400).json({ error: "تعذّر قراءة الصورة المطلوب قصّها." });
      }

      const sliced = await splitDynamicReferenceGrid(buf, itemCount, targetWidth);
      const urls = await Promise.all(
        sliced.frames.map((frame) => saveCompressedMediaBuffer(frame, sliced.mimeType)),
      );
      return res.json({
        ok: true,
        layout: sliced.layout,
        strategy: sliced.strategy,
        gutterSafetyPassed: sliced.gutterSafetyPassed,
        ...(sliced.cutRiskReason ? { cutRiskReason: sliced.cutRiskReason } : {}),
        urls,
        dimensions: sliced.dimensions,
      });
    } catch (err) {
      return res.status(500).json({
        error: `تعذّر تقطيع الشبكة الديناميكية: ${String((err as Error)?.message || err)}`,
      });
    }
  });
}
