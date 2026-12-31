import type { StoryboardPanel } from "../types/studio";

export const BRIDGE_PROLOGUE_MAX_PANELS = 12;

export type BridgeStripMode = "single" | "strip-2x" | "strip-3x";

export interface BridgeStripBudgetPlan {
  stripMode: BridgeStripMode;
  isStripMode: boolean;
  requestedStripTargetPanels: 13 | 24 | 39;
  effectiveStripTargetPanels: number;
  shouldExpandChapter: boolean;
  maxQueuedPanels: number;
  rawMaxStripJobs: number;
}

/**
 * Resolves consistent strip & queue targets for `gemini_web_bridge` so Chapter 0
 * (prologue, 8-12 panels) never balloons into 24 panels only to get silently sliced at 12,
 * while Chapters 1+ reach the full 24 or 39 target cleanly.
 */
export function resolveBridgeStripBudgetPlan(params: {
  chapterNumber: number;
  stripModeRaw: unknown;
  expandSinglePanelsTo3x: boolean;
  stripTargetPanelsRaw: unknown;
  maxPanelsToQueueRaw: unknown;
  currentPanelsCount: number;
  alreadyExpanded: boolean;
}): BridgeStripBudgetPlan {
  const stripMode: BridgeStripMode =
    params.stripModeRaw === "strip-3x"
      ? "strip-3x"
      : params.stripModeRaw === "strip-2x"
        ? "strip-2x"
        : "single";
  const isStripMode = stripMode === "strip-3x" || stripMode === "strip-2x";
  const rawTargetStr = String(params.stripTargetPanelsRaw || "24");
  const requestedStripTargetPanels: 13 | 24 | 39 =
    rawTargetStr === "13" ? 13 : rawTargetStr === "39" ? 39 : 24;

  const isPrologue = params.chapterNumber === 0;
  const effectiveStripTargetPanels = isPrologue
    ? Math.min(requestedStripTargetPanels, BRIDGE_PROLOGUE_MAX_PANELS)
    : requestedStripTargetPanels;

  const defaultStrips =
    stripMode === "strip-2x"
      ? Math.ceil(effectiveStripTargetPanels / 2)
      : effectiveStripTargetPanels <= 13
        ? Math.ceil(effectiveStripTargetPanels / 3)
        : effectiveStripTargetPanels === 24
          ? 8
          : 13;

  const maxPanelsParam = Math.min(
    30,
    Math.max(1, Number(params.maxPanelsToQueueRaw) || (isStripMode ? defaultStrips : 6)),
  );
  const rawMaxStripJobs = isPrologue
    ? Math.min(maxPanelsParam, stripMode === "strip-2x" ? 6 : 4)
    : maxPanelsParam;

  const rawMaxTargetPanels = isStripMode
    ? Math.max(effectiveStripTargetPanels, rawMaxStripJobs * (stripMode === "strip-2x" ? 2 : 3))
    : maxPanelsParam;

  const maxQueuedPanels = isPrologue
    ? Math.min(rawMaxTargetPanels, BRIDGE_PROLOGUE_MAX_PANELS)
    : rawMaxTargetPanels;

  // Never expand Chapter 0 past 12 panels if it already has >= 8 prologue panels
  const shouldExpandChapter =
    isStripMode &&
    params.expandSinglePanelsTo3x &&
    !params.alreadyExpanded &&
    params.currentPanelsCount > 0 &&
    params.currentPanelsCount <= 16 &&
    (!isPrologue
      ? effectiveStripTargetPanels > 13
      : params.currentPanelsCount < 8 && effectiveStripTargetPanels > params.currentPanelsCount);

  return {
    stripMode,
    isStripMode,
    requestedStripTargetPanels,
    effectiveStripTargetPanels,
    shouldExpandChapter,
    maxQueuedPanels,
    rawMaxStripJobs,
  };
}

/**
 * Selects up to `maxQueuedPanels` matching panels deterministically without off-by-one truncation.
 */
export function selectBridgeTargetPanels(
  panels: StoryboardPanel[],
  filterMode: string,
  missingMediaSet: Set<string>,
  isMissingFn: (pan: StoryboardPanel, missingSet: Set<string>) => boolean,
  maxQueuedPanels: number,
): StoryboardPanel[] {
  return panels
    .filter((pan) => {
      if (filterMode === "missing-only") return isMissingFn(pan, missingMediaSet);
      if (filterMode === "hero-only") {
        return pan.renderLane === "hero" || pan.panelFormat === "splash";
      }
      return true;
    })
    .slice(0, maxQueuedPanels);
}
