import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCleanStyleProfileForContract,
  buildReferencePriorityBlock,
  classifyEntitySemantics,
  classifySpatialScope,
  ensureDistinctCharacterVisuals,
  extractPrimaryPropSubject,
  isNonHandheldEntity,
  isScreenFacingRequired,
  resolveProjectStyleContract,
  sanitizeGraspForEntity,
  sanitizeProjectWithStyleContract,
  sanitizeStyleTextForContract,
  shouldPromoteSubLandmarkToLocation,
} from "./styleContract";
import { translateArabicVisualCues } from "./motionLibrary";
import { assignDynamicBubbleStylesForPanel, suggestBubblePresetForContext } from "./manhwaBubbleLibrary";
import { buildPrologueChapterEntry } from "./prologueEngine";
import {
  buildStoryboardPanelsFromStructuredBeats,
  normalizeStructuredDraftBeats,
} from "./draftBeatNormalizer";
import { derivePanelDirectionDefaults } from "./smartChapterDirector";
import type { ChapterEntry, CharacterEntry, StudioProject } from "../types/studio";

function makeBaseProject(overrides?: Partial<StudioProject>): StudioProject {
  return {
    id: "proj-test",
    title: "مشروع اختباري",
    format: "مانهوا عمودية",
    activeLanguageMode: "ar",
    updatedAt: "2026-12-28",
    discovery: {
      primaryGenre: "تحقيق واقعي وغموض",
      secondaryGenres: "نوير",
      tone: "واقعي متوتر",
      audience: "شباب",
      theme: "الحقيقة",
      protagonistGoalAndFlaw: "كشف اللغز",
      worldTwist: "لا وجود لأي ظواهر خارقة أو سحر في عالم القصة",
      lengthTarget: "12 فصل",
      pacing: "متوسط",
      artStyleHint: "",
    } as unknown as StudioProject["discovery"],
    synopsis: {
      logline: "محقق يتابع سلسلة اختفاءات غامضة",
      premise: "أدلة مادية فقط وفق قوانين الملاحظة المادية",
      dramaticPromise: "كشف المتلاعب البشري",
      emotionalCore: "نوير واقعي هادئ",
      distinctivePoints: [],
      openQuestions: [],
      endingNote: "",
      status: "approved",
    },
    styleProfile: {
      id: "style-old",
      name: "قديم",
      version: "v1.0",
      locked: false,
      lineworkAndTone:
        "High-budget Korean dark-fantasy anime webtoon studio art (Solo Leveling / ORV aesthetic), luminous glowing eyes",
      colorPaletteDesc:
        "dark obsidian ruins, blazing amber-gold lightning and soul-lantern rim highlights",
      negativeGlobal: "watermark",
    },
    characters: [],
    outfits: [],
    environments: [],
    propCards: [],
    motionRules: [],
    worldFacts: [],
    seasonArcs: [],
    outline: [],
    chapters: [],
    ...overrides,
  } as StudioProject;
}

function makeChar(partial: {
  id: string;
  canonicalName: string;
  role: string;
  gender?: "male" | "female";
  hair: string;
  faceAndEyes: string;
  lockedFields?: CharacterEntry["lockedFields"];
}): CharacterEntry {
  return {
    id: partial.id,
    canonicalName: partial.canonicalName,
    aliases: [],
    gender: partial.gender,
    role: partial.role,
    externalGoal: "",
    internalNeed: "",
    flaw: "",
    voiceNotes: "",
    visualFixed: {
      ageLook: "30",
      build: "lean",
      hair: partial.hair,
      faceAndEyes: partial.faceAndEyes,
      marks: "none",
      palette: "",
    },
    exclusions: [],
    currentInjuries: "",
    currentItems: "",
    lockedFields: partial.lockedFields || [],
    portraitUrl: null,
    referenceApproved: true,
    knowledgeMatrix: [],
    referenceVersion: "v1",
  };
}

test("styleContract resolves grounded-mystery without dark-fantasy leaks while keeping dark-fantasy for fantasy projects", () => {
  const mystery = makeBaseProject();
  const mysteryContract = resolveProjectStyleContract(mystery);
  assert.equal(mysteryContract.family, "grounded-mystery");
  assert.equal(mysteryContract.allowsSupernatural, false);
  assert.equal(mysteryContract.allowsPastelBubbles, false);
  assert.ok(mysteryContract.negativeLeaksEn.includes("magic sparks"));

  const cleaned = sanitizeStyleTextForContract(
    mystery.styleProfile.lineworkAndTone,
    mysteryContract,
  );
  assert.ok(!/solo\s*leveling|orv|dark-?fantasy|glowing\s+eyes/i.test(cleaned));

  const cleanProfile = buildCleanStyleProfileForContract(mystery.styleProfile, mysteryContract);
  assert.ok(!/solo\s*leveling|lightning|soul-?lantern/i.test(cleanProfile.colorPaletteDesc));

  const fantasy = makeBaseProject({
    title: "عرش الظلال",
    discovery: {
      ...mystery.discovery,
      primaryGenre: "فانتازيا داكنة وأكشن صيادين",
      secondaryGenres: "سحر وزنازين",
      tone: "ملحمي",
      worldTwist: "تعود البوابات السحرية كل قرن",
    },
    synopsis: {
      ...mystery.synopsis,
      logline: "صياد يستيقظ على قوة قديمة",
      premise: "عالم بوابات وزنازين وسحر",
    },
  });
  const fantasyContract = resolveProjectStyleContract(fantasy);
  assert.equal(fantasyContract.family, "dark-fantasy");
  assert.equal(fantasyContract.allowsSupernatural, true);

  const romance = makeBaseProject({
    title: "مقهى الخريف",
    discovery: {
      ...mystery.discovery,
      primaryGenre: "دراما ورومانسية",
      secondaryGenres: "حياة يومية",
      tone: "دافئ",
      worldTwist: "",
    },
    synopsis: { ...mystery.synopsis, logline: "لقاء في مقهى", premise: "حياة واقعية دافئة" },
  });
  const romanceContract = resolveProjectStyleContract(romance);
  assert.equal(romanceContract.family, "romance-drama");
  assert.equal(romanceContract.allowsPastelBubbles, true);

  const scifi = makeBaseProject({
    title: "مدار صفر",
    narrativeToneMode: "scifi-system",
  });
  assert.equal(resolveProjectStyleContract(scifi).family, "scifi-system");

  const comedy = makeBaseProject({
    title: "يوميات شقة 4",
    discovery: {
      ...mystery.discovery,
      primaryGenre: "كوميديا وحياة يومية",
      secondaryGenres: "مدرسي",
      tone: "مرح",
      worldTwist: "",
    },
    synopsis: { ...mystery.synopsis, logline: "مواقف ساخرة", premise: "شقة مشتركة" },
  });
  assert.equal(resolveProjectStyleContract(comedy).family, "comedy-slice");
});

test("entity semantics reject landmarks, lighting, and abstract titles while guarding handheld grasps", () => {
  assert.equal(classifyEntitySemantics("الساعة الصفرية"), "abstract-concept");
  assert.equal(isNonHandheldEntity("الساعة الصفرية"), true);
  assert.equal(sanitizeGraspForEntity("power-grip", "الساعة الصفرية"), undefined);

  assert.equal(classifyEntitySemantics("الساعة المركزية في المحطة"), "architectural-landmark");
  assert.equal(isNonHandheldEntity("الساعة المركزية"), true);
  assert.equal(sanitizeGraspForEntity("power-grip", "الساعة المركزية"), undefined);

  assert.equal(classifyEntitySemantics("ضوء عمود إنارة"), "lighting-or-weather");
  assert.equal(isNonHandheldEntity("ضوء عمود إنارة"), true);

  assert.equal(classifyEntitySemantics("ساعة جيب قديمة"), "handheld-prop");
  assert.equal(sanitizeGraspForEntity("power-grip", "ساعة جيب قديمة"), "palm-cradle");
  assert.equal(classifyEntitySemantics("هاتف محمول"), "document-or-screen");
  assert.equal(sanitizeGraspForEntity("power-grip", "هاتف محمول"), "palm-cradle");

  assert.equal(extractPrimaryPropSubject("ساعة جيب أو ضوء عمود إنارة"), "ساعة جيب");
  assert.equal(isScreenFacingRequired("هاتف مضيء يعرض خبر عاجل وتعليقات"), true);
  assert.equal(isScreenFacingRequired("مفتاح معدني قديم"), false);
});

test("motionLibrary distinguishes wall clock, station clock, wristwatch, and pocket watch without fusing titles", () => {
  const pocket = translateArabicVisualCues("ساعة جيب قديمة");
  assert.ok(/pocket watch/i.test(pocket));
  assert.ok(!/wall clock/i.test(pocket));

  const wrist = translateArabicVisualCues("ينظر إلى ساعة يد");
  assert.ok(/wristwatch/i.test(wrist));
  assert.ok(!/wall clock/i.test(wrist));

  const wall = translateArabicVisualCues("ساعة حائط مكسورة");
  assert.ok(/wall clock/i.test(wall));

  const station = translateArabicVisualCues("الساعة المركزية");
  assert.ok(/station clock/i.test(station));

  const title = translateArabicVisualCues("اختفاء الساعة الصفرية");
  assert.ok(!/wall clock/i.test(title));
});

test("ensureDistinctCharacterVisuals eliminates duplicate hairstyles and eye specs while respecting locks", () => {
  const sharedHair = "medium slate-gray hair with asymmetrical bangs covering one brow";
  const sharedEyes = "warm hazel eyes behind glasses";
  const chars: CharacterEntry[] = [
    makeChar({ id: "c1", canonicalName: "طارق المنصور", role: "البطل الرئيسي", hair: sharedHair, faceAndEyes: sharedEyes, lockedFields: ["hair"] }),
    makeChar({ id: "c2", canonicalName: "خالد رشيد", role: "شاهد", hair: sharedHair, faceAndEyes: sharedEyes }),
    makeChar({ id: "c3", canonicalName: "ندى سالم", role: "صحفية", gender: "female", hair: sharedHair, faceAndEyes: sharedEyes }),
  ];

  const res = ensureDistinctCharacterVisuals(chars);
  assert.ok(res.changedCount >= 2);
  assert.equal(res.characters[0].visualFixed.hair, sharedHair);
  const hairs = new Set(res.characters.map((c) => c.visualFixed.hair.toLowerCase()));
  assert.equal(hairs.size, 3);
  const eyes = new Set(res.characters.map((c) => c.visualFixed.faceAndEyes.toLowerCase()));
  assert.equal(eyes.size, 3);
});

test("dream-petal pink bubble is blocked in noir/mystery speech AND thought, but allowed in romance thought", () => {
  const mysterySpeech = assignDynamicBubbleStylesForPanel({
    bubbles: [{ id: "b1", kind: "speech", speaker: "طارق", text: "همس بخفوت: انقطعت الإشارة!", xPercent: 10, yPercent: 10, widthPercent: 40, tail: "left", fontSize: "md", showSpeaker: true }],
    genre: "تحقيق واقعي وغموض نوير",
    lighting: "ليل بارد",
  });
  assert.notEqual(mysterySpeech[0].stylePresetId, "dream-petal");

  const mysteryThought = suggestBubblePresetForContext({
    kind: "thought",
    text: "هناك شيء لا يتطابق هنا",
    genre: "تحقيق وغموض",
    lighting: "ليل بارد",
  });
  assert.notEqual(mysteryThought.id, "dream-petal");

  const romanceThought = suggestBubblePresetForContext({
    kind: "thought",
    text: "همس قلبه بذكرى دافئة",
    genre: "رومانسي درامي",
    lighting: "ضوء ذهبي دافئ",
  });
  assert.equal(romanceThought.id, "dream-petal");
});

test("prologueEngine syncs panel counts identically across objective, continuityRequirements, actionRefNote, and scene budgets", () => {
  const project = makeBaseProject({
    environments: [{ id: "e1", name: "مقهى المدينة", versionTag: "v1", landmarks: "واجهة زجاجية", weatherAndTime: "مساء", lightingDefault: "دافئ", referenceUrl: null } as StudioProject["environments"][number]],
    characters: [makeChar({ id: "c1", canonicalName: "طارق", role: "بطل", hair: "black", faceAndEyes: "brown" })],
  });
  const ch0 = buildPrologueChapterEntry(project, { panelCount: 10 });
  const sum = ch0.plan.scenes.reduce((acc, s) => acc + Math.max(1, s.panelBudget || 0), 0);
  assert.ok(ch0.plan.objective.includes(`${sum} لوحات`) || ch0.plan.objective.includes(`${sum} لوحة`));
  assert.ok(ch0.actionRefNote?.includes(`${sum} لوحات`) || ch0.actionRefNote?.includes(`${sum} لوحة`));
  assert.ok(ch0.plan.continuityRequirements.some((r) => r.includes(`${sum}`)));
});

test("draftBeatNormalizer preserves exactStorySegment, foreground/midground/background, facialMechanics, and strips dark-fantasy", () => {
  const project = makeBaseProject({
    environments: [{ id: "e1", name: "شارع المحطة", versionTag: "v1", landmarks: "مقهى", englishDesc: "Evening street with warm cafe windows", weatherAndTime: "مساء", lightingDefault: "دافئ", referenceUrl: null } as StudioProject["environments"][number]],
    characters: [makeChar({ id: "c1", canonicalName: "طارق", role: "بطل", hair: "black", faceAndEyes: "brown" })],
  });
  const chapter = {
    id: "ch-1",
    number: 1,
    title: "الفصل الأول",
    arcName: "القوس 1",
    status: "drafting",
    editedAfterCanon: false,
    plan: {
      version: 1,
      objective: "",
      arcFunction: "",
      closingHook: "",
      allowedReveals: [],
      continuityRequirements: [],
      scenes: [],
      approvalStatus: "approved",
      updatedAt: "",
    },
    revisions: [],
    activeRevisionId: null,
    panels: [],
    latestSnapshot: null,
    continuityIssues: [],
  } as ChapterEntry;

  const normalized = normalizeStructuredDraftBeats(
    [
      {
        beatIndex: 1,
        sceneIndex: 1,
        locationName: "شارع المحطة",
        shotType: "MCU",
        cameraAngle: "eye-level",
        visibleCharacters: ["طارق"],
        foreground: "هاتف مضيء يعرض خبر عاجل",
        midground: "طارق يقف أمام المقهى",
        background: "الشارع المسائي الممطر",
        activeHandAndProp: "يحمل هاتفاً مضيئاً",
        activePropName: "هاتف",
        graspType: "power-grip",
        exactStorySegment: "قرأ طارق الخبر العاجل على شاشة هاتفه بصمت.",
        facialMechanics: "narrowed brows and parted lips",
        lightingMood: "ليل بارد مع ضوء عمود إنارة",
        dialogueLines: [{ kind: "speech", speaker: "طارق", text: "نفس التوقيت مجدداً." }],
      },
    ],
    project.characters,
  );
  assert.equal(normalized[0].exactStorySegment, "قرأ طارق الخبر العاجل على شاشة هاتفه بصمت.");
  assert.equal(normalized[0].facialMechanics, "narrowed brows and parted lips");
  assert.equal(normalized[0].graspType, "palm-cradle");

  const panels = buildStoryboardPanelsFromStructuredBeats(project, chapter, normalized);
  assert.equal(panels.length, 1);
  assert.equal(panels[0].exactStorySegment, "قرأ طارق الخبر العاجل على شاشة هاتفه بصمت.");
  assert.ok(/Foreground:/i.test(panels[0].englishVisualPrompt));
  assert.ok(/Midground:/i.test(panels[0].englishVisualPrompt));
  assert.ok(/Background:/i.test(panels[0].englishVisualPrompt));
  assert.ok(/front phone\/screen/i.test(panels[0].englishVisualPrompt));
  assert.ok(!/dark-?fantasy/i.test(panels[0].englishVisualPrompt));
});

test("smartChapterDirector does not slice normal eye/gaze shots into ultra-wide eye-slit crops", () => {
  const normal = derivePanelDirectionDefaults(
    {
      id: "p1",
      sceneIndex: 1,
      orderIndex: 1,
      shotType: "MCU",
      cameraAngle: "eye-level",
      blockingAxis: "left-to-right",
      action: "طارق يحدق بنظرة حادة نحو البوابة الحديدية",
      priorState: "",
      resultingState: "",
      lighting: "",
      colorMood: "",
      environmentId: "e1",
      characterIds: ["c1"],
      outfitNotes: "",
      exclusions: "",
      englishVisualPrompt: "",
      imageUrl: null,
      panelFormat: "vertical",
      seed: 1,
      modelUsed: "",
      workflowVersion: "",
      approvalStatus: "pending",
      bubbles: [],
    },
    null,
  );
  assert.notEqual(normal.frameShape, "eye-slit");

  const macroEyes = derivePanelDirectionDefaults(
    {
      id: "p2",
      sceneIndex: 1,
      orderIndex: 2,
      shotType: "ECU",
      cameraAngle: "eye-level",
      blockingAxis: "left-to-right",
      action: "شريط عيون فائق القرب",
      priorState: "",
      resultingState: "",
      lighting: "",
      colorMood: "",
      environmentId: "e1",
      characterIds: ["c1"],
      outfitNotes: "",
      exclusions: "",
      englishVisualPrompt: "",
      imageUrl: null,
      panelFormat: "vertical",
      seed: 2,
      modelUsed: "",
      workflowVersion: "",
      approvalStatus: "pending",
      bubbles: [],
    },
    null,
  );
  assert.equal(macroEyes.frameShape, "eye-slit");
});

test("sanitizeProjectWithStyleContract cleans bogus props, ungrounded steam bursts, and builds clean reference priority", () => {
  const dirty = makeBaseProject({
    propCards: [
      { id: "pr-bogus", name: "الساعة الصفرية", canonicalDescAr: "عنوان العمل", canonicalDescEn: "", defaultGrasp: "power-grip", heroImageUrl: null, useRefInCloseUp: true, pinnedRef: false },
      { id: "pr-valid", name: "هاتف ذكي", canonicalDescAr: "شاشة مضيئة", canonicalDescEn: "", defaultGrasp: "power-grip", heroImageUrl: null, useRefInCloseUp: true, pinnedRef: false },
    ],
    environments: [
      { id: "e1", name: "محطة الميناء القديم المهجورة", versionTag: "v1", landmarks: "رصيف", englishDesc: "Old harbor station, dramatic atmospheric steam bursts, wet concrete", weatherAndTime: "مساء", lightingDefault: "هادئ", referenceUrl: null } as StudioProject["environments"][number],
    ],
  });
  const res = sanitizeProjectWithStyleContract(dirty);
  assert.equal(res.cleanedStyle, true);
  assert.equal(res.removedBogusProps, 1);
  assert.equal(res.fixedPropGrasps, 1);
  assert.equal(res.cleanedEnvironments, 1);
  assert.equal(res.project.propCards?.length, 1);
  assert.equal(res.project.propCards?.[0].defaultGrasp, "palm-cradle");
  assert.ok(!/steam bursts/i.test(res.project.environments[0].englishDesc || ""));

  const refBlock = buildReferencePriorityBlock({
    hasArtStyleRef: true,
    hasCharacterRefs: true,
    hasExpressionRefs: true,
    hasLocationRef: true,
    hasPropRef: true,
    hasPreviousPanelRef: true,
    previousPanelOrder: 3,
  });
  assert.ok(refBlock.includes("REFERENCE_PRIORITY:"));
  assert.ok(refBlock.includes("Art Style Reference"));
  assert.ok(refBlock.includes("Expression Sheet"));
  assert.ok(refBlock.includes("DO NOT copy camera angle"));
});

test("spatial-scope guard promotes indoor/outdoor crossings and distinct venues while keeping local fixtures as sub-landmarks", () => {
  assert.equal(classifySpatialScope("الممر الخارجي للمنطقة الرابعة"), "exterior");
  assert.equal(classifySpatialScope("قاعة المحطة الداخلية"), "interior");
  assert.equal(classifySpatialScope("طاولة الركن بجانب النافذة المطلة على الشارع"), "unknown");

  const extFromInt = shouldPromoteSubLandmarkToLocation(
    "محطة الميناء الداخلية",
    "ممر خارجي من المنطقة الرابعة",
    "ممر خارجي مظلم بمحاذاة السور",
  );
  assert.equal(extFromInt.shouldPromote, true);

  const extFromAmbiguousStation = shouldPromoteSubLandmarkToLocation(
    "محطة القطار المركزية",
    "ممر خارجي من المنطقة الرابعة",
  );
  assert.equal(extFromAmbiguousStation.shouldPromote, true);

  const intFromExt = shouldPromoteSubLandmarkToLocation(
    "شارع المحطة",
    "مكتب التحقيق الداخلي",
  );
  assert.equal(intFromExt.shouldPromote, true);

  const distinctVenue = shouldPromoteSubLandmarkToLocation(
    "غرفة التحقيق",
    "مقهى الحي",
  );
  assert.equal(distinctVenue.shouldPromote, true);

  const parkingFromHall = shouldPromoteSubLandmarkToLocation(
    "قاعة المحطة",
    "موقف السيارات",
  );
  assert.equal(parkingFromHall.shouldPromote, true);

  const plaqueInStation = shouldPromoteSubLandmarkToLocation(
    "محطة الميناء الداخلية",
    "لوحة المواعيد المعلقة",
    "لوحة معدنية على الجدار",
  );
  assert.equal(plaqueInStation.shouldPromote, false);

  const cornerTableInCafe = shouldPromoteSubLandmarkToLocation(
    "مقهى المدينة",
    "طاولة الركن بجانب النافذة المطلة على الشارع",
    "طاولة خشبية داخل المقهى",
  );
  assert.equal(cornerTableInCafe.shouldPromote, false);
});

