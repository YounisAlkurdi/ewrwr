import test from "node:test";
import assert from "node:assert/strict";
import {
  canAttemptSelfHealForError,
  classifyPropGrasp,
  computeArabicVisualSimilarity,
  evaluateNodeWarningGate,
  findReusablePropCard,
  findReusableSubLandmark,
  inferDynamicPanelBackgroundExtras,
  resolvePropEnglishCue,
} from "./workflowAutoHeal";

test("resolvePropEnglishCue classifies lamps cleanly and never confuses them with knives/swords", () => {
  const lamp = resolvePropEnglishCue({ name: "مصباح" });
  assert.equal(lamp.matchedGlossary, true);
  assert.equal(lamp.needsAiTranslation, false);
  assert.match(lamp.cueEn, /lamp/i);
  assert.match(lamp.cueEn, /NOT a weapon or blade/i);
  assert.equal(lamp.inferredGrasp, "palm-cradle");

  const flashlight = resolvePropEnglishCue({ name: "مصباح يدوي" });
  assert.match(flashlight.cueEn, /flashlight/i);
  assert.equal(flashlight.inferredGrasp, "palm-cradle");

  const unknownNovelProp = resolvePropEnglishCue({ name: "تميمة كهرمان عتيقة" });
  assert.equal(unknownNovelProp.needsAiTranslation, true);
  assert.equal(classifyPropGrasp("مصباح مكتبي"), "palm-cradle");
  assert.equal(classifyPropGrasp("سيف حديدي"), "power-grip");
});

test("computeArabicVisualSimilarity reuses >=70% matching sub-landmarks and prop cards", () => {
  const highSim = computeArabicVisualSimilarity("الممر الغربي للمحطة", "ممر المحطة");
  assert.ok(highSim >= 0.7, `Expected >= 0.70, got ${highSim}`);

  const distinctSim = computeArabicVisualSimilarity("غرفة المولد السفلي", "رصيف القطار الشمالي");
  assert.ok(distinctSim < 0.7, `Expected < 0.70, got ${distinctSim}`);

  const subHit = findReusableSubLandmark("الممر الغربي للمحطة", [
    {
      id: "sub-1",
      name: "ممر المحطة",
      descriptionAr: "ممر حجري",
      referenceUrl: "/api/media/sub1.jpg",
      parentEnvironmentId: "env-1",
    },
  ]);
  assert.ok(subHit);
  assert.equal(subHit?.match.id, "sub-1");

  const propHit = findReusablePropCard("مصباح يدوي نحاسي", [
    {
      id: "pr-1",
      name: "مصباح يدوي",
      canonicalDescAr: "مصباح يدوي معدني",
      canonicalDescEn: "metal flashlight",
      defaultGrasp: "palm-cradle",
      heroImageUrl: "/api/media/lamp.jpg",
    },
  ]);
  assert.ok(propHit);
  assert.equal(propHit?.match.id, "pr-1");
});

test("inferDynamicPanelBackgroundExtras adapts dynamically per scene while honoring overrides", () => {
  // Explicit panel override always wins
  assert.equal(
    inferDynamicPanelBackgroundExtras(
      { backgroundExtras: "none", action: "يمشي في سوق مزدحم بالباعة" },
      { name: "السوق", defaultExtras: "busy-street-market" },
    ),
    "none",
  );

  // Inherited non-none environment setting always wins
  assert.equal(
    inferDynamicPanelBackgroundExtras(
      { backgroundExtras: undefined, action: "لقطة قريبة" },
      { name: "السوق", defaultExtras: "busy-street-market" },
    ),
    "busy-street-market",
  );

  // When env defaultExtras is none/undefined, scene cues infer appropriate crowd dynamically
  assert.equal(
    inferDynamicPanelBackgroundExtras(
      { backgroundExtras: undefined, action: "تجلس في مقهى مزدحم وتراقب الشارع" },
      { name: "المقهى", defaultExtras: "none" },
    ),
    "tavern-guild-patrons",
  );

  // Abandoned / locked places stay strictly isolated
  assert.equal(
    inferDynamicPanelBackgroundExtras(
      { backgroundExtras: undefined, action: "يتفحص الرصيف المظلم وحده" },
      { name: "محطة قطار مهجورة ومغلقة", defaultExtras: "none" },
    ),
    "none",
  );
});

test("evaluateNodeWarningGate prevents blind downstream continuation on critical warnings and schedules self-heal", () => {
  // Vision QC with review items triggers self-heal on first pass, then blocks if still failing
  const qcFirst = evaluateNodeWarningGate("vision_qc_gate", { inspectedCount: 4, reviewCount: 2 }, false);
  assert.equal(qcFirst.canAttemptSelfHeal, true);
  assert.equal(qcFirst.shouldBlockDownstream, false);

  const qcSecond = evaluateNodeWarningGate("vision_qc_gate", { inspectedCount: 4, reviewCount: 1 }, true);
  assert.equal(qcSecond.canAttemptSelfHeal, false);
  assert.equal(qcSecond.shouldBlockDownstream, true);

  // Bridge with 0 completed images blocks bubble compositor / export
  const bridgeEmpty = evaluateNodeWarningGate("gemini_web_bridge", { completedCount: 0, disconnectedBail: true }, false);
  assert.equal(bridgeEmpty.shouldBlockDownstream, true);
  assert.equal(bridgeEmpty.canAttemptSelfHeal, false);

  // Non-critical advisory nodes (e.g. rag_fusion) can safely proceed
  const ragWarn = evaluateNodeWarningGate("rag_fusion", { skipped: true }, false);
  assert.equal(ragWarn.shouldBlockDownstream, false);

  // Quota/Abort errors never auto-retry
  assert.equal(canAttemptSelfHealForError({ creditExhausted: true, message: "quota" }), false);
  assert.equal(canAttemptSelfHealForError({ name: "AbortError", message: "aborted" }), false);
  assert.equal(canAttemptSelfHealForError({ status: 502, message: "Bad Gateway" }), true);
});
