import {
  Accessibility,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  Eye,
  FileText,
  GitBranch,
  GitMerge,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  ListChecks,
  Loader2,
  MessageSquare,
  Play,
  Power,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import type React from "react";
import { getNodeCatalogItem, NODE_CATEGORIES } from "../lib/workflowCatalog";
import type { WorkflowNode } from "../types/workflow";

export const NODE_CARD_WIDTH = 264;
export const INPUT_PORT_Y = 42;

export function getOutputPortY(node: WorkflowNode, portIndex: number, totalPorts: number): number {
  if (totalPorts <= 1) return 42;
  return 32 + portIndex * 26;
}

function NodeIcon({ icon, className }: { icon: string; className?: string }) {
  const props = { className: className || "w-4 h-4 shrink-0" };
  switch (icon) {
    case "Play":
      return <Play {...props} />;
    case "Layers":
      return <Layers {...props} />;
    case "Send":
      return <Send {...props} />;
    case "Sparkles":
      return <Sparkles {...props} />;
    case "ListChecks":
      return <ListChecks {...props} />;
    case "FileText":
      return <FileText {...props} />;
    case "Search":
      return <Search {...props} />;
    case "GitMerge":
      return <GitMerge {...props} />;
    case "BookOpen":
      return <BookOpen {...props} />;
    case "Accessibility":
      return <Accessibility {...props} />;
    case "Compass":
      return <Compass {...props} />;
    case "LayoutGrid":
      return <LayoutGrid {...props} />;
    case "ShieldCheck":
      return <ShieldCheck {...props} />;
    case "GitBranch":
      return <GitBranch {...props} />;
    case "Image":
      return <ImageIcon {...props} />;
    case "Globe":
      return <Globe {...props} />;
    case "Eye":
      return <Eye {...props} />;
    case "MessageSquare":
      return <MessageSquare {...props} />;
    case "Download":
      return <Download {...props} />;
    default:
      return <Sparkles {...props} />;
  }
}

interface WorkflowNodeCardProps {
  node: WorkflowNode;
  selected: boolean;
  isConnecting: boolean;
  onMouseDownCard: (e: React.MouseEvent, nodeId: string) => void;
  onDoubleClickCard: (nodeId: string) => void;
  onStartWire: (e: React.MouseEvent, nodeId: string, portId: string) => void;
  onEndWire: (e: React.MouseEvent, nodeId: string, portId: string) => void;
  onRunNode: (nodeId: string) => void;
  onToggleExpand: (nodeId: string) => void;
  onToggleDisable: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

export function WorkflowNodeCard({
  node,
  selected,
  isConnecting,
  onMouseDownCard,
  onDoubleClickCard,
  onStartWire,
  onEndWire,
  onRunNode,
  onToggleExpand,
  onToggleDisable,
  onDeleteNode,
}: WorkflowNodeCardProps) {
  const catalog = getNodeCatalogItem(node.type);
  const catMeta = NODE_CATEGORIES.find((c) => c.id === node.category) || NODE_CATEGORIES[0];

  const statusMeta = (() => {
    if (node.disabled) {
      return {
        label: "معطل",
        color: "text-muted",
        border: "border-dashed border-line-strong opacity-65",
        icon: <Power className="w-3.5 h-3.5 text-muted" />,
      };
    }
    switch (node.status) {
      case "running":
        return {
          label: "قيد التنفيذ",
          color: "text-blue-600 dark:text-blue-400",
          border: "border-blue-500 ring-2 ring-blue-500/20",
          icon: <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin" />,
        };
      case "done":
        return {
          label: "مكتمل",
          color: "text-emerald-700 dark:text-emerald-400",
          border: "border-emerald-500/60",
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />,
        };
      case "warning":
        return {
          label: "تنبيه",
          color: "text-amber-700 dark:text-amber-400",
          border: "border-amber-500/70",
          icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />,
        };
      case "blocked":
        return {
          label: "محجوب",
          color: "text-rose-700 dark:text-rose-400",
          border: "border-rose-500",
          icon: <ShieldAlert className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />,
        };
      case "error":
        return {
          label: "خطأ",
          color: "text-red-700 dark:text-red-400",
          border: "border-red-500",
          icon: <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />,
        };
      case "skipped":
        return {
          label: "تم التجاوز",
          color: "text-muted",
          border: "border-line",
          icon: null,
        };
      default:
        return {
          label: "جاهز",
          color: "text-muted",
          border: "border-line",
          icon: null,
        };
    }
  })();

  const durationText =
    typeof node.durationMs === "number"
      ? node.durationMs >= 1000
        ? `${(node.durationMs / 1000).toFixed(1)}ث`
        : `${node.durationMs}مس`
      : null;

  return (
    <div
      dir="rtl"
      style={{
        left: `${node.position.x}px`,
        top: `${node.position.y}px`,
        width: `${NODE_CARD_WIDTH}px`,
      }}
      onMouseDown={(e) => onMouseDownCard(e, node.id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClickCard(node.id);
      }}
      className={`group absolute select-none bg-sheet rounded-xl border transition-shadow cursor-grab active:cursor-grabbing ${
        selected
          ? "border-accent ring-2 ring-accent/25 shadow-lg z-20"
          : `${statusMeta.border} shadow-sm hover:shadow-md z-10`
      }`}
    >
      {/* Input Port (Right edge in RTL flow) */}
      {catalog.inputs.length > 0 && (
        <button
          type="button"
          title="منفذ الدخل — اسحب السلك إلى هنا للربط"
          aria-label={`منفذ الدخل لعقدة ${node.title}`}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => {
            e.stopPropagation();
            onEndWire(e, node.id, catalog.inputs[0].id);
          }}
          style={{ top: `${INPUT_PORT_Y - 8}px`, right: "-9px" }}
          className={`absolute w-4 h-4 rounded-full border-2 bg-sheet transition-transform cursor-crosshair flex items-center justify-center ${
            isConnecting
              ? "border-accent scale-125 ring-4 ring-accent/20"
              : "border-line-strong hover:border-accent hover:scale-110"
          }`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-line-strong" />
        </button>
      )}

      {/* Output Ports (Left edge in RTL flow) */}
      {catalog.outputs.map((outPort, idx) => {
        const y = getOutputPortY(node, idx, catalog.outputs.length);
        const portColor =
          outPort.kind === "pass"
            ? "border-emerald-500 hover:bg-emerald-500"
            : outPort.kind === "blocked" || outPort.kind === "retry"
              ? "border-rose-500 hover:bg-rose-500"
              : "border-line-strong hover:border-accent hover:bg-accent";
        return (
          <div
            key={outPort.id}
            style={{ top: `${y - 8}px`, left: "-9px" }}
            className="absolute flex items-center"
          >
            <button
              type="button"
              title={`منفذ الخرج: ${outPort.label} — اسحب للتوصيل`}
              aria-label={`منفذ الخرج ${outPort.label} لعقدة ${node.title}`}
              onMouseDown={(e) => {
                e.stopPropagation();
                onStartWire(e, node.id, outPort.id);
              }}
              className={`w-4 h-4 rounded-full border-2 bg-sheet transition-transform hover:scale-125 cursor-crosshair ${portColor}`}
            />
            {catalog.outputs.length > 1 && (
              <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute right-full mr-1.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-medium bg-sheet/95 border border-line rounded text-muted pointer-events-none whitespace-nowrap shadow-xs z-30">
                {outPort.label}
              </span>
            )}
          </div>
        );
      })}

      {/* Floating Quick Toolbar on Hover/Selected */}
      <div
        className={`absolute -top-8 left-2 flex items-center gap-1 bg-sheet border border-line rounded-lg px-1.5 py-1 shadow-sm transition-opacity ${
          selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          title="تشغيل هذه العقدة"
          onClick={() => onRunNode(node.id)}
          className="p-1 rounded hover:bg-subtle text-emerald-600 dark:text-emerald-400 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title={node.disabled ? "تفعيل العقدة" : "تعطيل العقدة"}
          onClick={() => onToggleDisable(node.id)}
          className="p-1 rounded hover:bg-subtle text-muted hover:text-ink cursor-pointer"
        >
          <Power className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="حذف العقدة"
          onClick={() => onDeleteNode(node.id)}
          className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/50 text-muted hover:text-red-600 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Card Body */}
      <div className="p-3.5">
        <div className="flex items-start gap-2.5">
          <div
            style={{ backgroundColor: `${catMeta.accentHex}15`, color: catMeta.accentHex }}
            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border border-line"
          >
            <NodeIcon icon={catalog.icon} className="w-4 h-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-ink truncate" title={node.title}>
                {node.title}
              </h4>
              <div className="flex items-center gap-1 shrink-0 text-[11px] font-medium">
                {statusMeta.icon}
                <span className={statusMeta.color}>{statusMeta.label}</span>
              </div>
            </div>

            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted tabular-nums">
              <span className="truncate">{catMeta.label}</span>
              {typeof node.itemCount === "number" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{node.itemCount} عنصر</span>
                </>
              )}
              {durationText && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{durationText}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {node.error && (
          <p className="mt-2 text-[11px] text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-1 line-clamp-2">
            {node.error}
          </p>
        )}

        {/* Sub-steps toggle */}
        <div className="mt-2.5 pt-2 border-t border-line flex items-center justify-between text-[11px]">
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => onToggleExpand(node.id)}
            className="inline-flex items-center gap-1 text-muted hover:text-ink cursor-pointer"
          >
            {node.expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>تفاصيل الخطوات ({node.subSteps?.length || 0})</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => onDoubleClickCard(node.id)}
            className="text-accent hover:underline font-medium cursor-pointer"
          >
            فحص I/O
          </button>
        </div>

        {node.expanded && node.subSteps && node.subSteps.length > 0 && (
          <ul className="mt-2 space-y-1.5 text-[11px] border-t border-line pt-2">
            {node.subSteps.map((st) => (
              <li key={st.id} className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {st.status === "done" ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                  ) : st.status === "running" ? (
                    <Loader2 className="w-3 h-3 text-blue-600 animate-spin shrink-0" />
                  ) : st.status === "failed" ? (
                    <AlertTriangle className="w-3 h-3 text-red-600 shrink-0" />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-line-strong shrink-0 mx-0.5" />
                  )}
                  <span className="text-ink truncate">{st.label}</span>
                </div>
                {st.detail && (
                  <span className="text-[10px] text-muted truncate max-w-[100px]" title={st.detail}>
                    {st.detail}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
