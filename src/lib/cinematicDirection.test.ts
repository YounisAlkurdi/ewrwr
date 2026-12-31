import test from "node:test";
import assert from "node:assert/strict";
import { buildDynamicCinematicDirective } from "./cinematicDirection";
import { resolveProjectStyleContract, type ProjectGenreFamily } from "./styleContract";
import { compilePanelPrompt } from "./promptCompiler";
import { compilePrecisionPanelPrompt } from "./precisionEngine";
import { buildThreePanelSequencePrompt } from "./panelStripPrompt";
import { enforceWebtoonShotRhythm } from "./smartChapterDirector";
import type { ChapterEntry, StoryboardPanel, StudioProject } from "../types/studio";

function makeBaseProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    id: "proj-cin-test",
    title: "اختبار الإخراج الديناميكي",
    narrativeToneMode: "noir-investigation",
    discovery: {
      primaryGenre: "غموض وتحقيق واقعي",
      secondaryGenres: "نوار",
      tone: "واقعي متوتر",
      worldTwist: "لا وجود لأي ظواهر خارقة أو سحر",
    },
    synopsis: {
      logline: "تحقيق واقعي في محطة قطار مهجورة بدون سحر أو ظواهر خارقة.",
      premise: "تحقيق واقعي",
      emotionalCore: "البحث عن الحقيقة",
    },
    format: "manhwa",
    updatedAt: "2026-12-31T00:00:00.000Z",
    artStyleReferenceUrl: "",
    styleProfile: {
      id: "st-1",
      name: "Manhwa Noir",
      version: "v1",
      lineworkAndTone: "crisp tapered ink outlines, flat 2-tone cel shading",
      colorPaletteDesc: "muted slate blue and warm amber desk lamp highlights",
      negativeGlobal: "photorealistic, 3d render",
    },
    worldFacts: [],
    characters: [],
    outfits: [],
    environments: [
      {
        id: "env-station",
        name: "محطة القطار المهجورة",
        versionTag: "v1",
        compassLayout: "شمال: بوابة حديدية، جنوب: ممر مسدود",
        landmarks: "Iron vaulted arches, wrought-iron gate, central platform clock",
        lightingDefault: "Cool dusk overhead lamps",
        weatherAndTime: "Dusk mist",
        materialsAndPalette: "Dark iron, wet stone slate",
        stateChanges: "",
        englishDesc: "Abandoned arched iron railway station platform at dusk",
        referenceUrl: "https://example.com/station.png",
      },
      {
        id: "env-office",
        name: "مكتب التحقيق",
        versionTag: "v1",
        compassLayout: "شرق: نافذة ليلية، غرب: مكتب خشبي",
        landmarks: "Wooden desk, cracked plaster wall, wall clock, night window",
        lightingDefault: "Amber desk lamp",
        weatherAndTime: "Clear night",
        materialsAndPalette: "Cracked plaster, warm wood, slate shadows",
        stateChanges: "",
        englishDesc: "Small investigator office with desk lamp and cracked plaster walls",
        referenceUrl: "https://example.com/office.png",
      },
    ],
    props: [],
    motionRules: [],
    modelProfiles: [],
    activeModelProfileId: "",
    chapters: [],
    ...overrides,
  } as StudioProject;
}

function makePanel(overrides: Partial<StoryboardPanel> = {}): StoryboardPanel {
  return {
    id: "pan-1",
    orderIndex: 1,
    sceneIndex: 1,
    environmentId: "env-station",
    characterIds: [],
    shotType: "لقطة تأسيسية واسعة",
    cameraAngle: "مستوى العين",
    blockingAxis: "محور أمامي",
    action: "وقوف صامت عند بوابة المحطة وسط الضباب",
    priorState: "بداية المشهد",
    resultingState: "كشف اتساع المحطة الخالية",
    lighting: "Cool dusk overhead lamps",
    colorMood: "Slate blue mist",
    englishVisualPrompt: "Wide establishing view of abandoned arched railway station platform in low mist",
    exclusions: "",
    bubbles: [],
    seed: 1001,
    panelFormat: "vertical",
    gutterAfter: "normal",
    approvalStatus: "pending",
    imageUrl: null,
    ...overrides,
  } as StoryboardPanel;
}

test("grounded-mystery produces noir mist/practical contrast with zero fantasy leaks", () => {
  const project = makeBaseProject();
  const contract = resolveProjectStyleContract(project);
  assert.equal(contract.family, "grounded-mystery");

  const result = buildDynamicCinematicDirective({
    styleContract: contract,
    panel: makePanel(),
    env: project.environments[0],
    hasArtStyleRef: false,
    resolvedEnvAngle: "establishing",
  });

  assert.match(result.directiveEn, /grounded-mystery/i);
  assert.match(result.atmosphereCueEn, /mist|wet|reflection/i);
  assert.doesNotMatch(
    result.directiveEn,
    /lightning|magic\s+sparks|soul-?lantern|obsidian\s+ruins|glowing\s+eyes|spell\s+aura/i,
  );
  assert.equal(result.styleAnchorCueEn, "");
});

test("interior office warm desk lamp uses warm-vs-cool contrast without wet puddles", () => {
  const project = makeBaseProject();
  const contract = resolveProjectStyleContract(project);
  const result = buildDynamicCinematicDirective({
    styleContract: contract,
    panel: makePanel({
      environmentId: "env-office",
      shotType: "لقطة متوسطة فوق الكتف",
      action: "البحث في الملف تحت مصباح مكتب أمام نافذة ليلية",
      lighting: "Amber desk lamp vs cold night window",
      englishVisualPrompt: "Over the shoulder view at wooden desk under amber lamp beside night window",
    }),
    env: project.environments[1],
    hasArtStyleRef: true,
    resolvedEnvAngle: "reverse",
  });

  assert.match(result.colorContrastCueEn, /warm-vs-cool|amber/i);
  assert.doesNotMatch(result.atmosphereCueEn, /puddle|wet\s+stone/i);
  assert.match(result.framingCueEn, /over-the-shoulder/i);
  assert.match(result.styleAnchorCueEn, /STYLE_ANCHOR_LOCK/i);
  assert.match(result.compactDirectiveEn, /Style Reference Anchor/i);
});

test("all 8 genre families return distinct Arabic labels and non-empty directives", () => {
  const families: ProjectGenreFamily[] = [
    "grounded-mystery",
    "psychological-thriller",
    "dark-fantasy",
    "romance-drama",
    "scifi-system",
    "comedy-slice",
    "historical-drama",
    "general-manhwa",
  ];

  const labels = new Set<string>();
  for (const family of families) {
    const out = buildDynamicCinematicDirective({
      styleContract: {
        family,
        labelAr: family,
        allowsSupernatural: family === "dark-fantasy",
        allowsPastelBubbles: family === "romance-drama",
        allowsChibi: family === "comedy-slice",
        preferPortraitOrHybrid2x: false,
        positiveArtCueEn: "2D Korean webtoon cel shading",
        lightingCueEn: "cinematic lighting",
        negativeLeaksEn: "",
        forbiddenBubblePresets: [],
        defaultStyleProfile: {
          lineworkAndTone: "crisp ink",
          colorPaletteDesc: "balanced palette",
          negativeGlobal: "",
        },
      },
      panel: makePanel(),
      env: makeBaseProject().environments[0],
    });
    assert.ok(out.labelAr.length > 4);
    assert.ok(out.directiveEn.includes(`(${family})`));
    assert.ok(out.compactDirectiveEn.length > 20);
    labels.add(out.labelAr);
  }
  assert.equal(labels.size, families.length);
});

test("shot diversity and anti-repetition shift framing cue across consecutive cuts", () => {
  const contract = resolveProjectStyleContract(makeBaseProject());

  const establishing = buildDynamicCinematicDirective({
    styleContract: contract,
    panel: makePanel(),
    resolvedEnvAngle: "establishing",
  });
  const depth = buildDynamicCinematicDirective({
    styleContract: contract,
    panel: makePanel({ cameraAngle: "زاوية منخفضة", shotType: "ممر عميق" }),
    resolvedEnvAngle: "depth",
  });
  const propClose = buildDynamicCinematicDirective({
    styleContract: contract,
    panel: makePanel({
      shotType: "لقطة قريبة تفصيلية",
      activePropId: "prop-tablet",
      action: "لقطة قريبة لشاشة التابلت المتشققة",
      englishVisualPrompt: "Extreme close-up of cracked tablet screen held diagonally",
    }),
  });
  const repeatedDepth = buildDynamicCinematicDirective({
    styleContract: contract,
    panel: makePanel({ cameraAngle: "زاوية منخفضة", shotType: "ممر عميق" }),
    prevPanel: makePanel({ cameraAngle: "زاوية منخفضة", shotType: "ممر عميق" }),
    resolvedEnvAngle: "depth",
  });

  assert.equal(establishing.framingKind, "establishing");
  assert.equal(depth.framingKind, "depth");
  assert.equal(propClose.framingKind, "prop_closeup");
  assert.notEqual(establishing.framingCueEn, depth.framingCueEn);
  assert.notEqual(depth.framingCueEn, propClose.framingCueEn);
  assert.notEqual(depth.framingCueEn, repeatedDepth.framingCueEn);
});

test("compilePanelPrompt and buildThreePanelSequencePrompt wire dynamic direction safely", () => {
  const project = makeBaseProject({ artStyleReferenceUrl: "https://example.com/anchor.png" });
  const p1 = makePanel({ orderIndex: 1 });
  const p2 = makePanel({
    id: "pan-2",
    orderIndex: 2,
    environmentId: "env-office",
    shotType: "لقطة متوسطة فوق الكتف",
    cameraAngle: "زاوية عكسية",
    lighting: "Amber desk lamp vs night window",
    englishVisualPrompt: "Over the shoulder view at desk lamp beside cracked plaster wall",
  });
  const chapter: ChapterEntry = {
    id: "ch-1",
    number: 1,
    title: "البوابة المغلقة",
    objective: "دخول المحطة",
    status: "storyboard",
    draftText: "نص تجريبي",
    panels: [p1, p2],
    plan: {
      chapterId: "ch-1",
      objective: "دخول المحطة",
      scenes: [],
      approvalStatus: "approved",
    },
  } as unknown as ChapterEntry;

  const compiled = compilePanelPrompt(project, p2, chapter);
  assert.match(compiled.structuredText, /ART_DIRECTION_FINISH \(grounded-mystery\)/);
  assert.match(compiled.structuredText, /STYLE_ANCHOR_LOCK/);
  assert.match(compiled.compactImagePrompt, /grounded-mystery/);
  assert.doesNotMatch(compiled.compactImagePrompt, /Dark-fantasy anime cel-shaded/i);

  const strip = buildThreePanelSequencePrompt(project, chapter, [p1, p2]);
  assert.match(strip.fullPrompt, /grounded-mystery/i);
  assert.match(strip.compactPrompt, /grounded-mystery/i);
  assert.ok(strip.compactPrompt.length <= 1800);
});

test("compilePrecisionPanelPrompt adapts dynamically per genre and preserves style lock without dark-fantasy leaks", () => {
  const noirProject = makeBaseProject({ artStyleReferenceUrl: "https://example.com/noir-style.png" });
  const noirPrec = compilePrecisionPanelPrompt({
    project: noirProject,
    panel: makePanel({
      shotType: "لقطة متوسطة فوق الكتف",
      cameraAngle: "زاوية عكسية",
      environmentId: "env-office",
      lighting: "Amber desk lamp vs night window",
      action: "يفحص الملفات على المكتب تحت المصباح",
    }),
    chars: [],
    env: noirProject.environments[1],
    pickOutfit: () => undefined,
  });
  assert.match(noirPrec.positivePrompt, /grounded-mystery/i);
  assert.match(noirPrec.positivePrompt, /match Style Ref Anchor 1:1/i);
  assert.ok(noirPrec.positivePrompt.length <= 780);
  assert.doesNotMatch(noirPrec.positivePrompt, /lightning|soul-lantern|spell aura/i);

  const baseDis = makeBaseProject();
  const romanceProject = makeBaseProject({
    narrativeToneMode: "human-drama",
    discovery: {
      ...baseDis.discovery,
      primaryGenre: "دراما عاطفية ورومانسية",
      secondaryGenres: "حياة يومية",
      tone: "دافئ وعاطفي",
      worldTwist: "علاقة دافئة بلا خوارق",
    },
    artStyleReferenceUrl: "",
  });
  const romPrec = compilePrecisionPanelPrompt({
    project: romanceProject,
    panel: makePanel({
      shotType: "لقطة متوسطة",
      cameraAngle: "مستوى العين",
      lighting: "Golden hour window sunlight",
      action: "تبتسم بهدوء قرب نافذة المقهى",
    }),
    chars: [],
    env: romanceProject.environments[1],
    pickOutfit: () => undefined,
  });
  assert.match(romPrec.positivePrompt, /romance-drama/i);
  assert.match(romPrec.positivePrompt, /golden-hour|luminous/i);
  assert.ok(romPrec.positivePrompt.length <= 780);
});

test("enforceWebtoonShotRhythm breaks 3+ consecutive identical shots while protecting approved & hero frames", () => {
  const sameA = makePanel({ id: "r1", orderIndex: 1, shotType: "لقطة متوسطة", cameraAngle: "مستوى العين", characterIds: ["c1", "c2"] });
  const sameB = makePanel({ id: "r2", orderIndex: 2, shotType: "لقطة متوسطة", cameraAngle: "مستوى العين", characterIds: ["c1", "c2"] });
  const sameC = makePanel({ id: "r3", orderIndex: 3, shotType: "لقطة متوسطة", cameraAngle: "مستوى العين", characterIds: ["c1", "c2"] });
  const approvedD = makePanel({
    id: "r4",
    orderIndex: 4,
    shotType: "لقطة متوسطة",
    cameraAngle: "مستوى العين",
    approvalStatus: "approved",
  });

  const diversified = enforceWebtoonShotRhythm([sameA, sameB, sameC, approvedD]);
  assert.equal(diversified[0].shotType, "لقطة متوسطة");
  assert.equal(diversified[1].shotType, "لقطة متوسطة");
  assert.notEqual(
    `${diversified[2].shotType}|${diversified[2].cameraAngle}`,
    `${sameC.shotType}|${sameC.cameraAngle}`,
  );
  assert.equal(diversified[3].shotType, "لقطة متوسطة");
  assert.equal(diversified[3].cameraAngle, "مستوى العين");
});

