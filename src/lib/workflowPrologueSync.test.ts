import test from "node:test";
import assert from "node:assert/strict";
import { createWorkflowFromPreset } from "./workflowCatalog";
import {
  applyTriggerCascade,
  formatBatchRangePreviewAr,
  resolveTriggerChapterState,
} from "./workflowPrologueSync";

test("manual_trigger switched to Chapter 0 auto-adjusts downstream nodes and restores when leaving", () => {
  const wf = createWorkflowFromPreset("full-manhwa-pipeline", 1);
  const trigger = wf.nodes.find((n) => n.type === "manual_trigger");
  assert.ok(trigger);

  const ch0Wf = applyTriggerCascade(wf, trigger.id, "chapterNumber", 0);
  const ch0Trigger = ch0Wf.nodes.find((n) => n.id === trigger.id)!;
  const plan0 = ch0Wf.nodes.find((n) => n.type === "chapter_planner")!;
  const draft0 = ch0Wf.nodes.find((n) => n.type === "chapter_drafter")!;
  const story0 = ch0Wf.nodes.find((n) => n.type === "storyboard_splitter")!;
  const render0 = ch0Wf.nodes.find((n) => n.type === "panel_image_renderer")!;

  assert.equal(ch0Trigger.parameters?.chapterNumber, 0);
  assert.equal(ch0Trigger.parameters?.targetPanelCount, 10);
  assert.equal(plan0.parameters?.chapterNumber, 0);
  assert.equal(plan0.parameters?.targetPanelCount, 10);
  assert.equal(plan0.parameters?.autoApprovePlan, true);
  assert.equal(draft0.parameters?.chapterNumber, 0);
  assert.equal(draft0.parameters?.targetPanelCount, 10);
  assert.equal(draft0.parameters?.useRagContext, true);
  assert.equal(story0.parameters?.chapterNumber, 0);
  assert.equal(story0.parameters?.targetPanelCount, 10);
  assert.equal(render0.parameters?.chapterNumber, 0);
  assert.equal(render0.parameters?.maxPanelsToRender, 12);

  // Switch back to Chapter 2
  const ch2Wf = applyTriggerCascade(ch0Wf, trigger.id, "chapterNumber", 2);
  const ch2Trigger = ch2Wf.nodes.find((n) => n.id === trigger.id)!;
  const plan2 = ch2Wf.nodes.find((n) => n.type === "chapter_planner")!;
  const render2 = ch2Wf.nodes.find((n) => n.type === "panel_image_renderer")!;

  assert.equal(ch2Trigger.parameters?.chapterNumber, 2);
  assert.equal(ch2Trigger.parameters?.targetPanelCount, 13);
  assert.equal(plan2.parameters?.chapterNumber, 2);
  assert.equal(plan2.parameters?.targetPanelCount, 13);
  assert.equal(render2.parameters?.chapterNumber, 2);
  assert.ok(Number(render2.parameters?.maxPanelsToRender) >= 13);
});

test("batch_trigger on strip preset handles prologue-only (0) and mixed batch (0, 1, 2) cleanly", () => {
  const wf = createWorkflowFromPreset("gemini-web-3panel-strip", 1);
  const trigger = wf.nodes.find((n) => n.type === "batch_trigger");
  assert.ok(trigger);

  // Set startChapter = 0 and chapterCount = 1 (prologue-only)
  const soloStep1 = applyTriggerCascade(wf, trigger.id, "startChapter", 0);
  const soloWf = applyTriggerCascade(soloStep1, trigger.id, "chapterCount", 1);
  const soloState = resolveTriggerChapterState(soloWf, trigger.id)!;

  assert.equal(soloState.batchMode, "from-chapter");
  assert.equal(soloState.isPrologueOnly, true);
  assert.deepEqual(soloState.chapterNumbers, [0]);

  const soloBridge = soloWf.nodes.find((n) => n.type === "gemini_web_bridge")!;
  const soloPlanner = soloWf.nodes.find((n) => n.type === "chapter_planner")!;
  assert.equal(soloPlanner.parameters?.chapterNumber, 0);
  assert.equal(soloPlanner.parameters?.targetPanelCount, 12);
  assert.equal(soloBridge.parameters?.chapterNumber, 0);
  assert.equal(soloBridge.parameters?.maxPanelsToQueue, 4);
  assert.ok(formatBatchRangePreviewAr(soloState).includes("الفصل 0 فقط"));

  // Now expand to 3 chapters (0, 1, 2) with 24 panels for Chapters 1+
  const mixedStep1 = applyTriggerCascade(soloWf, trigger.id, "targetPanelCount", 24);
  const mixedWf = applyTriggerCascade(mixedStep1, trigger.id, "chapterCount", 3);
  const mixedState = resolveTriggerChapterState(mixedWf, trigger.id)!;

  assert.equal(mixedState.isPrologueOnly, false);
  assert.equal(mixedState.hasPrologueInQueue, true);
  assert.deepEqual(mixedState.chapterNumbers, [0, 1, 2]);
  assert.equal(mixedState.basePanelCount, 24);

  const mixedPlanner = mixedWf.nodes.find((n) => n.type === "chapter_planner")!;
  const mixedBridge = mixedWf.nodes.find((n) => n.type === "gemini_web_bridge")!;
  assert.equal(mixedPlanner.parameters?.targetPanelCount, 24);
  assert.equal(mixedBridge.parameters?.maxPanelsToQueue, 8);
  assert.ok(formatBatchRangePreviewAr(mixedState).includes("الفصل 0 (تمهيد 8–12)"));
  assert.ok(formatBatchRangePreviewAr(mixedState).includes("الفصل 1"));
  assert.ok(formatBatchRangePreviewAr(mixedState).includes("الفصل 2"));
});
