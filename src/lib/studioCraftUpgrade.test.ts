import assert from "node:assert/strict";
import test from "node:test";
import { createSeedProject } from "../data/seedProject";
import { WORKFLOW_PRESETS } from "./workflowCatalog";
import {
  buildHybridRenderPlan,
  buildProGutterHeightPx,
  classifySfxMotion,
  computeChapterReadiness,
  computePanelDependencyFingerprint,
  detectStalePanels,
  matchSceneSideLandmarkIds,
  resolveCrossGutterAtmosphereCss,
} from "./studioCraftUpgrade";

test("classifySfxMotion distinguishes sharp impacts, cracks, whooshes, whispers, and tension ticks", () => {
  const boom = classifySfxMotion("بااام!!");
  assert.equal(boom.motion, "impact");
  assert.equal(boom.hasEchoShadow, true);
  assert.ok(boom.strokeWidth >= 9);

  const crack = classifySfxMotion("كراااك!");
  assert.equal(crack.motion, "crack");
  assert.equal(crack.hasEchoShadow, true);

  const whoosh = classifySfxMotion("انْدِفَاع!");
  assert.equal(whoosh.motion, "whoosh");
  assert.ok(whoosh.skewXDeg <= -18);

  const whisper = classifySfxMotion("هسس…");
  assert.equal(whisper.motion, "whisper");
  assert.ok(whisper.blurPx > 0);
  assert.ok(whisper.opacity < 0.9);

  const tick = classifySfxMotion("تِك.. تِك");
  assert.equal(tick.motion, "tension");
});

test("buildProGutterHeightPx and resolveCrossGutterAtmosphereCss match pro webtoon pacing", () => {
  assert.equal(buildProGutterHeightPx("none"), 0);
  assert.equal(buildProGutterHeightPx("tight"), 36);
  assert.equal(buildProGutterHeightPx("normal"), 136);
  assert.equal(buildProGutterHeightPx("dramatic"), 360);

  assert.ok(resolveCrossGutterAtmosphereCss("rain", "none")?.includes("repeating-linear-gradient"));
  assert.ok(resolveCrossGutterAtmosphereCss("smoke", "none")?.includes("linear-gradient"));
  assert.ok(resolveCrossGutterAtmosphereCss("none", "impact-burst")?.includes("radial-gradient"));
  assert.equal(resolveCrossGutterAtmosphereCss("none", "none"), null);
});

test("detectStalePanels flags panels whose upstream location, side landmark, character, or draft updated later", () => {
  const proj = createSeedProject();
  const ch = proj.chapters[0];
  const env = proj.environments[0];
  const char = proj.characters[0];

  env.referenceUpdatedAt = "2026-12-27T12:10:00.000Z";
  env.subLandmarks = [
    {
      id: "sl-test",
      name: "البوابة الحديدية",
      descriptionAr: "بوابة صدئة",
      referenceUrl: "/api/media/aaaaaaaaaaaaaaaaaaaaaaaa.png",
      referenceUpdatedAt: "2026-12-27T12:12:00.000Z",
    },
  ];
  char.portraitUpdatedAt = "2026-12-27T12:15:00.000Z";

  ch.panels = ch.panels.slice(0, 2).map((p, idx) => ({
    ...p,
    imageUrl: `/api/media/${idx === 0 ? "aaaaaaaaaaaaaaaaaaaaaaaa.png" : "bbbbbbbbbbbbbbbbbbbbbbbb.png"}`,
    imageUpdatedAt: idx === 0 ? "2026-12-27T12:00:00.000Z" : "2026-12-27T13:00:00.000Z",
    environmentId: env.id,
    subLandmarkId: "sl-test",
    characterIds: [char.id],
  }));

  const stale = detectStalePanels(proj, ch);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].panelId, ch.panels[0].id);
  assert.ok(stale[0].reasons.length >= 3);

  const fp1 = computePanelDependencyFingerprint(proj, ch.panels[0]);
  env.landmarks = `${env.landmarks} — modified`;
  const fp2 = computePanelDependencyFingerprint(proj, ch.panels[0]);
  assert.notEqual(fp1, fp2);
});

test("computeChapterReadiness and matchSceneSideLandmarkIds report exact status and links", () => {
  const proj = createSeedProject();
  const env = proj.environments[0];
  env.subLandmarks = [
    { id: "sl-bridge", name: "الجسر المعلّق", descriptionAr: "جسر قديم", referenceUrl: null },
  ];
  const ch = proj.chapters[0];
  const matched = matchSceneSideLandmarkIds(proj, "يقف طارق عند الجسر المعلّق وقت الإنذار", []);
  assert.deepEqual(matched, ["sl-bridge"]);

  const readiness = computeChapterReadiness(proj, ch);
  assert.equal(readiness.hasPlan, true);
  assert.equal(readiness.panelsCount, ch.panels.length);
  assert.ok(readiness.stageStep >= 1 && readiness.stageStep <= 5);
  assert.ok(readiness.missingSummaryAr.length > 0);
});

test("buildHybridRenderPlan pairs consecutive same-scene guided panels and isolates hero/splash/editorial-cut panels", () => {
  const proj = createSeedProject();
  const base = proj.chapters[0].panels[0];
  const sample = [
    { ...base, id: "p1", orderIndex: 1, sceneIndex: 1, environmentId: "env-a", renderLane: "guided" as const, frameShape: "rect" as const, panelFormat: "vertical" as const, screenOverlays: [] },
    { ...base, id: "p2", orderIndex: 2, sceneIndex: 1, environmentId: "env-a", renderLane: "guided" as const, frameShape: "rect" as const, panelFormat: "vertical" as const, screenOverlays: [] },
    { ...base, id: "p3", orderIndex: 3, sceneIndex: 1, environmentId: "env-a", renderLane: "hero" as const, frameShape: "rect" as const, panelFormat: "vertical" as const, screenOverlays: [] },
    { ...base, id: "p4", orderIndex: 4, sceneIndex: 1, environmentId: "env-a", renderLane: "guided" as const, frameShape: "eye-slit" as const, panelFormat: "vertical" as const, screenOverlays: [] },
    { ...base, id: "p5", orderIndex: 5, sceneIndex: 2, environmentId: "env-b", renderLane: "guided" as const, frameShape: "rect" as const, panelFormat: "vertical" as const, screenOverlays: [] },
    { ...base, id: "p6", orderIndex: 6, sceneIndex: 2, environmentId: "env-b", renderLane: "guided" as const, frameShape: "rect" as const, panelFormat: "vertical" as const, screenOverlays: [] },
  ];

  const hybrid = buildHybridRenderPlan(sample, "hybrid-2x");
  assert.equal(hybrid.estimatedCalls, 4);
  assert.equal(hybrid.pairedPanelsCount, 4);
  assert.equal(hybrid.singlePanelsCount, 2);
  assert.equal(hybrid.jobs[0].kind, "pair");
  assert.equal(hybrid.jobs[1].kind, "single");
  assert.equal(hybrid.jobs[2].kind, "single");
  assert.equal(hybrid.jobs[3].kind, "pair");

  const singleOnly = buildHybridRenderPlan(sample, "single");
  assert.equal(singleOnly.estimatedCalls, 6);
  assert.equal(singleOnly.pairedPanelsCount, 0);
});

test("WORKFLOW_PRESETS preserve default hybrid parameters in simple and bridge presets", () => {
  const simple = WORKFLOW_PRESETS.find((p) => p.id === "full-manhwa-pipeline")?.build(1);
  const simpleRender = simple?.nodes.find((n) => n.type === "panel_image_renderer");
  assert.equal(simpleRender?.parameters.renderMode, "hybrid-2x");
  assert.equal(simpleRender?.parameters.maxPanelsToRender, 24);

  const stripPreset = WORKFLOW_PRESETS.find((p) => p.id === "gemini-web-3panel-strip")?.build(1);
  const bridgeNode = stripPreset?.nodes.find((n) => n.type === "gemini_web_bridge");
  assert.equal(bridgeNode?.parameters.stripMode, "strip-3x");
  assert.equal(bridgeNode?.parameters.smartAdaptiveHeroRouting, true);
});
