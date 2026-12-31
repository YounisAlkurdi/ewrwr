import type { WorkflowDefinition, WorkflowNode } from "../types/workflow";

export const PROLOGUE_DEFAULT_PANEL_COUNT = 10;
export const PROLOGUE_MIN_PANELS = 8;
export const PROLOGUE_MAX_PANELS = 12;

export const CHAPTER_SCOPED_NODE_TYPES = new Set([
  "chapter_planner",
  "chapter_drafter",
  "storyboard_splitter",
  "panel_image_renderer",
  "gemini_web_bridge",
  "vision_qc_gate",
  "art_direction_qa",
  "bubble_placement_audit",
  "layer_compositor_bubbles",
]);

export const TRIGGER_CASCADE_KEYS = new Set([
  "chapterNumber",
  "startChapter",
  "batchMode",
  "chapterCount",
  "targetPanelCount",
]);

export interface TriggerChapterState {
  triggerId: string;
  triggerType: "manual_trigger" | "batch_trigger";
  batchMode?: "append-next" | "from-chapter";
  startChapter: number;
  chapterCount: number;
  chapterNumbers: number[];
  basePanelCount: number;
  isPrologueStart: boolean;
  isPrologueOnly: boolean;
  hasPrologueInQueue: boolean;
}

export function clampProloguePanelCount(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return PROLOGUE_DEFAULT_PANEL_COUNT;
  return Math.min(PROLOGUE_MAX_PANELS, Math.max(PROLOGUE_MIN_PANELS, Math.round(num)));
}

export function resolveTriggerChapterState(
  workflow: WorkflowDefinition,
  preferredTriggerId?: string,
): TriggerChapterState | null {
  const triggerNode =
    (preferredTriggerId
      ? workflow.nodes.find(
          (n) =>
            n.id === preferredTriggerId &&
            (n.type === "manual_trigger" || n.type === "batch_trigger"),
        )
      : undefined) ||
    workflow.nodes.find((n) => n.type === "batch_trigger") ||
    workflow.nodes.find((n) => n.type === "manual_trigger");

  if (!triggerNode) return null;
  const p = triggerNode.parameters || {};

  if (triggerNode.type === "manual_trigger") {
    const rawCh = Number(p.chapterNumber);
    const startChapter = Number.isFinite(rawCh) && rawCh >= 0 ? Math.floor(rawCh) : 1;
    const rawPanels = Number(p.targetPanelCount);
    const basePanelCount =
      Number.isFinite(rawPanels) && rawPanels >= 4 ? Math.min(90, Math.round(rawPanels)) : 13;
    return {
      triggerId: triggerNode.id,
      triggerType: "manual_trigger",
      startChapter,
      chapterCount: 1,
      chapterNumbers: [startChapter],
      basePanelCount,
      isPrologueStart: startChapter === 0,
      isPrologueOnly: startChapter === 0,
      hasPrologueInQueue: startChapter === 0,
    };
  }

  const batchMode: "append-next" | "from-chapter" =
    p.batchMode === "from-chapter" ? "from-chapter" : "append-next";
  const rawStart = Number(p.startChapter);
  const startChapter =
    batchMode === "from-chapter" && Number.isFinite(rawStart) && rawStart >= 0
      ? Math.floor(rawStart)
      : 1;
  const rawCount = Number(p.chapterCount);
  const chapterCount =
    Number.isFinite(rawCount) && rawCount >= 1 ? Math.min(12, Math.floor(rawCount)) : 3;
  const rawPanels = Number(p.targetPanelCount);
  const basePanelCount =
    Number.isFinite(rawPanels) && rawPanels >= 4 ? Math.min(90, Math.round(rawPanels)) : 24;
  const chapterNumbers = Array.from({ length: chapterCount }, (_, i) => startChapter + i);

  return {
    triggerId: triggerNode.id,
    triggerType: "batch_trigger",
    batchMode,
    startChapter,
    chapterCount,
    chapterNumbers,
    basePanelCount,
    isPrologueStart: startChapter === 0,
    isPrologueOnly: batchMode === "from-chapter" && startChapter === 0 && chapterCount === 1,
    hasPrologueInQueue: batchMode === "from-chapter" && chapterNumbers.includes(0),
  };
}

function getBridgeQueueLimitForPrologue(node: WorkflowNode): number {
  const mode = String(node.parameters?.stripMode || "single");
  if (mode === "strip-3x") return 4;
  if (mode === "strip-2x") return 6;
  return PROLOGUE_MAX_PANELS;
}

function getBridgeQueueLimitForRegular(node: WorkflowNode, panelCount: number): number {
  const mode = String(node.parameters?.stripMode || "single");
  if (mode === "strip-3x") return Math.max(5, Math.ceil(panelCount / 3));
  if (mode === "strip-2x") return Math.max(6, Math.ceil(panelCount / 2));
  return Math.max(8, Math.min(24, panelCount));
}

/**
 * Applies a parameter change to a trigger node (`manual_trigger` or `batch_trigger`)
 * and automatically propagates chapter numbers and Chapter 0 (prologue) budgets to
 * all downstream chapter-scoped nodes so the user never has to adjust every node by hand.
 */
export function applyTriggerCascade(
  workflow: WorkflowDefinition,
  triggerNodeId: string,
  changedKey: string,
  changedValue: unknown,
): WorkflowDefinition {
  const triggerNode = workflow.nodes.find((n) => n.id === triggerNodeId);
  if (
    !triggerNode ||
    (triggerNode.type !== "manual_trigger" && triggerNode.type !== "batch_trigger")
  ) {
    return {
      ...workflow,
      updatedAt: new Date().toISOString(),
      nodes: workflow.nodes.map((n) =>
        n.id === triggerNodeId
          ? { ...n, parameters: { ...n.parameters, [changedKey]: changedValue } }
          : n,
      ),
    };
  }

  const prevState = resolveTriggerChapterState(workflow, triggerNodeId);
  const nextTriggerParams: Record<string, unknown> = {
    ...triggerNode.parameters,
    [changedKey]: changedValue,
  };

  // Clamp manual_trigger's own targetPanelCount when switched into/inside Chapter 0
  if (triggerNode.type === "manual_trigger") {
    const chNum = Number(nextTriggerParams.chapterNumber);
    if (Number.isFinite(chNum) && Math.floor(chNum) === 0) {
      nextTriggerParams.chapterNumber = 0;
      nextTriggerParams.targetPanelCount =
        changedKey === "targetPanelCount"
          ? clampProloguePanelCount(changedValue)
          : PROLOGUE_DEFAULT_PANEL_COUNT;
    } else if (changedKey === "chapterNumber" && prevState?.isPrologueOnly) {
      // Leaving Chapter 0 → restore a sensible full-chapter panel count
      const prevPanels = Number(nextTriggerParams.targetPanelCount);
      if (!Number.isFinite(prevPanels) || prevPanels <= PROLOGUE_MAX_PANELS) {
        nextTriggerParams.targetPanelCount = 13;
      }
    }
  }

  // If batch_trigger is set to startChapter: 0 with batchMode still "append-next",
  // leave batchMode alone only if the user explicitly changed batchMode to "append-next";
  // if the user explicitly typed startChapter = 0, switch batchMode to "from-chapter" automatically!
  if (triggerNode.type === "batch_trigger" && changedKey === "startChapter") {
    const rawStart = Number(changedValue);
    if (Number.isFinite(rawStart) && Math.floor(rawStart) === 0) {
      nextTriggerParams.batchMode = "from-chapter";
      nextTriggerParams.startChapter = 0;
    }
  }

  const draftWorkflow: WorkflowDefinition = {
    ...workflow,
    updatedAt: new Date().toISOString(),
    nodes: workflow.nodes.map((n) =>
      n.id === triggerNodeId ? { ...n, parameters: nextTriggerParams } : n,
    ),
  };

  const nextState = resolveTriggerChapterState(draftWorkflow, triggerNodeId);
  if (!nextState) return draftWorkflow;

  const isAppendNext = nextState.triggerType === "batch_trigger" && nextState.batchMode === "append-next";
  const targetDownstreamPanelCount = nextState.isPrologueOnly
    ? clampProloguePanelCount(nextTriggerParams.targetPanelCount)
    : nextState.basePanelCount;

  const shouldSyncDownstream =
    TRIGGER_CASCADE_KEYS.has(changedKey) ||
    Boolean(prevState && prevState.isPrologueOnly !== nextState.isPrologueOnly);

  if (!shouldSyncDownstream) return draftWorkflow;

  return {
    ...draftWorkflow,
    nodes: draftWorkflow.nodes.map((n) => {
      if (n.id === triggerNodeId || !CHAPTER_SCOPED_NODE_TYPES.has(n.type)) return n;

      const nextParams: Record<string, unknown> = { ...n.parameters };

      // Keep downstream chapterNumber aligned unless running dynamic append-next
      if (!isAppendNext) {
        nextParams.chapterNumber = nextState.startChapter;
      }

      if (n.type === "chapter_planner") {
        nextParams.targetPanelCount = targetDownstreamPanelCount;
        if (nextState.isPrologueOnly) {
          nextParams.autoApprovePlan = true;
        }
      } else if (n.type === "chapter_drafter") {
        nextParams.targetPanelCount = targetDownstreamPanelCount;
        if (nextState.isPrologueOnly) {
          nextParams.useRagContext = true;
        }
      } else if (n.type === "storyboard_splitter") {
        nextParams.targetPanelCount = targetDownstreamPanelCount;
        if (nextState.isPrologueOnly) {
          nextParams.autoAssignBubbles = true;
        }
      } else if (n.type === "panel_image_renderer") {
        if (nextState.isPrologueOnly) {
          nextParams.maxPanelsToRender = PROLOGUE_MAX_PANELS;
        } else if (prevState?.isPrologueOnly || changedKey === "targetPanelCount") {
          nextParams.maxPanelsToRender = Math.max(12, Math.min(60, nextState.basePanelCount));
        }
      } else if (n.type === "gemini_web_bridge") {
        if (nextState.isPrologueOnly) {
          nextParams.maxPanelsToQueue = getBridgeQueueLimitForPrologue(n);
        } else if (prevState?.isPrologueOnly || changedKey === "targetPanelCount") {
          nextParams.maxPanelsToQueue = getBridgeQueueLimitForRegular(n, nextState.basePanelCount);
        }
      } else if (n.type === "vision_qc_gate" && nextState.isPrologueOnly) {
        const curInspect = Number(nextParams.maxPanelsToInspect);
        if (!Number.isFinite(curInspect) || curInspect > 3) {
          nextParams.maxPanelsToInspect = 3;
        }
      }

      return { ...n, parameters: nextParams };
    }),
  };
}

export function formatBatchRangePreviewAr(state: TriggerChapterState): string {
  if (state.triggerType === "manual_trigger") {
    return state.isPrologueOnly
      ? `الفصل 0 (تمهيد قصير: ${clampProloguePanelCount(state.basePanelCount)} لوحات)`
      : `الفصل ${state.startChapter} (${state.basePanelCount} لوحة)`;
  }

  if (state.batchMode === "append-next") {
    return state.chapterCount === 1
      ? `فصل جديد تلقائياً بعد آخر فصل (${state.basePanelCount} لوحة)`
      : `${state.chapterCount} فصول جديدة تلقائياً بعد آخر فصل (${state.basePanelCount} لوحة/فصل)`;
  }

  if (state.isPrologueOnly) {
    return `النطاق: الفصل 0 فقط (تمهيد قصير: ${PROLOGUE_MIN_PANELS}–${PROLOGUE_MAX_PANELS} لوحة تلقائياً)`;
  }

  const labels = state.chapterNumbers.map((num) =>
    num === 0 ? "الفصل 0 (تمهيد 8–12)" : `الفصل ${num}`,
  );
  const tail = state.hasPrologueInQueue
    ? ` · باقي الفصول: ${state.basePanelCount} لوحة/فصل`
    : ` (${state.basePanelCount} لوحة/فصل)`;
  return `النطاق: ${labels.join(" ← ")}${tail}`;
}
