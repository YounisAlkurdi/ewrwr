import { Loader2, ShieldCheck, Sparkles } from "lucide-react";
import type { ContinuityIssue } from "../../types/studio";

export interface WorkspaceContinuityAuditPanelProps {
  allIssues: ContinuityIssue[];
  busyAction: string | null;
  hasDraftText: boolean;
  onRunAiAudit: () => void;
  onAutoFixIssues: () => void;
  onBackToPlan: () => void;
  onNextToStoryboard: () => void;
}

export function WorkspaceContinuityAuditPanel({
  allIssues,
  busyAction,
  hasDraftText,
  onRunAiAudit,
  onAutoFixIssues,
  onBackToPlan,
  onNextToStoryboard,
}: WorkspaceContinuityAuditPanelProps) {
  return (
    <div className="bg-sheet border border-line rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">
            تقرير فحص الاستمرارية (فحص فوري + تدقيق ذكي)
          </h3>
          <span className="text-xs text-muted tabular-nums">
            · {allIssues.length} ملاحظات
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busyAction) || !hasDraftText}
            onClick={onRunAiAudit}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {busyAction === "audit" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-accent" />
            )}
            <span>إعادة فحص ذكي</span>
          </button>
          {allIssues.length > 0 && (
            <button
              type="button"
              disabled={Boolean(busyAction) || !hasDraftText}
              onClick={onAutoFixIssues}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "continuity-fix" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {busyAction === "continuity-fix"
                  ? "جارٍ إصلاح الملاحظات..."
                  : "إصلاح الملاحظات في المسودة تلقائيًا"}
              </span>
            </button>
          )}
        </div>
      </div>

      {allIssues.length === 0 ? (
        <p className="text-sm text-emerald-700 dark:text-emerald-400">
          لا توجد تعارضات مكتشفة مع الحقائق المقفلة أو مصفوفة معرفة الشخصيات.
        </p>
      ) : (
        <div className="divide-y divide-line">
          {allIssues.map((iss) => (
            <div key={iss.id} className="py-3.5 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`font-semibold ${
                    iss.severity === "error"
                      ? "text-red-700 dark:text-red-400"
                      : iss.severity === "warning"
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-accent"
                  }`}
                >
                  {iss.severity === "error"
                    ? "تعارض حرج"
                    : iss.severity === "warning"
                      ? "تحذير"
                      : "ملاحظة"}
                </span>
                <span aria-hidden="true" className="text-muted">·</span>
                <span className="font-medium text-ink">{iss.category}</span>
                <span aria-hidden="true" className="text-muted">·</span>
                <span className="text-muted">
                  {iss.source === "ai" ? "تدقيق ذكي" : "فحص قواعد محلي"}
                </span>
              </div>
              <p className="text-sm text-ink leading-relaxed">{iss.explanation}</p>
              <p className="text-xs text-muted">
                <span className="font-medium text-ink">الاقتراح:</span> {iss.suggestion}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="pt-4 border-t border-line flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToPlan}
          className="px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
        >
          ↑ أعلى إلى الخطة والمشاهد
        </button>
        <button
          type="button"
          onClick={onNextToStoryboard}
          className="px-4 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer whitespace-nowrap"
        >
          ← التالي: اللوحات والحوار
        </button>
      </div>
    </div>
  );
}
