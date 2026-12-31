import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { splitVerticalThreePanelStrip } from "../../server/panelPostProcessor";
import { createSeedProject } from "../data/seedProject";
import {
  analyzeChapterCameraAndCuts,
  canonicalizeBlockingAxis,
  canonicalizeCameraAngle,
  canonicalizeShotType,
  estimateChapterImageCost,
  getBlockingAxisEnglishCue,
  inferLensMmFromCamera,
} from "./cameraCraft";
import { parseComicScript, scriptPanelsToStoryboard } from "./comicScriptEngine";
import {
  buildStoryboardPanelsFromStructuredBeats,
  normalizeStructuredDraftBeats,
} from "./draftBeatNormalizer";
import { compilePanelPrompt, runLocalContinuityAudit } from "./promptCompiler";
import {
  derivePanelDirectionDefaults,
  enforceEditorialCutBudget,
} from "./smartChapterDirector";
import type { ChapterEntry, StoryboardPanel } from "../types/studio";

function makePanel(
  id: string,
  orderIndex: number,
  overrides: Partial<StoryboardPanel> = {},
): StoryboardPanel {
  return {
    id,
    sceneIndex: 1,
    orderIndex,
    shotType: "لقطة متوسطة (MS)",
    cameraAngle: "مستوى العين (50mm)",
    blockingAxis: "left-to-right",
    action: "طارق يتقدم في الممر المظلم",
    priorState: "بداية",
    resultingState: "يتوقف",
    characterIds: [],
    environmentId: "env-1",
    lighting: "إضاءة ليلية زرقاء",
    colorMood: "cool night",
    outfitNotes: "",
    exclusions: "",
    englishVisualPrompt: "",
    imageUrl: null,
    seed: 100 + orderIndex,
    modelUsed: "test",
    workflowVersion: "1.0",
    approvalStatus: "approved",
    bubbles: [],
    ...overrides,
  };
}

function makeChapter(panels: StoryboardPanel[]): ChapterEntry {
  return {
    id: "ch-test",
    number: 1,
    title: "اختبار",
    arcName: "القوس الأول",
    status: "drafting",
    plan: {
      version: 1,
      objective: "",
      arcFunction: "",
      closingHook: "",
      allowedReveals: [],
      continuityRequirements: [],
      scenes: [],
      approvalStatus: "approved",
      updatedAt: "2026-12-27T00:00:00.000Z",
    },
    revisions: [],
    activeRevisionId: "",
    panels,
    continuityIssues: [],
    latestSnapshot: null,
    editedAfterCanon: false,
  };
}

test("cameraCraft canonicalizes shots, angles, blocking axes, and infers lens mm", () => {
  assert.equal(canonicalizeShotType("extreme close up"), "لقطة فائقة القرب (ECU)");
  assert.equal(canonicalizeShotType("فوق الكتف"), "لقطة فوق الكتف (OTS)");
  assert.equal(canonicalizeCameraAngle("low angle"), "زاوية منخفضة حادة للأعلى (28mm)");
  assert.equal(canonicalizeCameraAngle("dutch tilt"), "أفق مائل بحدة 18 درجة (35mm)");
  assert.equal(canonicalizeBlockingAxis("يمين إلى يسار"), "right-to-left");
  assert.equal(canonicalizeBlockingAxis("L->R"), "left-to-right");
  assert.equal(canonicalizeBlockingAxis("نحو الكاميرا"), "toward-camera");
  assert.equal(inferLensMmFromCamera("لقطة فائقة القرب (ECU)", "ماكرو"), "85mm");
  assert.equal(inferLensMmFromCamera("تأسيسية واسعة", "علوية"), "24mm");
  assert.match(getBlockingAxisEnglishCue("right-to-left"), /RIGHT-TO-LEFT/);
});

test("estimateChapterImageCost reports honest hybrid-2x and strip-3x savings", () => {
  const zero = estimateChapterImageCost(0);
  assert.equal(zero.estimatedApiCalls, 0);
  assert.equal(zero.savingsPercent, 0);
  assert.equal(zero.warningLevel, "ok");

  const c24 = estimateChapterImageCost(24);
  assert.equal(c24.mode, "hybrid-2x");
  assert.ok(c24.estimatedApiCalls >= 12 && c24.estimatedApiCalls <= 18);
  assert.equal(c24.warningLevel, "ok");

  const c60 = estimateChapterImageCost(60);
  assert.equal(c60.singleModeImages, 60);
  assert.equal(c60.strip3xImages, 20);
  assert.ok(c60.estimatedApiCalls >= 30 && c60.estimatedApiCalls <= 45);
  assert.equal(c60.warningLevel, "extreme");
  assert.ok(c60.savingsPercent >= 25);
});

test("analyzeChapterCameraAndCuts detects monotone runs, 180° flips, empty actions, and cuts", () => {
  const ch = makeChapter([
    makePanel("p1", 1, { blockingAxis: "left-to-right", frameShape: "diagonal-slash" }),
    makePanel("p2", 2, { blockingAxis: "right-to-left" }),
    makePanel("p3", 3, { blockingAxis: "right-to-left", action: "   ", environmentId: "" }),
  ]);

  const diag = analyzeChapterCameraAndCuts(ch);
  assert.equal(diag.totalPanels, 3);
  assert.equal(diag.editorialCutsCount, 1);
  assert.equal(diag.axisFlips.length, 1);
  assert.equal(diag.axisFlips[0].fromPanel, 1);
  assert.equal(diag.axisFlips[0].toPanel, 2);
  assert.equal(diag.monotoneRuns.length, 1);
  assert.deepEqual(diag.emptyActionPanels, [3]);
  assert.deepEqual(diag.unboundEnvPanels, [3]);
  assert.equal(diag.estimatedStrip3xImages, 1);
});

test("derivePanelDirectionDefaults selects editorial cuts smartly", () => {
  const slash = derivePanelDirectionDefaults(
    makePanel("s1", 1, { action: "انفجار صدام سيف ضربة قاضية" }),
  );
  assert.equal(slash.frameShape, "diagonal-slash");

  const stepped = derivePanelDirectionDefaults(
    makePanel("s2", 2, { gutterTheme: "stepped-dark-white" }),
  );
  assert.equal(stepped.frameShape, "stepped-cut");

  const peek = derivePanelDirectionDefaults(
    makePanel("s3", 3, { action: "ظل يظهر من خلفه في الممر" }),
  );
  assert.equal(peek.frameShape, "peek-overlap");

  const prev = makePanel("i0", 1, { environmentId: "env-a", lighting: "نهار" });
  const inset = derivePanelDirectionDefaults(
    makePanel("i1", 2, {
      environmentId: "env-b",
      lighting: "ليل",
      transitionType: "moment-to-moment",
    }),
    prev,
  );
  assert.equal(inset.frameShape, "inset-overlap");

  const eyeSlit = derivePanelDirectionDefaults(
    makePanel("e1", 4, { action: "تتسع عيناه بصدمة ونظرة حادة" }),
  );
  assert.equal(eyeSlit.frameShape, "eye-slit");

  const clash = derivePanelDirectionDefaults(
    makePanel("c1", 5, { action: "مواجهة وجهاً لوجه مع الخصم" }),
  );
  assert.equal(clash.frameShape, "diagonal-clash");

  const corner = derivePanelDirectionDefaults(
    makePanel("o1", 6, { action: "لقطة تفصيل على المفاتيح في الأثناء" }),
  );
  assert.equal(corner.frameShape, "corner-overlap");

  const stagger = derivePanelDirectionDefaults(
    makePanel("st1", 7, { transitionType: "subject-to-subject", action: "رد سريع متقاطع" }),
    makePanel("st0", 6),
  );
  assert.equal(stagger.frameShape, "stagger-pair");
});

test("enforceEditorialCutBudget enforces <=25% special cuts and prevents 3+ back-to-back special cuts", () => {
  const crowded = Array.from({ length: 12 }, (_, idx) =>
    makePanel(`eb-${idx}`, idx + 1, { frameShape: "diagonal-slash" }),
  );
  const disciplined = enforceEditorialCutBudget(crowded);
  const nonRect = disciplined.filter((p) => p.frameShape && p.frameShape !== "rect");
  assert.ok(nonRect.length <= 3); // round(12 * 0.25) = 3
  assert.equal(disciplined[2].frameShape, "rect"); // 3rd consecutive cut reset
});

test("normalizeStructuredDraftBeats filters empty junk, canonicalizes cameras, and chains continuityIn", () => {
  const normalized = normalizeStructuredDraftBeats([
    {
      beatIndex: 10,
      sceneIndex: 1,
      shotType: "OTS",
      cameraAngle: "dutch tilt",
      blockingAxis: "يمين إلى يسار",
      foreground: "كتف طارق",
      continuityOut: "طارق يرفع الهاتف",
      dialogueLines: [],
    },
    {
      // Completely empty junk beat — must be dropped
      beatIndex: 11,
      sceneIndex: 1,
      foreground: "   ",
      midground: "",
      background: "",
      activeHandAndProp: "",
      dialogueLines: [],
    },
    {
      beatIndex: 12,
      sceneIndex: 1,
      shotType: "ECU",
      cameraAngle: "macro eyes",
      midground: "نظرة متوترة",
      dialogueLines: [{ kind: "speech", speaker: "طارق", text: "من هناك؟" }],
    },
  ]);

  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].beatIndex, 1);
  assert.equal(normalized[0].shotType, "لقطة فوق الكتف (OTS)");
  assert.equal(normalized[0].cameraAngle, "أفق مائل بحدة 18 درجة (35mm)");
  assert.equal(normalized[0].blockingAxis, "right-to-left");
  assert.equal(normalized[1].beatIndex, 2);
  assert.equal(normalized[1].continuityIn, "طارق يرفع الهاتف");

  const seed = createSeedProject();
  const built = buildStoryboardPanelsFromStructuredBeats(seed, makeChapter([]), normalized);
  assert.equal(built[1].blockingAxis, "right-to-left");
  assert.ok(built[0].frameShape);
});

test("comicScriptEngine parses [محور:], [إطار:], and [لون_الفاصل:] tags", () => {
  const script = `# المشهد 1: البوابة
## لوحة 1
[لقطة: قريبة جدًا] [كاميرا: منخفضة] [محور: يمين إلى يسار] [إطار: قطري] [لون_الفاصل: رمادي محبب]
انفجار ضوئي يهز البوابة القديمة.
طارق: تراجع الآن!
`;
  const parsed = parseComicScript(script);
  assert.equal(parsed.panels.length, 1);
  assert.equal(parsed.panels[0].blockingAxis, "right-to-left");
  assert.equal(parsed.panels[0].frameShape, "diagonal-slash");
  assert.equal(parsed.panels[0].gutterTheme, "stepped-dark-white");

  const panels = scriptPanelsToStoryboard(parsed.panels, [], []);
  assert.equal(panels.length, 1);
  assert.equal(panels[0].blockingAxis, "right-to-left");
  assert.equal(panels[0].frameShape, "diagonal-slash");
  assert.equal(panels[0].gutterTheme, "stepped-dark-white");
});

test("runLocalContinuityAudit flags 180° flip, camera monotony, and incomplete panels", () => {
  const seed = createSeedProject();
  const ch = makeChapter([
    makePanel("a1", 1, { blockingAxis: "left-to-right", environmentId: "env-1" }),
    makePanel("a2", 2, { blockingAxis: "right-to-left", environmentId: "env-1" }),
    makePanel("a3", 3, { blockingAxis: "right-to-left", action: "", environmentId: "" }),
  ]);

  const issues = runLocalContinuityAudit(seed, ch, "مشهد قصير.");
  assert.ok(issues.some((i) => i.category === "كسر محور الكاميرا (180°)"));
  assert.ok(issues.some((i) => i.category === "رتابة زوايا الكاميرا"));
  assert.ok(issues.some((i) => i.category === "نقص بيانات لوحة"));
});

test("compilePanelPrompt injects lens focal length and English screen direction cue", () => {
  const seed = createSeedProject();
  const panel = makePanel("cp1", 1, {
    shotType: "لقطة فائقة القرب (ECU)",
    cameraAngle: "زاوية منخفضة حادة للأعلى (28mm)",
    blockingAxis: "right-to-left",
    environmentId: seed.environments[0]?.id || "",
  });
  const compiled = compilePanelPrompt(seed, panel, makeChapter([panel]));
  assert.match(compiled.compactImagePrompt, /28mm lens/i);
  assert.match(compiled.compactImagePrompt, /RIGHT-TO-LEFT/);
});

test("splitVerticalThreePanelStrip marks blind fallback cuts unsafe (gutterSafetyPassed: false)", async () => {
  // No horizontal divider — solid noisy gradient
  const width = 320;
  const height = 480;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      raw[i] = 40 + (x % 90);
      raw[i + 1] = 60 + (y % 80);
      raw[i + 2] = 110;
    }
  }
  const noGutterBuf = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const unsafeRes = await splitVerticalThreePanelStrip(noGutterBuf, 2, 1080);
  assert.equal(unsafeRes.gutterSafetyPassed, false);
  assert.ok(unsafeRes.cutRiskReason);

  // Clear white horizontal divider across center
  const rawOk = Buffer.from(raw);
  for (let y = 230; y <= 250; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      rawOk[i] = 255;
      rawOk[i + 1] = 255;
      rawOk[i + 2] = 255;
    }
  }
  const safeBuf = await sharp(rawOk, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const safeRes = await splitVerticalThreePanelStrip(safeBuf, 2, 1080);
  assert.equal(safeRes.gutterSafetyPassed, true);
  assert.equal(safeRes.dimensions[0].width, 1080);
});
