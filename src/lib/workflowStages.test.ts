import assert from "node:assert/strict";
import test from "node:test";
import type { StudioProject } from "../types/studio";
import type { WorkflowDefinition } from "../types/workflow";
import { runWorkflowDAG } from "./workflow/workflowDagExecutor";
import { createWorkflowFromPreset } from "./workflowCatalog";
import {
  buildWorkflowMacroStages,
  classifyNodeToMacroStage,
  computeMacroStageEdges,
  resolveStageStatus,
} from "./workflowStages";

function makeMinimalProject(): StudioProject {
  const now = new Date().toISOString();
  return {
    id: "proj-stages-test",
    title: "اختبار المراحل الست",
    genre: "دراما",
    tone: "درامي",
    idea: "فكرة اختبارية",
    artStyle: "manhwa",
    targetLanguage: "ar",
    activeLanguageMode: "ar",
    chapters: [],
    characters: [],
    environments: [],
    propCards: [],
    vfxLibrary: [],
    seasonPlan: null,
    createdAt: now,
    updatedAt: now,
  } as unknown as StudioProject;
}

test("full-manhwa-pipeline (13 nodes) rolls up into exactly 6 stages with 100% coverage", () => {
  const wf = createWorkflowFromPreset("full-manhwa-pipeline", 1);
  assert.equal(wf.nodes.length, 13);

  const stages = buildWorkflowMacroStages(wf);
  assert.equal(stages.length, 6);

  const coveredIds = stages.flatMap((s) => s.nodeIds);
  assert.equal(coveredIds.length, wf.nodes.length);
  assert.equal(new Set(coveredIds).size, wf.nodes.length);

  for (const node of wf.nodes) {
    assert.ok(coveredIds.includes(node.id), `Missing node ${node.id} in macro stages`);
  }

  // Ensure pre-render lock is in Stage 4 and post-render art direction is in Stage 6
  const preNode = wf.nodes.find((n) => n.id === "n-art-pre");
  const postNode = wf.nodes.find((n) => n.id === "n-art-dir");
  assert.ok(preNode && postNode);
  assert.equal(classifyNodeToMacroStage(preNode), "stage_storyboard_lock");
  assert.equal(classifyNodeToMacroStage(postNode), "stage_direction_export");

  const macroEdges = computeMacroStageEdges(stages, wf.edges);
  assert.equal(macroEdges.length, 5);
});

test("gemini-web-3panel-strip (13 nodes) rolls up into 6 stages and reflects strip-3x mode", () => {
  const wf = createWorkflowFromPreset("gemini-web-3panel-strip", 0);
  assert.equal(wf.nodes.length, 13);

  const stages = buildWorkflowMacroStages(wf);
  assert.equal(stages.length, 6);
  const coveredIds = stages.flatMap((s) => s.nodeIds);
  assert.equal(new Set(coveredIds).size, 13);

  const renderStage = stages.find((s) => s.id === "stage_render");
  assert.ok(renderStage);
  assert.ok(
    renderStage.subtitleAr.includes("3×"),
    `Expected Stage 5 subtitle to reflect strip-3x, got: ${renderStage.subtitleAr}`,
  );
  const startStage = stages.find((s) => s.id === "stage_start_rag");
  assert.ok(startStage?.subtitleAr.includes("طابور الفصول"));
});

test("smaller presets omit empty macro stages cleanly", () => {
  const storyWf = createWorkflowFromPreset("story-world-rag", 1);
  const storyStages = buildWorkflowMacroStages(storyWf);
  assert.ok(storyStages.every((s) => s.nodes.length > 0));
  assert.ok(!storyStages.some((s) => s.id === "stage_render"));
  assert.equal(new Set(storyStages.flatMap((s) => s.nodeIds)).size, storyWf.nodes.length);

  const visualWf = createWorkflowFromPreset("visual-compositor-pipeline", 1);
  const visualStages = buildWorkflowMacroStages(visualWf);
  assert.ok(visualStages.every((s) => s.nodes.length > 0));
  assert.ok(!visualStages.some((s) => s.id === "stage_plan_draft"));
  assert.equal(new Set(visualStages.flatMap((s) => s.nodeIds)).size, visualWf.nodes.length);
});

test("resolveStageStatus enforces strict status precedence", () => {
  const base = createWorkflowFromPreset("full-manhwa-pipeline", 1).nodes.slice(0, 2);
  const withStatuses = (s1: typeof base[0]["status"], s2: typeof base[1]["status"]) => [
    { ...base[0], status: s1, disabled: false },
    { ...base[1], status: s2, disabled: false },
  ];

  assert.equal(resolveStageStatus(withStatuses("done", "running")), "running");
  assert.equal(resolveStageStatus(withStatuses("done", "error")), "error");
  assert.equal(resolveStageStatus(withStatuses("warning", "blocked")), "blocked");
  assert.equal(resolveStageStatus(withStatuses("done", "warning")), "warning");
  assert.equal(resolveStageStatus(withStatuses("done", "done")), "done");
  assert.equal(resolveStageStatus(withStatuses("done", "idle")), "idle");
  assert.equal(
    resolveStageStatus([
      { ...base[0], status: "idle", disabled: true },
      { ...base[1], status: "idle", disabled: true },
    ]),
    "skipped",
  );
});

test("runWorkflowDAG with allowedNodeIds runs ONLY that stage in DAG order and skips batch loop", async () => {
  const wf: WorkflowDefinition = createWorkflowFromPreset("gemini-web-3panel-strip", 1);
  const stages = buildWorkflowMacroStages(wf);
  const stage2 = stages.find((s) => s.id === "stage_plan_draft");
  assert.ok(stage2 && stage2.nodeIds.length === 2);

  // Mark an upstream and downstream node as done to verify they stay untouched
  const seededWf: WorkflowDefinition = {
    ...wf,
    nodes: wf.nodes.map((n) =>
      n.id === "gws-1" || n.id === "gws-bible" ? { ...n, status: "done" } : n,
    ),
  };

  const executedOrder: string[] = [];
  const res = await runWorkflowDAG({
    workflow: seededWf,
    project: makeMinimalProject(),
    allowedNodeIds: stage2.nodeIds,
    onProgress: () => {},
    executeSingleNode: async ({ node, project }) => {
      executedOrder.push(node.id);
      return {
        output: { ok: true, nodeId: node.id },
        updatedProject: project,
        activeOutputPort: "main",
        status: "done",
        subSteps: [],
        durationMs: 12,
      };
    },
  });

  // Must run planner before drafter and NOTHING else
  assert.deepEqual(executedOrder, ["gws-plan", "gws-draft"]);
  assert.equal(res.workflow.nodes.find((n) => n.id === "gws-1")?.status, "done");
  assert.equal(res.workflow.nodes.find((n) => n.id === "gws-bible")?.status, "done");
  assert.equal(res.workflow.nodes.find((n) => n.id === "gws-rag")?.status, "idle");
  assert.equal(res.workflow.nodes.find((n) => n.id === "gws-bridge")?.status, "idle");
});

test("runWorkflowDAG with Stage 1 containing batch_trigger does NOT trigger downstream chapters", async () => {
  const wf: WorkflowDefinition = createWorkflowFromPreset("gemini-web-3panel-strip", 1);
  const stages = buildWorkflowMacroStages(wf);
  const stage1 = stages.find((s) => s.id === "stage_start_rag");
  assert.ok(stage1);

  const executedOrder: string[] = [];
  await runWorkflowDAG({
    workflow: wf,
    project: makeMinimalProject(),
    allowedNodeIds: stage1.nodeIds,
    onProgress: () => {},
    executeSingleNode: async ({ node, project }) => {
      executedOrder.push(node.id);
      return {
        output: node.type === "batch_trigger" ? { chapterNumbers: [1, 2, 3] } : { hits: 2 },
        updatedProject: project,
        activeOutputPort: "main",
        status: "done",
        subSteps: [],
        durationMs: 10,
      };
    },
  });

  assert.deepEqual(executedOrder, ["gws-1", "gws-rag"]);
});
