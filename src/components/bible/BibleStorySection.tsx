import { Lock, Plus, ShieldCheck, Trash2, Unlock } from "lucide-react";
import { resolveGuardrails } from "../../lib/contentGuardrails";
import { MANHWA_STYLE_PRESETS } from "../../lib/promptCompiler";
import type { FactStatus, StudioProject } from "../../types/studio";
import { StyleAnchorCard } from "../StyleAnchorCard";

const FACT_STATUS_LABEL: Record<FactStatus, string> = {
  proposed: "مقترح",
  approved: "معتمد",
  locked: "مقفل",
  deprecated: "ملغى",
};

export interface BibleStorySectionProps {
  project: StudioProject;
  isStyleLocked: boolean;
  newFactCategory: string;
  newFactText: string;
  newFactFrom: number;
  onChangeNewFactCategory: (value: string) => void;
  onChangeNewFactText: (value: string) => void;
  onChangeNewFactFrom: (value: number) => void;
  onAddFact: (e: React.FormEvent) => void;
  onToggleLockFact: (factId: string) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string) => void;
  onZoomSheet?: (sheet: { url: string; title: string }) => void;
}

export function BibleStorySection({
  project,
  isStyleLocked,
  newFactCategory,
  newFactText,
  newFactFrom,
  onChangeNewFactCategory,
  onChangeNewFactText,
  onChangeNewFactFrom,
  onAddFact,
  onToggleLockFact,
  onUpdateProject,
  onNotify,
  onZoomSheet,
}: BibleStorySectionProps) {
  const g = resolveGuardrails(project);
  const updateGuardrails = (patch: Partial<typeof g>) => {
    onUpdateProject((prev) => ({
      ...prev,
      contentGuardrails: { ...resolveGuardrails(prev), ...patch },
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
  };
  const items: {
    key: keyof Omit<typeof g, "enabled" | "customForbidden">;
    label: string;
    hint: string;
  }[] = [
    {
      key: "modestClothing",
      label: "الاحتشام ومنع العُري والملابس الكاشفة",
      hint: "يطبق على كل الشخصيات والصور المولّدة",
    },
    {
      key: "preferHijabForWomen",
      label: "إلزام الحجاب للشخصيات النسائية (اختياري)",
      hint: "متوقف افتراضيًا — يمكنك تفعيله إن أردت، مع بقاء اللباس ساترًا",
    },
    {
      key: "noShirkOrOccult",
      label: "منع الشرك والسحر والشعوذة والسبّ الديني",
      hint: "بديل قوى خيالية علمية/طبيعية/أثرية بلا طقوس",
    },
    {
      key: "noAlcoholGambling",
      label: "منع الخمر والمخدرات والتدخين والقمار والربا",
      hint: "في الحوار ووصف المشاهد والصور",
    },
    {
      key: "noRomanceIntimacy",
      label: "منع العلاقات المحرّمة والمشاهد الحميمة",
      hint: "إبقاء التفاعل أخويًا وعائليًا ومحترمًا",
    },
    {
      key: "noProfanityOrGore",
      label: "منع الشتائم البذيئة والعنف المقزّز والانتحار",
      hint: "قتال وتشويق نظيف مناسب للنشر",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Locked Visual Style Profile */}
      <div className="bg-sheet border border-line rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              بصمة الأسلوب البصري المقفلة (اختر نوع رسم المانهوا)
            </h2>
            <p className="text-xs text-muted mt-0.5">
              اختيار النمط يوحّد خط الرسم والألوان في الشخصيات والأزياء ولوحات الـ Storyboard وملفات ComfyUI تلقائيًا.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono-tabular text-accent">
              {project.styleProfile.version}
            </span>
            <button
              type="button"
              onClick={() => {
                const nextLocked = !isStyleLocked;
                onUpdateProject((prev) => ({
                  ...prev,
                  styleProfile: { ...prev.styleProfile, locked: nextLocked },
                }));
                onNotify(
                  nextLocked
                    ? "تم قفل بصمة الأسلوب البصري لحماية اتساق الرسم عبر كل الفصول."
                    : "فُتح التعديل اليدوي لبصمة الأسلوب البصري.",
                );
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                isStyleLocked
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-line-strong text-ink hover:bg-subtle"
              }`}
            >
              {isStyleLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{isStyleLocked ? "البصمة مقفلة (محمية)" : "مفتوحة للتعديل"}</span>
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {MANHWA_STYLE_PRESETS.map((preset) => {
            const isActive = project.styleProfile.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onUpdateProject((prev) => ({
                    ...prev,
                    styleProfile: {
                      id: preset.id,
                      name: preset.name,
                      version: preset.version,
                      locked: true,
                      lineworkAndTone: preset.lineworkAndTone,
                      colorPaletteDesc: preset.colorPaletteDesc,
                      negativeGlobal: preset.negativeGlobal,
                    },
                  }));
                  onNotify(`تم تفعيل وقفل أسلوب الرسم: ${preset.name}`);
                }}
                className={`text-right p-3.5 rounded-lg border transition-colors cursor-pointer space-y-2 ${
                  isActive
                    ? "border-accent bg-accent/5 ring-1 ring-accent/40"
                    : "border-line bg-paper hover:border-line-strong hover:bg-subtle/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-ink leading-snug">{preset.name}</p>
                    <p className="text-[11px] text-accent mt-0.5">{preset.categoryAr}</p>
                  </div>
                  {isActive && (
                    <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-accent text-white dark:text-slate-950 rounded">
                      <Lock className="w-2.5 h-2.5" />
                      <span>مفعّل ومقفل</span>
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted leading-relaxed">{preset.descriptionAr}</p>
                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-1" aria-label="لوحة ألوان الأسلوب">
                    {preset.swatches.map((hex) => (
                      <span
                        key={hex}
                        className="w-4 h-4 rounded-sm border border-black/15"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <span className="text-[10px] text-muted">{preset.sampleMoodAr}</span>
                </div>
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2 border-t border-line">
          <label className="block">
            <span className="text-muted">اسم الأسلوب</span>
            <input
              type="text"
              disabled={isStyleLocked}
              value={project.styleProfile.name}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  styleProfile: { ...prev.styleProfile, name: e.target.value },
                }))
              }
              className="w-full mt-1 px-2.5 py-1.5 bg-paper border border-line rounded text-ink disabled:opacity-70"
            />
          </label>
          <label className="block">
            <span className="text-muted">رقم الإصدار</span>
            <input
              type="text"
              disabled={isStyleLocked}
              value={project.styleProfile.version}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  styleProfile: { ...prev.styleProfile, version: e.target.value },
                }))
              }
              className="w-full mt-1 px-2.5 py-1.5 font-mono-tabular bg-paper border border-line rounded text-ink disabled:opacity-70"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="text-muted">الخطوط والخامات (Linework &amp; Tone)</span>
            <input
              type="text"
              disabled={isStyleLocked}
              value={project.styleProfile.lineworkAndTone}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  styleProfile: { ...prev.styleProfile, lineworkAndTone: e.target.value },
                }))
              }
              className="w-full mt-1 px-2.5 py-1.5 font-mono-tabular bg-paper border border-line rounded text-ink disabled:opacity-70"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="text-muted">لوحة الألوان الثابتة (Palette)</span>
            <input
              type="text"
              disabled={isStyleLocked}
              value={project.styleProfile.colorPaletteDesc}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  styleProfile: { ...prev.styleProfile, colorPaletteDesc: e.target.value },
                }))
              }
              className="w-full mt-1 px-2.5 py-1.5 font-mono-tabular bg-paper border border-line rounded text-ink disabled:opacity-70"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="text-muted">الممنوعات البصرية العامة (Global Negative)</span>
            <input
              type="text"
              disabled={isStyleLocked}
              value={project.styleProfile.negativeGlobal}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  styleProfile: { ...prev.styleProfile, negativeGlobal: e.target.value },
                }))
              }
              className="w-full mt-1 px-2.5 py-1.5 font-mono-tabular bg-paper border border-line rounded text-ink disabled:opacity-70"
            />
          </label>
        </div>
      </div>

      {/* Master Story Style & Color-Key Anchor Image */}
      <StyleAnchorCard
        project={project}
        onUpdateProject={onUpdateProject}
        onNotify={onNotify}
        onZoomSheet={onZoomSheet}
      />

      {/* Islamic Ethics & Content Guardrails */}
      <div className="bg-sheet border border-emerald-700/30 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-ink">
                الضوابط الشرعية والأخلاقية (مفعّلة في السرد والتوليد)
              </h2>
              <p className="text-xs text-muted mt-0.5">
                تُحقن إجباريًا في القصة، الخطط، الفصول، الستوريبورد، أوراق الشخصيات، وتدقيق الاستمرارية، ومزودات الصور كافة.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-line-strong bg-paper text-xs font-medium text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={g.enabled}
              onChange={(e) => {
                updateGuardrails({ enabled: e.target.checked });
                onNotify(
                  e.target.checked
                    ? "تم تفعيل الضوابط الشرعية والأخلاقية على كامل الاستوديو."
                    : "تم إيقاف الضوابط الشرعية مؤقتًا.",
                );
              }}
              className="accent-emerald-600"
            />
            <span>{g.enabled ? "مفعّلة بالكامل" : "متوقفة"}</span>
          </label>
        </div>

        <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 ${g.enabled ? "" : "opacity-50 pointer-events-none"}`}>
          {items.map((it) => (
            <label
              key={it.key}
              className="flex items-start gap-2.5 p-3 rounded-lg border border-line bg-paper hover:border-line-strong cursor-pointer"
            >
              <input
                type="checkbox"
                checked={g[it.key]}
                onChange={(e) => updateGuardrails({ [it.key]: e.target.checked })}
                className="accent-emerald-600 mt-0.5 shrink-0"
              />
              <span className="min-w-0">
                <span className="block text-xs font-medium text-ink leading-snug">{it.label}</span>
                <span className="block text-[11px] text-muted mt-0.5">{it.hint}</span>
              </span>
            </label>
          ))}
        </div>

        <label className={`block text-xs ${g.enabled ? "" : "opacity-50 pointer-events-none"}`}>
          <span className="text-muted font-medium">محظورات إضافية مخصصة (مفصولة بفاصلة)</span>
          <input
            type="text"
            value={g.customForbidden}
            onChange={(e) => updateGuardrails({ customForbidden: e.target.value })}
            placeholder="مثال: تماثيل، وشم، موسيقى صاخبة، كلام ساخر من العائلة..."
            className="w-full mt-1 px-3 py-2 bg-paper border border-line rounded-md text-ink"
          />
        </label>
      </div>

      <form
        onSubmit={onAddFact}
        className="bg-sheet border border-line rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-muted mb-1">المجال</label>
          <input
            type="text"
            value={newFactCategory}
            onChange={(e) => onChangeNewFactCategory(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-6">
          <label className="block text-xs font-medium text-muted mb-1">الحقيقة أو القانون السردي</label>
          <input
            type="text"
            value={newFactText}
            onChange={(e) => onChangeNewFactText(e.target.value)}
            placeholder="مثال: لا يمكن تشغيل الإسطرلاب داخل المياه المالحة..."
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-muted mb-1">سارية من الفصل</label>
          <input
            type="number"
            min={1}
            value={newFactFrom}
            onChange={(e) => onChangeNewFactFrom(Number(e.target.value))}
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink tabular-nums"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة حقيقة</span>
          </button>
        </div>
      </form>

      <div className="bg-sheet border border-line rounded-xl overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="py-3 px-4 font-medium">المجال</th>
              <th className="py-3 px-4 font-medium">الحقيقة</th>
              <th className="py-3 px-4 font-medium">النطاق الزمني</th>
              <th className="py-3 px-4 font-medium">الحالة</th>
              <th className="py-3 px-4 font-medium text-left">إجراء</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {project.worldFacts.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-muted">
                  لا توجد حقائق مسجلة بعد. أضف أول قاعدة لعالمك أعلاه.
                </td>
              </tr>
            ) : (
              project.worldFacts.map((fact) => (
                <tr key={fact.id} className="hover:bg-subtle/50 transition-colors">
                  <td className="py-3.5 px-4 font-medium text-ink whitespace-nowrap">{fact.category}</td>
                  <td className="py-3.5 px-4 text-ink leading-relaxed max-w-md">
                    <p>{fact.fact}</p>
                    <p className="text-xs text-muted mt-0.5">{fact.sourceNote}</p>
                  </td>
                  <td className="py-3.5 px-4 text-muted tabular-nums whitespace-nowrap">
                    الفصل {fact.validFromChapter} — {fact.validToChapter ? `الفصل ${fact.validToChapter}` : "مفتوح"}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <span
                      className={`text-xs font-medium ${
                        fact.status === "locked"
                          ? "text-accent"
                          : fact.status === "approved"
                            ? "text-emerald-700 dark:text-emerald-400"
                            : fact.status === "deprecated"
                              ? "text-red-700 dark:text-red-400"
                              : "text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      {FACT_STATUS_LABEL[fact.status]}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap text-left">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleLockFact(fact.id)}
                        title={fact.status === "locked" ? "فك القفل" : "قفل كحقيقة ملزمة"}
                        className="p-1.5 text-muted hover:text-ink rounded hover:bg-subtle cursor-pointer"
                      >
                        {fact.status === "locked" ? (
                          <Lock className="w-4 h-4 text-accent" />
                        ) : (
                          <Unlock className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateProject((prev) => ({
                            ...prev,
                            worldFacts: prev.worldFacts.filter((f) => f.id !== fact.id),
                          }))
                        }
                        aria-label="حذف الحقيقة"
                        className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
