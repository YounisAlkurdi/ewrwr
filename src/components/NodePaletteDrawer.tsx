import { Plus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { NODE_CATALOG, NODE_CATEGORIES } from "../lib/workflowCatalog";
import type { StudioNodeType } from "../types/workflow";

interface NodePaletteDrawerProps {
  open: boolean;
  onClose: () => void;
  onAddNode: (type: StudioNodeType) => void;
}

export function NodePaletteDrawer({ open, onClose, onAddNode }: NodePaletteDrawerProps) {
  const [query, setQuery] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NODE_CATALOG.filter((item) => {
      if (selectedCat !== "all" && item.category !== selectedCat) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q)
      );
    });
  }, [query, selectedCat]);

  if (!open) return null;

  return (
    <aside
      dir="rtl"
      className="w-72 shrink-0 bg-sheet border-l border-line flex flex-col h-full z-30"
    >
      <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">مكتبة العقد</h3>
          <p className="text-[11px] text-muted">أضف عقدة مباشرة إلى الكانفاس</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق مكتبة العقد"
          className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-subtle cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 border-b border-line space-y-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted absolute right-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن عقدة (RAG، لوحات، بوابة...)"
            className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-paper border border-line rounded-md text-ink focus:outline-none focus:border-accent"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setSelectedCat("all")}
            className={`px-2 py-1 text-[11px] rounded cursor-pointer transition-colors ${
              selectedCat === "all"
                ? "bg-ink text-sheet font-medium"
                : "bg-subtle text-muted hover:text-ink"
            }`}
          >
            الكل
          </button>
          {NODE_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedCat(c.id)}
              className={`px-2 py-1 text-[11px] rounded cursor-pointer transition-colors ${
                selectedCat === c.id
                  ? "bg-ink text-sheet font-medium"
                  : "bg-subtle text-muted hover:text-ink"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {filtered.length === 0 ? (
          <p className="text-xs text-muted text-center py-8">لا توجد عقد مطابقة للبحث.</p>
        ) : (
          filtered.map((item) => {
            const cat = NODE_CATEGORIES.find((c) => c.id === item.category);
            return (
              <button
                key={item.type}
                type="button"
                onClick={() => onAddNode(item.type)}
                className="w-full text-right p-2.5 rounded-lg border border-line bg-paper hover:bg-subtle hover:border-line-strong transition-colors flex items-start justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      style={{ backgroundColor: cat?.accentHex }}
                      className="w-2 h-2 rounded-full shrink-0"
                    />
                    <span className="text-xs font-semibold text-ink truncate">{item.title}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted leading-relaxed line-clamp-2">
                    {item.shortDesc}
                  </p>
                </div>
                <Plus className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
