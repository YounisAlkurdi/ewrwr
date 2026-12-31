import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveChapterArcContext, validateChapterPlanAgainstArc } from "../lib/arcChapterCausality";
import type { ScrollFoldReport } from "../lib/artDirectionEngine";
import { countUnsyncedScriptEntities } from "../lib/bibleExtractor";
import { parseComicScript } from "../lib/comicScriptEngine";
import { computeChapterPresenceSummary } from "../lib/draftBeatNormalizer";
import { isPrologueChapter, sortChaptersChronologically } from "../lib/prologueEngine";
import {
  buildConsistencyFingerprintInput,
  compilePanelPrompt,
  computeLineDiff,
  runLocalContinuityAudit,
  sha256Hex,
} from "../lib/promptCompiler";
import { resolveChapterReactionStickers } from "../lib/reactionStickers";
import { patchProjectEntity } from "../lib/storeSync";
import type {
  ChapterEntry,
  DialogueBubble,
  ModelRun,
  PanelLayerStack,
  ReactionStickerSpec,
  StoryboardPanel,
  StudioProject,
} from "../types/studio";
import { PoseBankModal } from "./PoseBankModal";
import { WorkspaceChapterHeader, type WorkspaceStageTab } from "./workspace/WorkspaceChapterHeader";
import { WorkspaceChaptersSidebar } from "./workspace/WorkspaceChaptersSidebar";
import { WorkspaceDraftStage } from "./workspace/WorkspaceDraftStage";
import type { WorkspaceDragState } from "./workspace/WorkspacePanelComposer";
import { WorkspacePlanStage } from "./workspace/WorkspacePlanStage";
import { WorkspaceStoryboardStage } from "./workspace/WorkspaceStoryboardStage";
import { useWorkspaceChapterActions } from "./workspace/useWorkspaceChapterActions";
import { useWorkspaceNarrativeActions } from "./workspace/useWorkspaceNarrativeActions";
import { useWorkspacePanelActions } from "./workspace/useWorkspacePanelActions";

interface WorkspaceViewProps {
  project: StudioProject;
  uiMode?: "quick" | "advanced";
  onChangeUiMode?: (mode: "quick" | "advanced") => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onAddRun: (run: ModelRun) => void;
  onOpenProviders: () => void;
  onOpenAutomation?: () => void;
  onOpenReader?: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type AdapterTab = "text" | "comfy" | "openai";

export function WorkspaceView({
  project,
  uiMode = "quick",
  onChangeUiMode,
  onUpdateProject,
  onAddRun,
  onOpenProviders,
  onOpenAutomation,
  onOpenReader,
  onNotify,
}: WorkspaceViewProps) {
  const isQuickMode = uiMode === "quick";
  const [selectedChapterId, setSelectedChapterId] = useState(
    project.chapters[0]?.id || "",
  );
  const [stageTab, setStageTab] = useState<WorkspaceStageTab>("script");
  const [showCastAndEnvsDrawer, setShowCastAndEnvsDrawer] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [scrollFoldReport, setScrollFoldReport] = useState<ScrollFoldReport | null>(null);
  const [generatingPortraitCharId, setGeneratingPortraitCharId] = useState<string | null>(null);
  const [generatingEnvRefId, setGeneratingEnvRefId] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<{ current: number; total: number } | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const clientAbortRef = useRef<AbortController | null>(null);
  const activeProviderId = project.selectedTextProviderId || "gemini-server";
  const activeTextModel = project.selectedTextModel || "gemini-helium";
  const activeImageProviderId = project.selectedImageProviderId || "gemini-image";
  const activeImageModel = project.selectedImageModel || "";
  const [showDiff, setShowDiff] = useState(false);
  const [diffBaseId, setDiffBaseId] = useState<string>("");
  const [selectedPanelId, setSelectedPanelId] = useState<string>("");
  const [adapterTab, setAdapterTab] = useState<AdapterTab>("text");
  const [newChapterTitle, setNewChapterTitle] = useState("");
  const [targetPanelCount, setTargetPanelCount] = useState(13);
  const [appendPanelsMode, setAppendPanelsMode] = useState(false);
  const [useHybridBatchRender, setUseHybridBatchRender] = useState(true);
  const [newBubbleText, setNewBubbleText] = useState("");
  const [newBubbleSpeaker, setNewBubbleSpeaker] = useState("");
  const [newBubbleKind, setNewBubbleKind] = useState<DialogueBubble["kind"]>("speech");
  const [newSceneTitle, setNewSceneTitle] = useState("");
  const [newSceneLocation, setNewSceneLocation] = useState("");
  const [newSceneConflict, setNewSceneConflict] = useState("");
  const [newSceneClock, setNewSceneClock] = useState("");
  const [newSceneEntry, setNewSceneEntry] = useState("");
  const [newSceneProps, setNewSceneProps] = useState("");
  const [showScriptPreview, setShowScriptPreview] = useState(false);
  const [inkMode, setInkMode] = useState(false);
  const [inkColor, setInkColor] = useState("#0b0f19");
  const [inspectingPanelId, setInspectingPanelId] = useState<string | null>(null);
  const [detectingSurfacesPanelId, setDetectingSurfacesPanelId] = useState<string | null>(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [selectedBubbleId, setSelectedBubbleId] = useState<string | null>(null);
  const [selectedReactionId, setSelectedReactionId] = useState<string | null>(null);
  const [auditingBubbles, setAuditingBubbles] = useState(false);
  const [panelNaturalDims, setPanelNaturalDims] = useState<
    Record<string, { w: number; h: number }>
  >({});
  const [showPoseBank, setShowPoseBank] = useState(false);
  const [editorMode, setEditorMode] = useState<"direct" | "compositor">("direct");
  const [lockHash, setLockHash] = useState("");
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<WorkspaceDragState | null>(null);
  const chapterPatchTimerRef = useRef<number | null>(null);
  const dragUpdateRef = useRef<{
    updateBubble: (panelId: string, bubbleId: string, patch: Partial<DialogueBubble>) => void;
    updateScreenOverlay: (
      panelId: string,
      overlayId: string,
      patch: Partial<NonNullable<StoryboardPanel["screenOverlays"]>[number]>,
    ) => void;
    updateReactionSticker: (
      panelId: string,
      reactionId: string,
      patch: Partial<ReactionStickerSpec>,
    ) => void;
  } | null>(null);

  useEffect(() => {
    const onWinPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const stage = stageRef.current;
      const fns = dragUpdateRef.current;
      if (!drag || !stage || !fns) return;
      if (e.pointerType === "mouse" && e.buttons === 0) {
        dragRef.current = null;
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (drag.targetKind === "reaction" && drag.reactionId) {
        const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
        const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
        fns.updateReactionSticker(drag.panelId, drag.reactionId, {
          xPercent: Math.max(2, Math.min(86, Math.round(drag.origX + dxPct))),
          yPercent: Math.max(2, Math.min(88, Math.round(drag.origY + dyPct))),
        });
        return;
      }
      if (drag.targetKind === "overlay" && drag.overlayId) {
        const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
        const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
        fns.updateScreenOverlay(drag.panelId, drag.overlayId, {
          xPercent: Math.max(1, Math.min(82, Math.round(drag.origX + dxPct))),
          yPercent: Math.max(1, Math.min(90, Math.round(drag.origY + dyPct))),
        });
        return;
      }
      if (drag.mode === "tail") {
        const tx = Math.max(
          4,
          Math.min(96, Math.round(((e.clientX - rect.left) / rect.width) * 100)),
        );
        const ty = Math.max(
          4,
          Math.min(96, Math.round(((e.clientY - rect.top) / rect.height) * 100)),
        );
        fns.updateBubble(drag.panelId, drag.bubbleId, {
          tailTargetX: tx,
          tailTargetY: ty,
          userMoved: true,
          autoPlacedSource: "manual",
        });
        return;
      }
      const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
      const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
      fns.updateBubble(drag.panelId, drag.bubbleId, {
        xPercent: Math.max(1, Math.min(82, Math.round(drag.origX + dxPct))),
        yPercent: Math.max(1, Math.min(90, Math.round(drag.origY + dyPct))),
        userMoved: true,
        autoPlacedSource: "manual",
      });
    };
    const onWinPointerEnd = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onWinPointerMove);
    window.addEventListener("pointerup", onWinPointerEnd);
    window.addEventListener("pointercancel", onWinPointerEnd);
    window.addEventListener("blur", onWinPointerEnd);
    return () => {
      window.removeEventListener("pointermove", onWinPointerMove);
      window.removeEventListener("pointerup", onWinPointerEnd);
      window.removeEventListener("pointercancel", onWinPointerEnd);
      window.removeEventListener("blur", onWinPointerEnd);
    };
  }, []);

  useEffect(() => {
    dragRef.current = null;
    setSelectedBubbleId(null);
    setSelectedOverlayId(null);
    setSelectedReactionId(null);
  }, [selectedPanelId, selectedChapterId]);

  useEffect(() => {
    return () => {
      if (chapterPatchTimerRef.current !== null) {
        window.clearTimeout(chapterPatchTimerRef.current);
      }
    };
  }, []);

  const scheduleChapterPatch = (
    projId: string,
    chapId: string,
    patch: Record<string, unknown>,
  ) => {
    if (chapterPatchTimerRef.current !== null) {
      window.clearTimeout(chapterPatchTimerRef.current);
    }
    chapterPatchTimerRef.current = window.setTimeout(() => {
      chapterPatchTimerRef.current = null;
      void patchProjectEntity({
        projectId: projId,
        kind: "chapter",
        chapterId: chapId,
        patch,
        keepalive: true,
      });
    }, 450);
  };

  const sortedChapters = useMemo(
    () => sortChaptersChronologically(project.chapters),
    [project.chapters],
  );
  const hasPrologue = useMemo(
    () => project.chapters.some(isPrologueChapter),
    [project.chapters],
  );

  const chapter =
    sortedChapters.find((c) => c.id === selectedChapterId) ||
    sortedChapters[0];

  const activeRevision = chapter?.revisions.find(
    (r) => r.id === chapter.activeRevisionId,
  );

  const selectedPanel =
    chapter?.panels.find((p) => p.id === selectedPanelId) ||
    chapter?.panels[0] ||
    null;

  const chapterArcContext = useMemo(() => {
    if (!chapter) return null;
    return resolveChapterArcContext(project, chapter);
  }, [project, chapter]);

  const planCausalityReport = useMemo(() => {
    if (!chapter) return { isAligned: true, issues: [], missingBeatProps: [] };
    return validateChapterPlanAgainstArc(project, chapter);
  }, [project, chapter]);

  const localIssues = useMemo(() => {
    if (!chapter) return [];
    const text = activeRevision?.text || chapter.plan.objective || "";
    return runLocalContinuityAudit(project, chapter, text);
  }, [project, chapter, activeRevision]);

  const allIssues = useMemo(() => {
    if (!chapter) return [];
    const aiIssues = chapter.continuityIssues.filter((i) => i.source === "ai");
    return [...localIssues, ...aiIssues];
  }, [localIssues, chapter]);

  const affectedDownstream = useMemo(() => {
    if (!chapter || !chapter.editedAfterCanon) return [];
    return project.chapters.filter((c) => c.number > chapter.number);
  }, [chapter, project.chapters]);

  const compiledPrompt = useMemo(() => {
    if (!selectedPanel) return null;
    return compilePanelPrompt(project, selectedPanel, chapter);
  }, [project, selectedPanel, chapter]);

  useEffect(() => {
    if (!selectedPanel) {
      setLockHash("");
      return;
    }
    let active = true;
    void sha256Hex(buildConsistencyFingerprintInput(project, selectedPanel)).then((h) => {
      if (active) setLockHash(h.slice(0, 16));
    });
    return () => {
      active = false;
    };
  }, [project, selectedPanel]);

  const diffTokens = useMemo(() => {
    if (!chapter || !activeRevision || !showDiff) return [];
    const baseRev =
      chapter.revisions.find((r) => r.id === diffBaseId) ||
      chapter.revisions.find((r) => r.id !== activeRevision.id);
    if (!baseRev) return [];
    return computeLineDiff(baseRev.text, activeRevision.text);
  }, [chapter, activeRevision, showDiff, diffBaseId]);

  const parsedScript = useMemo(() => {
    return parseComicScript(activeRevision?.text || "");
  }, [activeRevision?.text]);

  const unsyncedBible = useMemo(
    () => countUnsyncedScriptEntities(project),
    [project],
  );

  const chapterPresence = useMemo(
    () => (chapter ? computeChapterPresenceSummary(project, chapter) : null),
    [project, chapter],
  );

  const chapterHasDraft = Boolean(
    chapter && chapter.revisions.some((r) => Boolean(r.text?.trim() || r.structuredBeats?.length)),
  );

  const chapterCharacters = useMemo(() => {
    if (!chapter || !chapterPresence) return project.characters;
    if (chapterPresence.presentCharacterIds.length > 0) {
      const idSet = new Set(chapterPresence.presentCharacterIds);
      return project.characters.filter((c) => idSet.has(c.id));
    }
    return chapterHasDraft ? [] : project.characters;
  }, [chapter, chapterPresence, chapterHasDraft, project.characters]);

  const chapterEnvironments = useMemo(() => {
    if (!chapter) return project.environments;
    if (chapterPresence && chapterPresence.usedEnvironmentIds.length > 0) {
      const envSet = new Set(chapterPresence.usedEnvironmentIds);
      return project.environments.filter((e) => envSet.has(e.id));
    }
    const boundSet = new Set<string>();
    for (const pan of chapter.panels) {
      if (pan.environmentId) boundSet.add(pan.environmentId);
    }
    for (const sc of chapter.plan.scenes) {
      if (!sc.locationName) continue;
      const match = project.environments.find(
        (e) =>
          e.name.trim() === sc.locationName.trim() ||
          e.name.includes(sc.locationName.trim()) ||
          sc.locationName.includes(e.name.trim()),
      );
      if (match) boundSet.add(match.id);
    }
    return boundSet.size > 0
      ? project.environments.filter((e) => boundSet.has(e.id))
      : project.environments;
  }, [chapter, chapterPresence, project.environments]);

  const chapterAutoReactions = useMemo(
    () => (chapter ? resolveChapterReactionStickers(chapter.panels, project) : []),
    [chapter, project],
  );

  const prevChapter = chapter
    ? project.chapters.find((c) => c.number === chapter.number - 1)
    : undefined;
  const prevRecap =
    prevChapter?.revisions.find((r) => r.id === prevChapter.activeRevisionId)?.recapAfter ||
    (chapter && isPrologueChapter(chapter)
      ? "هذا فصل تمهيدي قصير (برولوج) يمهّد لأحداث الفصل 1 دون حرق المفاجآت."
      : "هذا أول فصل في القصة.");

  const updateChapter = (updater: (ch: ChapterEntry) => ChapterEntry) => {
    if (!chapter) return;
    onUpdateProject((prev) => ({
      ...prev,
      chapters: prev.chapters.map((c) => (c.id === chapter.id ? updater(c) : c)),
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
  };

  const resolvePanelNaturalRatio = (p: StoryboardPanel): number | null => {
    const dims =
      p.naturalWidth && p.naturalHeight
        ? { w: p.naturalWidth, h: p.naturalHeight }
        : panelNaturalDims[p.id];
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return dims.w / dims.h;
  };

  const getEffectivePanelReactions = (panel: StoryboardPanel): ReactionStickerSpec[] => {
    if (Array.isArray(panel.reactionStickers)) return panel.reactionStickers;
    if (!chapter) return [];
    const idx = chapter.panels.findIndex((x) => x.id === panel.id);
    return idx >= 0 ? chapterAutoReactions[idx] || [] : [];
  };

  const narrativeActions = useWorkspaceNarrativeActions({
    project,
    chapter,
    activeRevision,
    prevChapter,
    prevRecap,
    allIssues,
    activeProviderId,
    activeTextModel,
    targetPanelCount,
    clientAbortRef,
    setStageTab,
    setBusyAction,
    setActiveRunId,
    onUpdateProject,
    updateChapter,
    onAddRun,
    onNotify,
  });

  const chapterActions = useWorkspaceChapterActions({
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
  });

  const panelActions = useWorkspacePanelActions({
    project,
    chapter,
    selectedPanel,
    chapterHasDraft,
    chapterCharacters,
    chapterEnvironments,
    activeImageProviderId,
    activeImageModel,
    adapterTab,
    useHybridBatchRender,
    newBubbleText,
    newBubbleSpeaker,
    newBubbleKind,
    setBusyAction,
    setGeneratingPortraitCharId,
    setGeneratingEnvRefId,
    setBatchStatus,
    setInspectingPanelId,
    setDetectingSurfacesPanelId,
    setAuditingBubbles,
    setSelectedPanelId,
    setSelectedBubbleId,
    setNewBubbleText,
    setNewBubbleSpeaker,
    onUpdateProject,
    updateChapter,
    onNotify,
  });

  dragUpdateRef.current = {
    updateBubble: panelActions.updateBubble,
    updateScreenOverlay: panelActions.updateScreenOverlay,
    updateReactionSticker: panelActions.updateReactionSticker,
  };

  if (!chapter) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center text-muted">
        لا توجد فصول في هذا المشروع بعد.
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 md:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <WorkspaceChaptersSidebar
        sortedChapters={sortedChapters}
        activeChapterId={chapter.id}
        hasPrologue={hasPrologue}
        targetPanelCount={targetPanelCount}
        newChapterTitle={newChapterTitle}
        onChangeNewChapterTitle={setNewChapterTitle}
        onSelectChapter={(ch) => {
          setSelectedChapterId(ch.id);
          setSelectedPanelId(ch.panels[0]?.id || "");
        }}
        onSetTargetPanelCount={setTargetPanelCount}
        onAddPrologue={chapterActions.handleAddPrologue}
        onAddChapter={chapterActions.handleAddChapter}
      />

      <div className="lg:col-span-9 space-y-6">
        <WorkspaceChapterHeader
          project={project}
          chapter={chapter}
          stageTab={stageTab}
          isQuickMode={isQuickMode}
          busyAction={busyAction}
          generatingPortraitCharId={generatingPortraitCharId}
          generatingEnvRefId={generatingEnvRefId}
          activeProviderId={activeProviderId}
          activeTextModel={activeTextModel}
          activeImageProviderId={activeImageProviderId}
          activeImageModel={activeImageModel}
          chapterHasDraft={chapterHasDraft}
          chapterPresence={chapterPresence}
          chapterCharacters={chapterCharacters}
          chapterEnvironments={chapterEnvironments}
          affectedDownstream={affectedDownstream}
          showCastAndEnvsDrawer={showCastAndEnvsDrawer}
          onToggleCastAndEnvsDrawer={() => setShowCastAndEnvsDrawer((v) => !v)}
          onChangeStageTab={setStageTab}
          onChangeUiMode={onChangeUiMode}
          onChangeNarrativeTone={(nextMode) => {
            onUpdateProject((prev) => ({
              ...prev,
              narrativeToneMode: nextMode,
              updatedAt: new Date().toISOString().slice(0, 10),
            }));
          }}
          onCancelActiveRun={chapterActions.handleCancelActiveRun}
          onGenerateAllMissingPortraits={panelActions.handleGenerateAllMissingPortraits}
          onGenerateAllMissingEnvs={panelActions.handleGenerateAllMissingEnvs}
          onGenerateCharacterPortrait={(charId) => {
            void panelActions.handleGenerateCharacterPortrait(charId);
          }}
          onGenerateEnvRef={(envId) => {
            void panelActions.handleGenerateEnvRef(envId);
          }}
          onQuickProduceChapter={chapterActions.handleQuickProduceChapter}
          onOpenProviders={onOpenProviders}
          onOpenAutomation={onOpenAutomation}
        />

        {stageTab === "script" && (
          <div className="space-y-6">
            <WorkspacePlanStage
              project={project}
              chapter={chapter}
              targetPanelCount={targetPanelCount}
              busyAction={busyAction}
              chapterArcContext={chapterArcContext}
              planCausalityReport={planCausalityReport}
              newSceneTitle={newSceneTitle}
              newSceneLocation={newSceneLocation}
              newSceneClock={newSceneClock}
              newSceneConflict={newSceneConflict}
              newSceneEntry={newSceneEntry}
              newSceneProps={newSceneProps}
              onChangeTargetPanelCount={setTargetPanelCount}
              onChangeNewSceneTitle={setNewSceneTitle}
              onChangeNewSceneLocation={setNewSceneLocation}
              onChangeNewSceneClock={setNewSceneClock}
              onChangeNewSceneConflict={setNewSceneConflict}
              onChangeNewSceneEntry={setNewSceneEntry}
              onChangeNewSceneProps={setNewSceneProps}
              onGeneratePlan={narrativeActions.handleGeneratePlan}
              onExtractAndLinkSideLandmarks={chapterActions.handleExtractAndLinkSideLandmarks}
              onAddManualScene={chapterActions.handleAddManualScene}
              onUpdateChapter={updateChapter}
              onScheduleChapterPatch={scheduleChapterPatch}
              embedded
              defaultCollapsed={chapter.plan.approvalStatus === "approved" && chapterHasDraft}
              onGoToDraft={() => {
                document.getElementById("ws-draft-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              onNotify={onNotify}
            />

            <WorkspaceDraftStage
              project={project}
              chapter={chapter}
              activeRevision={activeRevision}
              isQuickMode={isQuickMode}
              targetPanelCount={targetPanelCount}
              busyAction={busyAction}
              showDiff={showDiff}
              diffBaseId={diffBaseId}
              diffTokens={diffTokens}
              showScriptPreview={showScriptPreview}
              parsedScript={parsedScript}
              unsyncedBibleTotal={unsyncedBible.total}
              allIssues={allIssues}
              onChangeTargetPanelCount={setTargetPanelCount}
              onChangeShowDiff={setShowDiff}
              onChangeDiffBaseId={setDiffBaseId}
              onToggleScriptPreview={() => setShowScriptPreview((v) => !v)}
              onDraftChapter={narrativeActions.handleDraftChapter}
              onSyncBibleFromChapter={() => {
                void narrativeActions.handleSyncBibleFromChapter("ai");
              }}
              onAiAudit={narrativeActions.handleAiAudit}
              onAutoFixContinuityIssues={narrativeActions.handleAutoFixContinuityIssues}
              onApproveCanonSnapshot={chapterActions.handleApproveCanonSnapshot}
              onGenerateStoryboard={chapterActions.handleGenerateStoryboard}
              onUpdateProject={onUpdateProject}
              onUpdateChapter={updateChapter}
              onScheduleChapterPatch={scheduleChapterPatch}
              onSelectPanelId={setSelectedPanelId}
              onBackToPlan={() => {
                document.getElementById("ws-plan-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              onNextToStoryboard={() => setStageTab("storyboard")}
              onNotify={onNotify}
            />
          </div>
        )}

        {stageTab === "storyboard" && (
          <WorkspaceStoryboardStage
            project={project}
            chapter={chapter}
            selectedPanel={selectedPanel}
            compiledPrompt={compiledPrompt}
            isQuickMode={isQuickMode}
            targetPanelCount={targetPanelCount}
            appendPanelsMode={appendPanelsMode}
            useHybridBatchRender={useHybridBatchRender}
            busyAction={busyAction}
            batchStatus={batchStatus}
            scrollFoldReport={scrollFoldReport}
            inspectingPanelId={inspectingPanelId}
            detectingSurfacesPanelId={detectingSurfacesPanelId}
            generatingPortraitCharId={generatingPortraitCharId}
            generatingEnvRefId={generatingEnvRefId}
            auditingBubbles={auditingBubbles}
            editorMode={editorMode}
            inkMode={inkMode}
            inkColor={inkColor}
            adapterTab={adapterTab}
            lockHash={lockHash}
            selectedOverlayId={selectedOverlayId}
            selectedBubbleId={selectedBubbleId}
            selectedReactionId={selectedReactionId}
            newBubbleKind={newBubbleKind}
            newBubbleSpeaker={newBubbleSpeaker}
            newBubbleText={newBubbleText}
            stageRef={stageRef}
            dragRef={dragRef}
            resolvePanelNaturalRatio={resolvePanelNaturalRatio}
            getEffectivePanelReactions={getEffectivePanelReactions}
            onNaturalDimensions={(panelId, w, h) =>
              setPanelNaturalDims((prev) => {
                const cur = prev[panelId];
                if (cur && cur.w === w && cur.h === h) return prev;
                return { ...prev, [panelId]: { w, h } };
              })
            }
            onChangeTargetPanelCount={setTargetPanelCount}
            onChangeAppendPanelsMode={setAppendPanelsMode}
            onChangeUseHybridBatchRender={setUseHybridBatchRender}
            onTrimPanelsToTarget={chapterActions.handleTrimPanelsToTarget}
            onAutoBindChapterPanels={chapterActions.handleAutoBindChapterPanels}
            onGeneratePanelStrip={panelActions.handleGeneratePanelStrip}
            onBatchGenerateChapterPanels={panelActions.handleBatchGenerateChapterPanels}
            onAddManualPanel={chapterActions.handleAddManualPanel}
            onGenerateStoryboard={chapterActions.handleGenerateStoryboard}
            onGenerateChapterCover={chapterActions.handleGenerateChapterCover}
            onRunArtDirectionAndRhythm={chapterActions.handleRunArtDirectionAndRhythm}
            onSelectPanelId={setSelectedPanelId}
            onChangeEditorMode={setEditorMode}
            onToggleInkMode={() => setInkMode((v) => !v)}
            onChangeInkColor={setInkColor}
            onOpenPoseBank={() => setShowPoseBank(true)}
            onChangeAdapterTab={setAdapterTab}
            onSelectOverlayId={setSelectedOverlayId}
            onSelectBubbleId={setSelectedBubbleId}
            onSelectReactionId={setSelectedReactionId}
            onChangeNewBubbleKind={setNewBubbleKind}
            onChangeNewBubbleSpeaker={setNewBubbleSpeaker}
            onChangeNewBubbleText={setNewBubbleText}
            onUpdateProject={onUpdateProject}
            onUpdateChapter={updateChapter}
            onScheduleChapterPatch={scheduleChapterPatch}
            onDetectSurfaces={(p) => {
              void panelActions.handleDetectSurfaces(p);
            }}
            onUpscaleSelectedPanel={(pid) => {
              void panelActions.handleUpscaleSelectedPanel(pid);
            }}
            onRequestImagePreview={(pid) => {
              void panelActions.handleRequestImagePreview(pid);
            }}
            onRegenerateWithQcFix={panelActions.handleRegenerateWithQcFix}
            onRunPanelVisualQc={(p) => {
              if (!p.imageUrl) {
                onNotify("ولّد صورة للوحة أولًا قبل تشغيل الفحص البصري.", true);
                return;
              }
              void panelActions.runPanelVisualQc(p, project, chapter, p.imageUrl, true);
            }}
            onSendPanelToBridge={(p) => {
              void panelActions.handleSendPanelToGeminiBridge(p);
            }}
            onDownloadPanelKitZip={(p) => {
              void panelActions.handleDownloadPanelKitZip(p);
            }}
            onUploadPanelImage={panelActions.handleUploadPanelImage}
            onQuickAddSfx={panelActions.handleQuickAddSfx}
            onSplitSelectedPanel={panelActions.handleSplitSelectedPanel}
            onGenerateCharacterPortrait={(cid) => {
              void panelActions.handleGenerateCharacterPortrait(cid);
            }}
            onGenerateEnvRef={(eid) => {
              void panelActions.handleGenerateEnvRef(eid);
            }}
            onSmartPlaceCurrentPanel={panelActions.handleSmartPlaceCurrentPanel}
            onBatchAuditChapterBubbles={panelActions.handleBatchAuditChapterBubbles}
            onUpdateBubble={panelActions.updateBubble}
            onDeleteBubble={panelActions.deleteBubble}
            onAddBubble={panelActions.handleAddBubble}
            onAddNameplateBubble={panelActions.handleAddNameplateBubble}
            onUpdateReactionSticker={panelActions.updateReactionSticker}
            onDeleteReactionSticker={panelActions.deleteReactionSticker}
            onCopyText={chapterActions.handleCopyText}
            onBackToDraft={() => setStageTab("script")}
            onOpenReader={onOpenReader}
            onNotify={onNotify}
          />
        )}
      </div>

      <PoseBankModal
        open={showPoseBank}
        onClose={() => setShowPoseBank(false)}
        project={project}
        chapterId={chapter?.id}
        onUpdateProject={onUpdateProject}
        onPickPose={(poseUrl, characterId, labelAr) => {
          if (!selectedPanel) return;
          const prevStack: PanelLayerStack = selectedPanel.layerStack || {
            backgroundUrl: selectedPanel.imageUrl,
            characters: [],
            overlays: [],
            updatedAt: new Date().toISOString(),
          };
          const nextStack: PanelLayerStack = {
            ...prevStack,
            characters: [
              ...prevStack.characters,
              {
                id: `lchar-${Date.now()}`,
                characterId,
                imageUrl: poseUrl,
                label: labelAr,
                x: 50,
                y: 58,
                scale: 0.72,
                flipX: false,
                shadowOpacity: 0.35,
                zIndex: prevStack.characters.length + 1,
              },
            ],
            updatedAt: new Date().toISOString(),
          };
          updateChapter((ch) => ({
            ...ch,
            panels: ch.panels.map((p) =>
              p.id === selectedPanel.id ? { ...p, layerStack: nextStack } : p,
            ),
          }));
          setEditorMode("compositor");
          onNotify(`أُدرجت الوضعية «${labelAr}» داخل محرّر الطبقات.`);
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
