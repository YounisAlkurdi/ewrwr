import type { Express, Request, Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import fs from "fs";
import type { KnowledgeWork, StudioProject } from "../../src/types/studio";

export interface ProjectStoreRoutesDeps {
  storePath: string;
  activeRuns: Map<string, AbortController>;
  projectStreamClients: Set<Response>;
  getV2Db: () => DatabaseSync;
  ensureDataDir: () => void;
  listLiveProjectDocuments: (db: DatabaseSync) => Array<Record<string, unknown>>;
  getV2StoreRevision: (db: DatabaseSync) => number;
  getV2StoreUpdatedAt: (db: DatabaseSync) => string;
  recoverNewerBackupIfRolledBackSync: () => boolean;
  ensureMissingStarterCraftWorksOnDisk: () => Promise<unknown>;
  loadChunksIndex: () => Array<{ workId: string }>;
  sanitizeAndUpgradeKnowledgeLibrary: (
    library: KnowledgeWork[],
    deletedIds?: string[],
  ) => KnowledgeWork[];
  reconcileStaleStarterWork: (work: KnowledgeWork) => KnowledgeWork | null;
  appendMissingStarterCraftWorks: (
    library: KnowledgeWork[],
    liveCounts: Map<string, number>,
    deletedIds: string[],
  ) => { library: KnowledgeWork[]; addedCount: number };
  externalizeProjectsMedia: (projects: unknown[]) => { projects: unknown[]; changed: boolean };
  repairMissingMediaRefs: (
    projects: unknown[],
    existsCheck: (filename: string) => boolean,
  ) => { projects: unknown[]; changed: boolean; repairedCount: number };
  verifySavedMediaUrl: (url: string) => { ok: boolean; bytes: number };
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    prevRevisionOverride?: number,
    deletedProjectIdsOverride?: string[],
    backupReason?: string,
  ) => { revision: number; updatedAt: string; backupFilename?: string | null };
  readDeletedProjectIdsSync: () => string[];
  collectVersionManifest: (db: DatabaseSync, projectId?: string) => unknown;
  readStoreRevisionSync: () => number;
  readProjectsFromStoreSync: () => StudioProject[];
  purgeBogusCharactersFromProject: (project: StudioProject) => {
    project: StudioProject;
    removedCount: number;
  };
  repairProjectCharactersAndOutfits: (project: StudioProject) => { project: StudioProject };
  detectDestructiveProjectDowngrade: (
    serverProj: StudioProject,
    nextProj: StudioProject,
  ) => { isDestructive: boolean; reasons: string[] };
  createStoreBackupSync: (reason: string, force?: boolean) => string | null;
  mergeProjectRecords: (
    local: StudioProject,
    server: StudioProject,
    options?: { includeMissingEntitiesFromOther?: boolean },
  ) => { project: StudioProject; changed: boolean };
  syncV2ProjectsListSafe: (
    projects: StudioProject[],
    deletedIds: string[],
    context: string,
  ) => void;
  syncV2ProjectSafe: (proj: StudioProject, context: string) => boolean;
}

export function registerProjectStoreRoutes(app: Express, deps: ProjectStoreRoutesDeps) {
  const {
    storePath,
    activeRuns,
    projectStreamClients,
    getV2Db,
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
  } = deps;

  app.post("/api/runs/:runId/cancel", (req: Request, res: Response) => {
    const runId = String(req.params.runId || "");
    const controller = activeRuns.get(runId);
    if (!controller) {
      return res.json({ cancelled: false, message: "المهمة انتهت بالفعل أو غير موجودة." });
    }
    controller.abort();
    activeRuns.delete(runId);
    return res.json({ cancelled: true, message: "تم إرسال أمر الإلغاء للمهمة." });
  });

  app.get("/api/projects", async (_req: Request, res: Response) => {
    try {
      ensureDataDir();
      const db = getV2Db();
      let v2Docs: Array<Record<string, unknown>> = [];
      try {
        v2Docs = listLiveProjectDocuments(db);
      } catch (v2Err) {
        console.warn("[v2-read] Falling back to v1 JSON store:", v2Err);
      }
      let parsed: {
        projects?: StudioProject[];
        revision?: number;
        updatedAt?: string;
      };
      let readSource: "v2-sqlite" | "v1-json-fallback" = "v2-sqlite";
      if (v2Docs.length > 0) {
        parsed = {
          projects: v2Docs as unknown as StudioProject[],
          revision: getV2StoreRevision(db),
          updatedAt: getV2StoreUpdatedAt(db),
        };
      } else {
        readSource = "v1-json-fallback";
        if (!fs.existsSync(storePath)) {
          recoverNewerBackupIfRolledBackSync();
          if (!fs.existsSync(storePath)) {
            return res.json({ projects: null, source: readSource });
          }
        }
        const raw = fs.readFileSync(storePath, "utf-8");
        parsed = JSON.parse(raw);
        if (!Array.isArray(parsed?.projects)) {
          return res.json({ projects: null, source: readSource });
        }
      }

      await ensureMissingStarterCraftWorksOnDisk();
      const liveChunks = loadChunksIndex();
      const liveChunksCountByWorkId = new Map<string, number>();
      for (const ch of liveChunks) {
        liveChunksCountByWorkId.set(ch.workId, (liveChunksCountByWorkId.get(ch.workId) || 0) + 1);
      }
      let libraryQuarantined = false;
      const rawProjectsList = Array.isArray(parsed.projects) ? parsed.projects : [];
      const cleanedProjects = rawProjectsList.map(
        (proj: { knowledgeLibrary?: KnowledgeWork[]; deletedKnowledgeWorkIds?: string[] }) => {
          if (!Array.isArray(proj?.knowledgeLibrary)) return proj;
          const deletedIds = Array.isArray(proj.deletedKnowledgeWorkIds)
            ? proj.deletedKnowledgeWorkIds
            : [];
          const beforeJson = JSON.stringify(
            proj.knowledgeLibrary.map((w) => [w.id, w.rightsStatus, w.sha256, w.hasFullText, w.chunksCount]),
          );
          const sanitized = sanitizeAndUpgradeKnowledgeLibrary(proj.knowledgeLibrary, deletedIds).map((w) => {
            const reconciled = reconcileStaleStarterWork(w) || w;
            const liveCount = liveChunksCountByWorkId.get(reconciled.id);
            if (typeof liveCount === "number" && reconciled.chunksCount !== liveCount) {
              return { ...reconciled, chunksCount: liveCount };
            }
            return reconciled;
          });
          const withMissingStarters = appendMissingStarterCraftWorks(
            sanitized,
            liveChunksCountByWorkId,
            deletedIds,
          );
          const finalLib = withMissingStarters.library;
          const afterJson = JSON.stringify(
            finalLib.map((w) => [w.id, w.rightsStatus, w.sha256, w.hasFullText, w.chunksCount]),
          );
          if (beforeJson !== afterJson || withMissingStarters.addedCount > 0) libraryQuarantined = true;
          return { ...proj, knowledgeLibrary: finalLib };
        },
      );
      const migrated = externalizeProjectsMedia(cleanedProjects);
      const repaired = repairMissingMediaRefs(
        migrated.projects,
        (filename) => verifySavedMediaUrl(`/api/media/${filename}`).ok,
      );
      let currentRevision = Number(parsed?.revision) || 0;
      let currentUpdatedAt =
        typeof parsed?.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString();
      if (migrated.changed || repaired.changed || libraryQuarantined) {
        const written = writeProjectsToStoreSync(
          repaired.projects as StudioProject[],
          currentRevision,
          undefined,
          repaired.changed ? "media-self-heal" : "auto",
        );
        currentRevision = written.revision;
        currentUpdatedAt = written.updatedAt;
      }
      const deletedProjectIds = readDeletedProjectIdsSync();
      return res.json({
        projects: repaired.projects,
        deletedProjectIds,
        revision: currentRevision,
        updatedAt: currentUpdatedAt,
        source: readSource,
        v2Versions: collectVersionManifest(db),
      });
    } catch (err) {
      console.error("Failed reading store:", err);
      return res.status(500).json({ error: "تعذر قراءة مخزن المشاريع المحلي على الخادم." });
    }
  });

  app.get("/api/projects/stream", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    projectStreamClients.add(res);
    res.write(
      `data: ${JSON.stringify({ revision: readStoreRevisionSync(), updatedAt: new Date().toISOString(), reason: "hello" })}\n\n`,
    );
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepAlive);
        projectStreamClients.delete(res);
      }
    }, 25_000);
    req.on("close", () => {
      clearInterval(keepAlive);
      projectStreamClients.delete(res);
    });
  });

  app.put("/api/projects", (req: Request, res: Response) => {
    try {
      const incomingProjects = req.body?.projects;
      if (!Array.isArray(incomingProjects)) {
        return res.status(400).json({ error: "صيغة المشاريع غير صالحة." });
      }
      ensureDataDir();
      const db = getV2Db();
      const currentRevision = readStoreRevisionSync();
      const clientBaseRevision =
        typeof req.body?.baseRevision === "number" && Number.isFinite(req.body.baseRevision)
          ? req.body.baseRevision
          : currentRevision;
      const isStaleWrite = clientBaseRevision < currentRevision;
      const existingProjects = readProjectsFromStoreSync();
      const existingById = new Map(existingProjects.map((p) => [p.id, p]));
      const deletedProjectIds = new Set(readDeletedProjectIdsSync());
      const incomingDeletedIds = Array.isArray(req.body?.deletedProjectIds)
        ? (req.body.deletedProjectIds as unknown[]).map((x) => String(x || "").trim()).filter(Boolean)
        : [];
      for (const delId of incomingDeletedIds) deletedProjectIds.add(delId);

      if (!isStaleWrite && existingProjects.length > 0) {
        const incomingIdSet = new Set(incomingProjects.map((p: StudioProject) => p.id));
        for (const ep of existingProjects) {
          if (!incomingIdSet.has(ep.id)) {
            deletedProjectIds.add(ep.id);
          }
        }
      }

      let mergedFromServer = false;

      const quarantinedProjects = incomingProjects
        .filter((proj: StudioProject) => !deletedProjectIds.has(proj.id))
        .map((proj: StudioProject) => {
          const sanitizedLib = Array.isArray(proj?.knowledgeLibrary)
            ? sanitizeAndUpgradeKnowledgeLibrary(
                proj.knowledgeLibrary,
                proj.deletedKnowledgeWorkIds,
              ).map((w) => reconcileStaleStarterWork(w) || w)
            : [];
          let nextProj: StudioProject = { ...proj, knowledgeLibrary: sanitizedLib };
          const purged = purgeBogusCharactersFromProject(nextProj);
          if (purged.removedCount > 0) {
            nextProj = repairProjectCharactersAndOutfits(purged.project).project;
          }

          const serverProj = existingById.get(proj.id);
          const allowForceOverwrite = req.body?.forceOverwrite === true;
          if (serverProj && !allowForceOverwrite) {
            const downgrade = detectDestructiveProjectDowngrade(serverProj, nextProj);
            if (isStaleWrite || downgrade.isDestructive) {
              if (downgrade.isDestructive) {
                console.warn(
                  `[store-guard] Blocked destructive downgrade for ${proj.id}: ${downgrade.reasons.join(", ")}`,
                );
                createStoreBackupSync("pre-destructive-guard", true);
              }
              const merged = mergeProjectRecords(nextProj, serverProj, {
                includeMissingEntitiesFromOther: true,
              });
              if (merged.changed || downgrade.isDestructive) {
                mergedFromServer = true;
                nextProj = merged.project;
              }
            }
          }
          return nextProj;
        });

      if (isStaleWrite) {
        const incomingIds = new Set(quarantinedProjects.map((p) => p.id));
        for (const sp of existingProjects) {
          if (!incomingIds.has(sp.id) && !deletedProjectIds.has(sp.id)) {
            quarantinedProjects.push(sp);
            mergedFromServer = true;
          }
        }
      }

      const deletedList = Array.from(deletedProjectIds).slice(-100);
      const written = writeProjectsToStoreSync(quarantinedProjects, currentRevision, deletedList);
      syncV2ProjectsListSafe(quarantinedProjects, deletedList, "put-projects");
      return res.json({
        ok: true,
        count: quarantinedProjects.length,
        deletedProjectIds: deletedList,
        revision: written.revision,
        updatedAt: written.updatedAt,
        mergedFromServer,
        v2Versions: collectVersionManifest(db),
      });
    } catch (err) {
      console.error("Failed writing store:", err);
      return res.status(500).json({ error: "تعذر حفظ المشاريع على الخادم." });
    }
  });

  app.post("/api/projects/patch-entity", (req: Request, res: Response) => {
    try {
      const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
      const kind = typeof req.body?.kind === "string" ? req.body.kind.trim() : "";
      const entityId = typeof req.body?.entityId === "string" ? req.body.entityId.trim() : "";
      const chapterId = typeof req.body?.chapterId === "string" ? req.body.chapterId.trim() : "";
      const upsert = Boolean(req.body?.upsert);
      const action = typeof req.body?.action === "string" ? req.body.action.trim() : "";
      const patch = req.body?.patch;
      if (!projectId || !kind || ((!patch || typeof patch !== "object") && action !== "delete")) {
        return res.status(400).json({ error: "بيانات التحديث المحدّد غير مكتملة." });
      }
      const projects = readProjectsFromStoreSync();
      const projIdx = projects.findIndex((p) => p.id === projectId);
      if (projIdx < 0) {
        return res.status(404).json({ error: "المشروع غير موجود على الخادم." });
      }
      const proj = projects[projIdx];
      const nowIso = new Date().toISOString();
      const today = nowIso.slice(0, 10);
      let touched = false;

      if (kind === "project-meta" && patch && typeof patch === "object") {
        const safePatch = { ...(patch as Record<string, unknown>) };
        if (typeof safePatch.seriesCoverUrl === "string" && !safePatch.seriesCoverUpdatedAt) {
          safePatch.seriesCoverUpdatedAt = nowIso;
        }
        projects[projIdx] = {
          ...proj,
          ...safePatch,
        };
        touched = true;
      } else if (kind === "character" && entityId) {
        const charPatch = { ...(patch as Record<string, unknown>) };
        if (typeof charPatch.portraitUrl === "string" && !charPatch.portraitUpdatedAt) {
          charPatch.portraitUpdatedAt = nowIso;
        }
        const idx = proj.characters.findIndex((c) => c.id === entityId);
        if (idx >= 0) {
          proj.characters[idx] = { ...proj.characters[idx], ...charPatch };
          touched = true;
        } else if (upsert && typeof charPatch.canonicalName === "string") {
          proj.characters.push({ ...(charPatch as unknown as StudioProject["characters"][number]), id: entityId });
          touched = true;
        }
      } else if (kind === "environment" && entityId) {
        const envPatch = { ...(patch as Record<string, unknown>) };
        if (envPatch.referenceAngles === null) {
          envPatch.referenceAngles = undefined;
        }
        if (typeof envPatch.referenceUrl === "string" && !envPatch.referenceUpdatedAt) {
          envPatch.referenceUpdatedAt = nowIso;
        }
        const idx = proj.environments.findIndex((e) => e.id === entityId);
        if (idx >= 0) {
          proj.environments[idx] = {
            ...proj.environments[idx],
            ...envPatch,
          };
          touched = true;
        } else if (upsert && typeof envPatch.name === "string") {
          proj.environments.push({ ...(envPatch as unknown as StudioProject["environments"][number]), id: entityId });
          touched = true;
        }
      } else if (kind === "outfit" && entityId) {
        const idx = proj.outfits.findIndex((o) => o.id === entityId);
        if (idx >= 0) {
          proj.outfits[idx] = { ...proj.outfits[idx], ...(patch as Record<string, unknown>) };
          touched = true;
        } else if (upsert && typeof (patch as Record<string, unknown>).label === "string") {
          proj.outfits.push({ ...(patch as unknown as StudioProject["outfits"][number]), id: entityId });
          touched = true;
        }
      } else if (kind === "chapter" && chapterId) {
        const chPatch = { ...(patch as Record<string, unknown>) };
        if (typeof chPatch.coverImageUrl === "string" && !chPatch.coverUpdatedAt) {
          chPatch.coverUpdatedAt = nowIso;
        }
        const idx = proj.chapters.findIndex((ch) => ch.id === chapterId);
        if (idx >= 0) {
          proj.chapters[idx] = { ...proj.chapters[idx], ...chPatch };
          touched = true;
        } else if (upsert && typeof chPatch.title === "string") {
          proj.chapters.push({ ...(chPatch as unknown as StudioProject["chapters"][number]), id: chapterId });
          touched = true;
        }
      } else if (kind === "panel" && chapterId && entityId) {
        const panPatch = { ...(patch as Record<string, unknown>) };
        if (typeof panPatch.imageUrl === "string" && !panPatch.imageUpdatedAt) {
          panPatch.imageUpdatedAt = nowIso;
        }
        const chIdx = proj.chapters.findIndex((ch) => ch.id === chapterId);
        if (chIdx >= 0) {
          const pIdx = proj.chapters[chIdx].panels.findIndex((pan) => pan.id === entityId);
          if (pIdx >= 0) {
            proj.chapters[chIdx].panels[pIdx] = {
              ...proj.chapters[chIdx].panels[pIdx],
              ...panPatch,
            };
            touched = true;
          } else if (upsert) {
            proj.chapters[chIdx].panels.push({
              ...(panPatch as unknown as StudioProject["chapters"][number]["panels"][number]),
              id: entityId,
            });
            touched = true;
          }
        }
      } else if (kind === "knowledge-work" && entityId) {
        if (action === "delete") {
          const prevLen = proj.knowledgeLibrary.length;
          proj.knowledgeLibrary = proj.knowledgeLibrary.filter((w) => w.id !== entityId);
          const deletedSet = new Set(proj.deletedKnowledgeWorkIds || []);
          const hadDeletedId = deletedSet.has(entityId);
          deletedSet.add(entityId);
          proj.deletedKnowledgeWorkIds = Array.from(deletedSet).slice(-200);
          touched = proj.knowledgeLibrary.length !== prevLen || !hadDeletedId;
        } else if (patch && typeof patch === "object") {
          const wPatch = patch as Record<string, unknown>;
          const idx = proj.knowledgeLibrary.findIndex((w) => w.id === entityId);
          if (idx >= 0) {
            proj.knowledgeLibrary[idx] = { ...proj.knowledgeLibrary[idx], ...wPatch };
            touched = true;
          } else if (upsert && typeof wPatch.title === "string") {
            proj.knowledgeLibrary.unshift({ ...(wPatch as unknown as KnowledgeWork), id: entityId });
            touched = true;
          }
          if (touched) {
            if (Array.isArray(proj.deletedKnowledgeWorkIds)) {
              proj.deletedKnowledgeWorkIds = proj.deletedKnowledgeWorkIds.filter((id) => id !== entityId);
            }
            proj.knowledgeLibrary = sanitizeAndUpgradeKnowledgeLibrary(
              proj.knowledgeLibrary,
              proj.deletedKnowledgeWorkIds,
            );
          }
        }
      }

      if (!touched) {
        return res.status(404).json({ error: "العنصر المطلوب تحديثه غير موجود على الخادم." });
      }
      projects[projIdx].updatedAt = today;
      const written = writeProjectsToStoreSync(projects, undefined, undefined, "entity-patch");
      const v2Synced = syncV2ProjectSafe(projects[projIdx], "patch-entity");
      return res.json({
        ok: true,
        revision: written.revision,
        updatedAt: written.updatedAt,
        v2Synced,
        v2Versions: collectVersionManifest(getV2Db(), projectId),
      });
    } catch (err) {
      console.error("Failed patching entity:", err);
      return res.status(500).json({ error: "تعذّر حفظ التعديل المحدّد على الخادم." });
    }
  });

  app.post("/api/projects/commit-project", (req: Request, res: Response) => {
    try {
      const incomingProj = req.body?.project as StudioProject | undefined;
      const projectId = String(req.body?.projectId || incomingProj?.id || "").trim();
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "node-commit";
      if (!projectId || !incomingProj || typeof incomingProj !== "object") {
        return res.status(400).json({ error: "بيانات المشروع غير مكتملة للحفظ الفوري." });
      }
      ensureDataDir();
      const currentRevision = readStoreRevisionSync();
      const existingProjects = readProjectsFromStoreSync();
      const deletedSet = new Set(readDeletedProjectIdsSync());
      if (deletedSet.has(projectId)) {
        return res.status(409).json({ error: "المشروع محذوف على الخادم." });
      }

      const sanitizedLib = Array.isArray(incomingProj.knowledgeLibrary)
        ? sanitizeAndUpgradeKnowledgeLibrary(
            incomingProj.knowledgeLibrary,
            incomingProj.deletedKnowledgeWorkIds,
          ).map((w) => reconcileStaleStarterWork(w) || w)
        : [];
      let nextProj: StudioProject = { ...incomingProj, id: projectId, knowledgeLibrary: sanitizedLib };
      const purged = purgeBogusCharactersFromProject(nextProj);
      if (purged.removedCount > 0) {
        nextProj = repairProjectCharactersAndOutfits(purged.project).project;
      }

      const idx = existingProjects.findIndex((p) => p.id === projectId);
      const updatedList = [...existingProjects];
      if (idx >= 0) {
        const diskProj = existingProjects[idx];
        if (Array.isArray(nextProj.chapters) && Array.isArray(diskProj?.chapters)) {
          nextProj = {
            ...nextProj,
            chapters: nextProj.chapters.map((ch) => {
              const diskCh = diskProj.chapters.find((dc) => dc.id === ch.id);
              if (!diskCh || !Array.isArray(ch.panels)) return ch;
              return {
                ...ch,
                panels: ch.panels.map((pan) => {
                  const diskPan = diskCh.panels.find((dp) => dp.id === pan.id);
                  if (!diskPan) return pan;
                  const sameImage = Boolean(pan.imageUrl && pan.imageUrl === diskPan.imageUrl);
                  if (
                    sameImage &&
                    (!pan.naturalWidth || !pan.naturalHeight) &&
                    diskPan.naturalWidth &&
                    diskPan.naturalHeight
                  ) {
                    return {
                      ...pan,
                      naturalWidth: diskPan.naturalWidth,
                      naturalHeight: diskPan.naturalHeight,
                      panelFormat: diskPan.panelFormat || pan.panelFormat,
                    };
                  }
                  return pan;
                }),
              };
            }),
          };
        }
        updatedList[idx] = nextProj;
      } else {
        updatedList.unshift(nextProj);
      }
      const backupReason =
        reason.startsWith("node:") || reason.includes("chapter") || reason.includes("draft")
          ? "node-commit"
          : "store-write";
      const written = writeProjectsToStoreSync(updatedList, currentRevision, undefined, backupReason);
      const v2Synced = syncV2ProjectSafe(nextProj, `commit:${reason}`);
      return res.json({
        ok: true,
        projectId,
        revision: written.revision,
        updatedAt: written.updatedAt,
        backupCreated: Boolean(written.backupFilename),
        backupFilename: written.backupFilename,
        v2Synced,
        v2Versions: collectVersionManifest(getV2Db(), projectId),
      });
    } catch (err) {
      console.error("Failed committing single project:", err);
      return res.status(500).json({ error: "تعذّر حفظ المشروع مباشرة على الخادم." });
    }
  });
}
