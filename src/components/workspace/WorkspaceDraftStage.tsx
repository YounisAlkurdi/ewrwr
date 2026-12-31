import { FileCode2, GitBranch, Loader2, Lock, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { extractBibleLocallyFromProject, mergeExtractedBible } from "../../lib/bibleExtractor";
import { autoBindPanelsToChapterBible } from "../../lib/chapterAutoBinder";
import {
  exportChapterToFountain,
  MANHWA_SCRIPT_TEMPLATE,
  type parseComicScript,
  scriptPanelsToStoryboard,
} from "../../lib/comicScriptEngine";
import type { computeLineDiff } from "../../lib/promptCompiler";
import { getChapterLengthTier } from "../../lib/smartChapterDirector";
import { patchProjectEntity } from "../../lib/storeSync";
import type {
  ChapterEntry,
  ChapterRevision,
  ContinuityIssue,
  StudioProject,
} from "../../types/studio";
import { WorkspaceContinuityAuditPanel } from "./WorkspaceContinuityAuditPanel";

type ParsedScriptResult = ReturnType<typeof parseComicScript>;
type DiffToken = ReturnType<typeof computeLineDiff>[number];

interface WorkspaceDraftStageProps {
  project: StudioProject;
  chapter: ChapterEntry;
  activeRevision?: ChapterRevision;
  isQuickMode: boolean;
  targetPanelCount: number;
  busyAction: string | null;
  showDiff: boolean;
  diffBaseId: string;
  diffTokens: DiffToken[];
  showScriptPreview: boolean;
  parsedScript: ParsedScriptResult;
  unsyncedBibleTotal: number;
  allIssues: ContinuityIssue[];
  onChangeTargetPanelCount: (count: number) => void;
  onChangeShowDiff: (updater: (prev: boolean) => boolean) => void;
  onChangeDiffBaseId: (id: string) => void;
  onToggleScriptPreview: () => void;
  onDraftChapter: () => void;
  onSyncBibleFromChapter: () => void;
  onAiAudit: () => void;
  onAutoFixContinuityIssues: () => void;
  onApproveCanonSnapshot: () => void;
  onGenerateStoryboard: () => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onUpdateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onScheduleChapterPatch: (projId: string, chapId: string, patch: Record<string, unknown>) => void;
  onSelectPanelId: (id: string) => void;
  onBackToPlan: () => void;
  onNextToStoryboard: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function WorkspaceDraftStage({
  project,
  chapter,
  activeRevision,
  isQuickMode,
  targetPanelCount,
  busyAction,
  showDiff,
  diffBaseId,
  diffTokens,
  showScriptPreview,
  parsedScript,
  unsyncedBibleTotal,
  allIssues,
  onChangeTargetPanelCount,
  onChangeShowDiff,
  onChangeDiffBaseId,
  onToggleScriptPreview,
  onDraftChapter,
  onSyncBibleFromChapter,
  onAiAudit,
  onAutoFixContinuityIssues,
  onApproveCanonSnapshot,
  onGenerateStoryboard,
  onUpdateProject,
  onUpdateChapter,
  onScheduleChapterPatch,
  onSelectPanelId,
  onBackToPlan,
  onNextToStoryboard,
  onNotify,
}: WorkspaceDraftStageProps) {
  return (
    <div id="ws-draft-section" className="space-y-6">
      <div className="bg-sheet border border-line rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base sm:text-lg font-semibold text-ink">ب. مسودة النص والإصدارات</h2>
            {chapter.revisions.length > 0 && (
              <select
                value={activeRevision?.id || ""}
                onChange={(e) => {
                  const nextActiveId = e.target.value;
                  onUpdateChapter((ch) => ({ ...ch, activeRevisionId: nextActiveId }));
                  void patchProjectEntity({
                    projectId: project.id,
                    kind: "chapter",
                    chapterId: chapter.id,
                    patch: { activeRevisionId: nextActiveId },
                    keepalive: true,
                  });
                }}
                className="px-2.5 py-1 text-xs bg-paper border border-line-strong rounded-md text-ink"
              >
                {chapter.revisions.map((r) => (
                  <option key={r.id} value={r.id}>
                    النسخة {r.revisionNumber} — {r.sourceLabel}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-muted bg-paper border border-line rounded-md px-2.5 py-1.5">
              <span>حجم اللوحات</span>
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
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onDraftChapter}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                chapter.plan.approvalStatus === "approved"
                  ? "bg-accent text-white dark:text-slate-950 hover:bg-accent-hover"
                  : "bg-subtle text-muted border border-line"
              }`}
            >
              {busyAction === "draft" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : chapter.plan.approvalStatus === "approved" ? (
                <GitBranch className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span>
                {chapter.plan.approvalStatus === "approved"
                  ? `توليد مسودة (${targetPanelCount} لوحة)`
                  : "مقفل حتى اعتماد الخطة"}
              </span>
            </button>

            {!isQuickMode && chapter.revisions.length >= 2 && (
              <button
                type="button"
                onClick={() => {
                  onChangeShowDiff((s) => !s);
                  if (!diffBaseId) {
                    const other = chapter.revisions.find((r) => r.id !== activeRevision?.id);
                    if (other) onChangeDiffBaseId(other.id);
                  }
                }}
                className="px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
              >
                {showDiff ? "إخفاء الفروق" : "مقارنة النسخ (Diff)"}
              </button>
            )}

            <button
              type="button"
              disabled={busyAction !== null || !activeRevision}
              onClick={onSyncBibleFromChapter}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
              title="استخراج الشخصيات والأزياء والمواقع من مسودة الفصل إلى الموسوعة مع احترام الحقول المقفلة"
            >
              {busyAction === "bible-sync" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-accent" />
              )}
              <span className="tabular-nums">
                تحديث الموسوعة
                {unsyncedBibleTotal > 0 ? ` (+${unsyncedBibleTotal})` : ""}
              </span>
            </button>

            {!isQuickMode && (
              <button
                type="button"
                disabled={busyAction !== null || !activeRevision}
                onClick={onAiAudit}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {busyAction === "audit" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>فحص الاستمرارية</span>
              </button>
            )}

            {activeRevision && (
              <button
                type="button"
                onClick={onApproveCanonSnapshot}
                className="px-3.5 py-2 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
              >
                اعتماد كـ Canon
              </button>
            )}
          </div>
        </div>

        {!activeRevision ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-muted">
              {chapter.plan.approvalStatus === "approved"
                ? "خطة الفصل معتمدة. يمكنك توليد أول نسخة مسودة الآن أو كتابة نصك يدويًا."
                : "للحفاظ على جودة السلسلة، اعتمد خطة الفصل في القسم بالأعلى قبل صياغة المسودة."}
            </p>
            <button
              type="button"
              onClick={() => {
                const nowIso = new Date().toISOString();
                const manualRev: ChapterRevision = {
                  id: `rev-${Date.now()}`,
                  revisionNumber: 1,
                  text: "المشهد 1:\n",
                  recapAfter: "",
                  createdAt: nowIso,
                  updatedAt: nowIso,
                  sourceLabel: "كتابة يدوية",
                  providerRunId: null,
                  approvalStatus: "pending",
                  note: "مسودة يدوية جديدة.",
                };
                const nextRevs = [manualRev];
                onUpdateChapter((ch) => ({
                  ...ch,
                  revisions: nextRevs,
                  activeRevisionId: manualRev.id,
                  status: "drafting",
                }));
                void patchProjectEntity({
                  projectId: project.id,
                  kind: "chapter",
                  chapterId: chapter.id,
                  patch: {
                    revisions: nextRevs,
                    activeRevisionId: manualRev.id,
                    status: "drafting",
                  },
                  keepalive: true,
                });
              }}
              className="px-4 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
            >
              بدء كتابة يدوية
            </button>
          </div>
        ) : showDiff ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className="tabular-nums">مقارنة النسخة الحالية ({activeRevision.revisionNumber}) مع:</span>
              <select
                value={diffBaseId}
                onChange={(e) => onChangeDiffBaseId(e.target.value)}
                className="px-2 py-1 bg-paper border border-line rounded text-ink"
              >
                {chapter.revisions
                  .filter((r) => r.id !== activeRevision.id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      النسخة {r.revisionNumber}
                    </option>
                  ))}
              </select>
            </div>
            <div className="border border-line rounded-lg overflow-hidden text-sm leading-loose font-display">
              {diffTokens.map((tok, i) => (
                <div
                  key={i}
                  className={`px-4 py-1 whitespace-pre-wrap ${
                    tok.type === "add"
                      ? "bg-emerald-500/12 text-emerald-900 dark:text-emerald-200"
                      : tok.type === "remove"
                        ? "bg-red-500/12 text-red-900 dark:text-red-200 line-through"
                        : "bg-paper/40 text-ink"
                  }`}
                >
                  <span className="inline-block w-5 text-xs font-mono-tabular opacity-60">
                    {tok.type === "add" ? "+" : tok.type === "remove" ? "−" : " "}
                  </span>
                  {tok.value || "\u00A0"}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {!isQuickMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-paper border border-line rounded-lg text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <FileCode2 className="w-3.5 h-3.5 text-accent" />
                    <span>محلّل سكربت المانهوا (Fountain-JS · MIT)</span>
                  </span>
                  <span className="text-muted tabular-nums">
                    {parsedScript.stats.panelCount} لوحات · {parsedScript.stats.dialogueCount} حوار ·{" "}
                    {parsedScript.stats.thoughtCount} مونولوج · {parsedScript.stats.narrationCount} سرد ·{" "}
                    {parsedScript.stats.sfxCount} مؤثر صوتي · متوسط {parsedScript.stats.avgWordsPerBubble} كلمة/فقاعة
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const nowIso = new Date().toISOString();
                      const nextRevs = chapter.revisions.map((r) =>
                        r.id === activeRevision.id
                          ? {
                              ...r,
                              updatedAt: nowIso,
                              text: r.text.trim()
                                ? `${r.text.trim()}\n\n${MANHWA_SCRIPT_TEMPLATE}`
                                : MANHWA_SCRIPT_TEMPLATE,
                            }
                          : r,
                      );
                      const nextEditedAfterCanon =
                        chapter.status === "canon" ? true : chapter.editedAfterCanon;
                      onUpdateChapter((ch) => ({
                        ...ch,
                        editedAfterCanon: nextEditedAfterCanon,
                        revisions: ch.revisions.map((r) =>
                          r.id === activeRevision.id
                            ? {
                                ...r,
                                updatedAt: nowIso,
                                text: r.text.trim()
                                  ? `${r.text.trim()}\n\n${MANHWA_SCRIPT_TEMPLATE}`
                                  : MANHWA_SCRIPT_TEMPLATE,
                              }
                            : r,
                        ),
                      }));
                      void patchProjectEntity({
                        projectId: project.id,
                        kind: "chapter",
                        chapterId: chapter.id,
                        patch: { editedAfterCanon: nextEditedAfterCanon, revisions: nextRevs },
                        keepalive: true,
                      });
                      onNotify("أُدرج قالب سكربت مانهوا جاهز بصيغة Fountain-JS.");
                    }}
                    className="px-2.5 py-1 border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
                  >
                    إدراج قالب مانهوا
                  </button>
                  {chapter.panels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const fnt = exportChapterToFountain(project, chapter);
                        const nowIso = new Date().toISOString();
                        const nextRevs = chapter.revisions.map((r) =>
                          r.id === activeRevision.id ? { ...r, text: fnt, updatedAt: nowIso } : r,
                        );
                        onUpdateChapter((ch) => ({
                          ...ch,
                          revisions: ch.revisions.map((r) =>
                            r.id === activeRevision.id ? { ...r, text: fnt, updatedAt: nowIso } : r,
                          ),
                        }));
                        void patchProjectEntity({
                          projectId: project.id,
                          kind: "chapter",
                          chapterId: chapter.id,
                          patch: { revisions: nextRevs },
                          keepalive: true,
                        });
                        onNotify("سُحبت لوحات الفصل وفقاعاته الحالية إلى سكربت Fountain قابل للتحرير.");
                      }}
                      className="px-2.5 py-1 border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
                    >
                      تحويل اللوحات لسكربت
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onToggleScriptPreview}
                    className={`px-2.5 py-1 border rounded cursor-pointer ${
                      showScriptPreview
                        ? "border-accent bg-accent/10 text-ink font-medium"
                        : "border-line-strong text-ink hover:bg-subtle"
                    }`}
                  >
                    {showScriptPreview ? "إخفاء المعاينة" : "معاينة اللوحات"}
                  </button>
                  <button
                    type="button"
                    disabled={parsedScript.panels.length === 0}
                    onClick={() => {
                      const localExtracted = extractBibleLocallyFromProject(project, chapter.id);
                      const merged = mergeExtractedBible(project, localExtracted, chapter.number);
                      const convertedRaw = scriptPanelsToStoryboard(
                        parsedScript.panels,
                        merged.project.characters,
                        merged.project.environments,
                        chapter.panels.length + 1,
                        merged.project,
                      );
                      const convertedBound = autoBindPanelsToChapterBible(
                        merged.project,
                        chapter.number,
                        chapter.plan,
                        convertedRaw,
                      ).panels;
                      const nextPanels = [...chapter.panels, ...convertedBound];
                      onUpdateProject((prev) => {
                        const prevMerged = mergeExtractedBible(prev, localExtracted, chapter.number).project;
                        return {
                          ...prevMerged,
                          chapters: prevMerged.chapters.map((c) =>
                            c.id === chapter.id ? { ...c, panels: [...c.panels, ...convertedBound] } : c,
                          ),
                          updatedAt: new Date().toISOString().slice(0, 10),
                        };
                      });
                      void patchProjectEntity({
                        projectId: project.id,
                        kind: "chapter",
                        chapterId: chapter.id,
                        patch: { panels: nextPanels },
                        keepalive: true,
                      });
                      if (convertedBound[0]) onSelectPanelId(convertedBound[0].id);
                      onNextToStoryboard();
                      onNotify(
                        merged.stats.addedCharacters > 0 || merged.stats.addedEnvironments > 0
                          ? `تم تحويل ${convertedBound.length} لوحة وربط شخصيات وأزياء الفصل (${merged.stats.addedCharacters} شخصيات، ${merged.stats.addedEnvironments} مواقع).`
                          : `تم تحويل ${convertedBound.length} لوحة وربطها بشخصيات وأزياء الفصل مباشرة.`,
                      );
                    }}
                    className="px-2.5 py-1 bg-accent text-white dark:text-slate-950 font-medium rounded hover:bg-accent-hover disabled:opacity-45 cursor-pointer"
                  >
                    استخراج لوحات فورًا ({parsedScript.stats.panelCount})
                  </button>
                </div>
              </div>
            )}

            {isQuickMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-paper border border-line rounded-lg text-xs">
                <span className="text-muted">
                  بعد مراجعة المسودة، حوّلها مباشرة إلى لوحات مع ربط شخصيات وأزياء الفصل تلقائيًا.
                </span>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={onGenerateStoryboard}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 bg-accent text-white dark:text-slate-950 font-medium rounded hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === "storyboard" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>تحويل المسودة للوحات الآن ({targetPanelCount})</span>
                </button>
              </div>
            )}

            {activeRevision.structuredBeats && activeRevision.structuredBeats.length > 0 && (
              <details className="bg-paper border border-line rounded-lg p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-ink select-none">
                  بطاقات النبضات المهيكلة الجاهزة للاستخراج الدقيق ({activeRevision.structuredBeats.length} لوحة — فصل الحضور عن الذكر خارج الكادر)
                </summary>
                <div className="mt-3 space-y-2 max-h-80 overflow-y-auto pl-1">
                  {activeRevision.structuredBeats.map((b) => (
                    <div key={`beat-${b.beatIndex}`} className="p-2.5 bg-sheet border border-line rounded-md space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink tabular-nums">
                          لوحة {b.beatIndex} · {b.locationName} ({b.shotType})
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          {b.visibleCharacters.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                              حاضر: {b.visibleCharacters.join("، ")}
                            </span>
                          )}
                          {b.handsOnlyCharacters && b.handsOnlyCharacters.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25">
                              أيدي فقط: {b.handsOnlyCharacters.join("، ")}
                            </span>
                          )}
                          {b.mentionedOffscreenCharacters && b.mentionedOffscreenCharacters.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                              خارج الكادر (لا يُرسم): {b.mentionedOffscreenCharacters.join("، ")}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-muted">
                        <strong className="text-ink">مقدمة:</strong> {b.foreground} ·{" "}
                        <strong className="text-ink">وسط:</strong> {b.midground} ·{" "}
                        <strong className="text-ink">خلفية:</strong> {b.background}
                      </p>
                      {(b.activePropName || b.screenOrDocumentContent?.bodyAr) && (
                        <p className="text-[11px] text-muted">
                          {b.activePropName && (
                            <span>
                              <strong className="text-ink">مقتنى:</strong> {b.activePropName} ({b.graspType || "rest"}){" "}
                            </span>
                          )}
                          {b.screenOrDocumentContent?.bodyAr && (
                            <span>
                              <strong className="text-ink">شاشة/وثيقة:</strong>{" "}
                              {b.screenOrDocumentContent.title ? `${b.screenOrDocumentContent.title}: ` : ""}
                              {b.screenOrDocumentContent.bodyAr}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </details>
            )}

            <textarea
              rows={14}
              value={activeRevision.text}
              onChange={(e) => {
                const val = e.target.value;
                const nowIso = new Date().toISOString();
                const nextRevs = chapter.revisions.map((r) =>
                  r.id === activeRevision.id ? { ...r, text: val, updatedAt: nowIso } : r,
                );
                onUpdateChapter((ch) => ({
                  ...ch,
                  editedAfterCanon: ch.status === "canon" ? true : ch.editedAfterCanon,
                  revisions: ch.revisions.map((r) =>
                    r.id === activeRevision.id ? { ...r, text: val, updatedAt: nowIso } : r,
                  ),
                }));
                onScheduleChapterPatch(project.id, chapter.id, {
                  editedAfterCanon: chapter.status === "canon" ? true : chapter.editedAfterCanon,
                  revisions: nextRevs,
                });
              }}
              placeholder={
                "اكتب سكربت المانهوا باستخدام ## لوحة 1، [لقطة: ...]، [مؤثر: تركيز]، > سرد، طارق: (همس) الحوار..."
              }
              className="w-full p-4 text-sm font-sans leading-loose bg-paper border border-line rounded-lg text-ink focus:outline-none focus:border-accent"
            />

            {!isQuickMode && showScriptPreview && parsedScript.panels.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                {parsedScript.panels.map((sp) => (
                  <div
                    key={`fnt-prev-${sp.panelNumber}`}
                    className="p-3 bg-paper border border-line rounded-lg space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink tabular-nums">
                        لوحة {sp.panelNumber}: {sp.title}
                      </span>
                      <span className="text-[11px] text-accent">{sp.shotType}</span>
                    </div>
                    {sp.actionLines.length > 0 && (
                      <p className="text-muted leading-relaxed">{sp.actionLines.join(" ")}</p>
                    )}
                    {sp.bubbles.length > 0 && (
                      <div className="space-y-1 pt-1 border-t border-line/60">
                        {sp.bubbles.map((b, bi) => (
                          <p key={bi} className="text-ink">
                            <span className="text-muted font-medium ml-1">
                              {b.kind === "sfx"
                                ? "[مؤثر]"
                                : b.kind === "narration"
                                  ? "[سرد]"
                                  : b.kind === "thought"
                                    ? `(${b.speaker || "فكرة"})`
                                    : `${b.speaker || "حوار"}${b.bubbleStyle === "shout" ? " (صرخة)" : b.bubbleStyle === "whisper" ? " (همس)" : ""}:`}
                            </span>
                            {b.text}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!isQuickMode && (
              <div>
                <label className="block text-xs font-medium text-muted mb-1">
                  ملخص الحالة بعد الفصل (يُحقن في سياق الفصل التالي فقط)
                </label>
                <input
                  type="text"
                  value={activeRevision.recapAfter}
                  onChange={(e) => {
                    const val = e.target.value;
                    const nowIso = new Date().toISOString();
                    const nextRevs = chapter.revisions.map((r) =>
                      r.id === activeRevision.id ? { ...r, recapAfter: val, updatedAt: nowIso } : r,
                    );
                    onUpdateChapter((ch) => ({
                      ...ch,
                      revisions: ch.revisions.map((r) =>
                        r.id === activeRevision.id ? { ...r, recapAfter: val, updatedAt: nowIso } : r,
                      ),
                    }));
                    onScheduleChapterPatch(project.id, chapter.id, { revisions: nextRevs });
                  }}
                  className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
                />
              </div>
            )}

            {!isQuickMode && activeRevision.ragCitations && activeRevision.ragCitations.length > 0 && (
              <p className="text-xs text-muted pt-2 border-t border-line leading-relaxed">
                <span className="font-medium text-ink">مصادر المعرفة المعتمدة المستخدمة (RAG):</span>{" "}
                {activeRevision.ragCitations.map((c) => `${c.title} (${c.licenseName})`).join(" · ")}
              </p>
            )}
          </div>
        )}
      </div>

      <WorkspaceContinuityAuditPanel
        allIssues={allIssues}
        busyAction={busyAction}
        hasDraftText={Boolean(activeRevision?.text?.trim())}
        onRunAiAudit={onAiAudit}
        onAutoFixIssues={onAutoFixContinuityIssues}
        onBackToPlan={onBackToPlan}
        onNextToStoryboard={onNextToStoryboard}
      />
    </div>
  );
}
