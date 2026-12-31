import assert from "node:assert/strict";
import test from "node:test";
import { suggestBubbleStyleForMood } from "./bubbleLibrary";
import {
  analyzeScrollFoldAndRhythm,
  buildLightVectorPromptClause,
  COLOR_SCRIPT_PRESETS,
  inferSceneColorScriptLocal,
  inferSceneLightVectorLocal,
} from "./artDirectionEngine";
import {
  detectColorScriptCue,
  detectLightVectorLock,
} from "../../server/v2/prompt/promptCompiler";
import type { ChapterEntry, ChapterScenePlan } from "../types/studio";

test("Stage 4: suggestBubbleStyleForMood does NOT force holo-hud on grounded phone/message lines", () => {
  const detectivePhone = suggestBubbleStyleForMood({
    text: "وصلتني رسالة على هاتفي من الرقم المجهول",
    kind: "speech",
    genre: "غموض وتحقيق واقعي",
    colorMood: "noir-cold",
  });
  assert.notEqual(detectivePhone.id, "holo-hud");

  const scifiSystem = suggestBubbleStyleForMood({
    text: "تنبيه النظام: ظهرت نافذة الحالة أمام عينيه",
    kind: "narration",
    genre: "خيال علمي LitRPG",
  });
  assert.equal(scifiSystem.id, "holo-hud");

  const explicitHud = suggestBubbleStyleForMood({
    text: "رسالة هولوجرام من السطح",
    kind: "speech",
    genre: "دراما",
  });
  assert.equal(explicitHud.id, "holo-hud");
});

test("Stage 5: server v2 prompt compiler detects LIGHT_VECTOR_LOCK and COLOR_SCRIPT cues deterministically", () => {
  assert.match(detectLightVectorLock("هاتف مضيء في الظلام"), /LIGHT_VECTOR_LOCK:.*under-lighting/);
  assert.match(detectLightVectorLock("ضوء عمود إنارة ومصباح"), /LIGHT_VECTOR_LOCK:.*upper-left/);
  assert.match(detectLightVectorLock("top-right daylight"), /LIGHT_VECTOR_LOCK:.*upper-right/);
  assert.equal(detectLightVectorLock("غرفة هادئة"), "");

  assert.equal(detectColorScriptCue("flashback memory"), "color_script: warm amber memory grade");
  assert.equal(detectColorScriptCue("صدمة وخطر"), "color_script: high-tension crimson accent mood");
  assert.equal(detectColorScriptCue("مطر وضباب"), "color_script: cool slate rain atmosphere");
  assert.equal(detectColorScriptCue("نهار عادي"), "");
});

test("Stage 5: client artDirectionEngine computes Color Script, Light Vector clause, and 700px Scroll-Fold report", () => {
  const scene: ChapterScenePlan = {
    id: "sc-1",
    title: "مواجهة تحت المطر",
    locationName: "البوابة الخلفية",
    timeOfDay: "ليل ممطر",
    charactersInScene: [],
    conflict: "حوار متوتر تحت عمود إنارة",
    outcomeShift: "تصاعد التوتر",
    panelBudget: 2,
    timelineMode: "present",
  };
  const cs = inferSceneColorScriptLocal(scene);
  assert.equal(cs.lutTone, COLOR_SCRIPT_PRESETS["rain-slate"].lutTone);

  const lv = inferSceneLightVectorLocal(scene);
  assert.equal(lv.direction, "top-left");
  assert.match(buildLightVectorPromptClause(lv, { preserveEnvPalette: true }), /LIGHT_VECTOR_LOCK:/);

  const chapter: ChapterEntry = {
    id: "ch-test-fold",
    number: 1,
    title: "اختبار الطية",
    arcName: "الأول",
    status: "drafting",
    activeRevisionId: "rev-1",
    revisions: [],
    continuityIssues: [],
    latestSnapshot: null,
    editedAfterCanon: false,
    plan: {
      version: 1,
      objective: "اختبار",
      arcFunction: "تمهيد",
      closingHook: "",
      allowedReveals: [],
      continuityRequirements: [],
      scenes: [scene],
      approvalStatus: "pending",
      updatedAt: "2026-12-30T00:00:00.000Z",
    },
    panels: [
      {
        id: "p1",
        orderIndex: 1,
        sceneIndex: 1,
        shotType: "WS",
        cameraAngle: "eye-level",
        panelFormat: "vertical",
        action: "مشهد تأسيسي للبوابة المطرية",
        characterIds: [],
        propNames: [],
        bubbles: [],
        approvalStatus: "draft",
        imageUrl: null,
        adapterUsed: "test",
        seed: 1,
        negativePromptExtra: "",
      } as any,
      {
        id: "p2",
        orderIndex: 2,
        sceneIndex: 1,
        shotType: "CU",
        cameraAngle: "low-angle",
        panelFormat: "wide",
        action: "لقطة قريبة على اليد تمسك الملف",
        characterIds: [],
        propNames: [],
        bubbles: [],
        approvalStatus: "draft",
        imageUrl: null,
        adapterUsed: "test",
        seed: 2,
        negativePromptExtra: "",
      } as any,
    ],
  };

  const report = analyzeScrollFoldAndRhythm(chapter);
  assert.ok(report.totalEstimatedHeightPx > 700);
  assert.ok(report.estimatedFolds >= 1);
  assert.ok(report.score >= 0 && report.score <= 100);
});
