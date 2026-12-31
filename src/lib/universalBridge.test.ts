import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { buildGeminiBridgeExtensionZip } from "../../server/chromeExtensionBuilder";
import { GeminiBridgeService } from "../../server/geminiBridgeService";
import { NODE_CATALOG, WORKFLOW_PRESETS } from "./workflowCatalog";

test("Universal Web Bridge Chrome Extension v2.1.0 builds with downloads permission and 5-click macro", async () => {
  const buf = await buildGeminiBridgeExtensionZip({
    studioOrigin: "https://example.run.app",
    pairingToken: "sifr_br_testtoken1234567890",
  });
  const zip = await JSZip.loadAsync(buf);
  const manifestRaw = await zip.file("manifest.json")?.async("string");
  assert.ok(manifestRaw, "manifest.json must exist");
  const manifest = JSON.parse(manifestRaw) as {
    manifest_version: number;
    version: string;
    permissions: string[];
    host_permissions: string[];
  };
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "2.3.0");
  assert.ok(manifest.permissions.includes("downloads"));
  assert.ok(manifest.host_permissions.includes("https://*/*"));

  const bg = await zip.file("background.js")?.async("string");
  assert.ok(bg?.includes("chrome.downloads.onChanged.addListener"));
  assert.ok(bg?.includes("SIFR_BG_FETCH_IMAGE"));
  assert.ok(bg?.includes("fetchImageUrlAsDataUrlFromBackground"));
  assert.ok(bg?.includes("exportedDownloadIds"));
  assert.ok(bg?.includes("completedJobIdsCache"));
  assert.ok(bg?.includes("jobsOnCurrentChat"));
  assert.ok(bg?.includes("downloadPanelKitToFolder"));
  assert.ok(bg?.includes("SIFR_CAPTURE_LATEST_DOWNLOAD"));
  assert.ok(bg?.includes("ensureFastPollLoop"));
  assert.ok(bg?.includes("syncDefaultsIfPackageUpdated"));
  assert.ok(bg?.includes("findStudioTab"));
  assert.ok(bg?.includes("allFrames: isAiStudioWrapper"));
  assert.ok(bg?.includes("options.body === undefined ? null"));
  assert.doesNotThrow(() => new Function(bg!), "background.js must be syntactically valid JS");

  const contentScript = await zip.file("content-gemini.js")?.async("string");
  assert.ok(contentScript?.includes("SIFR_BG_FETCH_IMAGE"));
  assert.doesNotThrow(() => new Function(contentScript!), "content-gemini.js must be syntactically valid JS");

  const popupHtml = await zip.file("popup.html")?.async("string");
  assert.ok(popupHtml?.includes("resetQueueBtn"));
  assert.ok(popupHtml?.includes("stopResetBtn"));

  const popup = await zip.file("popup.js")?.async("string");
  assert.ok(popup);
  assert.ok(popup.includes("SIFR_RESET_QUEUE"));
  assert.doesNotThrow(() => new Function(popup!), "popup.js must be syntactically valid JS");
  assert.ok(bg?.includes("SIFR_RESET_QUEUE"));

  const cs = await zip.file("content-gemini.js")?.async("string");
  assert.ok(cs?.includes("downloadMenuSelectors"));
  assert.ok(cs?.includes("downloadButtonSelectors"));
  assert.ok(cs?.includes("highlightAndClick"));
  assert.ok(cs?.includes("updateLiveBanner"));
  assert.ok(cs?.includes("closeOpenPopupMenu"));
  assert.ok(cs?.includes("الخطوة 1/5"));
  assert.ok(cs?.includes("الخطوة 4/5"));
  assert.ok(cs?.includes("الخطوة 5/5"));
  assert.ok(cs?.includes("siteMacros"));
  assert.ok(cs?.includes("MutationObserver"));
  assert.ok(cs?.includes("waitForCondition"));
  assert.doesNotThrow(() => new Function(cs!), "content-gemini.js must be syntactically valid JS");
});

test("GeminiBridgeService stores per-host siteMacros and universal job fields", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-test-"));
  try {
    const svc = new GeminiBridgeService(tmpDir);
    const updated = svc.updateSelectorsConfig({
      source: "calibrated",
      siteHost: "labs.google",
      targetUrl: "https://labs.google/fx/tools/whisk",
      captureMode: "downloads-watch",
      autoDownloadPanelKit: true,
      uploadButtonSelectors: ['button[aria-label="Add image"]'],
      editorSelectors: ['textarea[placeholder="Describe"]'],
      sendSelectors: ['button[aria-label="Generate"]'],
      downloadMenuSelectors: ['button[aria-label="More options"]'],
      downloadButtonSelectors: ['button[aria-label="Download"]'],
    });
    assert.equal(updated.targetUrl, "https://labs.google/fx/tools/whisk");
    assert.equal(updated.captureMode, "downloads-watch");
    assert.equal(updated.autoDownloadPanelKit, true);
    assert.ok(updated.siteMacros?.["labs.google"]);
    assert.deepEqual(updated.siteMacros?.["labs.google"]?.downloadMenuSelectors, [
      'button[aria-label="More options"]',
    ]);
    assert.deepEqual(updated.siteMacros?.["labs.google"]?.downloadButtonSelectors, [
      'button[aria-label="Download"]',
    ]);

    const job = svc.enqueueJob({
      projectId: "proj-1",
      chapterId: "ch-1",
      panelId: "pan-1",
      panelOrder: 3,
      prompt: "Anime rooftop duel at dusk",
      scriptSummary: "Scene action",
      references: [{ name: "HeroPose", kind: "pose", url: "/api/media/abc.png" }],
    });
    assert.equal(job.targetUrl, "https://labs.google/fx/tools/whisk");
    assert.equal(job.captureMode, "downloads-watch");
    assert.equal(job.autoDownloadPanelKit, true);
    assert.equal(job.scriptSummary, "Scene action");
    assert.equal(job.references[0]?.kind, "pose");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Workflow catalog exposes universal bridge node parameters and preset template", () => {
  const bridgeNode = NODE_CATALOG.find((n) => n.type === "gemini_web_bridge");
  assert.ok(bridgeNode);
  assert.ok(bridgeNode.title.includes("جسر المتصفح الشامل"));
  assert.equal(bridgeNode.defaultParameters.captureMode, "auto");
  assert.ok(bridgeNode.paramFields.some((f) => f.key === "targetUrl"));
  assert.ok(bridgeNode.paramFields.some((f) => f.key === "captureMode"));
  assert.ok(bridgeNode.paramFields.some((f) => f.key === "autoDownloadPanelKit"));

  const preset = WORKFLOW_PRESETS.find((t) => t.id === "gemini-web-multi-chapter");
  assert.ok(preset);
  assert.ok(preset.name.includes("جسر المتصفح الشامل"));
  const built = preset.build(1);
  const builtBridge = built.nodes.find((n) => n.type === "gemini_web_bridge");
  assert.ok(builtBridge);
  assert.equal(builtBridge.parameters.targetUrl, "https://gemini.google.com/image");
});

test("Bridge smoke test node and preset work without folder or references", () => {
  const testNode = NODE_CATALOG.find((n) => n.type === "bridge_smoke_test");
  assert.ok(testNode, "bridge_smoke_test must exist in NODE_CATALOG");
  assert.ok(testNode.paramFields.some((f) => f.key === "targetUrl"));
  assert.ok(testNode.paramFields.some((f) => f.key === "testPrompt"));
  assert.ok(testNode.paramFields.some((f) => f.key === "captureMode"));
  assert.ok(testNode.paramFields.some((f) => f.key === "includeDefaultTestRef"));
  assert.ok(testNode.paramFields.some((f) => f.key === "pollTimeoutSec"));
  assert.equal(testNode.defaultParameters.includeDefaultTestRef, true);
  assert.ok(fs.existsSync(path.resolve("public/assets/bridge-test-ref.jpg")));

  const preset = WORKFLOW_PRESETS.find((t) => t.id === "bridge-macro-test");
  assert.ok(preset, "bridge-macro-test preset must exist in WORKFLOW_PRESETS");
  const built = preset.build(1);
  assert.equal(built.nodes.length, 2);
  const trigger = built.nodes.find((n) => n.type === "manual_trigger");
  const smoke = built.nodes.find((n) => n.type === "bridge_smoke_test");
  assert.ok(trigger, "manual_trigger node must exist");
  assert.ok(smoke, "bridge_smoke_test node must exist");
  assert.ok(
    built.edges.some(
      (e) =>
        e.sourceNodeId === trigger.id &&
        e.targetNodeId === smoke.id &&
        e.sourcePort === "main"
    ),
    "manual_trigger must connect to bridge_smoke_test via main port"
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-smoke-"));
  try {
    const svc = new GeminiBridgeService(tmpDir);
    const job = svc.enqueueJob({
      projectId: "proj-test",
      chapterId: "ch-test",
      panelId: "test-12345",
      panelOrder: 1,
      prompt: String(testNode.defaultParameters.testPrompt || "Test prompt"),
      targetUrl: String(testNode.defaultParameters.targetUrl || "https://gemini.google.com/image"),
      captureMode: "auto",
      autoDownloadPanelKit: false,
      references: [],
    });
    assert.ok(job.panelId.startsWith("test-"));
    assert.equal(job.references.length, 0);
    assert.equal(job.autoDownloadPanelKit, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("3-panel strip workflow preset configures strip-3x mode and bridge stores sliced frame URLs", () => {
  const preset = WORKFLOW_PRESETS.find((t) => t.id === "gemini-web-3panel-strip");
  assert.ok(preset, "gemini-web-3panel-strip preset must exist");
  const built = preset.build(1);
  const bridge = built.nodes.find((n) => n.type === "gemini_web_bridge");
  assert.ok(bridge, "gemini_web_bridge node must exist");
  assert.equal(bridge.parameters.stripMode, "strip-3x");
  assert.equal(bridge.parameters.expandSinglePanelsTo3x, true);
  assert.equal(bridge.parameters.stripTargetPanels, "24");
  assert.equal(bridge.parameters.maxPanelsToQueue, 8);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-strip-"));
  try {
    const svc = new GeminiBridgeService(tmpDir);
    const job = svc.enqueueJob({
      projectId: "proj-strip",
      chapterId: "ch-1",
      panelId: "p-1",
      panelOrder: 1,
      prompt: "Vertical 3-panel stacked strip",
      stripPanelIds: ["p-1", "p-2", "p-3"],
      stripCount: 3,
      references: [],
    });
    assert.deepEqual(job.stripPanelIds, ["p-1", "p-2", "p-3"]);
    assert.equal(job.stripCount, 3);
    assert.equal(job.aspectRatio, "9:16");

    const done = svc.completeJob(job.id, "/api/media/f1.webp", [
      "/api/media/f1.webp",
      "/api/media/f2.webp",
      "/api/media/f3.webp",
    ]);
    assert.equal(done?.status, "completed");
    assert.equal(done?.slicedImageUrls?.length, 3);

    const bridgeDef = NODE_CATALOG.find((n) => n.type === "gemini_web_bridge");
    const stripTargetField = bridgeDef?.paramFields?.find((f) => f.key === "stripTargetPanels");
    const optionValues = (stripTargetField?.options || []).map((o) => o.value);
    assert.deepEqual(optionValues, ["13", "24", "39"]);

    const stripModeField = bridgeDef?.paramFields?.find((f) => f.key === "stripMode");
    const stripModeValues = (stripModeField?.options || []).map((o) => o.value);
    assert.ok(stripModeValues.includes("strip-2x"), "Bridge must offer strip-2x High-Res mode");
    assert.equal(
      bridgeDef?.defaultParameters.smartAdaptiveHeroRouting,
      true,
      "Bridge must enable smartAdaptiveHeroRouting by default",
    );

    const cleared = svc.resetAllJobs("proj-strip");
    assert.equal(cleared, 1);
    assert.equal(svc.getStatusSummary("proj-strip").counts.completed, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Extension v2.2 supports silent background mode, per-project chat isolation, and scoped DOM lookup", async () => {
  const buf = await buildGeminiBridgeExtensionZip({
    studioOrigin: "https://example.run.app",
    pairingToken: "sifr_br_testtoken1234567890",
  });
  const zip = await JSZip.loadAsync(buf);
  const popupHtml = await zip.file("popup.html")?.async("string");
  const popupJs = await zip.file("popup.js")?.async("string");
  const bg = await zip.file("background.js")?.async("string");
  const cs = await zip.file("content-gemini.js")?.async("string");

  assert.ok(popupHtml?.includes('id="backgroundMode"'));
  assert.ok(popupHtml?.includes('id="resetChatOnProjectSwitch"'));
  assert.ok(popupJs?.includes("backgroundMode"));
  assert.ok(popupJs?.includes("resetChatOnProjectSwitch"));
  assert.ok(bg?.includes("activeJobsByTabId"));
  assert.ok(bg?.includes("lastProjectId"));
  assert.ok(bg?.includes("switchedProject"));
  assert.ok(bg?.includes("forceFocus"));
  assert.ok(cs?.includes("findScopedButtons"));
  assert.ok(cs?.includes("currentJobSilentMode"));
  assert.ok(bg?.includes("SIFR_PING_WAKE"));
  assert.ok(cs?.includes("SIFR_PING_WAKE"));
  assert.doesNotThrow(() => new Function(bg!));
  assert.doesNotThrow(() => new Function(popupJs!));
  assert.doesNotThrow(() => new Function(cs!));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-quota-host-"));
  try {
    const svc = new GeminiBridgeService(tmpDir);
    const job = svc.enqueueJob({
      projectId: "proj-a",
      chapterId: "ch-1",
      panelId: "p-1",
      panelOrder: 1,
      prompt: "test prompt",
      targetUrl: "https://labs.google/fx/tools/whisk",
      references: [],
    });
    svc.claimNextJob("worker-1");
    svc.markQuotaHit(job.id, "Limit hit");
    const status = svc.getStatusSummary();
    assert.equal(status.quotaPaused, true);
    assert.ok(status.quotaPausedByHost?.["labs.google"]);
    svc.resumeQueue();
    assert.deepEqual(svc.getStatusSummary().quotaPausedByHost, {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
