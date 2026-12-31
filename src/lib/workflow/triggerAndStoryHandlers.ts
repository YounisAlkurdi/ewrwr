import { resolveChapterArcContext } from "../arcChapterCausality";
import {
  areEnvironmentsSemanticallyDuplicate,
  arePropsSemanticallyDuplicate,
  auditAndCleanStoryPropsAndVfx,
  classifyPropVsVfxCandidate,
  extractBibleLocallyFromProject,
  mergeExtractedBible,
  type ExtractedBiblePayload,
} from "../bibleExtractor";
import { resolveGuardrails } from "../contentGuardrails";
import {
  computeChapterPresenceSummary,
  formatStructuredBeatsAsProse,
  normalizeStructuredDraftBeats,
} from "../draftBeatNormalizer";
import { runLocalContinuityAudit } from "../promptCompiler";
import {
  doneSteps,
  getActiveDraftText,
  postJson,
  replaceChapter,
} from "../workflowNodeHelpers";
import type {
  ChapterEntry,
  ChapterPlan,
  ChapterRevision,
  ContinuityIssue,
  KnowledgeWork,
  StudioProject,
  StructuredDraftBeat,
} from "../../types/studio";
import type { NodeExecutionOutcome } from "./workflowDagExecutor";
import {
  alignDraftLandmarksWithProject,
  ensureChapter,
} from "./workflowReferenceHelpers";
import type { WorkflowNodeContext } from "./runnerTypes";

export async function runManualTriggerNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const rawTargetPanelCount = Math.min(30, Math.max(4, Number(p.targetPanelCount) || 13));
  const targetPanelCount =
    chapterNumber === 0
      ? Math.min(12, Math.max(8, rawTargetPanelCount))
      : rawTargetPanelCount;
  const goalHint = String(p.goalHint || "").trim();
  const enableRag = p.enableRagForNarrative !== false;
  const ensured = ensureChapter(project, chapterNumber);
  project = {
    ...ensured.project,
    enableRagForNarrative: enableRag,
  };
  return {
    output: {
      projectId: project.id,
      projectTitle: project.title,
      chapterNumber,
      isPrologue: chapterNumber === 0,
      chapterTitle: ensured.chapter.title,
      targetPanelCount,
      goalHint,
      enableRagForNarrative: enableRag,
      charactersCount: project.characters.length,
      environmentsCount: project.environments.length,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "load-proj": `المشروع: ${project.title}`,
      "bind-ch":
        chapterNumber === 0
          ? `الفصل 0 · تمهيد (${targetPanelCount} لوحة)`
          : `الفصل ${chapterNumber} (${targetPanelCount} لوحة)`,
    }),
    itemCount: 1,
    durationMs: Date.now() - startedAt,
  };
}

export async function runBatchTriggerNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, startedAt } = ctx;
  let project = ctx.project;

  const batchMode = p.batchMode === "from-chapter" ? "from-chapter" : "append-next";
  const count = Math.min(12, Math.max(1, Number(p.chapterCount) || 3));
  const maxExisting = project.chapters.reduce((m, c) => Math.max(m, c.number), 0);
  const rawStart = Number(p.startChapter);
  const startNum =
    batchMode === "append-next"
      ? Math.max(1, maxExisting + 1)
      : Number.isFinite(rawStart) && rawStart >= 0
        ? Math.floor(rawStart)
        : 1;
  const chapterNumbers: number[] = [];
  for (let i = 0; i < count; i++) {
    const num = startNum + i;
    chapterNumbers.push(num);
    const ensured = ensureChapter(project, num);
    project = ensured.project;
  }
  return {
    output: {
      batchMode,
      chapterNumber: chapterNumbers[0],
      chapterNumbers,
      isPrologue: chapterNumbers[0] === 0,
      hasPrologue: chapterNumbers.includes(0),
      targetPanelCount: Math.min(30, Math.max(4, Number(p.targetPanelCount) || 13)),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "queue-build": `فصول الدفعة: ${chapterNumbers.map((n) => (n === 0 ? "0 (تمهيد)" : String(n))).join("، ")}`,
      causality: "جاهز للتسلسل",
    }),
    itemCount: chapterNumbers.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runTelegramTriggerNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, project, signal, startedAt, chapterNumber } = ctx;
  const res = await fetch("/api/telegram/bot-info", { signal });
  const data = (await res.json().catch(() => ({}))) as {
    telegram?: {
      configured?: boolean;
      allowedChatsCount?: number;
      webhookUrl?: string;
      bot?: { username?: string } | null;
      error?: string;
    };
  };
  const tg = data.telegram;
  return {
    output: {
      configured: Boolean(tg?.configured),
      botUsername: tg?.bot?.username || "غير مهيأ",
      allowedChatsCount: tg?.allowedChatsCount || 0,
      webhookUrl: tg?.webhookUrl || "",
      chapterNumber,
      error: tg?.error,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: tg?.configured ? "done" : "warning",
    subSteps: doneSteps(node.subSteps, {
      "tg-health": tg?.configured ? `متصل (@${tg.bot?.username || "bot"})` : "البوت غير مضبوط في الأسرار",
      "tg-auth": `دردشات مصرحة: ${tg?.allowedChatsCount ?? 0}`,
    }),
    itemCount: 1,
    durationMs: Date.now() - startedAt,
  };
}

export async function runIdeaSeasonPlannerNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const discoveryMode = p.discoveryMode === "overwrite" ? "overwrite" : "fill-empty";
  const overwriteDiscovery = discoveryMode === "overwrite";
  const preserveExistingArcs = p.preserveExistingArcs !== false;
  const syncWorldTwistToFacts = p.syncWorldTwistToFacts !== false;
  const regenerateSynopsis = Boolean(p.regenerateSynopsis);

  const prevGoal = project.discovery.protagonistGoalAndFlaw?.trim() || "";
  const prevTwist = project.discovery.worldTwist?.trim() || "";
  const hasExistingArcs = (project.seasonArcs?.length || 0) > 0;
  const needsDiscoveryFill = overwriteDiscovery || !prevGoal || !prevTwist;

  const syncWorldTwistFact = (proj: StudioProject, twistText: string): { proj: StudioProject; synced: boolean } => {
    const cleanTwist = twistText.trim();
    if (!syncWorldTwistToFacts || !cleanTwist) return { proj, synced: false };
    const norm = (s: string) => s.toLowerCase().replace(/[\s،,.;:!؟«»"']+/g, " ").trim();
    const target = norm(cleanTwist);
    const existingFacts = proj.worldFacts || [];
    const existingIdx = existingFacts.findIndex(
      (f) => f.category === "قانون العالم" && (f.sourceNote || "").includes("بطاقة الاكتشاف"),
    );
    if (existingIdx >= 0) {
      if (norm(existingFacts[existingIdx].fact) === target) return { proj, synced: false };
      const updatedFacts = existingFacts.map((f, idx) =>
        idx === existingIdx ? { ...f, fact: cleanTwist, status: "locked" as const } : f,
      );
      return { proj: { ...proj, worldFacts: updatedFacts }, synced: true };
    }
    const alreadyExists = existingFacts.some((f) => norm(f.fact) === target);
    if (alreadyExists) return { proj, synced: false };
    const newFact = {
      id: `wf-discovery-${Date.now().toString(36)}`,
      category: "قانون العالم",
      fact: cleanTwist,
      validFromChapter: 1,
      validToChapter: null,
      status: "locked" as const,
      sourceNote: "من بطاقة الاكتشاف (مخطط الفكرة والمواسم)",
    };
    return { proj: { ...proj, worldFacts: [newFact, ...existingFacts] }, synced: true };
  };

  // Fast path: keep existing season arcs and only fill/refresh the 2 core discovery fields
  if (preserveExistingArcs && !regenerateSynopsis && hasExistingArcs) {
    let nextGoal = prevGoal;
    let nextTwist = prevTwist;
    let usedAiFill = false;
    let rationale = "";

    if (needsDiscoveryFill) {
      const fillRes = await postJson<{
        data?: {
          protagonistGoalAndFlaw?: string;
          worldTwist?: string;
          rationale?: string;
        };
      }>(
        "/api/studio/autofill-discovery-core",
        {
          title: project.title,
          discovery: project.discovery,
          synopsis: project.synopsis,
          outline: project.outline,
          seasonArcs: project.seasonArcs,
          characters: project.characters,
          overwriteDiscovery,
          providerId: textProviderId,
          modelOverride: textModel,
          guardrails: resolveGuardrails(project),
        },
        signal,
      );
      usedAiFill = true;
      const aiGoal = String(fillRes.data?.protagonistGoalAndFlaw || "").trim();
      const aiTwist = String(fillRes.data?.worldTwist || "").trim();
      rationale = String(fillRes.data?.rationale || "").trim();
      if (overwriteDiscovery || !nextGoal) nextGoal = aiGoal || nextGoal;
      if (overwriteDiscovery || !nextTwist) nextTwist = aiTwist || nextTwist;
    }

    const filledLabels: string[] = [];
    if (nextGoal && (overwriteDiscovery ? usedAiFill : !prevGoal)) filledLabels.push("هدف البطل ونقطة ضعفه");
    if (nextTwist && (overwriteDiscovery ? usedAiFill : !prevTwist)) filledLabels.push("القانون المميز أو سمة العالم");

    project = {
      ...project,
      discovery: {
        ...project.discovery,
        protagonistGoalAndFlaw: nextGoal,
        worldTwist: nextTwist,
      },
      updatedAt: new Date().toISOString(),
    };
    const syncedResult = syncWorldTwistFact(project, nextTwist);
    project = syncedResult.proj;

    return {
      output: {
        protagonistGoalAndFlaw: nextGoal,
        worldTwist: nextTwist,
        discoveryAutoFilled: filledLabels,
        discoveryModeUsed: usedAiFill ? (overwriteDiscovery ? "overwrite" : "fill-empty") : "kept-existing",
        worldFactSynced: syncedResult.synced,
        rationale,
        logline: project.synopsis.logline,
        arcsCount: project.seasonArcs?.length || 0,
        outlineCount: project.outline.length,
        seasonArcs: project.seasonArcs || [],
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "done",
      subSteps: doneSteps(node.subSteps, {
        "discovery-core": filledLabels.length
          ? `تم تعبئة: ${filledLabels.join(" + ")}`
          : "الحقلان مكتملان مسبقاً",
        brief: "تم الحفاظ على الملخص الحالي",
        seasons: `الإبقاء على ${project.seasonArcs?.length || 0} أقواس حالية`,
        market: syncedResult.synced ? "تمت مزامنة قانون العالم مع Canon" : `${project.marketPlan?.season1Chapters || 24} فصل للموسم الأول`,
      }),
      itemCount: filledLabels.length || project.seasonArcs?.length || 1,
      durationMs: Date.now() - startedAt,
    };
  }

  const raw = await postJson<{
    data?: {
      suggestedTitle?: string;
      protagonistGoalAndFlaw?: string;
      worldTwist?: string;
      logline?: string;
      premise?: string;
      dramaticPromise?: string;
      emotionalCore?: string;
      distinctivePoints?: string[];
      openQuestions?: string[];
      endingNote?: string;
      outline?: StudioProject["outline"];
      arcs?: StudioProject["seasonArcs"];
      seasonArcs?: StudioProject["seasonArcs"];
      marketPlan?: StudioProject["marketPlan"];
      styleProfile?: StudioProject["styleProfile"];
    };
    synopsis?: StudioProject["synopsis"];
    outline?: StudioProject["outline"];
    seasonArcs?: StudioProject["seasonArcs"];
    marketPlan?: StudioProject["marketPlan"];
  }>(
    "/api/studio/plan-idea-and-seasons",
    {
      title: project.title,
      discovery: project.discovery,
      requestedSeasons: Number(p.requestedSeasons) || undefined,
      requestedSeason1Chapters: Number(p.requestedSeason1Chapters) || undefined,
      storyRuleFocus: String(p.storyRuleFocus || "").trim(),
      plannerPrompts: project.plannerPrompts,
      overwriteDiscovery,
      providerId: textProviderId,
      modelOverride: textModel,
      guardrails: resolveGuardrails(project),
    },
    signal,
  );
  const d = raw.data;
  const nextArcs = Array.isArray(d?.arcs)
    ? d.arcs
    : Array.isArray(d?.seasonArcs)
      ? d.seasonArcs
      : Array.isArray(raw.seasonArcs)
        ? raw.seasonArcs
        : project.seasonArcs;
  const nextOutline = Array.isArray(d?.outline) && d.outline.length > 0
    ? d.outline.map((b, i) => ({
        id: b.id || `beat-${Date.now()}-${i}`,
        stageLabel: b.stageLabel,
        summary: b.summary,
        turningPoint: b.turningPoint,
        status: b.status || ("pending" as const),
      }))
    : Array.isArray(raw.outline) && raw.outline.length > 0
      ? raw.outline
      : project.outline;
  const nextSynopsis = d?.logline || d?.premise
    ? {
        logline: d.logline || project.synopsis.logline,
        premise: d.premise || project.synopsis.premise,
        dramaticPromise: d.dramaticPromise || project.synopsis.dramaticPromise,
        emotionalCore: d.emotionalCore || project.synopsis.emotionalCore,
        distinctivePoints: Array.isArray(d.distinctivePoints) ? d.distinctivePoints : project.synopsis.distinctivePoints,
        openQuestions: Array.isArray(d.openQuestions) ? d.openQuestions : project.synopsis.openQuestions,
        endingNote: d.endingNote || project.synopsis.endingNote,
        status: "pending" as const,
      }
    : raw.synopsis || project.synopsis;
  const aiGoal = String(d?.protagonistGoalAndFlaw || "").trim();
  const aiTwist = String(d?.worldTwist || "").trim();
  const nextGoal = overwriteDiscovery || !prevGoal ? aiGoal || prevGoal : prevGoal;
  const nextTwist = overwriteDiscovery || !prevTwist ? aiTwist || prevTwist : prevTwist;
  const filledLabels: string[] = [];
  if (aiGoal && (overwriteDiscovery || !prevGoal)) filledLabels.push("هدف البطل ونقطة ضعفه");
  if (aiTwist && (overwriteDiscovery || !prevTwist)) filledLabels.push("القانون المميز أو سمة العالم");

  const nextDiscovery = {
    ...project.discovery,
    protagonistGoalAndFlaw: nextGoal,
    worldTwist: nextTwist,
  };
  project = {
    ...project,
    discovery: nextDiscovery,
    synopsis: nextSynopsis,
    outline: nextOutline,
    seasonArcs: nextArcs,
    marketPlan: d?.marketPlan || raw.marketPlan || project.marketPlan,
    styleProfile: d?.styleProfile
      ? { ...project.styleProfile, ...d.styleProfile, locked: true }
      : project.styleProfile,
    updatedAt: new Date().toISOString(),
  };
  const syncedResult = syncWorldTwistFact(project, nextTwist);
  project = syncedResult.proj;

  return {
    output: {
      protagonistGoalAndFlaw: nextGoal,
      worldTwist: nextTwist,
      discoveryAutoFilled: filledLabels,
      discoveryModeUsed: discoveryMode,
      worldFactSynced: syncedResult.synced,
      logline: project.synopsis.logline,
      arcsCount: project.seasonArcs?.length || 0,
      outlineCount: project.outline.length,
      seasonArcs: project.seasonArcs || [],
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "discovery-core": filledLabels.length
        ? `تم تعبئة: ${filledLabels.join(" + ")}`
        : "تم الحفاظ على القيم الحالية",
      brief: "تم تحديث الفرضية والملخص",
      seasons: `${project.seasonArcs?.length || 0} أقواس موسمية`,
      market: `${project.marketPlan?.season1Chapters || 24} فصل للموسم الأول${syncedResult.synced ? " · تمت مزامنة Canon" : ""}`,
    }),
    itemCount: project.seasonArcs?.length || 1,
    durationMs: Date.now() - startedAt,
  };
}

export async function runRagSearchNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const baseAutoQuery =
    String(upstreamInput.goalHint || "").trim() ||
    ensured.chapter.plan?.objective ||
    project.synopsis.logline ||
    project.title;
  const psychSuffix =
    chapterNumber === 0
      ? "فصل تمهيدي صفر فجوة معرفية سؤال تشويق سلوك نفسي توتر انغماس"
      : "تشويق سلوك نفسي سؤال فضول حوار ضمني توتر";
  const autoQuery = String(p.query || "").trim() || `${baseAutoQuery} ${psychSuffix}`.trim();
  const NARRATIVE_ONLY_COLS = new Set(["story", "literature", "series", "action"]);
  const cols = String(p.collections || "story,literature,action")
    .split(",")
    .map((x) => x.trim())
    .filter((c) => NARRATIVE_ONLY_COLS.has(c));
  const effectiveCols = cols.length > 0 ? cols : ["story", "literature", "action"];
  const data = await postJson<{
    flatResults?: { sourceTitle?: string; workTitle?: string; chapterOrSection?: string; collection?: string; text?: string; excerpt?: string; score?: number }[];
    results?: { sourceTitle?: string; workTitle?: string; chapterOrSection?: string; collection?: string; text?: string; excerpt?: string; score?: number }[];
    hits?: { sourceTitle?: string; workTitle?: string; chapterOrSection?: string; collection?: string; text?: string; excerpt?: string; score?: number }[];
    wrappedContext?: string;
    blockedPendingCount?: number;
  }>(
    "/api/rag/search",
    {
      library: project.knowledgeLibrary || [],
      query: autoQuery,
      collections: effectiveCols,
      topKPerCollection: Number(p.topKPerCollection) || 3,
    },
    signal,
  );
  const hits = data.flatResults || data.hits || data.results || [];
  const blockedPendingCount = Number(data.blockedPendingCount || 0);
  const ragSnippets = hits
    .slice(0, 6)
    .map((h) => {
      const title = h.sourceTitle || h.workTitle || "";
      const sec = h.chapterOrSection ? ` (${h.chapterOrSection})` : "";
      const body = (h.excerpt || h.text || "").slice(0, 520);
      return `[${h.collection || "rag"}] ${title}${sec}: ${body}`.trim();
    });
  const retrieveSummary =
    hits.length > 0
      ? `${hits.length} مقاطع سردية معتمدة`
      : blockedPendingCount > 0
        ? `0 مقاطع معتمدة (${blockedPendingCount} مقطع معلّق بانتظار الاعتماد في مكتبة RAG)`
        : "0 مقاطع مطابقة";
  return {
    output: {
      query: autoQuery,
      totalHits: hits.length,
      blockedPendingCount,
      ragSnippets,
      wrappedContext: data.wrappedContext || "",
      hits: hits.slice(0, 8),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "detect-col": `${effectiveCols.join(" · ")} (للسرد فقط)`,
      retrieve: retrieveSummary,
      "overlap-guard": "تم التحقق من عزل الصور ومنع النسخ",
    }),
    itemCount: hits.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runRagFusionNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, textProviderId } = ctx;
  let project = ctx.project;

  const NARRATIVE_ONLY_COLS = new Set(["story", "literature", "series", "action"]);
  const approvedWorks = (project.knowledgeLibrary || []).filter(
    (k) =>
      k.rightsStatus === "approved" &&
      k.assetType !== "image" &&
      NARRATIVE_ONLY_COLS.has(k.collection || ""),
  );
  const maxSources = Math.min(8, Math.max(1, Number(p.maxSources) || 4));
  const textSources = approvedWorks.slice(0, maxSources).map((w) => ({
    id: w.id,
    title: w.title,
    summary: w.attributionNotice || w.title,
    collection: w.collection,
  }));
  if (textSources.length === 0) {
    return {
      output: {
        skipped: true,
        reason: "لا توجد مصادر معرفة معتمدة في المكتبة للدمج بعد.",
        ragSnippets: Array.isArray(upstreamInput.ragSnippets)
          ? (upstreamInput.ragSnippets as string[])
          : [],
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "warning",
      subSteps: doneSteps(node.subSteps, {
        "collect-src": "0 مصادر معتمدة",
        synthesize: "تم التجاوز لعدم وجود مصادر",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }
  const data = await postJson<{
    title?: string;
    novelRule?: string;
    visualDirective?: string;
    narrativeHook?: string;
    savedWork?: KnowledgeWork;
    fusion?: {
      title?: string;
      novelRule?: string;
      lightingRule?: string;
      chapterHook?: string;
      visualSequence?: string[];
    };
  }>(
    "/api/knowledge/fuse",
    {
      textSources,
      customGoal: String(p.customGoal || "استخراج قاعدة درامية وسردية لتطوير الحوار وبناء الصراع"),
      providerId: textProviderId,
    },
    signal,
  );
  const fused = data.fusion || {};
  const resolvedTitle = data.title || fused.title || "قاعدة سردية هجينة";
  const resolvedRule = data.novelRule || fused.novelRule || "";
  const resolvedDirective = data.visualDirective || fused.lightingRule || "";
  const resolvedHook = data.narrativeHook || fused.chapterHook || "";
  if (data.savedWork) {
    project = {
      ...project,
      knowledgeLibrary: [data.savedWork, ...(project.knowledgeLibrary || [])],
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    output: {
      title: resolvedTitle,
      novelRule: resolvedRule,
      visualDirective: resolvedDirective,
      narrativeHook: resolvedHook,
      visualSequence: fused.visualSequence || [],
      ragSnippets: [
        ...(Array.isArray(upstreamInput.ragSnippets) ? (upstreamInput.ragSnippets as string[]) : []),
        resolvedRule ? `قاعدة مدمجة: ${resolvedRule}` : "",
      ].filter(Boolean),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "collect-src": `${textSources.length} مصادر معتمدة`,
      synthesize: resolvedTitle || "تم توليد قاعدة جديدة",
    }),
    itemCount: 1,
    durationMs: Date.now() - startedAt,
  };
}

export async function runChapterPlannerNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, chapterNumber, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const prePlannerAudit = auditAndCleanStoryPropsAndVfx(project);
  if (prePlannerAudit.changed) {
    project = prePlannerAudit.project;
  }

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const rawTargetPanelCount = Math.min(30, Math.max(4, Number(p.targetPanelCount ?? upstreamInput.targetPanelCount ?? 13)));
  const targetPanelCount = chapterNumber === 0 ? Math.min(12, Math.max(8, rawTargetPanelCount)) : rawTargetPanelCount;
  const goalHint = String(p.goalHint || upstreamInput.goalHint || ch.plan?.objective || "").trim();
  const prevCh = project.chapters.find((c) => c.number === chapterNumber - 1);
  const baseArcCtx = resolveChapterArcContext(project, ch);
  const arcCtx = {
    ...baseArcCtx,
    protagonistGoalAndFlaw:
      baseArcCtx.protagonistGoalAndFlaw?.trim() ||
      String(upstreamInput.protagonistGoalAndFlaw || "").trim(),
    worldTwist:
      baseArcCtx.worldTwist?.trim() ||
      String(upstreamInput.worldTwist || "").trim(),
  };
  const upstreamRagSnippets = Array.isArray(upstreamInput.ragSnippets)
    ? (upstreamInput.ragSnippets as string[])
    : undefined;
  const data = await postJson<{
    plan?: ChapterPlan;
    data?: Partial<ChapterPlan> & {
      objective?: string;
      closingHook?: string;
      arcFunction?: string;
      allowedReveals?: string[];
      continuityRequirements?: string[];
      scenes?: Array<Record<string, unknown>>;
    };
  }>(
    "/api/studio/generate-chapter-plan",
    {
      projectTitle: project.title,
      chapterNumber,
      chapterTitle: ch.title,
      goalHint,
      prevRecap: prevCh ? getActiveDraftText(prevCh).slice(0, 600) : "",
      canonFacts: (project.worldFacts || []).map((f) => f.fact),
      characters: project.characters,
      environments: project.environments,
      avoids: [],
      targetPanelCount,
      arcContext: arcCtx,
      guardrails: resolveGuardrails(project),
      enableRagForNarrative: Boolean(project.enableRagForNarrative),
      ragSnippets: upstreamRagSnippets,
      providerId: textProviderId,
      modelOverride: textModel,
    },
    signal,
  );

  const rawPlan = (data.plan || data.data || {}) as Partial<ChapterPlan>;
  const rawScenes = Array.isArray(rawPlan.scenes) && rawPlan.scenes.length > 0 ? rawPlan.scenes : [];
  let cleanedScenePropsCount = 0;
  let normalizedSceneLocationsCount = 0;

  const normalizedScenes = rawScenes.map((sc, idx) => {
    const rawLoc = String((sc as { locationName?: string }).locationName || "موقع غير محدد").trim();
    const matchedCanonicalEnv = (project.environments || []).find((env) =>
      areEnvironmentsSemanticallyDuplicate(env, { name: rawLoc }),
    );
    const resolvedLocationName = matchedCanonicalEnv ? matchedCanonicalEnv.name : rawLoc || "موقع غير محدد";
    if (matchedCanonicalEnv && matchedCanonicalEnv.name !== rawLoc) {
      normalizedSceneLocationsCount += 1;
    }

    const rawProps = Array.isArray((sc as { requiredProps?: unknown }).requiredProps)
      ? ((sc as { requiredProps: string[] }).requiredProps)
      : [];
    const cleanedProps: string[] = [];
    for (const rawProp of rawProps) {
      const trimmed = String(rawProp || "").trim();
      if (!trimmed) {
        cleanedScenePropsCount += 1;
        continue;
      }
      const cls = classifyPropVsVfxCandidate(trimmed);
      if (cls.kind !== "prop") {
        cleanedScenePropsCount += 1;
        continue;
      }
      const canonicalProp = (project.propCards || []).find((pr) =>
        arePropsSemanticallyDuplicate(pr, { name: trimmed }),
      );
      const finalPropName = canonicalProp ? canonicalProp.name : trimmed;
      if (cleanedProps.some((ex) => arePropsSemanticallyDuplicate({ name: ex }, { name: finalPropName }))) {
        cleanedScenePropsCount += 1;
        continue;
      }
      if (finalPropName !== trimmed) cleanedScenePropsCount += 1;
      cleanedProps.push(finalPropName);
    }

    return {
      id: (sc as { id?: string }).id || `sc-${chapterNumber}-${idx + 1}-${Date.now().toString(36)}`,
      title: (sc as { title?: string }).title || `مشهد ${idx + 1}`,
      locationName: resolvedLocationName,
      timeOfDay: (sc as { timeOfDay?: string }).timeOfDay || "ليل",
      clockTime: (sc as { clockTime?: string }).clockTime || "23:54",
      entryTransition: (sc as { entryTransition?: string }).entryTransition || "",
      requiredProps: cleanedProps,
      causalLink: (sc as { causalLink?: string }).causalLink || "",
      charactersInScene: Array.isArray((sc as { charactersInScene?: unknown }).charactersInScene)
        ? ((sc as { charactersInScene: string[] }).charactersInScene)
        : [],
      mentionedOffscreenCharacters: Array.isArray((sc as { mentionedOffscreenCharacters?: unknown }).mentionedOffscreenCharacters)
        ? ((sc as { mentionedOffscreenCharacters: string[] }).mentionedOffscreenCharacters)
        : [],
      conflict: (sc as { conflict?: string }).conflict || "",
      outcomeShift: (sc as { outcomeShift?: string }).outcomeShift || "",
      panelBudget: Number((sc as { panelBudget?: unknown }).panelBudget) || 4,
    };
  });

  const nextPlan: ChapterPlan = {
    ...ch.plan,
    objective: goalHint || rawPlan.objective || ch.plan.objective || `كشف لغز الفصل ${chapterNumber}`,
    arcFunction: rawPlan.arcFunction || ch.plan.arcFunction || "",
    closingHook: rawPlan.closingHook || ch.plan.closingHook || "",
    allowedReveals: Array.isArray(rawPlan.allowedReveals) && rawPlan.allowedReveals.length > 0
      ? rawPlan.allowedReveals
      : ch.plan.allowedReveals || [],
    continuityRequirements: Array.isArray(rawPlan.continuityRequirements) && rawPlan.continuityRequirements.length > 0
      ? rawPlan.continuityRequirements
      : ch.plan.continuityRequirements || [],
    scenes: normalizedScenes.length > 0 ? normalizedScenes : ch.plan.scenes,
    approvalStatus: p.autoApprovePlan !== false ? "approved" : "pending",
    updatedAt: new Date().toISOString(),
  };
  const nextCh: ChapterEntry = { ...ch, plan: nextPlan };
  project = replaceChapter(project, nextCh);
  return {
    output: {
      chapterNumber,
      chapterTitle: nextCh.title,
      objective: nextPlan.objective,
      closingHook: nextPlan.closingHook,
      allowedReveals: nextPlan.allowedReveals,
      continuityRequirements: nextPlan.continuityRequirements,
      planApproved: nextPlan.approvalStatus === "approved",
      scenesCount: nextPlan.scenes?.length || 0,
      cleanedScenePropsCount,
      normalizedSceneLocationsCount,
      plan: nextPlan,
      ...(upstreamRagSnippets !== undefined ? { ragSnippets: upstreamRagSnippets } : {}),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "arc-bind": `ربط الفصل ${chapterNumber}`,
      "plan-scenes": `${nextPlan.scenes?.length || 0} مشاهد مخططة${cleanedScenePropsCount > 0 ? ` · تصفية ${cleanedScenePropsCount}` : ""}`,
      approve: nextPlan.approvalStatus === "approved" ? "معتمدة تلقائياً" : "بانتظار الاعتماد",
    }),
    itemCount: nextPlan.scenes?.length || 1,
    durationMs: Date.now() - startedAt,
  };
}

export async function runChapterDrafterNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, chapterNumber, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const preDraftAudit = auditAndCleanStoryPropsAndVfx(project);
  if (preDraftAudit.changed) {
    project = preDraftAudit.project;
  }

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const rawTargetPanelCount = Math.min(30, Math.max(4, Number(p.targetPanelCount ?? upstreamInput.targetPanelCount ?? 13)));
  const targetPanelCount = chapterNumber === 0 ? Math.min(12, Math.max(8, rawTargetPanelCount)) : rawTargetPanelCount;
  const ragSnippets =
    p.useRagContext !== false && Array.isArray(upstreamInput.ragSnippets)
      ? (upstreamInput.ragSnippets as string[])
      : undefined;
  const approvedPlan: ChapterPlan = {
    ...ch.plan,
    approvalStatus: "approved",
  };
  const prevCh = project.chapters.find((c) => c.number === chapterNumber - 1);
  const data = await postJson<{
    draftText?: string;
    text?: string;
    structuredBeats?: StructuredDraftBeat[];
    data?: { draftText?: string; structuredBeats?: StructuredDraftBeat[] };
  }>(
    "/api/studio/draft-chapter",
    {
      projectTitle: project.title,
      chapterNumber,
      chapterTitle: ch.title,
      plan: approvedPlan,
      planApproved: true,
      prevRecap: prevCh ? getActiveDraftText(prevCh).slice(0, 600) : "",
      canonFacts: (project.worldFacts || []).map((f) => f.fact),
      characters: project.characters,
      outfits: project.outfits,
      environments: project.environments,
      arcContext: (() => {
        const base = resolveChapterArcContext(project, ch);
        return {
          ...base,
          protagonistGoalAndFlaw:
            base.protagonistGoalAndFlaw?.trim() ||
            String(upstreamInput.protagonistGoalAndFlaw || "").trim(),
          worldTwist:
            base.worldTwist?.trim() ||
            String(upstreamInput.worldTwist || "").trim(),
        };
      })(),
      guardrails: resolveGuardrails(project),
      avoids: project.discovery.avoids || "",
      tone: String(p.tone || project.discovery.tone || "درامي مشحون"),
      discovery: project.discovery,
      synopsis: project.synopsis,
      narrativeToneMode: project.narrativeToneMode || "auto",
      targetPanelCount,
      providerId: textProviderId,
      modelOverride: textModel,
      ragSnippets,
    },
    signal,
  );
  const rawBeats = data.structuredBeats || data.data?.structuredBeats;
  const normalizedBeats = normalizeStructuredDraftBeats(
    rawBeats,
    project.characters,
    approvedPlan.scenes[0]?.locationName || project.environments[0]?.name || "",
  );
  const draftText = String(
    data.draftText ||
      data.data?.draftText ||
      data.text ||
      (normalizedBeats.length > 0 ? formatStructuredBeatsAsProse(normalizedBeats) : ""),
  ).trim();
  const nextRevNum = (ch.revisions?.length || 0) + 1;
  const newRev: ChapterRevision = {
    id: `rev-${chapterNumber}-${Date.now().toString(36)}`,
    revisionNumber: nextRevNum,
    sourceLabel: `مسودة عقدة #${nextRevNum}`,
    text: draftText,
    structuredBeats: normalizedBeats.length > 0 ? normalizedBeats : undefined,
    recapAfter: draftText.slice(0, 220),
    providerRunId: null,
    note: `مولّدة عبر مسار العقد (${normalizedBeats.length} نبضة مهيكلة)`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    approvalStatus: "approved",
  };
  const nextCh: ChapterEntry = {
    ...ch,
    plan: approvedPlan,
    revisions: [...(ch.revisions || []), newRev],
    activeRevisionId: newRev.id,
  };
  project = replaceChapter(project, nextCh);
  return {
    output: {
      chapterNumber,
      revisionId: newRev.id,
      textLength: draftText.length,
      structuredBeatsCount: normalizedBeats.length,
      structuredBeats: normalizedBeats,
      previewText: draftText.slice(0, 1200),
      draftText,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "gate-plan": "الخطة معتمدة",
      "draft-prose": `${normalizedBeats.length} نبضة · ${draftText.length} حرف`,
      "lock-terms": "تم حفظ المسودة المهيكلة",
    }),
    itemCount: normalizedBeats.length || nextRevNum,
    durationMs: Date.now() - startedAt,
  };
}

export async function runContinuityAuditorNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, chapterNumber, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  let ch = ensured.chapter;
  let draftText = String(upstreamInput.draftText || getActiveDraftText(ch) || "");
  const activeRev =
    ch.revisions.find((r) => r.id === ch.activeRevisionId) ||
    ch.revisions[ch.revisions.length - 1];
  let currentBeats = Array.isArray(upstreamInput.structuredBeats)
    ? (upstreamInput.structuredBeats as StructuredDraftBeat[])
    : activeRev?.structuredBeats || [];
  if (!draftText.trim()) {
    throw new Error("لا توجد مسودة نصية للفصل لإجراء تدقيق الاستمرارية.");
  }
  const baseAuditArc = resolveChapterArcContext(project, ch);
  const arcContext = {
    ...baseAuditArc,
    protagonistGoalAndFlaw:
      baseAuditArc.protagonistGoalAndFlaw?.trim() ||
      String(upstreamInput.protagonistGoalAndFlaw || "").trim(),
    worldTwist:
      baseAuditArc.worldTwist?.trim() ||
      String(upstreamInput.worldTwist || "").trim(),
  };
  const guardrails = resolveGuardrails(project);
  const localIssues = runLocalContinuityAudit(project, ch, draftText);
  const remote = await postJson<{ data?: { summary?: string; issues?: ContinuityIssue[] }; summary?: string; issues?: ContinuityIssue[] }>(
    "/api/studio/audit-continuity",
    {
      chapterNumber,
      textToAudit: draftText,
      chapterPlan: ch.plan,
      arcContext,
      guardrails,
      canonFacts: (project.worldFacts || []).map((f) => f.fact),
      characters: project.characters,
      outfits: project.outfits,
      avoids: project.discovery.avoids || "",
      providerId: textProviderId,
      modelOverride: textModel,
    },
    signal,
  );
  const remoteIssues = remote.data?.issues || remote.issues || [];
  const remoteSummary = remote.data?.summary || remote.summary || "";
  let combined = [...localIssues, ...remoteIssues];
  let appliedFixes: string[] = [];
  let fixedSummary = "";

  // Auto-fix detected issues inside the draft + structuredBeats so downstream nodes receive a clean draft
  if (combined.length > 0 && p.autoFix !== false) {
    try {
      const fixRes = await postJson<{
        data?: {
          draftText?: string;
          structuredBeats?: StructuredDraftBeat[];
          fixedSummary?: string;
          appliedFixes?: string[];
        };
      }>(
        "/api/studio/fix-continuity-issues",
        {
          chapterNumber,
          chapterTitle: ch.title,
          draftText,
          structuredBeats: currentBeats,
          issues: combined.map((iss) => ({
            severity: iss.severity,
            category: iss.category,
            explanation: iss.explanation,
            suggestion: iss.suggestion,
          })),
          chapterPlan: ch.plan,
          arcContext,
          guardrails,
          canonFacts: project.worldFacts,
          characters: project.characters.map((c) => ({
            id: c.id,
            canonicalName: c.canonicalName,
            aliases: Array.isArray(c.aliases) ? c.aliases : [],
            name: c.canonicalName,
            role: c.role,
            injuries: c.currentInjuries,
            visualFixed: c.visualFixed,
          })),
          outfits: project.outfits,
          environments: project.environments,
          providerId: textProviderId,
          modelOverride: textModel,
        },
        signal,
      );
      if (fixRes.data?.draftText?.trim()) {
        draftText = fixRes.data.draftText.trim();
        if (Array.isArray(fixRes.data.structuredBeats) && fixRes.data.structuredBeats.length > 0) {
          currentBeats = fixRes.data.structuredBeats;
        }
        appliedFixes = Array.isArray(fixRes.data.appliedFixes) ? fixRes.data.appliedFixes : [];
        fixedSummary = fixRes.data.fixedSummary || `تم إصلاح ${combined.length} ملاحظة تلقائيًا.`;
        const nextRevNum =
          ch.revisions.length > 0
            ? Math.max(...ch.revisions.map((r) => r.revisionNumber)) + 1
            : 1;
        const nowIso = new Date().toISOString();
        const fixedRev: ChapterRevision = {
          id: `rev-fix-${chapterNumber}-${Date.now().toString(36)}`,
          revisionNumber: nextRevNum,
          sourceLabel: `إصلاح استمرارية تلقائي (عقدة n8n) #${nextRevNum}`,
          text: draftText,
          structuredBeats: currentBeats.length > 0 ? currentBeats : undefined,
          recapAfter: activeRev?.recapAfter || draftText.slice(0, 220),
          providerRunId: null,
          note: appliedFixes.length > 0 ? `${fixedSummary} — (${appliedFixes.join(" · ")})` : fixedSummary,
          createdAt: nowIso,
          updatedAt: nowIso,
          approvalStatus: "approved",
        };
        ch = {
          ...ch,
          revisions: [...(ch.revisions || []), fixedRev],
          activeRevisionId: fixedRev.id,
        };
        // Re-run local checks against the patched draft & structuredBeats
        combined = runLocalContinuityAudit(project, ch, draftText);
      }
    } catch {
      // Keep original issues if auto-fix call fails transiently
    }
  }

  const nextCh: ChapterEntry = { ...ch, continuityIssues: combined };
  project = replaceChapter(project, nextCh);
  const postAudit = auditAndCleanStoryPropsAndVfx(project);
  if (postAudit.changed) {
    project = postAudit.project;
  }
  return {
    output: {
      chapterNumber,
      summary: fixedSummary || remoteSummary || `تم فحص الاستمرارية (${combined.length} ملاحظة).`,
      issuesCount: combined.length,
      issues: combined,
      appliedFixes,
      propVfxEnvAuditFixed: postAudit.report.totalIssuesFixed,
      propVfxEnvAuditSummary: postAudit.report.summaryAr,
      draftText,
      structuredBeats: currentBeats,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: combined.some((i) => i.severity === "error") ? "warning" : "done",
    subSteps: doneSteps(node.subSteps, {
      "local-audit": `${localIssues.length} فحص محلي`,
      "llm-audit": appliedFixes.length > 0 ? `تم إصلاح ${appliedFixes.length} تلقائيًا` : `${remoteIssues.length} ملاحظات درامية`,
    }),
    itemCount: appliedFixes.length || combined.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runBibleExtractorNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, chapterNumber, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const draftText = String(upstreamInput.draftText || getActiveDraftText(ch) || "");
  const localExtracted = extractBibleLocallyFromProject(project, ch.id);
  let extracted: ExtractedBiblePayload;
  try {
    const remote = await postJson<{ data?: ExtractedBiblePayload; extracted?: ExtractedBiblePayload } & ExtractedBiblePayload>(
      "/api/studio/extract-bible",
      {
        projectTitle: project.title,
        styleProfile: project.styleProfile,
        discovery: project.discovery,
        synopsis: project.synopsis,
        outline: project.outline,
        seasonArcs: project.seasonArcs,
        chapterNumber,
        chapterTitle: ch.title,
        chapterPlan: ch.plan,
        allChapterPlans: project.chapters.map((c) => c.plan),
        draftText,
        existingCharacters: project.characters,
        existingEnvironments: project.environments,
        existingPropCards: (project.propCards || []).map((pr) => pr.name),
        providerId: textProviderId,
        modelOverride: textModel,
      },
      signal,
    );
    const aiPayload = remote.data || remote.extracted || remote;
    extracted = {
      ...aiPayload,
      propCards: [
        ...(aiPayload.propCards || []),
        ...(localExtracted.propCards || []),
      ],
    };
  } catch {
    extracted = localExtracted;
  }
  let mergeDedupedProps = 0;
  let mergeDedupedVfx = 0;
  let mergeDedupedEnvs = 0;
  let mergeDedupedSubs = 0;
  if (p.mergeWithExisting !== false) {
    const mergedRes = mergeExtractedBible(project, extracted, chapterNumber);
    project = mergedRes.project;
    mergeDedupedProps = mergedRes.stats.dedupedPropsRemoved || 0;
    mergeDedupedVfx = mergedRes.stats.dedupedVfxRemoved || 0;
    mergeDedupedEnvs = mergedRes.stats.dedupedEnvironmentsRemoved || 0;
    mergeDedupedSubs = mergedRes.stats.dedupedSubLandmarksRemoved || 0;
  }
  const updatedChPreAlign = project.chapters.find((c) => c.id === ch.id) || ch;
  if (draftText.trim() || updatedChPreAlign.panels.length > 0) {
    const aligned = await alignDraftLandmarksWithProject({
      project,
      chapter: updatedChPreAlign,
      draftText,
      textProviderId,
      textModel,
      signal,
    });
    project = aligned.project;
  }
  const storyAudit = auditAndCleanStoryPropsAndVfx(project);
  if (storyAudit.changed) {
    project = storyAudit.project;
  }
  const updatedCh = project.chapters.find((c) => c.id === ch.id) || updatedChPreAlign;
  const presence = computeChapterPresenceSummary(project, updatedCh);
  const lockedCh: ChapterEntry = {
    ...updatedCh,
    referenceLock: {
      lockedAt: new Date().toISOString(),
      draftRevisionId: updatedCh.activeRevisionId,
      presentCharacterIds: presence.presentCharacterIds,
      offscreenCharacterNames: presence.offscreenCharacterNames,
      usedEnvironmentIds: presence.usedEnvironmentIds,
      extractedPropsCount: presence.requiredPropNames.length,
    },
  };
  project = replaceChapter(project, lockedCh);
  const auditReport = storyAudit.report;
  return {
    output: {
      chapterNumber,
      charactersCount: project.characters.length,
      environmentsCount: project.environments.length,
      propCardsCount: (project.propCards || []).length,
      vfxCount: (project.vfxLibrary || []).length,
      dedupedPropsRemoved: mergeDedupedProps + auditReport.duplicatePropsRemoved,
      dedupedVfxRemoved: mergeDedupedVfx + auditReport.duplicateVfxRemoved,
      dedupedEnvironmentsRemoved: mergeDedupedEnvs + auditReport.duplicateEnvironmentsRemoved,
      duplicateSubLandmarksRemoved: mergeDedupedSubs + auditReport.duplicateSubLandmarksRemoved,
      nonEnvNoiseRemoved: auditReport.nonEnvNoiseRemoved,
      remappedPanelEnvRefs: auditReport.remappedPanelEnvRefs,
      sceneLocationNamesNormalized: auditReport.sceneLocationNamesNormalized,
      reclassifiedVfxFromProps: auditReport.reclassifiedVfxFromProps,
      sceneDuplicatePropsRemoved: auditReport.sceneDuplicatePropsRemoved,
      remappedPanelPropRefs: auditReport.remappedPanelPropRefs,
      environmentsAnglesFilled: auditReport.environmentsAnglesFilled,
      detectedSceneVfxHints: auditReport.detectedSceneVfxHints,
      propVfxAuditSummary: auditReport.summaryAr,
      outfitsCount: project.outfits.length,
      presentCharacterIds: presence.presentCharacterIds,
      offscreenCharacterNames: presence.offscreenCharacterNames,
      usedEnvironmentIds: presence.usedEnvironmentIds,
      characters: project.characters.map((c) => ({
        id: c.id,
        name: c.canonicalName,
        role: c.role,
        portraitUrl: c.portraitUrl,
      })),
      environments: project.environments.map((e) => ({
        id: e.id,
        name: e.name,
        referenceUrl: e.referenceUrl,
      })),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "extract-chars": `${project.characters.length} شخصية (${presence.presentCharacterIds.length} حاضر)`,
      "extract-envs": `${project.environments.length} بيئة · ${(project.propCards || []).length} مقتنى${auditReport.totalIssuesFixed > 0 ? ` (تصفية ${auditReport.totalIssuesFixed})` : ""}`,
      "lock-cards": `استُبعد ${presence.offscreenCharacterNames.length} مذكور خارج الكادر`,
    }),
    itemCount: project.characters.length + project.environments.length + (project.propCards || []).length,
    durationMs: Date.now() - startedAt,
  };
}
