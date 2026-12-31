import {
  Loader2,
  Moon,
  PanelLeft,
  Play,
  RotateCcw,
  Square,
  Sun,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AutomationView } from "./components/AutomationView";
import { BibleView } from "./components/BibleView";
import { CloudSyncButton } from "./components/CloudSyncButton";
import { ExportModal } from "./components/ExportModal";
import { KnowledgeEconomicsView } from "./components/KnowledgeEconomicsView";
import { NodeInspectorModal } from "./components/NodeInspectorModal";
import { NodePaletteDrawer } from "./components/NodePaletteDrawer";
import { OverviewView } from "./components/OverviewView";
import { ProviderSelectorModal } from "./components/ProviderSelectorModal";
import { SidePreviewDrawer } from "./components/SidePreviewDrawer";
import { WorkflowCanvas } from "./components/WorkflowCanvas";
import { WorkspaceView } from "./components/WorkspaceView";
import { createBlankProject, createSeedProject } from "./data/seedProject";
import { applyMissingBubbleEnglishMap } from "./lib/bilingualBubbles";
import {
  purgeBogusCharactersFromProject,
  repairProjectCharactersAndOutfits,
  sanitizeMissingAssetLinks,
} from "./lib/bibleContext";
import {
  buildBibleSyncRunLog,
  mergeExtractedBible,
  syncProjectBible,
} from "./lib/bibleExtractor";
import {
  computeCloudSyncFingerprint,
  mergeRestoredCloudProject,
  reconcileAutoCloudHydration,
  rewriteProjectMediaUrls,
  toSafeFirestoreId,
  type CloudProjectRestorePayload,
} from "./lib/firebaseSanitize";
import { sanitizeAndUpgradeKnowledgeLibrary } from "./lib/knowledgeRag";
import { mergeProjectRecords, reconcileReloadProjects } from "./lib/projectMerge";
import {
  loadProjectsFromAdapter,
  saveProjectsDifferential,
  syncV2Versions,
  type SyncConflictInfo,
} from "./lib/studioStorageAdapter";
import {
  buildKeepaliveEntityPatches,
  commitProjectToServer,
  computeCriticalAssetsSignature,
  flushKeepalivePatchesWithBeacon,
  subscribeServerRevision,
} from "./lib/storeSync";
import {
  createWorkflowFromPreset,
  createWorkflowNode,
  getSelectableWorkflowPresets,
  reconcilePresetWorkflowNodes,
  WORKFLOW_PRESETS,
} from "./lib/workflowCatalog";
import { executeWorkflowDAG, sanitizeStuckRunningNodes } from "./lib/workflowRunner";
import type { ModelRun, StudioProject, StudioTab } from "./types/studio";
import type { StudioNodeType, WorkflowDefinition, WorkflowNode } from "./types/workflow";

const STORAGE_KEY = "sifr-studio-projects-v1";
const STORAGE_META_KEY = "sifr-studio-sync-meta-v1";
const WORKFLOW_CHECKPOINTS_KEY = "sifr-studio-workflow-checkpoints-v1";
const ACTIVE_PROJECT_KEY = "sifr-studio-active-project-id";
const THEME_KEY = "sifr-studio-theme";
const UI_MODE_KEY = "sifr-studio-ui-mode";

interface WorkflowCheckpointMap {
  [projectId: string]: {
    activeWorkflowId?: string;
    workflows: WorkflowDefinition[];
    savedAt: number;
  };
}

function saveWorkflowCheckpoint(projectId: string, workflows: WorkflowDefinition[], activeWorkflowId?: string): void {
  try {
    const raw = localStorage.getItem(WORKFLOW_CHECKPOINTS_KEY);
    const map: WorkflowCheckpointMap = raw ? (JSON.parse(raw) as WorkflowCheckpointMap) : {};
    // Strip overly large image/text payloads from checkpoint snapshots so localStorage never overflows
    const compactWorkflows: WorkflowDefinition[] = workflows.map((w) => ({
      ...w,
      nodes: (w.nodes || []).map((n) => ({
        ...n,
        lastInput: undefined,
      })),
    }));
    map[projectId] = { activeWorkflowId, workflows: compactWorkflows, savedAt: Date.now() };
    localStorage.setItem(WORKFLOW_CHECKPOINTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function applyWorkflowCheckpoints(list: StudioProject[]): { projects: StudioProject[]; recoveredRuns: number; restoredFromLocal: boolean } {
  let map: WorkflowCheckpointMap = {};
  try {
    const raw = localStorage.getItem(WORKFLOW_CHECKPOINTS_KEY);
    if (raw) map = JSON.parse(raw) as WorkflowCheckpointMap;
  } catch {
    map = {};
  }
  let recoveredRuns = 0;
  let restoredFromLocal = false;
  const projects = list.map((p) => {
    let workflows = p.workflows || [];
    let activeWorkflowId = p.activeWorkflowId;
    const cp = map[p.id];
    if (cp && Array.isArray(cp.workflows) && cp.workflows.length > 0) {
      const wfScore = (wfs: WorkflowDefinition[]) =>
        wfs.reduce(
          (acc, w) => {
            const done = (w.nodes || []).filter((n) => n.status === "done" || n.status === "skipped").length;
            const ts = Math.max(Date.parse(w.lastRunAt || "") || 0, Date.parse(w.updatedAt || "") || 0);
            return { done: acc.done + done, ts: Math.max(acc.ts, ts) };
          },
          { done: 0, ts: 0 },
        );
      const srvScore = wfScore(workflows);
      const locScore = wfScore(cp.workflows);
      if (workflows.length === 0 || locScore.ts > srvScore.ts || (locScore.ts === srvScore.ts && locScore.done > srvScore.done)) {
        workflows = cp.workflows;
        activeWorkflowId = cp.activeWorkflowId || workflows[0]?.id;
        restoredFromLocal = true;
      }
    }
    const sanitized = workflows.map((w) => {
      const res = sanitizeStuckRunningNodes(w);
      recoveredRuns += res.recoveredCount;
      return res.workflow;
    });
    return { ...p, workflows: sanitized, activeWorkflowId };
  });
  return { projects, recoveredRuns, restoredFromLocal };
}

interface LocalSyncMeta {
  dirty: boolean;
  lastMutatedAt: number;
  lastSavedAt: number;
  knownServerRevision: number;
}

function readSyncMeta(): LocalSyncMeta {
  try {
    const raw = localStorage.getItem(STORAGE_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalSyncMeta>;
      return {
        dirty: Boolean(parsed.dirty),
        lastMutatedAt: Number(parsed.lastMutatedAt || 0),
        lastSavedAt: Number(parsed.lastSavedAt || 0),
        knownServerRevision: Number(parsed.knownServerRevision || 0),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { dirty: false, lastMutatedAt: 0, lastSavedAt: 0, knownServerRevision: 0 };
}

function writeSyncMeta(patch: Partial<LocalSyncMeta>): void {
  try {
    const prev = readSyncMeta();
    localStorage.setItem(STORAGE_META_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // ignore storage errors
  }
}

function upgradeLegacySeedProjects(list: StudioProject[]): StudioProject[] {
  const freshSeed = createSeedProject();
  const freshCh1 = freshSeed.chapters[0];
  return list.map((p) => {
    const cleanKnowledge = Array.isArray(p.knowledgeLibrary)
      ? sanitizeAndUpgradeKnowledgeLibrary(p.knowledgeLibrary, p.deletedKnowledgeWorkIds)
      : freshSeed.knowledgeLibrary;

    if (p.id !== "proj-ash-observatory" || !freshCh1) {
      return { ...p, knowledgeLibrary: cleanKnowledge };
    }
    const ch1 = p.chapters.find((c) => c.id === "ch-1" || c.number === 1);
    if (!ch1) {
      return { ...p, knowledgeLibrary: cleanKnowledge };
    }

    const seedEnByBubbleId: Record<string, string> = {};
    for (const sch of freshSeed.chapters) {
      for (const sp of sch.panels || []) {
        for (const sb of sp.bubbles || []) {
          if (sb.textEn) seedEnByBubbleId[sb.id] = sb.textEn;
        }
      }
    }

    const needsAnimeV7Upgrade =
      p.styleProfile?.id !== "style-korean-anime-manhwa-v7" ||
      ch1.standardSize === "webtoon-800x1280";

    if (!needsAnimeV7Upgrade) {
      const backfilled = applyMissingBubbleEnglishMap(p.chapters, seedEnByBubbleId);
      return {
        ...p,
        knowledgeLibrary: cleanKnowledge,
        ...(backfilled.updatedCount > 0 ? { chapters: backfilled.chapters } : {}),
      };
    }

    return {
      ...p,
      format: freshSeed.format,
      styleProfile: freshSeed.styleProfile,
      discovery: freshSeed.discovery,
      synopsis: freshSeed.synopsis,
      outline: freshSeed.outline,
      worldFacts: freshSeed.worldFacts,
      characters: freshSeed.characters,
      outfits: freshSeed.outfits,
      environments: freshSeed.environments,
      motionRules: freshSeed.motionRules,
      knowledgeLibrary: freshSeed.knowledgeLibrary,
      chapters: freshSeed.chapters,
      selectedTextProviderId: p.selectedTextProviderId || freshSeed.selectedTextProviderId,
      selectedTextModel: p.selectedTextModel || freshSeed.selectedTextModel,
      selectedImageProviderId: p.selectedImageProviderId || freshSeed.selectedImageProviderId,
      selectedImageModel: p.selectedImageModel || freshSeed.selectedImageModel,
      updatedAt: freshSeed.updatedAt,
    };
  });
}

function loadInitialProjects(): StudioProject[] {
  // Phase B: localStorage stores UI preferences only (never the ~2 MB projects array).
  return [createSeedProject()];
}

function upgradeWorkflowBridgeNodes(wf: WorkflowDefinition): WorkflowDefinition {
  let changed = false;
  const nextNodes = wf.nodes.map((n) => {
    if (n.type !== "gemini_web_bridge") return n;
    const params = { ...(n.parameters || {}) };
    let nodeChanged = false;
    if (n.title.includes("جمناي ويب")) {
      nodeChanged = true;
    }
    if (typeof params.targetUrl !== "string" || !params.targetUrl.trim()) {
      params.targetUrl = "https://gemini.google.com/image";
      nodeChanged = true;
    }
    if (
      params.captureMode !== "auto" &&
      params.captureMode !== "downloads-watch" &&
      params.captureMode !== "dom-image"
    ) {
      params.captureMode = "auto";
      nodeChanged = true;
    }
    if (typeof params.autoDownloadPanelKit !== "boolean") {
      params.autoDownloadPanelKit = false;
      nodeChanged = true;
    }
    if (typeof params.smartAdaptiveHeroRouting !== "boolean") {
      params.smartAdaptiveHeroRouting = true;
      nodeChanged = true;
    }
    if (!nodeChanged) return n;
    changed = true;
    return {
      ...n,
      title: n.title.includes("جمناي ويب") ? "جسر المتصفح الشامل (ماكرو 5 نقرات)" : n.title,
      parameters: params,
    };
  });
  let nextName = wf.name;
  let nextDesc = wf.description;
  if (wf.presetId === "gemini-web-multi-chapter" && nextName.includes("جمناي ويب")) {
    nextName = "طابور فصول + جسر المتصفح الشامل (ماكرو أي موقع)";
    nextDesc = "تشغيل متسلسل لعدة فصول بالترتيب مع توليد اللوحات عبر إضافة Chrome على أي موقع توليد صور محدد والتقاط النتائج تلقائياً من مجلد التنزيلات أو الصفحة.";
    changed = true;
  } else if (wf.presetId === "full-manhwa-pipeline" && nextDesc.includes("جمناي ويب")) {
    nextDesc = "مسار واضح من 6 مراحل: التخطيط + RAG السردي ← صياغة متكيفة ← تقسيم اللوحات ← الرسم (أو جسر المتصفح الشامل) ← المركّب والقارئ.";
    changed = true;
  }
  const nextWf = changed ? { ...wf, name: nextName, description: nextDesc, nodes: nextNodes } : wf;
  return reconcilePresetWorkflowNodes(nextWf);
}

function ensureProjectWorkflow(project: StudioProject): WorkflowDefinition {
  const existing = project.workflows?.find((w) => w.id === project.activeWorkflowId) || project.workflows?.[0];
  if (existing && Array.isArray(existing.nodes)) {
    return upgradeWorkflowBridgeNodes(existing);
  }
  const chNum = project.chapters[0]?.number || 1;
  return createWorkflowFromPreset("full-manhwa-pipeline", chNum);
}

export default function App() {
  const [projects, setProjects] = useState<StudioProject[]>(loadInitialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    const initialList = loadInitialProjects();
    try {
      const savedId = localStorage.getItem(ACTIVE_PROJECT_KEY);
      if (savedId && initialList.some((p) => p.id === savedId)) {
        return savedId;
      }
    } catch {
      // ignore storage errors
    }
    return initialList[0].id;
  });

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [inspectorNodeId, setInspectorNodeId] = useState<string | null>(null);
  const [classicEditorTab, setClassicEditorTab] = useState<StudioTab | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [runningProjectIds, setRunningProjectIds] = useState<Record<string, boolean>>({});
  const execAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const activeProjectIdRef = useRef(activeProjectId);
  const isExecuting = Boolean(runningProjectIds[activeProjectId]);
  const runningProjectsList = useMemo(
    () => projects.filter((p) => Boolean(runningProjectIds[p.id])),
    [projects, runningProjectIds],
  );

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === "dark";
    } catch {
      return false;
    }
  });
  const [uiMode, setUiMode] = useState<"quick" | "advanced">(() => {
    try {
      return localStorage.getItem(UI_MODE_KEY) === "advanced" ? "advanced" : "quick";
    } catch {
      return "quick";
    }
  });
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);
  const [syncConflict, setSyncConflict] = useState<SyncConflictInfo | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(UI_MODE_KEY, uiMode);
    } catch {
      // ignore storage errors
    }
  }, [uiMode]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    try {
      localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
    try {
      if (activeProjectId) {
        localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
      }
    } catch {
      // ignore storage errors
    }
  }, [activeProjectId]);

  const initialMeta = readSyncMeta();
  const latestProjectsRef = useRef(projects);
  const lastSyncedProjectsRef = useRef<StudioProject[]>(projects);
  const pendingSaveRef = useRef(initialMeta.dirty);
  const dirtyRef = useRef(initialMeta.dirty);
  const skipHydratedSnapshotRef = useRef<StudioProject[] | null>(null);
  const saveInFlightRef = useRef(false);
  const saveQueuedRef = useRef(false);
  const serverRevisionRef = useRef(initialMeta.knownServerRevision);
  const lastCriticalSigRef = useRef("");
  const deletedProjectIdsRef = useRef<string[]>([]);

  useEffect(() => {
    return subscribeServerRevision((rev) => {
      if (rev > serverRevisionRef.current) {
        serverRevisionRef.current = rev;
        writeSyncMeta({ knownServerRevision: rev });
      }
    });
  }, []);

  const serverSaveRetryTimerRef = useRef<number | null>(null);

  const flushProjectsToServer = async (
    explicitSnapshot?: StudioProject[],
    options?: { forceOverwrite?: boolean },
  ) => {
    if (explicitSnapshot) {
      latestProjectsRef.current = explicitSnapshot;
    }
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true;
      pendingSaveRef.current = true;
      return;
    }
    if (serverSaveRetryTimerRef.current) {
      window.clearTimeout(serverSaveRetryTimerRef.current);
      serverSaveRetryTimerRef.current = null;
    }
    saveInFlightRef.current = true;
    const scheduleRetry = () => {
      if (serverSaveRetryTimerRef.current) return;
      serverSaveRetryTimerRef.current = window.setTimeout(() => {
        serverSaveRetryTimerRef.current = null;
        if (dirtyRef.current || pendingSaveRef.current) {
          void flushProjectsToServer();
        }
      }, 8000);
    };
    try {
      do {
        saveQueuedRef.current = false;
        pendingSaveRef.current = false;
        const snapshot = latestProjectsRef.current;
        const result = await saveProjectsDifferential({
          prevProjects: lastSyncedProjectsRef.current,
          nextProjects: snapshot,
          baseRevision: serverRevisionRef.current,
          deletedProjectIds: deletedProjectIdsRef.current,
          forceOverwrite: options?.forceOverwrite,
        });
        if (result.status === 409 && result.conflict) {
          // Stop auto-retry immediately on conflict — never silently overwrite another session!
          pendingSaveRef.current = true;
          dirtyRef.current = true;
          writeSyncMeta({ dirty: true });
          setSyncConflict(result.conflict);
          break;
        }
        if (!result.ok) {
          pendingSaveRef.current = true;
          dirtyRef.current = true;
          writeSyncMeta({ dirty: true });
          setToast({
            msg: result.error || `تعذّر حفظ التغييرات على الخادم (رمز ${result.status}) — ستُعاد المحاولة تلقائيًا.`,
            isError: true,
          });
          scheduleRetry();
          break;
        }
        setSyncConflict(null);
        if (typeof result.revision === "number") {
          const nextRev = Math.max(serverRevisionRef.current, result.revision);
          serverRevisionRef.current = nextRev;
          writeSyncMeta({ knownServerRevision: nextRev });
        }
        if (!saveQueuedRef.current) {
          lastSyncedProjectsRef.current = snapshot;
          dirtyRef.current = false;
          writeSyncMeta({ dirty: false, lastSavedAt: Date.now() });
        }
        if (result.mergedFromServer && !saveQueuedRef.current) {
          void refreshProjectsFromServer();
        }
      } while (saveQueuedRef.current);
    } catch {
      pendingSaveRef.current = true;
      dirtyRef.current = true;
      writeSyncMeta({ dirty: true });
      scheduleRetry();
    } finally {
      saveInFlightRef.current = false;
    }
  };

  const refreshProjectsFromServer = useCallback(async (options?: { forceReplaceLocal?: boolean }) => {
    try {
      const json = await loadProjectsFromAdapter();
      if (!json) return;
      if (typeof json.revision === "number") {
        serverRevisionRef.current = Math.max(serverRevisionRef.current, json.revision);
        writeSyncMeta({ knownServerRevision: serverRevisionRef.current });
      }
      if (Array.isArray(json.deletedProjectIds)) {
        deletedProjectIdsRef.current = Array.from(
          new Set([...deletedProjectIdsRef.current, ...json.deletedProjectIds]),
        );
      }
      if (Array.isArray(json.projects) && json.projects.length > 0) {
        const deletedSet = new Set(deletedProjectIdsRef.current);
        const upgraded = upgradeLegacySeedProjects(
          json.projects.filter((p) => !deletedSet.has(p.id)),
        ).map((p) => {
          const purged = purgeBogusCharactersFromProject(p);
          return purged.removedCount > 0 ? repairProjectCharactersAndOutfits(purged.project).project : purged.project;
        });
        const currentById = new Map(latestProjectsRef.current.map((p) => [p.id, p]));
        const merged = upgraded.map((sp) => {
          const lp = currentById.get(sp.id);
          if (options?.forceReplaceLocal || !lp || (!dirtyRef.current && !saveQueuedRef.current)) return sp;
          return mergeProjectRecords(lp, sp, { includeMissingEntitiesFromOther: true }).project;
        });
        lastCriticalSigRef.current = computeCriticalAssetsSignature(merged);
        if (options?.forceReplaceLocal || (!dirtyRef.current && !saveQueuedRef.current)) {
          lastSyncedProjectsRef.current = merged;
          dirtyRef.current = false;
          pendingSaveRef.current = false;
          writeSyncMeta({ dirty: false });
          setSyncConflict(null);
        }
        skipHydratedSnapshotRef.current = merged;
        setProjects(merged);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const [serverHydrated, setServerHydrated] = useState(false);
  const [bootRetryTick, setBootRetryTick] = useState(0);
  const bootRetriesRef = useRef(0);
  useEffect(() => {
    let active = true;
    let bootFetchSucceeded = false;
    let retryTimer: number | null = null;
    const syncMetaOnBoot = readSyncMeta();
    const hasExistingLocalStorage = false;
    // Free up legacy ~2 MB projects cache from localStorage; UI prefs stay intact.
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }

    Promise.all([
      loadProjectsFromAdapter(),
      fetch("/api/providers").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/studio/check-assets").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(([projJson, provJson, assetsJson]) => {
        if (!active) return;
        // CRITICAL: Never hydrate or push local/seed state when GET /api/projects failed or timed out!
        if (!projJson || typeof projJson !== "object") {
          bootRetriesRef.current += 1;
          if (bootRetriesRef.current <= 5) {
            setToast({
              msg: `تعذر الاتصال بقاعدة الخادم مؤقتًا — إعادة محاولة التحميل (${bootRetriesRef.current}/5) لحماية بياناتك...`,
              isError: true,
            });
            retryTimer = window.setTimeout(() => {
              if (active) setBootRetryTick((t) => t + 1);
            }, 3000);
          } else {
            setToast({
              msg: "تعذر تحميل المشاريع من الخادم — تم إيقاف الحفظ التلقائي مؤقتًا لحماية عملك من الاستبدال الفارغ.",
              isError: true,
            });
          }
          return;
        }
        bootFetchSucceeded = true;
        bootRetriesRef.current = 0;
        const providersList = Array.isArray(provJson?.providers)
          ? (provJson.providers as { id: string; configured: boolean }[])
          : [];
        const availableAssetSet = Array.isArray(assetsJson?.existing)
          ? new Set<string>(assetsJson.existing as string[])
          : undefined;
        if (Array.isArray(projJson?.deletedProjectIds)) {
          deletedProjectIdsRef.current = Array.from(
            new Set([...deletedProjectIdsRef.current, ...(projJson.deletedProjectIds as string[])]),
          );
        }
        const sanitizeList = (list: StudioProject[]): { cleaned: StudioProject[]; totalCleared: number; bogusPurged: number } => {
          let totalCleared = 0;
          let bogusPurged = 0;
          const cleaned = list.map((p) => {
            const res = sanitizeMissingAssetLinks(p, availableAssetSet);
            totalCleared += res.clearedCount;
            const purged = purgeBogusCharactersFromProject(res.project);
            bogusPurged += purged.removedCount;
            if (purged.removedCount > 0) {
              return repairProjectCharactersAndOutfits(purged.project).project;
            }
            return purged.project;
          });
          return { cleaned, totalCleared, bogusPurged };
        };

        const comfyConfigured = Boolean(providersList.find((p) => p.id === "comfyui")?.configured);
        const cfImgConfigured = Boolean(
          providersList.find((p) => p.id === "cloudflare-ai")?.configured,
        );
        const pollImgConfigured = Boolean(
          providersList.find((p) => p.id === "pollinations-free")?.configured,
        );
        const geminiImgConfigured = Boolean(
          providersList.find((p) => p.id === "gemini-image")?.configured,
        );

        const fallbackCloudImg = cfImgConfigured
          ? { id: "cloudflare-ai", model: "@cf/black-forest-labs/flux-2-klein-4b" }
          : pollImgConfigured
            ? { id: "pollinations-free", model: "flux" }
            : geminiImgConfigured
              ? { id: "gemini-image", model: "gemini-3.1-flash-lite-image" }
              : null;

        const applyCloudDefault = (list: StudioProject[]): StudioProject[] => {
          if (comfyConfigured || !fallbackCloudImg) return list;
          return list.map((p) => {
            const isLegacyComfyDefault =
              !p.selectedImageProviderId || p.selectedImageProviderId === "comfyui";
            if (!isLegacyComfyDefault) return p;
            return {
              ...p,
              selectedImageProviderId: fallbackCloudImg.id,
              selectedImageModel: fallbackCloudImg.model,
            };
          });
        };

        const rawServerList =
          projJson?.projects && Array.isArray(projJson.projects) && projJson.projects.length > 0
            ? applyCloudDefault(upgradeLegacySeedProjects(projJson.projects))
            : null;
        const serverRev = typeof projJson?.revision === "number" ? projJson.revision : 0;

        if (rawServerList && !hasExistingLocalStorage) {
          serverRevisionRef.current = serverRev;
          writeSyncMeta({ dirty: false, knownServerRevision: serverRev });
          const { cleaned: rawCleaned, totalCleared, bogusPurged } = sanitizeList(rawServerList);
          const cpResult = applyWorkflowCheckpoints(rawCleaned);
          const cleaned = cpResult.projects;
          lastCriticalSigRef.current = computeCriticalAssetsSignature(cleaned);
          lastSyncedProjectsRef.current = cleaned;
          const mustSync = bogusPurged > 0 || cpResult.recoveredRuns > 0 || cpResult.restoredFromLocal;
          dirtyRef.current = mustSync;
          pendingSaveRef.current = mustSync;
          skipHydratedSnapshotRef.current = cleaned;
          setProjects(cleaned);
          setActiveProjectId((prevId) => {
            try {
              const savedId = localStorage.getItem(ACTIVE_PROJECT_KEY);
              if (savedId && cleaned.some((p) => p.id === savedId)) return savedId;
            } catch {
              // ignore storage errors
            }
            return cleaned.some((p) => p.id === prevId) ? prevId : cleaned[0].id;
          });
          if (mustSync) {
            void flushProjectsToServer(cleaned);
          }
          if (cpResult.recoveredRuns > 0) {
            setToast({
              msg: `تم استرجاع تقدم مسار العمل تلقائياً (${cpResult.recoveredRuns} عقدة متوقفة جاهزة للاستئناف).`,
            });
          } else if (bogusPurged > 0) {
            setToast({
              msg: `تم تنظيف ${bogusPurged} رمز غير صالح من قائمة الشخصيات تلقائيًا.`,
            });
          } else if (totalCleared > 0) {
            setToast({
              msg: `تم إخفاء ${totalCleared} رابط صورة مفقود من المشروع التجريبي وتجهيز البطاقات لإعادة التوليد.`,
            });
          }
          return;
        }

        const localUpgraded = applyCloudDefault(upgradeLegacySeedProjects(latestProjectsRef.current));
        const reconciled = reconcileReloadProjects({
          localProjects: localUpgraded,
          serverProjects: rawServerList,
          deletedProjectIds: deletedProjectIdsRef.current,
          localDirty: syncMetaOnBoot.dirty || dirtyRef.current,
          knownServerRevision: syncMetaOnBoot.knownServerRevision,
          serverRevision: serverRev,
        });

        const { cleaned: rawCleaned, totalCleared, bogusPurged } = sanitizeList(reconciled.projects);
        const cpResult = applyWorkflowCheckpoints(rawCleaned);
        const cleaned = cpResult.projects;
        const effectiveRev = Math.max(serverRev, 0);
        serverRevisionRef.current = effectiveRev;
        lastCriticalSigRef.current = computeCriticalAssetsSignature(cleaned);
        skipHydratedSnapshotRef.current = cleaned;
        setProjects(cleaned);
        setActiveProjectId((prevId) => {
          try {
            const savedId = localStorage.getItem(ACTIVE_PROJECT_KEY);
            if (savedId && cleaned.some((p) => p.id === savedId)) return savedId;
          } catch {
            // ignore storage errors
          }
          return cleaned.some((p) => p.id === prevId) ? prevId : cleaned[0].id;
        });

        if (reconciled.needsServerSync || bogusPurged > 0 || cpResult.recoveredRuns > 0 || cpResult.restoredFromLocal) {
          pendingSaveRef.current = true;
          dirtyRef.current = true;
          writeSyncMeta({ dirty: true, knownServerRevision: effectiveRev });
          void flushProjectsToServer(cleaned);
        } else {
          lastSyncedProjectsRef.current = cleaned;
          dirtyRef.current = false;
          pendingSaveRef.current = false;
          writeSyncMeta({ dirty: false, knownServerRevision: effectiveRev });
        }

        if (cpResult.recoveredRuns > 0) {
          setToast({
            msg: `تم استرجاع تقدم مسار العمل تلقائياً (${cpResult.recoveredRuns} عقدة متوقفة جاهزة للاستئناف).`,
          });
        } else if (bogusPurged > 0) {
          setToast({
            msg: `تم تنظيف ${bogusPurged} رمز غير صالح من قائمة الشخصيات وحل تشابه الوجوه والأزياء تلقائيًا.`,
          });
        } else if (totalCleared > 0) {
          setToast({
            msg: `تم إخفاء ${totalCleared} رابط صورة مفقود من المشروع التجريبي وتجهيز البطاقات لإعادة التوليد.`,
          });
        }
      })
      .finally(() => {
        if (active && bootFetchSucceeded) setServerHydrated(true);
      });
    return () => {
      active = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [bootRetryTick]);

  useEffect(() => {
    latestProjectsRef.current = projects;
    if (!serverHydrated) return;
    if (skipHydratedSnapshotRef.current === projects) {
      skipHydratedSnapshotRef.current = null;
      return;
    }
    if (skipHydratedSnapshotRef.current !== null) {
      // A real user edit happened before hydration flush ran; never swallow it.
      skipHydratedSnapshotRef.current = null;
    }
    if (syncConflict) return;
    const nextSig = computeCriticalAssetsSignature(projects);
    const isCriticalChange = nextSig !== lastCriticalSigRef.current;
    lastCriticalSigRef.current = nextSig;
    pendingSaveRef.current = true;
    dirtyRef.current = true;
    writeSyncMeta({ dirty: true, lastMutatedAt: Date.now() });
    if (isCriticalChange) {
      void flushProjectsToServer();
      return;
    }
    const timer = window.setTimeout(() => {
      void flushProjectsToServer();
    }, 240);
    return () => window.clearTimeout(timer);
  }, [projects, serverHydrated, syncConflict]);

  // Automatic background retry so changes made while the server restarts are always persisted.
  useEffect(() => {
    if (!serverHydrated || syncConflict) return;
    const retryTimer = window.setInterval(() => {
      if ((dirtyRef.current || pendingSaveRef.current) && !saveInFlightRef.current) {
        void flushProjectsToServer();
      }
    }, 8000);
    return () => window.clearInterval(retryTimer);
  }, [serverHydrated, syncConflict]);

  // Live cross-window / cross-origin synchronization via Server-Sent Events + tab focus revalidation
  useEffect(() => {
    if (!serverHydrated) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/projects/stream");
      es.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data) as { revision?: number; reason?: string };
          if (payload.reason === "bridge-quota-hit") {
            setToast({
              msg: "توقّف جسر المتصفح الشامل لانتهاء حصة الحساب — افتح «المزودون» لتبديل الحساب واستئناف التوليد.",
              isError: true,
            });
          }
          if (
            typeof payload.revision === "number" &&
            payload.revision > serverRevisionRef.current &&
            !dirtyRef.current &&
            !saveInFlightRef.current
          ) {
            void refreshProjectsFromServer();
          }
        } catch {
          // ignore malformed SSE event
        }
      };
    } catch {
      // EventSource unsupported or blocked
    }
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      if (!dirtyRef.current && !saveInFlightRef.current) {
        void refreshProjectsFromServer();
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      es?.close();
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [serverHydrated, refreshProjectsFromServer]);

  useEffect(() => {
    const flushPending = () => {
      if (!serverHydrated || (!pendingSaveRef.current && !dirtyRef.current)) return;
      const body = JSON.stringify({
        projects: latestProjectsRef.current,
        baseRevision: serverRevisionRef.current,
        deletedProjectIds: deletedProjectIdsRef.current,
      });
      if (body.length < 58_000) {
        pendingSaveRef.current = false;
        void fetch("/api/projects", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true,
        }).catch(() => {});
        return;
      }
      const patches = buildKeepaliveEntityPatches(
        lastSyncedProjectsRef.current,
        latestProjectsRef.current,
      );
      flushKeepalivePatchesWithBeacon(patches);
      if (!saveInFlightRef.current) {
        void flushProjectsToServer();
      }
    };
    window.addEventListener("pagehide", flushPending);
    window.addEventListener("beforeunload", flushPending);
    return () => {
      window.removeEventListener("pagehide", flushPending);
      window.removeEventListener("beforeunload", flushPending);
    };
  }, [serverHydrated]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(t);
  }, [toast]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0];
  const activeWorkflow = useMemo(() => ensureProjectWorkflow(activeProject), [activeProject]);

  const notify = useCallback((msg: string, isError?: boolean) => {
    setToast({ msg, isError });
  }, []);

  const updateActiveProject = useCallback(
    (updater: (prev: StudioProject) => StudioProject) => {
      setProjects((prev) => {
        const next = prev.map((p) => (p.id === activeProject.id ? updater(p) : p));
        latestProjectsRef.current = next;
        return next;
      });
    },
    [activeProject.id],
  );

  const updateActiveWorkflow = useCallback(
    (updater: (prev: WorkflowDefinition) => WorkflowDefinition) => {
      updateActiveProject((proj) => {
        const current = ensureProjectWorkflow(proj);
        const updated = updater(current);
        const existingList = proj.workflows || [];
        const hasExisting = existingList.some((w) => w.id === updated.id);
        const nextList = hasExisting
          ? existingList.map((w) => (w.id === updated.id ? updated : w))
          : [updated, ...existingList];
        return {
          ...proj,
          workflows: nextList,
          activeWorkflowId: updated.id,
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [updateActiveProject],
  );

  const addRun = useCallback(
    (run: ModelRun) => {
      updateActiveProject((prev) => ({
        ...prev,
        modelRuns: [run, ...prev.modelRuns],
      }));
    },
    [updateActiveProject],
  );

  const [syncingBibleProjectId, setSyncingBibleProjectId] = useState<string | null>(null);

  const autoSeedBibleForProject = async (targetProject: StudioProject) => {
    const projectId = targetProject.id;
    setSyncingBibleProjectId(projectId);
    const runId = `run-bible-${Date.now()}`;
    try {
      const synced = await syncProjectBible({
        project: targetProject,
        mode: "ai",
        aiOnly: true,
        runId,
      });
      if (synced.source !== "ai") {
        if (synced.errorMessage) notify(synced.errorMessage, true);
        return;
      }
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          const merged = mergeExtractedBible(p, synced.payload, 1);
          const runLog = buildBibleSyncRunLog({
            runId,
            projectTitle: p.title,
            chapterLabel: p.title,
            provider: synced.provider,
            model: synced.model,
            durationMs: synced.durationMs,
            stats: merged.stats,
          });
          return {
            ...merged.project,
            modelRuns: [runLog, ...merged.project.modelRuns],
          };
        }),
      );
    } catch {
      notify("تعذّر استخراج المراجع بالذكاء الاصطناعي. استخدم زر «مراجعة واقتراح المراجع» لإعادة المحاولة.", true);
    } finally {
      setSyncingBibleProjectId((cur) => (cur === projectId ? null : cur));
    }
  };

  const handleCreateProject = (title: string) => {
    const newProj = createBlankProject(title);
    const nextProjects = [...latestProjectsRef.current, newProj];
    setProjects(nextProjects);
    setActiveProjectId(newProj.id);
    if (serverHydrated) void flushProjectsToServer(nextProjects);
    notify(`تم إنشاء المشروع الجديد «${newProj.title}».`);
  };

  const handleRenameProject = (id: string, nextTitle: string) => {
    const clean = nextTitle.trim();
    if (!clean) return;
    const nextProjects = latestProjectsRef.current.map((p) =>
      p.id === id ? { ...p, title: clean, updatedAt: new Date().toISOString() } : p,
    );
    setProjects(nextProjects);
    if (serverHydrated) void flushProjectsToServer(nextProjects);
    notify(`تم تعديل اسم العمل إلى «${clean}».`);
  };

  const handleDeleteProject = (id: string) => {
    if (latestProjectsRef.current.length <= 1) {
      notify("لا يمكن حذف العمل الوحيد في الاستوديو.", true);
      return;
    }
    const target = latestProjectsRef.current.find((p) => p.id === id);
    const activeCtrl = execAbortMapRef.current.get(id);
    if (activeCtrl) {
      activeCtrl.abort();
      execAbortMapRef.current.delete(id);
    }
    setRunningProjectIds((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    deletedProjectIdsRef.current = Array.from(new Set([...deletedProjectIdsRef.current, id]));
    const nextProjects = latestProjectsRef.current.filter((p) => p.id !== id);
    latestProjectsRef.current = nextProjects;
    setProjects(nextProjects);
    if (activeProjectId === id && nextProjects[0]) {
      setActiveProjectId(nextProjects[0].id);
    }
    if (serverHydrated) void flushProjectsToServer(nextProjects);
    notify(`تم حذف العمل «${target?.title || ""}».`);
  };

  const handleImportProject = (imported: StudioProject) => {
    deletedProjectIdsRef.current = deletedProjectIdsRef.current.filter((x) => x !== imported.id);
    const purged = purgeBogusCharactersFromProject(imported);
    const sanitizedImport =
      purged.removedCount > 0 ? repairProjectCharactersAndOutfits(purged.project).project : purged.project;
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === sanitizedImport.id);
      return exists
        ? prev.map((p) => (p.id === sanitizedImport.id ? sanitizedImport : p))
        : [...prev, sanitizedImport];
    });
    setActiveProjectId(sanitizedImport.id);
  };

  const handleApplyMediaUrlMap = useCallback(
    (projectId: string, urlMap: Record<string, string>) => {
      if (!urlMap || Object.keys(urlMap).length === 0) return;
      const nextProjects = latestProjectsRef.current.map((p) => {
        if (p.id !== projectId) return p;
        const { project: updated, replacedCount } = rewriteProjectMediaUrls(p, urlMap);
        if (replacedCount === 0) return p;
        return { ...updated, updatedAt: new Date().toISOString() };
      });
      latestProjectsRef.current = nextProjects;
      setProjects(nextProjects);
      if (serverHydrated) void flushProjectsToServer(nextProjects);
    },
    [serverHydrated],
  );

  const handleRestoreFromCloud = useCallback(
    (
      payload: CloudProjectRestorePayload,
      options?: { silentAutoHydrate?: boolean; targetProjectId?: string },
    ) => {
      const targetSafeId = toSafeFirestoreId(options?.targetProjectId || payload.root.id, "project");
      const currentList = latestProjectsRef.current;
      const existing = currentList.find((p) => toSafeFirestoreId(p.id, "project") === targetSafeId);

      if (options?.silentAutoHydrate && existing) {
        const res = reconcileAutoCloudHydration(existing, payload);
        if (res.changed) {
          const nextProjects = currentList.map((p) => (p.id === existing.id ? res.project : p));
          latestProjectsRef.current = nextProjects;
          setProjects(nextProjects);
          if (serverHydrated) void flushProjectsToServer(nextProjects);
        }
        return {
          title: res.project.title,
          chapters: res.project.chapters.length,
          panels: res.project.chapters.reduce((n, c) => n + (c.panels?.length || 0), 0),
          restoredMediaCount: res.restoredMediaCount,
          changed: res.changed,
          needsCloudPush: res.needsCloudPush,
          mergedFingerprint: computeCloudSyncFingerprint(res.project),
        };
      }

      const baseProject: StudioProject =
        existing || {
          ...createBlankProject(payload.root.title || "مشروع مسترجع"),
          id: payload.root.id || targetSafeId,
        };
      const merged = mergeRestoredCloudProject(baseProject, payload);
      deletedProjectIdsRef.current = deletedProjectIdsRef.current.filter((x) => x !== merged.id);
      const nextProjects = existing
        ? currentList.map((p) => (p.id === existing.id ? merged : p))
        : [...currentList, merged];
      latestProjectsRef.current = nextProjects;
      setProjects(nextProjects);
      if (!options?.silentAutoHydrate) {
        setActiveProjectId(merged.id);
      }
      if (serverHydrated) void flushProjectsToServer(nextProjects);
      return {
        title: merged.title,
        chapters: merged.chapters.length,
        panels: merged.chapters.reduce((n, c) => n + (c.panels?.length || 0), 0),
        restoredMediaCount: 0,
        changed: true,
        needsCloudPush: false,
        mergedFingerprint: computeCloudSyncFingerprint(merged),
      };
    },
    [serverHydrated],
  );

  const handleSwitchPreset = (presetId: string) => {
    if (isExecuting) return;
    const presetMeta = WORKFLOW_PRESETS.find((p) => p.id === presetId);
    if (presetMeta?.category === "disabled") {
      notify(presetMeta.statusNoteAr || "هذا القالب معطّل حالياً.", true);
      return;
    }
    const chNum = activeProject.chapters[0]?.number || 1;
    if (presetId === "__blank__") {
      const blank: WorkflowDefinition = {
        id: `wf-blank-${Date.now().toString(36)}`,
        name: "مسار عمل فارغ",
        description: "مسار حر لبناء الخطوات يدوياً.",
        presetId: "__blank__",
        nodes: [],
        edges: [],
        updatedAt: new Date().toISOString(),
      };
      updateActiveWorkflow(() => blank);
      setPaletteOpen(true);
      notify("تم فتح مسار عمل فارغ.");
      return;
    }
    const existing = activeProject.workflows?.find((w) => w.presetId === presetId);
    if (existing) {
      const upgraded = upgradeWorkflowBridgeNodes(existing);
      updateActiveProject((prev) => ({
        ...prev,
        workflows: (prev.workflows || []).map((w) => (w.id === existing.id ? upgraded : w)),
        activeWorkflowId: upgraded.id,
      }));
      notify(`تم التبديل إلى «${upgraded.name}».`);
      return;
    }
    const created = createWorkflowFromPreset(presetId, chNum);
    updateActiveWorkflow(() => created);
    notify(`تم تحميل قالب «${created.name}».`);
  };

  const handleAddNode = (type: StudioNodeType) => {
    const baseX = activeWorkflow.nodes.length > 0
      ? Math.min(...activeWorkflow.nodes.map((n) => n.position.x)) - 310
      : 400;
    const baseY = 180 + (activeWorkflow.nodes.length % 3) * 45;
    const created = createWorkflowNode(type, { x: baseX, y: baseY });
    updateActiveWorkflow((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      nodes: [...prev.nodes, created],
    }));
    setSelectedNodeId(created.id);
    notify(`تمت إضافة عقدة «${created.title}».`);
  };

  const runWorkflow = async (opts?: {
    startNodeId?: string;
    onlySingleNode?: boolean;
    resetAll?: boolean;
    allowedNodeIds?: string[];
  }) => {
    const targetProject = activeProject;
    const targetProjectId = targetProject.id;
    const targetProjectTitle = targetProject.title;
    const targetWorkflow = activeWorkflow;
    if (execAbortMapRef.current.has(targetProjectId)) {
      notify(`مسار عمل «${targetProjectTitle}» قيد التشغيل بالفعل.`);
      return;
    }
    if (targetWorkflow.nodes.length === 0) {
      notify("أضف عقدة واحدة على الأقل لتشغيل المسار.", true);
      return;
    }
    const controller = new AbortController();
    execAbortMapRef.current.set(targetProjectId, controller);
    setRunningProjectIds((prev) => ({ ...prev, [targetProjectId]: true }));
    try {
      const result = await executeWorkflowDAG({
        workflow: targetWorkflow,
        project: targetProject,
        startNodeId: opts?.startNodeId,
        onlySingleNode: opts?.onlySingleNode,
        resetAll: opts?.resetAll,
        allowedNodeIds: opts?.allowedNodeIds,
        signal: controller.signal,
        onOpenReader: () => {
          if (activeProjectIdRef.current === targetProjectId) {
            setDrawerOpen(true);
          }
        },
        onProgress: (nextWf, nextProj) => {
          const updatedList = latestProjectsRef.current.map((p) => {
            if (p.id !== nextProj.id) return p;
            const existingList = nextProj.workflows || [];
            const hasExisting = existingList.some((w) => w.id === nextWf.id);
            const nextList = hasExisting
              ? existingList.map((w) => (w.id === nextWf.id ? nextWf : w))
              : [nextWf, ...existingList];
            saveWorkflowCheckpoint(nextProj.id, nextList, nextWf.id);
            return {
              ...nextProj,
              workflows: nextList,
              activeWorkflowId: nextWf.id,
            };
          });
          latestProjectsRef.current = updatedList;
          setProjects(updatedList);
        },
      });
      const failedCount = result.workflow.nodes.filter((n) => n.status === "error").length;
      const blockedCount = result.workflow.nodes.filter((n) => n.status === "blocked").length;
      if (controller.signal.aborted) {
        notify(`تم إيقاف مسار «${targetProjectTitle}».`);
      } else if (failedCount > 0) {
        notify(`توقف مسار «${targetProjectTitle}» عند عقدة بها خطأ — افتح فحص العقدة للتفاصيل.`, true);
      } else if (blockedCount > 0) {
        notify(`توقفت بوابة السرد في «${targetProjectTitle}» عند مسار محجوب للمراجعة.`, true);
      } else {
        notify(`اكتمل تنفيذ مسار «${targetProjectTitle}» بنجاح.`);
      }
    } finally {
      if (execAbortMapRef.current.get(targetProjectId) === controller) {
        execAbortMapRef.current.delete(targetProjectId);
      }
      setRunningProjectIds((prev) => {
        if (!prev[targetProjectId]) return prev;
        const next = { ...prev };
        delete next[targetProjectId];
        return next;
      });
    }
  };

  const stopWorkflow = (projectIdOverride?: string) => {
    const targetId = projectIdOverride || activeProjectId;
    execAbortMapRef.current.get(targetId)?.abort();
  };

  const inspectedNode: WorkflowNode | null = useMemo(
    () => activeWorkflow.nodes.find((n) => n.id === inspectorNodeId) || null,
    [activeWorkflow.nodes, inspectorNodeId],
  );

  return (
    <div dir="rtl" className="h-screen flex flex-col bg-paper text-ink overflow-hidden">
      {/* Clean 3-Zone n8n Top Bar */}
      <header className="h-14 shrink-0 bg-sheet border-b border-line px-3 md:px-4 flex items-center justify-between gap-3 z-30">
        {/* Zone 1: Brand Wordmark */}
        <span className="font-display text-xl font-bold text-ink whitespace-nowrap shrink-0">
          سِفر
        </span>

        {/* Zone 2: Workflow & Workspace Selectors */}
        <div className="flex items-center gap-2 lg:gap-2.5 min-w-0 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-xs text-muted whitespace-nowrap">العمل:</span>
            <select
              aria-label="تبديل المشروع النشط"
              value={activeProject.id}
              onChange={(e) => setActiveProjectId(e.target.value)}
              className="px-2 py-1.5 text-xs font-semibold bg-paper border border-line rounded-md text-ink cursor-pointer max-w-[140px] xl:max-w-[165px] truncate"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {runningProjectIds[p.id] ? `● ${p.title} (يعمل)` : p.title}
                </option>
              ))}
            </select>
            {runningProjectsList.length > 0 && (
              <div className="hidden xl:flex items-center gap-1.5 mr-1">
                {runningProjectsList.map((rp) => (
                  <button
                    key={rp.id}
                    type="button"
                    onClick={() => setActiveProjectId(rp.id)}
                    title={`جارٍ تشغيل «${rp.title}» — انقر للانتقال`}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border cursor-pointer whitespace-nowrap ${
                      rp.id === activeProject.id
                        ? "border-amber-500/70 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        : "border-line bg-paper text-muted hover:text-ink"
                    }`}
                  >
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span className="max-w-[84px] truncate">{rp.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <span aria-hidden="true" className="text-line-strong hidden sm:inline shrink-0">·</span>

          <div className="flex items-center gap-1.5 shrink-0 min-w-0">
            <span className="text-xs text-muted whitespace-nowrap hidden sm:inline">المسار:</span>
            <select
              aria-label="اختيار قالب مسار العقد"
              value={activeWorkflow.presetId}
              disabled={isExecuting}
              onChange={(e) => handleSwitchPreset(e.target.value)}
              className="px-2 py-1.5 text-xs font-medium bg-paper border border-line rounded-md text-ink cursor-pointer max-w-[150px] xl:max-w-[195px] truncate"
            >
              {getSelectableWorkflowPresets(activeWorkflow.presetId).map((pr) => (
                <option key={pr.id} value={pr.id} disabled={pr.category === "disabled"}>
                  {pr.hiddenInSelector
                    ? `${pr.name} (${pr.category === "disabled" ? "معطّل" : "مؤرشف"})`
                    : pr.name}
                </option>
              ))}
              <option value="__blank__">+ مسار فارغ جديد</option>
            </select>
          </div>

          <span aria-hidden="true" className="text-line-strong hidden sm:inline shrink-0">·</span>

          <nav className="flex items-center gap-2 sm:gap-2.5 lg:gap-3 text-xs font-medium text-muted shrink-0">
            <button
              type="button"
              onClick={() => setShowProviders(true)}
              className="hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              المزودون والميزانية
            </button>
            <button
              type="button"
              onClick={() => setShowExport(true)}
              className="hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              التصدير
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen((d) => !d)}
              className="inline-flex items-center gap-1 hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PanelLeft className="w-3.5 h-3.5 shrink-0" />
              <span>{drawerOpen ? "إخفاء القارئ" : "إظهار القارئ"}</span>
            </button>
          </nav>
        </div>

        {/* Zone 3: Cloud Sync, Theme & Primary Execution Controls */}
        {(() => {
          const runnableNodes = activeWorkflow.nodes.filter((n) => !n.disabled);
          const doneNodes = runnableNodes.filter((n) => n.status === "done").length;
          const canResume = doneNodes > 0 && doneNodes < runnableNodes.length;
          return (
            <div className="shrink-0 flex items-center gap-2 text-xs font-medium text-muted">
              <CloudSyncButton
                project={activeProject}
                serverHydrated={serverHydrated}
                onNotify={notify}
                onApplyMediaUrlMap={handleApplyMediaUrlMap}
                onRestoreProject={handleRestoreFromCloud}
              />
              <button
                type="button"
                onClick={() => setIsDark((d) => !d)}
                aria-label="تبديل المظهر"
                className="p-1.5 rounded-md hover:bg-subtle text-muted hover:text-ink cursor-pointer shrink-0"
              >
                {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
              {isExecuting ? (
                <button
                  type="button"
                  onClick={() => stopWorkflow(activeProjectId)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 cursor-pointer whitespace-nowrap"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>إيقاف مسار هذا العمل</span>
                  <Square className="w-3 h-3 fill-current" />
                </button>
              ) : (
                <>
                  {canResume && (
                    <button
                      type="button"
                      onClick={() => void runWorkflow({ resetAll: true })}
                      title="إعادة تشغيل المسار من أول عقدة"
                      className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium border border-line text-muted hover:text-ink hover:bg-subtle rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">من البداية</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void runWorkflow()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-accent text-white rounded-lg hover:bg-accent-hover cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>{canResume ? `استئناف (${doneNodes}/${runnableNodes.length})` : "تشغيل المسار"}</span>
                  </button>
                </>
              )}
            </div>
          );
        })()}
      </header>

      {/* Main n8n Workspace: Node Palette + Infinite Canvas + Collapsible Side Reader */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <NodePaletteDrawer
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onAddNode={handleAddNode}
        />

        <WorkflowCanvas
          workflow={activeWorkflow}
          selectedNodeId={selectedNodeId}
          isExecuting={isExecuting}
          onSelectNode={setSelectedNodeId}
          onOpenInspector={(id) => setInspectorNodeId(id)}
          onChangeWorkflow={updateActiveWorkflow}
          onRunNode={(id) => void runWorkflow({ startNodeId: id, onlySingleNode: true })}
          onRunStage={(nodeIds) => void runWorkflow({ allowedNodeIds: nodeIds })}
          onOpenPalette={() => setPaletteOpen((o) => !o)}
        />

        <SidePreviewDrawer
          open={drawerOpen}
          onToggleOpen={() => setDrawerOpen((o) => !o)}
          project={activeProject}
          workflow={activeWorkflow}
          onInspectNode={(id) => setInspectorNodeId(id)}
          onOpenClassicStudio={(tab) => setClassicEditorTab(tab)}
          onOpenExport={() => setShowExport(true)}
          onChangeLanguageMode={(mode) =>
            updateActiveProject((p) => ({
              ...p,
              activeLanguageMode: mode,
              updatedAt: new Date().toISOString(),
            }))
          }
        />
      </div>

      {/* 3-Column n8n Node Inspector Modal */}
      {inspectedNode && (
        <NodeInspectorModal
          workflow={activeWorkflow}
          node={inspectedNode}
          isExecuting={isExecuting}
          onClose={() => setInspectorNodeId(null)}
          onUpdateNode={(nodeId, updater) =>
            updateActiveWorkflow((prev) => ({
              ...prev,
              updatedAt: new Date().toISOString(),
              nodes: prev.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
            }))
          }
          onUpdateWorkflow={updateActiveWorkflow}
          onRunSingleNode={(id) => void runWorkflow({ startNodeId: id, onlySingleNode: true })}
          onRunFromNode={(id) => void runWorkflow({ startNodeId: id, onlySingleNode: false })}
          onOpenProviders={() => setShowProviders(true)}
        />
      )}

      {/* Classic Deep-Editor Overlay (Preserves 100% of Original Studio Capabilities) */}
      {classicEditorTab && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-2 md:p-5">
          <div className="w-full max-w-7xl h-[92vh] bg-paper border border-line-strong rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3 bg-sheet border-b border-line flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar text-xs">
                {[
                  { id: "story" as const, label: "القصة والمواسم" },
                  { id: "refs" as const, label: "المرجع البصري (Bible)" },
                  { id: "chapter" as const, label: "ورشة الفصل والمركّب" },
                  { id: "library" as const, label: "مكتبة الـ RAG" },
                  { id: "automation" as const, label: "الأتمتة و Telegram" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setClassicEditorTab(t.id)}
                    className={`px-3 py-1.5 rounded-md cursor-pointer whitespace-nowrap ${
                      classicEditorTab === t.id
                        ? "bg-accent text-white font-semibold"
                        : "text-muted hover:text-ink hover:bg-subtle"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setClassicEditorTab(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-subtle text-ink rounded-lg hover:bg-line cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>العودة للكانفاس</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
              {(classicEditorTab === "story" || classicEditorTab === "overview") && (
                <OverviewView
                  projects={projects}
                  project={activeProject}
                  onSelectProject={setActiveProjectId}
                  onCreateProject={handleCreateProject}
                  onRenameProject={handleRenameProject}
                  onDeleteProject={handleDeleteProject}
                  onUpdateProject={updateActiveProject}
                  onAddRun={addRun}
                  onNavigateTab={(t) =>
                    setClassicEditorTab(t === "bible" ? "refs" : t === "workspace" ? "chapter" : t)
                  }
                  onOpenProviders={() => setShowProviders(true)}
                  onOpenExport={() => setShowExport(true)}
                  onAutoSeedBible={autoSeedBibleForProject}
                  onNotify={notify}
                />
              )}

              {(classicEditorTab === "refs" || classicEditorTab === "bible") && (
                <BibleView
                  project={activeProject}
                  onUpdateProject={updateActiveProject}
                  onAddRun={addRun}
                  isAutoSyncing={syncingBibleProjectId === activeProject.id}
                  onNotify={notify}
                />
              )}

              {(classicEditorTab === "chapter" || classicEditorTab === "workspace") && (
                <WorkspaceView
                  project={activeProject}
                  uiMode={uiMode}
                  onChangeUiMode={setUiMode}
                  onUpdateProject={updateActiveProject}
                  onAddRun={addRun}
                  onOpenProviders={() => setShowProviders(true)}
                  onOpenAutomation={() => setClassicEditorTab("automation")}
                  onOpenReader={() => {
                    setClassicEditorTab(null);
                    setDrawerOpen(true);
                  }}
                  onNotify={notify}
                />
              )}

              {classicEditorTab === "automation" && (
                <AutomationView
                  projects={projects}
                  activeProject={activeProject}
                  onSelectProject={setActiveProjectId}
                  onCreateProject={handleCreateProject}
                  onUpdateProject={updateActiveProject}
                  onOpenProviders={() => setShowProviders(true)}
                  onRefreshProjectsFromServer={refreshProjectsFromServer}
                  onNavigateTab={setClassicEditorTab}
                  onNotify={notify}
                />
              )}

              {classicEditorTab === "library" && (
                <KnowledgeEconomicsView
                  project={activeProject}
                  onUpdateProject={updateActiveProject}
                  onAddRun={addRun}
                  onNotify={notify}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {showProviders && (
        <ProviderSelectorModal
          project={activeProject}
          onUpdateProject={updateActiveProject}
          onClose={() => setShowProviders(false)}
          onNotify={notify}
        />
      )}

      {showExport && (
        <ExportModal
          project={activeProject}
          onUpdateProject={updateActiveProject}
          onClose={() => setShowExport(false)}
          onImportProject={handleImportProject}
          onNotify={notify}
        />
      )}

      {syncConflict && (
        <div
          role="alert"
          dir="rtl"
          className="fixed bottom-5 right-5 z-[65] max-w-md p-4 rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-950 dark:text-amber-100 shadow-2xl space-y-3"
        >
          <div className="space-y-1">
            <div className="text-xs font-semibold">تعارض نسخة أثناء الحفظ (HTTP 409)</div>
            <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
              {syncConflict.message} أُوقف الحفظ التلقائي لمنع ضياع أي تعديل.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void refreshProjectsFromServer({ forceReplaceLocal: true }).then(() => {
                  setToast({ msg: "تم تحميل أحدث نسخة من الخادم بنجاح." });
                });
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-amber-500/60 hover:bg-amber-100 dark:hover:bg-amber-900 cursor-pointer"
            >
              تحميل أحدث نسخة
            </button>
            <button
              type="button"
              onClick={() => {
                void syncV2Versions().then(() => {
                  void flushProjectsToServer(undefined, { forceOverwrite: true });
                });
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
            >
              حفظ تعديلي فوقها
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-5 z-[60] max-w-sm px-4 py-3 text-sm rounded-lg border shadow-lg transition-opacity ${
            toast.isError
              ? "bg-red-50 dark:bg-red-950 border-red-300 dark:border-red-800 text-red-900 dark:text-red-100"
              : "bg-sheet border-line-strong text-ink"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
