import type React from "react";
import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Loader2, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import type { resolveChapterArcContext, validateChapterPlanAgainstArc } from "../../lib/arcChapterCausality";
import {
  COLOR_SCRIPT_PRESETS,
  inferSceneColorScriptLocal,
  inferSceneLightVectorLocal,
  LIGHT_DIRECTION_LABELS_AR,
} from "../../lib/artDirectionEngine";
import { getChapterLengthTier } from "../../lib/smartChapterDirector";
import { patchProjectEntity } from "../../lib/storeSync";
import type {
  ChapterEntry,
  ColorScriptLutTone,
  LightVectorDirection,
  StudioProject,
} from "../../types/studio";

type ChapterArcContext = ReturnType<typeof resolveChapterArcContext>;
type PlanCausalityReport = ReturnType<typeof validateChapterPlanAgainstArc>;

interface WorkspacePlanStageProps {
  project: StudioProject;
  chapter: ChapterEntry;
  targetPanelCount: number;
  busyAction: string | null;
  chapterArcContext: ChapterArcContext | null;
  planCausalityReport: PlanCausalityReport;
  newSceneTitle: string;
  newSceneLocation: string;
  newSceneClock: string;
  newSceneConflict: string;
  newSceneEntry: string;
  newSceneProps: string;
  onChangeTargetPanelCount: (count: number) => void;
  onChangeNewSceneTitle: (v: string) => void;
  onChangeNewSceneLocation: (v: string) => void;
  onChangeNewSceneClock: (v: string) => void;
  onChangeNewSceneConflict: (v: string) => void;
  onChangeNewSceneEntry: (v: string) => void;
  onChangeNewSceneProps: (v: string) => void;
  onGeneratePlan: () => void;
  onExtractAndLinkSideLandmarks: () => void;
  onAddManualScene: (e: React.FormEvent) => void;
  onUpdateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onScheduleChapterPatch: (projId: string, chapId: string, patch: Record<string, unknown>) => void;
  onGoToDraft: () => void;
  embedded?: boolean;
  defaultCollapsed?: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function WorkspacePlanStage({
  project,
  chapter,
  targetPanelCount,
  busyAction,
  chapterArcContext,
  planCausalityReport,
  newSceneTitle,
  newSceneLocation,
  newSceneClock,
  newSceneConflict,
  newSceneEntry,
  newSceneProps,
  onChangeTargetPanelCount,
  onChangeNewSceneTitle,
  onChangeNewSceneLocation,
  onChangeNewSceneClock,
  onChangeNewSceneConflict,
  onChangeNewSceneEntry,
  onChangeNewSceneProps,
  onGeneratePlan,
  onExtractAndLinkSideLandmarks,
  onAddManualScene,
  onUpdateChapter,
  onScheduleChapterPatch,
  onGoToDraft,
  embedded = false,
  defaultCollapsed = false,
  onNotify,
}: WorkspacePlanStageProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  useEffect(() => {
    setCollapsed(defaultCollapsed);
  }, [chapter.id, defaultCollapsed]);

  return (
    <section
      id="ws-plan-section"
      aria-label="خطة الفصل والمشاهد"
      className="bg-sheet border border-line rounded-xl p-5 sm:p-6 space-y-5"
    >
      <div className={`flex flex-wrap items-center justify-between gap-4 ${collapsed ? "" : "border-b border-line pb-4"}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-semibold text-ink tabular-nums">
              أ. خطة الفصل والمشاهد (إصدار {chapter.plan.version})
            </h2>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                chapter.plan.approvalStatus === "approved"
                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-400"
                  : "bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-400"
              }`}
            >
              {chapter.plan.approvalStatus === "approved" ? "معتمدة" : "بانتظار الاعتماد"}
            </span>
            <span className="text-xs text-muted tabular-nums">
              · {chapter.plan.scenes.length} مشاهد
            </span>
          </div>
          {collapsed && chapter.plan.objective ? (
            <p className="text-xs text-muted mt-1 line-clamp-1">{chapter.plan.objective}</p>
          ) : (
            <p className="text-xs text-muted mt-1">
              {chapter.plan.approvalStatus === "approved"
                ? "معتمدة — يُسمح بتوليد المسودة أدناه مباشرة"
                : "بانتظار الاعتماد — اعتمد الخطة لفتح توليد المسودة بالأسفل"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted bg-paper border border-line rounded-md px-2.5 py-1.5">
            <span>إيقاع اللوحات</span>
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
              ({getChapterLengthTier(
                chapter.plan.scenes.length > 0
                  ? chapter.plan.scenes.reduce((acc, s) => acc + Math.max(1, s.panelBudget || 0), 0)
                  : targetPanelCount,
              ).heightEstimatePx})
            </span>
          </label>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onGeneratePlan}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {busyAction === "plan" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>توليد خطة مقترحة ({targetPanelCount} لوحة)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const nextPlan: ChapterEntry["plan"] = {
                ...chapter.plan,
                approvalStatus: chapter.plan.approvalStatus === "approved" ? "pending" : "approved",
                updatedAt: new Date().toISOString(),
              };
              onUpdateChapter((ch) => ({ ...ch, plan: nextPlan }));
              void patchProjectEntity({
                projectId: project.id,
                kind: "chapter",
                chapterId: chapter.id,
                patch: { plan: nextPlan },
                keepalive: true,
              });
            }}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              chapter.plan.approvalStatus === "approved"
                ? "bg-emerald-700 text-white"
                : "bg-accent text-white dark:text-slate-950 hover:bg-accent-hover"
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span>{chapter.plan.approvalStatus === "approved" ? "خطة معتمدة" : "اعتماد خطة الفصل"}</span>
          </button>
          {embedded && (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "فتح تفاصيل خطة الفصل والمشاهد" : "طي تفاصيل خطة الفصل والمشاهد"}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium border border-line text-muted hover:text-ink hover:bg-subtle rounded-md cursor-pointer whitespace-nowrap"
            >
              <span>{collapsed ? "إظهار الخطة" : "طي الخطة"}</span>
              {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
      <div className="space-y-6">

      {chapterArcContext && (
        <div className="p-4 bg-paper border border-line rounded-lg space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-ink">مرجع القوس: {chapterArcContext.arcName}</span>
              {chapterArcContext.arcRangeLabel && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">{chapterArcContext.arcRangeLabel}</span>
                </>
              )}
              {chapterArcContext.chapterBeat && (
                <>
                  <span>·</span>
                  <span className="text-ink font-medium">
                    نبضة الفصل {chapter.number}: {chapterArcContext.chapterBeat.title}
                  </span>
                </>
              )}
            </div>
            {chapterArcContext.chapterBeat && (
              <button
                type="button"
                onClick={() => {
                  const beat = chapterArcContext.chapterBeat!;
                  const nextPlan: ChapterEntry["plan"] = {
                    ...chapter.plan,
                    objective: beat.plotBeat || chapter.plan.objective,
                    closingHook: beat.transitionOut || chapter.plan.closingHook,
                    arcFunction: chapterArcContext.scientificOrWorldRule || chapter.plan.arcFunction,
                    updatedAt: new Date().toISOString(),
                  };
                  onUpdateChapter((ch) => ({ ...ch, plan: nextPlan }));
                  void patchProjectEntity({
                    projectId: project.id,
                    kind: "chapter",
                    chapterId: chapter.id,
                    patch: { plan: nextPlan },
                    keepalive: true,
                  });
                  onNotify("تمت مزامنة هدف الفصل ونهاية التشويق مع نبضة القوس.");
                }}
                className="px-2.5 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer whitespace-nowrap"
              >
                مزامنة الهدف والتشويق من نبضة القوس
              </button>
            )}
          </div>
          {chapterArcContext.scientificOrWorldRule && (
            <p className="text-xs text-muted leading-relaxed">
              <span className="font-medium text-ink">قاعدة القوس الحاكمة:</span>{" "}
              {chapterArcContext.scientificOrWorldRule}
            </p>
          )}
          {chapterArcContext.chapterBeat && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-line text-xs text-muted leading-relaxed">
              <p>
                <span className="font-medium text-ink">نبضة المخطط:</span>{" "}
                {chapterArcContext.chapterBeat.plotBeat}
              </p>
              <p>
                <span className="font-medium text-ink">الجسر الزمني:</span>{" "}
                {chapterArcContext.chapterBeat.transitionIn || "—"} ←{" "}
                {chapterArcContext.chapterBeat.transitionOut || "—"}
              </p>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-muted mb-1">هدف الفصل</label>
          <textarea
            rows={2}
            value={chapter.plan.objective}
            onChange={(e) => {
              const nextPlan: ChapterEntry["plan"] = {
                ...chapter.plan,
                objective: e.target.value,
                updatedAt: new Date().toISOString(),
              };
              onUpdateChapter((ch) => ({
                ...ch,
                plan: { ...ch.plan, objective: nextPlan.objective, updatedAt: nextPlan.updatedAt },
              }));
              onScheduleChapterPatch(project.id, chapter.id, { plan: nextPlan });
            }}
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink leading-relaxed"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-muted mb-1">نهاية التشويق (Hook)</label>
          <textarea
            rows={2}
            value={chapter.plan.closingHook}
            onChange={(e) => {
              const nextPlan: ChapterEntry["plan"] = {
                ...chapter.plan,
                closingHook: e.target.value,
                updatedAt: new Date().toISOString(),
              };
              onUpdateChapter((ch) => ({
                ...ch,
                plan: { ...ch.plan, closingHook: nextPlan.closingHook, updatedAt: nextPlan.updatedAt },
              }));
              onScheduleChapterPatch(project.id, chapter.id, { plan: nextPlan });
            }}
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink leading-relaxed"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-line">
        <div>
          <h3 className="text-xs font-semibold text-ink mb-2">المعلومات المسموح بكشفها فقط</h3>
          <ul className="space-y-1 text-xs text-muted list-disc list-inside leading-relaxed">
            {chapter.plan.allowedReveals.length === 0 ? (
              <li>غير محددة بعد.</li>
            ) : (
              chapter.plan.allowedReveals.map((r, i) => <li key={i}>{r}</li>)
            )}
          </ul>
        </div>
        <div>
          <h3 className="text-xs font-semibold text-ink mb-2">شروط الاستمرارية الملزمة</h3>
          <ul className="space-y-1 text-xs text-muted list-disc list-inside leading-relaxed">
            {chapter.plan.continuityRequirements.length === 0 ? (
              <li>غير محددة بعد.</li>
            ) : (
              chapter.plan.continuityRequirements.map((r, i) => <li key={i}>{r}</li>)
            )}
          </ul>
        </div>
      </div>

      {planCausalityReport.issues.length > 0 && (
        <div className="p-3.5 bg-paper border border-amber-500/35 rounded-lg space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="tabular-nums">
              تنبيهات التسلسل الزمني والربط السببي ({planCausalityReport.issues.length})
            </span>
          </div>
          <ul className="space-y-1 text-xs text-muted list-disc list-inside leading-relaxed">
            {planCausalityReport.issues.map((iss) => (
              <li
                key={iss.id}
                className={iss.severity === "error" ? "text-red-700 dark:text-red-300 font-medium" : undefined}
              >
                <span className="font-medium text-ink">{iss.category}:</span> {iss.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="pt-2 border-t border-line space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">مشاهد الفصل المرتبة</h3>
          <button
            type="button"
            disabled={busyAction === "extract-landmarks"}
            onClick={onExtractAndLinkSideLandmarks}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-line bg-sheet text-ink hover:border-accent hover:text-accent transition-colors cursor-pointer disabled:opacity-50"
          >
            {busyAction === "extract-landmarks" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>استخراج وربط المعالم الجانبية</span>
          </button>
        </div>

        {chapter.plan.scenes.length === 0 ? (
          <p className="text-xs text-muted py-4">
            لا توجد مشاهد مخططة بعد. اضغط «توليد خطة مقترحة» لإنشاء مشاهد مبنية على حقائق عالمك.
          </p>
        ) : (
          <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
            {chapter.plan.scenes.map((sc, idx) => {
              const patchSceneField = (patch: Partial<typeof sc>) => {
                const nextScenes = chapter.plan.scenes.map((item) =>
                  item.id === sc.id ? { ...item, ...patch } : item,
                );
                const nextPlan: ChapterEntry["plan"] = {
                  ...chapter.plan,
                  scenes: nextScenes,
                  updatedAt: new Date().toISOString(),
                };
                onUpdateChapter((ch) => ({ ...ch, plan: nextPlan }));
                onScheduleChapterPatch(project.id, chapter.id, { plan: nextPlan });
              };
              const allSideLandmarks = project.environments.flatMap((env) =>
                (env.subLandmarks || []).map((sl) => ({ envName: env.name, sl })),
              );
              const selectedSet = new Set(sc.sideLandmarkIds || []);

              return (
                <div key={sc.id} className="p-4 bg-paper/50 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink tabular-nums">
                      {idx + 1}. {sc.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      {sc.clockTime && (
                        <span className="font-mono font-semibold text-ink tabular-nums">{sc.clockTime}</span>
                      )}
                      {sc.clockTime && <span>·</span>}
                      {typeof sc.panelBudget === "number" && sc.panelBudget > 0 && (
                        <>
                          <span className="font-medium text-accent tabular-nums">~{sc.panelBudget} لوحات</span>
                          <span>·</span>
                        </>
                      )}
                      <span>
                        {sc.locationName} · {sc.timeOfDay}
                        {sc.charactersInScene.length > 0 ? ` · ${sc.charactersInScene.join("، ")}` : ""}
                      </span>
                      <button
                        type="button"
                        aria-label="حذف المشهد"
                        onClick={() => {
                          const nextPlan: ChapterEntry["plan"] = {
                            ...chapter.plan,
                            scenes: chapter.plan.scenes.filter((x) => x.id !== sc.id),
                            updatedAt: new Date().toISOString(),
                          };
                          onUpdateChapter((ch) => ({
                            ...ch,
                            plan: {
                              ...ch.plan,
                              scenes: ch.plan.scenes.filter((x) => x.id !== sc.id),
                              updatedAt: nextPlan.updatedAt,
                            },
                          }));
                          void patchProjectEntity({
                            projectId: project.id,
                            kind: "chapter",
                            chapterId: chapter.id,
                            patch: { plan: nextPlan },
                            keepalive: true,
                          });
                        }}
                        className="p-1 text-muted hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-ink leading-relaxed">
                    <span className="text-muted">الصراع:</span> {sc.conflict}
                  </p>
                  <p className="text-xs text-ink leading-relaxed">
                    <span className="text-muted">التغير في نهاية المشهد:</span> {sc.outcomeShift}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-2 border-t border-line/70">
                    <label className="md:col-span-2 block">
                      <span className="block text-[11px] text-muted mb-1">التوقيت الساعي</span>
                      <input
                        type="text"
                        value={sc.clockTime || ""}
                        placeholder="23:54"
                        onChange={(e) => patchSceneField({ clockTime: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink font-mono tabular-nums"
                      />
                    </label>
                    <label className="md:col-span-5 block">
                      <span className="block text-[11px] text-muted mb-1">وسيلة الوصول والانتقال</span>
                      <input
                        type="text"
                        value={sc.entryTransition || ""}
                        placeholder="كيف وصلت الشخصية للموقع؟ (سيارة، ركض، درج...)"
                        onChange={(e) => patchSceneField({ entryTransition: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink"
                      />
                    </label>
                    <label className="md:col-span-5 block">
                      <span className="block text-[11px] text-muted mb-1">الأغراض المرئية الإلزامية</span>
                      <input
                        type="text"
                        value={(sc.requiredProps || []).join("، ")}
                        placeholder="شاشة الهاتف بالرسالة، التذكرة المخرومة، ساعة الجيب..."
                        onChange={(e) =>
                          patchSceneField({
                            requiredProps: e.target.value
                              .split(/[،,;]+/)
                              .map((x) => x.trim())
                              .filter(Boolean),
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink"
                      />
                    </label>
                    <label className="md:col-span-12 block">
                      <span className="block text-[11px] text-muted mb-1">الرابط السببي مع المشهد السابق</span>
                      <input
                        type="text"
                        value={sc.causalLink || ""}
                        placeholder="السبب الفيزيائي أو الزمني الذي دفع الشخصية من الحدث السابق إلى هذا المشهد..."
                        onChange={(e) => patchSceneField({ causalLink: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink"
                      />
                    </label>
                    <div className="md:col-span-12 space-y-1.5 pt-1 border-t border-line/50">
                      <label className="block">
                        <span className="block text-[11px] text-muted mb-1">
                          المعالم الجانبية والبيئية المرتبطة بالحبكة (مثل: موقف سيارات خارجي، شارع فرعي، درج طوارئ...)
                        </span>
                        <input
                          type="text"
                          value={sc.sideLandmarkNotes || ""}
                          placeholder="موقف سيارات مظلم، رصيف مبلل، بوابة جانبية صدئة..."
                          onChange={(e) => patchSceneField({ sideLandmarkNotes: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink"
                        />
                      </label>
                      {allSideLandmarks.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[10px] text-muted">ربط مباشر من الموسوعة:</span>
                          {allSideLandmarks.map(({ envName, sl }) => {
                            const active = selectedSet.has(sl.id);
                            return (
                              <button
                                key={sl.id}
                                type="button"
                                onClick={() => {
                                  const nextIds = active
                                    ? (sc.sideLandmarkIds || []).filter((id) => id !== sl.id)
                                    : Array.from(new Set([...(sc.sideLandmarkIds || []), sl.id]));
                                  patchSceneField({ sideLandmarkIds: nextIds });
                                }}
                                title={`تابع للموقع: ${envName}${sl.referenceUrl ? " · مرجع جاهز" : " · بانتظار توليد المرجع"}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                                  active
                                    ? "bg-accent/15 border-accent text-accent font-medium"
                                    : "bg-sheet border-line text-muted hover:text-ink hover:border-ink/40"
                                }`}
                              >
                                <span>{sl.name}</span>
                                {sl.referenceUrl && <Check className="w-3 h-3" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-2">
                        <label className="md:col-span-6 block">
                          <span className="block text-[11px] text-muted mb-1">
                            اتجاه الضوء الرئيسي (Master Light Vector)
                          </span>
                          <select
                            value={(sc.lightVector || inferSceneLightVectorLocal(sc)).direction}
                            onChange={(e) => {
                              const dir = e.target.value as LightVectorDirection;
                              const prev = sc.lightVector || inferSceneLightVectorLocal(sc);
                              patchSceneField({
                                lightVector: {
                                  ...prev,
                                  direction: dir,
                                  labelAr: `${LIGHT_DIRECTION_LABELS_AR[dir]} — ${prev.colorAr}`,
                                },
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink"
                          >
                            {(Object.keys(LIGHT_DIRECTION_LABELS_AR) as LightVectorDirection[]).map((dir) => (
                              <option key={dir} value={dir}>
                                {LIGHT_DIRECTION_LABELS_AR[dir]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="md:col-span-6 block">
                          <span className="flex items-center gap-1.5 text-[11px] text-muted mb-1">
                            <span
                              className="inline-block w-2.5 h-2.5 rounded-full border border-line"
                              style={{
                                backgroundColor: (sc.colorScript || inferSceneColorScriptLocal(sc)).accentHex,
                              }}
                            />
                            <span>مخطط الألوان (Color Script)</span>
                          </span>
                          <select
                            value={(sc.colorScript || inferSceneColorScriptLocal(sc)).lutTone}
                            onChange={(e) => {
                              const tone = e.target.value as ColorScriptLutTone;
                              patchSceneField({ colorScript: COLOR_SCRIPT_PRESETS[tone] });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs bg-sheet border border-line rounded text-ink"
                          >
                            {(Object.keys(COLOR_SCRIPT_PRESETS) as ColorScriptLutTone[]).map((tone) => (
                              <option key={tone} value={tone}>
                                {COLOR_SCRIPT_PRESETS[tone].moodLabelAr}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <form onSubmit={onAddManualScene} className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-2">
          <input
            type="text"
            value={newSceneTitle}
            onChange={(e) => onChangeNewSceneTitle(e.target.value)}
            placeholder="عنوان مشهد جديد يدويًا..."
            className="md:col-span-4 px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
          <input
            type="text"
            value={newSceneLocation}
            onChange={(e) => onChangeNewSceneLocation(e.target.value)}
            placeholder="الموقع"
            className="md:col-span-2 px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
          <input
            type="text"
            value={newSceneClock}
            onChange={(e) => onChangeNewSceneClock(e.target.value)}
            placeholder="التوقيت (23:54)"
            className="md:col-span-2 px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink font-mono tabular-nums"
          />
          <input
            type="text"
            value={newSceneConflict}
            onChange={(e) => onChangeNewSceneConflict(e.target.value)}
            placeholder="الصراع الرئيسي في المشهد..."
            className="md:col-span-4 px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
          <input
            type="text"
            value={newSceneEntry}
            onChange={(e) => onChangeNewSceneEntry(e.target.value)}
            placeholder="وسيلة الوصول (سيارة، ركض، درج...)"
            className="md:col-span-5 px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
          <input
            type="text"
            value={newSceneProps}
            onChange={(e) => onChangeNewSceneProps(e.target.value)}
            placeholder="الأغراض المرئية الإلزامية (مفصولة بفاصلة)..."
            className="md:col-span-5 px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
          <button
            type="submit"
            className="md:col-span-2 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
          >
            إضافة مشهد
          </button>
        </form>
      </div>

      {!embedded && (
        <div className="pt-4 border-t border-line flex items-center justify-between gap-3">
          <span className="text-xs text-muted">انتهيت من خطة الفصل؟ انتقل مباشرة للمرحلة التالية.</span>
          <button
            type="button"
            onClick={onGoToDraft}
            className="px-4 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer whitespace-nowrap"
          >
            ← التالي: المسودة والتدقيق
          </button>
        </div>
      )}
      </div>
      )}
    </section>
  );
}
