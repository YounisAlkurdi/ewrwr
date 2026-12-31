import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { splitDynamicReferenceGrid } from "../../server/panelPostProcessor";
import {
  inferFramingCode,
  isLikelyArabicCharacterName,
} from "./bibleExtractor";
import { packAssetsIntoDynamicSheets, packPropsIntoDynamicSheets } from "./assetSheetPacker";
import { isPanelMediaMissingOrBroken } from "./mediaHealth";
import {
  detectPhysicalBarrierFromText,
  extractDynamicSceneAssetsFromText,
} from "./smartAutomationRouter";
import {
  buildPhysicalBarrierPromptClause,
  buildSmartLocalContinuationBeats,
  derivePanelDirectionDefaults,
} from "./smartChapterDirector";
import type { StoryboardPanel, SubLandmarkRef } from "../types/studio";

function makePanel(overrides: Partial<StoryboardPanel> = {}): StoryboardPanel {
  return {
    id: overrides.id || "p-1",
    sceneIndex: 1,
    orderIndex: 1,
    shotType: "لقطة متوسطة",
    cameraAngle: "مستوى العين",
    blockingAxis: "L-R",
    action: "طارق يقف في الزقاق المظلم",
    priorState: "",
    resultingState: "",
    lighting: "cold night rim light",
    colorMood: "توتر مظلم",
    environmentId: "env-1",
    characterIds: ["c-1"],
    outfitNotes: "",
    exclusions: "",
    englishVisualPrompt: "Anime detective in dark alley",
    imageUrl: null,
    seed: 100,
    modelUsed: "test",
    workflowVersion: "v1",
    approvalStatus: "pending",
    bubbles: [],
    ...overrides,
  };
}

test("Entity hygiene rejects Arabic dialogue verbs/participles and keeps real names", () => {
  for (const bogus of ["قاطعة", "يجيب", "يرد", "تسأل", "مندهشة", "متفاجئة", "wide shot", "over-the-shoulder", "سيارته", "هاتف"]) {
    assert.equal(isLikelyArabicCharacterName(bogus), false, `Expected "${bogus}" to be rejected`);
  }
  for (const realName of ["طارق المنصور", "ياسر", "تامر", "وليد", "سارة", "وفاء"]) {
    assert.equal(isLikelyArabicCharacterName(realName), true, `Expected "${realName}" to be accepted`);
  }
});

test("inferFramingCode canonicalizes English and Arabic camera shot synonyms", () => {
  assert.equal(inferFramingCode("wide shot"), "WS");
  assert.equal(inferFramingCode("over-the-shoulder"), "OTS");
  assert.equal(inferFramingCode("medium close-up"), "MCU");
  assert.equal(inferFramingCode("extreme close-up"), "ECU");
  assert.equal(inferFramingCode("لقطة واسعة"), "WS");
  assert.equal(inferFramingCode("فوق الكتف"), "OTS");
});

test("extractDynamicSceneAssetsFromText extracts car, alley, rusted gate, port station, and glowing phone from any draft", () => {
  const sampleDraft =
    "توقف طارق المنصور بسيارته في الزقاق الجانبي المظلم، وأطفأ المحرك قبل أن ينسلّ راكضًا عبر البوابة الجانبية الصدئة نحو بهو محطة الميناء القديم المهجورة. كان الهواء الرطب يلسع وجهه، وسترته الميدانية الجملية تلتصق بكتفيه وهو يرفع شاشة هاتفه المضيئة وسط العتمة.";
  const assets = extractDynamicSceneAssetsFromText(sampleDraft);
  const categories = new Set(assets.map((a) => a.category));
  assert.ok(categories.has("vehicle"), "Must extract vehicle/car");
  assert.ok(categories.has("side-landmark"), "Must extract dark side alley / port station");
  assert.ok(categories.has("physical-barrier"), "Must extract rusted side gate");
  assert.ok(categories.has("light-source"), "Must extract glowing phone screen");
  assert.ok(assets.length >= 4, `Expected >=4 assets, got ${assets.length}`);
});

test("packAssetsIntoDynamicSheets packs 1..4 items into 1x1, 1x2, 1x3, and 2x2 quad plans", () => {
  const mk = (i: number): { envId: string; subLandmark: SubLandmarkRef } => ({
    envId: "env-1",
    subLandmark: {
      id: `sl-${i}`,
      name: `عنصر ${i}`,
      descriptionAr: `وصف ${i}`,
      englishDesc: `Object study ${i}`,
      category: "prop",
      referenceUrl: null,
    },
  });
  assert.equal(packAssetsIntoDynamicSheets([mk(1)])[0].layout, "1x1");
  assert.equal(packAssetsIntoDynamicSheets([mk(1), mk(2)])[0].layout, "1x2");
  assert.equal(packAssetsIntoDynamicSheets([mk(1), mk(2), mk(3)])[0].layout, "1x3");
  const quad = packAssetsIntoDynamicSheets([mk(1), mk(2), mk(3), mk(4)])[0];
  assert.equal(quad.layout, "2x2");
  assert.equal(quad.aspectRatio, "1:1");
  assert.ok(quad.promptEn.includes("2x2 QUAD GRID"));
});

test("splitDynamicReferenceGrid slices a synthetic 2x2 quad sheet with white dividers into 4 crisp frames", async () => {
  const size = 400;
  const divider = 20;
  const tile = Math.floor((size - divider) / 2);
  const raw = await sharp({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite([
      { input: await sharp({ create: { width: tile, height: tile, channels: 3, background: { r: 180, g: 40, b: 40 } } }).png().toBuffer(), left: 0, top: 0 },
      { input: await sharp({ create: { width: tile, height: tile, channels: 3, background: { r: 40, g: 160, b: 70 } } }).png().toBuffer(), left: tile + divider, top: 0 },
      { input: await sharp({ create: { width: tile, height: tile, channels: 3, background: { r: 40, g: 80, b: 200 } } }).png().toBuffer(), left: 0, top: tile + divider },
      { input: await sharp({ create: { width: tile, height: tile, channels: 3, background: { r: 200, g: 140, b: 30 } } }).png().toBuffer(), left: tile + divider, top: tile + divider },
    ])
    .png()
    .toBuffer();

  const sliced = await splitDynamicReferenceGrid(raw, 4, 640);
  assert.equal(sliced.layout, "2x2");
  assert.equal(sliced.strategy, "gutter-detected");
  assert.equal(sliced.gutterSafetyPassed, true);
  assert.equal(sliced.frames.length, 4);
  for (const dim of sliced.dimensions) {
    assert.equal(dim.width, 640);
  }
});

test("splitDynamicReferenceGrid marks gutterSafetyPassed=false on dividerless 2x2 images", async () => {
  const noisy = await sharp({
    create: { width: 320, height: 320, channels: 3, background: { r: 90, g: 110, b: 140 } },
  })
    .png()
    .toBuffer();
  const sliced = await splitDynamicReferenceGrid(noisy, 4, 512);
  assert.equal(sliced.strategy, "equal-grid-fallback");
  assert.equal(sliced.gutterSafetyPassed, false);
  assert.ok(sliced.cutRiskReason);
});

test("packAssetsIntoDynamicSheets strictly separates categories and blocks raw Arabic fallback in promptEn", () => {
  const mixed: Array<{ envId: string; subLandmark: SubLandmarkRef }> = [
    {
      envId: "env-1",
      subLandmark: { id: "sl-lm", name: "بوابة المحطة", descriptionAr: "", englishDesc: "rusted iron station gate", category: "side-landmark", referenceUrl: null },
    },
    {
      envId: "env-1",
      subLandmark: { id: "sl-pr", name: "ساعة جيب", descriptionAr: "", englishDesc: "مقتنى عربي غير مترجم", category: "prop", referenceUrl: null },
    },
  ];
  const plans = packAssetsIntoDynamicSheets(mixed);
  assert.equal(plans.length, 2, "Must not mix side-landmark and prop in one sheet");
  assert.equal(plans[0].category, "side-landmark");
  assert.equal(plans[1].category, "prop");
  assert.equal(/[\u0600-\u06FF]/.test(plans[1].promptEn), false, "Must not leak untranslated Arabic into promptEn");

  const propPlans = packPropsIntoDynamicSheets([
    { id: "p1", name: "مصباح", englishDesc: "brass vintage desk lamp" },
    { id: "p2", name: "ملف", englishDesc: "worn yellow case folder" },
    { id: "p3", name: "ساعة", englishDesc: "classic brass pocket watch" },
    { id: "p4", name: "كاميرا", englishDesc: "vintage black DSLR camera" },
  ]);
  assert.equal(propPlans.length, 1);
  assert.equal(propPlans[0].layout, "2x2");
  assert.equal(propPlans[0].recommendedSize, "1024x1024");
  assert.ok(propPlans[0].promptEn.includes("#FFFFFF"));
});

test("Smart director tracks physical barriers, 6 transitions, mood modes, and varied continuation beats", () => {
  const barrier = detectPhysicalBarrierFromText("طارق يقف خلف فاصل زجاجي بينما سارة أمامه");
  assert.equal(barrier.type, "glass-partition");
  assert.equal(barrier.reflective, true);

  const clause = buildPhysicalBarrierPromptClause({
    ...barrier,
    characterSides: { Tariq: "behind", Sara: "front" },
  });
  assert.ok(clause.includes("Tariq stays strictly behind"));

  const prevChibi = makePanel({ id: "p-chibi", action: "لقطة كوميدية تشيبي ساخرة", environmentId: "env-1" });
  const nextSerious = makePanel({
    id: "p-serious",
    action: "خلف فاصل زجاجي في عتمة الممر مع مربع سرد",
    environmentId: "env-2",
    bubbles: [{ id: "b1", kind: "narration", text: "لم يكن يعرف ما ينتظره.", x: 10, y: 10, width: 60, tailAngle: 0, tailX: 50, tailY: 95, speaker: "الراوي" } as never],
  });
  const dir = derivePanelDirectionDefaults(nextSerious, prevChibi);
  assert.equal(dir.transitionType, "non-sequitur");
  assert.equal(dir.gutterTheme, "zigzag");
  assert.equal(dir.physicalBarrier.type, "glass-partition");
  assert.equal(dir.foregroundBreak, "glass-reflection");

  const varied = buildSmartLocalContinuationBeats(
    makePanel({ action: "يرفع شاشة هاتفه المضيئة وسط العتمة", handAndPropAction: "هاتف مضيء" }),
    2,
  );
  assert.equal(varied.length, 2);
  assert.notEqual(varied[0].shotType, varied[1].shotType, "Continuation beats must vary camera shots");
});

test("isPanelMediaMissingOrBroken catches empty URLs and stale disk-missing /api/media paths", () => {
  const missingSet = new Set(["/api/media/deleted1234567890abcdef.png"]);
  assert.equal(isPanelMediaMissingOrBroken({ imageUrl: null }, missingSet), true);
  assert.equal(isPanelMediaMissingOrBroken({ imageUrl: "/api/media/deleted1234567890abcdef.png" }, missingSet), true);
  assert.equal(isPanelMediaMissingOrBroken({ imageUrl: "/api/media/healthy1234567890abcdef.png" }, missingSet), false);
});

test("extractDynamicSceneAssetsFromText detects parking lots, side streets, stairs, and rooftop transition landmarks", () => {
  const draft =
    "نزل من سيارته في موقف السيارات الخارجي المظلم، ثم عبر الشارع الفرعي الرطب وصعد سلم الطوارئ نحو سطح المبنى.";
  const names = new Set(extractDynamicSceneAssetsFromText(draft).map((a) => a.name));
  assert.ok(names.has("موقف السيارات الخارجي"), "Must extract parking lot");
  assert.ok(names.has("الشارع الفرعي والرصيف"), "Must extract side street");
  assert.ok(names.has("الدرج / سلم الطوارئ"), "Must extract stairwell / fire escape");
  assert.ok(names.has("السطح / الشرفة الخارجية"), "Must extract rooftop");
});

test("allocateSmartBeatBudget targets 24 (8 strips) and 39 (13 strips) smartly by dramatic weight", async () => {
  const { allocateSmartBeatBudget } = await import("./smartChapterDirector");
  const { WORKFLOW_PRESETS } = await import("./workflowCatalog");
  const anchors = Array.from({ length: 13 }, (_, idx) =>
    makePanel({
      id: `p-${idx + 1}`,
      orderIndex: idx + 1,
      action:
        idx === 2
          ? "طارق يركض نحو سيارته خلف فاصل زجاجي وسط المطر"
          : idx === 5
            ? "صدمة عند رؤية شاشة الهاتف المضيئة"
            : "حوار هادئ في الغرفة",
    }),
  );
  const extras24 = allocateSmartBeatBudget(anchors, 24);
  assert.equal(13 + extras24.reduce((a, b) => a + b, 0), 24, "Must total exactly 24 panels");
  assert.ok(extras24[2] >= 1, "Action/barrier anchor must receive extra beats");
  assert.ok(extras24[5] >= 1, "Reveal/phone anchor must receive extra beats");

  const extras39 = allocateSmartBeatBudget(anchors, 39);
  assert.equal(13 + extras39.reduce((a, b) => a + b, 0), 39, "Must total exactly 39 panels");

  const preset = WORKFLOW_PRESETS.find((pr) => pr.id === "gemini-web-3panel-strip");
  assert.ok(preset, "Must find gemini-web-3panel-strip preset");
  const built = preset.build(1);
  const bridge = built.nodes.find((n) => n.type === "gemini_web_bridge");
  assert.equal(bridge?.parameters.stripTargetPanels, "24");
  assert.equal(bridge?.parameters.maxPanelsToQueue, 8);
});

test("artDirectionEngine handles Color Script, Light Vector, Wear Ledger, Scroll-Fold QA, and idempotent SFX auto-fix", async () => {
  const {
    analyzeScrollFoldAndRhythm,
    applyAutoArtDirectionAndRhythmFix,
    buildLightVectorPromptClause,
    buildLutCssFilter,
    buildWearLedgerPromptClause,
    extractWearLedgerLocal,
    inferSceneColorScriptLocal,
    inferSceneLightVectorLocal,
    mergeAiArtDirectionIntoProject,
  } = await import("./artDirectionEngine");
  const { WORKFLOW_PRESETS } = await import("./workflowCatalog");

  const scene = {
    id: "sc-1",
    title: "مراقبة في موقف السيارات المظلم",
    locationName: "موقف السيارات",
    timeOfDay: "ليل",
    charactersInScene: ["طارق"],
    conflict: "طارق يرفع شاشة هاتفه المضيئة وسط المطر",
    outcomeShift: "انكشاف الموقع",
  };
  const cs = inferSceneColorScriptLocal(scene);
  assert.equal(cs.lutTone, "rain-slate");
  assert.equal(inferSceneColorScriptLocal({ ...scene, title: "كمين مفاجئ" }).lutTone, "crimson-shock");
  assert.ok(buildLutCssFilter(cs.lutTone).includes("saturate"));

  const lv = inferSceneLightVectorLocal(scene);
  assert.equal(lv.direction, "bottom-up");
  assert.ok(buildLightVectorPromptClause(lv).includes("LIGHT_VECTOR_LOCK:"));

  const panels: StoryboardPanel[] = [
    makePanel({ id: "p1", orderIndex: 1, shotType: "لقطة واسعة", action: "لقطة تأسيسية لموقف السيارات وسط المطر" }),
    makePanel({ id: "p2", orderIndex: 2, shotType: "لقطة متوسطة", action: "طارق يركض نحو البوابة الجانبية الصدئة وملابسه مبللة بالمطر" }),
    makePanel({ id: "p3", orderIndex: 3, shotType: "لقطة متوسطة", action: "طارق يضغط على الزر فتتحطم الزجاجة" }),
    makePanel({ id: "p4", orderIndex: 4, shotType: "لقطة قريبة", action: "ساعة الانتظار تدق في صمت" }),
    makePanel({ id: "p5", orderIndex: 5, shotType: "لقطة قريبة جدا", action: "هواء وبخار يتصاعد من الأنبوب" }),
    makePanel({ id: "p6", orderIndex: 6, shotType: "لقطة ذروة", action: "مفاجأة عند الباب" }),
  ];

  const baseChapter = {
    id: "ch-1",
    number: 1,
    title: "الفصل 1",
    arcName: "الأول",
    status: "review" as const,
    standardSize: "webtoon-800x1280" as const,
    plan: {
      version: 1,
      objective: "",
      arcFunction: "",
      closingHook: "",
      allowedReveals: [],
      continuityRequirements: [],
      approvalStatus: "approved" as const,
      updatedAt: "",
      scenes: [scene],
    },
    revisions: [],
    activeRevisionId: "",
    panels,
    latestSnapshot: null,
    continuityIssues: [],
    editedAfterCanon: false,
  };

  const baseProject = {
    id: "proj-1",
    title: "اختبار",
    createdAt: "",
    updatedAt: "",
    characters: [{ id: "c-1", canonicalName: "طارق", aliases: [] }],
    environments: [],
    chapters: [baseChapter],
  } as unknown as Parameters<typeof extractWearLedgerLocal>[0];

  const wear = extractWearLedgerLocal(baseProject, baseChapter);
  assert.ok(wear.some((w) => w.conditionAr.includes("مبللة")));
  const fixedOnce = applyAutoArtDirectionAndRhythmFix(baseProject, baseChapter);
  assert.equal(fixedOnce.chapter.panels[0].panelFormat, "wide");
  assert.equal(fixedOnce.chapter.panels[5].panelFormat, "splash");
  assert.equal(fixedOnce.chapter.panels[4].gutterAfter, "dramatic");
  assert.ok(fixedOnce.addedSfxCount >= 1);
  assert.ok(fixedOnce.addedVfxCount >= 1);
  assert.ok(buildWearLedgerPromptClause(fixedOnce.project, 2, ["c-1"]).includes("CUMULATIVE_WEAR_LOCK:"));

  // Running auto-fix a second time must NOT duplicate SFX bubbles
  const fixedTwice = applyAutoArtDirectionAndRhythmFix(fixedOnce.project, fixedOnce.chapter);
  assert.equal(fixedTwice.addedSfxCount, 0, "Auto-fix must not duplicate SFX bubbles");

  const report = analyzeScrollFoldAndRhythm(fixedOnce.chapter);
  assert.ok(report.estimatedFolds >= 1);
  assert.ok(report.score >= 45 && report.score <= 100);

  const merged = mergeAiArtDirectionIntoProject(fixedOnce.project, fixedOnce.chapter, {
    sceneDirections: [
      {
        sceneIndex: 1,
        lutTone: "crimson-shock",
        moodLabelAr: "ذروة قرمزية",
        lightDirection: "backlit",
        lightColorAr: "أحمر خطر",
        lightColorEn: "harsh crimson rim light",
      },
    ],
    wearUpdates: [
      {
        characterName: "طارق",
        conditionAr: "خدش على الجبين",
        conditionEn: "small fresh scratch on forehead",
      },
    ],
  });
  assert.equal(merged.aiScenesUpdated, 1);
  assert.equal(merged.aiWearAdded, 1);
  assert.equal(merged.chapter.plan.scenes[0].colorScript?.lutTone, "crimson-shock");

  for (const presetId of ["full-manhwa-pipeline", "gemini-web-multi-chapter", "gemini-web-3panel-strip"]) {
    const preset = WORKFLOW_PRESETS.find((pr) => pr.id === presetId);
    assert.ok(preset, `Missing preset ${presetId}`);
    const built = preset.build(1);
    const preNode = built.nodes.find((n) => n.type === "art_direction_qa" && n.parameters.phase === "pre-render");
    const postNode = built.nodes.find((n) => n.type === "art_direction_qa" && n.parameters.phase === "post-render");
    const renderNode = built.nodes.find((n) => n.type === "panel_image_renderer" || n.type === "gemini_web_bridge");
    const readerNode = built.nodes.find((n) => n.type === "reader_export");

    assert.ok(preNode, `Preset ${presetId} must include pre-render art_direction_qa node`);
    assert.ok(postNode, `Preset ${presetId} must include post-render art_direction_qa node`);
    assert.ok(renderNode, `Preset ${presetId} must include renderer/bridge node`);
    assert.ok(readerNode, `Preset ${presetId} must include reader node`);
    assert.ok(
      built.edges.some((e) => e.sourceNodeId === preNode.id && e.targetNodeId === renderNode.id),
      `Preset ${presetId} must wire pre-render node directly before renderer/bridge`,
    );
    assert.ok(
      built.edges.some((e) => e.sourceNodeId === postNode.id && e.targetNodeId === readerNode.id),
      `Preset ${presetId} must wire post-render node directly before reader_export`,
    );
  }

  const { reconcilePresetWorkflowNodes } = await import("./workflowCatalog");
  const legacyWf = WORKFLOW_PRESETS.find((pr) => pr.id === "gemini-web-3panel-strip")!.build(2);
  const legacyWithoutArt = {
    id: "wf-legacy-1",
    name: "قديم",
    description: "",
    presetId: "gemini-web-3panel-strip",
    updatedAt: "",
    nodes: legacyWf.nodes
      .filter((n) => n.type !== "art_direction_qa")
      .map((n) =>
        n.type === "gemini_web_bridge"
          ? { ...n, parameters: { ...n.parameters, targetUrl: "https://custom-art.example.com" } }
          : n,
      ),
    edges: [],
  };
  const upgraded = reconcilePresetWorkflowNodes(legacyWithoutArt);
  assert.ok(
    upgraded.nodes.some((n) => n.type === "art_direction_qa" && n.parameters.phase === "pre-render"),
    "Legacy saved workflow must receive pre-render art_direction_qa node automatically",
  );
  assert.ok(
    upgraded.nodes.some((n) => n.type === "art_direction_qa" && n.parameters.phase === "post-render"),
    "Legacy saved workflow must receive post-render art_direction_qa node automatically",
  );
  const preservedBridge = upgraded.nodes.find((n) => n.type === "gemini_web_bridge");
  assert.equal(preservedBridge?.parameters.targetUrl, "https://custom-art.example.com");
});

test("Env-locked 2D lighting, border-crossing bubbles, 2-way phone chat, shot dedup, and Arabic grammar guard work together", async () => {
  const { buildLightVectorPromptClause, applyAutoArtDirectionAndRhythmFix } = await import("./artDirectionEngine");
  const { computeWebtoonBubblePlan } = await import("./manhwaBalloonPath");
  const { parseChatMessages } = await import("../components/ScreenOverlayLayer");
  const { sanitizeAndLockStoryText } = await import("./storyConsistencyGuard");

  // 1) Locked environment background palette prompt mode
  const lockedClause = buildLightVectorPromptClause(
    {
      direction: "side-left",
      labelAr: "يسار ← يمين",
      colorAr: "أزرق فوسفوري",
      colorEn: "neon cyan-blue",
    },
    { preserveEnvPalette: true },
  );
  assert.ok(lockedClause.includes("Keep exact locked background surface hues and matte local colors untouched"));

  // 2) Border-crossing speech bubbles + gutter SFX/narration + userMoved preservation
  const plan = computeWebtoonBubblePlan([
    {
      id: "b-speech-top",
      speaker: "طارق",
      text: "هل رأيت ذلك؟",
      kind: "speech",
      xPercent: 18,
      yPercent: 25,
      widthPercent: 45,
      tail: "left",
    },
    {
      id: "b-speech-bottom",
      speaker: "سارة",
      text: "تحرك بسرعة الآن!",
      kind: "speech",
      xPercent: 28,
      yPercent: 68,
      widthPercent: 46,
      tail: "right",
    },
    {
      id: "b-sfx-top",
      speaker: "SFX",
      text: "رنيـن!!",
      kind: "sfx",
      xPercent: 12,
      yPercent: 20,
      widthPercent: 30,
      tail: "none",
    },
    {
      id: "b-moved",
      speaker: "طارق",
      text: "مكان مخصص",
      kind: "speech",
      xPercent: 42,
      yPercent: 44,
      widthPercent: 38,
      tail: "center",
      userMoved: true,
    },
  ]);
  assert.equal(plan.outerTopSfx.length, 1);
  const topSpeech = plan.edgeAndInsideBubbles.find((b) => b.id === "b-speech-top");
  const bottomSpeech = plan.edgeAndInsideBubbles.find((b) => b.id === "b-speech-bottom");
  const movedSpeech = plan.edgeAndInsideBubbles.find((b) => b.id === "b-moved");
  assert.equal(topSpeech?.placementZone, "edge-top");
  assert.ok((topSpeech?.yPercent ?? 99) < 0, "Top edge bubble should straddle top border");
  assert.ok((topSpeech?.tailTargetY ?? 0) >= 18, "Top edge bubble tail must aim inside panel");
  assert.equal(bottomSpeech?.placementZone, "edge-bottom");
  assert.ok((bottomSpeech?.yPercent ?? 0) >= 78, "Bottom edge bubble should straddle bottom border");
  assert.equal(movedSpeech?.xPercent, 42, "userMoved bubbles must retain exact position");

  // 3) Two-way phone chat parsing
  const chatTurns = parseChatMessages(
    {
      id: "ov-chat-1",
      template: "chat",
      xPercent: 50,
      yPercent: 40,
      widthPercent: 46,
      title: "محادثة مشفرة",
      bodyAr: "مجهول: الدليل في الداخل. لا تقل إنني لم أحذرك.\nأنت: من أنت؟ وكيف وصلت لهاتفي؟",
      timestampText: "23:55",
      theme: "dark",
    },
    "ar",
  );
  assert.equal(chatTurns.length, 2);
  assert.equal(chatTurns[0].side, "incoming");
  assert.equal(chatTurns[0].sender, "مجهول");
  assert.equal(chatTurns[1].side, "outgoing");

  // 4) Non-consecutive shotType deduplication in applyAutoArtDirectionAndRhythmFix
  const dupPanels: StoryboardPanel[] = [
    makePanel({ id: "d1", orderIndex: 1, shotType: "لقطة متوسطة", cameraAngle: "مستوى العين", action: "طارق يركض نحو الباب" }),
    makePanel({ id: "d2", orderIndex: 2, shotType: "لقطة متوسطة", cameraAngle: "مستوى العين", action: "طارق يقفز فوق السياج" }),
    makePanel({ id: "d3", orderIndex: 3, shotType: "لقطة متوسطة", cameraAngle: "مستوى العين", action: "صدمة مفاجئة في العتمة" }),
  ];
  const dedupChapter = {
    id: "ch-dedup",
    number: 1,
    title: "فصل",
    arcName: "أول",
    status: "review" as const,
    standardSize: "webtoon-800x1280" as const,
    plan: {
      version: 1,
      objective: "",
      arcFunction: "",
      closingHook: "",
      allowedReveals: [],
      continuityRequirements: [],
      approvalStatus: "approved" as const,
      updatedAt: "",
      scenes: [],
    },
    revisions: [],
    activeRevisionId: "",
    panels: dupPanels,
    latestSnapshot: null,
    continuityIssues: [],
    editedAfterCanon: false,
  };
  const dedupProj = {
    id: "proj-dedup",
    title: "اختبار",
    createdAt: "",
    updatedAt: "",
    characters: [],
    environments: [],
    chapters: [dedupChapter],
  } as unknown as Parameters<typeof applyAutoArtDirectionAndRhythmFix>[0];
  const dedupFixed = applyAutoArtDirectionAndRhythmFix(dedupProj, dedupChapter);
  assert.notEqual(
    dedupFixed.chapter.panels[0].shotType,
    dedupFixed.chapter.panels[1].shotType,
    "Consecutive panels must not share identical shotType after auto-fix",
  );
  assert.ok(
    dedupFixed.chapter.panels[2].cameraAngle.includes("مائلة") || dedupFixed.chapter.panels[2].cameraAngle.includes("منخفضة"),
    "Shock/action beat should receive kinetic camera angle",
  );

  // 5) Arabic grammar guard fixes malformed verbs like أتحذرك -> أحذرك
  const grammarCheck = sanitizeAndLockStoryText("الدليل في الداخل. لا تقل إنني لم أتحذرك.");
  assert.equal(grammarCheck.text, "الدليل في الداخل. لا تقل إنني لم أحذرك.");
  assert.ok(grammarCheck.changes.some((c) => c.kind === "arabic-grammar"));
});



