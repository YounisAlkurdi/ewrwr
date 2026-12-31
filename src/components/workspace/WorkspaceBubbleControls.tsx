import { Download, Eye, Sparkles, Trash2 } from "lucide-react";
import { buildPanelSvg, triggerFileDownload } from "../../lib/promptCompiler";
import type {
  ChapterEntry,
  DialogueBubble,
  StoryboardPanel,
  StudioProject,
} from "../../types/studio";
import { BubbleStyleGallery } from "../BubbleStyleGallery";

const BUBBLE_LABEL: Record<DialogueBubble["kind"], string> = {
  speech: "حوار",
  thought: "فكرة",
  narration: "سرد",
  sfx: "مؤثر صوتي",
};

export interface WorkspaceBubbleControlsProps {
  project: StudioProject;
  chapter: ChapterEntry;
  selectedPanel: StoryboardPanel;
  auditingBubbles: boolean;
  newBubbleKind: DialogueBubble["kind"];
  newBubbleSpeaker: string;
  newBubbleText: string;
  onChangeNewBubbleKind: (kind: DialogueBubble["kind"]) => void;
  onChangeNewBubbleSpeaker: (speaker: string) => void;
  onChangeNewBubbleText: (text: string) => void;
  onSmartPlaceCurrentPanel: (panel: StoryboardPanel) => void;
  onBatchAuditChapterBubbles: () => void;
  onUpdateBubble: (panelId: string, bubbleId: string, patch: Partial<DialogueBubble>) => void;
  onDeleteBubble: (panelId: string, bubbleId: string) => void;
  onAddBubble: (e: React.FormEvent) => void;
  onAddNameplateBubble: () => void;
  onNotify: (msg: string) => void;
}

export function WorkspaceBubbleControls({
  project,
  chapter,
  selectedPanel,
  auditingBubbles,
  newBubbleKind,
  newBubbleSpeaker,
  newBubbleText,
  onChangeNewBubbleKind,
  onChangeNewBubbleSpeaker,
  onChangeNewBubbleText,
  onSmartPlaceCurrentPanel,
  onBatchAuditChapterBubbles,
  onUpdateBubble,
  onDeleteBubble,
  onAddBubble,
  onAddNameplateBubble,
  onNotify,
}: WorkspaceBubbleControlsProps) {
  return (
    <div className="pt-3 border-t border-line space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-ink">
          طبقة الحوار والفقاعات (اسحب الفقاعات أو رسائل الشاشة مباشرة فوق اللوحة)
        </h4>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={auditingBubbles}
            onClick={() => onSmartPlaceCurrentPanel(selectedPanel)}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-accent/40 bg-accent/10 text-accent rounded hover:bg-accent/20 cursor-pointer disabled:opacity-50"
            title="تحليل محلي مجاني 100% داخل المتصفح لإبعاد الفقاعات عن الوجوه وتوجيه الذيل نحو المتحدث"
          >
            <Sparkles className="w-3 h-3" />
            <span>{auditingBubbles ? "جارٍ التوزيع..." : "توزيع ذكي مجاني"}</span>
          </button>
          <button
            type="button"
            disabled={auditingBubbles}
            onClick={onBatchAuditChapterBubbles}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer disabled:opacity-50"
            title="ورقة تجميع مصغّرة واحدة لكل الفصل (طلب LLM خفيف واحد فقط بدل 13 طلباً)"
          >
            <Eye className="w-3 h-3" />
            <span>تدقيق الفصل دُفعياً (1 طلب)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerFileDownload(
                `${project.id}-ch${chapter.number}-panel${selectedPanel.orderIndex}.svg`,
                buildPanelSvg(selectedPanel, chapter),
                "image/svg+xml;charset=utf-8",
              );
              onNotify("تم تنزيل اللوحة كاملة مع الفقاعات العربية كملف SVG.");
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>تنزيل اللوحة SVG</span>
          </button>
        </div>
      </div>

      {selectedPanel.bubbleAuditSummary && (
        <div className="px-2.5 py-1.5 rounded bg-subtle border border-line text-[11px] text-muted flex flex-wrap items-center justify-between gap-2">
          <span>
            آخر تدقيق فقاعات:{" "}
            <strong className="text-ink">
              {selectedPanel.bubbleAuditSummary.mode === "batch-ai"
                ? "ورقة تجميع ذكية"
                : "محلي مجاني 100%"}
            </strong>{" "}
            · ضبط {selectedPanel.bubbleAuditSummary.adjustedCount} عنصر ·{" "}
            {selectedPanel.bubbleAuditSummary.characterCount} شخصية
          </span>
          {selectedPanel.bubbleAuditSummary.warnings.length > 0 && (
            <span className="text-amber-600 dark:text-amber-400">
              {selectedPanel.bubbleAuditSummary.warnings[0]}
            </span>
          )}
        </div>
      )}

      <div className="space-y-2">
        {selectedPanel.bubbles.map((b) => (
          <div key={b.id} className="p-3 bg-paper border border-line rounded-lg space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-accent">
                {BUBBLE_LABEL[b.kind]}
              </span>
              <input
                type="text"
                value={b.text}
                onChange={(e) =>
                  onUpdateBubble(selectedPanel.id, b.id, {
                    text: e.target.value,
                  })
                }
                className="flex-1 min-w-[180px] px-2.5 py-1 text-xs bg-sheet border border-line rounded text-ink"
              />
              <button
                type="button"
                onClick={() => onDeleteBubble(selectedPanel.id, b.id)}
                aria-label="حذف الفقاعة"
                className="p-1 text-muted hover:text-red-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span dir="ltr" className="text-[11px] font-mono font-semibold text-muted shrink-0">
                EN
              </span>
              <input
                type="text"
                dir="ltr"
                value={b.textEn || ""}
                placeholder="English webtoon line (optional)..."
                onChange={(e) =>
                  onUpdateBubble(selectedPanel.id, b.id, {
                    textEn: e.target.value,
                  })
                }
                className="flex-1 min-w-[180px] px-2.5 py-1 text-xs bg-sheet border border-line rounded text-ink text-left"
              />
            </div>

            <div className="grid grid-cols-3 gap-3 text-[11px] text-muted">
              <label className="flex items-center gap-2">
                <span>أفقي</span>
                <input
                  type="range"
                  min={2}
                  max={70}
                  value={b.xPercent}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      xPercent: Number(e.target.value),
                    })
                  }
                  className="w-full accent-accent"
                />
              </label>
              <label className="flex items-center gap-2">
                <span>رأسي</span>
                <input
                  type="range"
                  min={2}
                  max={82}
                  value={b.yPercent}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      yPercent: Number(e.target.value),
                    })
                  }
                  className="w-full accent-accent"
                />
              </label>
              <label className="flex items-center gap-2">
                <span>العرض</span>
                <input
                  type="range"
                  min={18}
                  max={84}
                  value={b.widthPercent}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      widthPercent: Number(e.target.value),
                    })
                  }
                  className="w-full accent-accent"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted pt-2 border-t border-line/60">
              {b.kind === "speech" && (
                <>
                  <label className="flex items-center gap-1">
                    <span>الشكل</span>
                    <select
                      value={b.bubbleStyle || "classic"}
                      onChange={(e) =>
                        onUpdateBubble(selectedPanel.id, b.id, {
                          bubbleStyle: e.target.value as DialogueBubble["bubbleStyle"],
                        })
                      }
                      className="px-1.5 py-0.5 bg-sheet border border-line rounded text-ink"
                    >
                      <option value="classic">كلاسيكي ناعم</option>
                      <option value="shout">صرخة / انفعال</option>
                      <option value="whisper">همس متقطع</option>
                      <option value="electronic">صدى / تقني</option>
                      <option value="dark">داكن درامي</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1">
                    <span>الذيل</span>
                    <select
                      value={b.tail || "none"}
                      onChange={(e) =>
                        onUpdateBubble(selectedPanel.id, b.id, {
                          tail: e.target.value as DialogueBubble["tail"],
                        })
                      }
                      className="px-1.5 py-0.5 bg-sheet border border-line rounded text-ink"
                    >
                      <option value="none">بدون</option>
                      <option value="right">أسفل يمين</option>
                      <option value="center">أسفل وسط</option>
                      <option value="left">أسفل يسار</option>
                      <option value="top-right">أعلى يمين</option>
                      <option value="top-left">أعلى يسار</option>
                    </select>
                  </label>
                </>
              )}
              <label className="flex items-center gap-1">
                <span>اللون</span>
                <select
                  value={b.palette || "auto"}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      palette: e.target.value as DialogueBubble["palette"],
                    })
                  }
                  className="px-1.5 py-0.5 bg-sheet border border-line rounded text-ink"
                >
                  <option value="auto">تلقائي</option>
                  <option value="amber">عنبر ذهبي</option>
                  <option value="crimson">قرمزي ناري</option>
                  <option value="ice">جليدي أزرق</option>
                  <option value="ink">حبر ليلي</option>
                  <option value="parchment">رق دافئ</option>
                </select>
              </label>

              <div className="w-full">
                <BubbleStyleGallery
                  bubble={b}
                  panelMood={selectedPanel.colorMood}
                  panelLighting={selectedPanel.lighting}
                  panelTimelineMode={
                    selectedPanel.timelineMode ||
                    chapter.plan?.scenes?.[Math.max(0, (selectedPanel.sceneIndex || 1) - 1)]?.timelineMode
                  }
                  genre={project.discovery.primaryGenre}
                  onSelectPreset={(preset) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      stylePresetId: preset.id,
                      styleLocked: true,
                      kind:
                        preset.category === "caption"
                          ? "narration"
                          : preset.id === "classic-oval" || preset.id === "linked-sequence"
                            ? "speech"
                            : b.kind,
                      linkedToNext: preset.id === "linked-sequence",
                      bubbleFill: preset.isDarkSurface ? "dark" : "paper",
                      tail: preset.defaultTail !== undefined ? preset.defaultTail : b.tail,
                    })
                  }
                />
              </div>

              <label className="flex items-center gap-1">
                <span>الخط</span>
                <select
                  value={
                    b.fontFamily ||
                    (b.kind === "sfx" ? "sfx" : b.kind === "narration" ? "serif" : "comic")
                  }
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      fontFamily: e.target.value as DialogueBubble["fontFamily"],
                    })
                  }
                  className="px-1.5 py-0.5 bg-sheet border border-line rounded text-ink"
                >
                  <option value="comic">كوميكس (Alexandria)</option>
                  <option value="serif">أدبي (Amiri)</option>
                  <option value="sfx">مؤثر قوي (Lalezar)</option>
                </select>
              </label>
              <label className="flex items-center gap-1">
                <span>الحجم</span>
                <select
                  value={b.fontSize || "md"}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      fontSize: e.target.value as DialogueBubble["fontSize"],
                    })
                  }
                  className="px-1.5 py-0.5 bg-sheet border border-line rounded text-ink"
                >
                  <option value="sm">صغير</option>
                  <option value="md">متوسط</option>
                  <option value="lg">كبير</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="tabular-nums">
                  ميل {b.rotation ?? (b.kind === "sfx" ? -7 : 0)}°
                </span>
                <input
                  type="range"
                  min={-18}
                  max={18}
                  value={b.rotation ?? (b.kind === "sfx" ? -7 : 0)}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      rotation: Number(e.target.value),
                    })
                  }
                  className="w-16 accent-accent"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(b.showSpeaker)}
                  onChange={(e) =>
                    onUpdateBubble(selectedPanel.id, b.id, {
                      showSpeaker: e.target.checked,
                    })
                  }
                  className="accent-accent"
                />
                <span>إظهار المتحدث</span>
              </label>
            </div>
          </div>
        ))}
      </div>

      <form onSubmit={onAddBubble} className="flex flex-wrap gap-2">
        <select
          value={newBubbleKind}
          onChange={(e) => onChangeNewBubbleKind(e.target.value as DialogueBubble["kind"])}
          className="px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink"
        >
          <option value="speech">حوار</option>
          <option value="narration">سرد</option>
          <option value="thought">فكرة</option>
          <option value="sfx">مؤثر صوتي</option>
        </select>
        <input
          type="text"
          value={newBubbleSpeaker}
          onChange={(e) => onChangeNewBubbleSpeaker(e.target.value)}
          placeholder="المتحدث"
          className="w-24 px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink"
        />
        <input
          type="text"
          value={newBubbleText}
          onChange={(e) => onChangeNewBubbleText(e.target.value)}
          placeholder="نص الفقاعة الجديدة..."
          className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink"
        />
        <button
          type="submit"
          className="px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
        >
          إضافة فقاعة
        </button>
        <button
          type="button"
          onClick={onAddNameplateBubble}
          title="إضافة بطاقة تعريف شخصية مسطحة بيضاء بإطار رفيع (بدون ذيل)"
          className="px-2.5 py-1.5 text-xs font-medium border border-accent/50 text-accent rounded hover:bg-accent/10 cursor-pointer whitespace-nowrap"
        >
          + بطاقة اسم
        </button>
      </form>
    </div>
  );
}
