import { Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  BibleSubTab,
  ModelRun,
  OutfitVersion,
  StudioProject,
  WorldFact,
} from "../types/studio";
import {
  auditAndCleanStoryPropsAndVfx,
  buildBibleSyncRunLog,
  countUnsyncedScriptEntities,
  mergeExtractedBible,
  syncProjectBible,
} from "../lib/bibleExtractor";
import { patchProjectEntity } from "../lib/storeSync";
import { PropCardsManager } from "./PropCardsManager";
import { BibleCharactersSection } from "./bible/BibleCharactersSection";
import { BibleEnvironmentsSection } from "./bible/BibleEnvironmentsSection";
import { BibleMotionSection } from "./bible/BibleMotionSection";
import { BibleOutfitSection } from "./bible/BibleOutfitSection";
import { BibleStorySection } from "./bible/BibleStorySection";

interface BibleViewProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onAddRun: (run: ModelRun) => void;
  isAutoSyncing?: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
}

const SUB_TABS: { id: BibleSubTab; label: string }[] = [
  { id: "story", label: "قانون العالم" },
  { id: "characters", label: "الشخصيات والمعرفة" },
  { id: "outfits", label: "الأزياء والمقتنيات" },
  { id: "environments", label: "المواقع والبيئات" },
  { id: "props", label: "المقتنيات والـ VFX" },
  { id: "motion", label: "الحركة والكاميرا" },
];

export function BibleView({
  project,
  onUpdateProject,
  onAddRun,
  isAutoSyncing = false,
  onNotify,
}: BibleViewProps) {
  const [subTab, setSubTab] = useState<BibleSubTab>("story");
  const [syncingMode, setSyncingMode] = useState<"ai" | "local" | null>(null);
  const [zoomSheet, setZoomSheet] = useState<{ url: string; title: string } | null>(null);

  // Story fact form
  const [newFactCategory, setNewFactCategory] = useState("قواعد العالم");
  const [newFactText, setNewFactText] = useState("");
  const [newFactFrom, setNewFactFrom] = useState(1);

  // Outfit form
  const [newOutfitLabel, setNewOutfitLabel] = useState("");
  const [newOutfitCharId, setNewOutfitCharId] = useState(project.characters[0]?.id || "");
  const [newOutfitDesc, setNewOutfitDesc] = useState("");

  // Motion rule form
  const [newShotName, setNewShotName] = useState("");
  const [newFramingCode, setNewFramingCode] = useState("");
  const [newCameraAngle, setNewCameraAngle] = useState("");
  const [newNarrativeUse, setNewNarrativeUse] = useState("");
  const [newAxisRule, setNewAxisRule] = useState("");

  useEffect(() => {
    if (!zoomSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomSheet(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomSheet]);

  const activeOutfitCharId = project.characters.some((c) => c.id === newOutfitCharId)
    ? newOutfitCharId
    : project.characters[0]?.id || "";

  const unsynced = useMemo(() => countUnsyncedScriptEntities(project), [project]);
  const isStyleLocked = project.styleProfile.locked !== false;

  const handleSyncBible = async (mode: "ai" | "local") => {
    const runId = `run-bible-${Date.now()}`;
    setSyncingMode(mode);
    try {
      const synced = await syncProjectBible({
        project,
        mode,
        runId,
      });
      let stats = {
        addedCharacters: 0,
        updatedCharacters: 0,
        addedOutfits: 0,
        addedEnvironments: 0,
        addedPropCards: 0,
        addedMotionRules: 0,
        addedFacts: 0,
      };
      onUpdateProject((prev) => {
        const merged = mergeExtractedBible(prev, synced.payload, 1);
        stats = {
          ...merged.stats,
          addedPropCards: merged.stats.addedPropCards || 0,
        };
        return auditAndCleanStoryPropsAndVfx(merged.project).project;
      });
      if (synced.source === "ai") {
        onAddRun(
          buildBibleSyncRunLog({
            runId,
            projectTitle: project.title,
            chapterLabel: project.title,
            provider: synced.provider,
            model: synced.model,
            durationMs: synced.durationMs,
            stats,
          }),
        );
      }
      const totalNew =
        stats.addedCharacters +
        stats.addedOutfits +
        stats.addedEnvironments +
        stats.addedPropCards +
        stats.addedMotionRules +
        stats.addedFacts;
      if (totalNew > 0 || stats.updatedCharacters > 0) {
        onNotify(
          `تمت مزامنة الموسوعة (${synced.source === "ai" ? "ذكاء اصطناعي" : "تحليل فوري"}): +${stats.addedCharacters} شخصيات، +${stats.addedOutfits} أزياء، +${stats.addedEnvironments} مواقع، +${stats.addedPropCards} مقتنيات، +${stats.addedMotionRules} قواعد كاميرا، +${stats.addedFacts} حقائق.`,
        );
      } else {
        onNotify(
          synced.errorMessage || "جميع الشخصيات والمواقع وقواعد الحركة المستخلصة موجودة بالفعل في الموسوعة.",
          Boolean(synced.errorMessage && mode === "ai"),
        );
      }
    } catch {
      onNotify("تعذّرت مزامنة الموسوعة الآن.", true);
    } finally {
      setSyncingMode(null);
    }
  };

  const handleAddFact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFactText.trim()) return;
    const item: WorldFact = {
      id: `fact-${Date.now()}`,
      category: newFactCategory.trim() || "قواعد عامة",
      fact: newFactText.trim(),
      validFromChapter: Math.max(1, Number(newFactFrom) || 1),
      validToChapter: null,
      status: "approved",
      sourceNote: "إضافة يدوية من الكاتب",
    };
    onUpdateProject((prev) => ({
      ...prev,
      worldFacts: [item, ...prev.worldFacts],
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    setNewFactText("");
    onNotify("أُضيفت الحقيقة الجديدة إلى قانون العالم.");
  };

  const handleToggleLockFact = (factId: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      worldFacts: prev.worldFacts.map((f) =>
        f.id === factId
          ? { ...f, status: f.status === "locked" ? "approved" : "locked" }
          : f,
      ),
    }));
  };

  const handleAddOutfit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOutfitLabel.trim() || !activeOutfitCharId) return;
    const item: OutfitVersion = {
      id: `out-${Date.now()}`,
      characterId: activeOutfitCharId,
      label: newOutfitLabel.trim(),
      versionTag: "out-v1.0",
      validFromChapter: 1,
      validToChapter: null,
      frontDesc: newOutfitDesc.trim() || "Describe front silhouette, layers, and colors.",
      backDesc: "",
      materialsAndColors: "",
      conditionState: "سليم ونظيف",
    };
    onUpdateProject((prev) => ({
      ...prev,
      outfits: [...prev.outfits, item],
    }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "outfit",
      entityId: item.id,
      patch: item as unknown as Record<string, unknown>,
      upsert: true,
      keepalive: true,
    });
    setNewOutfitLabel("");
    setNewOutfitDesc("");
    onNotify("أُضيف زي جديد إلى موسوعة الملابس.");
  };

  const handleAddMotionRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShotName.trim()) return;
    onUpdateProject((prev) => ({
      ...prev,
      motionRules: [
        ...prev.motionRules,
        {
          id: `mot-${Date.now()}`,
          shotName: newShotName.trim(),
          framingCode: newFramingCode.trim() || "MS",
          cameraAngle: newCameraAngle.trim() || "مستوى العين",
          narrativeUse: newNarrativeUse.trim() || "سرد متوازن للحوار والحركة",
          axisRule: newAxisRule.trim() || "ثبّت محور 180 درجة طوال المشهد.",
        },
      ],
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    setNewShotName("");
    setNewFramingCode("");
    setNewCameraAngle("");
    setNewNarrativeUse("");
    setNewAxisRule("");
    onNotify("أُضيفت قاعدة كاميرا وحركة جديدة.");
  };

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-8 py-8 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="font-display text-3xl font-bold text-ink">موسوعة الاستمرارية (5 Bibles)</h1>
          <p className="text-sm text-muted mt-1 max-w-2xl leading-relaxed">
            مصدر الحقيقة المستقل عن مزود النص أو الصورة. أي تغيير في النموذج لا يعدّل هذه السجلات ولا يكسر الحقائق المقفلة.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-subtle rounded-lg overflow-x-auto">
          {SUB_TABS.map((t) => {
            const count =
              t.id === "story"
                ? project.worldFacts.length
                : t.id === "characters"
                  ? project.characters.length
                  : t.id === "outfits"
                    ? project.outfits.length
                    : t.id === "environments"
                      ? project.environments.length
                      : t.id === "props"
                        ? (project.propCards?.length || 0) + (project.vfxLibrary?.length || 0)
                        : project.motionRules.length;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  subTab === t.id ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                <span>{t.label}</span>
                <span className="mr-1.5 text-[10px] opacity-75 tabular-nums">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Auto-Sync Banner */}
      <section className="bg-sheet border border-line rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-ink">
              المزامنة التلقائية مع الفكرة والأقواس والفصول
            </h2>
            <span className="text-xs text-muted tabular-nums">
              ({project.characters.length} شخصيات · {project.outfits.length} أزياء · {project.environments.length} مواقع · {project.motionRules.length} قواعد حركة · {project.worldFacts.length} حقائق)
            </span>
          </div>
          {isAutoSyncing ? (
            <p className="inline-flex items-center gap-1.5 text-xs text-accent font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>جارٍ استخراج الشخصيات والأزياء والمواقع وقواعد العالم تلقائيًا من خطة القصة...</span>
            </p>
          ) : unsynced.total > 0 ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              رُصد {unsynced.total} عنصرًا في الفكرة والمخطط والفصول غير مضاف للموسوعة بعد
              {unsynced.missingCharacters.length > 0 && ` (شخصيات: ${unsynced.missingCharacters.slice(0, 4).join("، ")})`}
              {unsynced.missingEnvironments.length > 0 && ` (مواقع: ${unsynced.missingEnvironments.slice(0, 3).join("، ")})`}
              {unsynced.missingMotionRules.length > 0 && ` (لقطات: ${unsynced.missingMotionRules.slice(0, 3).join("، ")})`}.
            </p>
          ) : (
            <p className="text-xs text-muted">
              يقرأ الفكرة والمخطط وأقواس الموسم ومسودات الفصول ويحقن الجديد دون المساس بالحقائق المقفلة أو الصور المعتمدة.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingMode !== null || isAutoSyncing}
            onClick={() => void handleSyncBible("local")}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {syncingMode === "local" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>استخراج فوري من القصة والفصول</span>
          </button>
          <button
            type="button"
            disabled={syncingMode !== null || isAutoSyncing}
            onClick={() => void handleSyncBible("ai")}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {syncingMode === "ai" || isAutoSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>استخراج ذكي شامل من الفكرة والأقواس</span>
          </button>
        </div>
      </section>

      {subTab === "story" && (
        <BibleStorySection
          project={project}
          isStyleLocked={isStyleLocked}
          newFactCategory={newFactCategory}
          newFactText={newFactText}
          newFactFrom={newFactFrom}
          onChangeNewFactCategory={setNewFactCategory}
          onChangeNewFactText={setNewFactText}
          onChangeNewFactFrom={setNewFactFrom}
          onAddFact={handleAddFact}
          onToggleLockFact={handleToggleLockFact}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
          onZoomSheet={setZoomSheet}
        />
      )}

      {subTab === "characters" && (
        <BibleCharactersSection
          project={project}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
          onZoomSheet={setZoomSheet}
        />
      )}

      {subTab === "outfits" && (
        <BibleOutfitSection
          project={project}
          activeOutfitCharId={activeOutfitCharId}
          newOutfitLabel={newOutfitLabel}
          newOutfitDesc={newOutfitDesc}
          onChangeOutfitCharId={setNewOutfitCharId}
          onChangeOutfitLabel={setNewOutfitLabel}
          onChangeOutfitDesc={setNewOutfitDesc}
          onAddOutfit={handleAddOutfit}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
        />
      )}

      {subTab === "environments" && (
        <BibleEnvironmentsSection
          project={project}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
          onZoomSheet={setZoomSheet}
        />
      )}

      {subTab === "motion" && (
        <BibleMotionSection
          project={project}
          newShotName={newShotName}
          newFramingCode={newFramingCode}
          newCameraAngle={newCameraAngle}
          newNarrativeUse={newNarrativeUse}
          newAxisRule={newAxisRule}
          onChangeShotName={setNewShotName}
          onChangeFramingCode={setNewFramingCode}
          onChangeCameraAngle={setNewCameraAngle}
          onChangeNarrativeUse={setNewNarrativeUse}
          onChangeAxisRule={setNewAxisRule}
          onAddMotionRule={handleAddMotionRule}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
        />
      )}

      {subTab === "props" && (
        <PropCardsManager
          project={project}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
        />
      )}

      {zoomSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-4"
          onClick={() => setZoomSheet(null)}
        >
          <div
            className="max-w-5xl w-full bg-sheet border border-line rounded-xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-line">
              <p className="text-sm font-semibold text-ink">{zoomSheet.title}</p>
              <button
                type="button"
                onClick={() => setZoomSheet(null)}
                className="p-1 text-muted hover:text-ink rounded hover:bg-subtle cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-950 p-3 flex items-center justify-center max-h-[80vh] overflow-auto">
              <img
                src={zoomSheet.url}
                alt={zoomSheet.title}
                className="max-w-full max-h-[75vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
