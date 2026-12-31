import type React from "react";
import {
  Check,
  Columns2,
  ImagePlus,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  analyzeScrollFoldAndRhythm,
  COLOR_SCRIPT_PRESETS,
  inferSceneColorScriptLocal,
  inferSceneLightVectorLocal,
  type ScrollFoldReport,
} from "../../lib/artDirectionEngine";
import {
  analyzeChapterCameraAndCuts,
  estimateChapterImageCost,
} from "../../lib/cameraCraft";
import {
  type compilePanelPrompt,
  CHAPTER_SIZE_PRESETS,
  resolveChapterSize,
} from "../../lib/promptCompiler";
import { getChapterLengthTier } from "../../lib/smartChapterDirector";
import { patchProjectEntity } from "../../lib/storeSync";
import { buildHybridRenderPlan } from "../../lib/studioCraftUpgrade";
import type {
  ChapterEntry,
  ColorScriptLutTone,
  DialogueBubble,
  ReactionStickerSpec,
  StoryboardPanel,
  StudioProject,
} from "../../types/studio";
import { SafeImage } from "../SafeImage";
import { WorkspacePanelComposer, type WorkspaceDragState } from "./WorkspacePanelComposer";
import { WorkspacePanelThumbnailsStrip } from "./WorkspacePanelThumbnailsStrip";

type CompiledPanelPrompt = ReturnType<typeof compilePanelPrompt>;

interface WorkspaceStoryboardStageProps {
  project: StudioProject;
  chapter: ChapterEntry;
  selectedPanel: StoryboardPanel | null;
  compiledPrompt: CompiledPanelPrompt | null;
  isQuickMode: boolean;
  targetPanelCount: number;
  appendPanelsMode: boolean;
  useHybridBatchRender: boolean;
  busyAction: string | null;
  batchStatus: { current: number; total: number } | null;
  scrollFoldReport: ScrollFoldReport | null;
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
  onChangeTargetPanelCount: (count: number) => void;
  onChangeAppendPanelsMode: (v: boolean) => void;
  onChangeUseHybridBatchRender: (v: boolean) => void;
  onTrimPanelsToTarget: () => void;
  onAutoBindChapterPanels: () => void;
  onGeneratePanelStrip: (startPanelId?: string, expandAfterAnchor?: boolean) => void;
  onBatchGenerateChapterPanels: () => void;
  onAddManualPanel: () => void;
  onGenerateStoryboard: () => void;
  onGenerateChapterCover: () => void;
  onRunArtDirectionAndRhythm: () => void;
  onSelectPanelId: (id: string) => void;
  onChangeEditorMode: (updater: (m: "direct" | "compositor") => "direct" | "compositor") => void;
  onToggleInkMode: () => void;
  onChangeInkColor: (color: string) => void;
  onOpenPoseBank: () => void;
  onChangeAdapterTab: (tab: "text" | "comfy" | "openai") => void;
  onSelectOverlayId: (id: string | null) => void;
  onSelectBubbleId: (id: string | null) => void;
  onSelectReactionId: (id: string | null) => void;
  onChangeNewBubbleKind: (k: DialogueBubble["kind"]) => void;
  onChangeNewBubbleSpeaker: (v: string) => void;
  onChangeNewBubbleText: (v: string) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onUpdateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onScheduleChapterPatch: (projId: string, chapId: string, patch: Record<string, unknown>) => void;
  onDetectSurfaces: (panel: StoryboardPanel) => void;
  onUpscaleSelectedPanel: (panelId: string) => void;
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
  onBackToDraft: () => void;
  onOpenReader?: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function WorkspaceStoryboardStage({
  project,
  chapter,
  selectedPanel,
  compiledPrompt,
  isQuickMode,
  targetPanelCount,
  appendPanelsMode,
  useHybridBatchRender,
  busyAction,
  batchStatus,
  scrollFoldReport,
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
  onChangeTargetPanelCount,
  onChangeAppendPanelsMode,
  onChangeUseHybridBatchRender,
  onTrimPanelsToTarget,
  onAutoBindChapterPanels,
  onGeneratePanelStrip,
  onBatchGenerateChapterPanels,
  onAddManualPanel,
  onGenerateStoryboard,
  onGenerateChapterCover,
  onRunArtDirectionAndRhythm,
  onSelectPanelId,
  onChangeEditorMode,
  onToggleInkMode,
  onChangeInkColor,
  onOpenPoseBank,
  onChangeAdapterTab,
  onSelectOverlayId,
  onSelectBubbleId,
  onSelectReactionId,
  onChangeNewBubbleKind,
  onChangeNewBubbleSpeaker,
  onChangeNewBubbleText,
  onUpdateProject,
  onUpdateChapter,
  onScheduleChapterPatch,
  onDetectSurfaces,
  onUpscaleSelectedPanel,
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
  onBackToDraft,
  onOpenReader,
  onNotify,
}: WorkspaceStoryboardStageProps) {
  const liveReport = scrollFoldReport || analyzeScrollFoldAndRhythm(chapter);
  const scenes = chapter.plan?.scenes || [];
  const activeWear = (project.characterWearLedger || []).filter(
    (w) => w.active && w.fromChapter <= chapter.number,
  );
  const lutKeys = Object.keys(COLOR_SCRIPT_PRESETS) as ColorScriptLutTone[];
  const lutEnabled = chapter.colorScriptEnabled === true;

  return (
    <div className="space-y-6">
      {/* Top Storyboard Bar & Diagnostics */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-sheet border border-line rounded-xl p-5">
        <div>
          <h2 className="text-lg font-semibold text-ink">
            لوحات القصة المصورة وتركيب الحوار المستقل
            {chapter.panels.length > 0 && (
              <span className="text-xs font-normal text-muted mr-2 tabular-nums">
                (الحالي: {chapter.panels.length} لوحة)
              </span>
            )}
          </h2>
          <p className="text-xs text-muted mt-1">
            لا يُرسم أي نص داخل مولد الصور؛ فقاعات الحوار طبقة عربية مستقلة فوق الصورة.
          </p>
          {(() => {
            if (chapter.panels.length === 0) {
              const cost = estimateChapterImageCost(targetPanelCount, 0.18, "hybrid-2x");
              return (
                <p className="text-[11px] text-muted mt-1.5 tabular-nums">
                  تقدير فعلي (هجين تلقائي): {targetPanelCount} لوحة ≈ {cost.estimatedApiCalls} طلب صورة (
                  {cost.heroSingleImages} منفردة + {cost.pairedStrip2xCalls} شريط ثنائي +{" "}
                  {cost.reusedZeroCallPanels} إعادة)
                </p>
              );
            }
            const diag = analyzeChapterCameraAndCuts(chapter);
            const hybridCost = estimateChapterImageCost(chapter.panels.length, 0.18, "hybrid-2x");
            const warnings: string[] = [];
            if (diag.axisFlips.length > 0) warnings.push(`${diag.axisFlips.length} انقلاب محور 180°`);
            if (diag.monotoneRuns.length > 0) warnings.push(`${diag.monotoneRuns.length} تكرار زوايا`);
            if (diag.emptyActionPanels.length > 0) warnings.push(`${diag.emptyActionPanels.length} بلا وصف`);
            return (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted mt-2 pt-2 border-t border-line tabular-nums">
                <span>
                  التوليد الهجين:{" "}
                  <strong className="text-ink font-medium">{hybridCost.estimatedApiCalls}</strong> طلب/فصل (توفير{" "}
                  {hybridCost.savingsPercent}%)
                </span>
                <span className="text-line-strong">·</span>
                <span>
                  تنوّع الكاميرا: <strong className="text-ink font-medium">{diag.shotVarietyScore}%</strong> (
                  {diag.uniqueShotTypes} أنواع)
                </span>
                <span className="text-line-strong">·</span>
                <span>
                  قص تحريري: <strong className="text-ink font-medium">{diag.editorialCutsCount}</strong>
                </span>
                {warnings.length > 0 ? (
                  <>
                    <span className="text-line-strong">·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                      {warnings.join(" · ")}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-line-strong">·</span>
                    <span className="text-accent font-medium">محور 180° والزوايا سليمة</span>
                  </>
                )}
              </div>
            );
          })()}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted bg-paper border border-line rounded-md px-2.5 py-1.5">
            <span>عدد اللوحات</span>
            <select
              value={targetPanelCount}
              onChange={(e) => onChangeTargetPanelCount(Number(e.target.value))}
              className="bg-transparent text-ink font-semibold tabular-nums focus:outline-none cursor-pointer"
            >
              {[8, 10, 12, 13, 16, 18, 20, 24, 30, 36, 42, 48, 60].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span className="text-[10px] text-muted hidden sm:inline tabular-nums">
              ({getChapterLengthTier(targetPanelCount).heightEstimatePx})
            </span>
          </label>
          {chapter.panels.length > 0 && (
            <label className="flex items-center gap-1.5 text-[11px] text-muted bg-paper border border-line rounded-md px-2.5 py-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={appendPanelsMode}
                onChange={(e) => onChangeAppendPanelsMode(e.target.checked)}
                className="accent-accent"
              />
              <span>إضافة فوق الحالية</span>
            </label>
          )}
          {chapter.panels.length > targetPanelCount && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onTrimPanelsToTarget}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-amber-500/50 bg-amber-500/10 text-ink rounded-md hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <span>تقليص إلى {targetPanelCount} لوحة</span>
            </button>
          )}
          {chapter.panels.length > 0 && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onAutoBindChapterPanels}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5 text-accent" />
              <span>ربط شخصيات وأزياء الفصل تلقائيًا</span>
            </button>
          )}
          {chapter.panels.length > 0 && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                onUpdateChapter((ch) => ({ ...ch, panels: [] }));
                void patchProjectEntity({
                  projectId: project.id,
                  kind: "chapter",
                  chapterId: chapter.id,
                  patch: { panels: [] },
                  keepalive: true,
                });
                onSelectPanelId("");
                onNotify("تم مسح لوحات الفصل الحالية.");
              }}
              className="flex items-center gap-1 px-2.5 py-2 text-xs text-muted hover:text-red-700 dark:hover:text-red-400 border border-line rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>مسح اللوحات</span>
            </button>
          )}
          <label
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border border-line-strong bg-paper rounded-md text-ink cursor-pointer whitespace-nowrap select-none"
            title="يمنع التحويل التلقائي لمزود صور لا يدعم الصور المرجعية للشخصيات"
          >
            <input
              type="checkbox"
              checked={project.strictReferenceLock ?? true}
              onChange={(e) => {
                const nextVal = e.target.checked;
                onUpdateProject((prev) => ({
                  ...prev,
                  strictReferenceLock: nextVal,
                  updatedAt: new Date().toISOString().slice(0, 10),
                }));
                void patchProjectEntity({
                  projectId: project.id,
                  kind: "project-meta",
                  patch: { strictReferenceLock: nextVal },
                  keepalive: true,
                });
                onNotify(
                  nextVal
                    ? "تم تفعيل القفل الصارم لصور المراجع — لن يُحوَّل الرسم لمزود نصّي فقط."
                    : "تم إلغاء القفل الصارم — قد يتحول الرسم لمزود نصّي عند نفاد الحصة.",
                );
              }}
              className="accent-accent w-3.5 h-3.5"
            />
            <Lock className="w-3 h-3 text-accent shrink-0" />
            <span>قفل صارم للمراجع</span>
          </label>
          {chapter.panels.some((p) => !p.imageUrl) && (
            <>
              <label
                className="flex items-center gap-1.5 text-xs text-muted bg-paper border border-line rounded-md px-2.5 py-2 cursor-pointer"
                title="يدمج اللوحات العادية كأشرطة ثنائية (طلب واحد للوحتين) ويفرد لوحات الذروة لتوفير ~38% من الطلبات"
              >
                <input
                  type="checkbox"
                  checked={useHybridBatchRender}
                  onChange={(e) => onChangeUseHybridBatchRender(e.target.checked)}
                  className="accent-ink cursor-pointer"
                />
                <span>رسم هجين (لوحتان + ذروة مفردة)</span>
              </label>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => onGeneratePanelStrip(undefined, false)}
                title="توليد وقص حتى 3 لوحات متتالية في طلب واحد لتوفير الرصيد وثبات الإضاءة"
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-emerald-600/50 bg-emerald-500/10 text-ink rounded-md hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {busyAction === "strip-3x" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Columns2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <span>شريط 3 لوحات (طلب واحد)</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={onBatchGenerateChapterPanels}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-accent bg-accent/10 text-ink rounded-md hover:bg-accent/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {busyAction === "batch-images" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5 text-accent" />
                )}
                <span className="tabular-nums">
                  {(() => {
                    if (batchStatus) return `رسم اللوحات (${batchStatus.current}/${batchStatus.total})`;
                    const pending = chapter.panels.filter((p) => !p.imageUrl);
                    if (!useHybridBatchRender) return `رسم كل اللوحات المعلقة (${pending.length} طلب)`;
                    const plan = buildHybridRenderPlan(pending, "hybrid-2x");
                    return `رسم بالنظام الهجين (${pending.length} لوحة ≈ ${plan.estimatedCalls} طلب)`;
                  })()}
                </span>
              </button>
            </>
          )}
          {!isQuickMode && (
            <button
              type="button"
              onClick={onAddManualPanel}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة لوحة يدوية</span>
            </button>
          )}
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onGenerateStoryboard}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {busyAction === "storyboard" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>تحويل المسودة إلى {targetPanelCount} لوحة</span>
          </button>
        </div>
      </div>

      {/* Chapter Cover & Standard Panel Size */}
      <div className="bg-sheet border border-line rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 aspect-[2/3] rounded overflow-hidden border border-line bg-subtle shrink-0">
              <SafeImage
                src={chapter.coverImageUrl ?? null}
                alt={`غلاف الفصل ${chapter.number}`}
                className="w-full h-full object-cover"
                fallbackTitle="غلاف"
                fallbackSubtitle=""
              />
            </div>
            <div>
              <p className="text-xs font-semibold text-ink">
                غلاف الفصل (2:3) والمقاس القياسي الموحّد لكل لوحاته
              </p>
              <p className="text-[11px] text-muted mt-0.5">
                يُطبَّق المقاس تلقائيًا على القارئ وتصدير HTML/SVG وملفات ComfyUI وOpenAI.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onGenerateChapterCover}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "chapter-cover" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{chapter.coverImageUrl ? "إعادة توليد الغلاف" : "توليد غلاف الفصل (2:3)"}</span>
            </button>
            <label className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap">
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{chapter.coverImageUrl ? "تغيير الغلاف" : "رفع غلاف"}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    const dataUrl = String(reader.result);
                    const nowIso = new Date().toISOString();
                    onUpdateChapter((ch) => ({ ...ch, coverImageUrl: dataUrl, coverUpdatedAt: nowIso }));
                    void patchProjectEntity({
                      projectId: project.id,
                      kind: "chapter",
                      chapterId: chapter.id,
                      patch: { coverImageUrl: dataUrl, coverUpdatedAt: nowIso },
                      keepalive: true,
                    });
                    onNotify("تم تحديث غلاف الفصل العمودي (2:3).");
                  };
                  reader.readAsDataURL(f);
                  e.target.value = "";
                }}
              />
            </label>
            {project.seriesCoverUrl && chapter.coverImageUrl !== project.seriesCoverUrl && (
              <button
                type="button"
                onClick={() => {
                  const nowIso = new Date().toISOString();
                  onUpdateChapter((ch) => ({
                    ...ch,
                    coverImageUrl: project.seriesCoverUrl,
                    coverUpdatedAt: nowIso,
                  }));
                  void patchProjectEntity({
                    projectId: project.id,
                    kind: "chapter",
                    chapterId: chapter.id,
                    patch: { coverImageUrl: project.seriesCoverUrl, coverUpdatedAt: nowIso },
                    keepalive: true,
                  });
                  onNotify("تم تطبيق غلاف العمل الرسمي على هذا الفصل.");
                }}
                className="px-2.5 py-1.5 text-xs border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
              >
                استخدام غلاف العمل
              </button>
            )}
            {chapter.coverImageUrl && project.seriesCoverUrl !== chapter.coverImageUrl && (
              <button
                type="button"
                onClick={() => {
                  const nowIso = new Date().toISOString();
                  onUpdateProject((prev) => ({
                    ...prev,
                    seriesCoverUrl: chapter.coverImageUrl,
                    seriesCoverUpdatedAt: nowIso,
                    updatedAt: nowIso.slice(0, 10),
                  }));
                  void patchProjectEntity({
                    projectId: project.id,
                    kind: "project-meta",
                    patch: { seriesCoverUrl: chapter.coverImageUrl, seriesCoverUpdatedAt: nowIso },
                    keepalive: true,
                  });
                  onNotify("تم اعتماد هذا الغلاف كغلاف العمل الرسمي.");
                }}
                className="px-2.5 py-1.5 text-xs border border-line text-accent rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
              >
                اعتماد كغلاف للعمل
              </button>
            )}
            {chapter.coverImageUrl && (
              <button
                type="button"
                onClick={() => {
                  const nowIso = new Date().toISOString();
                  onUpdateChapter((ch) => ({ ...ch, coverImageUrl: null, coverUpdatedAt: nowIso }));
                  void patchProjectEntity({
                    projectId: project.id,
                    kind: "chapter",
                    chapterId: chapter.id,
                    patch: { coverImageUrl: null, coverUpdatedAt: nowIso },
                    keepalive: true,
                  });
                }}
                className="px-2.5 py-1.5 text-xs text-muted hover:text-red-700 rounded hover:bg-subtle cursor-pointer"
              >
                إزالة
              </button>
            )}
          </div>
        </div>

        {!isQuickMode && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-line text-xs">
            <div className="md:col-span-5 flex flex-col gap-1.5">
              <span className="text-muted font-medium">المقاس القياسي للفصل (Standard Panel Size)</span>
              <div className="flex items-center gap-2">
                <select
                  value={chapter.standardSize || "vertical-1080x1920"}
                  onChange={(e) => {
                    const nextSize = e.target.value as NonNullable<ChapterEntry["standardSize"]>;
                    onUpdateChapter((ch) => ({ ...ch, standardSize: nextSize }));
                    void patchProjectEntity({
                      projectId: project.id,
                      kind: "chapter",
                      chapterId: chapter.id,
                      patch: { standardSize: nextSize },
                      keepalive: true,
                    });
                  }}
                  className="flex-1 px-2.5 py-1.5 bg-paper border border-line rounded text-ink"
                >
                  {Object.entries(CHAPTER_SIZE_PRESETS).map(([key, spec]) => (
                    <option key={key} value={key}>
                      {spec.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const spec = resolveChapterSize(chapter.standardSize);
                    const unifiedPanels = chapter.panels.map((p) => ({
                      ...p,
                      panelFormat: spec.panelFormat,
                    }));
                    onUpdateChapter((ch) => ({ ...ch, panels: unifiedPanels }));
                    void patchProjectEntity({
                      projectId: project.id,
                      kind: "chapter",
                      chapterId: chapter.id,
                      patch: { panels: unifiedPanels },
                      keepalive: true,
                    });
                    onNotify(`تم توحيد كل لوحات الفصل على ${spec.label}.`);
                  }}
                  className="px-2.5 py-1.5 border border-line-strong text-ink rounded hover:bg-subtle whitespace-nowrap cursor-pointer"
                >
                  توحيد الكل
                </button>
              </div>
            </div>

            <label className="md:col-span-7 flex flex-col gap-1.5">
              <span className="text-muted font-medium">
                اقتباس أسلوب الحركة والكاميرا فقط (Style Grammar — بدون نسخ الشخصيات)
              </span>
              <input
                type="text"
                value={chapter.actionRefNote || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateChapter((ch) => ({ ...ch, actionRefNote: val }));
                  onScheduleChapterPatch(project.id, chapter.id, { actionRefNote: val });
                }}
                placeholder="مثال: زوايا منخفضة حادة، خطوط سرعة مائلة، تباين ظلال عالٍ، إيقاع قتال عمودي متسارع..."
                className="w-full px-2.5 py-1.5 bg-paper border border-line rounded text-ink"
              />
            </label>
          </div>
        )}
      </div>

      {/* Art Direction & 700px Scroll-Fold QA */}
      <div className="bg-sheet border border-line rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-ink">الإخراج الفني وفاحص الإيقاع</span>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded border tabular-nums ${
                liveReport.score >= 85
                  ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10"
                  : "border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10"
              }`}
            >
              {liveReport.score}/100 · {liveReport.estimatedFolds} طيّة هاتف (700px)
            </span>
            <button
              type="button"
              onClick={() => {
                const nextVal = !lutEnabled;
                onUpdateChapter((ch) => ({ ...ch, colorScriptEnabled: nextVal }));
                void patchProjectEntity({
                  projectId: project.id,
                  kind: "chapter",
                  chapterId: chapter.id,
                  patch: { colorScriptEnabled: nextVal },
                  keepalive: true,
                });
              }}
              className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                lutEnabled
                  ? "border-accent bg-accent/10 text-accent font-medium"
                  : "border-line text-muted hover:text-ink"
              }`}
            >
              {lutEnabled ? "فلتر الألوان مفعّل في القارئ" : "فلتر الألوان متوقف"}
            </button>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onRunArtDirectionAndRhythm}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {busyAction === "art-direction" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>فحص وإصلاح الإخراج والإيقاع</span>
          </button>
        </div>

        {scenes.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>مخطط الألوان الموحّد للمشاهد (اضغط على أي شريحة لتغيير الجو اللوني)</span>
            </div>
            <div className="flex items-stretch gap-1 overflow-x-auto pb-0.5">
              {scenes.map((sc, sIdx) => {
                const cs = sc.colorScript || inferSceneColorScriptLocal(sc);
                const lv = sc.lightVector || inferSceneLightVectorLocal(sc);
                return (
                  <button
                    key={sc.id || sIdx}
                    type="button"
                    title={`${sc.title} — ${cs.moodLabelAr} · الضوء: ${lv.labelAr} (اضغط للتبديل)`}
                    onClick={() => {
                      const curIdx = lutKeys.indexOf(cs.lutTone);
                      const nextTone = lutKeys[(curIdx + 1) % lutKeys.length];
                      onUpdateChapter((ch) => {
                        const nextScenes = (ch.plan?.scenes || []).map((item, idx) =>
                          idx === sIdx ? { ...item, colorScript: COLOR_SCRIPT_PRESETS[nextTone] } : item,
                        );
                        const nextPlan = { ...ch.plan, scenes: nextScenes, updatedAt: new Date().toISOString() };
                        void patchProjectEntity({
                          projectId: project.id,
                          kind: "chapter",
                          chapterId: ch.id,
                          patch: { plan: nextPlan },
                          keepalive: true,
                        });
                        return { ...ch, plan: nextPlan };
                      });
                    }}
                    className="min-w-[92px] flex-1 rounded-md px-2 py-1.5 text-right border border-line/60 hover:border-ink/40 transition-colors cursor-pointer"
                    style={{ backgroundColor: cs.paletteHex }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="inline-block w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: cs.accentHex }}
                      />
                      <span
                        className={`text-[10px] font-medium truncate ${
                          cs.lutTone === "daylight-clean" ? "text-slate-900" : "text-white"
                        }`}
                      >
                        م{sIdx + 1}: {cs.moodLabelAr}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeWear.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-line/60">
            <span className="text-[11px] text-muted">الذاكرة التراكمية (ملابس/جروح مستمرة):</span>
            {activeWear.map((w) => (
              <span
                key={w.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border border-rose-500/35 bg-rose-500/10 text-ink"
              >
                <span>
                  {w.characterName}: {w.conditionAr} (ف{w.fromChapter})
                </span>
                <button
                  type="button"
                  title="إنهاء الحالة / شفاء"
                  onClick={() => {
                    onUpdateProject((prev) => ({
                      ...prev,
                      characterWearLedger: (prev.characterWearLedger || []).map((entry) =>
                        entry.id === w.id ? { ...entry, active: false } : entry,
                      ),
                    }));
                  }}
                  className="text-muted hover:text-red-600 cursor-pointer leading-none px-0.5"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {liveReport.issues.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
            {liveReport.issues.slice(0, 5).map((issue, idx) => (
              <span
                key={`${issue.panelId}-${issue.code}-${idx}`}
                title={issue.suggestionAr}
                className={`px-2 py-0.5 rounded border ${
                  issue.severity === "warn"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                    : "border-line bg-paper text-muted"
                }`}
              >
                ل{issue.orderIndex}: {issue.messageAr.replace(/^اللوحة \d+\s*/, "")}
              </span>
            ))}
          </div>
        )}
      </div>

      {chapter.panels.length > 0 && chapter.panels.every((p) => !p.imageUrl) && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-ink">
              {chapter.panels.length > targetPanelCount
                ? `يوجد حاليًا ${chapter.panels.length} لوحة غير مرسومة (بينما العدد المختار هو ${targetPanelCount} لوحة).`
                : "خطوة «تحويل المسودة» تُنشئ السيناريو وتقطيع اللوحات والحوار فقط — الصور لم تُرسم بعد"}
            </p>
            <p className="text-[11px] text-muted">
              {chapter.panels.length > targetPanelCount
                ? `الأفضل الضغط على «إعادة توزيع الفصل على ${targetPanelCount} لوحة» ليغطي القوس كاملًا حتى النهاية المعلقة، أو «تقليص إلى ${targetPanelCount} الأولى».`
                : "لتوليد الصور الآن باستخدام مراجع الشخصيات والمواقع (تُستهلك حصة الرسم لكل لوحة)، اضغط زر رسم اللوحات المعلقة."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {chapter.panels.length > targetPanelCount && (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={onGenerateStoryboard}
                  className="px-3 py-2 text-xs font-medium border border-accent bg-accent/15 text-ink rounded-md hover:bg-accent/25 disabled:opacity-55 cursor-pointer whitespace-nowrap"
                >
                  إعادة توزيع الفصل على {targetPanelCount} لوحة (مع النهاية)
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={onTrimPanelsToTarget}
                  className="px-3 py-2 text-xs font-medium border border-amber-600/50 bg-paper text-ink rounded-md hover:bg-subtle disabled:opacity-55 cursor-pointer whitespace-nowrap"
                >
                  تقليص للـ {targetPanelCount} الأولى
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onBatchGenerateChapterPanels}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-55 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "batch-images" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span className="tabular-nums">
                {batchStatus
                  ? `جارٍ رسم اللوحات (${batchStatus.current}/${batchStatus.total})`
                  : `ابدأ رسم كل اللوحات الآن (${chapter.panels.filter((p) => !p.imageUrl).length})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {chapter.panels.length === 0 ? (
        <div className="bg-sheet border border-line rounded-xl p-12 text-center text-sm text-muted">
          لا توجد لوحات بعد لهذا الفصل. ولّد لوحات Storyboard من المسودة المعتمدة أعلاه.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <WorkspacePanelThumbnailsStrip
            project={project}
            chapter={chapter}
            selectedPanelId={selectedPanel?.id || ""}
            onSelectPanel={onSelectPanelId}
            resolvePanelNaturalRatio={resolvePanelNaturalRatio}
            onNaturalDimensions={onNaturalDimensions}
          />
          {selectedPanel && compiledPrompt && (
            <WorkspacePanelComposer
              project={project}
              chapter={chapter}
              selectedPanel={selectedPanel}
              compiledPrompt={compiledPrompt}
              isQuickMode={isQuickMode}
              busyAction={busyAction}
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
              onNaturalDimensions={onNaturalDimensions}
              onChangeEditorMode={onChangeEditorMode}
              onToggleInkMode={onToggleInkMode}
              onChangeInkColor={onChangeInkColor}
              onOpenPoseBank={onOpenPoseBank}
              onChangeAdapterTab={onChangeAdapterTab}
              onSelectOverlayId={onSelectOverlayId}
              onSelectBubbleId={onSelectBubbleId}
              onSelectReactionId={onSelectReactionId}
              onSelectPanelId={onSelectPanelId}
              onChangeNewBubbleKind={onChangeNewBubbleKind}
              onChangeNewBubbleSpeaker={onChangeNewBubbleSpeaker}
              onChangeNewBubbleText={onChangeNewBubbleText}
              onUpdateProject={onUpdateProject}
              onUpdateChapter={onUpdateChapter}
              onDetectSurfaces={onDetectSurfaces}
              onUpscaleSelectedPanel={onUpscaleSelectedPanel}
              onExpandStripAfterPanel={(pid) => onGeneratePanelStrip(pid, true)}
              onRequestImagePreview={onRequestImagePreview}
              onRegenerateWithQcFix={onRegenerateWithQcFix}
              onRunPanelVisualQc={onRunPanelVisualQc}
              onSendPanelToBridge={onSendPanelToBridge}
              onDownloadPanelKitZip={onDownloadPanelKitZip}
              onUploadPanelImage={onUploadPanelImage}
              onQuickAddSfx={onQuickAddSfx}
              onSplitSelectedPanel={onSplitSelectedPanel}
              onGenerateCharacterPortrait={onGenerateCharacterPortrait}
              onGenerateEnvRef={onGenerateEnvRef}
              onSmartPlaceCurrentPanel={onSmartPlaceCurrentPanel}
              onBatchAuditChapterBubbles={onBatchAuditChapterBubbles}
              onUpdateBubble={onUpdateBubble}
              onDeleteBubble={onDeleteBubble}
              onAddBubble={onAddBubble}
              onAddNameplateBubble={onAddNameplateBubble}
              onUpdateReactionSticker={onUpdateReactionSticker}
              onDeleteReactionSticker={onDeleteReactionSticker}
              onCopyText={onCopyText}
              onNotify={onNotify}
            />
          )}
        </div>
      )}

      <div className="pt-4 border-t border-line flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToDraft}
          className="px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
        >
          → الرجوع للخطة والمسودة
        </button>
        {onOpenReader && (
          <button
            type="button"
            onClick={onOpenReader}
            className="px-4 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer whitespace-nowrap"
          >
            ← التالي: معاينة الفصل في القارئ
          </button>
        )}
      </div>
    </div>
  );
}
