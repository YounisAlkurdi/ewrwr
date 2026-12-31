import assert from "node:assert/strict";
import test from "node:test";
import { getBubblePresetById } from "./manhwaBubbleLibrary";
import {
  buildMultiChapterSrt,
  buildMultiChapterYouTubePlan,
  buildYouTubeChaptersTimestamps,
  formatYouTubeTimestamp,
  groupChaptersIntoBundles,
} from "./mediaExportPack";
import {
  CHAPTER_LENGTH_TIERS,
  derivePanelDirectionDefaults,
  getChapterLengthTier,
} from "./smartChapterDirector";
import type { ChapterEntry, StoryboardPanel } from "../types/studio";

function makePanel(id: string, orderIndex: number, overrides: Partial<StoryboardPanel> = {}): StoryboardPanel {
  return {
    id,
    sceneIndex: 1,
    orderIndex,
    shotType: "medium",
    cameraAngle: "eye-level",
    blockingAxis: "left-to-right",
    action: "وقفة هادئة في الممر",
    priorState: "بداية المشهد",
    resultingState: "نهاية المشهد",
    characterIds: [],
    environmentId: "env-main",
    lighting: "إضاءة نهارية بيضاء",
    colorMood: "bright daylight",
    outfitNotes: "",
    exclusions: "",
    englishVisualPrompt: "",
    imageUrl: null,
    seed: 1000 + orderIndex,
    modelUsed: "test",
    workflowVersion: "1.0",
    approvalStatus: "approved",
    bubbles: [
      {
        id: `b-${id}`,
        kind: "speech",
        speaker: "وي هي",
        text: `حوار اللوحة ${orderIndex}`,
        xPercent: 20,
        yPercent: 20,
        widthPercent: 45,
        tail: "right",
        fontSize: "md",
        showSpeaker: false,
      },
    ],
    ...overrides,
  };
}

function makeChapter(num: number, panelCount = 2): ChapterEntry {
  return {
    id: `ch-${num}`,
    number: num,
    title: `فصل ${num}`,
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
    panels: Array.from({ length: panelCount }, (_, i) => makePanel(`p-${num}-${i + 1}`, i + 1)),
    continuityIssues: [],
    latestSnapshot: null,
    editedAfterCanon: false,
  };
}

test("groupChaptersIntoBundles groups 7 chapters into bundles of 5 and 2", () => {
  const chapters = [7, 2, 5, 1, 6, 3, 4].map((n) => makeChapter(n, 1));
  const bundles = groupChaptersIntoBundles(chapters, 5);
  assert.equal(bundles.length, 2);
  assert.equal(bundles[0].rangeLabel, "1-5");
  assert.deepEqual(bundles[0].chapters.map((c) => c.number), [1, 2, 3, 4, 5]);
  assert.equal(bundles[1].rangeLabel, "6-7");
  assert.deepEqual(bundles[1].chapters.map((c) => c.number), [6, 7]);
});

test("buildMultiChapterYouTubePlan calculates cumulative timestamps, title cards, and SRT", () => {
  const chapters = [1, 2, 3].map((n) => makeChapter(n, 2));
  const plan = buildMultiChapterYouTubePlan(chapters, true, 3.5);

  assert.equal(plan.totalChapters, 3);
  assert.equal(plan.totalPanels, 6);
  assert.equal(plan.chapterStarts.length, 3);
  assert.equal(plan.chapterStarts[0].startSec, 0);
  assert.ok(plan.chapterStarts[1].startSec > 3.5);
  assert.ok(plan.chapterStarts[2].startSec > plan.chapterStarts[1].startSec);

  const cards = plan.entries.filter((e) => e.kind === "chapter-card");
  assert.equal(cards.length, 3);
  assert.equal(cards[0].outputFile, "youtube-frames/ch01_00_title.jpg");

  const timestamps = buildYouTubeChaptersTimestamps(plan);
  assert.match(timestamps, /^00:00 الفصل 1: فصل 1/m);
  assert.match(timestamps, /الفصل 2: فصل 2/m);
  assert.match(timestamps, /الفصل 3: فصل 3/m);

  assert.equal(formatYouTubeTimestamp(0), "00:00");
  assert.equal(formatYouTubeTimestamp(65), "01:05");
  assert.equal(formatYouTubeTimestamp(3661), "1:01:01");

  const srt = buildMultiChapterSrt(plan);
  assert.match(srt, /00:00:00,000 --> 00:00:03,500/);
  assert.match(srt, /الفصل 1: فصل 1/);
});

test("getChapterLengthTier maps authentic manhwa panel counts to the right tiers", () => {
  assert.equal(CHAPTER_LENGTH_TIERS.length, 4);
  assert.equal(getChapterLengthTier(13).id, "quick");
  assert.equal(getChapterLengthTier(24).id, "quick");
  assert.equal(getChapterLengthTier(30).id, "standard");
  assert.equal(getChapterLengthTier(36).id, "standard");
  assert.equal(getChapterLengthTier(42).id, "natural");
  assert.equal(getChapterLengthTier(60).id, "studio");
});

test("char-nameplate bubble preset is sharp flat white rectangular with no tail", () => {
  const preset = getBubblePresetById("char-nameplate");
  assert.ok(preset);
  assert.equal(preset.id, "char-nameplate");
  assert.equal(preset.defaultKind, "narration");
  assert.equal(preset.defaultTail, "none");
  assert.equal(preset.fill, "#ffffff");
  assert.equal(preset.stroke, "#111827");
});

test("derivePanelDirectionDefaults selects stepped-dark-white on light-to-dark scene-to-scene cut", () => {
  const lightPrev = makePanel("p1", 1, {
    environmentId: "env-day-hall",
    lighting: "إضاءة نهارية بيضاء ساطعة",
    colorMood: "bright white clean daylight",
  });
  const darkNext = makePanel("p2", 2, {
    environmentId: "env-night-alley",
    lighting: "إضاءة ليلية مظلمة مع ظلال كثيفة",
    colorMood: "dark noir shadow tension",
    action: "انتقال إلى مشهد جديد مظلم — القاعة الخلفية",
  });

  const dir = derivePanelDirectionDefaults(darkNext, lightPrev);
  assert.equal(dir.transitionType, "scene-to-scene");
  assert.equal(dir.gutterTheme, "stepped-dark-white");
});
