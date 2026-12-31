import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { createV2App } from "./index";
import { syncProjectToV2Repo } from "./repositories/syncProjectSnapshotToV2";
import { GeminiBridgeService } from "../geminiBridgeService";
import {
  NODE_CATALOG,
  PRODUCTION_WORKFLOW_PRESETS,
  WORKFLOW_PRESETS,
  createWorkflowFromPreset,
  reconcilePresetWorkflowNodes,
} from "../../src/lib/workflowCatalog";
import {
  BRIDGE_PROLOGUE_MAX_PANELS,
  resolveBridgeStripBudgetPlan,
  selectBridgeTargetPanels,
} from "../../src/lib/bridgeStripHelpers";
import { getUpstreamNodeInputs } from "../../src/lib/workflowRunner";
import type { StoryboardPanel } from "../../src/types/studio";
import type { StudioNodeType } from "../../src/types/workflow";

const ALL_STUDIO_NODE_TYPES: StudioNodeType[] = [
  "manual_trigger",
  "batch_trigger",
  "telegram_trigger",
  "idea_season_planner",
  "chapter_planner",
  "chapter_drafter",
  "rag_search",
  "rag_fusion",
  "bible_extractor",
  "reference_generator",
  "pose_bank_generator",
  "env_angle_splitter",
  "storyboard_splitter",
  "continuity_auditor",
  "narrative_gate",
  "panel_image_renderer",
  "gemini_web_bridge",
  "bridge_smoke_test",
  "bubble_placement_audit",
  "art_direction_qa",
  "vision_qc_gate",
  "layer_compositor_bubbles",
  "reader_export",
];

function makeSamplePanel(id: string, orderIndex: number, overrides: Partial<StoryboardPanel> = {}): StoryboardPanel {
  return {
    id,
    orderIndex,
    sceneIndex: 1,
    shotType: "متوسطة",
    cameraAngle: "مستوى العين",
    blockingAxis: "left-to-right",
    action: `حدث اللوحة ${orderIndex}`,
    priorState: "",
    resultingState: "",
    englishVisualPrompt: `Panel ${orderIndex} action`,
    environmentId: "env-1",
    outfitNotes: "",
    exclusions: "",
    characterIds: ["char-1"],
    bubbles: [],
    imageUrl: null,
    approvalStatus: "pending",
    seed: 1000 + orderIndex,
    modelUsed: "gemini-image",
    workflowVersion: "2.0",
    lighting: "طبيعي",
    colorMood: "متوازن",
    ...overrides,
  };
}

test("Stage 2 Audit: all 23 node types exist in NODE_CATALOG and workflowRunner switch cases", () => {
  const catalogTypes = new Set(NODE_CATALOG.map((item) => item.type));
  assert.equal(catalogTypes.size, ALL_STUDIO_NODE_TYPES.length, "Expected 23 unique node types in NODE_CATALOG");
  for (const nt of ALL_STUDIO_NODE_TYPES) {
    assert.ok(catalogTypes.has(nt), `Missing ${nt} in NODE_CATALOG`);
  }

  const runnerPath = path.resolve(process.cwd(), "src/lib/workflowRunner.ts");
  const runnerSource = fs.readFileSync(runnerPath, "utf-8");
  const caseMatches = Array.from(runnerSource.matchAll(/case\s+"([a-z0-9_]+)"\s*:\s*\{/g)).map((m) => m[1]);
  const runnerCases = new Set(caseMatches);

  for (const nt of ALL_STUDIO_NODE_TYPES) {
    assert.ok(runnerCases.has(nt), `Missing switch case "${nt}" in src/lib/workflowRunner.ts`);
  }
});

test("Stage 2 Audit: all workflow presets form valid acyclic DAGs with valid port bindings", () => {
  const catalogByType = new Map(NODE_CATALOG.map((item) => [item.type, item]));
  assert.equal(PRODUCTION_WORKFLOW_PRESETS.length, 4, "Expected 4 visible production workflow presets");

  for (const preset of WORKFLOW_PRESETS) {
    const def = createWorkflowFromPreset(preset.id, 1);
    const nodeById = new Map(def.nodes.map((n) => [n.id, n]));
    assert.ok(def.nodes.length >= 2, `Preset ${preset.id} must have >= 2 nodes`);

    for (const edge of def.edges) {
      const src = nodeById.get(edge.sourceNodeId);
      const tgt = nodeById.get(edge.targetNodeId);
      assert.ok(src, `Preset ${preset.id} edge ${edge.id} missing source ${edge.sourceNodeId}`);
      assert.ok(tgt, `Preset ${preset.id} edge ${edge.id} missing target ${edge.targetNodeId}`);

      const srcCatalog = catalogByType.get(src.type);
      const tgtCatalog = catalogByType.get(tgt.type);
      assert.ok(srcCatalog, `Missing catalog item for ${src.type}`);
      assert.ok(tgtCatalog, `Missing catalog item for ${tgt.type}`);

      const validOut = srcCatalog.outputs.some((o) => o.id === edge.sourcePort);
      const validIn = tgtCatalog.inputs.some((i) => i.id === edge.targetPort);
      assert.ok(validOut, `Preset ${preset.id}: invalid sourcePort "${edge.sourcePort}" on ${src.type}`);
      assert.ok(validIn, `Preset ${preset.id}: invalid targetPort "${edge.targetPort}" on ${tgt.type}`);
    }

    // Kahn's topological sort cycle check
    const inDeg = new Map<string, number>();
    for (const n of def.nodes) inDeg.set(n.id, 0);
    for (const e of def.edges) inDeg.set(e.targetNodeId, (inDeg.get(e.targetNodeId) || 0) + 1);
    const queue = def.nodes.filter((n) => (inDeg.get(n.id) || 0) === 0).map((n) => n.id);
    let visited = 0;
    while (queue.length > 0) {
      const id = queue.shift()!;
      visited += 1;
      for (const e of def.edges) {
        if (e.sourceNodeId !== id) continue;
        const next = (inDeg.get(e.targetNodeId) || 0) - 1;
        inDeg.set(e.targetNodeId, next);
        if (next === 0) queue.push(e.targetNodeId);
      }
    }
    assert.equal(visited, def.nodes.length, `Preset ${preset.id} contains a cycle`);

    // Verify reconciliation doesn't lose art_direction_qa phases
    const reconciled = reconcilePresetWorkflowNodes(def);
    assert.equal(reconciled.nodes.length, def.nodes.length);
  }
});

test("Stage 2 Audit: resolveBridgeStripBudgetPlan avoids Ch0 bloat and preserves Ch1+ 24/39 targets", () => {
  // Chapter 0 with 10 prologue panels: must cap at 12 and NOT bloat into 24
  const ch0 = resolveBridgeStripBudgetPlan({
    chapterNumber: 0,
    stripModeRaw: "strip-3x",
    expandSinglePanelsTo3x: true,
    stripTargetPanelsRaw: "24",
    maxPanelsToQueueRaw: 8,
    currentPanelsCount: 10,
    alreadyExpanded: false,
  });
  assert.equal(ch0.effectiveStripTargetPanels, BRIDGE_PROLOGUE_MAX_PANELS);
  assert.equal(ch0.maxQueuedPanels, BRIDGE_PROLOGUE_MAX_PANELS);
  assert.equal(ch0.rawMaxStripJobs, 4);
  assert.equal(ch0.shouldExpandChapter, false);

  // Chapter 1 with 13 panels aiming for 24 via 8 strips of 3: expands and queues all 24
  const ch1x24 = resolveBridgeStripBudgetPlan({
    chapterNumber: 1,
    stripModeRaw: "strip-3x",
    expandSinglePanelsTo3x: true,
    stripTargetPanelsRaw: "24",
    maxPanelsToQueueRaw: 8,
    currentPanelsCount: 13,
    alreadyExpanded: false,
  });
  assert.equal(ch1x24.effectiveStripTargetPanels, 24);
  assert.equal(ch1x24.shouldExpandChapter, true);
  assert.equal(ch1x24.maxQueuedPanels, 24);
  assert.equal(ch1x24.rawMaxStripJobs, 8);

  // Chapter 2 aiming for 39 even if maxPanelsToQueueRaw is 8: queues all 39 panels cleanly
  const ch2x39 = resolveBridgeStripBudgetPlan({
    chapterNumber: 2,
    stripModeRaw: "strip-3x",
    expandSinglePanelsTo3x: true,
    stripTargetPanelsRaw: "39",
    maxPanelsToQueueRaw: 8,
    currentPanelsCount: 13,
    alreadyExpanded: false,
  });
  assert.equal(ch2x39.effectiveStripTargetPanels, 39);
  assert.equal(ch2x39.maxQueuedPanels, 39);
  assert.equal(ch2x39.shouldExpandChapter, true);

  // selectBridgeTargetPanels filters accurately
  const panels = [
    makeSamplePanel("p1", 1, { imageUrl: "/media/p1.png" }),
    makeSamplePanel("p2", 2, { imageUrl: null, renderLane: "hero" }),
    makeSamplePanel("p3", 3, { imageUrl: null }),
  ];
  const missingOnly = selectBridgeTargetPanels(
    panels,
    "missing-only",
    new Set(),
    (pan) => !pan.imageUrl,
    10,
  );
  assert.deepEqual(
    missingOnly.map((p) => p.id),
    ["p2", "p3"],
  );
  const heroOnly = selectBridgeTargetPanels(
    panels,
    "hero-only",
    new Set(),
    (pan) => !pan.imageUrl,
    10,
  );
  assert.deepEqual(
    heroOnly.map((p) => p.id),
    ["p2"],
  );
});

test("Stage 2 Audit: getUpstreamNodeInputs strips RAG snippets from visual/image nodes", () => {
  const wf = createWorkflowFromPreset("full-manhwa-pipeline", 1);
  const ragNode = wf.nodes.find((n) => n.type === "rag_search")!;
  const draftNode = wf.nodes.find((n) => n.type === "chapter_drafter")!;
  const renderNode = wf.nodes.find((n) => n.type === "panel_image_renderer")!;
  const artPre = wf.nodes.find((n) => n.id === "n-art-pre")!;

  ragNode.lastOutput = { ragSnippets: ["أسلوب تشويق"], hits: [{ id: "h1" }] };
  artPre.lastOutput = { ragSnippets: ["leaked"], hits: [{ id: "bad" }] };

  const draftIn = getUpstreamNodeInputs(wf, draftNode.id);
  assert.ok(Array.isArray(draftIn.ragSnippets), "chapter_drafter should receive ragSnippets");

  const renderIn = getUpstreamNodeInputs(wf, renderNode.id);
  assert.equal(renderIn.ragSnippets, undefined, "visual nodes must strip ragSnippets");
  assert.equal(renderIn.hits, undefined, "visual nodes must strip RAG hits");
  assert.equal(renderIn.enableRagForNarrative, false);
});

test("Stage 2 Audit: GeminiBridgeService.cancelJobsByIds cancels orphan pending/claimed jobs only", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-cancel-"));
  const service = new GeminiBridgeService(tmpDir);

  const jPending = service.enqueueJob({
    projectId: "proj-b",
    chapterId: "ch-1",
    panelId: "pan-1",
    panelOrder: 1,
    prompt: "p1",
  });
  const jClaimed = service.enqueueJob({
    projectId: "proj-b",
    chapterId: "ch-1",
    panelId: "pan-2",
    panelOrder: 2,
    prompt: "p2",
  });
  const claimedRes = service.claimNextJob("test-worker");
  // Claim oldest pending (jPending), then claim jClaimed
  assert.ok(claimedRes.job);
  const claimed2 = service.claimNextJob("test-worker");
  assert.equal(claimed2.job?.id, jClaimed.id);

  // Mark jPending completed before cancelling
  service.completeJob(
    jPending.id,
    "https://res.cloudinary.com/demo/image/upload/v1/ok.png",
  );
  const jPending2 = service.enqueueJob({
    projectId: "proj-b",
    chapterId: "ch-1",
    panelId: "pan-3",
    panelOrder: 3,
    prompt: "p3",
  });

  const cancelledCount = service.cancelJobsByIds(
    [jPending.id, jClaimed.id, jPending2.id],
    "تم الإيقاف اليدوي للمسار",
  );
  assert.equal(cancelledCount, 2, "Only claimed + pending jobs should transition to cancelled");

  const summary = service.getStatusSummary("proj-b");
  const byId = new Map(summary.recentJobs.map((j) => [j.id, j]));
  assert.equal(byId.get(jPending.id)?.status, "completed");
  assert.equal(byId.get(jClaimed.id)?.status, "cancelled");
  assert.equal(byId.get(jPending2.id)?.status, "cancelled");

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("Stage 2 Audit: POST /api/v2/generation/check-budget enforces project cap and returns cached keys", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-v2-budget-"));
  const dbPath = path.join(tmpDir, "test.sqlite");
  const v2 = createV2App({ dbPath });

  syncProjectToV2Repo(v2.repo, {
    id: "proj-budget",
    title: "مشروع ميزانية",
    chapters: [{ id: "ch-1", number: 1, title: "الأول", panels: [] }],
  });
  v2.ledger.setBudget("proj-budget", 0.05);
  v2.cache.set({
    cacheKey: "ref-asset:char-1:v1",
    kind: "image",
    payload: { providerId: "gemini-image", model: "gemini-image" },
    mediaUrl: "https://res.cloudinary.com/demo/image/upload/v1/char1.png",
  });

  const app = express();
  app.use(express.json());
  app.use("/api/v2", v2.router);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unknown project skips cleanly
    const skipRes = await fetch(`${baseUrl}/api/v2/generation/check-budget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "non-existent", estimatedTotalUsd: 1.0 }),
    });
    assert.equal(skipRes.status, 200);
    const skipData = (await skipRes.json()) as { skipped?: boolean; budgetBlocked?: boolean };
    assert.equal(skipData.skipped, true);
    assert.equal(skipData.budgetBlocked, false);

    // 100% covered by cache -> allowed even if budget is tight
    const cachedRes = await fetch(`${baseUrl}/api/v2/generation/check-budget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: "proj-budget",
        chapterId: "ch-1",
        scope: "reference_generator",
        estimatedTotalUsd: 0.1,
        cacheKeys: ["ref-asset:char-1:v1"],
      }),
    });
    assert.equal(cachedRes.status, 200);
    const cachedData = (await cachedRes.json()) as {
      budgetBlocked?: boolean;
      cachedKeys?: Record<string, string>;
    };
    assert.equal(cachedData.budgetBlocked, false);
    assert.equal(
      cachedData.cachedKeys?.["ref-asset:char-1:v1"],
      "https://res.cloudinary.com/demo/image/upload/v1/char1.png",
    );

    // Exceeds project cap -> blocked
    const blockRes = await fetch(`${baseUrl}/api/v2/generation/check-budget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: "proj-budget",
        chapterId: "ch-1",
        scope: "pose_bank_generator",
        estimatedTotalUsd: 0.25,
      }),
    });
    assert.equal(blockRes.status, 200);
    const blockData = (await blockRes.json()) as { budgetBlocked?: boolean; budgetMessage?: string | null };
    assert.equal(blockData.budgetBlocked, true);
    assert.ok(blockData.budgetMessage && blockData.budgetMessage.includes("سقف ميزانية"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    v2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
