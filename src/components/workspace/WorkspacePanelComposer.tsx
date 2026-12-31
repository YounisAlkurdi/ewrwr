import type React from "react";
import {
  AlertTriangle,
  Columns2,
  Download,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  PenTool,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import { inferEntityType } from "../../lib/bibleExtractor";
import {
  BLOCKING_AXIS_OPTIONS,
  CAMERA_ANGLE_PRESETS,
  canonicalizeBlockingAxis,
} from "../../lib/cameraCraft";
import {
  detectGhostCastIssues,
  resolveEnvironmentAngleForPanel,
} from "../../lib/chapterAutoBinder";
import { resolveTurnaroundAngleLabel } from "../../lib/motionLibrary";
import { GRASP_LIST } from "../../lib/precisionEngine";
import { type compilePanelPrompt, resolveChapterSize } from "../../lib/promptCompiler";
import {
  getReactionStickerMeta,
  REACTION_STICKER_CATALOG,
} from "../../lib/reactionStickers";
import { patchProjectEntity } from "../../lib/storeSync";
import type {
  ChapterEntry,
  DialogueBubble,
  GraspArchetype,
  MangaEffectKind,
  PanelLayerStack,
  PanelQualityAuditCategory,
  ReactionStickerKind,
  ReactionStickerSpec,
  ScreenOverlaySpec,
  StoryboardPanel,
  StudioProject,
} from "../../types/studio";
import { ComicalPanelOverlay } from "../ComicalPanelOverlay";
import { LayerCompositor } from "../LayerCompositor";
import { MangaEffectsLayer, PanelInkPad } from "../MangaEffectsLayer";
import { PaperGrainOverlay } from "../PaperGrainOverlay";
import { SafeImage } from "../SafeImage";
import { SurfaceGroundingOverlay } from "../SurfaceGroundingOverlay";
import { WorkspaceBubbleControls } from "./WorkspaceBubbleControls";
import { WorkspacePromptCompilerPanel } from "./WorkspacePromptCompilerPanel";

export interface WorkspaceDragState {
  panelId: string;
  targetKind: "bubble" | "overlay" | "reaction";
  bubbleId: string;
  overlayId?: string;
  reactionId?: string;
  mode: "move" | "tail";
  startX: number;
  startY: number;
  origX: number;
  origY: number;
}

const QC_CATEGORY_AR: Record<PanelQualityAuditCategory, string> = {
  face: "الوجه",
  outfit: "اللبس والإكسسوارات",
  physics: "الفيزياء",
  landmarks: "المعالم",
  hands: "الأيدي",
  grasp: "واقعية الإمساك",
  identity: "ثبات الهوية",
  target: "تطابق الهدف",
};

type CompiledPanelPrompt = ReturnType<typeof compilePanelPrompt>;

interface WorkspacePanelComposerProps {
  project: StudioProject;
  chapter: ChapterEntry;
  selectedPanel: StoryboardPanel;
  compiledPrompt: CompiledPanelPrompt;
  isQuickMode: boolean;
  busyAction: string | null;
  inspectingPanelId: string | null;
  detectingSurfacesPanelId: string | null;
  generatingPortraitCharId: string | null;
  generatingEnvRefId: string | null;
  auditingBubbles: boolean;
  editorMode: "direct" | "compositor";
  inkMode: boolean;
  inkColor: string;
  adapterTab: "text" | "comfy" | "openai";
  lockHash: string;
  selectedOverlayId: string | null;
  selectedBubbleId: string | null;
  selectedReactionId: string | null;
  newBubbleKind: DialogueBubble["kind"];
  newBubbleSpeaker: string;
  newBubbleText: string;
  stageRef: React.RefObject<HTMLDivElement | null>;
  dragRef: React.MutableRefObject<WorkspaceDragState | null>;
  resolvePanelNaturalRatio: (p: StoryboardPanel) => number | null;
  getEffectivePanelReactions: (panel: StoryboardPanel) => ReactionStickerSpec[];
  onNaturalDimensions: (panelId: string, w: number, h: number) => void;
  onChangeEditorMode: (updater: (m: "direct" | "compositor") => "direct" | "compositor") => void;
  onToggleInkMode: () => void;
  onChangeInkColor: (color: string) => void;
  onOpenPoseBank: () => void;
  onChangeAdapterTab: (tab: "text" | "comfy" | "openai") => void;
  onSelectOverlayId: (id: string | null) => void;
  onSelectBubbleId: (id: string | null) => void;
  onSelectReactionId: (id: string | null) => void;
  onSelectPanelId: (id: string) => void;
  onChangeNewBubbleKind: (k: DialogueBubble["kind"]) => void;
  onChangeNewBubbleSpeaker: (v: string) => void;
  onChangeNewBubbleText: (v: string) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onUpdateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onDetectSurfaces: (panel: StoryboardPanel) => void;
  onUpscaleSelectedPanel: (panelId: string) => void;
  onExpandStripAfterPanel: (panelId: string) => void;
  onRequestImagePreview: (panelId: string) => void;
  onRegenerateWithQcFix: (panel: StoryboardPanel) => void;
  onRunPanelVisualQc: (panel: StoryboardPanel) => void;
  onSendPanelToBridge: (panel: StoryboardPanel) => void;
  onDownloadPanelKitZip: (panel: StoryboardPanel) => void;
  onUploadPanelImage: (panelId: string, file: File) => void;
  onQuickAddSfx: (panel: StoryboardPanel, sfxText: string) => void;
  onSplitSelectedPanel: (panel: StoryboardPanel) => void;
  onGenerateCharacterPortrait: (charId: string) => void;
  onGenerateEnvRef: (envId: string) => void;
  onSmartPlaceCurrentPanel: (panel: StoryboardPanel) => void;
  onBatchAuditChapterBubbles: () => void;
  onUpdateBubble: (panelId: string, bubbleId: string, patch: Partial<DialogueBubble>) => void;
  onDeleteBubble: (panelId: string, bubbleId: string) => void;
  onAddBubble: (e: React.FormEvent) => void;
  onAddNameplateBubble: () => void;
  onUpdateReactionSticker: (panelId: string, reactionId: string, patch: Partial<ReactionStickerSpec>) => void;
  onDeleteReactionSticker: (panelId: string, reactionId: string) => void;
  onCopyText: (content: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function WorkspacePanelComposer({
  project,
  chapter,
  selectedPanel,
  compiledPrompt,
  isQuickMode,
  busyAction,
  inspectingPanelId,
  detectingSurfacesPanelId,
  generatingPortraitCharId,
  generatingEnvRefId,
  auditingBubbles,
  editorMode,
  inkMode,
  inkColor,
  adapterTab,
  lockHash,
  selectedOverlayId,
  selectedBubbleId,
  selectedReactionId,
  newBubbleKind,
  newBubbleSpeaker,
  newBubbleText,
  stageRef,
  dragRef,
  resolvePanelNaturalRatio,
  getEffectivePanelReactions,
  onNaturalDimensions,
  onChangeEditorMode,
  onToggleInkMode,
  onChangeInkColor,
  onOpenPoseBank,
  onChangeAdapterTab,
  onSelectOverlayId,
  onSelectBubbleId,
  onSelectReactionId,
  onSelectPanelId,
  onChangeNewBubbleKind,
  onChangeNewBubbleSpeaker,
  onChangeNewBubbleText,
  onUpdateProject,
  onUpdateChapter,
  onDetectSurfaces,
  onUpscaleSelectedPanel,
  onExpandStripAfterPanel,
  onRequestImagePreview,
  onRegenerateWithQcFix,
  onRunPanelVisualQc,
  onSendPanelToBridge,
  onDownloadPanelKitZip,
  onUploadPanelImage,
  onQuickAddSfx,
  onSplitSelectedPanel,
  onGenerateCharacterPortrait,
  onGenerateEnvRef,
  onSmartPlaceCurrentPanel,
  onBatchAuditChapterBubbles,
  onUpdateBubble,
  onDeleteBubble,
  onAddBubble,
  onAddNameplateBubble,
  onUpdateReactionSticker,
  onDeleteReactionSticker,
  onCopyText,
  onNotify,
}: WorkspacePanelComposerProps) {
  const selGhosts = detectGhostCastIssues(project, selectedPanel);
  const naturalRatio = resolvePanelNaturalRatio(selectedPanel);
  const isStripSlice = Boolean(selectedPanel.modelUsed?.includes("strip"));
  const useNatural = Boolean(
    !selectedPanel.panelFormatManual && naturalRatio && (isStripSlice || naturalRatio >= 0.9),
  );
  const ratioClass =
    selectedPanel.panelFormat === "portrait"
      ? "aspect-[3/4] max-w-[460px]"
      : selectedPanel.panelFormat === "square"
        ? "aspect-square max-w-[480px]"
        : selectedPanel.panelFormat === "wide"
          ? "aspect-[16/9] w-full max-w-[780px]"
          : selectedPanel.panelFormat === "splash"
            ? "aspect-[5/12] max-w-[430px]"
            : selectedPanel.panelFormat === "tall"
              ? "aspect-[1/2] max-w-[460px]"
              : `${resolveChapterSize(chapter.standardSize).aspectClass} max-w-[460px]`;
  const stageClassName = `relative rounded-lg overflow-visible border border-line bg-subtle select-none mx-auto my-6 ${
    useNatural
      ? naturalRatio && naturalRatio >= 1.25
        ? "w-full max-w-[780px]"
        : "w-full max-w-[560px]"
      : ratioClass
  }`;

  const envForAngle = project.environments.find((ev) => ev.id === selectedPanel.environmentId);
  const activeAngle = resolveEnvironmentAngleForPanel(
    selectedPanel.shotType,
    selectedPanel.cameraAngle,
    selectedPanel.blockingAxis,
    selectedPanel.action,
    selectedPanel.environmentAngle,
  );
  const angleLabel =
    activeAngle === "reverse"
      ? "عكسية (Reverse)"
      : activeAngle === "depth"
        ? "عمق (Depth)"
        : "تأسيسية (Establishing)";
  const hasCropped = Boolean(envForAngle?.referenceAngles?.[activeAngle]);

  const orderedPanels = chapter.panels.slice().sort((a, b) => a.orderIndex - b.orderIndex);
  const pIdx = orderedPanels.findIndex((p) => p.id === selectedPanel.id);
  const prevPan = pIdx > 0 ? orderedPanels[pIdx - 1] : null;
  const nextPan = pIdx >= 0 && pIdx < orderedPanels.length - 1 ? orderedPanels[pIdx + 1] : null;
  const viewMatch = resolveTurnaroundAngleLabel(
    selectedPanel.shotType,
    selectedPanel.cameraAngle,
    selectedPanel.blockingAxis,
  );

  return (
    <div className="xl:col-span-8 space-y-5">
      <div className="bg-sheet border border-line rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-ink tabular-nums">
              اللوحة {selectedPanel.orderIndex} · {selectedPanel.shotType}
            </h3>
            <p className="text-xs text-muted font-mono-tabular mt-0.5">
              seed: {selectedPanel.seed} · {selectedPanel.workflowVersion} · {selectedPanel.modelUsed}
              {selectedPanel.adapterUsed ? ` (${selectedPanel.adapterUsed})` : ""}
              {selectedPanel.imageSha256 ? ` · sha256: ${selectedPanel.imageSha256.slice(0, 10)}…` : ""}
            </p>
            {selGhosts.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 px-2.5 py-1.5 rounded-md">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  تم رصد أسماء مذكورة خارج الكادر داخل هذه اللوحة:{" "}
                  <strong>{selGhosts.map((g) => g.charName).join("، ")}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const stripIds = new Set(selGhosts.map((g) => g.charId));
                    const stripNames = selGhosts.map((g) => g.charName);
                    onUpdateProject((prev) => ({
                      ...prev,
                      chapters: prev.chapters.map((ch) =>
                        ch.id !== chapter.id
                          ? ch
                          : {
                              ...ch,
                              panels: ch.panels.map((p) =>
                                p.id !== selectedPanel.id
                                  ? p
                                  : {
                                      ...p,
                                      characterIds: p.characterIds.filter((id) => !stripIds.has(id)),
                                      offscreenCharacterNames: Array.from(
                                        new Set([...(p.offscreenCharacterNames || []), ...stripNames]),
                                      ),
                                    },
                              ),
                            },
                      ),
                    }));
                    onNotify(`تم إبعاد ${stripNames.join("، ")} من رسم اللوحة وإبقاؤهم خارج الكادر.`);
                  }}
                  className="px-2 py-0.5 bg-amber-600 text-white rounded text-[10px] font-medium hover:bg-amber-700 cursor-pointer"
                >
                  إبعاد عن الرسم بنقرة
                </button>
              </div>
            )}
            {selectedPanel.imageUrl && typeof selectedPanel.identityLockKept === "boolean" && (
              <p
                className={`mt-1 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border ${
                  selectedPanel.identityLockKept
                    ? "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25"
                    : "text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/25"
                }`}
              >
                {selectedPanel.identityLockKept ? (
                  <>
                    <ShieldCheck className="w-3 h-3" />
                    <span className="tabular-nums">
                      مرجع بصري متصل ({selectedPanel.referenceCountUsed ?? 0} صور · {selectedPanel.referenceModeUsed || "ref"})
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" />
                    <span>
                      وصف نصي فقط — لم تُمرَّر صور مرجعية ({selectedPanel.referenceModeUsed || "text-only"})
                    </span>
                  </>
                )}
              </p>
            )}
            {selectedPanel.lastRenderError && (
              <div className="mt-1.5 flex items-center gap-2 text-[11px] bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 px-2.5 py-1.5 rounded-md">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{selectedPanel.lastRenderError}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeEditorMode((m) => (m === "direct" ? "compositor" : "direct"))}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                editorMode === "compositor"
                  ? "bg-accent text-white border-accent"
                  : "border-line-strong text-ink hover:bg-subtle"
              }`}
            >
              {editorMode === "compositor" ? "العودة للتوليد المباشر" : "محرّر الطبقات والماسك"}
            </button>
            <button
              type="button"
              onClick={onOpenPoseBank}
              className="px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
            >
              بنك الوضعيات
            </button>
            {selectedPanel.imageUrl && (
              <button
                type="button"
                disabled={detectingSurfacesPanelId === selectedPanel.id}
                onClick={() => onDetectSurfaces(selectedPanel)}
                className="px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {detectingSurfacesPanelId === selectedPanel.id ? "جارٍ الكشف..." : "ضبط الساعة/الشاشة"}
              </button>
            )}
            {selectedPanel.imageUrl && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => onUpscaleSelectedPanel(selectedPanel.id)}
                title="رفع الدقة والحدّة إلى عرض ويب تون قياسي 800px"
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {busyAction === "upscale-panel" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                )}
                <span>رفع دقة 800px</span>
              </button>
            )}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => onExpandStripAfterPanel(selectedPanel.id)}
              title="إضافة لوحتي رد فعل متتاليتين بعد هذه اللوحة ورسمهما معاً بطلب واحد"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-emerald-600/50 bg-emerald-500/10 text-ink rounded-md hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "strip-3x" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Columns2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              <span>توسيع +2 لقطة ورسمها</span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => onRequestImagePreview(selectedPanel.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "image-preview" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>توليد دقيق</span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => onSendPanelToBridge(selectedPanel)}
              title="إرسال اللوحة والمراجع والسكربت إلى جسر المتصفح الشامل (أي موقع AI)"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "bridge-panel" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Globe className="w-3.5 h-3.5" />
              )}
              <span>إرسال لجسر المتصفح الشامل</span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => onDownloadPanelKitZip(selectedPanel)}
              title="تنزيل مجلد ZIP يحتوي البرومبت الإنجليزي والسكربت وجميع صور المراجع لهذه اللوحة"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "panel-kit-zip" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>حقيبة مراجع اللوحة (ZIP)</span>
            </button>
            <label className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap">
              <ImagePlus className="w-3.5 h-3.5" />
              <span>رفع صورة</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadPanelImage(selectedPanel.id, f);
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const nextApproval =
                  selectedPanel.approvalStatus === "approved"
                    ? ("pending" as const)
                    : ("approved" as const);
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, approvalStatus: nextApproval } : p,
                  ),
                }));
                void patchProjectEntity({
                  projectId: project.id,
                  kind: "panel",
                  chapterId: chapter.id,
                  entityId: selectedPanel.id,
                  patch: { approvalStatus: nextApproval },
                  keepalive: true,
                });
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                selectedPanel.approvalStatus === "approved"
                  ? "bg-emerald-700 text-white"
                  : "border border-line-strong text-ink hover:bg-subtle"
              }`}
            >
              {selectedPanel.approvalStatus === "approved" ? "معتمدة" : "اعتماد اللوحة"}
            </button>
            <button
              type="button"
              aria-label="حذف اللوحة"
              onClick={() => {
                const remainingPanels = chapter.panels.filter((p) => p.id !== selectedPanel.id);
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.filter((p) => p.id !== selectedPanel.id),
                }));
                void patchProjectEntity({
                  projectId: project.id,
                  kind: "chapter",
                  chapterId: chapter.id,
                  patch: { panels: remainingPanels },
                  keepalive: true,
                });
                onSelectPanelId("");
                onNotify("حُذفت اللوحة من الفصل.");
              }}
              className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Precision Prompt Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-paper px-3 py-2 rounded-lg border border-line">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={(selectedPanel.promptMode || "precision") !== "detailed"}
                onChange={(e) =>
                  onUpdateChapter((ch) => ({
                    ...ch,
                    panels: ch.panels.map((p) =>
                      p.id === selectedPanel.id
                        ? { ...p, promptMode: e.target.checked ? "precision" : "detailed" }
                        : p,
                    ),
                  }))
                }
              />
              <span className="font-medium text-ink">الوضع الدقيق</span>
            </label>
            <span className="text-muted tabular-nums">{compiledPrompt.precisionCharCount ?? 0} حرفًا</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted">مسكة اليد:</span>
            <select
              aria-label="نوع مسكة اليد"
              value={selectedPanel.graspType || compiledPrompt.graspUsed || "rest"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, graspType: e.target.value as GraspArchetype }
                      : p,
                  ),
                }))
              }
              className="px-2 py-1 bg-sheet border border-line rounded text-ink text-xs"
            >
              {GRASP_LIST.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.labelAr}
                </option>
              ))}
            </select>
          </div>
        </div>

        {editorMode === "compositor" && (
          <LayerCompositor
            project={project}
            panel={selectedPanel}
            onSaveComposite={(imageUrl: string, layerStack: PanelLayerStack) => {
              onUpdateChapter((ch) => ({
                ...ch,
                panels: ch.panels.map((p) =>
                  p.id === selectedPanel.id ? { ...p, imageUrl, layerStack } : p,
                ),
              }));
            }}
            onNotify={onNotify}
          />
        )}

        {editorMode === "direct" && (
          <div className="space-y-2 text-xs bg-paper px-3 py-2.5 rounded-lg border border-line">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2">
                  <span className="text-muted">مؤثر VFX:</span>
                  <select
                    value={selectedPanel.mangaEffect || "none"}
                    onChange={(e) =>
                      onUpdateChapter((ch) => ({
                        ...ch,
                        panels: ch.panels.map((p) =>
                          p.id === selectedPanel.id
                            ? { ...p, mangaEffect: e.target.value as MangaEffectKind }
                            : p,
                        ),
                      }))
                    }
                    className="px-2 py-1 bg-sheet border border-line rounded text-ink"
                  >
                    <option value="none">بدون مؤثر</option>
                    <option value="speed-radial">خطوط تركيز شعاعية</option>
                    <option value="speed-vertical">خطوط سرعة عمودية</option>
                    <option value="impact-burst">انفجار حركي</option>
                    <option value="dark-frame">إطار حبر درامي</option>
                    <option value="screentone">تظليل نقاط تون</option>
                    <option value="rain">مطر جوي (Rough.js)</option>
                    <option value="smoke">ضباب ودخان (طبقات عضوية)</option>
                    <option value="dust">غبار عائم متوهج</option>
                    <option value="sparks">شرار ولهب منحني</option>
                    <option value="glow">توهج وأشعة ضوئية</option>
                    <option value="speed-diagonal">خطوط سرعة مائلة درامية</option>
                    <option value="speed-zoom">تأثير زوم حركي (Zoom Blur)</option>
                    <option value="energy-aura">هالة طاقة متوهجة</option>
                    <option value="action-whoosh">شرطة حركة حادة (Whoosh)</option>
                  </select>
                </label>
                {selectedPanel.mangaEffect && selectedPanel.mangaEffect !== "none" && (
                  <>
                    <label className="flex items-center gap-1.5 text-[11px] text-muted">
                      <span>الشدة</span>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        step={5}
                        value={Math.round((selectedPanel.mangaEffectIntensity ?? 0.72) * 100)}
                        onChange={(e) =>
                          onUpdateChapter((ch) => ({
                            ...ch,
                            panels: ch.panels.map((p) =>
                              p.id === selectedPanel.id
                                ? { ...p, mangaEffectIntensity: Number(e.target.value) / 100 }
                                : p,
                            ),
                          }))
                        }
                        className="w-20 accent-accent"
                      />
                      <span className="tabular-nums w-8 text-ink">
                        {Math.round((selectedPanel.mangaEffectIntensity ?? 0.72) * 100)}%
                      </span>
                    </label>
                    <select
                      aria-label="وضع مزج المؤثر"
                      value={selectedPanel.mangaEffectBlend || "auto"}
                      onChange={(e) =>
                        onUpdateChapter((ch) => ({
                          ...ch,
                          panels: ch.panels.map((p) =>
                            p.id === selectedPanel.id
                              ? {
                                  ...p,
                                  mangaEffectBlend: e.target.value as StoryboardPanel["mangaEffectBlend"],
                                }
                              : p,
                          ),
                        }))
                      }
                      className="px-1.5 py-1 bg-sheet border border-line rounded text-[11px] text-ink"
                    >
                      <option value="auto">مزج تلقائي</option>
                      <option value="normal">عادي</option>
                      <option value="soft">ناعم</option>
                      <option value="multiply">مضاعفة (حبر)</option>
                      <option value="screen">إضاءة (Screen)</option>
                    </select>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleInkMode}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer whitespace-nowrap ${
                    inkMode
                      ? "bg-accent text-white dark:text-slate-950 border-accent font-medium"
                      : "border-line-strong text-ink hover:bg-subtle"
                  }`}
                >
                  <PenTool className="w-3 h-3" />
                  <span>{inkMode ? "إيقاف فرشاة الحبر" : "فرشاة حبر"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeEditorMode(() => "compositor")}
                  className="flex items-center gap-1 px-2.5 py-1 rounded border border-line-strong text-ink hover:bg-subtle cursor-pointer whitespace-nowrap"
                >
                  <Layers className="w-3 h-3 text-accent" />
                  <span>طبقات VFX شفافة</span>
                </button>
                {inkMode && (
                  <div className="flex items-center gap-1 px-1">
                    {["#0b0f19", "#ffffff", "#e11d48", "#f59e0b"].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`لون الحبر ${hex}`}
                        onClick={() => onChangeInkColor(hex)}
                        style={{ background: hex }}
                        className={`w-4 h-4 rounded-full border cursor-pointer ${
                          inkColor === hex ? "ring-2 ring-accent border-white" : "border-slate-500"
                        }`}
                      />
                    ))}
                  </div>
                )}
                {(selectedPanel.inkStrokes?.length || 0) > 0 && (
                  <>
                    <button
                      type="button"
                      title="تراجع عن آخر ضربة حبر"
                      onClick={() =>
                        onUpdateChapter((ch) => ({
                          ...ch,
                          panels: ch.panels.map((p) =>
                            p.id === selectedPanel.id
                              ? { ...p, inkStrokes: (p.inkStrokes || []).slice(0, -1) }
                              : p,
                          ),
                        }))
                      }
                      className="flex items-center gap-1 px-2 py-1 border border-line-strong rounded text-ink hover:bg-subtle cursor-pointer"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>تراجع</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateChapter((ch) => ({
                          ...ch,
                          panels: ch.panels.map((p) =>
                            p.id === selectedPanel.id ? { ...p, inkStrokes: [] } : p,
                          ),
                        }))
                      }
                      className="px-2 py-1 text-muted hover:text-red-700 cursor-pointer"
                    >
                      مسح الحبر
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Quick Layout + Quick SFX Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line/60">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted">تخطيط:</span>
                {(
                  [
                    { id: "vertical", label: "عمودي" },
                    { id: "wide", label: "عريض 16:9" },
                    { id: "splash", label: "ذروة 5:12" },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() =>
                      onUpdateChapter((ch) => ({
                        ...ch,
                        panels: ch.panels.map((p) =>
                          p.id === selectedPanel.id
                            ? { ...p, panelFormat: fmt.id, panelFormatManual: true }
                            : p,
                        ),
                      }))
                    }
                    className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                      (selectedPanel.panelFormat || "vertical") === fmt.id
                        ? "bg-accent text-white dark:text-slate-950 border-accent font-medium"
                        : "border-line text-muted hover:text-ink hover:bg-subtle"
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onSplitSelectedPanel(selectedPanel)}
                  title="تقسيم اللوحة إلى لوحتين متقابلتين (شخصية واحدة لكل نصف)"
                  className="flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border border-line-strong text-ink hover:bg-subtle cursor-pointer whitespace-nowrap"
                >
                  <Columns2 className="w-3 h-3 text-accent" />
                  <span>تقسيم ثنائي 2-up</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] text-muted">+ SFX:</span>
                {["كراااك!", "بااام!", "تِك.. تِك", "هسس!"].map((sfxTxt) => (
                  <button
                    key={sfxTxt}
                    type="button"
                    onClick={() => onQuickAddSfx(selectedPanel, sfxTxt)}
                    className="px-2 py-0.5 text-[11px] font-semibold rounded border border-line text-ink bg-sheet hover:border-accent cursor-pointer whitespace-nowrap"
                  >
                    {sfxTxt}
                  </button>
                ))}
                {(selectedPanel.bubbles || [])
                  .filter((b) => b.kind === "sfx")
                  .map((sfxItem) => (
                    <button
                      key={`rm-${sfxItem.id}`}
                      type="button"
                      onClick={() => {
                        onDeleteBubble(selectedPanel.id, sfxItem.id);
                        if (selectedBubbleId === sfxItem.id) onSelectBubbleId(null);
                      }}
                      title={`حذف المؤثر الصوتي «${sfxItem.text}»`}
                      aria-label={`حذف المؤثر الصوتي ${sfxItem.text}`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer whitespace-nowrap"
                    >
                      <span>{sfxItem.text}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                <span className="mx-1 text-line-strong">|</span>
                <div
                  role="group"
                  aria-label="لغة معاينة الفقاعات"
                  className="inline-flex items-center gap-0.5 p-0.5 rounded border border-line bg-sheet"
                >
                  {(
                    [
                      { id: "ar" as const, label: "عربي" },
                      { id: "en" as const, label: "EN" },
                      { id: "both" as const, label: "عربي+EN" },
                    ]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={(project.activeLanguageMode || "ar") === opt.id}
                      onClick={() =>
                        onUpdateProject((p) => ({
                          ...p,
                          activeLanguageMode: opt.id,
                          updatedAt: new Date().toISOString(),
                        }))
                      }
                      className={`px-1.5 py-0.5 text-[10px] font-semibold rounded cursor-pointer ${
                        (project.activeLanguageMode || "ar") === opt.id
                          ? "bg-accent text-white dark:text-slate-950"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <div
          ref={stageRef}
          onPointerDown={() => {
            onSelectBubbleId(null);
            onSelectOverlayId(null);
            onSelectReactionId(null);
          }}
          className={stageClassName}
          style={
            !selectedPanel.panelFormatManual &&
            naturalRatio &&
            (isStripSlice || naturalRatio >= 0.9)
              ? { aspectRatio: `${naturalRatio.toFixed(4)} / 1` }
              : undefined
          }
        >
          <div className="relative w-full h-full overflow-hidden rounded-lg">
            <SafeImage
              src={selectedPanel.imageUrl}
              alt={`معاينة اللوحة ${selectedPanel.orderIndex}`}
              className={`w-full h-full object-cover ${selectedPanel.characterIds.length === 1 ? "object-top" : "object-center"} pointer-events-none`}
              fallbackTitle={`اللوحة ${selectedPanel.orderIndex} جاهزة للرسم`}
              fallbackSubtitle={selectedPanel.action}
              onNaturalDimensions={(w, h) => onNaturalDimensions(selectedPanel.id, w, h)}
            />
            <MangaEffectsLayer
              effect={selectedPanel.mangaEffect}
              intensity={selectedPanel.mangaEffectIntensity}
              blendMode={selectedPanel.mangaEffectBlend}
              inkStrokes={selectedPanel.inkStrokes}
              seed={selectedPanel.seed}
            />
          </div>
          <SurfaceGroundingOverlay surfaces={selectedPanel.detectedSurfaces} />
          <ComicalPanelOverlay
            bubbles={selectedPanel.bubbles}
            screenOverlays={selectedPanel.screenOverlays}
            reactionStickers={getEffectivePanelReactions(selectedPanel)}
            selectedOverlayId={selectedOverlayId}
            selectedBubbleId={selectedBubbleId}
            selectedReactionId={selectedReactionId}
            onSelectBubble={onSelectBubbleId}
            onSelectReaction={(id) => {
              onSelectBubbleId(null);
              onSelectOverlayId(null);
              onSelectReactionId(id);
            }}
            onUpdateBubble={(bubbleId, patch) => onUpdateBubble(selectedPanel.id, bubbleId, patch)}
            onDeleteBubble={(bubbleId) => onDeleteBubble(selectedPanel.id, bubbleId)}
            onUpdateReaction={(reactionId, patch) =>
              onUpdateReactionSticker(selectedPanel.id, reactionId, patch)
            }
            onDeleteReaction={(reactionId) =>
              onDeleteReactionSticker(selectedPanel.id, reactionId)
            }
            onReactionPointerDown={(st: ReactionStickerSpec, e: React.PointerEvent<HTMLDivElement>) => {
              if (inkMode) return;
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture?.(e.pointerId);
              } catch {
                // Pointer capture may be unavailable for synthetic events
              }
              onSelectBubbleId(null);
              onSelectOverlayId(null);
              onSelectReactionId(st.id);
              dragRef.current = {
                panelId: selectedPanel.id,
                targetKind: "reaction",
                bubbleId: "",
                reactionId: st.id,
                mode: "move",
                startX: e.clientX,
                startY: e.clientY,
                origX: st.xPercent,
                origY: st.yPercent,
              };
            }}
            panelMood={selectedPanel.colorMood}
            panelLighting={selectedPanel.lighting}
            panelAction={selectedPanel.action}
            panelTimelineMode={
              selectedPanel.timelineMode ||
              chapter.plan?.scenes?.[Math.max(0, (selectedPanel.sceneIndex || 1) - 1)]?.timelineMode
            }
            languageMode={project.activeLanguageMode || "ar"}
            theme="dark"
            paperGrain={Boolean(selectedPanel.paperGrain ?? project.paperGrainGlobal)}
            interactive={!inkMode}
            onOverlayPointerDown={(ov: ScreenOverlaySpec, e: React.PointerEvent) => {
              if (inkMode) return;
              e.stopPropagation();
              try {
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
              } catch {
                // Pointer capture may be unavailable for synthetic events
              }
              onSelectBubbleId(null);
              onSelectReactionId(null);
              onSelectOverlayId(ov.id);
              dragRef.current = {
                panelId: selectedPanel.id,
                targetKind: "overlay",
                bubbleId: "",
                overlayId: ov.id,
                mode: "move",
                startX: e.clientX,
                startY: e.clientY,
                origX: ov.xPercent,
                origY: ov.yPercent,
              };
            }}
            onBubblePointerDown={(b: DialogueBubble, e: React.PointerEvent<HTMLDivElement>) => {
              if (inkMode) return;
              e.stopPropagation();
              onSelectOverlayId(null);
              onSelectReactionId(null);
              onSelectBubbleId(b.id);
              if (b.locked) return;
              try {
                e.currentTarget.setPointerCapture?.(e.pointerId);
              } catch {
                // Pointer capture may be unavailable for synthetic events
              }
              dragRef.current = {
                panelId: selectedPanel.id,
                targetKind: "bubble",
                bubbleId: b.id,
                mode: "move",
                startX: e.clientX,
                startY: e.clientY,
                origX: b.xPercent,
                origY: b.yPercent,
              };
            }}
            onBubbleTailPointerDown={(b: DialogueBubble, e: React.PointerEvent<HTMLButtonElement>) => {
              if (inkMode) return;
              e.stopPropagation();
              onSelectOverlayId(null);
              onSelectBubbleId(b.id);
              if (b.locked) return;
              try {
                e.currentTarget.setPointerCapture?.(e.pointerId);
              } catch {
                // Pointer capture may be unavailable for synthetic events
              }
              dragRef.current = {
                panelId: selectedPanel.id,
                targetKind: "bubble",
                bubbleId: b.id,
                mode: "tail",
                startX: e.clientX,
                startY: e.clientY,
                origX: b.tailTargetX ?? b.xPercent,
                origY: b.tailTargetY ?? b.yPercent,
              };
            }}
          />
          {inkMode && (
            <PanelInkPad
              color={inkColor}
              size={7}
              onAddStroke={(stroke) => {
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, inkStrokes: [...(p.inkStrokes || []), stroke] }
                      : p,
                  ),
                }));
              }}
            />
          )}
          <PaperGrainOverlay
            enabled={(selectedPanel.paperGrain ?? project.paperGrainGlobal ?? 0.045) > 0}
            opacity={selectedPanel.paperGrain ?? project.paperGrainGlobal ?? 0.045}
          />
        </div>

        {/* Non-blocking Post-Generation Visual QC Strip */}
        {selectedPanel.imageUrl && (
          <div className="space-y-2">
            {inspectingPanelId === selectedPanel.id ? (
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted border border-line rounded-md bg-paper">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
                <span>جارٍ الفحص البصري للوحة (الوجه · اللبس · الفيزياء · المعالم · اليدين)...</span>
              </div>
            ) : selectedPanel.qualityAudit ? (
              selectedPanel.qualityAudit.verdict === "pass" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs border border-emerald-500/30 rounded-md bg-emerald-500/5">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span className="tabular-nums font-medium whitespace-nowrap">
                      اجتاز الفحص البصري · {selectedPanel.qualityAudit.score}/100
                    </span>
                    <span className="text-muted">· {selectedPanel.qualityAudit.summaryAr}</span>
                  </div>
                  <button
                    type="button"
                    disabled={inspectingPanelId !== null || busyAction !== null}
                    onClick={() => onRunPanelVisualQc(selectedPanel)}
                    className="px-2 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    إعادة الفحص
                  </button>
                </div>
              ) : (
                <div
                  className={`px-3.5 py-2.5 text-xs border rounded-md space-y-2 ${
                    selectedPanel.qualityAudit.verdict === "fail"
                      ? "border-red-500/35 bg-red-500/5"
                      : "border-amber-500/35 bg-amber-500/5"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      className={`flex items-center gap-2 ${
                        selectedPanel.qualityAudit.verdict === "fail"
                          ? "text-red-700 dark:text-red-400"
                          : "text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-semibold tabular-nums whitespace-nowrap">
                        تنبيه جودة بصرية · {selectedPanel.qualityAudit.score}/100
                      </span>
                      <span className="text-ink font-normal">
                        · {selectedPanel.qualityAudit.summaryAr}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null || inspectingPanelId !== null}
                        onClick={() => onRegenerateWithQcFix(selectedPanel)}
                        className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-accent text-white dark:text-slate-950 rounded hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {busyAction === "image-preview" ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        <span>إعادة توليد بنسخة أدق</span>
                      </button>
                      <button
                        type="button"
                        disabled={inspectingPanelId !== null || busyAction !== null}
                        onClick={() => onRunPanelVisualQc(selectedPanel)}
                        className="px-2 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        إعادة الفحص
                      </button>
                    </div>
                  </div>
                  {selectedPanel.qualityAudit.axes && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted tabular-nums">
                      <span>الأيدي {selectedPanel.qualityAudit.axes.hands?.score ?? 0}</span>
                      <span>·</span>
                      <span>الإمساك {selectedPanel.qualityAudit.axes.grasp?.score ?? 0}</span>
                      <span>·</span>
                      <span>الهوية {selectedPanel.qualityAudit.axes.identity?.score ?? 0}</span>
                      <span>·</span>
                      <span>المعالم {selectedPanel.qualityAudit.axes.landmarks?.score ?? 0}</span>
                      <span>·</span>
                      <span>الهدف {selectedPanel.qualityAudit.axes.target?.score ?? 0}</span>
                    </div>
                  )}
                  {selectedPanel.qualityAudit.issues.length > 0 && (
                    <ul className="space-y-1 pr-4 list-disc text-ink/90">
                      {selectedPanel.qualityAudit.issues.map((issue, idx) => (
                        <li key={`${issue.category}-${idx}`}>
                          <span className="font-medium text-ink">{QC_CATEGORY_AR[issue.category]}:</span>{" "}
                          <span>{issue.messageAr}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs border border-line rounded-md bg-paper">
                <span className="text-muted">
                  لم تُفحص هذه اللوحة بصريًا بعد (تشمل الوجه واللبس والفيزياء والمعالم واليدين).
                </span>
                <button
                  type="button"
                  disabled={inspectingPanelId !== null || busyAction !== null}
                  onClick={() => onRunPanelVisualQc(selectedPanel)}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="w-3 h-3 text-accent" />
                  <span>فحص اللوحة بصريًا</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Identity & Reference Lock Controls for This Panel */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-paper p-3.5 rounded-lg border border-line">
          <label className="block">
            <span className="text-muted">الموقع المربوط (Environment Lock)</span>
            <select
              value={selectedPanel.environmentId}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, environmentId: e.target.value } : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              {project.environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name} ({env.versionTag})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-muted">الزي المقفل (Outfit Lock)</span>
            <select
              value={selectedPanel.outfitId || ""}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, outfitId: e.target.value || undefined } : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="">تلقائي حسب الشخصيات</option>
              {project.outfits.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label} ({o.versionTag})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-muted">شكل اللوحة (إيقاع المانهوا)</span>
            <select
              value={selectedPanel.panelFormat || "vertical"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? {
                          ...p,
                          panelFormat: e.target.value as StoryboardPanel["panelFormat"],
                          panelFormatManual: true,
                        }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="vertical">حسب مقاس الفصل (عمودي)</option>
              <option value="tall">شريط مانهوا طويل (1:2)</option>
              <option value="splash">شريط مانهوا ممتد جدًا (5:12)</option>
              <option value="portrait">صفحة مانهوا (3:4)</option>
              <option value="square">مربع درامي (1:1)</option>
              <option value="wide">عريض سينمائي (16:9)</option>
            </select>
          </label>
          <label className="block">
            <span className="text-muted">الفاصل بعد اللوحة (Gutter)</span>
            <select
              value={selectedPanel.gutterAfter || "normal"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, gutterAfter: e.target.value as StoryboardPanel["gutterAfter"] }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="none">متصل بلا فاصل</option>
              <option value="tight">فاصل ضيق</option>
              <option value="normal">إيقاع عادي</option>
              <option value="dramatic">صمت درامي طويل</option>
            </select>
          </label>
          <label className="block">
            <span className="text-muted">نوع القص والإطار (Editorial Cut)</span>
            <select
              value={selectedPanel.frameShape || "rect"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, frameShape: e.target.value as StoryboardPanel["frameShape"] }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="rect">إطار مستطيل قياسي</option>
              <option value="corner-overlap">كتلة زاوية متداخلة (Corner Overlap)</option>
              <option value="stagger-pair">ثنائي متدرّج يمين/يسار (Staggered Pair)</option>
              <option value="eye-slit">شريط العيون / الإدراك (Eye-Slit)</option>
              <option value="diagonal-clash">انقسام قطري للمواجهات (Diagonal Clash)</option>
              <option value="inset-overlap">إطار متداخل فوق الفاصل (Inset)</option>
              <option value="stepped-cut">قطع مدرّج (Stepped Cut)</option>
              <option value="peek-overlap">تداخل عمق علوي/سفلي (Peek)</option>
              <option value="diagonal-slash">قطع قطري حاد (Diagonal Slash)</option>
              <option value="slanted">مائل خفيف (Slanted)</option>
              <option value="chamfered">مشطوف الزوايا (Chamfered)</option>
              <option value="borderless">بلا إطار (Full Bleed)</option>
            </select>
          </label>
          <label className="block">
            <span className="text-muted">خلفية الفاصل (Gutter Theme)</span>
            <select
              value={selectedPanel.gutterTheme || "auto"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, gutterTheme: e.target.value as StoryboardPanel["gutterTheme"] }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="auto">تلقائي حسب الانتقال</option>
              <option value="white">أبيض نظيف</option>
              <option value="black">أسود درامي</option>
              <option value="gradient">تدرج بين المشاهد</option>
              <option value="zigzag">تقطع صاعق (Zigzag)</option>
              <option value="stepped-dark-white">أبيض ← رمادي داكن محبّب</option>
            </select>
          </label>
          <label className="block">
            <span className="text-muted">مزاج اللوحة (Mood Mode)</span>
            <select
              value={selectedPanel.panelMoodMode || "normal"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, panelMoodMode: e.target.value as StoryboardPanel["panelMoodMode"] }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="normal">عادي</option>
              <option value="imagination">خيال / ذهن</option>
              <option value="flashback">فلاشباك / ذاكرة</option>
              <option value="comedic-chibi">كوميدي / تشيبي</option>
              <option value="system-ui">واجهة نظام (System UI)</option>
              <option value="media-feed">تغطية إعلامية / منشور</option>
            </select>
          </label>
          <label className="block">
            <span className="text-muted">ملصق رد الفعل (رياكشن تلقائي)</span>
            <select
              aria-label="ملصق رد الفعل التلقائي للوحة"
              value={
                !Array.isArray(selectedPanel.reactionStickers)
                  ? "__auto__"
                  : selectedPanel.reactionStickers.length === 0
                    ? "__none__"
                    : selectedPanel.reactionStickers[0].kind
              }
              onChange={(e) => {
                const val = e.target.value;
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) => {
                    if (p.id !== selectedPanel.id) return p;
                    if (val === "__auto__") return { ...p, reactionStickers: undefined };
                    if (val === "__none__") return { ...p, reactionStickers: [] };
                    const kind = val as ReactionStickerKind;
                    const meta = getReactionStickerMeta(kind);
                    const existing = getEffectivePanelReactions(p)[0];
                    return {
                      ...p,
                      reactionStickers: [
                        {
                          id: existing?.id || `react-${p.id}`,
                          kind,
                          xPercent: existing?.xPercent ?? 68,
                          yPercent: existing?.yPercent ?? 22,
                          scale: existing?.scale ?? 1,
                          rotation: existing?.rotation ?? 0,
                          flipX: existing?.flipX ?? false,
                          color: meta.defaultColor,
                          autoPlaced: false,
                        },
                      ],
                    };
                  }),
                }));
              }}
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="__auto__">
                تلقائي حسب الموقف (
                {(() => {
                  const autoFirst = getEffectivePanelReactions(selectedPanel)[0];
                  return autoFirst ? getReactionStickerMeta(autoFirst.kind).labelAr : "بلا حاجة";
                })()}
                )
              </option>
              <option value="__none__">بدون ملصق رياكشن</option>
              {REACTION_STICKER_CATALOG.map((item) => (
                <option key={item.kind} value={item.kind}>
                  {item.labelAr}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-muted">قالب الكاميرا والعدسة (Lens Preset)</span>
            <select
              value={
                CAMERA_ANGLE_PRESETS.find(
                  (pr) =>
                    pr.shotType === selectedPanel.shotType &&
                    pr.cameraAngle === selectedPanel.cameraAngle,
                )?.id || ""
              }
              onChange={(e) => {
                const preset = CAMERA_ANGLE_PRESETS.find((pr) => pr.id === e.target.value);
                if (!preset) return;
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? {
                          ...p,
                          shotType: preset.shotType,
                          cameraAngle: preset.cameraAngle,
                          panelFormat: preset.recommendedFormat,
                          panelFormatManual: true,
                        }
                      : p,
                  ),
                }));
              }}
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="">مخصص — اختر قالب عدسة</option>
              {CAMERA_ANGLE_PRESETS.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.labelAr}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-muted">محور الحركة (قاعدة 180°)</span>
            <select
              value={canonicalizeBlockingAxis(selectedPanel.blockingAxis)}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, blockingAxis: e.target.value } : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              {BLOCKING_AXIS_OPTIONS.map((ax) => (
                <option key={ax.value} value={ax.value}>
                  {ax.labelAr}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-muted">حشود ومارة الخلفية (Background Extras)</span>
            <select
              value={selectedPanel.backgroundExtras ?? ""}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? {
                          ...p,
                          backgroundExtras: (e.target.value || undefined) as StoryboardPanel["backgroundExtras"],
                        }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="">
                حسب المكان الافتراضي (
                {(() => {
                  const envDefault =
                    project.environments.find((ev) => ev.id === selectedPanel.environmentId)
                      ?.defaultExtras || "none";
                  if (envDefault === "silhouetted-pedestrians") return "مارة مظللون";
                  if (envDefault === "busy-street-market") return "سوق نشط";
                  if (envDefault === "patrolling-guards") return "دورية حراس";
                  if (envDefault === "tavern-guild-patrons") return "رواد نقابة/حانة";
                  if (envDefault === "scholars-alchemists") return "باحثون وعلماء";
                  if (envDefault === "distant-battle-troops") return "تشكيلات جنود";
                  return "خالٍ من المارة";
                })()}
                )
              </option>
              <option value="none">مشهد منعزل (دون مارة أو حشود)</option>
              <option value="silhouetted-pedestrians">مارة مظللون يمشون في الشارع (مانهوا كورية)</option>
              <option value="busy-street-market">سوق نشط وباعة ومتسوقون في العمق</option>
              <option value="patrolling-guards">دورية حراس بالدروع والرماح</option>
              <option value="tavern-guild-patrons">رواد نقابة / حانة في الظلال</option>
              <option value="scholars-alchemists">مساعدو أبحاث وعلماء بمختبر</option>
              <option value="distant-battle-troops">تشكيلات جنود ورايات قتال في الأفق</option>
            </select>
          </label>
          <label className="block md:col-span-2">
            <span className="text-muted">حالة تآكل الزي (Outfit Wear)</span>
            <select
              value={selectedPanel.outfitWearCondition || "pristine"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? {
                          ...p,
                          outfitWearCondition: e.target.value as StoryboardPanel["outfitWearCondition"],
                        }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="pristine">نقي ومكوي وجديد (Pristine)</option>
              <option value="battle-damaged">ممزق ومكافح بالقتال (Battle-Damaged)</option>
              <option value="ash-stained">ملطخ بالرماد وغبار الفحم (Ash-Stained)</option>
              <option value="stealth-hooded">رداء تسلل مقنع داكن (Stealth-Hooded)</option>
            </select>
          </label>
          <label className="block md:col-span-2">
            <span className="text-muted">القاعدة الدرامية أو قانون العالم المؤثر في اللوحة (اختياري)</span>
            <input
              type="text"
              value={selectedPanel.scientificPrinciple || ""}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, scientificPrinciple: e.target.value } : p,
                  ),
                }))
              }
              placeholder="مثال: قانون ثمن القوة، قيد اجتماعي أو سياسي، أو قاعدة بيئية/علمية إن كان العمل خيالاً علمياً..."
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink text-xs focus:outline-none focus:border-accent"
            />
          </label>
          <label className="block">
            <span className="text-muted">زاوية مرجع الموقع</span>
            <select
              value={selectedPanel.environmentAngle || "auto"}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id
                      ? { ...p, environmentAngle: e.target.value as StoryboardPanel["environmentAngle"] }
                      : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
            >
              <option value="auto">تلقائي حسب اللقطة ({angleLabel})</option>
              <option value="establishing">تأسيسية رئيسية (Establishing)</option>
              <option value="reverse">زاوية عكسية (Reverse 180°)</option>
              <option value="depth">عمق / امتداد المكان (Depth)</option>
            </select>
            <span className="block mt-1 text-[11px] text-muted">
              الزاوية المستخدمة: {angleLabel} ·{" "}
              {hasCropped
                ? "نسخة مقسمة جاهزة"
                : envForAngle?.referenceUrl
                  ? "سيتم القص تلقائيًا وقت التوليد"
                  : "بدون صورة مرجعية"}
            </span>
          </label>
          <label className="block">
            <span className="text-muted">توجيه وضعية الجسد (Pose Directive)</span>
            <input
              type="text"
              dir="ltr"
              value={selectedPanel.poseDirective || ""}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, poseDirective: e.target.value } : p,
                  ),
                }))
              }
              placeholder="e.g. Leaning forward over the cracked tile, weight on right knee"
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink text-xs font-mono-tabular focus:outline-none focus:border-accent"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="text-muted">حركة اليدين والغرض (Hands & Props)</span>
            <input
              type="text"
              dir="ltr"
              value={selectedPanel.handAndPropAction || ""}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, handAndPropAction: e.target.value } : p,
                  ),
                }))
              }
              placeholder="e.g. Right hand gripping brass lantern; left hand braced against iron railing"
              className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink text-xs font-mono-tabular focus:outline-none focus:border-accent"
            />
            {compiledPrompt?.repeatedPoseWarning && (
              <span className="block mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                تنبيه اتساق: {compiledPrompt.repeatedPoseWarning}
              </span>
            )}
          </label>

          <div className="md:col-span-2 flex flex-wrap items-center gap-3">
            <span className="text-muted">الشخصيات المقفلة في اللوحة:</span>
            {project.characters.map((c) => {
              const checked = selectedPanel.characterIds.includes(c.id);
              return (
                <label key={c.id} className="inline-flex items-center gap-1.5 cursor-pointer text-ink">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      onUpdateChapter((ch) => ({
                        ...ch,
                        panels: ch.panels.map((p) =>
                          p.id === selectedPanel.id
                            ? {
                                ...p,
                                characterIds: checked
                                  ? p.characterIds.filter((id) => id !== c.id)
                                  : [...p.characterIds, c.id],
                              }
                            : p,
                        ),
                      }))
                    }
                    className="accent-accent"
                  />
                  <span>{c.canonicalName}</span>
                </label>
              );
            })}
          </div>

          <div className="md:col-span-2 bg-sheet border border-line rounded-lg p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line text-[11px] text-muted">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  السابقة:{" "}
                  <strong className="text-ink font-medium tabular-nums">
                    {prevPan ? `لوحة ${prevPan.orderIndex}` : "بداية الفصل"}
                  </strong>
                </span>
                <span aria-hidden="true">←</span>
                <span>
                  الزاوية المرجعية المختارة:{" "}
                  <strong className="text-accent font-semibold">{viewMatch.labelAr}</strong>
                </span>
                <span aria-hidden="true">→</span>
                <span>
                  التالية:{" "}
                  <strong className="text-ink font-medium tabular-nums">
                    {nextPan ? `لوحة ${nextPan.orderIndex}` : "خاتمة مشوّقة"}
                  </strong>
                </span>
              </div>
              {prevPan?.resultingState && (
                <span className="truncate max-w-xs text-muted">الموروث: {prevPan.resultingState}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">
                مراجع الصور المربوطة وقت توليد الصور (تُقص تلقائيًا للزاوية المناسبة)
              </span>
              <span className="text-[11px] text-muted">
                تُرسل صور الشخصيات والموقع تلقائيًا عند التوليد
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedPanel.characterIds.map((cid) => {
                const chRef = project.characters.find((c) => c.id === cid);
                if (!chRef) return null;
                const entType = inferEntityType(
                  chRef.canonicalName,
                  chRef.role,
                  chRef.entityType,
                  chRef.visualFixed.ageLook,
                );
                const entLabel =
                  entType === "dragon"
                    ? "تنين"
                    : entType === "spirit"
                      ? "طيف"
                      : entType === "creature"
                        ? "مخلوق"
                        : null;
                return (
                  <div
                    key={chRef.id}
                    className="flex items-center gap-2 px-2 py-1 rounded border border-line bg-paper"
                  >
                    {chRef.portraitUrl && (
                      <img
                        src={chRef.portraitUrl}
                        alt={chRef.canonicalName}
                        referrerPolicy="no-referrer"
                        className="w-6 h-6 rounded object-cover object-top border border-line"
                      />
                    )}
                    <span className="font-medium text-ink">
                      {chRef.canonicalName}
                      {entLabel && (
                        <span className="text-[10px] text-accent font-normal mr-1">({entLabel})</span>
                      )}
                      :
                    </span>
                    <span className={chRef.portraitUrl ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
                      {chRef.portraitUrl
                        ? (chRef.sheetLayout || "turnaround-4") !== "portrait"
                          ? "ورقة زوايا مربوطة"
                          : "صورة مرجعية مربوطة"
                        : "وصف نصي فقط"}
                    </span>
                    <button
                      type="button"
                      disabled={generatingPortraitCharId !== null || generatingEnvRefId !== null || busyAction !== null}
                      onClick={() => onGenerateCharacterPortrait(chRef.id)}
                      className="px-1.5 py-0.5 text-[10px] font-medium border border-line-strong text-accent rounded hover:bg-subtle disabled:opacity-50 cursor-pointer"
                    >
                      {generatingPortraitCharId === chRef.id
                        ? "جاري..."
                        : chRef.portraitUrl
                          ? "إعادة توليد"
                          : "توليد ورقة زوايا"}
                    </button>
                  </div>
                );
              })}
              {(() => {
                const envRef = project.environments.find((e) => e.id === selectedPanel.environmentId);
                if (!envRef) return null;
                const activeEnvAngle = resolveEnvironmentAngleForPanel(
                  selectedPanel.shotType,
                  selectedPanel.cameraAngle,
                  selectedPanel.blockingAxis,
                  selectedPanel.action,
                  selectedPanel.environmentAngle,
                );
                const activeEnvAngleLabel =
                  activeEnvAngle === "reverse"
                    ? "عكسية"
                    : activeEnvAngle === "depth"
                      ? "عمق"
                      : "تأسيسية";
                const envThumbUrl = envRef.referenceAngles?.[activeEnvAngle] || envRef.referenceUrl;
                return (
                  <div className="flex items-center gap-2 px-2 py-1 rounded border border-line bg-paper">
                    {envThumbUrl && (
                      <img
                        src={envThumbUrl}
                        alt={`${envRef.name} — ${activeEnvAngleLabel}`}
                        referrerPolicy="no-referrer"
                        className="w-6 h-6 rounded object-cover border border-line"
                      />
                    )}
                    <span className="font-medium text-ink">{envRef.name}:</span>
                    <span className={envRef.referenceUrl ? "text-emerald-700 dark:text-emerald-400" : "text-muted"}>
                      {envRef.referenceUrl
                        ? envRef.referenceAngles?.[activeEnvAngle]
                          ? `زاوية ${activeEnvAngleLabel} مقسمة`
                          : `مرجع الموقع (${activeEnvAngleLabel})`
                        : "وصف معماري نصي"}
                    </span>
                    <button
                      type="button"
                      disabled={generatingPortraitCharId !== null || generatingEnvRefId !== null || busyAction !== null}
                      onClick={() => onGenerateEnvRef(envRef.id)}
                      className="px-1.5 py-0.5 text-[10px] font-medium border border-line-strong text-accent rounded hover:bg-subtle disabled:opacity-50 cursor-pointer"
                    >
                      {generatingEnvRefId === envRef.id
                        ? "جاري..."
                        : envRef.referenceUrl
                          ? "إعادة توليد"
                          : "توليد صورة الموقع"}
                    </button>
                  </div>
                );
              })()}
            </div>
            <div className="pt-1.5 border-t border-line text-[11px] text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-ink whitespace-nowrap">الأقفال المفعّلة:</span>
              <span className="whitespace-nowrap">قصّة الوجه + زاوية الجسم + زاوية المكان</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                {compiledPrompt?.physicsMode === "scene-intentional-float"
                  ? "فيزياء مرنة (طفو/طيران مقصود بالمشهد)"
                  : compiledPrompt?.physicsMode === "world-allows-float"
                    ? "فيزياء عالم عائم (المباني الطائرة مسموحة)"
                    : "فيزياء واقعية مشددة (جاذبية وظلال تلامس)"}
              </span>
              {compiledPrompt?.mandatoryLandmarks && compiledPrompt.mandatoryLandmarks.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-ink/80">
                    معالم إلزامية: {compiledPrompt.mandatoryLandmarks.slice(0, 4).join(" · ")}
                  </span>
                </>
              )}
            </div>
          </div>

          {!isQuickMode && (
            <>
              <label className="block">
                <span className="text-muted">البذرة الثابتة (Seed Lock)</span>
                <div className="flex items-center gap-1.5 mt-1">
                  <input
                    type="number"
                    value={selectedPanel.seed}
                    onChange={(e) =>
                      onUpdateChapter((ch) => ({
                        ...ch,
                        panels: ch.panels.map((p) =>
                          p.id === selectedPanel.id ? { ...p, seed: Number(e.target.value) || 1 } : p,
                        ),
                      }))
                    }
                    className="w-full px-2 py-1 font-mono-tabular bg-sheet border border-line rounded text-ink"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateChapter((ch) => ({
                        ...ch,
                        panels: ch.panels.map((p) =>
                          p.id === selectedPanel.id
                            ? { ...p, seed: Math.floor(Math.random() * 900000) + 100000 }
                            : p,
                        ),
                      }))
                    }
                    className="px-2 py-1 border border-line-strong rounded hover:bg-subtle whitespace-nowrap cursor-pointer"
                  >
                    جديد
                  </button>
                </div>
              </label>
              <label className="block">
                <span className="text-muted">تطبيق قاعدة من موسوعة الحركة والكاميرا</span>
                <select
                  value={selectedPanel.motionRuleId || ""}
                  onChange={(e) => {
                    const rule = project.motionRules.find((r) => r.id === e.target.value);
                    if (!rule) {
                      onUpdateChapter((ch) => ({
                        ...ch,
                        panels: ch.panels.map((p) =>
                          p.id === selectedPanel.id ? { ...p, motionRuleId: undefined } : p,
                        ),
                      }));
                      return;
                    }
                    onUpdateChapter((ch) => ({
                      ...ch,
                      panels: ch.panels.map((p) =>
                        p.id === selectedPanel.id
                          ? {
                              ...p,
                              motionRuleId: rule.id,
                              shotType: `${rule.shotName} (${rule.framingCode})`,
                              cameraAngle: rule.cameraAngle,
                              blockingAxis: rule.axisRule,
                            }
                          : p,
                      ),
                    }));
                    onNotify(
                      `طُبقت قاعدة «${rule.shotName}» على اللوحة ${selectedPanel.orderIndex} وستُحقن في البرومبت التفصيلي والمختصر.`,
                    );
                  }}
                  className="w-full mt-1 px-2 py-1.5 bg-sheet border border-line rounded text-ink"
                >
                  <option value="">اختر قاعدة كاميرا/حركة لتطبيقها...</option>
                  {project.motionRules.map((rule) => (
                    <option key={rule.id} value={rule.id}>
                      [{rule.framingCode}] {rule.shotName} — {rule.cameraAngle}
                    </option>
                  ))}
                </select>
                {(() => {
                  const appliedRule = project.motionRules.find((r) => r.id === selectedPanel.motionRuleId);
                  if (!appliedRule) return null;
                  return (
                    <div className="mt-1.5 flex items-center justify-between gap-2 px-2 py-1 rounded bg-accent/10 border border-accent/30 text-[11px] text-ink">
                      <span className="truncate">
                        قاعدة مفعّلة في البرومبت: <strong>[{appliedRule.framingCode}] {appliedRule.shotName}</strong> ·{" "}
                        {appliedRule.axisRule}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateChapter((ch) => ({
                            ...ch,
                            panels: ch.panels.map((p) =>
                              p.id === selectedPanel.id ? { ...p, motionRuleId: undefined } : p,
                            ),
                          }))
                        }
                        className="text-[10px] text-muted hover:text-ink underline shrink-0 cursor-pointer"
                      >
                        إزالة
                      </button>
                    </div>
                  );
                })()}
              </label>
              <label className="block md:col-span-2">
                <span className="text-muted">زاوية الكاميرا ومحور الحركة</span>
                <input
                  type="text"
                  value={selectedPanel.cameraAngle}
                  onChange={(e) =>
                    onUpdateChapter((ch) => ({
                      ...ch,
                      panels: ch.panels.map((p) =>
                        p.id === selectedPanel.id ? { ...p, cameraAngle: e.target.value } : p,
                      ),
                    }))
                  }
                  className="w-full mt-1 px-2 py-1 bg-sheet border border-line rounded text-ink"
                />
              </label>
            </>
          )}
          <label className="block md:col-span-2">
            <span className="text-muted">الفعل المرئي الواحد في اللوحة</span>
            <input
              type="text"
              value={selectedPanel.action}
              onChange={(e) =>
                onUpdateChapter((ch) => ({
                  ...ch,
                  panels: ch.panels.map((p) =>
                    p.id === selectedPanel.id ? { ...p, action: e.target.value } : p,
                  ),
                }))
              }
              className="w-full mt-1 px-2 py-1 bg-sheet border border-line rounded text-ink"
            />
          </label>
        </div>

        <WorkspaceBubbleControls
          project={project}
          chapter={chapter}
          selectedPanel={selectedPanel}
          auditingBubbles={auditingBubbles}
          newBubbleKind={newBubbleKind}
          newBubbleSpeaker={newBubbleSpeaker}
          newBubbleText={newBubbleText}
          onChangeNewBubbleKind={onChangeNewBubbleKind}
          onChangeNewBubbleSpeaker={onChangeNewBubbleSpeaker}
          onChangeNewBubbleText={onChangeNewBubbleText}
          onSmartPlaceCurrentPanel={onSmartPlaceCurrentPanel}
          onBatchAuditChapterBubbles={onBatchAuditChapterBubbles}
          onUpdateBubble={onUpdateBubble}
          onDeleteBubble={onDeleteBubble}
          onAddBubble={onAddBubble}
          onAddNameplateBubble={onAddNameplateBubble}
          onNotify={onNotify}
        />
      </div>

      {!isQuickMode && (
        <WorkspacePromptCompilerPanel
          project={project}
          selectedPanel={selectedPanel}
          compiledPrompt={compiledPrompt}
          adapterTab={adapterTab}
          lockHash={lockHash}
          onChangeAdapterTab={onChangeAdapterTab}
          onCopyText={onCopyText}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
