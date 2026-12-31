import type { Express, Request, Response } from "express";
import fs from "fs";
import JSZip from "jszip";
import path from "path";
import type { DatabaseSync } from "node:sqlite";
import {
  collectMediaUrlsFromProjects,
  externalizeAllProjectMedia,
  extractMediaFilename,
  repairMissingMediaRefs,
} from "../mediaStoreHygiene";
import { listLiveProjectDocuments } from "../v2/repositories/storeReadModel";
import { resolveEnvironmentAngleForPanel } from "../../src/lib/chapterAutoBinder";
import { mergeProjectRecords } from "../../src/lib/projectMerge";
import { compilePanelPrompt } from "../../src/lib/promptCompiler";
import type { StudioProject } from "../../src/types/studio";

export interface BackupExportRouteDeps {
  app: Express;
  rootDir: string;
  backupsDir: string;
  mediaDir: string;
  getV2Db: () => DatabaseSync;
  ensureDataDir: () => void;
  createStoreBackupSync: (reason: string, force?: boolean) => string | null;
  readStoreRevisionSync: () => number;
  readProjectsFromStoreSync: () => StudioProject[];
  readDeletedProjectIdsSync: () => string[];
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    expectedRevision?: number,
    deletedProjectIds?: string[],
    reason?: string,
  ) => { revision: number; updatedAt: string };
  saveMediaBuffer: (buffer: Buffer, mimeType: string) => string;
  verifySavedMediaUrl: (url: string) => { ok: boolean };
  extFromMime: (mimeType: string) => string;
}

export function registerBackupExportRoutes(deps: BackupExportRouteDeps): void {
  const {
    app,
    rootDir,
    backupsDir,
    mediaDir,
    getV2Db,
    ensureDataDir,
    createStoreBackupSync,
    readStoreRevisionSync,
    readProjectsFromStoreSync,
    readDeletedProjectIdsSync,
    writeProjectsToStoreSync,
    saveMediaBuffer,
    verifySavedMediaUrl,
    extFromMime,
  } = deps;

  // List, manually snapshot, and restore automatic rolling server backups
  app.get("/api/projects/backups", (_req: Request, res: Response) => {
    try {
      ensureDataDir();
      const files = fs
        .readdirSync(backupsDir)
        .filter((f) => f.endsWith(".json") && f.startsWith("store-"))
        .map((f) => {
          const full = path.resolve(backupsDir, f);
          const stat = fs.statSync(full);
          let parsed: {
            backupCreatedAt?: string;
            backupReason?: string;
            revision?: number;
            projectsCount?: number;
            projectsSummary?: Array<{
              id: string;
              title: string;
              chaptersCount: number;
              panelsCount: number;
              renderedPanelsCount: number;
            }>;
          } = {};
          try {
            parsed = JSON.parse(fs.readFileSync(full, "utf-8"));
          } catch {
            // ignore malformed metadata
          }
          return {
            filename: f,
            createdAt: parsed.backupCreatedAt || new Date(stat.mtimeMs).toISOString(),
            reason: parsed.backupReason || "auto",
            revision: typeof parsed.revision === "number" ? parsed.revision : 0,
            projectsCount: parsed.projectsCount ?? 0,
            projectsSummary: Array.isArray(parsed.projectsSummary) ? parsed.projectsSummary : [],
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
          };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      return res.json({ ok: true, backups: files });
    } catch (err) {
      console.error("Failed listing backups:", err);
      return res.status(500).json({ error: "تعذر قراءة قائمة النسخ الاحتياطية." });
    }
  });

  app.post("/api/projects/backups/create", (req: Request, res: Response) => {
    try {
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "manual";
      const filename = createStoreBackupSync(reason, true);
      if (!filename) {
        return res.status(404).json({ error: "لا يوجد مخزن حالي لإنشاء نسخة احتياطية منه." });
      }
      return res.json({ ok: true, filename });
    } catch (err) {
      console.error("Failed creating manual backup:", err);
      return res.status(500).json({ error: "تعذر إنشاء نسخة احتياطية فورية." });
    }
  });

  app.post("/api/projects/backups/restore", (req: Request, res: Response) => {
    try {
      const filename =
        typeof req.body?.filename === "string" ? path.basename(req.body.filename.trim()) : "";
      if (!filename || !filename.endsWith(".json")) {
        return res.status(400).json({ error: "اسم ملف النسخة الاحتياطية غير صالح." });
      }
      ensureDataDir();
      const targetPath = path.resolve(backupsDir, filename);
      if (!targetPath.startsWith(backupsDir) || !fs.existsSync(targetPath)) {
        return res.status(404).json({ error: "ملف النسخة الاحتياطية غير موجود." });
      }
      const raw = fs.readFileSync(targetPath, "utf-8");
      const parsed = JSON.parse(raw) as {
        store?: { projects?: StudioProject[]; deletedProjectIds?: string[]; revision?: number };
        projects?: StudioProject[];
      };
      const storePayload =
        parsed.store || (parsed as { projects?: StudioProject[]; deletedProjectIds?: string[] });
      if (!Array.isArray(storePayload?.projects)) {
        return res.status(400).json({ error: "محتوى النسخة الاحتياطية غير صالح." });
      }
      // Always preserve current state right before restoring
      createStoreBackupSync("pre-restore", true);
      const currentRev = readStoreRevisionSync();
      const existingLiveProjects = readProjectsFromStoreSync();
      const liveById = new Map(existingLiveProjects.map((p) => [p.id, p]));
      const restoredMergedProjects = storePayload.projects.map((rp) => {
        const live = liveById.get(rp.id);
        if (!live) return rp;
        return mergeProjectRecords(rp, live, { includeMissingEntitiesFromOther: false }).project;
      });
      const written = writeProjectsToStoreSync(
        restoredMergedProjects,
        currentRev,
        Array.isArray(storePayload.deletedProjectIds) ? storePayload.deletedProjectIds : [],
        "pre-restore",
      );
      return res.json({
        ok: true,
        restoredFrom: filename,
        revision: written.revision,
        updatedAt: written.updatedAt,
        projectsCount: restoredMergedProjects.length,
      });
    } catch (err) {
      console.error("Failed restoring backup:", err);
      return res.status(500).json({ error: "تعذّرت استعادة النسخة الاحتياطية." });
    }
  });

  // Downloadable full-project portable backup ZIP including studio-store.json + all referenced media/* files
  app.get("/api/projects/backups/export-zip", async (_req: Request, res: Response) => {
    try {
      ensureDataDir();
      const projects = readProjectsFromStoreSync();
      const migrated = externalizeAllProjectMedia(projects, saveMediaBuffer, 4096);
      const deletedProjectIds = readDeletedProjectIdsSync();
      const revision = readStoreRevisionSync();
      const referenced = collectMediaUrlsFromProjects(migrated.projects);

      const zip = new JSZip();
      const mediaFolder = zip.folder("media");
      const includedFiles: string[] = [];
      const missingFiles: string[] = [];
      for (const url of referenced) {
        const filename = extractMediaFilename(url);
        if (!filename) continue;
        const abs = path.resolve(mediaDir, filename);
        if (!abs.startsWith(mediaDir + path.sep) || !fs.existsSync(abs)) {
          missingFiles.push(filename);
          continue;
        }
        mediaFolder?.file(filename, fs.readFileSync(abs));
        includedFiles.push(filename);
      }

      const exportedAt = new Date().toISOString();
      const exportSource =
        listLiveProjectDocuments(getV2Db()).length > 0 ? "v2-sqlite" : "v1-json-fallback";
      zip.file(
        "studio-store.json",
        JSON.stringify(
          {
            revision,
            updatedAt: exportedAt,
            source: exportSource,
            projects: migrated.projects,
            deletedProjectIds,
          },
          null,
          2,
        ),
      );
      zip.file(
        "manifest.json",
        JSON.stringify(
          {
            format: "sifr-full-backup-v2",
            source: exportSource,
            exportedAt,
            revision,
            projectsCount: migrated.projects.length,
            mediaIncludedCount: includedFiles.length,
            mediaMissingCount: missingFiles.length,
            missingFiles,
          },
          null,
          2,
        ),
      );

      const buffer = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });
      const stamp = exportedAt.slice(0, 10);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="sifr-full-backup-${stamp}-r${revision}.zip"`,
      );
      res.setHeader("X-Export-Source", exportSource);
      res.setHeader("X-Media-Included", String(includedFiles.length));
      res.setHeader("X-Media-Missing", String(missingFiles.length));
      return res.send(buffer);
    } catch (err) {
      console.error("Failed exporting full ZIP backup:", err);
      return res.status(500).json({ error: "تعذّر إنشاء النسخة الاحتياطية الكاملة مع الصور." });
    }
  });

  // Restore portable full-project backup ZIP (JSON + media/*) with strict filename & size validation
  app.post("/api/projects/backups/import-zip", async (req: Request, res: Response) => {
    try {
      const rawB64 = typeof req.body?.zipBase64 === "string" ? req.body.zipBase64.trim() : "";
      if (!rawB64) {
        return res.status(400).json({ error: "ملف النسخة الاحتياطية غير مرفق." });
      }
      const cleanB64 = rawB64.replace(
        /^data:application\/(?:zip|x-zip-compressed|octet-stream);base64,/i,
        "",
      );
      const zipBuf = Buffer.from(cleanB64, "base64");
      if (zipBuf.byteLength === 0 || zipBuf.byteLength > 120 * 1024 * 1024) {
        return res
          .status(400)
          .json({ error: "حجم ملف النسخة الاحتياطية غير صالح أو يتجاوز الحد المسموح." });
      }

      ensureDataDir();
      const zip = await JSZip.loadAsync(zipBuf);
      const storeEntry = zip.file("studio-store.json");
      if (!storeEntry) {
        return res.status(400).json({ error: "ملف ZIP لا يحتوي على studio-store.json." });
      }
      const parsedStore = JSON.parse(await storeEntry.async("string")) as {
        projects?: StudioProject[];
        deletedProjectIds?: string[];
      };
      if (!Array.isArray(parsedStore?.projects)) {
        return res.status(400).json({ error: "بنية المشاريع داخل النسخة الاحتياطية غير صالحة." });
      }

      let restoredMediaCount = 0;
      let totalExtractedBytes = 0;
      const MAX_TOTAL_BYTES = 180 * 1024 * 1024;
      const MAX_FILE_BYTES = 25 * 1024 * 1024;

      for (const [entryPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        if (!entryPath.startsWith("media/")) continue;
        const filename = entryPath.slice("media/".length);
        if (!/^[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(filename)) continue;
        const abs = path.resolve(mediaDir, filename);
        if (!abs.startsWith(mediaDir + path.sep)) continue;
        const fileBuf = await entry.async("nodebuffer");
        if (fileBuf.byteLength === 0 || fileBuf.byteLength > MAX_FILE_BYTES) continue;
        if (totalExtractedBytes + fileBuf.byteLength > MAX_TOTAL_BYTES) {
          return res
            .status(400)
            .json({ error: "حجم الصور داخل النسخة الاحتياطية يتجاوز الحد الآمن." });
        }
        totalExtractedBytes += fileBuf.byteLength;
        if (!fs.existsSync(abs)) {
          const tmp = `${abs}.tmp`;
          fs.writeFileSync(tmp, fileBuf);
          fs.renameSync(tmp, abs);
        }
        restoredMediaCount += 1;
      }

      createStoreBackupSync("pre-zip-restore", true);
      const migrated = externalizeAllProjectMedia(parsedStore.projects, saveMediaBuffer, 4096);
      const repaired = repairMissingMediaRefs(
        migrated.projects,
        (filename) => verifySavedMediaUrl(`/api/media/${filename}`).ok,
      );
      const currentRev = readStoreRevisionSync();
      const written = writeProjectsToStoreSync(
        repaired.projects as StudioProject[],
        currentRev,
        Array.isArray(parsedStore.deletedProjectIds) ? parsedStore.deletedProjectIds : [],
        "zip-restore",
      );

      return res.json({
        ok: true,
        revision: written.revision,
        updatedAt: written.updatedAt,
        projectsCount: (repaired.projects as unknown[]).length,
        restoredMediaCount,
        repairedMissingLinksCount: repaired.repairedCount,
      });
    } catch (err) {
      console.error("Failed importing full ZIP backup:", err);
      return res.status(500).json({ error: "تعذّرت استعادة النسخة الاحتياطية الكاملة." });
    }
  });

  app.post("/api/studio/panel-kit.zip", async (req: Request, res: Response) => {
    try {
      const {
        projectId,
        chapterId,
        panelId,
        panelOrder: bodyPanelOrder,
        prompt: bodyPrompt,
        negativePrompt: bodyNegative,
        scriptSummary: bodyScriptSummary,
        references: bodyRefs,
      } = req.body ?? {};

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters?.find((c) => c.id === chapterId);
      const panel = ch?.panels?.find((pan) => pan.id === panelId);

      const panelOrder = Number(bodyPanelOrder || panel?.orderIndex || 1);
      const compiledFallback = proj && ch && panel ? compilePanelPrompt(proj, panel, ch) : null;
      const promptText = String(
        bodyPrompt ||
          compiledFallback?.precisionPrompt ||
          compiledFallback?.compactImagePrompt ||
          panel?.englishVisualPrompt ||
          "",
      ).trim();
      const negativeText = String(
        bodyNegative ||
          compiledFallback?.precisionNegative ||
          compiledFallback?.negativePrompt ||
          panel?.exclusions ||
          "",
      ).trim();
      const dialogueText = Array.isArray(panel?.bubbles)
        ? panel.bubbles.map((b) => `${b.speaker}: ${b.text}`).join("\n")
        : "";
      const scriptText = String(
        bodyScriptSummary ||
          [
            panel
              ? `Panel #${panel.orderIndex} (${panel.shotType} · ${panel.cameraAngle})`
              : `Panel #${panelOrder}`,
            panel?.action ? `Action:\n${panel.action}` : "",
            panel?.poseDirective ? `Pose:\n${panel.poseDirective}` : "",
            panel?.handAndPropAction ? `Hand/Prop:\n${panel.handAndPropAction}` : "",
            dialogueText ? `Dialogues:\n${dialogueText}` : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
      );

      type KitRef = { name: string; kind: string; url: string };
      const refs: KitRef[] = Array.isArray(bodyRefs) ? bodyRefs : [];
      if (refs.length === 0 && proj && panel) {
        for (const charId of panel.characterIds || []) {
          const c = proj.characters.find((item) => item.id === charId);
          if (c?.portraitUrl) {
            refs.push({ name: c.canonicalName, kind: "character", url: c.portraitUrl });
          }
        }
        if (panel.environmentId) {
          const env = proj.environments.find((item) => item.id === panel.environmentId);
          const angleKey = resolveEnvironmentAngleForPanel(
            panel.shotType,
            panel.cameraAngle,
            panel.blockingAxis,
            panel.action,
            panel.environmentAngle,
          );
          const envUrl = env?.referenceAngles?.[angleKey] || env?.referenceUrl;
          if (env && envUrl) {
            refs.push({ name: `${env.name}-${angleKey}`, kind: "environment", url: envUrl });
          }
          const subLm = panel.subLandmarkId
            ? env?.subLandmarks?.find((sl) => sl.id === panel.subLandmarkId)
            : undefined;
          if (subLm?.referenceUrl) {
            refs.push({ name: subLm.name, kind: "subLandmark", url: subLm.referenceUrl });
          }
        }
        if (panel.activePropId) {
          const prop = proj.propCards?.find((item) => item.id === panel.activePropId);
          if (prop?.heroImageUrl) {
            refs.push({ name: prop.name, kind: "prop", url: prop.heroImageUrl });
          }
        }
      }

      const zip = new JSZip();
      const folderName = `panel-${String(panelOrder).padStart(2, "0")}`;
      zip.file(`${folderName}/00-prompt-en.txt`, promptText || "No English prompt compiled yet.");
      zip.file(`${folderName}/00-negative-prompt.txt`, negativeText || "None");
      zip.file(`${folderName}/00-script-ar.txt`, scriptText || "No Arabic script notes.");

      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i];
        if (!ref?.url) continue;
        let buf: Buffer | null = null;
        let ext = "png";
        const dataMatch = ref.url.match(
          /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i,
        );
        if (dataMatch) {
          ext = dataMatch[1].toLowerCase() === "jpeg" ? "jpg" : dataMatch[1].toLowerCase();
          buf = Buffer.from(dataMatch[2].replace(/\s+/g, ""), "base64");
        } else if (ref.url.startsWith("/api/media/")) {
          const filename = ref.url.replace("/api/media/", "").trim();
          if (/^[a-f0-9]{16,64}\.(png|jpg|jpeg|webp|gif)$/i.test(filename)) {
            const fullPath = path.resolve(mediaDir, filename);
            if (fullPath.startsWith(mediaDir + path.sep) && fs.existsSync(fullPath)) {
              buf = fs.readFileSync(fullPath);
              ext = filename.split(".").pop()?.toLowerCase() || "png";
            }
          }
        } else if (/^https?:\/\//i.test(ref.url)) {
          try {
            const resp = await fetch(ref.url);
            if (resp.ok) {
              const arrBuf = await resp.arrayBuffer();
              buf = Buffer.from(arrBuf);
              const ct = resp.headers.get("content-type") || "";
              ext = extFromMime(ct);
            }
          } catch (err) {
            console.warn(
              `[panel-kit-zip] Failed downloading ref ${ref.name || i + 1}:`,
              err instanceof Error ? err.message : String(err),
            );
          }
        }
        if (buf && buf.byteLength > 0) {
          const cleanKind = String(ref.kind || "ref").replace(/[^a-z0-9_-]/gi, "_");
          const cleanName = String(ref.name || `ref-${i + 1}`)
            .replace(/[^\w\u0600-\u06FF-]+/g, "_")
            .slice(0, 32);
          zip.file(`${folderName}/ref-${i + 1}-${cleanKind}-${cleanName}.${ext}`, buf);
        }
      }

      const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="sifr-${folderName}-kit.zip"`);
      return res.send(zipBuf);
    } catch (err) {
      console.error("Failed generating panel kit zip:", err);
      return res.status(500).json({ error: "تعذر تجهيز حقيبة مراجع اللوحة (ZIP)." });
    }
  });

  // --- REAL DEPENDENCY LICENSE AUDIT ---
  app.get("/api/system/licenses", (_req: Request, res: Response) => {
    try {
      const pkgPath = path.resolve(rootDir, "package.json");
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const nmDir = path.resolve(rootDir, "node_modules");

      const inspectDeps = (deps: Record<string, string> | undefined, scope: "runtime" | "dev") =>
        Object.entries(deps || {}).map(([name, range]) => {
          let resolvedVersion = range;
          let license = "غير محددة";
          if (/^[@a-z0-9._/-]+$/i.test(name) && !name.includes("..")) {
            const target = path.resolve(nmDir, name, "package.json");
            if (target.startsWith(nmDir + path.sep) && fs.existsSync(target)) {
              try {
                const sub = JSON.parse(fs.readFileSync(target, "utf-8")) as {
                  version?: string;
                  license?: string | { type?: string };
                };
                if (sub.version) resolvedVersion = sub.version;
                if (typeof sub.license === "string") license = sub.license;
                else if (sub.license?.type) license = sub.license.type;
              } catch {
                // ignore individual unreadable package.json
              }
            }
          }
          return { name, scope, version: resolvedVersion, license };
        });

      const entries = [
        ...inspectDeps(pkg.dependencies, "runtime"),
        ...inspectDeps(pkg.devDependencies, "dev"),
      ];
      res.json({
        entries,
        checkedAt: new Date().toISOString().slice(0, 10),
        disclaimer:
          "هذا الجرد للتبعيات المباشرة للكود فقط. تراخيص أوزان النماذج والصور والخطوط تُراجع بشكل منفصل.",
      });
    } catch (err) {
      console.error("License scan error:", err);
      res.status(500).json({ error: "تعذر فحص ملفات تراخيص التبعيات." });
    }
  });
}
