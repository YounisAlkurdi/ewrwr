import { Sparkles, Trash2 } from "lucide-react";
import { STUDIO_MOTION_CHOREOGRAPHY_PACK } from "../../lib/motionLibrary";
import type { StudioProject } from "../../types/studio";

export interface BibleMotionSectionProps {
  project: StudioProject;
  newShotName: string;
  newFramingCode: string;
  newCameraAngle: string;
  newNarrativeUse: string;
  newAxisRule: string;
  onChangeShotName: (value: string) => void;
  onChangeFramingCode: (value: string) => void;
  onChangeCameraAngle: (value: string) => void;
  onChangeNarrativeUse: (value: string) => void;
  onChangeAxisRule: (value: string) => void;
  onAddMotionRule: (e: React.FormEvent) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string) => void;
}

export function BibleMotionSection({
  project,
  newShotName,
  newFramingCode,
  newCameraAngle,
  newNarrativeUse,
  newAxisRule,
  onChangeShotName,
  onChangeFramingCode,
  onChangeCameraAngle,
  onChangeNarrativeUse,
  onChangeAxisRule,
  onAddMotionRule,
  onUpdateProject,
  onNotify,
}: BibleMotionSectionProps) {
  return (
    <div className="space-y-6">
      <div className="bg-sheet border border-line rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-ink">
            مكتبة تفاصيل الحركة والكاميرا وتشابك اللوحات
          </h2>
          <p className="text-xs text-muted leading-relaxed max-w-2xl">
            تربط هذه المكتبة كل نوع لقطة بميكانيكا حركة الجسد والعدسة ومحور الـ 180° وتشابك الحالة مع اللوحة السابقة واللاحقة تلقائيًا عند الرسم.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            let added = 0;
            let enriched = 0;
            onUpdateProject((prev) => {
              const next = [...prev.motionRules];
              for (const preset of STUDIO_MOTION_CHOREOGRAPHY_PACK) {
                const existingIdx = next.findIndex(
                  (r) => r.framingCode.toUpperCase() === preset.framingCode.toUpperCase(),
                );
                if (existingIdx >= 0) {
                  if (!next[existingIdx].bodyMechanics || !next[existingIdx].lensAndDepth) {
                    next[existingIdx] = {
                      ...next[existingIdx],
                      bodyMechanics: next[existingIdx].bodyMechanics || preset.bodyMechanics,
                      lensAndDepth: next[existingIdx].lensAndDepth || preset.lensAndDepth,
                      continuityRule: next[existingIdx].continuityRule || preset.continuityRule,
                    };
                    enriched += 1;
                  }
                } else {
                  next.push({
                    id: `mot-pack-${preset.framingCode}-${Date.now()}`,
                    ...preset,
                  });
                  added += 1;
                }
              }
              return {
                ...prev,
                motionRules: next,
                updatedAt: new Date().toISOString().slice(0, 10),
              };
            });
            onNotify(
              added > 0 || enriched > 0
                ? `تم تحديث مكتبة الحركة: +${added} قواعد جديدة، وترقية ${enriched} قواعد بميكانيكا الجسد والتشابك.`
                : "مكتبة قواعد الحركة والتشابك مكتملة بالفعل.",
            );
          }}
          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>تعبئة حزمة قواعد الحركة والتشابك (٨ قواعد)</span>
        </button>
      </div>

      <form
        onSubmit={onAddMotionRule}
        className="bg-sheet border border-line rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-muted mb-1">نوع اللقطة</label>
          <input
            type="text"
            value={newShotName}
            onChange={(e) => onChangeShotName(e.target.value)}
            placeholder="لقطة قريبة"
            className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-1">
          <label className="block text-xs font-medium text-muted mb-1">الرمز</label>
          <input
            type="text"
            value={newFramingCode}
            onChange={(e) => onChangeFramingCode(e.target.value)}
            placeholder="CU"
            className="w-full px-2.5 py-2 text-xs font-mono-tabular bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-muted mb-1">زاوية الكاميرا</label>
          <input
            type="text"
            value={newCameraAngle}
            onChange={(e) => onChangeCameraAngle(e.target.value)}
            placeholder="زاوية منخفضة"
            className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-medium text-muted mb-1">الاستخدام السردي</label>
          <input
            type="text"
            value={newNarrativeUse}
            onChange={(e) => onChangeNarrativeUse(e.target.value)}
            placeholder="إبراز التوتر أو رد الفعل..."
            className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-muted mb-1">قاعدة المحور</label>
          <input
            type="text"
            value={newAxisRule}
            onChange={(e) => onChangeAxisRule(e.target.value)}
            placeholder="محور 180° ثابت"
            className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full px-3 py-2 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer"
          >
            إضافة قاعدة
          </button>
        </div>
      </form>

      <div className="bg-sheet border border-line rounded-xl overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="py-3 px-4 font-medium">نوع اللقطة</th>
              <th className="py-3 px-4 font-medium">الرمز</th>
              <th className="py-3 px-4 font-medium">الزاوية والعدسة</th>
              <th className="py-3 px-4 font-medium">الاستخدام وميكانيكا الحركة</th>
              <th className="py-3 px-4 font-medium">المحور والتشابك باللوحات</th>
              <th className="py-3 px-4 font-medium text-left">إجراء</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {project.motionRules.map((rule) => (
              <tr key={rule.id} className="hover:bg-subtle/50 align-top">
                <td className="py-3.5 px-4 font-semibold text-ink whitespace-nowrap">{rule.shotName}</td>
                <td className="py-3.5 px-4 font-mono-tabular text-accent whitespace-nowrap">{rule.framingCode}</td>
                <td className="py-3.5 px-4 text-ink space-y-1">
                  <p>{rule.cameraAngle}</p>
                  {rule.lensAndDepth && (
                    <p className="text-[11px] font-mono-tabular text-muted" dir="ltr">
                      {rule.lensAndDepth}
                    </p>
                  )}
                </td>
                <td className="py-3.5 px-4 text-muted leading-relaxed space-y-1">
                  <p>{rule.narrativeUse}</p>
                  {rule.bodyMechanics && (
                    <p className="text-[11px] font-mono-tabular text-ink/85" dir="ltr">
                      {rule.bodyMechanics}
                    </p>
                  )}
                </td>
                <td className="py-3.5 px-4 text-ink leading-relaxed space-y-1">
                  <p>{rule.axisRule}</p>
                  {rule.continuityRule && (
                    <p className="text-[11px] font-mono-tabular text-accent" dir="ltr">
                      {rule.continuityRule}
                    </p>
                  )}
                </td>
                <td className="py-3.5 px-4 text-left whitespace-nowrap">
                  <button
                    type="button"
                    aria-label="حذف القاعدة"
                    onClick={() =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        motionRules: prev.motionRules.filter((r) => r.id !== rule.id),
                      }))
                    }
                    className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
