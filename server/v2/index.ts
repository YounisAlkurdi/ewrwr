import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { ContentHashCache } from "./cache/contentHashCache";
import { V2_SCHEMA_VERSION } from "./db/schema";
import { DomainError, NotFoundError, ValidationError } from "./domain/errors";
import { migrateV1StoreToV2 } from "./migration/migrateV1ToV2";
import { JobRunner } from "./pipeline/jobRunner";
import { CostLedger } from "./providers/costLedger";
import {
  getV2DeletedProjectIds,
  getV2StoreRevision,
  getV2StoreUpdatedAt,
  listLiveProjectDocuments,
  setV2StoreState,
} from "./repositories/storeReadModel";
import { StudioRepository } from "./repositories/studioRepository";
import { syncProjectToV2Repo } from "./repositories/syncProjectSnapshotToV2";
import { createCostRouter } from "./routes/createCostRouter";
import { createCutoverRouter } from "./routes/createCutoverRouter";
import { createGenerationGuardRouter } from "./routes/createGenerationGuardRouter";
import { createPipelineRouter } from "./routes/createPipelineRouter";
import { createPreflightRouter } from "./routes/createPreflightRouter";
import { createSyncRouter } from "./routes/createSyncRouter";
import { createV2Router } from "./routes/createV2Router";

export interface V2AppBundle {
  router: Router;
  repo: StudioRepository;
  cache: ContentHashCache;
  runner: JobRunner;
  ledger: CostLedger;
  recoveredJobsOnBoot: number;
  close(): void;
}

interface ParityProjectStats {
  id: string;
  title: string;
  chapters: number;
  panels: number;
  environments: number;
  propCards: number;
  cloudUrls: number;
}

function readV1StoreReadOnly(v1StorePath: string): Record<string, unknown> {
  if (!fs.existsSync(v1StorePath)) {
    throw new NotFoundError("ملف بيانات v1 غير موجود للترحيل.");
  }
  const raw = fs.readFileSync(v1StorePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ValidationError("صيغة ملف بيانات v1 غير صالحة.");
  }
  return parsed as Record<string, unknown>;
}

function collectV1ParityStats(v1Store: Record<string, unknown>): ParityProjectStats[] {
  const projects = Array.isArray(v1Store.projects) ? v1Store.projects : [];
  return projects
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
    .map((p) => {
      const chapters = Array.isArray(p.chapters) ? (p.chapters as Array<Record<string, unknown>>) : [];
      const envs = Array.isArray(p.environments) ? (p.environments as Array<Record<string, unknown>>) : [];
      const chars = Array.isArray(p.characters) ? (p.characters as Array<Record<string, unknown>>) : [];
      const props = Array.isArray(p.propCards) ? (p.propCards as Array<Record<string, unknown>>) : [];
      const urls = new Set<string>();
      const addUrl = (u: unknown) => {
        if (typeof u === "string" && u.trim().startsWith("https://")) urls.add(u.trim());
      };
      for (const e of envs) {
        addUrl(e.referenceUrl);
        for (const sl of Array.isArray(e.subLandmarks) ? (e.subLandmarks as Array<Record<string, unknown>>) : []) {
          addUrl(sl.referenceUrl);
        }
      }
      for (const pc of props) addUrl(pc.heroImageUrl);
      for (const ch of chars) {
        addUrl(ch.portraitUrl);
        addUrl(ch.expressionsSheetUrl);
      }
      let panelCount = 0;
      for (const c of chapters) {
        const panels = Array.isArray(c.panels) ? (c.panels as Array<Record<string, unknown>>) : [];
        panelCount += panels.length;
        for (const pn of panels) addUrl(pn.imageUrl);
      }
      return {
        id: String(p.id ?? ""),
        title: String(p.title ?? ""),
        chapters: chapters.length,
        panels: panelCount,
        environments: envs.length,
        propCards: props.length,
        cloudUrls: urls.size,
      };
    });
}

function collectV2ParityStats(repo: StudioRepository): ParityProjectStats[] {
  return repo.listProjects().map((proj) => {
    const snap = repo.getProjectSnapshot(proj.id);
    const urls = new Set<string>();
    const addUrl = (u: string | null) => {
      if (u && u.trim().startsWith("https://")) urls.add(u.trim());
    };
    for (const e of snap.environments) {
      addUrl(e.referenceUrl);
      for (const sl of e.subLandmarks) addUrl(sl.referenceUrl);
    }
    for (const pc of snap.propCards) addUrl(pc.heroImageUrl);
    for (const ch of snap.characters) {
      addUrl(ch.portraitUrl);
      addUrl(ch.expressionsSheetUrl);
    }
    let panelCount = 0;
    for (const c of snap.chapters) {
      panelCount += c.panels.length;
      for (const pn of c.panels) addUrl(pn.imageUrl);
    }
    return {
      id: proj.id,
      title: proj.title,
      chapters: snap.chapters.length,
      panels: panelCount,
      environments: snap.environments.length,
      propCards: snap.propCards.length,
      cloudUrls: urls.size,
    };
  });
}

function findLatestBackupStoreCandidate(dbPath: string, v1StorePath: string): Record<string, unknown> | null {
  const backupsDir = path.join(path.dirname(dbPath), "backups");
  if (fs.existsSync(backupsDir)) {
    const files = fs
      .readdirSync(backupsDir)
      .filter((f) => /^store-r\d+.*\.json$/i.test(f))
      .map((f) => {
        const full = path.join(backupsDir, f);
        const revMatch = f.match(/^store-r(\d+)/i);
        const rev = revMatch ? Number(revMatch[1]) : 0;
        const mtimeMs = fs.statSync(full).mtimeMs;
        return { full, rev, mtimeMs };
      })
      .sort((a, b) => (b.rev !== a.rev ? b.rev - a.rev : b.mtimeMs - a.mtimeMs));

    for (const entry of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(entry.full, "utf8")) as Record<string, unknown>;
        const store =
          parsed?.store && typeof parsed.store === "object" && !Array.isArray(parsed.store)
            ? (parsed.store as Record<string, unknown>)
            : parsed;
        if (store && Array.isArray(store.projects)) {
          return store;
        }
      } catch {
        // try next backup
      }
    }
  }
  if (fs.existsSync(v1StorePath)) {
    try {
      return readV1StoreReadOnly(v1StorePath);
    } catch {
      return null;
    }
  }
  return null;
}

function hydrateRepoFromStoreSnapshot(repo: StudioRepository, store: Record<string, unknown>): void {
  const rawProjects = Array.isArray(store.projects) ? store.projects : [];
  for (const proj of rawProjects) {
    if (proj && typeof proj === "object" && typeof (proj as Record<string, unknown>).id === "string") {
      syncProjectToV2Repo(repo, proj);
    }
  }
  setV2StoreState(repo.db, {
    revision: typeof store.revision === "number" ? store.revision : 1,
    updatedAt: typeof store.updatedAt === "string" ? store.updatedAt : new Date().toISOString(),
    deletedProjectIds: Array.isArray(store.deletedProjectIds)
      ? (store.deletedProjectIds as unknown[]).map((x) => String(x || "").trim()).filter(Boolean)
      : [],
  });
}

function quarantineCorruptSqliteFiles(dbPath: string): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const quarantineDir = path.join(path.dirname(dbPath), "backups", `corrupt-${stamp}`);
  fs.mkdirSync(quarantineDir, { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const src = `${dbPath}${suffix}`;
    if (fs.existsSync(src)) {
      fs.renameSync(src, path.join(quarantineDir, `${path.basename(dbPath)}${suffix}`));
    }
  }
}

/**
 * Bootstraps the complete, isolated Sifr Studio v2 engine (Phases 1–4)
 * ready to be mounted side-by-side at `/api/v2` without touching v1 routes.
 */
export function createV2App(options?: {
  dbPath?: string;
  v1StorePath?: string;
  autoSeedReadModel?: boolean;
}): V2AppBundle {
  const dbPath =
    options?.dbPath ??
    process.env.STUDIO_V2_DB_PATH ??
    path.join(process.cwd(), "data", "studio-v2.sqlite");

  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const v1StorePath =
    options?.v1StorePath ??
    path.join(process.cwd(), "data", "studio-store.json");

  let repo: StudioRepository;
  let recoveredFromCorruptDb = false;
  try {
    repo = new StudioRepository(dbPath);
    if (dbPath !== ":memory:") {
      const qc = repo.db.prepare("PRAGMA quick_check").all() as Array<{ quick_check?: string }>;
      if (qc[0]?.quick_check !== "ok") {
        throw new Error(`PRAGMA quick_check failed: ${JSON.stringify(qc)}`);
      }
      listLiveProjectDocuments(repo.db);
      repo.listProjects();
    }
  } catch (err) {
    if (dbPath === ":memory:") throw err;
    console.warn("[v2-boot] Detected malformed SQLite DB, quarantining and rebuilding from backup:", err);
    try {
      // Close aborted handle if assigned
      repo!.close();
    } catch {
      // ignore close failure
    }
    quarantineCorruptSqliteFiles(dbPath);
    repo = new StudioRepository(dbPath);
    recoveredFromCorruptDb = true;
  }

  const cache = new ContentHashCache(repo.db);
  const runner = new JobRunner(repo);
  const ledger = new CostLedger(repo.db);

  // Crash-safe startup: recover any jobs interrupted during a previous restart
  const recovered = runner.recoverStuckJobs(undefined, 0);

  if (recoveredFromCorruptDb) {
    const backupStore = findLatestBackupStoreCandidate(dbPath, v1StorePath);
    if (backupStore) {
      hydrateRepoFromStoreSnapshot(repo, backupStore);
    }
  }

  // Hydrate lossless SQLite v2 read-model on upgrade (existing migrated DB) or explicit opt-in.
  // Leaves fresh test/dry-run DBs empty so explicit migration semantics remain intact.
  const shouldAutoSeed =
    listLiveProjectDocuments(repo.db).length === 0 &&
    fs.existsSync(v1StorePath) &&
    (options?.autoSeedReadModel === true || repo.listProjects().length > 0);
  if (shouldAutoSeed) {
    try {
      const v1Store = readV1StoreReadOnly(v1StorePath);
      hydrateRepoFromStoreSnapshot(repo, v1Store);
    } catch (err) {
      console.warn("[v2-boot] Failed seeding v2 read-model documents:", err);
    }
  }

  const router = express.Router();
  router.use(express.json({ limit: "2mb" }));

  // Operational health (safe, no absolute paths leaked)
  router.get("/health", (_req: Request, res: Response) => {
    const projectsCount = repo.listProjects().length;
    const cacheStats = cache.stats();
    res.json({
      ok: true,
      engine: "sifr-v2-sqlite",
      schemaVersion: V2_SCHEMA_VERSION,
      dbMode: dbPath === ":memory:" ? "memory" : "file",
      projectsCount,
      cacheEntries: cacheStats.totalEntries,
      recoveredJobsOnBoot: recovered.length,
    });
  });

  // Read-only full-fidelity project list served directly from v2 SQLite read-model
  router.get("/store/projects", (_req: Request, res: Response, next: NextFunction) => {
    try {
      const documents = listLiveProjectDocuments(repo.db);
      res.json({
        ok: true,
        source: "v2-sqlite",
        projects: documents,
        deletedProjectIds: getV2DeletedProjectIds(repo.db),
        revision: getV2StoreRevision(repo.db),
        updatedAt: getV2StoreUpdatedAt(repo.db),
      });
    } catch (err) {
      next(err);
    }
  });

  // Read-only migration dry-run into ephemeral :memory: DB (never mutates v1 or live v2!)
  router.post("/migration/dry-run", (_req: Request, res: Response, next: NextFunction) => {
    try {
      const v1Store = readV1StoreReadOnly(v1StorePath);
      const tempRepo = new StudioRepository(":memory:");
      try {
        const report = migrateV1StoreToV2(v1Store, tempRepo);
        res.json({ ok: true, dryRun: true, report });
      } finally {
        tempRepo.close();
      }
    } catch (err) {
      next(err);
    }
  });

  // Explicit-confirmation idempotent migration into live v2 SQLite (v1 stays read-only!)
  router.post("/migration/apply", (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
      if (body.confirm !== true) {
        throw new ValidationError("يجب تأكيد الترحيل صراحةً بتمرير { confirm: true }.");
      }
      const v1Store = readV1StoreReadOnly(v1StorePath);
      const report = migrateV1StoreToV2(v1Store, repo);
      const rawProjects = Array.isArray(v1Store.projects) ? v1Store.projects : [];
      const syncedProjects = rawProjects
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object" && typeof p.id === "string"))
        .map((p) => syncProjectToV2Repo(repo, p));
      setV2StoreState(repo.db, {
        revision: typeof v1Store.revision === "number" ? v1Store.revision : 1,
        updatedAt: typeof v1Store.updatedAt === "string" ? v1Store.updatedAt : new Date().toISOString(),
        deletedProjectIds: Array.isArray(v1Store.deletedProjectIds)
          ? (v1Store.deletedProjectIds as unknown[]).map((x) => String(x || "").trim()).filter(Boolean)
          : [],
      });
      res.json({ ok: true, applied: true, report, syncedProjects });
    } catch (err) {
      next(err);
    }
  });

  // Side-by-side read-only parity audit comparing v1 JSON vs live v2 SQLite
  router.get("/migration/compare", (_req: Request, res: Response, next: NextFunction) => {
    try {
      const v1Store = readV1StoreReadOnly(v1StorePath);
      const v1Stats = collectV1ParityStats(v1Store);
      const v2Stats = collectV2ParityStats(repo);
      const v2ById = new Map(v2Stats.map((s) => [s.id, s]));

      const projects = v1Stats.map((s1) => {
        const s2 = v2ById.get(s1.id) ?? null;
        const inSync =
          s2 !== null &&
          s1.chapters === s2.chapters &&
          s1.panels === s2.panels &&
          s1.environments === s2.environments &&
          s1.propCards === s2.propCards &&
          s1.cloudUrls === s2.cloudUrls;
        return { id: s1.id, title: s1.title, v1: s1, v2: s2, inSync };
      });

      res.json({
        ok: true,
        allInSync: projects.every((p) => p.inSync),
        v1ProjectsCount: v1Stats.length,
        v2ProjectsCount: v2Stats.length,
        projects,
      });
    } catch (err) {
      next(err);
    }
  });

  // Live shadow-read latency & payload benchmark: v1 JSON vs v2 SQLite
  router.get("/migration/benchmark", (_req: Request, res: Response, next: NextFunction) => {
    try {
      const t1 = performance.now();
      const rawBytes = fs.readFileSync(v1StorePath);
      const v1Store = JSON.parse(rawBytes.toString("utf8")) as Record<string, unknown>;
      const v1ReadMs = Math.round((performance.now() - t1) * 100) / 100;
      const v1Bytes = rawBytes.length;

      const t2 = performance.now();
      const v2Projects = repo.listProjects();
      const v2ListJson = JSON.stringify(v2Projects);
      const v2ListMs = Math.round((performance.now() - t2) * 100) / 100;
      const v2ListBytes = Buffer.byteLength(v2ListJson, "utf8");

      const targetProj =
        v2Projects.find((p) => p.id === "proj-1797959706546") ?? v2Projects[0] ?? null;

      let v2SnapshotMs = 0;
      let v2SnapshotBytes = 0;
      let v2SinglePanelMs = 0;
      let v2SinglePanelBytes = 0;
      let sampleProjectId: string | null = null;

      if (targetProj) {
        sampleProjectId = targetProj.id;
        const t3 = performance.now();
        const snap = repo.getProjectSnapshot(targetProj.id);
        const snapJson = JSON.stringify(snap);
        v2SnapshotMs = Math.round((performance.now() - t3) * 100) / 100;
        v2SnapshotBytes = Buffer.byteLength(snapJson, "utf8");

        const firstPanel = snap.chapters.flatMap((c) => c.panels)[0];
        if (firstPanel) {
          const t4 = performance.now();
          const panel = repo.getPanel(firstPanel.id);
          const panelJson = JSON.stringify(panel);
          v2SinglePanelMs = Math.round((performance.now() - t4) * 100) / 100;
          v2SinglePanelBytes = Buffer.byteLength(panelJson, "utf8");
        }
      }

      const v1Count = Array.isArray(v1Store.projects) ? v1Store.projects.length : 0;
      res.json({
        ok: true,
        v1: { readMs: v1ReadMs, bytes: v1Bytes, projectsCount: v1Count },
        v2: {
          listMs: v2ListMs,
          listBytes: v2ListBytes,
          snapshotMs: v2SnapshotMs,
          snapshotBytes: v2SnapshotBytes,
          singlePanelMs: v2SinglePanelMs,
          singlePanelBytes: v2SinglePanelBytes,
          sampleProjectId,
        },
        payloadReductionPct:
          v1Bytes > 0 && v2SinglePanelBytes > 0
            ? Math.round((1 - v2SinglePanelBytes / v1Bytes) * 1000) / 10
            : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Mount Phase 1–4 + Phase B sync + Phase C generation guard + Stage F cutover routers
  const computeParityAllInSync = (): boolean => {
    const v1Store = readV1StoreReadOnly(v1StorePath);
    const v1Stats = collectV1ParityStats(v1Store);
    const v2Stats = collectV2ParityStats(repo);
    const v2ById = new Map(v2Stats.map((s) => [s.id, s]));
    return v1Stats.every((s1) => {
      const s2 = v2ById.get(s1.id) ?? null;
      return (
        s2 !== null &&
        s1.chapters === s2.chapters &&
        s1.panels === s2.panels &&
        s1.environments === s2.environments &&
        s1.propCards === s2.propCards &&
        s1.cloudUrls === s2.cloudUrls
      );
    });
  };

  router.use(createV2Router(repo));
  router.use(createSyncRouter(repo));
  router.use(createGenerationGuardRouter(repo, cache, ledger));
  router.use(
    createCutoverRouter({
      repo,
      cache,
      ledger,
      v1StorePath,
      dbPath,
      computeParityAllInSync,
    }),
  );
  router.use(createPipelineRouter(runner, cache));
  router.use(createPreflightRouter(repo));
  router.use(createCostRouter(ledger));

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        details: err.details ?? null,
      });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error("[v2 app error]", message);
    res.status(500).json({ error: "خطأ داخلي في الخادم.", code: "INTERNAL_ERROR" });
  });

  return {
    router,
    repo,
    cache,
    runner,
    ledger,
    recoveredJobsOnBoot: recovered.length,
    close() {
      repo.close();
    },
  };
}
