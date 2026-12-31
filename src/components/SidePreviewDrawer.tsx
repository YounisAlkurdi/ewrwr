import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import { useState } from "react";
import type { LanguageMode, StudioProject, StudioTab } from "../types/studio";
import type { WorkflowDefinition } from "../types/workflow";
import { ReaderView } from "./ReaderView";

interface SidePreviewDrawerProps {
  open: boolean;
  onToggleOpen: () => void;
  project: StudioProject;
  workflow: WorkflowDefinition;
  onInspectNode: (nodeId: string) => void;
  onOpenClassicStudio: (tab: StudioTab) => void;
  onOpenExport: () => void;
  onChangeLanguageMode?: (mode: LanguageMode) => void;
}

export function SidePreviewDrawer({
  open,
  onToggleOpen,
  project,
  workflow,
  onInspectNode,
  onOpenClassicStudio,
  onOpenExport,
  onChangeLanguageMode,
}: SidePreviewDrawerProps) {
  const [tab, setTab] = useState<"reader" | "timeline" | "tools">("reader");

  if (!open) {
    return (
      <div
        dir="rtl"
        className="w-11 shrink-0 bg-sheet border-r border-line flex flex-col items-center py-3 gap-3 z-20"
      >
        <button
          type="button"
          onClick={onToggleOpen}
          title="فتح القارئ والمعاينة الجانبية"
          className="p-2 rounded-lg text-ink hover:bg-subtle cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("reader");
            onToggleOpen();
          }}
          title="قارئ المانهوا"
          className="p-2 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("timeline");
            onToggleOpen();
          }}
          title="سجل تنفيذ العقد"
          className="p-2 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
        >
          <Clock className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("tools");
            onToggleOpen();
          }}
          title="أدوات الاستوديو التفصيلية"
          className="p-2 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
        >
          <Layers className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const ch = project.chapters[0];
  const renderedCount = ch ? ch.panels.filter((p) => Boolean(p.imageUrl)).length : 0;
  const totalPanels = ch ? ch.panels.length : 0;

  return (
    <aside
      dir="rtl"
      className="w-full sm:w-[410px] xl:w-[460px] shrink-0 bg-sheet border-r border-line flex flex-col h-full z-20"
    >
      {/* Drawer Header */}
      <div className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 bg-subtle rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setTab("reader")}
            className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              tab === "reader" ? "bg-sheet text-ink font-semibold shadow-xs" : "text-muted hover:text-ink"
            }`}
          >
            القارئ ({renderedCount}/{totalPanels})
          </button>
          <button
            type="button"
            onClick={() => setTab("timeline")}
            className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              tab === "timeline" ? "bg-sheet text-ink font-semibold shadow-xs" : "text-muted hover:text-ink"
            }`}
          >
            تدفق التنفيذ
          </button>
          <button
            type="button"
            onClick={() => setTab("tools")}
            className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              tab === "tools" ? "bg-sheet text-ink font-semibold shadow-xs" : "text-muted hover:text-ink"
            }`}
          >
            المحرر الكامل
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleOpen}
          title="طي اللوحة الجانبية"
          className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-subtle cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      {/* Drawer Content */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {tab === "reader" && (
          <div className="p-3">
            <ReaderView project={project} onChangeLanguageMode={onChangeLanguageMode} />
          </div>
        )}

        {tab === "timeline" && (
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs text-muted pb-2 border-b border-line">
              <span>عقد المسار ({workflow.nodes.length})</span>
              <span className="tabular-nums">
                مكتمل: {workflow.nodes.filter((n) => n.status === "done").length}
              </span>
            </div>

            {workflow.nodes.map((n, idx) => (
              <button
                key={n.id}
                type="button"
                onClick={() => onInspectNode(n.id)}
                className="w-full text-right p-3 rounded-xl border border-line bg-paper hover:bg-subtle transition-colors flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[11px] font-mono tabular-nums text-muted w-5">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  {n.status === "done" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : n.status === "running" ? (
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                  ) : n.status === "error" || n.status === "blocked" ? (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : (
                    <span className="w-2.5 h-2.5 rounded-full bg-line-strong shrink-0 mx-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink truncate">{n.title}</div>
                    <div className="text-[11px] text-muted tabular-nums">
                      {n.error
                        ? n.error
                        : typeof n.durationMs === "number"
                          ? `${n.itemCount ?? 0} عنصر · ${n.durationMs}مس`
                          : "انقر لفحص المدخلات والمخرجات"}
                    </div>
                  </div>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-muted shrink-0" />
              </button>
            ))}
          </div>
        )}

        {tab === "tools" && (
          <div className="p-4 space-y-3">
            <p className="text-xs text-muted leading-relaxed">
              افتح أي محرر متخصص من «سِفر» للتعديل العميق على الشخصيات أو الطبقات والفقاعات أو مكتبة الـ RAG، وستنعكس التغييرات فوراً على العقد:
            </p>
            {[
              {
                tab: "story" as const,
                title: "محرر الفكرة والمواسم",
                desc: "معالج الاكتشاف، خطة الموسم، وأقواس الأحداث.",
              },
              {
                tab: "refs" as const,
                title: "المرجع البصري (Bible)",
                desc: "الشخصيات، بطاقات الملابس، البيئات، والأدوات.",
              },
              {
                tab: "chapter" as const,
                title: "ورشة الفصل ومركّب الطبقات",
                desc: "تعديل المسودة، اللوحات، والفقاعات المتجهية الـ 12.",
              },
              {
                tab: "library" as const,
                title: "مكتبة المعرفة واقتصاديات RAG",
                desc: "إدارة مصادر المعرفة، الفهرسة، ومختبر الدمج Fusion.",
              },
              {
                tab: "automation" as const,
                title: "إعدادات الدفعات و Telegram",
                desc: "إعداد بوت Telegram، المفاتيح، وجدولة الدفعات.",
              },
            ].map((item) => (
              <button
                key={item.tab}
                type="button"
                onClick={() => onOpenClassicStudio(item.tab)}
                className="w-full text-right p-3 rounded-xl border border-line bg-paper hover:bg-subtle transition-colors flex items-center justify-between gap-2 cursor-pointer"
              >
                <div>
                  <div className="text-xs font-bold text-ink">{item.title}</div>
                  <div className="text-[11px] text-muted mt-0.5">{item.desc}</div>
                </div>
                <ExternalLink className="w-4 h-4 text-accent shrink-0" />
              </button>
            ))}

            <button
              type="button"
              onClick={onOpenExport}
              className="w-full py-2.5 px-4 text-xs font-semibold bg-accent text-white rounded-lg hover:bg-accent-hover cursor-pointer"
            >
              فتح نافذة التصدير والحفظ الشامل
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
