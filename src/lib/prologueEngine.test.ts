import test from "node:test";
import assert from "node:assert/strict";
import { createSeedProject } from "../data/seedProject";
import {
  buildPrologueChapterEntry,
  buildProloguePromptDirective,
  classifyPrologueArchetype,
  formatChapterLabel,
  getPrologueArchetypeSpec,
  isPrologueChapter,
  sortChaptersChronologically,
} from "./prologueEngine";
import crypto from "node:crypto";
import { resolveChapterArcContext } from "./arcChapterCausality";
import { STARTER_CRAFT_MATERIALS } from "./ragStarterCorpus";
import {
  bm25ScoreChunks,
  chunkTextByHeadings,
  detectRequiredCollectionsForScene,
} from "./ragCollections";
import {
  appendMissingStarterCraftWorks,
  deleteWorksCorpusArtifactsBatch,
  ensureMissingStarterCraftWorksOnDisk,
  storeAndIndexTextWork,
} from "../../server/ragEngine";
import { isPendingBlockedWork, sanitizeAndUpgradeKnowledgeLibrary } from "./knowledgeRag";
import { mergeProjectRecords } from "./projectMerge";

test("classifyPrologueArchetype tailors prologue style to each work's genre", () => {
  const seed = createSeedProject();
  assert.equal(classifyPrologueArchetype(seed), "dark-fantasy-action");

  assert.equal(
    classifyPrologueArchetype({
      ...seed,
      narrativeToneMode: "auto",
      format: "مانهوا تحقيق وغموض",
      discovery: { ...seed.discovery, primaryGenre: "تحقيق وغموض", tone: "مشوّق" },
      synopsis: { ...seed.synopsis, logline: "محقق يتابع سلسلة اختفاءات غامضة في محطة القطار" },
    }),
    "mystery-investigation",
  );

  assert.equal(
    classifyPrologueArchetype({
      ...seed,
      narrativeToneMode: "auto",
      format: "كوميدي / حياة يومية",
      discovery: { ...seed.discovery, primaryGenre: "كوميدي وحياة يومية", tone: "مرح" },
      synopsis: { ...seed.synopsis, logline: "مواقف ساخرة لطالب جامعي" },
    }),
    "comedy-slice-of-life",
  );

  assert.equal(
    classifyPrologueArchetype({
      ...seed,
      narrativeToneMode: "auto",
      format: "خيال علمي ونظام",
      discovery: { ...seed.discovery, primaryGenre: "خيال علمي ونظام", tone: "مشدود" },
    }),
    "scifi-system",
  );
});

test("buildPrologueChapterEntry creates concise 8-12 panel Chapter 0 handing off to Chapter 1", () => {
  const seed = createSeedProject();
  const prologue = buildPrologueChapterEntry(seed);

  assert.equal(prologue.number, 0);
  assert.equal(prologue.isPrologue, true);
  assert.equal(isPrologueChapter(prologue), true);
  assert.equal(formatChapterLabel(prologue), "الفصل 0 (تمهيد)");
  assert.equal(formatChapterLabel(prologue, { compact: true }), "الفصل 0 · تمهيد");
  assert.equal(prologue.plan.scenes.length, 3);

  const budgetSum = prologue.plan.scenes.reduce((s, sc) => s + (sc.panelBudget || 0), 0);
  assert.ok(budgetSum >= 8 && budgetSum <= 12, `Expected prologue budget 8..12, got ${budgetSum}`);

  const ch1 = seed.chapters.find((c) => c.number === 1);
  assert.ok(ch1, "Seed project must have Chapter 1");
  assert.ok(
    prologue.plan.closingHook.includes(ch1.title),
    "Prologue closing hook should link directly into Chapter 1",
  );

  const ordered = sortChaptersChronologically([...seed.chapters, prologue]);
  assert.equal(ordered[0].number, 0, "Chapter 0 must sort ahead of Chapter 1");
  assert.equal(ordered[1].number, 1);

  const withPrologue = { ...seed, chapters: ordered };
  const ch1Ctx = resolveChapterArcContext(withPrologue, ch1);
  assert.equal(
    ch1Ctx.prevChapterLastClockTime,
    prologue.plan.scenes[prologue.plan.scenes.length - 1].clockTime,
    "Chapter 1 context should inherit Chapter 0's closing clock time",
  );
});

test("buildProloguePromptDirective emits concise Arabic show-don't-tell rules without spoilers", () => {
  const directive = buildProloguePromptDirective({
    projectTitle: "تحقيق الساعة الصفرية",
    genre: "تحقيق وغموض",
    ch1Title: "المحطة الفارغة",
    targetPanelCount: 10,
  });
  assert.ok(directive.includes("الفصل 0"));
  assert.ok(directive.includes("10 لوحات"));
  assert.ok(directive.includes("المحطة الفارغة"));
  assert.ok(directive.includes("Show, Don't Tell"));
  assert.ok(directive.includes("محرّك التشويق النفسي والانغماس للقارئ"));
  assert.ok(
    directive.includes(getPrologueArchetypeSpec("mystery-investigation").psychologyPacingAr),
  );
  assert.ok(directive.includes("فجوة معرفية للفضول"));
  assert.ok(directive.includes("تصعيد توتر تدريجي"));
  assert.ok(directive.includes("تباين عاطفي"));
  assert.ok(directive.includes("لغة جسد وتردد قبل القرار"));
});

test("STARTER_CRAFT_MATERIALS includes psychological suspense and behavior/question guides", () => {
  const psychGuide = STARTER_CRAFT_MATERIALS.find(
    (m) => m.id === "rag-story-psychology-suspense",
  );
  assert.ok(psychGuide, "Expected rag-story-psychology-suspense in STARTER_CRAFT_MATERIALS");
  assert.equal(psychGuide.collection, "story");
  assert.ok(psychGuide.fullText.includes("الفجوة المعرفية للفضول"));
  assert.ok(psychGuide.fullText.includes("التصعيد التدريجي للتوتر"));
  assert.ok(psychGuide.fullText.includes("التباين العاطفي"));
  assert.ok(psychGuide.fullText.includes("لغة الجسد والتردد المجهري"));

  const behaviorGuide = STARTER_CRAFT_MATERIALS.find(
    (m) => m.id === "rag-story-psychology-behavior",
  );
  assert.ok(behaviorGuide, "Expected rag-story-psychology-behavior in STARTER_CRAFT_MATERIALS");
  assert.equal(behaviorGuide.collection, "story");
  assert.ok(behaviorGuide.fullText.includes("هندسة السؤال المفتوح"));
  assert.ok(behaviorGuide.fullText.includes("الدوافع الخفية"));
  assert.ok(behaviorGuide.fullText.includes("تناقض السلوك واللغة الجسدية"));

  const allStoryChunks = [psychGuide, behaviorGuide].flatMap((spec) =>
    chunkTextByHeadings(spec.fullText, {
      workId: spec.id,
      collection: spec.collection,
      sourceTitle: spec.title,
      sha256: crypto.createHash("sha256").update(Buffer.from(spec.fullText, "utf-8")).digest("hex"),
    }),
  );
  assert.ok(allStoryChunks.length >= 2);
  const hits = bm25ScoreChunks("سؤال مفتوح سلوك لغة الجسد دوافع فضول نفسي", allStoryChunks, 4);
  assert.ok(hits.length >= 2, "Expected BM25 to retrieve both psychology & behavior chunks");

  const cols = detectRequiredCollectionsForScene({
    sceneText: "تردد الشخصية وسلوكها المتناقض أثناء سؤال حساس",
  });
  assert.ok(cols.includes("story"));

  const transitGuide = STARTER_CRAFT_MATERIALS.find(
    (m) => m.id === "rag-story-transit-and-work",
  );
  assert.ok(transitGuide, "Expected rag-story-transit-and-work in STARTER_CRAFT_MATERIALS");
  assert.equal(transitGuide.collection, "story");
  const transitChunks = chunkTextByHeadings(transitGuide.fullText, {
    workId: transitGuide.id,
    collection: transitGuide.collection,
    sourceTitle: transitGuide.title,
    sha256: crypto.createHash("sha256").update(Buffer.from(transitGuide.fullText, "utf-8")).digest("hex"),
  });
  assert.ok(transitChunks.length >= 2, "Expected transit guide to split into >= 2 chunks");
  const transitHits = bm25ScoreChunks("سيارة قيادة سائق راكب ازدحام انتقال عمل جديد", transitChunks, 3);
  assert.ok(transitHits.length >= 1, "Expected BM25 to retrieve transit guide chunks");
  const taxonomyHits = bm25ScoreChunks("المرافقة القسرية النقل العقابي العمل تحت غطاء النقل الصامت", transitChunks, 3);
  assert.ok(taxonomyHits.length >= 1, "Expected BM25 to retrieve taxonomy section chunks");
  const transitCols = detectRequiredCollectionsForScene({
    sceneText: "الشاهد يقود سيارة في ازدحام الطريق قبل الوصول للمكتب",
  });
  assert.ok(transitCols.includes("story"));

  const silenceGuide = STARTER_CRAFT_MATERIALS.find(
    (m) => m.id === "rag-story-silence-and-time-pressure",
  );
  assert.ok(silenceGuide, "Expected rag-story-silence-and-time-pressure");
  assert.equal(silenceGuide.collection, "story");
  const silenceChunks = chunkTextByHeadings(silenceGuide.fullText, {
    workId: silenceGuide.id,
    collection: silenceGuide.collection,
    sourceTitle: silenceGuide.title,
    sha256: crypto.createHash("sha256").update(Buffer.from(silenceGuide.fullText, "utf-8")).digest("hex"),
  });
  assert.ok(silenceChunks.length >= 2);
  assert.ok(bm25ScoreChunks("صمت الترقب مهلة خمس دقائق ضغط زمني", silenceChunks, 3).length >= 1);

  const relGuide = STARTER_CRAFT_MATERIALS.find(
    (m) => m.id === "rag-story-emotional-relationship-shift",
  );
  assert.ok(relGuide, "Expected rag-story-emotional-relationship-shift");
  assert.equal(relGuide.collection, "story");
  const relChunks = chunkTextByHeadings(relGuide.fullText, {
    workId: relGuide.id,
    collection: relGuide.collection,
    sourceTitle: relGuide.title,
    sha256: crypto.createHash("sha256").update(Buffer.from(relGuide.fullText, "utf-8")).digest("hex"),
  });
  assert.ok(relChunks.length >= 2);
  assert.ok(bm25ScoreChunks("الحذر التحالف الفتور التبعية الندّية تغيّر العلاقة", relChunks, 3).length >= 1);

  assert.ok(detectRequiredCollectionsForScene({ sceneText: "انتظار نتيجة في غرفة مغلقة قبل انتهاء المهلة" }).includes("story"));
  assert.ok(detectRequiredCollectionsForScene({ sceneText: "تحوّل علاقة الصداقة إلى فتور بارد ثم ندّية" }).includes("story"));

  for (const [id, query] of [
    ["rag-story-long-term-mysteries", "الأسرار المؤجلة قرينة توقيت الكشف إعادة تفسير الماضي"],
    ["rag-story-climax-and-arc-endings", "المواجهة الحاسمة نهاية القوس الدرامي الثمن الجسدي"],
    ["rag-story-worldbuilding-lived-in", "بناء العالم تصريح ختم بيروقراطية الفجوة الطبقية"],
  ] as const) {
    const g = STARTER_CRAFT_MATERIALS.find((m) => m.id === id);
    assert.ok(g, `Expected ${id}`);
    assert.equal(g.collection, "story");
    const chunks = chunkTextByHeadings(g.fullText, {
      workId: g.id,
      collection: g.collection,
      sourceTitle: g.title,
      sha256: crypto.createHash("sha256").update(Buffer.from(g.fullText, "utf-8")).digest("hex"),
    });
    assert.ok(chunks.length >= 2, `Expected >= 2 chunks for ${id}`);
    assert.ok(bm25ScoreChunks(query, chunks, 3).length >= 1, `Expected BM25 hit for ${id}`);
  }
  assert.ok(detectRequiredCollectionsForScene({ sceneText: "تصريح مختوم وبيروقراطية في منطقة جديدة" }).includes("story"));
  assert.ok(detectRequiredCollectionsForScene({ sceneText: "ذروة المواجهة ونهاية قوس درامي" }).includes("story"));
  assert.equal(cols.includes("drawing"), false);
  assert.equal(cols.includes("color_light"), false);
});

test("ensureMissingStarterCraftWorksOnDisk and appendMissingStarterCraftWorks add missing works strictly as pending", async () => {
  await ensureMissingStarterCraftWorksOnDisk();
  const seed = createSeedProject();
  const initialWithoutPsych = seed.knowledgeLibrary.filter(
    (w) =>
      w.id !== "rag-story-psychology-suspense" &&
      w.id !== "rag-story-psychology-behavior" &&
      w.id !== "rag-story-immersion-pacing" &&
      w.id !== "rag-story-revenge-morality" &&
      w.id !== "rag-story-dramatic-laughter" &&
      w.id !== "rag-story-falseness-masks" &&
      w.id !== "rag-story-honesty-transparency",
  );
  const merged = appendMissingStarterCraftWorks(initialWithoutPsych);
  assert.ok(merged.addedCount >= 7);
  const suspense = merged.library.find((w) => w.id === "rag-story-psychology-suspense");
  const behavior = merged.library.find((w) => w.id === "rag-story-psychology-behavior");
  const immersion = merged.library.find((w) => w.id === "rag-story-immersion-pacing");
  const revenge = merged.library.find((w) => w.id === "rag-story-revenge-morality");
  const laughter = merged.library.find((w) => w.id === "rag-story-dramatic-laughter");
  const falseness = merged.library.find((w) => w.id === "rag-story-falseness-masks");
  const honesty = merged.library.find((w) => w.id === "rag-story-honesty-transparency");
  assert.ok(suspense && behavior && immersion && revenge && laughter && falseness && honesty);
  assert.equal(suspense.rightsStatus, "pending");
  assert.equal(behavior.rightsStatus, "pending");
  assert.equal(immersion.rightsStatus, "pending");
  assert.equal(revenge.rightsStatus, "pending");
  assert.equal(laughter.rightsStatus, "pending");
  assert.equal(falseness.rightsStatus, "pending");
  assert.equal(honesty.rightsStatus, "pending");
  assert.equal(suspense.permissions.retrieveInGeneration, false);
  assert.equal(behavior.permissions.retrieveInGeneration, false);
  assert.equal(immersion.permissions.retrieveInGeneration, false);
  assert.equal(revenge.permissions.retrieveInGeneration, false);
  assert.equal(laughter.permissions.retrieveInGeneration, false);
  assert.equal(falseness.permissions.retrieveInGeneration, false);
  assert.equal(honesty.permissions.retrieveInGeneration, false);

  const withoutDismissed = appendMissingStarterCraftWorks(
    initialWithoutPsych,
    undefined,
    ["rag-story-psychology-behavior"],
  );
  assert.equal(
    withoutDismissed.library.some((w) => w.id === "rag-story-psychology-behavior"),
    false,
    "Dismissed starter ID should remain deleted across appendMissingStarterCraftWorks",
  );
});

test("isPendingBlockedWork and deletedKnowledgeWorkIds keep deleted pending RAG items permanently removed", async () => {
  const seed = createSeedProject();
  const samplePending = seed.knowledgeLibrary.find((w) => w.rightsStatus === "pending");
  assert.ok(samplePending, "Expected at least one pending work in seed project");
  assert.equal(isPendingBlockedWork(samplePending), true);
  assert.equal(
    isPendingBlockedWork({ ...samplePending, rightsStatus: "rejected" }),
    false,
  );
  assert.equal(
    isPendingBlockedWork({ ...samplePending, rightsStatus: "revoked", revokedAt: "2026-01-01" }),
    false,
  );

  const sanitized = sanitizeAndUpgradeKnowledgeLibrary(seed.knowledgeLibrary, [samplePending.id]);
  assert.equal(
    sanitized.some((w) => w.id === samplePending.id),
    false,
    "sanitizeAndUpgradeKnowledgeLibrary must not re-add canonical works present in deletedKnowledgeWorkIds",
  );

  const merged = mergeProjectRecords(
    {
      ...seed,
      knowledgeLibrary: sanitized,
      deletedKnowledgeWorkIds: [samplePending.id],
    },
    seed,
    { includeMissingEntitiesFromOther: true },
  );
  assert.equal(
    merged.project.knowledgeLibrary.some((w) => w.id === samplePending.id),
    false,
    "mergeProjectRecords must respect deletedKnowledgeWorkIds tombstone",
  );

  const tempWorkId = `tmp-rag-bulk-del-${Date.now()}`;
  const stored = await storeAndIndexTextWork({
    workId: tempWorkId,
    collection: "story",
    sourceTitle: "مادة مؤقتة للاختبار",
    textContent: "فقرة اختبار للحذف الكامل ".repeat(30),
  });
  assert.ok(stored.chunks.length >= 1);
  const delOut = deleteWorksCorpusArtifactsBatch([{ id: tempWorkId, filePath: stored.filePath }]);
  assert.equal(delOut.deletedFiles, 1);
  assert.equal(delOut.purgedChunks, stored.chunks.length);
});
