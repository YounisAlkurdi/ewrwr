import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  DollarSign,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  type V2BenchmarkResponse,
  type V2BudgetSummary,
  type V2CacheStats,
  type V2ChapterPipelineStatus,
  type V2CompareResponse,
  type V2CutoverStatus,
  type V2Health,
  type V2JobStatus,
  type V2MigrationReport,
  type V2PipelineStage,
  type V2PreflightReport,
  applyV2Migration,
  fetchV2Benchmark,
  fetchV2Budget,
  fetchV2CacheStats,
  fetchV2ChapterPipeline,
  fetchV2CutoverStatus,
  fetchV2Health,
  fetchV2MigrationCompare,
  fetchV2Preflight,
  runV2MigrationDryRun,
  updateV2Budget,
} from "../lib/v2ApiClient";
import type { StudioProject } from "../types/studio";

interface V2CoreConsoleModalProps {
  project: StudioProject;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type ConsoleTab = "sync" | "preflight" | "cost";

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
  bible: "الكتاب",
  refs: "المراجع",
  storyboard: "القصة",
  panels: "اللوحات",
  qa: "الجودة",
  approved: "الاعتماد",
};

const JOB_STATUS_META: Record<V2JobStatus, { label: string; className: string }> = {
  pending: {
    label: "بانتظار",
    className: "border-line bg-sheet text-muted",
  },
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
  cancelled: {
    label: "ملغى",
    className: "border-line-strong bg-subtle text-muted",
  },
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function V2CoreConsoleModal({ project, onClose, onNotify }: V2CoreConsoleModalProps) {
  const [tab, setTab] = useState<ConsoleTab>("sync");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [health, setHealth] = useState<V2Health | null>(null);
  const [compare, setCompare] = useState<V2CompareResponse | null>(null);
  const [benchmark, setBenchmark] = useState<V2BenchmarkResponse | null>(null);
  const [cutover, setCutover] = useState<V2CutoverStatus | null>(null);
  const [migrationReport, setMigrationReport] = useState<{
    mode: "dry-run" | "apply";
    report: V2MigrationReport;
  } | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);

  const [selectedChapterId, setSelectedChapterId] = useState<string>(() => {
    const ch0 = project.chapters.find((c) => c.number === 0);
    return ch0?.id ?? project.chapters[0]?.id ?? "";
  });
  const [preflight, setPreflight] = useState<V2PreflightReport | null>(null);
  const [pipeline, setPipeline] = useState<V2ChapterPipelineStatus | null>(null);
  const [preflightMissingProject, setPreflightMissingProject] = useState(false);

  const [cacheStats, setCacheStats] = useState<V2CacheStats | null>(null);
  const [budget, setBudget] = useState<V2BudgetSummary | null>(null);
  const [budgetInput, setBudgetInput] = useState<string>("");

  const loadSyncData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, cmp, cs, bench, cut] = await Promise.all([
        fetchV2Health(),
        fetchV2MigrationCompare(),
        fetchV2CacheStats(),
        fetchV2Benchmark().catch(() => null),
        fetchV2CutoverStatus().catch(() => null),
      ]);
      setHealth(h);
      setCompare(cmp);
      setCacheStats(cs);
      setBenchmark(bench);
      setCutover(cut);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر الاتصال بالنواة v2.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPreflight = useCallback(
    async (chapterId: string) => {
      if (!chapterId) {
        setPreflight(null);
        setPipeline(null);
        return;
      }
      setLoading(true);
      setError(null);
      setPreflightMissingProject(false);
      try {
        const cmp = await fetchV2MigrationCompare();
        setCompare(cmp);
        const match = cmp.projects.find((p) => p.id === project.id);
        if (!match?.v2) {
          setPreflight(null);
          setPipeline(null);
          setPreflightMissingProject(true);
          return;
        }
        const [pf, pl] = await Promise.all([
          fetchV2Preflight(project.id, chapterId, 1350),
          fetchV2ChapterPipeline(project.id, chapterId).catch(() => null),
        ]);
        setPreflight(pf);
        setPipeline(pl);
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404) {
          setPreflight(null);
          setPipeline(null);
          setPreflightMissingProject(true);
        } else {
          setError(err instanceof Error ? err.message : "تعذّر تشغيل الفحص المسبق.");
        }
      } finally {
        setLoading(false);
      }
    },
    [project.id],
  );

  const loadCostData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cs, b] = await Promise.all([fetchV2CacheStats(), fetchV2Budget(project.id)]);
      setCacheStats(cs);
      setBudget(b);
      setBudgetInput(b.maxUsd !== null ? String(b.maxUsd) : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر قراءة بيانات الميزانية والكاش.");
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    if (tab === "sync") void loadSyncData();
    if (tab === "preflight") void loadPreflight(selectedChapterId);
    if (tab === "cost") void loadCostData();
  }, [tab, selectedChapterId, loadSyncData, loadPreflight, loadCostData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleDryRun = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await runV2MigrationDryRun();
      setMigrationReport({ mode: "dry-run", report: res.report });
      onNotify("اكتمل الفحص التجريبي (Dry-Run) دون تعديل أي ملف.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "فشل الفحص التجريبي.";
      setError(msg);
      onNotify(msg, true);
    } finally {
      setLoading(false);
    }
  };

  const handleApplyMigration = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await applyV2Migration();
      setMigrationReport({ mode: "apply", report: res.report });
      setConfirmApply(false);
      await loadSyncData();
      onNotify("تم ترحيل النسخة النظيفة إلى SQLite v2 بأمان دون تعديل v1.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "فشل الترحيل إلى v2.";
      setError(msg);
      onNotify(msg, true);
    } finally {
      setLoading(false);
    }
  };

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="مركز النواة النظيفة v2"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-sheet border border-line-strong rounded-xl shadow-2xl overflow-hidden text-ink">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-line bg-paper">
          <div className="flex items-center gap-2.5 min-w-0">
            <Database className="w-4 h-4 text-accent shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-ink truncate">
                مركز النواة النظيفة v2 — SQLite والأتمتة
              </h2>
              <p className="text-[11px] text-muted truncate">
                معزول عن v1 بالكامل · ملف data/studio-store.json لا يُعدَّل أبداً
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (tab === "sync") void loadSyncData();
                if (tab === "preflight") void loadPreflight(selectedChapterId);
                if (tab === "cost") void loadCostData();
              }}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-line hover:bg-subtle text-muted hover:text-ink cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 rounded-md hover:bg-subtle text-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-1 px-5 pt-3 border-b border-line bg-paper">
          {(
            [
              { id: "sync", label: "التطابق والترحيل", icon: Database },
              { id: "preflight", label: "الفحص المسبق للوحات", icon: ShieldCheck },
              { id: "cost", label: "الميزانية والكاش", icon: DollarSign },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? "border-accent text-ink"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 text-xs text-red-900 dark:text-red-100">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* TAB 1: SYNC & MIGRATION */}
          {tab === "sync" && (
            <div className="space-y-4">
              {health && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">المحرك</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums">
                      v2 · مخطط {health.schemaVersion}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">مشاريع في v2</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums">
                      {health.projectsCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">عناصر الكاش</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums">
                      {health.cacheEntries}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">حالة التطابق</div>
                    <div className="text-sm font-semibold mt-0.5">
                      {compare?.allInSync ? (
                        <span className="text-emerald-600 dark:text-emerald-400">متطابق 100%</span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400">بحاجة ترحيل</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg border border-line bg-paper">
                <div className="text-xs text-muted flex-1 min-w-[240px]">
                  الترحيل يقرأ <span className="font-mono-tabular text-ink">studio-store.json</span>{" "}
                  للقراءة فقط وينسخه إلى <span className="font-mono-tabular text-ink">studio-v2.sqlite</span>{" "}
                  مع إزالة التكرار العربي وحفظ شواهد الحذف.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleDryRun()}
                    disabled={loading}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-line-strong hover:bg-subtle text-ink cursor-pointer disabled:opacity-50"
                  >
                    فحص تجريبي (Dry-Run)
                  </button>
                  {!confirmApply ? (
                    <button
                      type="button"
                      onClick={() => setConfirmApply(true)}
                      disabled={loading}
                      className="px-3 py-1.5 text-xs font-medium rounded-md bg-accent hover:bg-accent-hover text-white cursor-pointer disabled:opacity-50"
                    >
                      ترحيل إلى v2 الآن
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleApplyMigration()}
                        disabled={loading}
                        className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                      >
                        تأكيد الترحيل الآمن
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmApply(false)}
                        className="px-2.5 py-1.5 text-xs rounded-md border border-line hover:bg-subtle text-muted cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {migrationReport && (
                <div className="p-3.5 rounded-lg border border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {migrationReport.mode === "dry-run"
                        ? "نتيجة الفحص التجريبي (لم يُحفَظ شيء بعد)"
                        : "نتيجة الترحيل الفعلي إلى studio-v2.sqlite"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs tabular-nums">
                    <div>المشاريع: <strong>{migrationReport.report.projectsMigrated}</strong></div>
                    <div>الفصول: <strong>{migrationReport.report.chaptersMigrated}</strong></div>
                    <div>اللوحات: <strong>{migrationReport.report.panelsMigrated}</strong></div>
                    <div>روابط سحابية: <strong>{migrationReport.report.preservedCloudUrls}</strong></div>
                    <div>تحذيرات: <strong>{migrationReport.report.warnings.length}</strong></div>
                  </div>
                </div>
              )}

              {cutover && (
                <div className="p-3.5 rounded-lg border border-line bg-paper space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-ink">
                      جاهزية الاعتماد النهائي وأرشفة v1 للقراءة فقط
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        cutover.readyForReadOnlyV1Archive
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {cutover.readyForReadOnlyV1Archive
                        ? "جاهز للأرشفة الآمنة"
                        : "ملاحظات متبقية قبل الأرشفة"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {cutover.checks.map((chk) => (
                      <div
                        key={chk.id}
                        className="flex items-start gap-2 p-2.5 rounded-md border border-line/70 bg-sheet/60"
                      >
                        {chk.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-ink">{chk.label}</div>
                          <div className="text-[11px] text-muted leading-snug mt-0.5">
                            {chk.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted border-t border-line/60">
                    <span>
                      حجم قاعدة v2:{" "}
                      <span dir="ltr" className="inline-block font-mono-tabular text-ink">
                        {formatBytes(cutover.v2DbBytes)}
                      </span>
                    </span>
                    <span className="truncate">
                      تبعية v1 متبقية: {cutover.remainingV1Dependencies[0] ?? "لا توجد"}
                    </span>
                  </div>
                </div>
              )}

              {benchmark && (
                <div className="p-3.5 rounded-lg border border-line bg-paper space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-ink">
                      قياس الأداء وحجم النقل الفعلي (v1 JSON مقابل v2 SQLite)
                    </div>
                    {benchmark.payloadReductionPct !== null && (
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        تقليل حجم نقل لوحة واحدة:{" "}
                        <span dir="ltr" className="inline-block">
                          {benchmark.payloadReductionPct}%
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                    <div className="p-2.5 rounded-md border border-line bg-sheet">
                      <div className="text-[11px] text-muted">v1 ملف كامل</div>
                      <div dir="ltr" className="font-semibold mt-0.5 text-right">
                        {formatBytes(benchmark.v1.bytes)}
                      </div>
                      <div dir="ltr" className="text-[11px] text-muted text-right">
                        {benchmark.v1.readMs} ms
                      </div>
                    </div>
                    <div className="p-2.5 rounded-md border border-line bg-sheet">
                      <div className="text-[11px] text-muted">v2 قائمة المشاريع</div>
                      <div dir="ltr" className="font-semibold mt-0.5 text-right">
                        {formatBytes(benchmark.v2.listBytes)}
                      </div>
                      <div dir="ltr" className="text-[11px] text-muted text-right">
                        {benchmark.v2.listMs} ms
                      </div>
                    </div>
                    <div className="p-2.5 rounded-md border border-line bg-sheet">
                      <div className="text-[11px] text-muted">v2 لقطة مشروع</div>
                      <div dir="ltr" className="font-semibold mt-0.5 text-right">
                        {formatBytes(benchmark.v2.snapshotBytes)}
                      </div>
                      <div dir="ltr" className="text-[11px] text-muted text-right">
                        {benchmark.v2.snapshotMs} ms
                      </div>
                    </div>
                    <div className="p-2.5 rounded-md border border-line bg-sheet">
                      <div className="text-[11px] text-muted">v2 لوحة واحدة</div>
                      <div dir="ltr" className="font-semibold mt-0.5 text-right text-emerald-600 dark:text-emerald-400">
                        {formatBytes(benchmark.v2.singlePanelBytes)}
                      </div>
                      <div dir="ltr" className="text-[11px] text-muted text-right">
                        {benchmark.v2.singlePanelMs} ms
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {compare && (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-paper text-muted border-b border-line">
                      <tr>
                        <th className="px-3 py-2 font-medium">المشروع</th>
                        <th className="px-3 py-2 font-medium">الفصول (v1 / v2)</th>
                        <th className="px-3 py-2 font-medium">اللوحات (v1 / v2)</th>
                        <th className="px-3 py-2 font-medium">الأماكن (v1 / v2)</th>
                        <th className="px-3 py-2 font-medium">الأدوات (v1 / v2)</th>
                        <th className="px-3 py-2 font-medium">روابط سحابية</th>
                        <th className="px-3 py-2 font-medium">الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {compare.projects.map((p) => (
                        <tr key={p.id} className="hover:bg-subtle/40">
                          <td className="px-3 py-2 font-medium text-ink">{p.title}</td>
                          <td className="px-3 py-2">{p.v1.chapters} / {p.v2?.chapters ?? 0}</td>
                          <td className="px-3 py-2">{p.v1.panels} / {p.v2?.panels ?? 0}</td>
                          <td className="px-3 py-2">{p.v1.environments} / {p.v2?.environments ?? 0}</td>
                          <td className="px-3 py-2">{p.v1.propCards} / {p.v2?.propCards ?? 0}</td>
                          <td className="px-3 py-2">{p.v1.cloudUrls} / {p.v2?.cloudUrls ?? 0}</td>
                          <td className="px-3 py-2">
                            {p.inSync ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">متطابق</span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400 font-medium">غير مرحّل</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PREFLIGHT */}
          {tab === "preflight" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label htmlFor="v2-chapter-select" className="text-xs text-muted">
                    الفصل:
                  </label>
                  <select
                    id="v2-chapter-select"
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
                </div>
              </div>

              {preflightMissingProject && (
                <div className="p-4 rounded-lg border border-line bg-paper flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-muted">
                    هذا المشروع لم يُرحَّل بعد إلى قاعدة <span className="font-mono-tabular text-ink">studio-v2.sqlite</span>.
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab("sync")}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-accent hover:bg-accent-hover text-white cursor-pointer"
                  >
                    انتقل للترحيل الآمن
                  </button>
                </div>
              )}

              {pipeline && (
                <div className="p-3.5 rounded-lg border border-line bg-paper space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-ink">
                      حالة خط إنتاج الفصل (7 مراحل حية في SQLite v2)
                    </div>
                    <span className="text-[11px] text-muted tabular-nums">
                      مكتمل:{" "}
                      {pipeline.stages.filter((s) => s.status === "succeeded").length} /{" "}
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
                          {st.attempts > 0 && (
                            <div className="text-[10px] opacity-75 tabular-nums">
                              محاولات: {st.attempts}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {pipeline.stages.some((s) => s.errorMessage) && (
                    <div className="space-y-1 pt-1 border-t border-line/60">
                      {pipeline.stages
                        .filter((s) => s.errorMessage)
                        .map((s) => (
                          <div
                            key={`${s.stage}-err`}
                            className="text-[11px] text-red-700 dark:text-red-300"
                          >
                            <strong>{PIPELINE_STAGE_LABELS[s.stage] ?? s.stage}:</strong>{" "}
                            {s.errorMessage}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {preflight && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg border border-line bg-paper">
                      <div className="text-[11px] text-muted">لوحات جاهزة</div>
                      <div dir="ltr" className="text-sm font-semibold mt-0.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {preflight.readyPanels} / {preflight.totalPanels}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-line bg-paper">
                      <div className="text-[11px] text-muted">لوحات محجوبة</div>
                      <div className="text-sm font-semibold mt-0.5 tabular-nums text-red-600 dark:text-red-400">
                        {preflight.blockedPanels}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-line bg-paper">
                      <div className="text-[11px] text-muted">متوسط الجودة</div>
                      <div dir="ltr" className="text-sm font-semibold mt-0.5 text-right tabular-nums">
                        {preflight.averageScore} / 100
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-line bg-paper">
                      <div className="text-[11px] text-muted">متوسط التوكنز للوحة</div>
                      <div className="text-sm font-semibold mt-0.5 tabular-nums">
                        {preflight.totalPanels > 0
                          ? Math.round(preflight.totalEstimatedTokens / preflight.totalPanels)
                          : 0}
                      </div>
                    </div>
                  </div>

                  {Object.keys(preflight.issueCountsByCode).length > 0 && (
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {Object.entries(preflight.issueCountsByCode).map(([code, count]) => (
                        <span
                          key={code}
                          className="px-2 py-1 rounded-md border border-amber-300/70 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 tabular-nums"
                        >
                          {ISSUE_LABELS[code] ?? code}: <strong>{count}</strong>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="overflow-x-auto rounded-lg border border-line">
                    <table className="w-full text-xs text-right">
                      <thead className="bg-paper text-muted border-b border-line">
                        <tr>
                          <th className="px-3 py-2 font-medium">#</th>
                          <th className="px-3 py-2 font-medium">المشهد</th>
                          <th className="px-3 py-2 font-medium">الجودة</th>
                          <th className="px-3 py-2 font-medium">توكنز</th>
                          <th className="px-3 py-2 font-medium">مراجع</th>
                          <th className="px-3 py-2 font-medium">الملاحظات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line tabular-nums">
                        {preflight.panels.map((pn) => {
                          const allIssues = [...pn.errors, ...pn.warnings];
                          return (
                            <tr key={pn.panelId} className="hover:bg-subtle/40 align-top">
                              <td className="px-3 py-2 font-medium">{pn.orderIndex}</td>
                              <td className="px-3 py-2 text-muted">{pn.sceneIndex}</td>
                              <td className="px-3 py-2">
                                <span
                                  className={
                                    pn.canGenerate
                                      ? "text-emerald-600 dark:text-emerald-400 font-medium"
                                      : "text-red-600 dark:text-red-400 font-medium"
                                  }
                                >
                                  {pn.score}%
                                </span>
                              </td>
                              <td className="px-3 py-2">{pn.compiled.estimatedTokens}</td>
                              <td className="px-3 py-2">{pn.compiled.referenceUrls.length}</td>
                              <td className="px-3 py-2 space-y-1">
                                {allIssues.length === 0 ? (
                                  <span className="text-muted">جاهزة تماماً</span>
                                ) : (
                                  allIssues.map((iss, idx) => (
                                    <div key={`${iss.code}-${idx}`} className="text-[11px]">
                                      <span
                                        className={
                                          iss.severity === "error"
                                            ? "text-red-600 dark:text-red-400 font-medium"
                                            : "text-amber-700 dark:text-amber-300"
                                        }
                                      >
                                        {ISSUE_LABELS[iss.code] ?? iss.code}:
                                      </span>{" "}
                                      <span className="text-muted">{iss.fixHint}</span>
                                    </div>
                                  ))
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: BUDGET & CACHE */}
          {tab === "cost" && (
            <div className="space-y-4">
              {cacheStats && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">مدخلات الكاش</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums">{cacheStats.totalEntries}</div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">إصابات الكاش (Hits)</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums">{cacheStats.hits}</div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">دمج متزامن</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums">{cacheStats.coalesced}</div>
                  </div>
                  <div className="p-3 rounded-lg border border-line bg-paper">
                    <div className="text-[11px] text-muted">نداءات موفَّرة</div>
                    <div className="text-sm font-semibold mt-0.5 tabular-nums text-emerald-600 dark:text-emerald-400">
                      {cacheStats.savedCalls}
                    </div>
                  </div>
                </div>
              )}

              <div className="p-4 rounded-lg border border-line bg-paper space-y-3">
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
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
