import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Edit3,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  UserCheck,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  buildBibleSyncRunLog,
  mergeExtractedBible,
  syncProjectBible,
  type ExtractedBiblePayload,
} from "../lib/bibleExtractor";
import { resolveGuardrails } from "../lib/contentGuardrails";
import { retrieveApprovedContext } from "../lib/knowledgeRag";
import {
  DEFAULT_ARC_CHAPTERS_PROMPT,
  DEFAULT_ARCS_PROMPT,
  DEFAULT_FOUNDATION_PROMPT,
  PLANNER_PROMPT_VARIABLES,
  resolvePlannerPrompts,
} from "../lib/plannerPrompts";
import {
  applyIsolatedArcEditAndReconcile,
  applyIsolatedChapterEditAndReconcile,
  ensureArcsHaveChapterBeats,
  recommendMarketSizing,
} from "../lib/seasonPlanner";
import type {
  AudienceMarketPlan,
  ChapterPlanBeat,
  DiscoveryAnswers,
  ModelRun,
  OutlineBeat,
  PlannerPromptConfig,
  StoryArc,
  StudioProject,
} from "../types/studio";
import { BibleReviewModal } from "./BibleReviewModal";
import { StyleAnchorCard } from "./StyleAnchorCard";

interface UnifiedSeasonPlannerProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onAddRun: (run: ModelRun) => void;
  onOpenProviders: () => void;
  onNavigateTab: (tab: "bible" | "workspace" | "automation" | "reader") => void;
  onAutoSeedBible?: (targetProject: StudioProject) => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
  onQuotaRefresh?: () => void;
}

const CORE_DISCOVERY_FIELDS: {
  key: keyof DiscoveryAnswers;
  label: string;
  placeholder: string;
  rows?: number;
}[] = [
  { key: "primaryGenre", label: "نوع المانهوا الأساسي", placeholder: "أكشن وفانتازيا، غموض وتحقيق، دراما اجتماعية..." },
  { key: "tone", label: "الإحساس والنبرة", placeholder: "مشدود الإيقاع، غامض، واقعي، عائلي..." },
  { key: "audience", label: "الجمهور المستهدف", placeholder: "قرّاء المانهوا والويب تون (15+)" },
  {
    key: "centralQuestion",
    label: "فكرة القصة والسؤال المركزي",
    placeholder: "اكتب موضوع المانهوا وما الذي يدفع القصة من الفصل الأول حتى النهاية...",
    rows: 2,
  },
  {
    key: "protagonistGoalAndFlaw",
    label: "هدف البطل ونقطة ضعفه",
    placeholder: "ماذا يريد البطل وما العيب أو العائق الذي يصنع الصراع؟ (تُملأ تلقائياً بالذكاء الاصطناعي إذا تُركت فارغة)",
    rows: 2,
  },
  {
    key: "worldTwist",
    label: "القانون المميز أو سمة العالم",
    placeholder: "القاعدة التي تحكم الصراع (تُملأ تلقائياً بالذكاء الاصطناعي إذا تُركت فارغة)",
    rows: 2,
  },
];

const EXTRA_DISCOVERY_FIELDS: {
  key: keyof DiscoveryAnswers;
  label: string;
  placeholder: string;
}[] = [
  { key: "format", label: "شكل النشر", placeholder: "ويب تون عمودي متسلسل" },
  { key: "secondaryGenres", label: "أنواع ثانوية", placeholder: "مغامرة، تشويق" },
  { key: "rating", label: "التصنيف العمري والضوابط", placeholder: "PG-13 — تشويق منضبط" },
  { key: "avoids", label: "محظورات الكاتب والضوابط", placeholder: "التكرار، التمطيط، السحر بلا ثمن..." },
  { key: "lengthPlan", label: "ملاحظة الطول (اختياري)", placeholder: "مثال: 40 فصلاً أو اتركه تلقائياً لحساب الجمهور" },
  { key: "endingPreference", label: "اتجاه نهاية الموسم", placeholder: "حسم مرضٍ مع خيط مشوق للموسم القادم" },
];

export function UnifiedSeasonPlanner({
  project,
  onUpdateProject,
  onAddRun,
  onOpenProviders,
  onNavigateTab,
  onAutoSeedBible,
  onNotify,
  onQuotaRefresh,
}: UnifiedSeasonPlannerProps) {
  const [showExtraFields, setShowExtraFields] = useState(false);
  const [sizingMode, setSizingMode] = useState<"auto" | "custom">("auto");
  const [customSeasons, setCustomSeasons] = useState<number>(
    project.marketPlan?.recommendedSeasons || 2,
  );
  const [customS1Chapters, setCustomS1Chapters] = useState<number>(
    project.marketPlan?.season1Chapters || 30,
  );
  const [storyRuleFocus, setStoryRuleFocus] = useState<string>("");
  const [isPlanning, setIsPlanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Collapsible Prompt & Guidelines Editor
  const [showPromptEditor, setShowPromptEditor] = useState(false);
  const [activePromptTab, setActivePromptTab] = useState<"foundation" | "arcs" | "chapters">("foundation");

  // 3-Stage pipeline status
  type StageStatus = "idle" | "running" | "done" | "error";
  const [stageState, setStageState] = useState<{
    foundation: StageStatus;
    arcs: StageStatus;
    chapters: Record<string, StageStatus>;
    failedStage: null | { kind: "foundation" } | { kind: "arcs" } | { kind: "chapters"; arcId: string };
    errorDetail: string | null;
  }>({
    foundation: "idle",
    arcs: "idle",
    chapters: {},
    failedStage: null,
    errorDetail: null,
  });
  const [generatingArcId, setGeneratingArcId] = useState<string | null>(null);

  // AI-only Bible Review Modal
  const [isExtractingBible, setIsExtractingBible] = useState(false);
  const [reviewPayload, setReviewPayload] = useState<ExtractedBiblePayload | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewSourceLabel, setReviewSourceLabel] = useState<string | undefined>(undefined);
  const pendingBibleRunRef = useRef<{ runId: string; provider?: string; model?: string; durationMs?: number } | null>(null);

  // Expandable arcs & isolated chapter editing
  const [expandedArcIds, setExpandedArcIds] = useState<Record<string, boolean>>({});
  const [editingChapter, setEditingChapter] = useState<{
    arcId: string;
    chapterNumber: number;
    title: string;
    plotBeat: string;
    worldRuleApplied: string;
  } | null>(null);
  const [pendingBridgeChapter, setPendingBridgeChapter] = useState<{
    arcId: string;
    chapterNumber: number;
  } | null>(null);
  const [bridgingKey, setBridgingKey] = useState<string | null>(null);

  const [editingArcId, setEditingArcId] = useState<string | null>(null);
  const [arcDraft, setArcDraft] = useState<{
    name: string;
    scientificOrWorldRule: string;
    climaxAndHook: string;
  } | null>(null);
  const [pendingBridgeArcId, setPendingBridgeArcId] = useState<string | null>(null);

  const [manualArcName, setManualArcName] = useState("");
  const [manualArcRule, setManualArcRule] = useState("");

  const guardrails = useMemo(() => resolveGuardrails(project), [project]);
  const liveMarketEstimate = useMemo(
    () =>
      sizingMode === "custom"
        ? recommendMarketSizing(project.discovery, guardrails, {
            requestedSeasons: customSeasons,
            requestedSeason1Chapters: customS1Chapters,
          })
        : project.marketPlan || recommendMarketSizing(project.discovery, guardrails),
    [project.marketPlan, project.discovery, guardrails, sizingMode, customSeasons, customS1Chapters],
  );

  const normalizedArcs = useMemo(
    () => ensureArcsHaveChapterBeats(project.seasonArcs || [], project.discovery.primaryGenre),
    [project.seasonArcs, project.discovery.primaryGenre],
  );

  const isArcExpanded = (arcId: string, idx: number) =>
    expandedArcIds[arcId] !== undefined ? expandedArcIds[arcId] : idx === 0;

  const handleDiscoveryChange = (key: keyof DiscoveryAnswers, value: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      discovery: { ...prev.discovery, [key]: value },
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
  };

  const resolvedPrompts = useMemo(
    () => resolvePlannerPrompts(project.plannerPrompts),
    [project.plannerPrompts],
  );

  const handleUpdatePlannerPrompts = (patch: Partial<PlannerPromptConfig>) => {
    onUpdateProject((prev) => ({
      ...prev,
      plannerPrompts: {
        ...prev.plannerPrompts,
        ...patch,
        updatedAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
  };

  const handleResetPromptTab = (tab: "foundation" | "arcs" | "chapters") => {
    if (tab === "foundation") handleUpdatePlannerPrompts({ foundationPrompt: "" });
    if (tab === "arcs") handleUpdatePlannerPrompts({ arcsPrompt: "" });
    if (tab === "chapters") handleUpdatePlannerPrompts({ arcChaptersPrompt: "" });
    onNotify("تمت استعادة النص الافتراضي لهذا البرومبت.");
  };

  const handleCancelUnifiedPlan = () => {
    abortRef.current?.abort();
    setIsPlanning(false);
    setGeneratingArcId(null);
    setStageState((prev) => ({
      ...prev,
      foundation: prev.foundation === "running" ? "idle" : prev.foundation,
      arcs: prev.arcs === "running" ? "idle" : prev.arcs,
      chapters: Object.fromEntries(
        Object.entries(prev.chapters).map(([k, v]) => [k, v === "running" ? "idle" : v]),
      ),
    }));
    onNotify("تم إلغاء التوليد. المراحل المكتملة ما زالت محفوظة.");
  };

  const handleProposeBibleForReview = async (targetProject: StudioProject, silentIfEmpty = false) => {
    setIsExtractingBible(true);
    const runId = `run-bible-review-${Date.now()}`;
    try {
      const synced = await syncProjectBible({
        project: targetProject,
        mode: "ai",
        aiOnly: true,
        runId,
      });
      if (synced.source !== "ai") {
        if (!silentIfEmpty) {
          onNotify(synced.errorMessage || "تعذّر استخراج المراجع بالذكاء الاصطناعي.", true);
        }
        return;
      }
      const hasAny =
        synced.payload.characters.length > 0 ||
        synced.payload.environments.length > 0 ||
        (synced.payload.propCards?.length || 0) > 0 ||
        synced.payload.worldFacts.length > 0;
      if (!hasAny) {
        if (!silentIfEmpty) {
          onNotify("لم يقترح الذكاء الاصطناعي مراجع جديدة إضافية.");
        }
        return;
      }
      pendingBibleRunRef.current = {
        runId,
        provider: synced.provider,
        model: synced.model,
        durationMs: synced.durationMs,
      };
      setReviewSourceLabel(synced.model ? `مستخرج عبر ${synced.model}` : "مستخرج بالذكاء الاصطناعي");
      setReviewPayload(synced.payload);
      setReviewOpen(true);
      onQuotaRefresh?.();
    } catch {
      if (!silentIfEmpty) {
        onNotify("تعذّر الاتصال بالخادم لاستخراج المراجع بالذكاء الاصطناعي.", true);
      }
    } finally {
      setIsExtractingBible(false);
    }
  };

  const handleApproveReviewedBible = (approved: ExtractedBiblePayload) => {
    const meta = pendingBibleRunRef.current;
    onUpdateProject((prev) => {
      const merged = mergeExtractedBible(prev, approved, 1);
      const runLog = meta
        ? buildBibleSyncRunLog({
            runId: meta.runId,
            projectTitle: prev.title,
            chapterLabel: prev.title,
            provider: meta.provider,
            model: meta.model,
            durationMs: meta.durationMs,
            stats: merged.stats,
          })
        : null;
      return {
        ...merged.project,
        modelRuns: runLog ? [runLog, ...merged.project.modelRuns] : merged.project.modelRuns,
        updatedAt: new Date().toISOString().slice(0, 10),
      };
    });
    setReviewOpen(false);
    setReviewPayload(null);
    pendingBibleRunRef.current = null;
    onNotify(
      `تم اعتماد وإضافة ${approved.characters.length} شخصية و${approved.environments.length} موقع و${approved.propCards?.length || 0} مقتنى إلى الموسوعة.`,
    );
  };

  // Run Stage 1: Foundation
  const runStageFoundation = async (signal: AbortSignal): Promise<{
    nextDiscovery: DiscoveryAnswers;
    nextSynopsis: StudioProject["synopsis"];
    nextOutline: OutlineBeat[];
    nextMarketPlan: AudienceMarketPlan;
    nextStyleProfile: StudioProject["styleProfile"];
    filledFields: string[];
  } | null> => {
    setStageState((prev) => ({ ...prev, foundation: "running", failedStage: null, errorDetail: null }));
    setErrorMsg(null);
    const runId = `run-stage1-${Date.now()}`;
    const started = Date.now();
    const providerId = project.selectedTextProviderId || "gemini-server";
    const modelOverride = project.selectedTextModel || undefined;
    const ragSnippets = retrieveApprovedContext(
      project.knowledgeLibrary,
      `${project.title} ${project.discovery.primaryGenre} ${project.discovery.tone} ${project.discovery.centralQuestion} ${project.discovery.worldTwist} ${storyRuleFocus} foundation synopsis`,
      6,
      "text",
    );

    const res = await fetch("/api/studio/plan-stage-foundation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        title: project.title,
        discovery: project.discovery,
        requestedSeasons: sizingMode === "custom" ? customSeasons : undefined,
        requestedSeason1Chapters: sizingMode === "custom" ? customS1Chapters : undefined,
        storyRuleFocus,
        plannerPrompts: project.plannerPrompts,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.data) {
      const msg = json.error || "فشلت المرحلة الأولى (تأسيس القصة والملخص).";
      setStageState((prev) => ({ ...prev, foundation: "error", failedStage: { kind: "foundation" }, errorDetail: msg }));
      setErrorMsg(msg);
      onNotify(msg, true);
      return null;
    }

    const d = json.data;
    const aiGoalAndFlaw = typeof d.protagonistGoalAndFlaw === "string" ? d.protagonistGoalAndFlaw.trim() : "";
    const aiWorldTwist = typeof d.worldTwist === "string" ? d.worldTwist.trim() : "";
    const nextDiscovery: DiscoveryAnswers = {
      ...project.discovery,
      protagonistGoalAndFlaw: project.discovery.protagonistGoalAndFlaw?.trim()
        ? project.discovery.protagonistGoalAndFlaw
        : aiGoalAndFlaw || project.discovery.protagonistGoalAndFlaw,
      worldTwist: project.discovery.worldTwist?.trim()
        ? project.discovery.worldTwist
        : aiWorldTwist || project.discovery.worldTwist,
    };
    const filledFields: string[] = [];
    if (!project.discovery.protagonistGoalAndFlaw?.trim() && aiGoalAndFlaw) filledFields.push("هدف البطل ونقطة ضعفه");
    if (!project.discovery.worldTwist?.trim() && aiWorldTwist) filledFields.push("القانون المميز أو سمة العالم");

    const nextOutline: OutlineBeat[] = Array.isArray(d.outline)
      ? d.outline.map((b: { stageLabel: string; summary: string; turningPoint: string }, i: number) => ({
          id: `beat-${Date.now()}-${i}`,
          stageLabel: b.stageLabel,
          summary: b.summary,
          turningPoint: b.turningPoint,
          status: "pending" as const,
        }))
      : project.outline;

    const nextSynopsis: StudioProject["synopsis"] = {
      logline: d.logline || project.synopsis.logline,
      premise: d.premise || project.synopsis.premise,
      dramaticPromise: d.dramaticPromise || project.synopsis.dramaticPromise,
      emotionalCore: d.emotionalCore || project.synopsis.emotionalCore,
      distinctivePoints: Array.isArray(d.distinctivePoints) ? d.distinctivePoints : project.synopsis.distinctivePoints,
      openQuestions: Array.isArray(d.openQuestions) ? d.openQuestions : project.synopsis.openQuestions,
      endingNote: d.endingNote || project.synopsis.endingNote,
      status: "pending" as const,
    };

    const nextMarketPlan: AudienceMarketPlan = d.marketPlan || liveMarketEstimate;
    const nextStyleProfile = d.styleProfile
      ? {
          id: `style-llm-${Date.now().toString(36)}`,
          name: d.styleProfile.name,
          version: d.styleProfile.version || "v1.0",
          locked: true,
          lineworkAndTone: d.styleProfile.lineworkAndTone,
          colorPaletteDesc: d.styleProfile.colorPaletteDesc,
          negativeGlobal: d.styleProfile.negativeGlobal,
        }
      : project.styleProfile;

    onUpdateProject((prev) => {
      const mergedTwist = prev.discovery.worldTwist?.trim()
        ? prev.discovery.worldTwist
        : nextDiscovery.worldTwist;
      let nextWorldFacts = prev.worldFacts || [];
      if (mergedTwist?.trim()) {
        const norm = (s: string) => s.toLowerCase().replace(/[\s،,.;:!؟«»"']+/g, " ").trim();
        const target = norm(mergedTwist);
        const existingIdx = nextWorldFacts.findIndex(
          (f) => f.category === "قانون العالم" && (f.sourceNote || "").includes("بطاقة الاكتشاف"),
        );
        if (existingIdx >= 0) {
          if (norm(nextWorldFacts[existingIdx].fact) !== target) {
            nextWorldFacts = nextWorldFacts.map((f, idx) =>
              idx === existingIdx ? { ...f, fact: mergedTwist.trim(), status: "locked" as const } : f,
            );
          }
        } else if (!nextWorldFacts.some((f) => norm(f.fact) === target)) {
          nextWorldFacts = [
            {
              id: `wf-discovery-${Date.now().toString(36)}`,
              category: "قانون العالم",
              fact: mergedTwist.trim(),
              validFromChapter: 1,
              validToChapter: null,
              status: "locked" as const,
              sourceNote: "من بطاقة الاكتشاف (مخطط الفكرة والمواسم)",
            },
            ...nextWorldFacts,
          ];
        }
      }
      return {
        ...prev,
        discovery: {
          ...prev.discovery,
          protagonistGoalAndFlaw: prev.discovery.protagonistGoalAndFlaw?.trim()
            ? prev.discovery.protagonistGoalAndFlaw
            : nextDiscovery.protagonistGoalAndFlaw,
          worldTwist: mergedTwist,
        },
        worldFacts: nextWorldFacts,
        synopsis: nextSynopsis,
        outline: nextOutline,
        marketPlan: nextMarketPlan,
        styleProfile: nextStyleProfile,
        updatedAt: new Date().toISOString().slice(0, 10),
      };
    });

    onAddRun({
      id: runId,
      stage: "المرحلة 1: تأسيس القصة والملخص والأسلوب",
      chapterLabel: `${project.title} (${nextMarketPlan.recommendedSeasons} مواسم · ${nextMarketPlan.season1Chapters} فصلاً)`,
      provider: json.provider || providerId,
      model: json.model || "-",
      promptVersion: json.promptVersion || "stage-1-foundation-v1.0",
      snapshotId: null,
      branchLabel: "stage-foundation",
      status: "completed",
      durationMs: json.durationMs || Date.now() - started,
      costDisplay: json.costDisplay || "حسب الحصة",
      createdAt: new Date().toLocaleString("ar-EG"),
      note: filledFields.length ? `تعبئة تلقائية: ${filledFields.join("، ")}.` : "تم بناء الملخص والمراحل والبصمة البصرية.",
    });

    setStageState((prev) => ({ ...prev, foundation: "done" }));
    onQuotaRefresh?.();
    return { nextDiscovery, nextSynopsis, nextOutline, nextMarketPlan, nextStyleProfile, filledFields };
  };

  // Run Stage 2: Arcs Structure
  const runStageArcs = async (
    signal: AbortSignal,
    ctx: {
      discovery: DiscoveryAnswers;
      synopsis: StudioProject["synopsis"];
      outline: OutlineBeat[];
      marketPlan: AudienceMarketPlan;
    },
  ): Promise<StoryArc[] | null> => {
    setStageState((prev) => ({ ...prev, arcs: "running", failedStage: null, errorDetail: null }));
    setErrorMsg(null);
    const runId = `run-stage2-${Date.now()}`;
    const started = Date.now();
    const providerId = project.selectedTextProviderId || "gemini-server";
    const modelOverride = project.selectedTextModel || undefined;
    const ragSnippets = retrieveApprovedContext(
      project.knowledgeLibrary,
      `${project.title} ${ctx.discovery.primaryGenre} ${ctx.synopsis.premise} season arcs`,
      5,
      "text",
    );

    const res = await fetch("/api/studio/plan-stage-arcs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        title: project.title,
        discovery: ctx.discovery,
        synopsis: ctx.synopsis,
        outline: ctx.outline,
        marketPlan: ctx.marketPlan,
        storyRuleFocus,
        plannerPrompts: project.plannerPrompts,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.data || !Array.isArray(json.data.arcs)) {
      const msg = json.error || "فشلت المرحلة الثانية (هيكلة أقواس الموسم).";
      setStageState((prev) => ({ ...prev, arcs: "error", failedStage: { kind: "arcs" }, errorDetail: msg }));
      setErrorMsg(msg);
      onNotify(msg, true);
      return null;
    }

    const nextArcs: StoryArc[] = json.data.arcs.map((a: StoryArc) => ({
      ...a,
      chapters: Array.isArray(a.chapters) ? a.chapters : [],
    }));
    const updatedMarket: AudienceMarketPlan = { ...ctx.marketPlan, arcCount: nextArcs.length };

    onUpdateProject((prev) => ({
      ...prev,
      seasonArcs: nextArcs,
      marketPlan: updatedMarket,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));

    if (nextArcs[0]?.id) {
      setExpandedArcIds({ [nextArcs[0].id]: true });
    }

    onAddRun({
      id: runId,
      stage: "المرحلة 2: هيكلة أقواس الموسم",
      chapterLabel: `${project.title} (${nextArcs.length} أقواس)`,
      provider: json.provider || providerId,
      model: json.model || "-",
      promptVersion: json.promptVersion || "stage-2-arcs-v1.0",
      snapshotId: null,
      branchLabel: "stage-arcs",
      status: "completed",
      durationMs: json.durationMs || Date.now() - started,
      costDisplay: json.costDisplay || "حسب الحصة",
      createdAt: new Date().toLocaleString("ar-EG"),
      note: `تمت هيكلة ${nextArcs.length} أقواس بالذكاء الاصطناعي دون قوالب ثابتة.`,
    });

    const chaptersInit: Record<string, StageStatus> = {};
    for (const a of nextArcs) chaptersInit[a.id] = "idle";
    setStageState((prev) => ({ ...prev, arcs: "done", chapters: chaptersInit }));
    onQuotaRefresh?.();
    return nextArcs;
  };

  // Run Stage 3: Detailed Chapters for a SINGLE Arc
  const runStageArcChapters = async (
    signal: AbortSignal,
    arc: StoryArc,
    allArcs: StoryArc[],
    ctx: {
      discovery: DiscoveryAnswers;
      synopsis: StudioProject["synopsis"];
      outline: OutlineBeat[];
    },
  ): Promise<ChapterPlanBeat[] | null> => {
    setGeneratingArcId(arc.id);
    setStageState((prev) => ({
      ...prev,
      chapters: { ...prev.chapters, [arc.id]: "running" },
      failedStage: null,
      errorDetail: null,
    }));
    setErrorMsg(null);
    const runId = `run-stage3-${arc.id}-${Date.now()}`;
    const started = Date.now();
    const providerId = project.selectedTextProviderId || "gemini-server";
    const modelOverride = project.selectedTextModel || undefined;
    const idx = allArcs.findIndex((a) => a.id === arc.id);
    const prevArc = idx > 0 ? allArcs[idx - 1] : null;
    const nextArc = idx >= 0 && idx + 1 < allArcs.length ? allArcs[idx + 1] : null;

    const ragSnippets = retrieveApprovedContext(
      project.knowledgeLibrary,
      `${project.title} ${arc.name} ${arc.scientificOrWorldRule} chapter pacing`,
      4,
      "text",
    );

    const res = await fetch("/api/studio/plan-stage-arc-chapters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        title: project.title,
        discovery: ctx.discovery,
        synopsis: ctx.synopsis,
        outline: ctx.outline,
        arc,
        previousArcSummary: prevArc ? { name: prevArc.name, climaxAndHook: prevArc.climaxAndHook, transitionToNext: prevArc.transitionToNext } : null,
        nextArcSummary: nextArc ? { name: nextArc.name, transitionFromPrev: nextArc.transitionFromPrev } : null,
        plannerPrompts: project.plannerPrompts,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.data || !Array.isArray(json.data.chapters)) {
      const msg = json.error || `فشل تفصيل فصول «${arc.name}».`;
      setStageState((prev) => ({
        ...prev,
        chapters: { ...prev.chapters, [arc.id]: "error" },
        failedStage: { kind: "chapters", arcId: arc.id },
        errorDetail: msg,
      }));
      setErrorMsg(msg);
      onNotify(msg, true);
      setGeneratingArcId(null);
      return null;
    }

    const nextChapters: ChapterPlanBeat[] = json.data.chapters;
    onUpdateProject((prev) => ({
      ...prev,
      seasonArcs: (prev.seasonArcs || []).map((a) => (a.id === arc.id ? { ...a, chapters: nextChapters } : a)),
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    setExpandedArcIds((prev) => ({ ...prev, [arc.id]: true }));

    onAddRun({
      id: runId,
      stage: `المرحلة 3: تفصيل فصول القوس (${arc.arcNumber})`,
      chapterLabel: `${arc.name} (${nextChapters.length} فصول)`,
      provider: json.provider || providerId,
      model: json.model || "-",
      promptVersion: json.promptVersion || "stage-3-arc-chapters-v1.0",
      snapshotId: null,
      branchLabel: "stage-arc-chapters",
      status: "completed",
      durationMs: json.durationMs || Date.now() - started,
      costDisplay: json.costDisplay || "حسب الحصة",
      createdAt: new Date().toLocaleString("ar-EG"),
      note: `تم توليد ${nextChapters.length} فصلاً مفصلاً بالذكاء الاصطناعي.`,
    });

    setStageState((prev) => ({
      ...prev,
      chapters: { ...prev.chapters, [arc.id]: "done" },
    }));
    setGeneratingArcId(null);
    onQuotaRefresh?.();
    return nextChapters;
  };

  // Full 3-stage pipeline runner (with optional resume from failed stage)
  const handleRunStagedPipeline = async (resumeFrom?: "foundation" | "arcs" | { arcId: string }) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setIsPlanning(true);
    setErrorMsg(null);
    void onAutoSeedBible; // kept for prop compatibility — never invoked automatically without user review

    try {
      let curDiscovery = project.discovery;
      let curSynopsis = project.synopsis;
      let curOutline = project.outline;
      let curMarketPlan = liveMarketEstimate;
      let curStyleProfile = project.styleProfile;
      let curArcs = normalizedArcs;

      if (!resumeFrom || resumeFrom === "foundation") {
        setStageState({ foundation: "idle", arcs: "idle", chapters: {}, failedStage: null, errorDetail: null });
        const s1 = await runStageFoundation(controller.signal);
        if (!s1) return;
        curDiscovery = s1.nextDiscovery;
        curSynopsis = s1.nextSynopsis;
        curOutline = s1.nextOutline;
        curMarketPlan = s1.nextMarketPlan;
        curStyleProfile = s1.nextStyleProfile;
      }

      if (!resumeFrom || resumeFrom === "foundation" || resumeFrom === "arcs") {
        const s2 = await runStageArcs(controller.signal, {
          discovery: curDiscovery,
          synopsis: curSynopsis,
          outline: curOutline,
          marketPlan: curMarketPlan,
        });
        if (!s2) return;
        curArcs = s2;
      }

      const startIndex =
        typeof resumeFrom === "object"
          ? Math.max(0, curArcs.findIndex((a) => a.id === resumeFrom.arcId))
          : 0;

      const updatedArcs = [...curArcs];
      for (let i = startIndex; i < updatedArcs.length; i++) {
        const targetArc = updatedArcs[i];
        const chapters = await runStageArcChapters(controller.signal, targetArc, updatedArcs, {
          discovery: curDiscovery,
          synopsis: curSynopsis,
          outline: curOutline,
        });
        if (!chapters) return;
        updatedArcs[i] = { ...targetArc, chapters };
      }

      onNotify(`اكتملت المراحل الثلاث بنجاح: ${updatedArcs.length} أقواس مفصّلة بالذكاء الاصطناعي.`);

      const projectForBible: StudioProject = {
        ...project,
        discovery: curDiscovery,
        synopsis: curSynopsis,
        outline: curOutline,
        marketPlan: curMarketPlan,
        styleProfile: curStyleProfile,
        seasonArcs: updatedArcs,
      };
      void handleProposeBibleForReview(projectForBible, true);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      const msg = "تعذّر الاتصال بالخادم أثناء تنفيذ مراحل التخطيط.";
      setErrorMsg(msg);
      onNotify(msg, true);
    } finally {
      setIsPlanning(false);
      setGeneratingArcId(null);
    }
  };

  // Single-arc regeneration using user's edited arcChaptersPrompt without touching other arcs
  const handleGenerateSingleArcChapters = async (arc: StoryArc) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setErrorMsg(null);
    try {
      const chapters = await runStageArcChapters(controller.signal, arc, normalizedArcs, {
        discovery: project.discovery,
        synopsis: project.synopsis,
        outline: project.outline,
      });
      if (chapters) {
        onNotify(`تم تفصيل ${chapters.length} فصلاً للقوس «${arc.name}» دون المساس ببقية الأقواس.`);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      const msg = `تعذّر الاتصال بالخادم لتفصيل فصول «${arc.name}».`;
      setErrorMsg(msg);
      onNotify(msg, true);
    } finally {
      setGeneratingArcId(null);
    }
  };

  const handleSaveIsolatedChapterEdit = () => {
    if (!editingChapter) return;
    const { arcId, chapterNumber, title, plotBeat, worldRuleApplied } = editingChapter;
    const updatedArcs = applyIsolatedChapterEditAndReconcile(
      normalizedArcs,
      arcId,
      chapterNumber,
      { title: title.trim(), plotBeat: plotBeat.trim(), worldRuleApplied: worldRuleApplied.trim() },
    );
    onUpdateProject((prev) => ({
      ...prev,
      seasonArcs: updatedArcs,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    setEditingChapter(null);
    setPendingBridgeChapter({ arcId, chapterNumber });
    onNotify(`حُفظ تعديل الفصل ${chapterNumber} مع حماية حبكة جميع الفصول القادمة كما هي.`);
  };

  const handleAiReconcileChapterBridge = async (arc: StoryArc, ch: ChapterPlanBeat) => {
    const allChapters = normalizedArcs.flatMap((a) =>
      (a.chapters || []).map((c) => ({ arcId: a.id, ch: c })),
    );
    const idx = allChapters.findIndex(
      (item) => item.arcId === arc.id && item.ch.chapterNumber === ch.chapterNumber,
    );
    const nextItem = idx >= 0 && idx + 1 < allChapters.length ? allChapters[idx + 1] : null;
    if (!nextItem) {
      onNotify("هذا هو آخر فصل في الخطة الحالية — لا توجد فصول لاحقة للربط معها.");
      return;
    }

    const key = `ch-${arc.id}-${ch.chapterNumber}`;
    setBridgingKey(key);
    try {
      const res = await fetch("/api/studio/reconcile-transition-bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editedKind: "chapter",
          editedItem: ch,
          nextAnchoredItem: nextItem.ch,
          projectTitle: project.title,
          genre: project.discovery.primaryGenre,
          guardrails,
          providerId: project.selectedTextProviderId || "gemini-server",
          modelOverride: project.selectedTextModel || undefined,
        }),
      });
      const json = await res.json();
      const editedOut = json.data?.editedTransitionOut;
      const nextIn = json.data?.nextTransitionIn;
      if (editedOut && nextIn) {
        const reconciled = applyIsolatedChapterEditAndReconcile(
          normalizedArcs,
          arc.id,
          ch.chapterNumber,
          {},
          { editedTransitionOut: editedOut, nextTransitionIn: nextIn },
        );
        onUpdateProject((prev) => ({
          ...prev,
          seasonArcs: reconciled,
          updatedAt: new Date().toISOString().slice(0, 10),
        }));
        onQuotaRefresh?.();
      }
      setPendingBridgeChapter(null);
      onNotify(`تمت مواءمة جسر الانتقال من الفصل ${ch.chapterNumber} إلى ${nextItem.ch.chapterNumber} بدون تغيير حبكة الفصل القادم.`);
    } catch {
      onNotify("تعذّر الاتصال بخادم المواءمة — تم الحفاظ على الجسر المحلي وحماية الفصول القادمة.", true);
    } finally {
      setBridgingKey(null);
    }
  };

  const handleSaveIsolatedArcEdit = (arcId: string) => {
    if (!arcDraft) return;
    const updated = applyIsolatedArcEditAndReconcile(normalizedArcs, arcId, {
      name: arcDraft.name.trim(),
      scientificOrWorldRule: arcDraft.scientificOrWorldRule.trim(),
      climaxAndHook: arcDraft.climaxAndHook.trim(),
    });
    onUpdateProject((prev) => ({
      ...prev,
      seasonArcs: updated,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    setEditingArcId(null);
    setArcDraft(null);
    setPendingBridgeArcId(arcId);
    onNotify("تم تعديل القوس مع إبقاء الأقواس والفصول القادمة محمية دون تأثر.");
  };

  const handleAiReconcileArcBridge = async (arcIdx: number) => {
    const arc = normalizedArcs[arcIdx];
    const nextArc = normalizedArcs[arcIdx + 1];
    if (!arc || !nextArc) return;
    const key = `arc-${arc.id}`;
    setBridgingKey(key);
    try {
      const res = await fetch("/api/studio/reconcile-transition-bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editedKind: "arc",
          editedItem: arc,
          nextAnchoredItem: nextArc,
          projectTitle: project.title,
          genre: project.discovery.primaryGenre,
          guardrails,
          providerId: project.selectedTextProviderId || "gemini-server",
          modelOverride: project.selectedTextModel || undefined,
        }),
      });
      const json = await res.json();
      const editedOut = json.data?.editedTransitionOut;
      const nextIn = json.data?.nextTransitionIn;
      if (editedOut && nextIn) {
        const reconciled = applyIsolatedArcEditAndReconcile(
          normalizedArcs,
          arc.id,
          {},
          { editedTransitionToNext: editedOut, nextTransitionFromPrev: nextIn },
        );
        onUpdateProject((prev) => ({
          ...prev,
          seasonArcs: reconciled,
          updatedAt: new Date().toISOString().slice(0, 10),
        }));
        onQuotaRefresh?.();
      }
      setPendingBridgeArcId(null);
      onNotify(`تم توفيق جسر الانتقال بين «${arc.name}» و«${nextArc.name}» بدون كسر القوس القادم.`);
    } catch {
      onNotify("تعذّر الاتصال بخادم المواءمة.", true);
    } finally {
      setBridgingKey(null);
    }
  };

  const handleToggleChapterLock = (arcId: string, chapterNumber: number, currentLocked: boolean) => {
    const updated = applyIsolatedChapterEditAndReconcile(normalizedArcs, arcId, chapterNumber, {
      locked: !currentLocked,
    });
    onUpdateProject((prev) => ({
      ...prev,
      seasonArcs: updated,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
  };

  const handleOpenOrSeedChapterInWorkspace = (arc: StoryArc, beat: ChapterPlanBeat) => {
    const exists = project.chapters.find((c) => c.number === beat.chapterNumber);
    if (!exists) {
      onUpdateProject((prev) => ({
        ...prev,
        chapters: [
          ...prev.chapters,
          {
            id: `ch-${beat.chapterNumber}-${Date.now().toString(36)}`,
            number: beat.chapterNumber,
            title: beat.title.replace(/^فصل\s*\d+\s*:\s*/i, "").trim() || beat.title,
            arcName: arc.name,
            status: "planning",
            plan: {
              version: 1,
              objective: beat.plotBeat,
              arcFunction: `${arc.name} — ${beat.worldRuleApplied || arc.scientificOrWorldRule}`,
              closingHook: beat.transitionOut,
              allowedReveals: [],
              continuityRequirements: [beat.transitionIn, beat.worldRuleApplied || arc.scientificOrWorldRule].filter(Boolean),
              scenes: [],
              approvalStatus: "pending",
              updatedAt: new Date().toISOString().slice(0, 10),
            },
            revisions: [],
            activeRevisionId: null,
            panels: [],
            latestSnapshot: null,
            continuityIssues: [],
            editedAfterCanon: false,
          },
        ],
        updatedAt: new Date().toISOString().slice(0, 10),
      }));
      onNotify(`أُضيف «${beat.title}» إلى محرر الفصول بخطته وجسر انتقاله.`);
    }
    onNavigateTab("workspace");
  };

  const handleAddManualArc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualArcName.trim()) return;
    const arcNum = normalizedArcs.length + 1;
    const prevEnd = normalizedArcs[normalizedArcs.length - 1]?.chapterRange?.[1] || 0;
    const startCh = prevEnd + 1;
    const endCh = startCh + 9;
    const newArc: StoryArc = {
      id: `arc-${Date.now()}`,
      arcNumber: arcNum,
      seasonNumber: 1,
      name: `${manualArcName.trim()} (فصول ${startCh}-${endCh})`,
      chapterRange: [startCh, endCh],
      scientificOrWorldRule: manualArcRule.trim(),
      majorEvents: [],
      climaxAndHook: "",
      locked: true,
      chapters: [],
    };
    onUpdateProject((prev) => ({
      ...prev,
      seasonArcs: [...normalizedArcs, newArc],
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    setExpandedArcIds((prev) => ({ ...prev, [newArc.id]: true }));
    setManualArcName("");
    setManualArcRule("");
    onNotify(`أُضيف القوس ${arcNum} (فصول ${startCh}-${endCh}). اضغط «تفصيل فصول هذا القوس» لبناء فصوله بالذكاء الاصطناعي.`);
  };

  return (
    <div className="space-y-6">
      {/* 1. Unified Idea Discovery + Audience Market Sizing + Instant Planner CTA */}
      <section className="bg-sheet border border-line rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <Compass className="w-5 h-5 text-accent" />
              <h2 className="font-display text-2xl font-bold text-ink">
                فكرة القصة وحساب المواسم والأقواس
              </h2>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              حدّد موضوع المانهوا ونوعها ونبرتها، ويحسب الذكاء الاصطناعي عدد المواسم والفصول الأنسب لجذب القرّاء
              ضمن ضوابطك، ثم يبني الأقواس وخطة كل فصل بالحبكة والانتقالات فوراً.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenProviders}
              className="px-2.5 py-2 text-xs font-mono-tabular border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
            >
              <span dir="ltr">{project.selectedTextModel || "gemini-helium"}</span>
            </button>
            {isPlanning && (
              <button
                type="button"
                onClick={handleCancelUnifiedPlan}
                className="px-3 py-2 text-xs font-medium bg-red-700 text-white rounded-md hover:bg-red-800 cursor-pointer"
              >
                إلغاء
              </button>
            )}
            <button
              type="button"
              disabled={isPlanning || isExtractingBible}
              onClick={() => void handleProposeBibleForReview(project, false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {isExtractingBible ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserCheck className="w-3.5 h-3.5 text-accent" />
              )}
              <span>مراجعة واقتراح المراجع</span>
            </button>
            <button
              type="button"
              disabled={isPlanning || Boolean(generatingArcId)}
              onClick={() => void handleRunStagedPipeline()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs md:text-sm font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {isPlanning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {isPlanning
                  ? "جارٍ البناء على مراحل..."
                  : "توليد المواسم والفصول على مراحل"}
              </span>
            </button>
          </div>
        </div>

        {/* Live 3-Stage Pipeline Strip */}
        {(stageState.foundation !== "idle" || stageState.arcs !== "idle" || Object.keys(stageState.chapters).length > 0) && (
          <div className="p-3 bg-paper border border-line rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <div className="inline-flex items-center gap-1.5">
                {stageState.foundation === "running" && <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />}
                {stageState.foundation === "done" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
                {stageState.foundation === "error" && <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />}
                <span className={stageState.foundation === "done" ? "text-ink font-medium" : "text-muted"}>
                  1. التأسيس والملخص
                </span>
              </div>
              <span className="text-line-strong">·</span>
              <div className="inline-flex items-center gap-1.5">
                {stageState.arcs === "running" && <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />}
                {stageState.arcs === "done" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
                {stageState.arcs === "error" && <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />}
                <span className={stageState.arcs === "done" ? "text-ink font-medium" : "text-muted"}>
                  2. هيكلة الأقواس
                </span>
              </div>
              <span className="text-line-strong">·</span>
              <div className="inline-flex items-center gap-1.5">
                {Object.values(stageState.chapters).some((s) => s === "running") && <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />}
                {Object.values(stageState.chapters).length > 0 &&
                  Object.values(stageState.chapters).every((s) => s === "done") && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  )}
                {Object.values(stageState.chapters).some((s) => s === "error") && <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />}
                <span className="text-muted tabular-nums">
                  3. تفصيل الفصول ({Object.values(stageState.chapters).filter((s) => s === "done").length}/{Math.max(normalizedArcs.length, Object.keys(stageState.chapters).length)})
                </span>
              </div>
            </div>

            {stageState.failedStage && !isPlanning && (
              <button
                type="button"
                onClick={() => {
                  const fs = stageState.failedStage!;
                  if (fs.kind === "foundation") void handleRunStagedPipeline("foundation");
                  else if (fs.kind === "arcs") void handleRunStagedPipeline("arcs");
                  else void handleRunStagedPipeline({ arcId: fs.arcId });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent text-white dark:text-slate-950 rounded font-medium hover:bg-accent-hover cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة للمرحلة الفاشلة فقط</span>
              </button>
            )}
          </div>
        )}

        <StyleAnchorCard
          compact
          project={project}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
        />

        {errorMsg && (
          <div className="p-3 text-xs text-red-800 dark:text-red-300 bg-red-500/10 border border-red-500/30 rounded-md flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Core Idea & Discovery Inputs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {CORE_DISCOVERY_FIELDS.map((field) => (
            <div key={field.key}>
              <label className="block text-xs font-medium text-muted mb-1">{field.label}</label>
              {field.rows ? (
                <textarea
                  rows={field.rows}
                  value={project.discovery[field.key]}
                  onChange={(e) => handleDiscoveryChange(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full px-3 py-2 text-xs md:text-sm bg-paper border border-line rounded-md text-ink leading-relaxed focus:outline-none focus:border-accent"
                />
              ) : (
                <input
                  type="text"
                  value={project.discovery[field.key]}
                  onChange={(e) => handleDiscoveryChange(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full px-3 py-2 text-xs md:text-sm bg-paper border border-line rounded-md text-ink focus:outline-none focus:border-accent"
                />
              )}
            </div>
          ))}
        </div>

        {/* Toggle extra discovery details & optional rule focus */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setShowExtraFields((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline cursor-pointer"
            >
              {showExtraFields ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>{showExtraFields ? "إخفاء التفاصيل الإضافية" : "خيارات إضافية (المحظورات، الجمهور، نهاية الموسم)"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPromptEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-ink hover:text-accent cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
              <span>{showPromptEditor ? "إخفاء محرر برومبت التخطيط" : "محرر برومبت التخطيط والتوجيهات"}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted">تحديد المواسم والفصول:</span>
            <button
              type="button"
              onClick={() => setSizingMode("auto")}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                sizingMode === "auto"
                  ? "bg-accent text-white dark:text-slate-950 border-accent font-medium"
                  : "bg-paper border-line text-ink hover:bg-subtle"
              }`}
            >
              تلقائي حسب ذوق القرّاء
            </button>
            <button
              type="button"
              onClick={() => setSizingMode("custom")}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                sizingMode === "custom"
                  ? "bg-accent text-white dark:text-slate-950 border-accent font-medium"
                  : "bg-paper border-line text-ink hover:bg-subtle"
              }`}
            >
              تخصيص يدوي
            </button>
          </div>
        </div>

        {showExtraFields && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-line">
            {EXTRA_DISCOVERY_FIELDS.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-muted mb-1">{field.label}</label>
                <input
                  type="text"
                  value={project.discovery[field.key]}
                  onChange={(e) => handleDiscoveryChange(field.key, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink focus:outline-none focus:border-accent"
                />
              </div>
            ))}
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-muted mb-1">
                محرك سردي أو قاعدة خاصة بالموسم (اختياري — يتكيّف تلقائياً مع نوع القصة)
              </label>
              <input
                type="text"
                value={storyRuleFocus}
                onChange={(e) => setStoryRuleFocus(e.target.value)}
                placeholder="مثال: ثمن القوة وتضحيات البطل، صراع عائلي واجتماعي، لغز متدرج، أو قانون علمي إن كانت القصة خيالاً علمياً..."
                className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink focus:outline-none focus:border-accent"
              />
            </div>
          </div>
        )}

        {/* Inline Collapsible Prompt & Guidelines Editor */}
        {showPromptEditor && (
          <div className="p-4 bg-paper border border-line-strong rounded-lg space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-ink">محرر برومبت التخطيط والتوجيهات</h3>
                <p className="text-[11px] text-muted">
                  تُحفظ تعديلاتك تلقائياً مع هذا المشروع وتُستخدم مباشرة في كل مرحلة بدلاً من أي قوالب نصية ثابتة.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-ink">
                  <input
                    type="checkbox"
                    checked={resolvedPrompts.requirePlantedClues}
                    onChange={(e) => handleUpdatePlannerPrompts({ requirePlantedClues: e.target.checked })}
                    className="accent-accent cursor-pointer"
                  />
                  <span>إلزام بزرع الأدلة والتمهيد</span>
                </label>
                <div className="inline-flex items-center gap-1 border border-line rounded p-0.5 bg-sheet">
                  {([
                    { id: "tight", label: "مشدود وسريع" },
                    { id: "balanced", label: "متوازن" },
                    { id: "expanded", label: "غني بالتفاصيل" },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleUpdatePlannerPrompts({ pacingIntensity: opt.id })}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer whitespace-nowrap ${
                        resolvedPrompts.pacingIntensity === opt.id
                          ? "bg-accent text-white dark:text-slate-950 font-medium"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 text-xs">
                {([
                  { id: "foundation", label: "1. تأسيس القصة والملخص" },
                  { id: "arcs", label: "2. هيكلة الأقواس" },
                  { id: "chapters", label: "3. تفصيل فصول القوس" },
                ] as const).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActivePromptTab(t.id)}
                    className={`px-3 py-1.5 rounded-md border text-xs cursor-pointer whitespace-nowrap ${
                      activePromptTab === t.id
                        ? "bg-sheet border-accent text-ink font-semibold"
                        : "border-transparent text-muted hover:text-ink hover:bg-subtle"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => handleResetPromptTab(activePromptTab)}
                className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>استعادة الافتراضي</span>
              </button>
            </div>

            {activePromptTab === "foundation" && (
              <textarea
                rows={7}
                value={project.plannerPrompts?.foundationPrompt ?? DEFAULT_FOUNDATION_PROMPT}
                onChange={(e) => handleUpdatePlannerPrompts({ foundationPrompt: e.target.value })}
                className="w-full px-3 py-2 text-xs leading-relaxed bg-sheet border border-line rounded-md text-ink focus:outline-none focus:border-accent"
              />
            )}
            {activePromptTab === "arcs" && (
              <textarea
                rows={7}
                value={project.plannerPrompts?.arcsPrompt ?? DEFAULT_ARCS_PROMPT}
                onChange={(e) => handleUpdatePlannerPrompts({ arcsPrompt: e.target.value })}
                className="w-full px-3 py-2 text-xs leading-relaxed bg-sheet border border-line rounded-md text-ink focus:outline-none focus:border-accent"
              />
            )}
            {activePromptTab === "chapters" && (
              <textarea
                rows={7}
                value={project.plannerPrompts?.arcChaptersPrompt ?? DEFAULT_ARC_CHAPTERS_PROMPT}
                onChange={(e) => handleUpdatePlannerPrompts({ arcChaptersPrompt: e.target.value })}
                className="w-full px-3 py-2 text-xs leading-relaxed bg-sheet border border-line rounded-md text-ink focus:outline-none focus:border-accent"
              />
            )}

            <p className="text-[11px] text-muted">
              تُحقن تلقائياً:{" "}
              {PLANNER_PROMPT_VARIABLES.map((v) => v.token).join(" · ")}
            </p>
          </div>
        )}

        {sizingMode === "custom" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-paper border border-line rounded-lg text-xs">
            <label className="space-y-1">
              <span className="text-muted block">عدد المواسم</span>
              <input
                type="number"
                min={1}
                max={6}
                value={customSeasons}
                onChange={(e) => setCustomSeasons(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
                className="w-full px-2.5 py-1.5 bg-sheet border border-line rounded text-ink tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-muted block">فصول الموسم الأول</span>
              <select
                value={customS1Chapters}
                onChange={(e) => setCustomS1Chapters(Number(e.target.value) || 30)}
                className="w-full px-2.5 py-1.5 bg-sheet border border-line rounded text-ink tabular-nums"
              >
                <option value={20}>20 فصلاً (قوسان × 10)</option>
                <option value={30}>30 فصلاً (3 أقواس × 10)</option>
                <option value={40}>40 فصلاً (4 أقواس × 10)</option>
                <option value={50}>50 فصلاً (5 أقواس × 10)</option>
                <option value={60}>60 فصلاً (5 أقواس × 12)</option>
              </select>
            </label>
          </div>
        )}

        {/* Audience & Market Pacing Readout */}
        <div className="bg-paper border border-line rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <ShieldCheck className="w-4 h-4 text-accent" />
              <span>تقدير الإيقاع وما يفضّله قرّاء هذا النوع:</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
              <span className="px-2 py-0.5 bg-sheet border border-line rounded text-ink">
                المواسم المقترحة: <strong>{liveMarketEstimate.recommendedSeasons}</strong>
              </span>
              <span className="px-2 py-0.5 bg-sheet border border-line rounded text-ink">
                الموسم الأول: <strong>{liveMarketEstimate.season1Chapters} فصلاً</strong>
              </span>
              <span className="px-2 py-0.5 bg-sheet border border-line rounded text-ink">
                طول القوس: <strong>{liveMarketEstimate.chaptersPerArc} فصول</strong>
              </span>
            </div>
          </div>

          <p className="text-xs text-muted leading-relaxed">
            {liveMarketEstimate.readerRetentionReason}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {liveMarketEstimate.seasonsRoadmap.map((s) => (
              <div key={s.seasonNumber} className="p-2.5 bg-sheet border border-line rounded-md text-xs space-y-1">
                <div className="flex items-center justify-between font-semibold text-ink">
                  <span>{s.title}</span>
                  <span className="text-accent tabular-nums">{s.chapterCount} فصلاً</span>
                </div>
                <p className="text-[11px] text-muted leading-snug">{s.focusSummary}</p>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
            {liveMarketEstimate.guardrailComplianceNote}
          </p>
        </div>
      </section>

      {/* 2. Season 1 Arcs + Expandable Chapter-by-Chapter Story Plan (Protected Isolated Editing) */}
      <section className="bg-sheet border border-line rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-ink">
              مخطط القصة للموسم الأول (الفصل الصفري + الفصول من 1 إلى {normalizedArcs[normalizedArcs.length - 1]?.chapterRange?.[1] || liveMarketEstimate.season1Chapters})
            </h2>
            <p className="text-xs text-muted mt-0.5">
              يمكنك تعديل أي فصل أو قوس بحرية؛ الفصول القادمة محمية تلقائياً وتُعدّل فقط جملة الانتقال للربط دون كسر الحبكة التالية.
            </p>
          </div>
          <span className="text-xs text-muted tabular-nums">
            {project.chapters.some((c) => c.number === 0) ? "فصل صفري · " : ""}
            {normalizedArcs.length} أقواس ·{" "}
            {normalizedArcs.reduce((sum, a) => sum + (a.chapters?.length || 0), 0)} فصل مخطَّط
          </span>
        </div>

        {/* Dedicated Chapter 0 (Prologue) Card */}
        {(() => {
          const ch0 = project.chapters.find((c) => c.number === 0);
          const ch0Rendered = ch0 ? ch0.panels.filter((p) => Boolean(p.imageUrl)).length : 0;
          if (!ch0) {
            return (
              <div className="bg-paper border border-dashed border-line-strong rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-accent/10 border border-accent/25 text-accent text-xs font-bold tabular-nums">
                      0
                    </span>
                    <h3 className="font-display text-base font-bold text-ink">
                      الفصل الصفري (تمهيدي / برولوج)
                    </h3>
                  </div>
                  <p className="text-xs text-muted">
                    فصل تمهيدي اختياري قبل الفصل 1 لتأسيس الجو والخطاف الأول دون حرق المفاجآت.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateProject((prev) => {
                      if (prev.chapters.some((c) => c.number === 0)) return prev;
                      return {
                        ...prev,
                        chapters: [
                          {
                            id: `ch-0-prologue-${Date.now().toString(36)}`,
                            number: 0,
                            title: "تمهيد: ما قبل البداية",
                            arcName: "التمهيد",
                            status: "planning",
                            plan: {
                              version: 1,
                              objective: "تأسيس جو العالم والخطاف التمهيدي قبل الفصل الأول.",
                              arcFunction: "فصل صفري تمهيدي يمهّد للخطاف الأول دون حرق.",
                              closingHook: "الانتقال إلى بداية الفصل 1.",
                              allowedReveals: [],
                              continuityRequirements: [],
                              scenes: [],
                              approvalStatus: "pending",
                              updatedAt: new Date().toISOString().slice(0, 10),
                            },
                            revisions: [],
                            activeRevisionId: null,
                            panels: [],
                            latestSnapshot: null,
                            continuityIssues: [],
                            editedAfterCanon: false,
                          },
                          ...prev.chapters,
                        ],
                        updatedAt: new Date().toISOString().slice(0, 10),
                      };
                    });
                    onNotify("أُنشئ الفصل الصفري (تمهيدي) وأصبح جاهزاً في محرر الفصول.");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إنشاء فصل صفري</span>
                </button>
              </div>
            );
          }

          return (
            <div className="bg-paper border border-accent/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-accent/15 border border-accent/30 text-accent text-xs font-bold tabular-nums shrink-0">
                    0
                  </span>
                  <h3 className="font-display text-base font-bold text-ink truncate">
                    الفصل الصفري: {ch0.title}
                  </h3>
                  <span className="text-[11px] font-medium text-muted">
                    ({ch0.status === "canon" ? "معتمد" : ch0.status === "drafting" ? "مسودة" : ch0.status === "review" ? "مراجعة" : "تخطيط"})
                  </span>
                </div>
                {ch0.plan?.objective && (
                  <p className="text-xs text-muted line-clamp-2">{ch0.plan.objective}</p>
                )}
                <p className="text-[11px] text-muted tabular-nums">
                  {ch0.revisions.length} مسودات · {ch0.panels.length} لوحة ({ch0Rendered} مصوَّرة)
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab("workspace")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-accent/40 text-accent rounded-md hover:bg-accent/10 cursor-pointer whitespace-nowrap shrink-0"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>فتح الفصل الصفري</span>
              </button>
            </div>
          );
        })()}

        {normalizedArcs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-paper/60 p-8 text-center space-y-3">
            <Layers className="w-9 h-9 text-muted mx-auto stroke-[1.5]" />
            <div className="space-y-1">
              <h3 className="font-display text-lg font-bold text-ink">لم يُبنَ مخطط المواسم والفصول بعد</h3>
              <p className="text-xs text-muted max-w-lg mx-auto">
                اضغط «توليد المواسم والفصول على مراحل» بالأعلى ليتم تأسيس القصة وهيكلة الأقواس وتفصيل كل فصل بالذكاء الاصطناعي وفق البرومبت المخصّص.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {normalizedArcs.map((arc, idx) => {
              const expanded = isArcExpanded(arc.id, idx);
              const isEditingThisArc = editingArcId === arc.id && arcDraft;
              const arcChapters = arc.chapters || [];
              return (
                <div
                  key={arc.id || idx}
                  className="bg-paper border border-line rounded-xl overflow-hidden"
                >
                  {/* Arc Header */}
                  <div className="p-4 md:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-full bg-accent/10 border border-accent/25 flex items-center justify-center font-bold text-accent text-xs tabular-nums shrink-0">
                          {arc.arcNumber || idx + 1}
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-display text-base md:text-lg font-bold text-ink truncate">
                            {arc.name}
                          </h3>
                          <p className="text-[11px] text-muted tabular-nums">
                            فصول {arc.chapterRange[0]} – {arc.chapterRange[1]} · {arcChapters.length} فصول مخطَّطة
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isPlanning || Boolean(generatingArcId)}
                          onClick={() => void handleGenerateSingleArcChapters(arc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-accent/40 text-accent rounded hover:bg-accent/10 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {generatingArcId === arc.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>{arcChapters.length > 0 ? "إعادة تفصيل الفصول" : "تفصيل فصول هذا القوس"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingArcId(arc.id);
                            setArcDraft({
                              name: arc.name,
                              scientificOrWorldRule: arc.scientificOrWorldRule,
                              climaxAndHook: arc.climaxAndHook,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>تعديل القوس</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedArcIds((prev) => ({
                              ...prev,
                              [arc.id]: !expanded,
                            }))
                          }
                          className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-sheet border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
                        >
                          {expanded ? (
                            <>
                              <ChevronUp className="w-3.5 h-3.5" />
                              <span>طي الفصول</span>
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-3.5 h-3.5" />
                              <span>عرض فصول القوس ({arcChapters.length})</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`حذف ${arc.name}`}
                          onClick={() =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              seasonArcs: normalizedArcs.filter((a) => a.id !== arc.id),
                            }))
                          }
                          className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isEditingThisArc ? (
                      <div className="p-3 bg-sheet border border-line-strong rounded-lg space-y-2.5 text-xs">
                        <input
                          type="text"
                          value={arcDraft.name}
                          onChange={(e) => setArcDraft({ ...arcDraft, name: e.target.value })}
                          placeholder="عنوان القوس..."
                          className="w-full px-2.5 py-1.5 bg-paper border border-line rounded text-ink font-semibold"
                        />
                        <input
                          type="text"
                          value={arcDraft.scientificOrWorldRule}
                          onChange={(e) =>
                            setArcDraft({ ...arcDraft, scientificOrWorldRule: e.target.value })
                          }
                          placeholder="القانون أو القاعدة السردية للقوس..."
                          className="w-full px-2.5 py-1.5 bg-paper border border-line rounded text-ink"
                        />
                        <input
                          type="text"
                          value={arcDraft.climaxAndHook}
                          onChange={(e) =>
                            setArcDraft({ ...arcDraft, climaxAndHook: e.target.value })
                          }
                          placeholder="ذروة القوس والخاتمة..."
                          className="w-full px-2.5 py-1.5 bg-paper border border-line rounded text-ink"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                            لن تتأثر الأقواس أو الفصول القادمة بهذا التعديل.
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveIsolatedArcEdit(arc.id)}
                              className="px-3 py-1 bg-accent text-white dark:text-slate-950 rounded font-medium cursor-pointer"
                            >
                              حفظ مع حماية القادم
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingArcId(null);
                                setArcDraft(null);
                              }}
                              className="px-2.5 py-1 text-muted hover:text-ink cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                        <div className="p-2.5 bg-sheet border border-line rounded-lg space-y-1">
                          <span className="font-semibold text-ink">القانون / المحرك السردي للقوس:</span>
                          <p className="text-muted leading-relaxed">{arc.scientificOrWorldRule}</p>
                        </div>
                        <div className="p-2.5 bg-sheet border border-line rounded-lg space-y-1">
                          <span className="font-semibold text-ink">الانتقالات (الدخول ← التسليم للقوس التالي):</span>
                          <p className="text-muted leading-relaxed">
                            {arc.transitionFromPrev} <span className="text-accent font-semibold">←</span>{" "}
                            {arc.transitionToNext}
                          </p>
                        </div>
                      </div>
                    )}

                    {pendingBridgeArcId === arc.id && idx + 1 < normalizedArcs.length && (
                      <div className="p-2.5 bg-accent/5 border border-accent/25 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-ink">
                          عُدّل هذا القوس مع بقاء القوس {idx + 2} محمياً. هل تريد تحسين جسر الانتقال بالذكاء الاصطناعي؟
                        </span>
                        <button
                          type="button"
                          disabled={bridgingKey === `arc-${arc.id}`}
                          onClick={() => void handleAiReconcileArcBridge(idx)}
                          className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent text-white dark:text-slate-950 rounded font-medium cursor-pointer disabled:opacity-60"
                        >
                          {bridgingKey === `arc-${arc.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>مواءمة جسر الانتقال فقط</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Expanded Chapter-by-Chapter Plan Inside Arc */}
                  {expanded && (
                    <div className="border-t border-line bg-sheet/60 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted pb-1">
                        <span>
                          تفصيل فصول القوس ({arc.chapterRange[0]}–{arc.chapterRange[1]}): عدّل أي فصل دون المساس ببقية الفصول القادمة.
                        </span>
                      </div>

                      {arcChapters.length === 0 ? (
                        <div className="p-6 text-center bg-sheet border border-dashed border-line-strong rounded-lg space-y-2.5">
                          <p className="text-xs text-muted">
                            لم تُفصَّل فصول هذا القوس بعد. لا تُضاف قوالب نصية ثابتة — اضغط أدناه لتوليد الفصول بالذكاء الاصطناعي وفق برومبت التخطيط.
                          </p>
                          <button
                            type="button"
                            disabled={isPlanning || Boolean(generatingArcId)}
                            onClick={() => void handleGenerateSingleArcChapters(arc)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                          >
                            {generatingArcId === arc.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>تفصيل فصول هذا القوس بالذكاء الاصطناعي</span>
                          </button>
                        </div>
                      ) : (
                      <div className="divide-y divide-line border border-line rounded-lg bg-sheet">
                        {arcChapters.map((ch) => {
                          const isEditingCh =
                            editingChapter?.arcId === arc.id &&
                            editingChapter.chapterNumber === ch.chapterNumber;
                          const isLocked = ch.locked !== false;
                          const isPendingBridge =
                            pendingBridgeChapter?.arcId === arc.id &&
                            pendingBridgeChapter.chapterNumber === ch.chapterNumber;

                          return (
                            <div key={ch.id} className="p-3.5 space-y-2">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="px-2 py-0.5 text-[11px] font-bold bg-accent/10 text-accent border border-accent/20 rounded tabular-nums shrink-0">
                                    فصل {ch.chapterNumber}
                                  </span>
                                  <h4 className="text-xs md:text-sm font-bold text-ink truncate">
                                    {ch.title.replace(/^فصل\s*\d+\s*:\s*/i, "")}
                                  </h4>
                                  {ch.editedLocally && (
                                    <span className="text-[10px] font-medium text-amber-700 dark:text-amber-400">
                                      (معدّل محلياً)
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleChapterLock(arc.id, ch.chapterNumber, isLocked)}
                                    title={isLocked ? "حبكة الفصل محمية ضد التعديل الجانبي" : "الحبكة مفتوحة"}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border cursor-pointer ${
                                      isLocked
                                        ? "border-emerald-600/30 text-emerald-700 dark:text-emerald-400 bg-emerald-500/5"
                                        : "border-line text-muted hover:text-ink"
                                    }`}
                                  >
                                    {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                                    <span>{isLocked ? "حبكة محمية" : "غير محمي"}</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingChapter({
                                        arcId: arc.id,
                                        chapterNumber: ch.chapterNumber,
                                        title: ch.title,
                                        plotBeat: ch.plotBeat,
                                        worldRuleApplied: ch.worldRuleApplied || arc.scientificOrWorldRule,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>تعديل</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleOpenOrSeedChapterInWorkspace(arc, ch)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-paper border border-line-strong text-accent rounded hover:bg-subtle font-medium cursor-pointer"
                                  >
                                    <BookOpen className="w-3 h-3" />
                                    <span>فتح في المحرر</span>
                                  </button>
                                </div>
                              </div>

                              {isEditingCh ? (
                                <div className="p-3 bg-paper border border-line-strong rounded-md space-y-2 text-xs">
                                  <input
                                    type="text"
                                    value={editingChapter.title}
                                    onChange={(e) =>
                                      setEditingChapter({ ...editingChapter, title: e.target.value })
                                    }
                                    placeholder="عنوان الفصل..."
                                    className="w-full px-2.5 py-1.5 bg-sheet border border-line rounded text-ink font-semibold"
                                  />
                                  <textarea
                                    rows={2}
                                    value={editingChapter.plotBeat}
                                    onChange={(e) =>
                                      setEditingChapter({ ...editingChapter, plotBeat: e.target.value })
                                    }
                                    placeholder="حبكة الفصل وأحداثه..."
                                    className="w-full px-2.5 py-1.5 bg-sheet border border-line rounded text-ink"
                                  />
                                  <input
                                    type="text"
                                    value={editingChapter.worldRuleApplied}
                                    onChange={(e) =>
                                      setEditingChapter({
                                        ...editingChapter,
                                        worldRuleApplied: e.target.value,
                                      })
                                    }
                                    placeholder="القانون أو القاعدة المطبقة في هذا الفصل..."
                                    className="w-full px-2.5 py-1.5 bg-sheet border border-line rounded text-ink"
                                  />
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                      حفظ التعديل يربط الانتقال فقط ويُبقي حبكة الفصول الجاية (فصل {ch.chapterNumber + 1}+) كما هي.
                                    </span>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={handleSaveIsolatedChapterEdit}
                                        className="px-3 py-1 bg-accent text-white dark:text-slate-950 rounded font-medium cursor-pointer"
                                      >
                                        حفظ التعديل المعزول
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingChapter(null)}
                                        className="px-2 py-1 text-muted hover:text-ink cursor-pointer"
                                      >
                                        إلغاء
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <p className="text-xs text-ink leading-relaxed">{ch.plotBeat}</p>
                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                                    <span>
                                      <strong className="text-ink">الدخول:</strong> {ch.transitionIn}
                                    </span>
                                    <ArrowLeft className="w-3 h-3 text-accent hidden sm:inline" />
                                    <span>
                                      <strong className="text-ink">التسليم:</strong> {ch.transitionOut}
                                    </span>
                                  </div>
                                </>
                              )}

                              {isPendingBridge && (
                                <div className="p-2 bg-accent/5 border border-accent/25 rounded flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <span className="text-ink">
                                    الفصول القادمة ما زالت محفوظة دون تغيير. يمكنك صقل جسر الانتقال للفصل التالي بالذكاء الاصطناعي:
                                  </span>
                                  <button
                                    type="button"
                                    disabled={bridgingKey === `ch-${arc.id}-${ch.chapterNumber}`}
                                    onClick={() => void handleAiReconcileChapterBridge(arc, ch)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-accent text-white dark:text-slate-950 rounded font-medium cursor-pointer disabled:opacity-60"
                                  >
                                    {bridgingKey === `ch-${arc.id}-${ch.chapterNumber}` ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Sparkles className="w-3 h-3" />
                                    )}
                                    <span>مواءمة جسر الانتقال فقط</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            <form
              onSubmit={handleAddManualArc}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-3 border-t border-line"
            >
              <input
                type="text"
                value={manualArcName}
                onChange={(e) => setManualArcName(e.target.value)}
                placeholder="إضافة قوس جديد (مثلاً: قوس اختبار الحلفاء)..."
                className="sm:col-span-5 px-3 py-1.5 text-xs bg-paper border border-line rounded-md text-ink"
              />
              <input
                type="text"
                value={manualArcRule}
                onChange={(e) => setManualArcRule(e.target.value)}
                placeholder="المحرك السردي أو القاعدة (اختياري)..."
                className="sm:col-span-5 px-3 py-1.5 text-xs bg-paper border border-line rounded-md text-ink"
              />
              <button
                type="submit"
                className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة قوس (10 فصول)</span>
              </button>
            </form>
          </div>
        )}
      </section>

      <BibleReviewModal
        open={reviewOpen}
        payload={reviewPayload}
        sourceLabel={reviewSourceLabel}
        onClose={() => setReviewOpen(false)}
        onApprove={handleApproveReviewedBible}
      />
    </div>
  );
}
