import assert from "node:assert/strict";
import test from "node:test";
import type { ChapterEntry, StoryboardPanel } from "../types/studio";
import { suggestBubblePresetForContext } from "./manhwaBubbleLibrary";
import { buildMediaExportPlan, buildSrtFromPlan } from "./mediaExportPack";
import { compilePanelPrompt } from "./promptCompiler";
import { createSeedProject } from "../data/seedProject";

test("realistic detective phone dialogue does NOT force blue glass-hud preset", () => {
  const preset = suggestBubblePresetForContext({
    kind: "speech",
    text: "وصلتني رسالة على هاتفي من رقم مجهول بخصوص الكاميرا",
    genre: "تحقيق بوليسي نوير واقعي",
  });
  assert.notEqual(preset.id, "glass-hud");
  assert.equal(preset.id, "classic-oval");

  const systemPreset = suggestBubblePresetForContext({
    kind: "narration",
    text: "[نظام] تم فتح مهمة جديدة في الطابق السفلي",
    genre: "أكشن فانتازيا نظام",
  });
  assert.equal(systemPreset.id, "glass-hud");
});

test("mediaExportPack filters internal director notes, preserves webp ext, and deduplicates consecutive SRT lines", () => {
  const panel = {
    id: "p-export-1",
    orderIndex: 1,
    sceneIndex: 1,
    shotType: "medium",
    cameraAngle: "eye-level",
    lighting: "night",
    colorMood: "cool",
    characterIds: [],
    environmentId: "env-1",
    action: "يتوقف المحقق أمام البوابة المقفلة",
    priorState: "",
    resultingState: "تصعيد إيقاع الفصل مع ثبات الجغرافيا والحواجز الفيزيائية",
    imageUrl: "/api/media/abc123.webp",
    panelFormat: "vertical",
    gutterAfter: "normal",
    bubbles: [
      {
        id: "b1",
        kind: "speech",
        speaker: "طارق",
        text: "الباب مقفل بالسلسلة.",
        xPercent: 20,
        yPercent: 20,
        widthPercent: 45,
        tail: "left",
      },
    ],
  } as unknown as StoryboardPanel;
  const chapter = {
    id: "ch-test",
    number: 0,
    title: "البوابة",
    panels: [panel],
  } as unknown as ChapterEntry;

  const plan = buildMediaExportPlan(chapter, "youtube", true);
  assert.ok(plan.beats[0].sourceFile.endsWith(".webp"), "Should preserve real .webp extension");
  const srt = buildSrtFromPlan(plan);
  assert.ok(!srt.includes("تصعيد إيقاع الفصل مع ثبات الجغرافيا"), "Internal director note must not leak into SRT");
  const lines = srt.split("\n").filter((l) => l.includes("الباب مقفل بالسلسلة"));
  assert.equal(lines.length, 1, "Consecutive identical SRT lines should merge into one entry");
});

test("promptCompiler adds BARRIER_STATE_LOCK for locked/chained doors and EXCLUDE_CAST for absent characters", () => {
  const project = createSeedProject();
  assert.ok(project.characters.length >= 2);
  const presentChar = project.characters[0];
  const absentChar = project.characters[1];
  const ch = project.chapters[0];
  const panel: StoryboardPanel = {
    ...ch.panels[0],
    characterIds: [presentChar.id],
    action: "يقف أمام البوابة الحديدية المقفلة بسلسلة وقفل ثقيل",
    englishVisualPrompt: "stands before the locked chained iron gate with heavy padlock",
    handAndPropAction: "",
    poseDirective: "",
  };
  const compiled = compilePanelPrompt(project, panel, ch);
  assert.match(compiled.compactImagePrompt, /BARRIER_STATE_LOCK/);
  assert.match(compiled.negativePrompt, /open gate/i);
  assert.match(compiled.negativePrompt, /EXCLUDE_CAST:/);
  assert.ok(!compiled.negativePrompt.includes(`EXCLUDE_CAST: ${presentChar.canonicalName}`));
  assert.ok(absentChar.canonicalName.length > 0);
});
