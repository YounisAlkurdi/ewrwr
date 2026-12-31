import { Trash2 } from "lucide-react";
import type { StudioProject } from "../../types/studio";

export interface BibleOutfitSectionProps {
  project: StudioProject;
  activeOutfitCharId: string;
  newOutfitLabel: string;
  newOutfitDesc: string;
  onChangeOutfitCharId: (value: string) => void;
  onChangeOutfitLabel: (value: string) => void;
  onChangeOutfitDesc: (value: string) => void;
  onAddOutfit: (e: React.FormEvent) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string) => void;
}

export function BibleOutfitSection({
  project,
  activeOutfitCharId,
  newOutfitLabel,
  newOutfitDesc,
  onChangeOutfitCharId,
  onChangeOutfitLabel,
  onChangeOutfitDesc,
  onAddOutfit,
  onUpdateProject,
  onNotify,
}: BibleOutfitSectionProps) {
  return (
    <div className="space-y-6">
      <form
        onSubmit={onAddOutfit}
        className="bg-sheet border border-line rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-3">
          <label className="block text-xs font-medium text-muted mb-1">الشخصية</label>
          <select
            value={activeOutfitCharId}
            onChange={(e) => onChangeOutfitCharId(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          >
            {project.characters.length === 0 ? (
              <option value="">أضف أو استخرج شخصية أولًا</option>
            ) : (
              project.characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.canonicalName}
                </option>
              ))
            )}
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-medium text-muted mb-1">اسم الزي</label>
          <input
            type="text"
            value={newOutfitLabel}
            onChange={(e) => onChangeOutfitLabel(e.target.value)}
            placeholder="مثال: معطف العاصفة الرملية"
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-muted mb-1">الوصف البصري</label>
          <input
            type="text"
            value={newOutfitDesc}
            onChange={(e) => onChangeOutfitDesc(e.target.value)}
            placeholder="layers, fabric, color, clasp..."
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full px-4 py-2 text-sm font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer"
          >
            إضافة زي
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {project.outfits.map((outfit) => {
          const owner = project.characters.find((c) => c.id === outfit.characterId);
          return (
            <article key={outfit.id} className="bg-sheet border border-line rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1">
                  <input
                    type="text"
                    value={outfit.label}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        outfits: prev.outfits.map((o) =>
                          o.id === outfit.id ? { ...o, label: e.target.value } : o,
                        ),
                      }))
                    }
                    className="w-full text-base font-semibold text-ink bg-transparent border-b border-transparent focus:border-accent focus:outline-none"
                  />
                  <p className="text-xs text-muted mt-0.5 tabular-nums">
                    <span>{owner?.canonicalName || "شخصية"}</span>
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    <span className="font-mono-tabular">{outfit.versionTag}</span>
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    <span>
                      الفصول {outfit.validFromChapter}–{outfit.validToChapter ?? "+"}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="حذف الزي"
                  onClick={() => {
                    onUpdateProject((prev) => ({
                      ...prev,
                      outfits: prev.outfits.filter((o) => o.id !== outfit.id),
                    }));
                    onNotify("حُذف الزي من الموسوعة.");
                  }}
                  className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-2 text-xs">
                <label className="block">
                  <span className="text-muted">الوصف البصري للمجمع الآلي</span>
                  <textarea
                    rows={2}
                    value={outfit.frontDesc}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        outfits: prev.outfits.map((o) =>
                          o.id === outfit.id ? { ...o, frontDesc: e.target.value } : o,
                        ),
                      }))
                    }
                    className="w-full mt-0.5 px-2.5 py-1.5 font-mono-tabular bg-paper border border-line rounded text-ink"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-muted">الخامات والألوان</span>
                    <input
                      type="text"
                      value={outfit.materialsAndColors}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          outfits: prev.outfits.map((o) =>
                            o.id === outfit.id ? { ...o, materialsAndColors: e.target.value } : o,
                          ),
                        }))
                      }
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                  <label className="block">
                    <span className="text-muted">الحالة الحالية (التمزق/الاتساخ)</span>
                    <input
                      type="text"
                      value={outfit.conditionState}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          outfits: prev.outfits.map((o) =>
                            o.id === outfit.id ? { ...o, conditionState: e.target.value } : o,
                          ),
                        }))
                      }
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
