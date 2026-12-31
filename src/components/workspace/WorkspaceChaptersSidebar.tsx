import { Plus, Sparkles } from "lucide-react";
import { formatChapterLabel, isPrologueChapter } from "../../lib/prologueEngine";
import type { ChapterEntry } from "../../types/studio";

const CHAPTER_STATUS_AR: Record<ChapterEntry["status"], string> = {
  planning: "خطة",
  drafting: "مسودة",
  review: "مراجعة",
  canon: "معتمد",
};

export interface WorkspaceChaptersSidebarProps {
  sortedChapters: ChapterEntry[];
  activeChapterId: string;
  hasPrologue: boolean;
  targetPanelCount: number;
  newChapterTitle: string;
  onChangeNewChapterTitle: (value: string) => void;
  onSelectChapter: (chapter: ChapterEntry) => void;
  onSetTargetPanelCount: (count: number) => void;
  onAddPrologue: () => void;
  onAddChapter: (e: React.FormEvent) => void;
}

export function WorkspaceChaptersSidebar({
  sortedChapters,
  activeChapterId,
  hasPrologue,
  targetPanelCount,
  newChapterTitle,
  onChangeNewChapterTitle,
  onSelectChapter,
  onSetTargetPanelCount,
  onAddPrologue,
  onAddChapter,
}: WorkspaceChaptersSidebarProps) {
  return (
    <aside className="lg:col-span-3 bg-sheet border border-line rounded-xl p-4 space-y-4">
      <div className="flex items-center justify-between border-b border-line pb-3">
        <h2 className="text-sm font-semibold text-ink">خريطة الفصول</h2>
        <span className="text-xs text-muted tabular-nums">
          {sortedChapters.length} فصول
        </span>
      </div>

      <div className="space-y-1.5">
        {sortedChapters.map((ch) => {
          const active = ch.id === activeChapterId;
          const isPrologue = isPrologueChapter(ch);
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => {
                onSelectChapter(ch);
                if (isPrologue) {
                  const budgetSum = ch.plan.scenes.reduce(
                    (sum, sc) => sum + (Number(sc.panelBudget) || 0),
                    0,
                  );
                  onSetTargetPanelCount(
                    ch.panels.length >= 8 && ch.panels.length <= 12
                      ? ch.panels.length
                      : Math.min(12, Math.max(8, budgetSum || 10)),
                  );
                } else if (targetPanelCount <= 12 && ch.panels.length >= 13) {
                  onSetTargetPanelCount(ch.panels.length);
                }
              }}
              className={`w-full text-right p-3 rounded-lg border transition-colors cursor-pointer ${
                active
                  ? "bg-subtle border-line-strong text-ink"
                  : "bg-transparent border-transparent hover:bg-subtle/60 text-muted"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink tabular-nums">
                  {formatChapterLabel(ch, { compact: true })}
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    ch.status === "canon"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : ch.status === "review"
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-muted"
                  }`}
                >
                  {CHAPTER_STATUS_AR[ch.status]}
                </span>
              </div>
              <p className="text-sm text-ink mt-1 truncate">{ch.title}</p>
              <p className="text-[11px] text-muted mt-1 tabular-nums">
                <span>{ch.revisions.length} نسخ</span>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span>{ch.panels.length} لوحات</span>
              </p>
            </button>
          );
        })}
      </div>

      <form onSubmit={onAddChapter} className="pt-3 border-t border-line space-y-2">
        {!hasPrologue && (
          <button
            type="button"
            onClick={onAddPrologue}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-accent-soft border border-accent/30 text-accent rounded-md hover:opacity-90 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>إضافة الفصل 0 (تمهيد قصير)</span>
          </button>
        )}
        <input
          type="text"
          value={newChapterTitle}
          onChange={(e) => onChangeNewChapterTitle(e.target.value)}
          placeholder="عنوان فصل جديد..."
          className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
        />
        <button
          type="submit"
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>إضافة فصل</span>
        </button>
      </form>
    </aside>
  );
}
