import type React from "react";
import {
  normalizePlanScenesWithCausality,
  resolveChapterArcContext,
} from "../../lib/arcChapterCausality";
import {
  analyzeScrollFoldAndRhythm,
  applyAutoArtDirectionAndRhythmFix,
  mergeAiArtDirectionIntoProject,
  type AiArtDirectionPayload,
  type ScrollFoldReport,
} from "../../lib/artDirectionEngine";
import {
  buildCharactersLlmContext,
  buildEnvironmentsLlmContext,
  buildOutfitsLlmContext,
} from "../../lib/bibleContext";
import {
  enrichEnvironmentDetailsLocally,
  extractBibleLocallyFromProject,
  mergeExtractedBible,
  syncProjectBible,
} from "../../lib/bibleExtractor";
import {
  autoBindPanelsToChapterBible,
  compileCoverPrompt,
  resolveImageAdapter,
} from "../../lib/chapterAutoBinder";
import { resolveGuardrails } from "../../lib/contentGuardrails";
import {
  formatStructuredBeatsAsProse,
  normalizeStructuredDraftBeats,
} from "../../lib/draftBeatNormalizer";
import { retrieveApprovedContext } from "../../lib/knowledgeRag";
import {
  buildPrologueChapterEntry,
  formatChapterLabel,
  isPrologueChapter,
  sortChaptersChronologically,
} from "../../lib/prologueEngine";
import { extractDynamicSceneAssetsFromText } from "../../lib/smartAutomationRouter";
import { notifyServerRevision, patchProjectEntity } from "../../lib/storeSync";
import { shouldPromoteSubLandmarkToLocation } from "../../lib/styleContract";
import type {
  ChapterEntry,
  ChapterRevision,
  ModelRun,
  StoryboardPanel,
  StudioProject,
  SubLandmarkRef,
} from "../../types/studio";

export interface RawServerStoryboardPanel {
  sceneIndex: number;
  shotType: string;
  cameraAngle: string;
  blockingAxis: string;
  action: string;
  priorState: string;
  resultingState: string;
  lighting: string;
  colorMood: string;
  environmentId: string;
  characterIds: string[];
  handsOnlyCharacterNames?: string[];
  offscreenCharacterNames?: string[];
  outfitId?: string;
  outfitNotes: string;
  exclusions: string;
  englishVisualPrompt: string;
  environmentAngle?: StoryboardPanel["environmentAngle"];
  poseDirective?: string;
  handAndPropAction?: string;
  activePropName?: string;
  graspType?: StoryboardPanel["graspType"];
  timelineMode?: StoryboardPanel["timelineMode"];
  screenOverlays?: {
    template?: "chat" | "call" | "notification" | "document" | "map" | "clock" | "cctv";
    title?: string;
    bodyAr?: string;
    timestampText?: string;
  }[];
  backgroundExtras?: StoryboardPanel["backgroundExtras"];
  outfitWearCondition?: StoryboardPanel["outfitWearCondition"];
  scientificPrinciple?: string;
  bubbles: { kind: string; speaker: string; text: string }[];
}

function mapServerPanelsToStoryboard(
  rawList: RawServerStoryboardPanel[],
  projContext: StudioProject,
  targetCount: number,
  orderOffset = 0,
): StoryboardPanel[] {
  const baseTs = Date.now();
  return rawList.slice(0, targetCount).map((p, idx) => {
    const handsOnlyIds = Array.isArray(p.handsOnlyCharacterNames)
      ? p.handsOnlyCharacterNames
          .map(
            (nm) =>
              projContext.characters.find(
                (c) =>
                  c.canonicalName.toLowerCase() === nm.trim().toLowerCase() ||
                  c.canonicalName.toLowerCase().includes(nm.trim().toLowerCase()),
              )?.id,
          )
          .filter((id): id is string => Boolean(id))
      : undefined;
    const matchedProp = (projContext.propCards || []).find(
      (pr) => p.activePropName && pr.name.toLowerCase().includes(p.activePropName.trim().toLowerCase()),
    );
    return {
      id: `pan-${baseTs}-${idx}`,
      sceneIndex: p.sceneIndex || 1,
      orderIndex: orderOffset + idx + 1,
      shotType: p.shotType,
      cameraAngle: p.cameraAngle,
      blockingAxis: p.blockingAxis,
      action: p.action,
      priorState: p.priorState,
      resultingState: p.resultingState,
      lighting: p.lighting,
      colorMood: p.colorMood,
      environmentId: p.environmentId || projContext.environments[0]?.id || "",
      characterIds: Array.isArray(p.characterIds) ? p.characterIds : [],
      handsOnlyCharacterIds: handsOnlyIds && handsOnlyIds.length > 0 ? handsOnlyIds : undefined,
      offscreenCharacterNames: Array.isArray(p.offscreenCharacterNames)
        ? p.offscreenCharacterNames.map((n) => n.trim()).filter(Boolean)
        : undefined,
      outfitId: p.outfitId || undefined,
      outfitNotes: p.outfitNotes || "",
      exclusions: p.exclusions || "",
      englishVisualPrompt: p.englishVisualPrompt || "",
      environmentAngle: p.environmentAngle || "auto",
      poseDirective: p.poseDirective || undefined,
      handAndPropAction: p.handAndPropAction || undefined,
      activePropId: matchedProp?.id,
      graspType: p.graspType || matchedProp?.defaultGrasp,
      timelineMode: p.timelineMode || "present",
      screenOverlays:
        Array.isArray(p.screenOverlays) && p.screenOverlays.length > 0
          ? p.screenOverlays.slice(0, 2).map((ov, oIdx) => ({
              id: `ov-${baseTs}-${idx}-${oIdx}`,
              template: ov.template || "chat",
              title: ov.title || undefined,
              bodyAr: ov.bodyAr || "",
              timestampText: ov.timestampText || undefined,
              xPercent: 56,
              yPercent: 12 + oIdx * 28,
              widthPercent: 34,
              theme: "dark" as const,
            }))
          : undefined,
      backgroundExtras: p.backgroundExtras || undefined,
      outfitWearCondition: p.outfitWearCondition || undefined,
      scientificPrinciple: p.scientificPrinciple || undefined,
      imageUrl: null,
      panelFormat: "vertical" as const,
      gutterAfter: "normal" as const,
      seed: Math.floor(Math.random() * 900000) + 100000,
      modelUsed: "بانتظار الرسم / الرفع اليدوي",
      workflowVersion: "wf-storyboard-v2.0-no-ghost",
      approvalStatus: "pending" as const,
      bubbles: Array.isArray(p.bubbles)
        ? p.bubbles.map((b, bi) => ({
            id: `bub-${baseTs}-${idx}-${bi}`,
            kind:
              b.kind === "thought" || b.kind === "narration" || b.kind === "sfx"
                ? b.kind
                : "speech",
            speaker: b.speaker || "",
            text: b.text || "",
            xPercent: 8 + (bi % 2) * 38,
            yPercent: 10 + bi * 22,
            widthPercent: 44,
          }))
        : [],
    };
  });
}

export interface UseWorkspaceChapterActionsParams {
  project: StudioProject;
  chapter: ChapterEntry | undefined;
  activeRevision: ChapterRevision | undefined;
  prevRecap: string;
  activeProviderId: string;
  activeTextModel: string;
  activeImageProviderId: string;
  activeImageModel: string;
  targetPanelCount: number;
  appendPanelsMode: boolean;
  activeRunId: string | null;
  newChapterTitle: string;
  newSceneTitle: string;
  newSceneLocation: string;
  newSceneConflict: string;
  newSceneClock: string;
  newSceneEntry: string;
  newSceneProps: string;
  clientAbortRef: React.MutableRefObject<AbortController | null>;
  setSelectedChapterId: (id: string) => void;
  setSelectedPanelId: (id: string) => void;
  setStageTab: (tab: "script" | "storyboard") => void;
  setTargetPanelCount: (count: number) => void;
  setNewChapterTitle: (v: string) => void;
  setNewSceneTitle: (v: string) => void;
  setNewSceneLocation: (v: string) => void;
  setNewSceneConflict: (v: string) => void;
  setNewSceneClock: (v: string) => void;
  setNewSceneEntry: (v: string) => void;
  setNewSceneProps: (v: string) => void;
  setBusyAction: (action: string | null) => void;
  setActiveRunId: (id: string | null) => void;
  setScrollFoldReport: (report: ScrollFoldReport | null) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  updateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onAddRun: (run: ModelRun) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function useWorkspaceChapterActions({
  project,
  chapter,
  activeRevision,
  prevRecap,
  activeProviderId,
  activeTextModel,
  activeImageProviderId,
  activeImageModel,
  targetPanelCount,
  appendPanelsMode,
  activeRunId,
  newChapterTitle,
  newSceneTitle,
  newSceneLocation,
  newSceneConflict,
  newSceneClock,
  newSceneEntry,
  newSceneProps,
  clientAbortRef,
  setSelectedChapterId,
  setSelectedPanelId,
  setStageTab,
  setTargetPanelCount,
  setNewChapterTitle,
  setNewSceneTitle,
  setNewSceneLocation,
  setNewSceneConflict,
  setNewSceneClock,
  setNewSceneEntry,
  setNewSceneProps,
  setBusyAction,
  setActiveRunId,
  setScrollFoldReport,
  onUpdateProject,
  updateChapter,
  onAddRun,
  onNotify,
}: UseWorkspaceChapterActionsParams) {
  const handleAddChapter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChapterTitle.trim()) return;
    const nextNum =
      project.chapters.length > 0
        ? Math.max(...project.chapters.map((c) => c.number)) + 1
        : 1;
    const newCh: ChapterEntry = {
      id: `ch-${Date.now()}`,
      number: nextNum,
      title: newChapterTitle.trim(),
      arcName: "القوس الأول",
      standardSize: "webtoon-long-800x1600",
      status: "planning",
      editedAfterCanon: false,
      plan: {
        version: 1,
        objective: "",
        arcFunction: "تصاعد درامي",
        closingHook: "",
        allowedReveals: [],
        continuityRequirements: [],
        scenes: [],
        approvalStatus: "pending",
        updatedAt: new Date().toISOString(),
      },
      revisions: [],
      activeRevisionId: null,
      panels: [],
      latestSnapshot: null,
      continuityIssues: [],
    };
    onUpdateProject((prev) => ({
      ...prev,
      chapters: [...prev.chapters, newCh],
    }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "chapter",
      chapterId: newCh.id,
      patch: newCh as unknown as Record<string, unknown>,
      upsert: true,
      keepalive: true,
    });
    setSelectedChapterId(newCh.id);
    setStageTab("script");
    setNewChapterTitle("");
    onNotify(`أُنشئ الفصل ${nextNum}: ${newCh.title}.`);
  };

  const handleAddPrologue = () => {
    const existing = project.chapters.find(isPrologueChapter);
    if (existing) {
      setSelectedChapterId(existing.id);
      setSelectedPanelId(existing.panels[0]?.id || "");
      setStageTab("script");
      setTargetPanelCount(
        existing.panels.length >= 8 && existing.panels.length <= 12
          ? existing.panels.length
          : 10,
      );
      onNotify("تم فتح الفصل 0 (تمهيد قصير) الموجود بالفعل.");
      return;
    }
    const prologue = buildPrologueChapterEntry(project);
    const budgetSum = prologue.plan.scenes.reduce(
      (sum, sc) => sum + (Number(sc.panelBudget) || 0),
      0,
    );
    const safePrologueCount = Math.min(12, Math.max(8, budgetSum || 10));
    onUpdateProject((prev) => ({
      ...prev,
      chapters: sortChaptersChronologically([...prev.chapters, prologue]),
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "chapter",
      chapterId: prologue.id,
      patch: prologue as unknown as Record<string, unknown>,
      upsert: true,
      keepalive: true,
    });
    setSelectedChapterId(prologue.id);
    setSelectedPanelId("");
    setStageTab("script");
    setTargetPanelCount(safePrologueCount);
    onNotify(
      `أُنشئ ${formatChapterLabel(prologue)} (${safePrologueCount} لوحات مقترحة) تمهيدًا مباشرًا للفصل 1.`,
    );
  };

  const handleCancelActiveRun = async () => {
    if (!chapter) return;
    const rid = activeRunId;
    clientAbortRef.current?.abort();
    if (rid) {
      try {
        await fetch(`/api/runs/${encodeURIComponent(rid)}/cancel`, { method: "POST" });
      } catch {
        // ignore cancel ping failure
      }
      onAddRun({
        id: rid,
        stage: "إلغاء مهمة",
        chapterLabel: `الفصل ${chapter.number}`,
        provider: activeProviderId,
        model: "-",
        promptVersion: "-",
        snapshotId: null,
        branchLabel: "cancelled",
        status: "cancelled",
        durationMs: 0,
        costDisplay: "-",
        createdAt: new Date().toLocaleString("ar-EG"),
        note: "أُلغيت المهمة بناءً على طلب الكاتب دون تغيير Canon.",
      });
    }
    setBusyAction(null);
    setActiveRunId(null);
    onNotify("تم إلغاء المهمة الجارية — لم يُعدّل أي فصل معتمد.");
  };

  const handleGenerateStoryboard = async () => {
    if (!chapter) return;
    const text = activeRevision?.text || "";
    if (!text.trim()) {
      onNotify("تحتاج إلى مسودة فصل قبل تحويلها إلى لوحات Storyboard.", true);
      return;
    }
    const runId = `run-${Date.now()}`;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    setActiveRunId(runId);
    setBusyAction("storyboard");
    const started = Date.now();
    try {
      const res = await fetch("/api/studio/generate-storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          providerId: activeProviderId,
          modelOverride: activeTextModel,
          runId,
          chapterNumber: chapter.number,
          chapterPlan: chapter.plan,
          structuredBeats: activeRevision?.structuredBeats,
          arcContext: resolveChapterArcContext(project, chapter),
          draftText: text,
          propCards: project.propCards || [],
          characters: buildCharactersLlmContext(project, chapter.number, "storyboard"),
          outfits: buildOutfitsLlmContext(project, chapter.number),
          environments: buildEnvironmentsLlmContext(project),
          motionRules: project.motionRules,
          styleProfile: project.styleProfile,
          targetPanelCount,
          enableRagForNarrative: false,
          guardrails: resolveGuardrails(project),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "فشل توليد اللوحات.", true);
        return;
      }
      const newPanels = Array.isArray(json.data.panels)
        ? mapServerPanelsToStoryboard(
            json.data.panels as RawServerStoryboardPanel[],
            project,
            targetPanelCount,
            appendPanelsMode ? chapter.panels.length : 0,
          )
        : [];
      const preBoundWithPanels: StudioProject = {
        ...project,
        chapters: project.chapters.map((c) =>
          c.id === chapter.id
            ? {
                ...c,
                panels: appendPanelsMode ? [...c.panels, ...newPanels] : newPanels,
              }
            : c,
        ),
      };
      const preLocalExtracted = extractBibleLocallyFromProject(preBoundWithPanels, chapter.id);
      const preMergedProj = mergeExtractedBible(preBoundWithPanels, preLocalExtracted, chapter.number).project;
      const preTargetCh = preMergedProj.chapters.find((c) => c.id === chapter.id) || chapter;
      const preBound = autoBindPanelsToChapterBible(
        preMergedProj,
        chapter.number,
        preTargetCh.plan,
        preTargetCh.panels,
      );
      onUpdateProject((prev) => {
        const withPanels: StudioProject = {
          ...prev,
          chapters: prev.chapters.map((c) =>
            c.id === chapter.id
              ? {
                  ...c,
                  panels: appendPanelsMode ? [...c.panels, ...newPanels] : newPanels,
                }
              : c,
          ),
        };
        const localExtracted = extractBibleLocallyFromProject(withPanels, chapter.id);
        const mergedProj = mergeExtractedBible(withPanels, localExtracted, chapter.number).project;
        const targetCh = mergedProj.chapters.find((c) => c.id === chapter.id) || chapter;
        const bound = autoBindPanelsToChapterBible(
          mergedProj,
          chapter.number,
          targetCh.plan,
          targetCh.panels,
        );
        return {
          ...mergedProj,
          chapters: mergedProj.chapters.map((c) =>
            c.id === chapter.id ? { ...c, panels: bound.panels } : c,
          ),
        };
      });
      void patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: chapter.id,
        patch: { panels: preBound.panels },
        keepalive: true,
      });
      if (newPanels[0]) setSelectedPanelId(newPanels[0].id);
      setStageTab("storyboard");
      onAddRun({
        id: `run-${Date.now()}`,
        stage: "توليد Storyboard",
        chapterLabel: `الفصل ${chapter.number}`,
        provider: json.provider || "gemini-server",
        model: json.model || "gemini-helium",
        promptVersion: json.promptVersion || "storyboard-v1.4",
        snapshotId: chapter.latestSnapshot?.id || null,
        branchLabel: "storyboard",
        status: "completed",
        durationMs: json.durationMs || Date.now() - started,
        costDisplay: "غير متاحة من المزود",
        createdAt: new Date().toLocaleString("ar-EG"),
        note: `أُضيفت ${newPanels.length} لوحات مع ربط الشخصيات وأزياء الفصل ومراجعها تلقائيًا.`,
      });
      onNotify(
        `أُنشئت مواصفات ${newPanels.length} لوحة للفصل ${chapter.number}${
          preBound.strippedGhostCount > 0 ? ` (استُبعد ${preBound.strippedGhostCount} ظهور شبحي خارج الكادر)` : ""
        } — اضغط «رسم كل اللوحات المعلقة» لرسم الصور.`,
      );
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر الاتصال بالخادم.", true);
    } finally {
      setBusyAction(null);
      setActiveRunId(null);
    }
  };

  const handleAutoBindChapterPanels = () => {
    if (!chapter) return;
    if (chapter.panels.length === 0) {
      onNotify("لا توجد لوحات في هذا الفصل لربطها بعد.", true);
      return;
    }
    const result = autoBindPanelsToChapterBible(
      project,
      chapter.number,
      chapter.plan,
      chapter.panels,
    );
    updateChapter((ch) => ({ ...ch, panels: result.panels }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "chapter",
      chapterId: chapter.id,
      patch: { panels: result.panels },
      keepalive: true,
    });
    onNotify(
      `تم تحديث ربط الفصل ${chapter.number} على ${result.panels.length} لوحات${
        result.strippedGhostCount > 0 ? ` واستبعاد ${result.strippedGhostCount} اسم شبحي خارج الكادر` : ""
      }.`,
    );
  };

  const handleTrimPanelsToTarget = () => {
    if (!chapter || chapter.panels.length <= targetPanelCount) return;
    const cleaned = chapter.panels.filter(
      (p, i) => !(i === 0 && !p.imageUrl && /^لوحة\s*\d+$/.test((p.action || "").trim())),
    );
    const baseList = cleaned.length >= targetPanelCount ? cleaned : chapter.panels;
    const trimmed = baseList.slice(0, targetPanelCount).map((p, idx) => ({
      ...p,
      orderIndex: idx + 1,
    }));
    updateChapter((ch) => ({ ...ch, panels: trimmed }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "chapter",
      chapterId: chapter.id,
      patch: { panels: trimmed },
      keepalive: true,
    });
    if (trimmed[0]) setSelectedPanelId(trimmed[0].id);
    onNotify(`تم تقليص لوحات الفصل ${chapter.number} إلى ${trimmed.length} لوحة بنجاح.`);
  };

  const handleRunArtDirectionAndRhythm = async () => {
    if (!chapter) return;
    setBusyAction("art-direction");
    try {
      let workingProject = project;
      let workingChapter = chapter;
      let usedAi = false;

      if ((workingChapter.plan?.scenes?.length || 0) > 0) {
        try {
          const activeDraft =
            workingChapter.revisions.find((r) => r.id === workingChapter.activeRevisionId)?.text ||
            workingChapter.revisions[workingChapter.revisions.length - 1]?.text ||
            "";
          const res = await fetch("/api/studio/art-direct-chapter", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              scenes: workingChapter.plan.scenes.map((sc, idx) => ({
                sceneIndex: idx + 1,
                title: sc.title,
                locationName: sc.locationName,
                timeOfDay: sc.timeOfDay,
                conflict: sc.conflict,
                sideLandmarkNotes: sc.sideLandmarkNotes || "",
              })),
              characters: workingProject.characters.map((c) => c.canonicalName),
              draftText: activeDraft.slice(0, 4000),
            }),
          });
          if (res.ok) {
            const payload = (await res.json()) as AiArtDirectionPayload;
            const merged = mergeAiArtDirectionIntoProject(workingProject, workingChapter, payload);
            workingProject = merged.project;
            workingChapter = merged.chapter;
            usedAi = true;
          }
        } catch {
          // Graceful fallback to local deterministic art-direction engine
        }
      }

      const applied = applyAutoArtDirectionAndRhythmFix(workingProject, workingChapter, {
        applySfx: true,
        applyLayoutVariety: true,
        applyWearLedger: true,
        applyVfx: true,
      });
      const report = analyzeScrollFoldAndRhythm(applied.chapter);
      setScrollFoldReport(report);

      onUpdateProject(() => applied.project);
      void patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: applied.chapter.id,
        patch: {
          plan: applied.chapter.plan,
          panels: applied.chapter.panels,
          colorScriptEnabled: applied.chapter.colorScriptEnabled,
        },
        keepalive: true,
      });

      const sourceLabel = usedAi ? "بالذكاء الاصطناعي + التحقق المحلي" : "بالمحرك المحلي";
      onNotify(
        `اكتمل الإخراج الفني وإصلاح الإيقاع (${sourceLabel}) — النتيجة ${report.score}/100 · +${applied.addedSfxCount} SFX · +${applied.addedVfxCount} VFX · ${applied.adjustedLayoutsCount} تخطيط.`,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateChapterCover = async () => {
    if (!chapter) return;
    setBusyAction("chapter-cover");
    try {
      const coverSpec = compileCoverPrompt(project, chapter);
      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter: resolveImageAdapter(activeImageProviderId),
          modelOverride: activeImageModel || undefined,
          prompt: coverSpec.prompt,
          negativePrompt: coverSpec.negativePrompt,
          size: coverSpec.size,
          aspectRatio: coverSpec.aspectRatio,
          characterReferences: coverSpec.characterReferences,
          environmentReference: coverSpec.environmentReference,
          guardrails: resolveGuardrails(project),
          persistTarget: {
            projectId: project.id,
            kind: "chapter-cover",
            entityId: chapter.id,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "تعذّر توليد غلاف الفصل — تحقق من مزود الصور في الإعدادات.", true);
        return;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      const nextUrl = String(json.imageUrl);
      updateChapter((ch) => ({ ...ch, coverImageUrl: nextUrl, coverUpdatedAt: nowIso }));
      if (!json.persisted) {
        void patchProjectEntity({
          projectId: project.id,
          kind: "chapter",
          chapterId: chapter.id,
          patch: { coverImageUrl: nextUrl, coverUpdatedAt: nowIso },
          keepalive: true,
        });
      }
      onNotify(`تم توليد وحفظ غلاف الفصل ${chapter.number} (2:3) بنجاح.`);
    } catch {
      onNotify("تعذّر الاتصال بخادم الصور لتوليد غلاف الفصل.", true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickProduceChapter = async () => {
    if (!chapter) return;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    setBusyAction("quick-produce");
    try {
      let workingProject = project;
      let workingChapter = chapter;

      if (workingChapter.plan.scenes.length === 0) {
        const planRunId = `run-plan-${Date.now()}`;
        setActiveRunId(planRunId);
        const ragSnippets = workingProject.enableRagForNarrative
          ? retrieveApprovedContext(
              workingProject.knowledgeLibrary,
              `${workingProject.discovery.primaryGenre} ${workingProject.discovery.tone} ${workingChapter.title} ${workingChapter.plan.objective} ${workingProject.discovery.worldTwist} cold open pacing cliffhanger`,
              6,
              "text",
            )
          : [];
        const planArcCtx = resolveChapterArcContext(workingProject, workingChapter);
        const resPlan = await fetch("/api/studio/generate-chapter-plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({
            providerId: activeProviderId,
            modelOverride: activeTextModel,
            runId: planRunId,
            ragSnippets,
            enableRagForNarrative: Boolean(workingProject.enableRagForNarrative),
            guardrails: resolveGuardrails(workingProject),
            projectTitle: workingProject.title,
            chapterNumber: workingChapter.number,
            chapterTitle: workingChapter.title,
            goalHint: workingChapter.plan.objective,
            arcContext: planArcCtx,
            prevRecap,
            canonFacts: workingProject.worldFacts.filter(
              (f) => f.status === "locked" || f.status === "approved",
            ),
            characters: buildCharactersLlmContext(workingProject, workingChapter.number, "plan"),
            outfits: buildOutfitsLlmContext(workingProject, workingChapter.number),
            environments: buildEnvironmentsLlmContext(workingProject),
            avoids: workingProject.discovery.avoids,
            targetPanelCount,
          }),
        });
        const planJson = await resPlan.json();
        if (!resPlan.ok) {
          onNotify(planJson.error || "فشل توليد خطة الفصل في المسار السريع.", true);
          return;
        }
        const d = planJson.data;
        const approvedPlan: ChapterEntry["plan"] = {
          version: workingChapter.plan.version + 1,
          objective: d.objective || workingChapter.plan.objective,
          arcFunction: d.arcFunction || workingChapter.plan.arcFunction,
          closingHook: d.closingHook || workingChapter.plan.closingHook,
          allowedReveals:
            Array.isArray(d.allowedReveals) && d.allowedReveals.length > 0
              ? d.allowedReveals
              : workingChapter.plan.allowedReveals,
          continuityRequirements:
            Array.isArray(d.continuityRequirements) && d.continuityRequirements.length > 0
              ? d.continuityRequirements
              : workingChapter.plan.continuityRequirements,
          scenes:
            Array.isArray(d.scenes) && d.scenes.length > 0
              ? normalizePlanScenesWithCausality(d.scenes, planArcCtx)
              : workingChapter.plan.scenes,
          approvalStatus: "approved",
          updatedAt: new Date().toISOString(),
        };
        workingChapter = { ...workingChapter, plan: approvedPlan };
        workingProject = {
          ...workingProject,
          chapters: workingProject.chapters.map((c) =>
            c.id === workingChapter.id ? workingChapter : c,
          ),
        };
        const localPlanBible = extractBibleLocallyFromProject(workingProject, workingChapter.id);
        workingProject = mergeExtractedBible(
          workingProject,
          localPlanBible,
          workingChapter.number,
        ).project;
        onUpdateProject(() => workingProject);
        void patchProjectEntity({
          projectId: workingProject.id,
          kind: "chapter",
          chapterId: workingChapter.id,
          patch: { plan: approvedPlan },
          keepalive: true,
        });
      } else if (workingChapter.plan.approvalStatus !== "approved") {
        const nextApprovedPlan = {
          ...workingChapter.plan,
          approvalStatus: "approved" as const,
          updatedAt: new Date().toISOString(),
        };
        workingChapter = {
          ...workingChapter,
          plan: nextApprovedPlan,
        };
        workingProject = {
          ...workingProject,
          chapters: workingProject.chapters.map((c) =>
            c.id === workingChapter.id ? workingChapter : c,
          ),
        };
        onUpdateProject(() => workingProject);
        void patchProjectEntity({
          projectId: workingProject.id,
          kind: "chapter",
          chapterId: workingChapter.id,
          patch: { plan: nextApprovedPlan },
          keepalive: true,
        });
      }

      let draftText =
        workingChapter.revisions.find((r) => r.id === workingChapter.activeRevisionId)?.text || "";
      if (!draftText.trim()) {
        const draftRunId = `run-draft-${Date.now()}`;
        setActiveRunId(draftRunId);
        const ragSnippets = workingProject.enableRagForNarrative
          ? retrieveApprovedContext(
              workingProject.knowledgeLibrary,
              `${workingProject.discovery.primaryGenre} ${workingProject.discovery.tone} ${workingChapter.title} ${workingChapter.plan.objective} dialogue monologue voice subtext`,
              6,
              "text",
            )
          : [];
        const resDraft = await fetch("/api/studio/draft-chapter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({
            providerId: activeProviderId,
            modelOverride: activeTextModel,
            runId: draftRunId,
            ragSnippets,
            enableRagForNarrative: Boolean(workingProject.enableRagForNarrative),
            guardrails: resolveGuardrails(workingProject),
            projectTitle: workingProject.title,
            chapterNumber: workingChapter.number,
            chapterTitle: workingChapter.title,
            tone: workingProject.discovery.tone,
            discovery: workingProject.discovery,
            synopsis: workingProject.synopsis,
            narrativeToneMode: workingProject.narrativeToneMode || "auto",
            plan: workingChapter.plan,
            planApproved: true,
            arcContext: resolveChapterArcContext(workingProject, workingChapter),
            prevRecap,
            canonFacts: workingProject.worldFacts.filter(
              (f) => f.status === "locked" || f.status === "approved",
            ),
            characters: buildCharactersLlmContext(workingProject, workingChapter.number, "draft"),
            outfits: buildOutfitsLlmContext(workingProject, workingChapter.number),
            environments: buildEnvironmentsLlmContext(workingProject),
            avoids: workingProject.discovery.avoids,
            targetPanelCount,
          }),
        });
        const draftJson = await resDraft.json();
        if (!resDraft.ok) {
          onNotify(draftJson.error || "فشل صياغة المسودة في المسار السريع.", true);
          return;
        }
        const normalizedQpBeats = normalizeStructuredDraftBeats(
          draftJson.data.structuredBeats,
          workingProject.characters,
          workingChapter.plan.scenes[0]?.locationName || workingProject.environments[0]?.name || "",
        );
        const revNumber =
          workingChapter.revisions.length > 0
            ? Math.max(...workingChapter.revisions.map((r) => r.revisionNumber)) + 1
            : 1;
        const revNow = new Date().toISOString();
        const newRev: ChapterRevision = {
          id: `rev-${Date.now()}`,
          revisionNumber: revNumber,
          text:
            draftJson.data.draftText ||
            (normalizedQpBeats.length > 0 ? formatStructuredBeatsAsProse(normalizedQpBeats) : ""),
          structuredBeats: normalizedQpBeats.length > 0 ? normalizedQpBeats : undefined,
          recapAfter: draftJson.data.recapAfterChapter || "",
          createdAt: revNow,
          updatedAt: revNow,
          sourceLabel: `مسار سريع (${draftJson.provider || activeProviderId})`,
          providerRunId: draftRunId,
          approvalStatus: "pending",
          ragCitations: ragSnippets.map((r) => ({
            workId: r.workId,
            title: r.title,
            licenseName: r.licenseName,
          })),
          note: `مولدة تلقائيًا بالمسار السريع (${normalizedQpBeats.length} نبضة).`,
        };
        draftText = newRev.text;
        workingChapter = {
          ...workingChapter,
          status: workingChapter.status === "canon" ? "canon" : "review",
          revisions: [...workingChapter.revisions, newRev],
          activeRevisionId: newRev.id,
        };
        workingProject = {
          ...workingProject,
          chapters: workingProject.chapters.map((c) =>
            c.id === workingChapter.id ? workingChapter : c,
          ),
        };
        onUpdateProject(() => workingProject);
        void patchProjectEntity({
          projectId: workingProject.id,
          kind: "chapter",
          chapterId: workingChapter.id,
          patch: {
            status: workingChapter.status,
            revisions: workingChapter.revisions,
            activeRevisionId: workingChapter.activeRevisionId,
          },
          keepalive: true,
        });
      }

      const syncRunId = `run-bible-${Date.now()}`;
      setActiveRunId(syncRunId);
      const synced = await syncProjectBible({
        project: workingProject,
        targetChapter: workingChapter,
        mode: "ai",
        runId: syncRunId,
        signal: abort.signal,
      });
      workingProject = mergeExtractedBible(
        workingProject,
        synced.payload,
        workingChapter.number,
      ).project;
      onUpdateProject(() => workingProject);

      const sbRunId = `run-sb-${Date.now()}`;
      setActiveRunId(sbRunId);
      const resSb = await fetch("/api/studio/generate-storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          providerId: activeProviderId,
          modelOverride: activeTextModel,
          runId: sbRunId,
          chapterNumber: workingChapter.number,
          chapterPlan: workingChapter.plan,
          structuredBeats: workingChapter.revisions.find(
            (r) => r.id === workingChapter.activeRevisionId,
          )?.structuredBeats,
          arcContext: resolveChapterArcContext(workingProject, workingChapter),
          draftText,
          propCards: workingProject.propCards || [],
          characters: buildCharactersLlmContext(workingProject, workingChapter.number, "storyboard"),
          outfits: buildOutfitsLlmContext(workingProject, workingChapter.number),
          environments: buildEnvironmentsLlmContext(workingProject),
          motionRules: workingProject.motionRules,
          styleProfile: workingProject.styleProfile,
          targetPanelCount,
          enableRagForNarrative: false,
          guardrails: resolveGuardrails(workingProject),
        }),
      });
      const sbJson = await resSb.json();
      if (!resSb.ok) {
        onNotify(sbJson.error || "فشل توليد اللوحات في المسار السريع.", true);
        return;
      }
      const generatedPanels = Array.isArray(sbJson.data.panels)
        ? mapServerPanelsToStoryboard(
            sbJson.data.panels as RawServerStoryboardPanel[],
            workingProject,
            targetPanelCount,
            0,
          )
        : [];
      const finalBound = autoBindPanelsToChapterBible(
        workingProject,
        workingChapter.number,
        workingChapter.plan,
        generatedPanels,
      );
      onUpdateProject(() => ({
        ...workingProject,
        chapters: workingProject.chapters.map((c) =>
          c.id === workingChapter.id ? { ...c, panels: finalBound.panels } : c,
        ),
        updatedAt: new Date().toISOString().slice(0, 10),
      }));
      void patchProjectEntity({
        projectId: workingProject.id,
        kind: "chapter",
        chapterId: workingChapter.id,
        patch: { panels: finalBound.panels },
        keepalive: true,
      });
      if (finalBound.panels[0]) setSelectedPanelId(finalBound.panels[0].id);
      setStageTab("storyboard");
      onNotify(
        `اكتمل إعداد ${finalBound.panels.length} لوحة نصية مربوطة بالشخصيات والمواقع — اضغط «رسم كل اللوحات المعلقة» لرسم الصور.`,
      );
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر إكمال المسار السريع.", true);
    } finally {
      setBusyAction(null);
      setActiveRunId(null);
    }
  };

  const handleAddManualPanel = () => {
    if (!chapter) return;
    const nextOrder = chapter.panels.length + 1;
    const panel: StoryboardPanel = {
      id: `pan-${Date.now()}`,
      sceneIndex: 1,
      orderIndex: nextOrder,
      shotType: "لقطة متوسطة (MS)",
      cameraAngle: "مستوى العين",
      blockingAxis: "ثابت — يسار إلى يمين",
      action: "صف الفعل المرئي الواحد داخل اللوحة هنا.",
      priorState: "حالة البداية",
      resultingState: "حالة النهاية",
      lighting: "إضاءة متوازنة طبيعية",
      colorMood: "هادئ ودرامي",
      environmentId: project.environments[0]?.id || "",
      characterIds: project.characters[0] ? [project.characters[0].id] : [],
      outfitNotes: project.outfits[0]?.label || "",
      exclusions: "text, speech bubble, watermark",
      englishVisualPrompt: "Medium shot, dramatic natural lighting, clean comic ink linework, no text.",
      imageUrl: null,
      panelFormat: "vertical",
      gutterAfter: "normal",
      seed: Math.floor(Math.random() * 900000) + 100000,
      modelUsed: "لوحة يدوية بانتظار الرسم",
      workflowVersion: "manual-v1",
      approvalStatus: "pending",
      bubbles: [],
    };
    updateChapter((ch) => ({
      ...ch,
      panels: [...ch.panels, panel],
    }));
    setSelectedPanelId(panel.id);
    onNotify(`أُضيفت اللوحة اليدوية رقم ${nextOrder}.`);
  };

  const handleAddManualScene = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapter || !newSceneTitle.trim()) return;
    const parsedProps = newSceneProps
      .split(/[،,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const nextPlan: ChapterEntry["plan"] = {
      ...chapter.plan,
      scenes: [
        ...chapter.plan.scenes,
        {
          id: `sc-${Date.now()}`,
          title: newSceneTitle.trim(),
          locationName: newSceneLocation.trim() || project.environments[0]?.name || "موقع غير محدد",
          timeOfDay: "ليل",
          ...(newSceneClock.trim() ? { clockTime: newSceneClock.trim() } : {}),
          ...(newSceneEntry.trim() ? { entryTransition: newSceneEntry.trim() } : {}),
          ...(parsedProps.length > 0 ? { requiredProps: parsedProps } : {}),
          charactersInScene: project.characters[0] ? [project.characters[0].canonicalName] : [],
          conflict: newSceneConflict.trim() || "تعارض درامي قيد التفصيل",
          outcomeShift: "يتغير وضع الشخصية أو معرفتها بنهاية المشهد",
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    updateChapter((ch) => ({
      ...ch,
      plan: nextPlan,
    }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "chapter",
      chapterId: chapter.id,
      patch: { plan: nextPlan },
      keepalive: true,
    });
    setNewSceneTitle("");
    setNewSceneLocation("");
    setNewSceneConflict("");
    setNewSceneClock("");
    setNewSceneEntry("");
    setNewSceneProps("");
    onNotify("أُضيف مشهد يدوي إلى خطة الفصل.");
  };

  const handleExtractAndLinkSideLandmarks = async () => {
    if (!chapter) return;
    const scenes = chapter.plan.scenes || [];
    const draftText =
      activeRevision?.text ||
      activeRevision?.structuredBeats
        ?.map((b) => `${b.locationName} ${b.foreground} ${b.midground} ${b.background} ${b.activeHandAndProp}`)
        .join("\n") ||
      "";
    if (scenes.length === 0 && !draftText.trim()) {
      onNotify("أضف مشاهد أو مسودة فصل أولاً لاستخراج المعالم الجانبية.", true);
      return;
    }
    setBusyAction("extract-landmarks");
    try {
      type ExtractedLandmark = {
        name: string;
        category: "side-landmark" | "physical-barrier" | "vehicle" | "prop" | "light-source";
        parentLocationName?: string;
        sceneNumbers?: number[];
        descriptionAr?: string;
        englishDesc?: string;
        plotRoleAr?: string;
      };
      let discovered: ExtractedLandmark[] = [];
      let usedAi = false;

      try {
        const res = await fetch("/api/studio/extract-landmarks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            existingLocations: project.environments.map((e) => e.name),
            scenes: scenes.map((s, idx) => ({
              sceneNumber: idx + 1,
              title: s.title,
              locationName: s.locationName,
              entryTransition: s.entryTransition || "",
              conflict: s.conflict,
              requiredProps: s.requiredProps || [],
              sideLandmarkNotes: s.sideLandmarkNotes || "",
            })),
            draftText,
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { landmarks?: ExtractedLandmark[] };
          if (Array.isArray(json.landmarks) && json.landmarks.length > 0) {
            discovered = json.landmarks;
            usedAi = true;
          }
        }
      } catch {
        // Fallback to local pattern extraction below
      }

      if (discovered.length === 0) {
        const localSeen = new Set<string>();
        scenes.forEach((sc, idx) => {
          const blob = `${sc.title} ${sc.entryTransition || ""} ${sc.conflict} ${sc.sideLandmarkNotes || ""} ${(sc.requiredProps || []).join(" ")}`;
          for (const asset of extractDynamicSceneAssetsFromText(blob)) {
            if (localSeen.has(asset.name)) continue;
            localSeen.add(asset.name);
            discovered.push({
              name: asset.name,
              category: asset.category,
              parentLocationName: sc.locationName,
              sceneNumbers: [idx + 1],
              descriptionAr: asset.descriptionAr,
              englishDesc: asset.englishDesc,
            });
          }
        });
        if (draftText.trim()) {
          for (const asset of extractDynamicSceneAssetsFromText(draftText)) {
            if (localSeen.has(asset.name)) continue;
            localSeen.add(asset.name);
            discovered.push({
              name: asset.name,
              category: asset.category,
              parentLocationName: project.environments[0]?.name || "",
              sceneNumbers: scenes.length > 0 ? [1] : [],
              descriptionAr: asset.descriptionAr,
              englishDesc: asset.englishDesc,
            });
          }
        }
      }

      if (discovered.length === 0) {
        onNotify("لم تُرصد معالم جانبية جديدة غير مسجلة في مشاهد هذا الفصل.");
        return;
      }

      const defaultEnv = project.environments[0];
      if (!defaultEnv) {
        onNotify("أضف موقعاً رئيسياً واحداً على الأقل في الموسوعة لربط المعالم الجانبية به.", true);
        return;
      }

      const nextEnvs = project.environments.map((e) => ({
        ...e,
        subLandmarks: [...(e.subLandmarks || [])],
      }));
      const sceneLinks = new Map<number, Set<string>>();
      const sceneNotes = new Map<number, Set<string>>();
      let addedCount = 0;
      let promotedCount = 0;

      for (const lm of discovered) {
        const cleanName = (lm.name || "").trim();
        if (!cleanName || cleanName.length < 2) continue;
        const parentName = (lm.parentLocationName || "").trim().toLowerCase();
        const targetEnv =
          nextEnvs.find((e) => parentName && e.name.toLowerCase().includes(parentName)) ||
          nextEnvs.find((e) => parentName && parentName.includes(e.name.toLowerCase())) ||
          nextEnvs[0];
        const promoCheck = shouldPromoteSubLandmarkToLocation(
          targetEnv.name,
          cleanName,
          lm.descriptionAr || lm.plotRoleAr,
        );

        if (promoCheck.shouldPromote) {
          const alreadyEnv = nextEnvs.find(
            (e) => e.name.trim().toLowerCase() === cleanName.toLowerCase(),
          );
          if (!alreadyEnv) {
            const promotedEnv = enrichEnvironmentDetailsLocally(
              {
                id: `env-auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                name: cleanName,
                versionTag: "v1.0",
                compassLayout: "",
                landmarks: lm.descriptionAr || lm.plotRoleAr || cleanName,
                englishLandmarks: lm.englishDesc || "",
                englishDesc: lm.englishDesc || "",
                lightingDefault: targetEnv.lightingDefault || "",
                weatherAndTime: targetEnv.weatherAndTime || "",
                materialsAndPalette: targetEnv.materialsAndPalette || "",
                stateChanges: `تمت ترقيته تلقائياً كموقع مستقل (${promoCheck.reasonAr}) من ${targetEnv.name}`,
                referenceUrl: null,
                subLandmarks: [],
              },
              project,
            );
            nextEnvs.push({
              ...promotedEnv,
              subLandmarks: promotedEnv.subLandmarks || [],
            });
            promotedCount += 1;
          }
          continue;
        }

        let existing = targetEnv.subLandmarks.find(
          (sl) => sl.name.trim().toLowerCase() === cleanName.toLowerCase(),
        );
        if (!existing) {
          const newSub: SubLandmarkRef = {
            id: `sublm-${targetEnv.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            name: cleanName,
            descriptionAr: lm.descriptionAr || lm.plotRoleAr || cleanName,
            descriptionEn: lm.englishDesc || "",
            englishDesc: lm.englishDesc || "",
            parentEnvironmentId: targetEnv.id,
            category: lm.category || "side-landmark",
            referenceUrl: null,
            locked: true,
            isDetailRef: true,
            chapterNumbers: [chapter.number],
          };
          targetEnv.subLandmarks.push(newSub);
          existing = newSub;
          addedCount += 1;
        } else if (!existing.chapterNumbers?.includes(chapter.number)) {
          existing.chapterNumbers = [...(existing.chapterNumbers || []), chapter.number];
        }

        const explicitTargets =
          Array.isArray(lm.sceneNumbers) && lm.sceneNumbers.length > 0 ? lm.sceneNumbers : [];
        const matchedTargets =
          explicitTargets.length > 0
            ? explicitTargets
            : scenes
                .map((sc, sIdx) => ({
                  sIdx: sIdx + 1,
                  hay: `${sc.locationName || ""} ${sc.title || ""} ${sc.conflict || ""} ${(sc.requiredProps || []).join(" ")}`.toLowerCase(),
                }))
                .filter((x) => existing.name && x.hay.includes(existing.name.toLowerCase()))
                .map((x) => x.sIdx);
        for (const sn of matchedTargets) {
          const idx = Math.max(0, Math.min(scenes.length - 1, Math.round(sn) - 1));
          if (!sceneLinks.has(idx)) sceneLinks.set(idx, new Set());
          sceneLinks.get(idx)!.add(existing.id);
          if (!sceneNotes.has(idx)) sceneNotes.set(idx, new Set());
          sceneNotes.get(idx)!.add(existing.name);
        }
      }

      const nextScenes = scenes.map((sc, idx) => {
        const addIds = Array.from(sceneLinks.get(idx) || []);
        const addNames = Array.from(sceneNotes.get(idx) || []);
        if (addIds.length === 0) return sc;
        const mergedIds = Array.from(new Set([...(sc.sideLandmarkIds || []), ...addIds]));
        const existingNotes = (sc.sideLandmarkNotes || "")
          .split(/[،,;]+/)
          .map((x) => x.trim())
          .filter(Boolean);
        const mergedNotes = Array.from(new Set([...existingNotes, ...addNames])).join("، ");
        return {
          ...sc,
          sideLandmarkIds: mergedIds,
          sideLandmarkNotes: mergedNotes,
        };
      });

      const nextPlan: ChapterEntry["plan"] = {
        ...chapter.plan,
        scenes: nextScenes,
        updatedAt: new Date().toISOString(),
      };

      onUpdateProject((prev) => ({
        ...prev,
        environments: nextEnvs,
        chapters: prev.chapters.map((c) => (c.id === chapter.id ? { ...c, plan: nextPlan } : c)),
      }));
      void patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: chapter.id,
        patch: { plan: nextPlan },
        keepalive: true,
      });

      onNotify(
        `تم ربط ${discovered.length} معلم (${addedCount} فرعي جديد${promotedCount > 0 ? ` · تمت ترقية ${promotedCount} كموقع مستقل` : ""}${usedAi ? " · تحليل ذكي" : " · رصد محلي"}) — جاهزة لتجميع وقص المراجع.`,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveCanonSnapshot = () => {
    if (!chapter || !activeRevision) return;
    const snapId = `snap-ch${chapter.number}-v${activeRevision.revisionNumber}`;
    const nextRevs = chapter.revisions.map((r) =>
      r.id === activeRevision.id
        ? { ...r, approvalStatus: "approved" as const, updatedAt: new Date().toISOString() }
        : r,
    );
    const nextSnap = {
      id: snapId,
      chapterId: chapter.id,
      revisionId: activeRevision.id,
      createdAt: new Date().toISOString(),
      factIdsLocked: project.worldFacts
        .filter((f) => f.status === "locked")
        .map((f) => f.id),
      characterVersions: project.characters.map((c) => ({
        id: c.id,
        ref: c.referenceVersion,
      })),
      styleProfileId: project.styleProfile.id,
      note: `لقطة ثابتة معتمدة للنسخة ${activeRevision.revisionNumber}`,
    };
    updateChapter((ch) => ({
      ...ch,
      status: "canon",
      editedAfterCanon: false,
      revisions: nextRevs,
      latestSnapshot: nextSnap,
    }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "chapter",
      chapterId: chapter.id,
      patch: {
        status: "canon",
        editedAfterCanon: false,
        revisions: nextRevs,
        latestSnapshot: nextSnap,
      },
      keepalive: true,
    });
    onNotify(`تم اعتماد الفصل ${chapter.number} وإنشاء Snapshot ثابت (${snapId}).`);
  };

  const handleCopyText = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      onNotify("نُسخ المحتوى إلى الحافظة.");
    } catch {
      onNotify("تعذّر النسخ التلقائي — حدّد النص وانسخه يدويًا.", true);
    }
  };

  return {
    handleAddChapter,
    handleAddPrologue,
    handleCancelActiveRun,
    handleGenerateStoryboard,
    handleAutoBindChapterPanels,
    handleTrimPanelsToTarget,
    handleRunArtDirectionAndRhythm,
    handleGenerateChapterCover,
    handleQuickProduceChapter,
    handleAddManualPanel,
    handleAddManualScene,
    handleExtractAndLinkSideLandmarks,
    handleApproveCanonSnapshot,
    handleCopyText,
  };
}
