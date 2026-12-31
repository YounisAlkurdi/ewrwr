import test from "node:test";
import assert from "node:assert/strict";
import { createSeedProject } from "../data/seedProject";
import {
  applyAutoReactionStickersToPanels,
  buildReactionStickerInnerSvg,
  classifyWorkReactionTone,
  inferReactionStickerForPanel,
  pickSafeReactionSpot,
  resolveChapterReactionStickers,
} from "./reactionStickers";
import type { StoryboardPanel } from "../types/studio";

function makeTestPanel(
  id: string,
  orderIndex: number,
  patch: Partial<StoryboardPanel> = {},
): StoryboardPanel {
  return {
    id,
    sceneIndex: 1,
    orderIndex,
    shotType: "لقطة مقربة للوجه",
    cameraAngle: "مستوى العين",
    blockingAxis: "left-to-right",
    action: "ينظر بصمت متردد",
    priorState: "حوار",
    resultingState: "ترقب",
    lighting: "طبيعي",
    colorMood: "هادئ",
    environmentId: "env-1",
    characterIds: ["char-1"],
    outfitNotes: "",
    exclusions: "",
    englishVisualPrompt: "Close-up character reaction",
    imageUrl: null,
    seed: 100 + orderIndex,
    modelUsed: "test",
    workflowVersion: "1",
    approvalStatus: "pending",
    bubbles: [],
    ...patch,
  };
}

test("classifyWorkReactionTone detects comedy vs mystery vs dark-serious series", () => {
  const seed = createSeedProject();
  assert.equal(classifyWorkReactionTone(seed), "dark-serious");

  assert.equal(
    classifyWorkReactionTone({
      format: "كوميدي / حياة يومية",
      discovery: { ...seed.discovery, primaryGenre: "كوميدي / حياة يومية" },
      styleProfile: { ...seed.styleProfile, lineworkAndTone: "clean comedy webtoon" },
      synopsis: { ...seed.synopsis, logline: "مواقف طريفة في المدرسة" },
    }),
    "comedic-light",
  );

  assert.equal(
    classifyWorkReactionTone({
      format: "تحقيق وغموض نفسي",
      discovery: { ...seed.discovery, primaryGenre: "تحقيق وغموض نفسي" },
      styleProfile: { ...seed.styleProfile, lineworkAndTone: "noir detective thriller" },
      synopsis: { ...seed.synopsis, logline: "لغز جريمة في القصر" },
    }),
    "mystery",
  );
});

test("inferReactionStickerForPanel selects pause-ticks for quiet bewilderment and suppresses goofy sweatdrop in serious battles", () => {
  const quietBlink = makeTestPanel("p-blink", 1, {
    action: "تحدق بصمت وتردد للحظة استغراب",
    shotType: "لقطة مقربة للوجه",
  });
  const pauseRes = inferReactionStickerForPanel(quietBlink, {
    workTone: "dark-serious",
  });
  assert.ok(pauseRes, "Should infer a reaction sticker for quiet pause");
  assert.equal(pauseRes.sticker.kind, "pause-ticks");

  const seriousAction = makeTestPanel("p-boom", 2, {
    action: "انفجار هائل وتحطم الجدار بسيوف نارية متصادمة",
    mangaEffect: "impact-burst",
  });
  assert.equal(
    inferReactionStickerForPanel(seriousAction, { workTone: "dark-serious" }),
    null,
    "Should suppress reaction stickers on major impact explosions",
  );

  const chibiGag = makeTestPanel("p-chibi", 3, {
    action: "يرتبك طارق بإحراج وتوتر كوميدي مضحك",
    panelMoodMode: "comedic-chibi",
  });
  const sweatRes = inferReactionStickerForPanel(chibiGag, {
    workTone: "dark-serious",
  });
  assert.equal(sweatRes?.sticker.kind, "sweatdrop");
});

test("pickSafeReactionSpot avoids overlapping upper-right speech bubbles", () => {
  const pan = makeTestPanel("p-spot", 1, {
    bubbles: [
      {
        id: "b1",
        kind: "speech",
        speaker: "سارة",
        text: "ما الذي تقصده بهذا؟",
        xPercent: 58,
        yPercent: 12,
        widthPercent: 32,
      },
    ],
  });
  const spot = pickSafeReactionSpot(pan);
  assert.ok(spot.xPercent < 55, "Should pick left-side head halo spot when upper-right is occupied by a bubble");
});

test("resolveChapterReactionStickers enforces <=30% chapter cap and preserves explicit overrides", () => {
  const panels: StoryboardPanel[] = [
    makeTestPanel("p1", 1, { action: "تحدق بصمت وتردد ورمش بطيء" }),
    makeTestPanel("p2", 2, { action: "تتسع عينا ليلى بصدمة مفاجئة" }),
    makeTestPanel("p3", 3, { action: "لماذا فتح الباب فجأة؟", beatRole: "reaction" }),
    makeTestPanel("p4", 4, { action: "ينظر بانزعاج وغضب مكبوت" }),
    makeTestPanel("p5", 5, { action: "صمت وذهول آخر" }),
    makeTestPanel("p6", 6, { action: "يرتبك بإحراج وتوتر", panelMoodMode: "comedic-chibi" }),
    makeTestPanel("p7", 7, { action: "تنهد بارتياح" }),
    makeTestPanel("p8", 8, { reactionStickers: [] }), // User explicitly cleared
  ];

  const resolved = resolveChapterReactionStickers(panels, null);
  const autoCount = resolved.filter((arr) => arr.length > 0).length;
  assert.ok(autoCount >= 2 && autoCount <= 3, `Expected disciplined cap around 28%, got ${autoCount}`);
  assert.deepEqual(resolved[7], [], "Explicit cleared [] array must be preserved");

  const persisted = applyAutoReactionStickersToPanels(panels, null);
  assert.ok(Array.isArray(persisted[0].reactionStickers));
  assert.deepEqual(persisted[7].reactionStickers, []);

  const svgMarkup = buildReactionStickerInnerSvg("pause-ticks");
  assert.ok(svgMarkup.includes("stroke=\"#ffffff\""), "Pause ticks SVG must carry crisp white halo stroke");
});
