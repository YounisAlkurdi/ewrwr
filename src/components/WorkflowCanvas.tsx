import {
  GitBranch,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
  Workflow,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getNodeCatalogItem } from "../lib/workflowCatalog";
import { buildWorkflowMacroStages } from "../lib/workflowStages";
import { computeAutoLayoutNodes, isFlatSingleRowLayout } from "../lib/workflow/autoLayout";
import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from "../types/workflow";
import {
  getOutputPortY,
  INPUT_PORT_Y,
  NODE_CARD_WIDTH,
  WorkflowNodeCard,
} from "./WorkflowNodeCard";
import { WorkflowSimplifiedView } from "./WorkflowSimplifiedView";

const VIEW_MODE_STORAGE_KEY = "sefr_wf_view_mode_v2";

interface WorkflowCanvasProps {
  workflow: WorkflowDefinition;
  selectedNodeId: string | null;
  isExecuting?: boolean;
  onSelectNode: (nodeId: string | null) => void;
  onOpenInspector: (nodeId: string) => void;
  onChangeWorkflow: (updater: (prev: WorkflowDefinition) => WorkflowDefinition) => void;
  onRunNode: (nodeId: string) => void;
  onRunStage: (nodeIds: string[]) => void;
  onOpenPalette: () => void;
}

function createsCycle(edges: WorkflowEdge[], sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return true;
  const stack = [targetId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === sourceId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of edges) {
      if (e.sourceNodeId === cur) stack.push(e.targetNodeId);
    }
  }
  return false;
}

function buildBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  // Same-row RTL flow: exit left from source (x1) -> enter right at target (x2)
  if (x1 >= x2 - 20) {
    const dx = Math.max(52, Math.abs(x1 - x2) * 0.48);
    const c1x = x1 - dx;
    const c2x = x2 + dx;
    return `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
  }
  // Cross-row return lane: drop smoothly into the gutter between rows and enter next row from right
  const stub = 34;
  const r = 16;
  const down = y2 >= y1;
  const s = down ? 1 : -1;
  const midY = (y1 + y2) / 2;
  const leftX = x1 - stub;
  const rightX = x2 + stub;
  return [
    `M ${x1} ${y1}`,
    `L ${leftX + r} ${y1}`,
    `Q ${leftX} ${y1} ${leftX} ${y1 + s * r}`,
    `L ${leftX} ${midY - s * r}`,
    `Q ${leftX} ${midY} ${leftX + r} ${midY}`,
    `L ${rightX - r} ${midY}`,
    `Q ${rightX} ${midY} ${rightX} ${midY + s * r}`,
    `L ${rightX} ${y2 - s * r}`,
    `Q ${rightX} ${y2} ${rightX - r} ${y2}`,
    `L ${x2} ${y2}`,
  ].join(" ");
}

function getEdgeMidpoint(x1: number, y1: number, x2: number, y2: number): { x: number; y: number } {
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
}

export function WorkflowCanvas({
  workflow,
  selectedNodeId,
  isExecuting = false,
  onSelectNode,
  onOpenInspector,
  onChangeWorkflow,
  onRunNode,
  onRunStage,
  onOpenPalette,
}: WorkflowCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const autoWrappedIdsRef = useRef<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<"simplified" | "detailed">(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === "detailed" || saved === "simplified") return saved;
    } catch {
      // ignore storage access issues
    }
    return "detailed";
  });
  const [zoom, setZoom] = useState(0.84);
  const [pan, setPan] = useState({ x: 80, y: 110 });
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const macroStages = useMemo(() => buildWorkflowMacroStages(workflow), [workflow]);

  const changeViewMode = (mode: "simplified" | "detailed") => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore storage access issues
    }
  };
  const [draggingNode, setDraggingNode] = useState<{
    id: string;
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);
  const [panning, setPanning] = useState<{
    startMouseX: number;
    startMouseY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const [wiring, setWiring] = useState<{
    sourceNodeId: string;
    sourcePort: string;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const fitViewForNodes = useCallback((targetNodes: WorkflowNode[]) => {
    const el = containerRef.current;
    if (!el || targetNodes.length === 0) return;
    const rect = el.getBoundingClientRect();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of targetNodes) {
      minX = Math.min(minX, n.position.x);
      maxX = Math.max(maxX, n.position.x + NODE_CARD_WIDTH);
      minY = Math.min(minY, n.position.y);
      maxY = Math.max(maxY, n.position.y + 135);
    }
    const contentW = Math.max(320, maxX - minX + 160);
    const contentH = Math.max(260, maxY - minY + 190);
    const nextZoom = Math.min(1.0, Math.max(0.42, Math.min(rect.width / contentW, rect.height / contentH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({
      x: rect.width / 2 - centerX * nextZoom,
      y: rect.height / 2 - centerY * nextZoom + 18,
    });
  }, []);

  const fitView = useCallback(() => {
    fitViewForNodes(workflow.nodes);
  }, [fitViewForNodes, workflow.nodes]);

  const handleAutoLayout = useCallback(() => {
    const laidOut = computeAutoLayoutNodes(workflow.nodes, workflow.edges);
    onChangeWorkflow((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      nodes: laidOut,
    }));
    window.setTimeout(() => fitViewForNodes(laidOut), 20);
  }, [workflow.nodes, workflow.edges, onChangeWorkflow, fitViewForNodes]);

  // Auto-wrap legacy single-row horizontal trains once per workflow id, and fit on mount/switch
  useEffect(() => {
    if (viewMode !== "detailed") return;
    if (
      !autoWrappedIdsRef.current.has(workflow.id) &&
      isFlatSingleRowLayout(workflow.nodes, NODE_CARD_WIDTH)
    ) {
      autoWrappedIdsRef.current.add(workflow.id);
      const laidOut = computeAutoLayoutNodes(workflow.nodes, workflow.edges);
      onChangeWorkflow((prev) => ({
        ...prev,
        nodes: laidOut,
      }));
      const t = window.setTimeout(() => fitViewForNodes(laidOut), 40);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => fitView(), 30);
    return () => window.clearTimeout(t);
  }, [workflow.id, viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const clientToCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom],
  );

  const handleMouseDownCanvas = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    onSelectNode(null);
    setSelectedEdgeId(null);
    setPanning({
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    });
  };

  const handleMouseDownCard = (e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    onSelectNode(nodeId);
    setSelectedEdgeId(null);
    const node = workflow.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    setDraggingNode({
      id: nodeId,
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: node.position.x,
      startY: node.position.y,
    });
  };

  const handleStartWire = (e: React.MouseEvent, nodeId: string, portId: string) => {
    const node = workflow.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const cat = getNodeCatalogItem(node.type);
    const portIndex = Math.max(0, cat.outputs.findIndex((p) => p.id === portId));
    const startX = node.position.x;
    const startY = node.position.y + getOutputPortY(node, portIndex, cat.outputs.length);
    const cur = clientToCanvas(e.clientX, e.clientY);
    setWiring({
      sourceNodeId: nodeId,
      sourcePort: portId,
      startX,
      startY,
      curX: cur.x,
      curY: cur.y,
    });
  };

  const handleEndWire = (_e: React.MouseEvent, targetNodeId: string, targetPort: string) => {
    if (!wiring) return;
    const { sourceNodeId, sourcePort } = wiring;
    setWiring(null);
    if (sourceNodeId === targetNodeId) return;
    if (createsCycle(workflow.edges, sourceNodeId, targetNodeId)) return;
    onChangeWorkflow((prev) => {
      const exists = prev.edges.some(
        (ed) =>
          ed.sourceNodeId === sourceNodeId &&
          ed.sourcePort === sourcePort &&
          ed.targetNodeId === targetNodeId &&
          ed.targetPort === targetPort,
      );
      if (exists) return prev;
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        edges: [
          ...prev.edges,
          {
            id: `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            sourceNodeId,
            sourcePort,
            targetNodeId,
            targetPort,
          },
        ],
      };
    });
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (draggingNode) {
        const dx = (e.clientX - draggingNode.startMouseX) / zoom;
        const dy = (e.clientY - draggingNode.startMouseY) / zoom;
        const nextX = Math.round((draggingNode.startX + dx) / 10) * 10;
        const nextY = Math.round((draggingNode.startY + dy) / 10) * 10;
        onChangeWorkflow((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) =>
            n.id === draggingNode.id ? { ...n, position: { x: nextX, y: nextY } } : n,
          ),
        }));
      } else if (panning) {
        setPan({
          x: panning.startPanX + (e.clientX - panning.startMouseX),
          y: panning.startPanY + (e.clientY - panning.startMouseY),
        });
      } else if (wiring) {
        const pt = clientToCanvas(e.clientX, e.clientY);
        setWiring((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
      }
    };
    const onUp = () => {
      setDraggingNode(null);
      setPanning(null);
      setWiring(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [draggingNode, panning, wiring, zoom, clientToCanvas, onChangeWorkflow]);

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      const factor = e.deltaY < 0 ? 1.07 : 0.93;
      const nextZoom = Math.min(1.6, Math.max(0.32, zoom * factor));
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setPan({
        x: mx - ((mx - pan.x) / zoom) * nextZoom,
        y: my - ((my - pan.y) / zoom) * nextZoom,
      });
      setZoom(nextZoom);
    }
  };

  const nodeMap = useMemo(() => {
    const m = new Map<string, WorkflowNode>();
    for (const n of workflow.nodes) m.set(n.id, n);
    return m;
  }, [workflow.nodes]);

  const minimapBounds = useMemo(() => {
    if (workflow.nodes.length === 0) return { minX: 0, minY: 0, w: 800, h: 500 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of workflow.nodes) {
      minX = Math.min(minX, n.position.x);
      maxX = Math.max(maxX, n.position.x + NODE_CARD_WIDTH);
      minY = Math.min(minY, n.position.y);
      maxY = Math.max(maxY, n.position.y + 120);
    }
    return {
      minX: minX - 80,
      minY: minY - 80,
      w: Math.max(400, maxX - minX + 160),
      h: Math.max(260, maxY - minY + 160),
    };
  }, [workflow.nodes]);

  const deleteEdge = (edgeId: string) => {
    onChangeWorkflow((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      edges: prev.edges.filter((e) => e.id !== edgeId),
    }));
    setSelectedEdgeId(null);
  };

  return (
    <div
      ref={containerRef}
      dir="ltr"
      onMouseDown={viewMode === "detailed" ? handleMouseDownCanvas : undefined}
      onWheel={viewMode === "detailed" ? handleWheel : undefined}
      className={`relative flex-1 h-full overflow-hidden n8n-dot-grid ${
        viewMode === "detailed" ? "select-none cursor-grab active:cursor-grabbing" : ""
      }`}
    >
      {viewMode === "simplified" && workflow.nodes.length > 0 && (
        <WorkflowSimplifiedView
          stages={macroStages}
          selectedNodeId={selectedNodeId}
          isExecuting={isExecuting}
          onRunStage={onRunStage}
          onRunNode={onRunNode}
          onOpenInspector={onOpenInspector}
          onSelectNode={(id) => onSelectNode(id)}
        />
      )}

      {/* Transformed Coordinate Space (Detailed DAG View) */}
      {viewMode === "detailed" && (
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
        className="absolute inset-0 pointer-events-none"
      >
        {/* SVG Edges */}
        <svg className="overflow-visible absolute top-0 left-0 w-1 h-1 pointer-events-auto">
          <defs>
            <marker id="wf-arrow-slate" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#64748b" />
            </marker>
            <marker id="wf-arrow-emerald" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#059669" />
            </marker>
            <marker id="wf-arrow-rose" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#e11d48" />
            </marker>
            <marker id="wf-arrow-blue" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#1d4ed8" />
            </marker>
          </defs>
          {workflow.edges.map((edge) => {
            const src = nodeMap.get(edge.sourceNodeId);
            const tgt = nodeMap.get(edge.targetNodeId);
            if (!src || !tgt) return null;
            const srcCat = getNodeCatalogItem(src.type);
            const portIdx = Math.max(0, srcCat.outputs.findIndex((p) => p.id === edge.sourcePort));
            const x1 = src.position.x;
            const y1 = src.position.y + getOutputPortY(src, portIdx, srcCat.outputs.length);
            const x2 = tgt.position.x + NODE_CARD_WIDTH;
            const y2 = tgt.position.y + INPUT_PORT_Y;
            const d = buildBezierPath(x1, y1, x2, y2);

            const portSpec = srcCat.outputs[portIdx];
            const isActiveFlow = src.status === "running" || (src.status === "done" && tgt.status === "running");
            const isDoneFlow = src.status === "done" && tgt.status === "done";
            const isSelected = selectedEdgeId === edge.id;

            const strokeColor = isSelected
              ? "#1d4ed8"
              : portSpec?.kind === "blocked" || portSpec?.kind === "retry"
                ? "#e11d48"
                : isActiveFlow || isDoneFlow
                  ? "#059669"
                  : "#64748b";
            const markerId = isSelected
              ? "url(#wf-arrow-blue)"
              : portSpec?.kind === "blocked" || portSpec?.kind === "retry"
                ? "url(#wf-arrow-rose)"
                : isActiveFlow || isDoneFlow
                  ? "url(#wf-arrow-emerald)"
                  : "url(#wf-arrow-slate)";

            const mid = getEdgeMidpoint(x1, y1, x2, y2);

            return (
              <g key={edge.id}>
                {/* Wide invisible hit target */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  className="cursor-pointer"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setSelectedEdgeId(edge.id);
                    onSelectNode(null);
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isSelected ? 3 : 2.25}
                  strokeLinecap="round"
                  markerEnd={markerId}
                  opacity={isSelected || isActiveFlow || isDoneFlow ? 1 : 0.72}
                  className={isActiveFlow ? "n8n-edge-active pointer-events-none" : "pointer-events-none"}
                />
                {isSelected && (
                  <g
                    transform={`translate(${mid.x}, ${mid.y})`}
                    className="cursor-pointer"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      deleteEdge(edge.id);
                    }}
                  >
                    <circle r={12} fill="#ef4444" stroke="#ffffff" strokeWidth={2} />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="bold"
                    >
                      ×
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Live wire preview while dragging */}
          {wiring && (
            <path
              d={buildBezierPath(wiring.startX, wiring.startY, wiring.curX, wiring.curY)}
              fill="none"
              stroke="#1d4ed8"
              strokeWidth={2.5}
              strokeDasharray="6 4"
            />
          )}
        </svg>

        {/* Nodes Layer */}
        <div className="pointer-events-auto">
          {workflow.nodes.map((node) => (
            <WorkflowNodeCard
              key={node.id}
              node={node}
              selected={selectedNodeId === node.id}
              isConnecting={Boolean(wiring && wiring.sourceNodeId !== node.id)}
              onMouseDownCard={handleMouseDownCard}
              onDoubleClickCard={onOpenInspector}
              onStartWire={handleStartWire}
              onEndWire={handleEndWire}
              onRunNode={onRunNode}
              onToggleExpand={(id) =>
                onChangeWorkflow((prev) => ({
                  ...prev,
                  nodes: prev.nodes.map((n) => (n.id === id ? { ...n, expanded: !n.expanded } : n)),
                }))
              }
              onToggleDisable={(id) =>
                onChangeWorkflow((prev) => ({
                  ...prev,
                  nodes: prev.nodes.map((n) => (n.id === id ? { ...n, disabled: !n.disabled } : n)),
                }))
              }
              onDeleteNode={(id) => {
                onChangeWorkflow((prev) => ({
                  ...prev,
                  updatedAt: new Date().toISOString(),
                  nodes: prev.nodes.filter((n) => n.id !== id),
                  edges: prev.edges.filter((e) => e.sourceNodeId !== id && e.targetNodeId !== id),
                }));
                if (selectedNodeId === id) onSelectNode(null);
              }}
            />
          ))}
        </div>
      </div>
      )}

      {/* Empty Canvas State */}
      {workflow.nodes.length === 0 && (
        <div
          dir="rtl"
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <div className="pointer-events-auto bg-sheet border border-line rounded-xl p-6 text-center max-w-sm shadow-sm">
            <h3 className="text-sm font-bold text-ink">الكانفاس فارغ حالياً</h3>
            <p className="mt-1.5 text-xs text-muted leading-relaxed">
              ابدأ بإضافة عقدة محفز أو اختر أحد قوالب الاستوديو الجاهزة من الأعلى.
            </p>
            <button
              type="button"
              onClick={onOpenPalette}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-accent text-white rounded-lg hover:bg-accent-hover cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة أول عقدة</span>
            </button>
          </div>
        </div>
      )}

      {/* Top Bar Controls + Live Multi-Chapter Batch Queue HUD (non-overlapping flex layout) */}
      <div
        dir="rtl"
        className="absolute top-3 inset-x-3 sm:top-4 sm:inset-x-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none"
      >
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          {/* Segmented View Toggle: Simplified (6 Macro Stages) vs Detailed (All Nodes) */}
          <div
            role="group"
            aria-label="وضع عرض المسار"
            onMouseDown={(e) => e.stopPropagation()}
            className="inline-flex items-center p-0.5 rounded-lg bg-sheet border border-line-strong shadow-sm text-xs"
          >
            <button
              type="button"
              onClick={() => changeViewMode("detailed")}
              aria-pressed={viewMode === "detailed"}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                viewMode === "detailed"
                  ? "bg-accent text-white"
                  : "text-muted hover:text-ink hover:bg-subtle"
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>العقد n8n ({workflow.nodes.length})</span>
            </button>
            <button
              type="button"
              onClick={() => changeViewMode("simplified")}
              aria-pressed={viewMode === "simplified"}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                viewMode === "simplified"
                  ? "bg-accent text-white"
                  : "text-muted hover:text-ink hover:bg-subtle"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>ملخّص ({macroStages.length || 6})</span>
            </button>
          </div>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={onOpenPalette}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sheet border border-line-strong rounded-lg text-ink hover:bg-subtle shadow-sm cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-accent" />
            <span>إضافة عقدة</span>
          </button>

          {viewMode === "detailed" && (
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={handleAutoLayout}
              title="ترتيب العقد تلقائياً في صفوف متناسقة"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-sheet border border-line-strong rounded-lg text-ink hover:bg-subtle shadow-sm cursor-pointer whitespace-nowrap"
            >
              <Workflow className="w-3.5 h-3.5 text-muted" />
              <span>ترتيب تلقائي</span>
            </button>
          )}

          {viewMode === "detailed" && selectedEdgeId && (
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => deleteEdge(selectedEdgeId)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-red-50 dark:bg-red-950 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف السلك</span>
            </button>
          )}
        </div>

        {/* Live Multi-Chapter Batch Queue HUD */}
        {(() => {
          const batchNode = workflow.nodes.find((n) => n.type === "batch_trigger");
          const q = (batchNode?.lastOutput as { chapterQueue?: { total?: number; currentChapter?: number | null; completedChapters?: number[]; pendingChapters?: number[]; failedChapters?: number[] } } | undefined)?.chapterQueue;
          if (!q || !q.total) return null;
          return (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-sheet/95 border border-line shadow-sm text-xs max-w-full overflow-hidden"
            >
              <span className="font-semibold text-ink whitespace-nowrap">طابور الفصول:</span>
              <span className="font-mono tabular-nums text-accent font-bold whitespace-nowrap">
                {q.completedChapters?.length || 0} / {q.total}
              </span>
              {q.currentChapter !== null && q.currentChapter !== undefined && (
                <span className="text-blue-600 dark:text-blue-400 font-medium truncate">
                  {q.currentChapter === 0
                    ? "يعمل الآن: فصل 0 (تمهيد)"
                    : `يعمل الآن: فصل ${q.currentChapter}`}
                </span>
              )}
              {(q.currentChapter === null || q.currentChapter === undefined) && (q.completedChapters?.length || 0) === q.total && (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
                  اكتملت الدفعة
                </span>
              )}
              {(q.failedChapters?.length || 0) > 0 && (
                <span className="text-red-600 font-medium truncate">
                  متوقف عند: {q.failedChapters?.join("، ")}
                </span>
              )}
            </div>
          );
        })()}
      </div>

      {/* Bottom-Left Controls (Zoom in detailed mode, Reset status in both) */}
      <div
        dir="rtl"
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute bottom-4 left-4 z-20 flex items-center gap-1 bg-sheet border border-line rounded-lg p-1 shadow-sm text-xs"
      >
        {viewMode === "detailed" && (
          <>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.6, z + 0.12))}
              title="تكبير"
              className="p-1.5 rounded hover:bg-subtle text-ink cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono tabular-nums text-muted min-w-[46px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.32, z - 0.12))}
              title="تصغير"
              className="p-1.5 rounded hover:bg-subtle text-ink cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={fitView}
              title="احتواء المسار"
              className="p-1.5 rounded hover:bg-subtle text-ink cursor-pointer border-r border-line mr-0.5 pr-2"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() =>
            onChangeWorkflow((prev) => ({
              ...prev,
              nodes: prev.nodes.map((n) => ({
                ...n,
                status: "idle",
                error: undefined,
                subSteps: (n.subSteps || []).map((s) => ({ ...s, status: "pending", detail: undefined })),
              })),
            }))
          }
          title="تصفير حالات التنفيذ"
          aria-label="تصفير حالات التنفيذ"
          className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded hover:bg-subtle text-muted hover:text-ink cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {viewMode === "simplified" && <span>تصفير الحالات</span>}
        </button>
      </div>

      {/* Bottom-Right Minimap (Detailed DAG Mode Only) */}
      {viewMode === "detailed" && workflow.nodes.length > 0 && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="hidden md:block absolute bottom-4 right-4 z-20 w-44 h-28 bg-sheet/95 border border-line rounded-lg p-1.5 shadow-sm overflow-hidden"
        >
          <svg
            viewBox={`${minimapBounds.minX} ${minimapBounds.minY} ${minimapBounds.w} ${minimapBounds.h}`}
            className="w-full h-full"
          >
            {workflow.edges.map((e) => {
              const s = nodeMap.get(e.sourceNodeId);
              const t = nodeMap.get(e.targetNodeId);
              if (!s || !t) return null;
              return (
                <line
                  key={e.id}
                  x1={s.position.x}
                  y1={s.position.y + 42}
                  x2={t.position.x + NODE_CARD_WIDTH}
                  y2={t.position.y + 42}
                  stroke="#94a3b8"
                  strokeWidth={14}
                  opacity={0.5}
                />
              );
            })}
            {workflow.nodes.map((n) => (
              <rect
                key={n.id}
                x={n.position.x}
                y={n.position.y}
                width={NODE_CARD_WIDTH}
                height={95}
                rx={18}
                fill={
                  n.status === "done"
                    ? "#059669"
                    : n.status === "running"
                      ? "#1d4ed8"
                      : n.status === "error" || n.status === "blocked"
                        ? "#e11d48"
                        : "#64748b"
                }
                opacity={selectedNodeId === n.id ? 1 : 0.72}
              />
            ))}
          </svg>
        </div>
      )}
    </div>
  );
}
