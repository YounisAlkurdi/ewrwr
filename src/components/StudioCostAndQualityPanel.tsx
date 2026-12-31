import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, DollarSign, RefreshCw, ShieldCheck } from "lucide-react";
import {
  type V2BudgetSummary,
  type V2CacheStats,
  type V2ChapterPipelineStatus,
  type V2JobStatus,
  type V2PipelineStage,
  type V2PreflightReport,
  fetchV2Budget,
  fetchV2CacheStats,
  fetchV2ChapterPipeline,
  fetchV2Preflight,
  updateV2Budget,
} from "../lib/v2ApiClient";
import type { StudioProject } from "../types/studio";

interface StudioCostAndQualityPanelProps {
  project: StudioProject;
  onNotify: (msg: string, isError?: boolean) => void;
}

const ISSUE_LABELS: Record<string, string> = {
  MISSING_ENVIRONMENT: "مكان مفقود",
  ENV_REF_MISSING: "مكان بلا صورة مرجعية",
  DELETED_OR_MISSING_ENV: "مكان محذوف أو غير موجود",
  SUB_ENV_MISMATCH: "معلم فرعي غير مطابق",
  EMPTY_VISUAL_DIRECTION: "وصف بصري فارغ",
  ARABIC_LEAK_IN_ENGLISH_PROMPT: "نص عربي داخل البرومبت الإنجليزي",
  PROP_GRASP_CONFLICT: "تعارض قبضة أداة",
  PROP_CARD_MISSING: "أداة بلا بطاقة مرجعية",
  DUPLICATE_BUBBLE_ID: "معرّف فقاعة مكرر",
  MISSING_BUBBLE_ID: "فقاعة بلا معرّف",
  EMPTY_BUBBLE_TEXT: "فقاعة فارغة",
  SCENE_ENV_JUMP: "قفز مكان داخل نفس المشهد",
  PROMPT_BUDGET_TRIMMED: "اختصار سقف التوكنز",
  BAD_IMAGE_DIMENSIONS: "أبعاد صورة غير طبيعية",
};

const PIPELINE_STAGE_LABELS: Record<V2PipelineStage, string> = {
  draft: "المسودة",
  bible: "الدليل",
  refs: "المراجع",
  storyboard: "القصة",
  panels: "اللوحات",
  qa: "الجودة",
  approved: "الاعتماد",
};

const JOB_STATUS_META: Record<V2JobStatus, { label: string; className: string }> = {
  pending: { label: "بانتظار", className: "border-line bg-sheet text-muted" },
  running: {
    label: "قيد التنفيذ",
    className: "border-sky-400/70 bg-sky-50/70 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300",
  },
  succeeded: {
    label: "مكتمل",
    className:
      "border-emerald-400/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300",
  },
  failed: {
    label: "فشل",
    className: "border-red-400/70 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300",
  },
  skipped: {
    label: "متخطى",
    className: "border-amber-400/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300",
  },
  cancelled: { label: "ملغى", className: "border-line-strong bg-subtle text-muted" },
};

export function StudioCostAndQualityPanel({
  project,
  onNotify,
}: StudioCostAndQualityPanelProps) {
  const [selectedChapterId, setSelectedChapterId] = useState<string>(() => {
    const ch0 = project.chapters.find((c) => c.number === 0);
    return ch0?.id ?? project.chapters[0]?.id ?? "";
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<V2CacheStats | null>(null);
  const [budget, setBudget] = useState<V2BudgetSummary | null>(null);
  const [budgetInput, setBudgetInput] = useState<string>("");
  const [preflight, setPreflight] = useState<V2PreflightReport | null>(null);
  const [pipeline, setPipeline] = useState<V2ChapterPipelineStatus | null>(null);

  const loadAll = useCallback(
    async (chapterId: string) => {
      setLoading(true);
      setError(null);
      try {
        const [cs, b] = await Promise.all([
          fetchV2CacheStats(),
          fetchV2Budget(project.id),
        ]);
        setCacheStats(cs);
        setBudget(b);
        setBudgetInput(b.maxUsd !== null ? String(b.maxUsd) : "");
        if (chapterId) {
          const [pf, pl] = await Promise.all([
            fetchV2Preflight(project.id, chapterId, 1350).catch(() => null),
            fetchV2ChapterPipeline(project.id, chapterId).catch(() => null),
          ]);
          setPreflight(pf);
          setPipeline(pl);
        } else {
          setPreflight(null);
          setPipeline(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "تعذّر تحميل بيانات الميزانية والجودة.");
      } finally {
        setLoading(false);
      }
    },
    [project.id],
  );

  useEffect(() => {
    void loadAll(selectedChapterId);
  }, [selectedChapterId, loadAll]);

  const handleSaveBudget = async () => {
    const parsed = Number(budgetInput.trim());
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("أدخل سقف ميزانية صحيحاً (0 أو أكثر بالدولار).");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const saved = await updateV2Budget(project.id, parsed);
      setBudget(saved);
      onNotify(`تم حفظ سقف الميزانية (${saved.maxUsd}$) للمشروع.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذّر حفظ الميزانية.";
      setError(msg);
      onNotify(msg, true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div className="flex items-start gap-2 p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 text-xs text-red-900 dark:text-red-100">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Budget & Cache Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <DollarSign className="w-4 h-4 text-accent" />
            <span>الميزانية وتوفير الكاش</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAll(selectedChapterId)}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-line rounded-md hover:bg-subtle text-muted hover:text-ink cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>
        </div>

        {cacheStats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
            <div className="p-3 rounded-lg border border-line bg-paper">
              <div className="text-[11px] text-muted">مدخلات الكاش</div>
              <div className="text-sm font-semibold mt-0.5">{cacheStats.totalEntries}</div>
            </div>
            <div className="p-3 rounded-lg border border-line bg-paper">
              <div className="text-[11px] text-muted">إصابات الكاش</div>
              <div className="text-sm font-semibold mt-0.5">{cacheStats.hits}</div>
            </div>
            <div className="p-3 rounded-lg border border-line bg-paper">
              <div className="text-[11px] text-muted">دمج متزامن</div>
              <div className="text-sm font-semibold mt-0.5">{cacheStats.coalesced}</div>
            </div>
            <div className="p-3 rounded-lg border border-line bg-paper">
              <div className="text-[11px] text-muted">نداءات موفَّرة</div>
              <div className="text-sm font-semibold mt-0.5 text-emerald-600 dark:text-emerald-400">
                {cacheStats.savedCalls}
              </div>
            </div>
          </div>
        )}

        <div className="p-4 rounded-xl border border-line bg-paper space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-ink">
                سقف الميزانية لمشروع «{project.title}»
              </h3>
              <p className="text-[11px] text-muted mt-0.5">
                يتوقف أي توليد جديد مدفوع تلقائياً عند بلوغ السقف، بينما تبقى عناصر الكاش مجانية ($0).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                step="0.1"
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                placeholder="مثال: 2.5"
                className="w-28 px-2.5 py-1.5 text-xs rounded-md border border-line bg-sheet text-ink tabular-nums"
              />
              <button
                type="button"
                onClick={() => void handleSaveBudget()}
                disabled={loading}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-accent hover:bg-accent-hover text-white cursor-pointer disabled:opacity-50"
              >
                حفظ السقف ($)
              </button>
            </div>
          </div>

          {budget && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-line text-xs tabular-nums">
              <div>
                <span className="text-muted block text-[11px]">المنفق</span>
                <strong>${budget.spentUsd.toFixed(4)}</strong>
              </div>
              <div>
                <span className="text-muted block text-[11px]">الموفَّر عبر الكاش</span>
                <strong className="text-emerald-600 dark:text-emerald-400">
                  ${budget.savedUsd.toFixed(4)}
                </strong>
              </div>
              <div>
                <span className="text-muted block text-[11px]">المتبقي</span>
                <strong>
                  {budget.remainingUsd !== null ? `$${budget.remainingUsd.toFixed(4)}` : "غير محدود"}
                </strong>
              </div>
              <div>
                <span className="text-muted block text-[11px]">محجوبة / مدفوعة</span>
                <strong>
                  {budget.blockedCalls} / {budget.chargedCalls}
                </strong>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Chapter Preflight & Pipeline Stage Inspector */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ShieldCheck className="w-4 h-4 text-accent" />
            <span>جاهزية اللوحات ومسار الإنتاج</span>
          </div>
          {project.chapters.length > 0 && (
            <select
              aria-label="اختيار الفصل للفحص"
              value={selectedChapterId}
              onChange={(e) => setSelectedChapterId(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-md border border-line bg-paper text-ink"
            >
              {project.chapters.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.number === 0 ? "الفصل الصفري" : `الفصل ${ch.number}`} — {ch.title}
                </option>
              ))}
            </select>
          )}
        </div>

        {project.chapters.length === 0 ? (
          <p className="text-xs text-muted p-4 rounded-xl border border-line bg-paper">
            لا توجد فصول في هذا المشروع بعد. أنشئ فصلاً من مساحة العمل لفحص جاهزية لوحاته.
          </p>
        ) : (
          <>
            {pipeline && (
              <div className="p-3.5 rounded-xl border border-line bg-paper space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">حالة خط إنتاج الفصل (7 مراحل)</span>
                  <span className="text-[11px] text-muted tabular-nums">
                    مكتمل: {pipeline.stages.filter((s) => s.status === "succeeded").length} /{" "}
                    {pipeline.stages.length}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
                  {pipeline.stages.map((st, idx) => {
                    const meta = JOB_STATUS_META[st.status] ?? JOB_STATUS_META.pending;
                    return (
                      <div
                        key={st.stage}
                        title={st.errorMessage ?? undefined}
                        className={`p-2 rounded-md border text-center space-y-0.5 ${meta.className}`}
                      >
                        <div className="text-[11px] font-semibold truncate">
                          {idx + 1}. {PIPELINE_STAGE_LABELS[st.stage] ?? st.stage}
                        </div>
                        <div className="text-[10px] opacity-90">{meta.label}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {preflight && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">لوحات جاهزة</div>
                    <div dir="ltr" className="text-sm font-semibold mt-0.5 text-right text-emerald-600 dark:text-emerald-400">
                      {preflight.readyPanels} / {preflight.totalPanels}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">لوحات محجوبة</div>
                    <div className="text-sm font-semibold mt-0.5 text-red-600 dark:text-red-400">
                      {preflight.blockedPanels}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">متوسط الجودة</div>
                    <div dir="ltr" className="text-sm font-semibold mt-0.5 text-right">
                      {preflight.averageScore} / 100
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">متوسط التوكنز للوحة</div>
                    <div className="text-sm font-semibold mt-0.5">
                      {preflight.totalPanels > 0
                        ? Math.round(preflight.totalEstimatedTokens / preflight.totalPanels)
                        : 0}
                    </div>
                  </div>
                </div>

                {Object.keys(preflight.issueCountsByCode).length > 0 && (
                  <div className="text-xs text-amber-800 dark:text-amber-300 flex flex-wrap gap-x-3 gap-y-1">
                    {Object.entries(preflight.issueCountsByCode).map(([code, count], idx) => (
                      <span key={code} className="tabular-nums">
                        {idx > 0 ? "· " : ""}
                        {ISSUE_LABELS[code] ?? code}: {count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
