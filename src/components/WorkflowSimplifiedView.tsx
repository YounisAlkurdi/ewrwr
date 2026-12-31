import {
  AlertTriangle,
  ArrowDown,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clapperboard,
  Database,
  FileText,
  Image as ImageIcon,
  Loader2,
  Play,
  Settings2,
  ShieldAlert,
  SkipForward,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import type { WorkflowMacroStage, WorkflowMacroStageId } from "../lib/workflowStages";
import type { WorkflowNodeStatus } from "../types/workflow";

interface WorkflowSimplifiedViewProps {
  stages: WorkflowMacroStage[];
  selectedNodeId: string | null;
  isExecuting: boolean;
  onRunStage: (nodeIds: string[]) => void;
  onRunNode: (nodeId: string) => void;
  onOpenInspector: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
}

const ACCENT_STYLES: Record<
  WorkflowMacroStage["accent"],
  {
    hex: string;
    iconBox: string;
    bar: string;
    activeBorder: string;
    kicker: string;
  }
> = {
  emerald: {
    hex: "#10b981",
    iconBox: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
    bar: "bg-emerald-500",
    activeBorder: "border-emerald-500/60 ring-1 ring-emerald-500/20",
    kicker: "text-emerald-700 dark:text-emerald-400",
  },
  indigo: {
    hex: "#6366f1",
    iconBox: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
    bar: "bg-indigo-500",
    activeBorder: "border-indigo-500/60 ring-1 ring-indigo-500/20",
    kicker: "text-indigo-700 dark:text-indigo-400",
  },
  amber: {
    hex: "#f59e0b",
    iconBox: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
    bar: "bg-amber-500",
    activeBorder: "border-amber-500/60 ring-1 ring-amber-500/20",
    kicker: "text-amber-700 dark:text-amber-400",
  },
  cyan: {
    hex: "#06b6d4",
    iconBox: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/25",
    bar: "bg-cyan-500",
    activeBorder: "border-cyan-500/60 ring-1 ring-cyan-500/20",
    kicker: "text-cyan-700 dark:text-cyan-400",
  },
  violet: {
    hex: "#8b5cf6",
    iconBox: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25",
    bar: "bg-violet-500",
    activeBorder: "border-violet-500/60 ring-1 ring-violet-500/20",
    kicker: "text-violet-700 dark:text-violet-400",
  },
  rose: {
    hex: "#f43f5e",
    iconBox: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
    bar: "bg-rose-500",
    activeBorder: "border-rose-500/60 ring-1 ring-rose-500/20",
    kicker: "text-rose-700 dark:text-rose-400",
  },
};

function StageIcon({ stageId, className = "w-4 h-4" }: { stageId: WorkflowMacroStageId; className?: string }) {
  switch (stageId) {
    case "stage_start_rag":
      return <Database className={className} />;
    case "stage_plan_draft":
      return <FileText className={className} />;
    case "stage_bible_refs":
      return <BookOpen className={className} />;
    case "stage_storyboard_lock":
      return <SlidersHorizontal className={className} />;
    case "stage_render":
      return <ImageIcon className={className} />;
    case "stage_direction_export":
      return <Clapperboard className={className} />;
    default:
      return <SlidersHorizontal className={className} />;
  }
}

function statusPillMeta(status: WorkflowNodeStatus): {
  label: string;
  classes: string;
  dot: string;
} {
  switch (status) {
    case "running":
      return {
        label: "تشغيل",
        classes: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25",
        dot: "bg-blue-500 animate-pulse",
      };
    case "done":
      return {
        label: "مكتمل",
        classes: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
        dot: "bg-emerald-500",
      };
    case "warning":
      return {
        label: "تحذير",
        classes: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
        dot: "bg-amber-500",
      };
    case "blocked":
      return {
        label: "محجوب",
        classes: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
        dot: "bg-rose-500",
      };
    case "error":
      return {
        label: "خطأ",
        classes: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
        dot: "bg-rose-500",
      };
    case "skipped":
      return {
        label: "متخطّى",
        classes: "bg-subtle text-muted border-line",
        dot: "bg-muted/60",
      };
    default:
      return {
        label: "جاهز",
        classes: "bg-paper text-muted border-line",
        dot: "bg-line-strong",
      };
  }
}

function StatusIcon({ status, className = "w-3.5 h-3.5" }: { status: WorkflowNodeStatus; className?: string }) {
  switch (status) {
    case "running":
      return <Loader2 className={`${className} animate-spin text-blue-600 dark:text-blue-400`} />;
    case "done":
      return <CheckCircle2 className={`${className} text-emerald-600 dark:text-emerald-400`} />;
    case "warning":
      return <AlertTriangle className={`${className} text-amber-600 dark:text-amber-400`} />;
    case "blocked":
      return <ShieldAlert className={`${className} text-rose-600 dark:text-rose-400`} />;
    case "error":
      return <XCircle className={`${className} text-rose-600 dark:text-rose-400`} />;
    case "skipped":
      return <SkipForward className={`${className} text-muted`} />;
    default:
      return <span className="inline-block w-2 h-2 rounded-full bg-line-strong shrink-0 mx-0.5" />;
  }
}

function buildStageTags(stage: WorkflowMacroStage): string[] {
  const tags: string[] = [];
  const types = new Set(stage.nodes.filter((n) => !n.disabled).map((n) => n.type));

  if (stage.id === "stage_start_rag") {
    if (types.has("batch_trigger")) tags.push("طابور");
    if (types.has("rag_search") || types.has("rag_fusion")) tags.push("RAG");
    if (types.has("idea_season_planner")) tags.push("موسم");
  } else if (stage.id === "stage_plan_draft") {
    if (types.has("chapter_planner")) tags.push("خطة");
    if (types.has("chapter_drafter")) tags.push("مسودة");
  } else if (stage.id === "stage_bible_refs") {
    if (types.has("bible_extractor")) tags.push("موسوعة");
    if (types.has("reference_generator")) tags.push("مراجع");
    if (types.has("pose_bank_generator")) tags.push("وضعيات");
    if (types.has("env_angle_splitter")) tags.push("3 زوايا");
    if (types.has("continuity_auditor")) tags.push("استمرارية");
  } else if (stage.id === "stage_storyboard_lock") {
    if (types.has("storyboard_splitter")) tags.push("لوحات");
    if (stage.nodes.some((n) => n.type === "art_direction_qa" && n.parameters?.phase === "pre-render")) {
      tags.push("قفل ضوء");
    }
  } else if (stage.id === "stage_render") {
    const bridge = stage.nodes.find((n) => n.type === "gemini_web_bridge");
    if (bridge) {
      const stripMode = String(bridge.parameters?.stripMode || "");
      tags.push(stripMode === "strip-3x" ? "شريط 3×" : stripMode === "strip-2x" ? "شريط 2×" : "جسر");
    }
    if (types.has("panel_image_renderer")) tags.push("API");
    if (types.has("bridge_smoke_test")) tags.push("فحص");
  } else if (stage.id === "stage_direction_export") {
    if (types.has("bubble_placement_audit")) tags.push("فقاعات");
    if (types.has("vision_qc_gate")) tags.push("QC");
    if (stage.nodes.some((n) => n.type === "art_direction_qa" && n.parameters?.phase !== "pre-render")) {
      tags.push("VFX/SFX");
    }
    if (types.has("reader_export")) tags.push("القارئ");
  }

  return tags.slice(0, 3);
}

function formatDuration(ms: number): string {
  if (!ms || ms < 100) return "";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}ث`;
}

export function WorkflowSimplifiedView({
  stages,
  selectedNodeId,
  isExecuting,
  onRunStage,
  onRunNode,
  onOpenInspector,
  onSelectNode,
}: WorkflowSimplifiedViewProps) {
  const [expandedStageIds, setExpandedStageIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (stageId: string) => {
    setExpandedStageIds((prev) => ({ ...prev, [stageId]: !prev[stageId] }));
  };

  const totalActive = stages.reduce((acc, s) => acc + s.totalCount, 0);
  const totalDone = stages.reduce((acc, s) => acc + s.doneCount, 0);
  const overallPct = totalActive > 0 ? Math.round((totalDone / totalActive) * 100) : 0;

  const firstRow = stages.slice(0, 3);
  const secondRow = stages.slice(3, 6);
  const remainingRows = stages.slice(6);

  const renderStageCard = (stage: WorkflowMacroStage, globalIdx: number) => {
    const accent = ACCENT_STYLES[stage.accent];
    const pill = statusPillMeta(stage.status);
    const isExpanded = Boolean(expandedStageIds[stage.id]);
    const pct = stage.totalCount > 0 ? Math.round((stage.doneCount / stage.totalCount) * 100) : 0;
    const hasSelectedChild = stage.nodes.some((n) => n.id === selectedNodeId);
    const durText = formatDuration(stage.durationMs);
    const tags = buildStageTags(stage);
    const stepCode = String(globalIdx + 1).padStart(2, "0");

    const rowPos = globalIdx % 3;
    const hasPrevInRow = rowPos > 0;
    const hasNextInRow = rowPos < 2 && globalIdx < stages.length - 1;
    const isRowConnectorDone = stage.status === "done";
    const isRowConnectorRunning = stage.status === "running";

    const borderClass =
      stage.status === "running"
        ? "border-blue-500/70 ring-2 ring-blue-500/15 shadow-md"
        : stage.status === "error" || stage.status === "blocked"
          ? "border-rose-500/60 shadow-sm"
          : stage.status === "done"
            ? "border-emerald-500/45 shadow-sm"
            : hasSelectedChild
              ? `${accent.activeBorder} shadow-md`
              : "border-line hover:border-line-strong shadow-sm hover:shadow-md";

    const railColorClass = isRowConnectorDone
      ? "bg-emerald-500"
      : isRowConnectorRunning
        ? "bg-blue-500 animate-pulse"
        : "bg-line-strong";

    return (
      <div key={stage.id} className="relative flex flex-col">
        <section
          aria-label={`مرحلة ${stage.titleAr}`}
          data-testid={`macro-stage-${stage.id}`}
          className={`group relative bg-sheet border rounded-xl overflow-visible transition-all duration-150 flex flex-col h-full ${borderClass}`}
        >
          {/* Crisp top accent hairline */}
          <div
            aria-hidden="true"
            className="h-[3px] w-full rounded-t-[11px] overflow-hidden bg-subtle"
          >
            <div
              className={`h-full w-full transition-opacity duration-200 ${
                stage.status === "running"
                  ? "bg-blue-500 animate-pulse"
                  : stage.status === "error" || stage.status === "blocked"
                    ? "bg-rose-500"
                    : stage.status === "done"
                      ? "bg-emerald-500"
                      : ""
              }`}
              style={
                stage.status === "idle" || stage.status === "skipped" || stage.status === "warning"
                  ? { backgroundColor: accent.hex, opacity: 0.78 }
                  : undefined
              }
            />
          </div>

          {/* Right-edge input socket port (RTL incoming) */}
          {hasPrevInRow && (
            <span
              aria-hidden="true"
              className="hidden lg:flex absolute top-[54px] -right-[6px] w-[11px] h-[11px] rounded-full bg-sheet border-2 border-line-strong items-center justify-center z-10 pointer-events-none"
            >
              <span className="w-1 h-1 rounded-full bg-muted/60" />
            </span>
          )}

          {/* Left-edge output socket port + horizontal pipeline rail to next card (RTL outgoing) */}
          {hasNextInRow && (
            <>
              <span
                aria-hidden="true"
                className={`hidden lg:flex absolute top-[54px] -left-[6px] w-[11px] h-[11px] rounded-full bg-sheet border-2 items-center justify-center z-10 pointer-events-none ${
                  isRowConnectorDone
                    ? "border-emerald-500"
                    : isRowConnectorRunning
                      ? "border-blue-500"
                      : "border-line-strong"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isRowConnectorDone
                      ? "bg-emerald-500"
                      : isRowConnectorRunning
                        ? "bg-blue-500"
                        : "bg-line-strong"
                  }`}
                />
              </span>
              <span
                aria-hidden="true"
                className="hidden lg:flex absolute top-[58px] -left-[22px] w-[16px] items-center justify-center z-0 pointer-events-none"
              >
                <span className={`block h-[2px] w-full rounded-full ${railColorClass}`} />
                <ChevronLeft
                  className={`absolute w-3 h-3 bg-paper rounded-full ${
                    isRowConnectorDone
                      ? "text-emerald-500"
                      : isRowConnectorRunning
                        ? "text-blue-500"
                        : "text-muted"
                  }`}
                />
              </span>
            </>
          )}

          {/* Card Body */}
          <div className="p-4 flex-1 flex flex-col">
            {/* Top row: Icon tile + Kicker/Title + Status Pill */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${accent.iconBox}`}
                >
                  <StageIcon stageId={stage.id} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-mono font-bold tracking-wider uppercase tabular-nums ${accent.kicker}`}
                    >
                      STAGE {stepCode}
                    </span>
                    {durText && (
                      <span className="text-[10px] font-mono tabular-nums text-muted">
                        · {durText}
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-ink leading-snug mt-0.5 truncate">
                    {stage.titleAr}
                  </h3>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap shrink-0 mt-0.5 ${pill.classes}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pill.dot}`} />
                <span>{pill.label}</span>
              </span>
            </div>

            {/* Aligned subtitle */}
            <p className="text-[11px] text-muted leading-relaxed mt-2.5 line-clamp-2 min-h-[2.25rem]">
              {stage.subtitleAr}
            </p>

            {/* Real technical capability chips */}
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 min-h-[1.35rem]">
              {tags.map((tag) => {
                const isAscii = /^[A-Za-z0-9/×\s.-]+$/.test(tag);
                return (
                  <span
                    key={tag}
                    className={`inline-flex items-center px-2 py-0.5 rounded border border-line bg-paper text-[10px] font-medium text-muted ${
                      isAscii ? "font-mono tracking-tight" : ""
                    }`}
                  >
                    {tag}
                  </span>
                );
              })}
              {stage.disabledCount > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded border border-dashed border-line-strong text-[10px] font-medium text-muted">
                  {stage.disabledCount} معطّلة
                </span>
              )}
            </div>

            {/* Progress track */}
            <div className="mt-3 pt-2.5 border-t border-line/70">
              <div className="flex items-center justify-between text-[11px] text-muted mb-1.5">
                <span className="inline-flex items-center gap-1">
                  <span className="font-mono tabular-nums font-semibold text-ink/80">
                    {stage.doneCount}/{stage.totalCount}
                  </span>
                  <span>عقدة مكتملة</span>
                </span>
                <span className="font-mono tabular-nums font-semibold text-ink">
                  {pct}%
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-subtle overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    stage.status === "error" || stage.status === "blocked"
                      ? "bg-rose-500"
                      : stage.status === "done"
                        ? "bg-emerald-500"
                        : accent.bar
                  }`}
                  style={{ width: `${stage.status === "running" ? Math.max(25, pct) : pct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Inset Footer Control Bar */}
          <div className="px-4 py-2.5 bg-paper/70 border-t border-line rounded-b-[11px] flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => onRunStage(stage.nodeIds)}
              aria-label={`تشغيل مرحلة ${stage.titleAr}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-accent text-white hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap transition-colors"
            >
              {stage.status === "running" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              <span>تشغيل المرحلة</span>
            </button>

            <button
              type="button"
              onClick={() => toggleExpand(stage.id)}
              aria-expanded={isExpanded}
              aria-label={`إظهار أو إخفاء العقد الداخلية لمرحلة ${stage.titleAr}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-line bg-sheet text-muted hover:text-ink hover:border-line-strong cursor-pointer whitespace-nowrap transition-colors"
            >
              <span className="inline-flex items-center gap-1">
                <span>العقد</span>
                <span className="font-mono tabular-nums">({stage.nodes.length})</span>
              </span>
              {isExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Collapsible inner atomic nodes list */}
          {isExpanded && (
            <div className="px-3.5 py-3 border-t border-line bg-sheet rounded-b-[11px] space-y-1.5">
              {stage.nodes.map((node, nodeIdx) => {
                const isSelected = selectedNodeId === node.id;
                const nodeDur = formatDuration(node.durationMs || 0);
                return (
                  <div
                    key={node.id}
                    className={`rounded-lg border px-2.5 py-2 transition-colors ${
                      isSelected
                        ? "border-accent/60 bg-accent/5"
                        : "border-line bg-paper/75 hover:bg-subtle/70"
                    } ${node.disabled ? "opacity-55" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        title={node.title}
                        onClick={() => {
                          onSelectNode(node.id);
                          onOpenInspector(node.id);
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-right cursor-pointer"
                      >
                        <span className="text-[10px] font-mono tabular-nums text-muted/80 w-4 shrink-0">
                          {String(nodeIdx + 1).padStart(2, "0")}
                        </span>
                        <StatusIcon
                          status={node.disabled ? "skipped" : node.status}
                          className="w-3.5 h-3.5 shrink-0"
                        />
                        <span className="text-xs font-medium text-ink truncate">
                          {node.title}
                        </span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {nodeDur && (
                          <span className="text-[10px] font-mono tabular-nums text-muted px-1">
                            {nodeDur}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={isExecuting}
                          onClick={() => onRunNode(node.id)}
                          aria-label={`تشغيل عقدة ${node.title}`}
                          title="تشغيل هذه العقدة فقط"
                          className="p-1 rounded-md hover:bg-sheet text-muted hover:text-accent disabled:opacity-40 cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectNode(node.id);
                            onOpenInspector(node.id);
                          }}
                          aria-label={`إعدادات عقدة ${node.title}`}
                          title="فتح فحص وإعدادات العقدة"
                          className="p-1 rounded-md hover:bg-sheet text-muted hover:text-ink cursor-pointer"
                        >
                          <Settings2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    {node.error && (
                      <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400 leading-snug line-clamp-2 pr-6">
                        {node.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Mobile vertical flow connector */}
        {globalIdx < stages.length - 1 && (
          <div
            aria-hidden="true"
            className="flex md:hidden justify-center py-1.5 text-line-strong pointer-events-none"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      dir="rtl"
      data-testid="simplified-workflow-view"
      className="w-full h-full overflow-y-auto overflow-x-hidden pt-24 pb-20 px-4 sm:px-6 lg:px-8"
    >
      <div className="max-w-6xl mx-auto">
        {/* Studio Overview Header */}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[10px] font-mono font-bold tracking-[0.18em] uppercase text-muted">
              PRODUCTION PIPELINE · {stages.length} STAGES
            </p>
            <h2 className="text-base sm:text-lg font-bold text-ink mt-0.5">
              خط الإنتاج المبسّط
            </h2>
            <p className="text-xs text-muted mt-0.5">
              6 مراحل مترابطة تشغّل كل عقدها الداخلية بترتيب التنفيذ الحقيقي مع قفل الضوء والاتساق.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0 bg-sheet border border-line rounded-xl px-3.5 py-2 shadow-sm">
            <div className="flex items-center gap-1" aria-hidden="true">
              {stages.map((st) => (
                <span
                  key={st.id}
                  title={st.titleAr}
                  className={`w-2 h-2 rounded-full transition-colors ${
                    st.status === "done"
                      ? "bg-emerald-500"
                      : st.status === "running"
                        ? "bg-blue-500 animate-pulse"
                        : st.status === "error" || st.status === "blocked"
                          ? "bg-rose-500"
                          : "bg-subtle border border-line-strong"
                  }`}
                />
              ))}
            </div>
            <div className="w-20 h-1.5 rounded-full bg-subtle overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                style={{ width: `${overallPct}%` }}
              />
            </div>
            <span className="text-xs font-mono tabular-nums font-bold text-ink">
              {totalDone}/{totalActive}
            </span>
          </div>
        </div>

        {/* Row 1 (Stages 01 → 02 → 03) */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-7 gap-y-4 items-stretch">
          {firstRow.map((stage, i) => renderStageCard(stage, i))}
        </div>

        {/* Clean engineered transition bar connecting Row 1 → Row 2 on desktop */}
        {secondRow.length > 0 && (
          <div
            aria-hidden="true"
            className="hidden lg:flex items-center gap-3 my-4 px-2 select-none"
          >
            <div className="h-px flex-1 bg-line-strong/80" />
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-line bg-sheet/95 text-[11px] font-medium text-muted shadow-xs">
              <ArrowDown className="w-3.5 h-3.5 text-accent" />
              <span>
                الانتقال إلى {secondRow[0].titleAr}
              </span>
              <span className="font-mono text-[10px] text-muted/80">
                (STAGE 04)
              </span>
            </div>
            <div className="h-px flex-1 bg-line-strong/80" />
          </div>
        )}

        {/* Row 2 (Stages 04 → 05 → 06) */}
        {secondRow.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-7 gap-y-4 mt-4 lg:mt-0 items-stretch">
            {secondRow.map((stage, i) => renderStageCard(stage, i + 3))}
          </div>
        )}

        {/* Any overflow stages if added in future */}
        {remainingRows.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-7 gap-y-4 mt-6 items-stretch">
            {remainingRows.map((stage, i) => renderStageCard(stage, i + 6))}
          </div>
        )}
      </div>
    </div>
  );
}
