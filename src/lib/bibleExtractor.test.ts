import assert from "node:assert/strict";
import test from "node:test";
import { createBlankProject } from "../data/seedProject";
import {
  areEnvironmentsSemanticallyDuplicate,
  arePropsSemanticallyDuplicate,
  auditAndCleanStoryPropsAndVfx,
  classifyPropVsVfxCandidate,
  countUnsyncedScriptEntities,
  dedupeEnvironments,
  dedupePropCards,
  dedupeVfxLibrary,
  enrichEnvironmentDetailsLocally,
  extractBibleLocallyFromProject,
  isNonCharacterSpeaker,
  isNonEnvironmentNoise,
  mergeExtractedBible,
} from "./bibleExtractor";
import {
  compileEnvironmentSheetPrompt,
  resolveEnvironmentThreeAngleDirectives,
} from "./chapterAutoBinder";
import { buildThreePanelSequencePrompt } from "./panelStripPrompt";
import { compilePrecisionPanelPrompt } from "./precisionEngine";
import { compilePanelPrompt } from "./promptCompiler";
import { computeProjectDiff } from "./studioDiff";

test("extractBibleLocallyFromProject extracts characters, environments, outfits & worldFacts from synopsis, outline, and seasonArcs even with empty chapters", () => {
  const project = createBlankProject("تحقيق الساعة الصفرية");
  project.synopsis = {
    ...project.synopsis,
    logline:
      "عندما يختفي شهود قضية حريق قديم كل منتصف ليل داخل محطة الميناء القديم المهجورة، يتسلل المحقق الشاب طارق المنصور والصحفية ليلى الحسن لتفكيك خدعة الساعة الصفرية.",
    premise:
      "يعود المحاسب يوسف وندى للظهور في سجلات المحطة القديمة بينما يراقب المنسق الميداني مازن الدرويش التحرك.",
    endingNote: "تبرئة عامل التحويل المتقاعد سعد العتيبي واعتقال المنسق الميداني مازن الدرويش.",
  };
  project.outline = [
    {
      id: "b1",
      stageLabel: "المرحلة 1",
      summary: "في الرصيف الرابع تختفي آثار الشاهد يوسف ويحذر المحقق خالد رشيد من الاقتراب.",
      turningPoint: "الصحفية ليلى الحسن تكشف صورة أرشيفية قديمة.",
      status: "pending",
    },
  ];
  project.seasonArcs = [
    {
      id: "arc-1",
      arcNumber: 1,
      seasonNumber: 1,
      name: "لغز الرصيف الرابع",
      chapterRange: [1, 12],
      scientificOrWorldRule:
        "قاعدة التحقيق العادل والتوقيت الحقيقي: الساعة متقدمة 11 دقيقة ولا وجود لظواهر خارقة.",
      majorEvents: [
        "اختفاء الشاهد يوسف داخل محطة الميناء القديم.",
        "استجواب عامل التحويل المتقاعد سعد العتيبي في حجرة المرآب.",
      ],
      transitionFromPrev: "بداية الموسم",
      transitionToNext: "الموسم الثاني",
      climaxAndHook: "ضبط الساعة الحقيقية عند 23:49",
      locked: true,
      chapters: [
        {
          id: "cb-1",
          chapterNumber: 1,
          title: "ست دقائق قبل الاختفاء",
          plotBeat:
            "يتجه طارق المنصور إلى البوابة الرابعة بينما تصل أمينة الأرشيف ندى برسالة عاجلة، ويقابلان عامل التحويل المتقاعد ذو الندبة ويعيد ضبط الساعة.",
          worldRuleApplied: "الزرع البصري للأثر المادي قبل كشفه بثلاثة فصول.",
          transitionIn: "افتتاح",
          transitionOut: "يسقط مصباح المحقق خالد رشيد على الرصيف.",
        },
      ],
    },
  ];

  // Unsynced count should immediately detect story-level characters & environments
  const beforeSync = countUnsyncedScriptEntities(project);
  assert.ok(beforeSync.missingCharacters.length >= 4);
  assert.ok(beforeSync.missingEnvironments.length >= 2);

  const payload = extractBibleLocallyFromProject(project);
  const charNames = payload.characters.map((c) => c.canonicalName);
  const envNames = payload.environments.map((e) => e.name);

  assert.ok(charNames.some((n) => n.includes("طارق")));
  assert.ok(charNames.some((n) => n.includes("ليلى")));
  assert.ok(charNames.some((n) => n.includes("سعد")));
  assert.ok(charNames.some((n) => n.includes("خالد")));
  assert.ok(charNames.some((n) => n.includes("مازن")));
  assert.ok(charNames.some((n) => n.includes("ندى")));
  assert.equal(charNames.some((n) => n.includes("ذو الندبة")), false);
  assert.equal(charNames.some((n) => n.includes("ضبط الساعة")), false);
  assert.ok(envNames.some((n) => n.includes("محطة الميناء")));
  assert.ok(envNames.some((n) => n.includes("الرصيف الرابع")));
  assert.ok(envNames.some((n) => n.includes("البوابة الرابعة")));
  assert.ok(payload.worldFacts.some((f) => f.fact.includes("قاعدة التحقيق العادل")));
  assert.equal(payload.outfits.length, payload.characters.length);

  // Merge non-destructively and verify unsynced count clears
  const merged = mergeExtractedBible(project, payload, 1);
  assert.ok(merged.stats.addedCharacters >= 4);
  assert.ok(merged.stats.addedEnvironments >= 2);
  assert.ok(merged.stats.addedFacts >= 1);

  const afterSync = countUnsyncedScriptEntities(merged.project);
  assert.equal(afterSync.missingCharacters.length, 0);
  assert.equal(afterSync.missingEnvironments.length, 0);
});

test("mergeExtractedBible treats knownFromChapter <= 0 as null secret", () => {
  const project = createBlankProject("اختبار المعرفة");
  const { project: next } = mergeExtractedBible(
    project,
    {
      characters: [
        {
          canonicalName: "طارق المنصور",
          role: "البطل",
          knowledgeRules: [
            { secretOrFact: "ساعة المحطة مقدمة 11 دقيقة", knownFromChapter: 0 },
            { secretOrFact: "رسالة يوسف من البوابة الرابعة", knownFromChapter: 1 },
          ],
        },
      ],
      outfits: [],
      environments: [],
      worldFacts: [],
    },
    1,
  );
  assert.equal(next.characters[0]?.knowledgeMatrix[0]?.knownFromChapter, null);
  assert.equal(next.characters[0]?.knowledgeMatrix[1]?.knownFromChapter, 1);
});

test("extractBibleLocallyFromProject & parseComicScript never promote توقيت, صوتي, or لاهث as characters", () => {
  const project = createBlankProject("اختبار تنقية المتحدثين");
  project.chapters[0].revisions = [
    {
      id: "rev-1",
      revisionNumber: 1,
      createdAt: new Date().toISOString(),
      sourceLabel: "test",
      providerRunId: null,
      approvalStatus: "pending",
      note: "",
      recapAfter: "",
      text: [
        "# المشهد 1: الرصيف الرابع",
        "## لوحة 1",
        "توقيت: 23:49 قبل منتصف الليل",
        "صوتي: صفير قطار بعيد وخطوات مسرعة",
        "لاهث: لن نصمد كثيرًا هنا!",
        "طارق (لاهث): افتحوا البوابة حالًا.",
        "ليلى: الساعة متقدمة 11 دقيقة!",
      ].join("\n"),
    },
  ];
  project.chapters[0].activeRevisionId = "rev-1";

  const payload = extractBibleLocallyFromProject(project, project.chapters[0].id);
  const names = payload.characters.map((c) => c.canonicalName);

  assert.equal(names.includes("توقيت"), false);
  assert.equal(names.includes("صوتي"), false);
  assert.equal(names.includes("لاهث"), false);
  assert.ok(names.includes("طارق"));
  assert.ok(names.includes("ليلى"));

  const merged = mergeExtractedBible(
    project,
    {
      characters: [
        { canonicalName: "توقيت" },
        { canonicalName: "صوتي" },
        { canonicalName: "لاهث" },
        { canonicalName: "سعد" },
      ],
      outfits: [],
      environments: [],
      worldFacts: [],
    },
    1,
  );
  const mergedNames = merged.project.characters.map((c) => c.canonicalName);
  assert.equal(mergedNames.includes("توقيت"), false);
  assert.equal(mergedNames.includes("صوتي"), false);
  assert.equal(mergedNames.includes("لاهث"), false);
  assert.ok(mergedNames.includes("سعد"));
});

test("Batch 1: rejects anonymous audio/crowd speaker cues and excludes standard camera shots from unsynced count", () => {
  for (const cue of ["صوت عابر", "صوت مجهول", "صوت بعيد", "نداء بعيد", "حشود", "راوي"]) {
    assert.equal(isNonCharacterSpeaker(cue), true, `expected ${cue} to be rejected`);
  }
  const project = createBlankProject("اختبار الإشعارات");
  project.chapters[0].revisions = [
    {
      id: "rev-cam",
      revisionNumber: 1,
      createdAt: new Date().toISOString(),
      sourceLabel: "test",
      providerRunId: null,
      approvalStatus: "pending",
      note: "",
      recapAfter: "",
      text: [
        "# المشهد 1: الرصيف الرابع",
        "## لوحة 1",
        "لقطة تأسيسية واسعة للمحطة.",
        "صوت عابر: انتبهوا للقطار الأخير!",
        "## لوحة 2",
        "زاوية منخفضة، لقطة متوسطة للبطل.",
      ].join("\n"),
    },
  ];
  project.chapters[0].activeRevisionId = "rev-cam";
  const unsynced = countUnsyncedScriptEntities(project);
  assert.equal(unsynced.missingMotionRules.length, 0);
  assert.equal(unsynced.missingCharacters.includes("صوت عابر"), false);
  assert.equal(unsynced.total, unsynced.missingCharacters.length + unsynced.missingEnvironments.length);
});

test("Batch 1: semantic prop & VFX deduplication collapses synonyms and preserves pinned hero refs", () => {
  assert.equal(
    arePropsSemanticallyDuplicate(
      { name: "مصباح مكتب", canonicalDescAr: "مصباح نحاسي", canonicalDescEn: "brass desk lamp" },
      { name: "مصباح نحاسي قديم", canonicalDescAr: "أباجورة صفراء", canonicalDescEn: "old lamp" },
    ),
    true,
  );
  assert.equal(
    arePropsSemanticallyDuplicate(
      { name: "تذكرة قطار", canonicalDescAr: "تذكرة قديمة", canonicalDescEn: "train ticket" },
      { name: "بطاقة قطار", canonicalDescAr: "بطاقة مثقوبة", canonicalDescEn: "punched pass" },
    ),
    true,
  );
  assert.equal(
    arePropsSemanticallyDuplicate(
      { name: "هاتف قديم", canonicalDescAr: "هاتف مشقوق", canonicalDescEn: "cracked phone" },
      { name: "جوال أسود", canonicalDescAr: "جوال مكسور", canonicalDescEn: "dark mobile" },
    ),
    true,
  );

  const dedupedProps = dedupePropCards([
    {
      id: "p1",
      name: "مصباح مكتب",
      canonicalDescAr: "مصباح",
      canonicalDescEn: "",
      defaultGrasp: "palm-cradle",
    },
    {
      id: "p2",
      name: "فانوس نحاسي",
      canonicalDescAr: "مصباح نحاسي",
      canonicalDescEn: "warm brass desk lamp",
      defaultGrasp: "palm-cradle",
      heroImageUrl: "/assets/lamp.webp",
      pinnedRef: true,
    },
  ]);
  assert.equal(dedupedProps.removedCount, 1);
  assert.equal(dedupedProps.items.length, 1);
  assert.equal(dedupedProps.items[0].id, "p2");

  const dedupedVfx = dedupeVfxLibrary([
    { id: "v1", name: "خطوط مطر درامية", category: "rain", imageUrl: "/a.png", createdAt: "2026-01-01" },
    { id: "v2", name: "خطوط مطر درامية", category: "rain", imageUrl: "/b.png", createdAt: "2026-01-02" },
    { id: "v3", name: "دخان رمادي كثيف", category: "smoke", imageUrl: "/c.png", createdAt: "2026-01-03" },
  ]);
  assert.equal(dedupedVfx.removedCount, 1);
  assert.equal(dedupedVfx.items.length, 2);
});

test("Batch 1: enrichEnvironmentDetailsLocally generates bilingual AR+EN 3-angle descriptions and compileEnvironmentSheetPrompt extracts EN", () => {
  const project = createBlankProject("محطة الضباب");
  const enriched = enrichEnvironmentDetailsLocally(
    {
      id: "env-test",
      name: "محطة الميناء الليلية",
      versionTag: "env-v1.0",
      compassLayout: "",
      landmarks: "بوابة حديدية؛ ساعة دائرية",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
    },
    project,
  );
  assert.ok(enriched.angleDescriptions?.establishing?.includes("EN:"));
  assert.ok(enriched.angleDescriptions?.reverse?.includes("EN:"));
  assert.ok(enriched.angleDescriptions?.depth?.includes("EN:"));

  const compiled = compileEnvironmentSheetPrompt(project, enriched);
  assert.ok(compiled.prompt.includes("Wide establishing shot"));
  assert.ok(!compiled.prompt.includes("LEFT 56% (ESTABLISHING VIEW): لقطة تأسيسية"));
});

test("Batch 1: computeProjectDiff tracks artStyleReferenceUrl changes", () => {
  const base = createBlankProject("اختبار البصمة");
  const updated = { ...base, artStyleReferenceUrl: "data:image/webp;base64,AAAA" };
  const diff = computeProjectDiff([base], [updated]);
  assert.equal(diff.ops.some((p) => p.kind === "project-meta" && "artStyleReferenceUrl" in p.patch), true);
});

test("3-angle camera injection auto-populates ref sheets, smart composer, precision engine, and vertical strips", () => {
  const project = createBlankProject("اختبار الزوايا الثلاث");
  const partialEnv = {
    id: "env-3angle",
    name: "ممر المحطة السري",
    versionTag: "env-v1.0",
    compassLayout: "مدخل غربي ومخرج شرقي",
    landmarks: "أعمدة فولاذية؛ ساعة معلقة متوقفة",
    lightingDefault: "إضاءة ليلية كهرمانية وظلال عميقة",
    weatherAndTime: "منتصف ليل ضبابي",
    materialsAndPalette: "خرسانة وحديد صدئ",
    stateChanges: "",
    referenceUrl: null,
  };
  project.environments = [partialEnv];

  const resolved = resolveEnvironmentThreeAngleDirectives(partialEnv, project);
  assert.ok(resolved.en.establishing.length > 20);
  assert.ok(resolved.en.reverse.includes("reverse") || resolved.en.reverse.includes("180"));
  assert.ok(resolved.en.depth.includes("perspective") || resolved.en.depth.includes("depth"));

  const sheet = compileEnvironmentSheetPrompt(project, partialEnv);
  assert.ok(sheet.prompt.includes("EXACT PER-VIEW SPECIFICATIONS"));
  assert.ok(sheet.prompt.includes("LEFT 56% (ESTABLISHING VIEW):"));
  assert.ok(sheet.prompt.includes("TOP-RIGHT (180° REVERSE VIEW):"));
  assert.ok(sheet.prompt.includes("BOTTOM-RIGHT (DEPTH / CORRIDOR VIEW):"));
  assert.ok(sheet.compactPrompt.includes("TOP-RIGHT=[") && sheet.compactPrompt.includes("BOTTOM-RIGHT=["));

  const panelReverse = {
    id: "pan-rev-1",
    orderIndex: 1,
    sceneIndex: 1,
    shotType: "لقطة متوسطة",
    cameraAngle: "زاوية عكسية خلف الكتف باتجاه المدخل",
    blockingAxis: "من اليمين إلى اليسار",
    action: "يلتفت نحو البوابة الخلفية",
    environmentId: partialEnv.id,
    characterIds: [],
    bubbles: [],
    lighting: "إضاءة ليلية",
    colorMood: "نيلي كهرماني",
    outfitNotes: "",
    exclusions: "",
    englishVisualPrompt: "",
    imageUrl: null,
    panelFormat: "vertical" as const,
    gutterAfter: "normal" as const,
    priorState: "",
    resultingState: "",
    seed: 1001,
    modelUsed: "test",
    workflowVersion: "v1",
    approvalStatus: "pending" as const,
  };
  const ch = { ...project.chapters[0], panels: [panelReverse] };
  project.chapters = [ch];

  const compiled = compilePanelPrompt(project, panelReverse, ch);
  assert.ok(compiled.structuredText.includes("ANGLE_CAMERA_VIEW_SPEC (reverse):"));
  assert.ok(compiled.compactImagePrompt.includes("Angle Spec (reverse):"));

  const precision = compilePrecisionPanelPrompt({
    project,
    panel: panelReverse,
    chars: [],
    pickOutfit: () => undefined,
    env: partialEnv,
  });
  assert.ok(precision.positivePrompt.includes("reverse") || precision.positivePrompt.includes("180"));

  const strip = buildThreePanelSequencePrompt(project, ch, [panelReverse, { ...panelReverse, id: "pan-rev-2", orderIndex: 2 }]);
  assert.equal(strip.environmentAngle, "reverse");
  assert.ok(strip.fullPrompt.includes("LOCATION LOCK:") && strip.fullPrompt.includes("reverse camera view"));
  assert.ok(strip.compactPrompt.includes("Setting (reverse):"));
});

test("Smart Story & Scene Prop/VFX audit filters mistagged VFX, deduplicates across scenes & cards, remaps activePropId, and fills 3-angle env specs", () => {
  assert.equal(classifyPropVsVfxCandidate("شرارات كهربائية").kind, "vfx");
  assert.equal(classifyPropVsVfxCandidate("دخان رمادي كثيف").kind, "vfx");
  assert.equal(classifyPropVsVfxCandidate("مصباح متوهج").kind, "prop");

  const project = createBlankProject("اختبار تصفية المقتنيات");
  project.environments = [
    {
      id: "env-no-angles",
      name: "أرشيف الميناء",
      versionTag: "env-v1.0",
      compassLayout: "",
      landmarks: "رفوف معدنية؛ مكتب خشبي",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
    },
  ];
  project.propCards = [
    {
      id: "prop-vfx-1",
      name: "شرارات كهربائية",
      canonicalDescAr: "شرارات كهربائية متطايرة",
      canonicalDescEn: "electric sparks",
      defaultGrasp: "rest",
    },
    {
      id: "prop-phone-lose",
      name: "هاتف قديم",
      canonicalDescAr: "هاتف مشقوق",
      canonicalDescEn: "",
      defaultGrasp: "palm-cradle",
    },
    {
      id: "prop-phone-win",
      name: "جوال أسود",
      canonicalDescAr: "جوال قديم بشاشة مكسورة",
      canonicalDescEn: "cracked black smartphone",
      defaultGrasp: "palm-cradle",
      pinnedRef: true,
      heroImageUrl: "/assets/phone.webp",
    },
  ];
  project.vfxLibrary = [
    { id: "vx1", name: "خطوط مطر درامية", category: "rain", imageUrl: "/rain1.png", createdAt: "2026-01-01" },
    { id: "vx2", name: "خطوط مطر درامية", category: "rain", imageUrl: "/rain2.png", createdAt: "2026-01-02" },
  ];
  project.characters = [
    {
      ...project.characters[0],
      currentItems: "هاتف قديم، جوال أسود، دخان كثيف",
    },
  ];
  project.chapters[0].plan.scenes = [
    {
      id: "sc-1",
      title: "المشهد الأول",
      locationName: "أرشيف الميناء",
      timeOfDay: "ليل",
      charactersInScene: [project.characters[0].canonicalName],
      conflict: "تفتيش سريع تحت التوتر",
      outcomeShift: "العثور على الهاتف",
      requiredProps: ["هاتف قديم", "جوال أسود", "دخان كثيف", "شرارات كهربائية"],
    },
  ];
  project.chapters[0].panels = [
    {
      id: "p-1",
      orderIndex: 1,
      sceneIndex: 1,
      shotType: "لقطة قريبة",
      cameraAngle: "مستوى العين",
      blockingAxis: "أمامي",
      action: "يمسك الهاتف",
      environmentId: "env-no-angles",
      characterIds: [project.characters[0].id],
      activePropId: "prop-phone-lose",
      bubbles: [],
      lighting: "ليل",
      colorMood: "نيلي",
      outfitNotes: "",
      exclusions: "",
      englishVisualPrompt: "",
      imageUrl: null,
      panelFormat: "vertical",
      gutterAfter: "normal",
      priorState: "",
      resultingState: "",
      seed: 42,
      modelUsed: "test",
      workflowVersion: "v1",
      approvalStatus: "pending",
    },
  ];

  const audited = auditAndCleanStoryPropsAndVfx(project);
  assert.equal(audited.changed, true);
  assert.equal(audited.report.duplicatePropsRemoved, 1);
  assert.ok(audited.report.reclassifiedVfxFromProps >= 2);
  assert.equal(audited.report.sceneDuplicatePropsRemoved, 1);
  assert.equal(audited.report.remappedPanelPropRefs, 1);
  assert.equal(audited.report.duplicateVfxRemoved, 1);
  assert.equal(audited.report.environmentsAnglesFilled, 1);

  assert.equal(audited.project.propCards?.length, 1);
  assert.equal(audited.project.propCards?.[0].id, "prop-phone-win");
  assert.deepEqual(audited.project.chapters[0].plan.scenes[0].requiredProps, ["جوال أسود"]);
  assert.equal(audited.project.chapters[0].panels[0].activePropId, "prop-phone-win");
  assert.equal(audited.project.vfxLibrary?.length, 1);
  assert.equal(audited.project.characters[0].currentItems, "جوال أسود");
  assert.ok(audited.project.environments[0].angleDescriptions?.reverse?.includes("EN:"));
  assert.ok(audited.report.detectedSceneVfxHints.some((h) => h.name.includes("دخان") || h.name.includes("شرارات")));
});

test("areEnvironmentsSemanticallyDuplicate, isNonEnvironmentNoise & dedupeEnvironments protect distinct locations while merging duplicates & subLandmarks", () => {
  assert.equal(
    areEnvironmentsSemanticallyDuplicate({ name: "محطة الميناء" }, { name: "محطة الميناء القديم" }),
    true,
  );
  assert.equal(
    areEnvironmentsSemanticallyDuplicate({ name: "ممر المحطة" }, { name: "داخل ممر المحطة" }),
    true,
  );
  assert.equal(
    areEnvironmentsSemanticallyDuplicate({ name: "الممر الغربي" }, { name: "الممر الشرقي" }),
    false,
  );
  assert.equal(
    areEnvironmentsSemanticallyDuplicate({ name: "الغرفة 1" }, { name: "الغرفة 2" }),
    false,
  );
  assert.equal(
    areEnvironmentsSemanticallyDuplicate({ name: "الطابق العلوي" }, { name: "الطابق السفلي" }),
    false,
  );

  assert.equal(isNonEnvironmentNoise("موقع غير محدد"), true);
  assert.equal(isNonEnvironmentNoise("منتصف الليل"), true);
  assert.equal(isNonEnvironmentNoise("دخان رمادي كثيف"), true);
  assert.equal(isNonEnvironmentNoise("محطة الميناء"), false);
  assert.equal(isNonEnvironmentNoise("ممر الضباب الشمالي"), false);

  const project = createBlankProject("اختبار بيئات");
  project.environments = [
    {
      id: "env-port-win",
      name: "محطة الميناء",
      versionTag: "v1",
      compassLayout: "",
      landmarks: "بوابة حديدية؛ ساعة حائط",
      lightingDefault: "مصابيح غاز دافئة",
      weatherAndTime: "ليل ممطر",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: "https://example.com/port-ref.png",
      subLandmarks: [
        {
          id: "sub-gate-win",
          name: "البوابة الحديدية",
          descriptionAr: "بوابة صدئة",
          englishDesc: "rusted iron gate",
          parentEnvironmentId: "env-port-win",
          referenceUrl: "https://example.com/gate.png",
          locked: true,
        },
        {
          id: "sub-gate-dup",
          name: "البوابة الحديدية الكبيرة",
          descriptionAr: "بوابة",
          parentEnvironmentId: "env-port-win",
          referenceUrl: null,
          locked: false,
        },
      ],
    },
    {
      id: "env-port-dup",
      name: "داخل محطة الميناء القديم",
      versionTag: "v1",
      compassLayout: "",
      landmarks: "ساعة حائط؛ رصيف حجري قديم",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
      subLandmarks: [
        {
          id: "sub-gate-other",
          name: "بوابة حديدية",
          descriptionAr: "بوابة",
          parentEnvironmentId: "env-port-dup",
          referenceUrl: null,
          locked: false,
        },
      ],
    },
    {
      id: "env-east-wing",
      name: "الممر الشرقي",
      versionTag: "v1",
      compassLayout: "",
      landmarks: "نوافذ مقوسة",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
    },
    {
      id: "env-west-wing",
      name: "الممر الغربي",
      versionTag: "v1",
      compassLayout: "",
      landmarks: "أبواب خشبية",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
    },
    {
      id: "env-vfx-noise",
      name: "شرارات كهربائية",
      versionTag: "v1",
      compassLayout: "",
      landmarks: "",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
    },
  ];
  project.chapters[0].plan.scenes = [
    {
      id: "sc-env-1",
      title: "الوصول",
      locationName: "داخل محطة الميناء القديم",
      timeOfDay: "ليل",
      clockTime: "23:10",
      charactersInScene: [],
      conflict: "بحث",
      outcomeShift: "توتر",
      panelBudget: 3,
      requiredProps: [],
    },
  ];
  project.chapters[0].panels = [
    {
      id: "pan-env-1",
      sceneIndex: 1,
      orderIndex: 1,
      shotType: "لقطة تأسيسية",
      cameraAngle: "مستوى العين",
      blockingAxis: "",
      action: "وقوف أمام البوابة",
      priorState: "",
      resultingState: "",
      lighting: "ليل",
      colorMood: "noir",
      characterIds: [],
      environmentId: "env-port-dup",
      subLandmarkId: "sub-gate-dup",
      outfitNotes: "",
      exclusions: "",
      bubbles: [],
      englishVisualPrompt: "",
      imageUrl: null,
      panelFormat: "vertical",
      gutterAfter: "normal",
      seed: 11,
      modelUsed: "test",
      workflowVersion: "v1",
      approvalStatus: "pending",
    } as typeof project.chapters[0]["panels"][number],
  ];
  project.chapters[0].referenceLock = {
    lockedAt: "2026-12-31T00:00:00.000Z",
    draftRevisionId: null,
    presentCharacterIds: [],
    offscreenCharacterNames: [],
    usedEnvironmentIds: ["env-port-dup", "env-port-win", "env-east-wing"],
    extractedPropsCount: 0,
  };

  const quickDedupe = dedupeEnvironments(project.environments.slice(0, 4), project);
  assert.equal(quickDedupe.removedCount, 1);
  assert.equal(quickDedupe.envIdRemap["env-port-dup"], "env-port-win");
  assert.ok(quickDedupe.duplicateSubLandmarksRemoved >= 2);

  const audited = auditAndCleanStoryPropsAndVfx(project);
  assert.equal(audited.changed, true);
  assert.equal(audited.report.nonEnvNoiseRemoved, 1);
  assert.equal(audited.report.duplicateEnvironmentsRemoved, 1);
  assert.ok(audited.report.duplicateSubLandmarksRemoved >= 2);
  assert.equal(audited.report.sceneLocationNamesNormalized, 1);
  assert.ok(audited.report.remappedPanelEnvRefs >= 1);
  assert.ok(audited.report.environmentsAnglesFilled >= 1);

  assert.equal(audited.project.environments.length, 3);
  const survivingPort = audited.project.environments.find((e) => e.id === "env-port-win")!;
  assert.ok(survivingPort.landmarks.includes("رصيف حجري قديم"));
  assert.equal(survivingPort.subLandmarks?.length, 1);
  assert.equal(survivingPort.subLandmarks?.[0].id, "sub-gate-win");
  assert.ok(survivingPort.angleDescriptions?.establishing?.includes("EN:"));
  assert.ok(survivingPort.angleDescriptions?.reverse?.includes("EN:"));
  assert.ok(survivingPort.angleDescriptions?.depth?.includes("EN:"));
  assert.equal(audited.project.chapters[0].plan.scenes[0].locationName, "محطة الميناء");
  assert.equal(audited.project.chapters[0].panels[0].environmentId, "env-port-win");
  assert.equal(audited.project.chapters[0].panels[0].subLandmarkId, "sub-gate-win");
  assert.deepEqual(
    audited.project.chapters[0].referenceLock?.usedEnvironmentIds,
    ["env-port-win", "env-east-wing"],
  );
});




