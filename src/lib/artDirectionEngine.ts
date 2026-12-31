import type {
  ChapterEntry,
  ChapterScenePlan,
  ColorScriptLutTone,
  LightVectorDirection,
  SceneColorScript,
  SceneLightVector,
  StoryboardPanel,
  StudioProject,
  WearLedgerEntry,
} from "../types/studio";
import { buildProGutterHeightPx } from "./studioCraftUpgrade";
import {
  derivePanelDirectionDefaults,
  enforceEditorialCutBudget,
} from "./smartChapterDirector";
import { applyAutoReactionStickersToPanels } from "./reactionStickers";

export interface ScrollFoldIssue {
  panelId: string;
  orderIndex: number;
  severity: "info" | "warn";
  code:
    | "repeated-shot"
    | "long-bubble"
    | "missing-cliffhanger-pause"
    | "flat-layout-rhythm"
    | "missing-sfx-opportunity";
  messageAr: string;
  suggestionAr: string;
}

export interface ScrollFoldReport {
  totalEstimatedHeightPx: number;
  estimatedFolds: number;
  score: number;
  issues: ScrollFoldIssue[];
}

export const LIGHT_DIRECTION_LABELS_AR: Record<LightVectorDirection, string> = {
  "top-left": "أعلى اليسار",
  "top-right": "أعلى اليمين",
  overhead: "علوي مباشر",
  "side-left": "جانبي يسار",
  "side-right": "جانبي يمين",
  backlit: "خلفي (إضاءة حافة)",
  "bottom-up": "سفلي درامي",
};

const LIGHT_DIRECTION_EN: Record<LightVectorDirection, string> = {
  "top-left": "upper-left key light casting shadows toward lower-right",
  "top-right": "upper-right key light casting shadows toward lower-left",
  overhead: "harsh overhead downward key light casting crisp vertical shadows",
  "side-left": "strong left-side cross light carving half-shadow across faces",
  "side-right": "strong right-side cross light carving half-shadow across faces",
  backlit: "strong rear backlit rim light outlining silhouettes against dark foreground",
  "bottom-up": "upward dramatic under-lighting glowing beneath chin and eyes",
};

export const COLOR_SCRIPT_PRESETS: Record<ColorScriptLutTone, SceneColorScript> = {
  "daylight-clean": {
    paletteHex: "#dce8f5",
    accentHex: "#3b82f6",
    moodLabelAr: "نهاري نقي",
    lutTone: "daylight-clean",
  },
  "noir-cold": {
    paletteHex: "#0f172a",
    accentHex: "#38bdf8",
    moodLabelAr: "ليلي بارد / توتر",
    lutTone: "noir-cold",
  },
  "rain-slate": {
    paletteHex: "#24303e",
    accentHex: "#7dd3fc",
    moodLabelAr: "رمادي رطب / مطر",
    lutTone: "rain-slate",
  },
  "amber-memory": {
    paletteHex: "#4a331d",
    accentHex: "#f59e0b",
    moodLabelAr: "ذكرى دافئة",
    lutTone: "amber-memory",
  },
  "crimson-shock": {
    paletteHex: "#3b1019",
    accentHex: "#f43f5e",
    moodLabelAr: "ذروة / خطر قرمزي",
    lutTone: "crimson-shock",
  },
  "twilight-indigo": {
    paletteHex: "#231f42",
    accentHex: "#a78bfa",
    moodLabelAr: "غسق / غموض",
    lutTone: "twilight-indigo",
  },
};

export function inferSceneColorScriptLocal(scene: ChapterScenePlan): SceneColorScript {
  if (scene.colorScript) return scene.colorScript;
  const blob = `${scene.title} ${scene.locationName} ${scene.timeOfDay} ${scene.conflict} ${scene.sideLandmarkNotes || ""}`.toLowerCase();
  if (scene.timelineMode === "flashback" || /ذكرى|ماضي|سنوات|flashback|memory/.test(blob)) {
    return COLOR_SCRIPT_PRESETS["amber-memory"];
  }
  if (/صدمة|خطر|دم|انفجار|ذروة|قتال|خيانة|كمين|shock|blood|fight|danger/.test(blob)) {
    return COLOR_SCRIPT_PRESETS["crimson-shock"];
  }
  if (/مطر|رطب|ضباب|زجاج|مبلل|rain|wet|fog|storm/.test(blob)) {
    return COLOR_SCRIPT_PRESETS["rain-slate"];
  }
  if (/ليل|عتمة|مظلم|موقف|زقاق|مهجور|night|dark|alley|parking|abandoned/.test(blob)) {
    return COLOR_SCRIPT_PRESETS["noir-cold"];
  }
  if (/غسق|مساء|غموض|سر|twilight|dusk|evening|mystery/.test(blob)) {
    return COLOR_SCRIPT_PRESETS["twilight-indigo"];
  }
  return COLOR_SCRIPT_PRESETS["daylight-clean"];
}

export function inferSceneLightVectorLocal(scene: ChapterScenePlan): SceneLightVector {
  if (scene.lightVector) return scene.lightVector;
  const blob = `${scene.title} ${scene.locationName} ${scene.timeOfDay} ${scene.conflict} ${scene.sideLandmarkNotes || ""} ${(scene.requiredProps || []).join(" ")}`.toLowerCase();
  if (/هاتف|شاشة|جوال|مضيء|phone|screen|glow/.test(blob)) {
    return {
      direction: "bottom-up",
      colorAr: "أزرق شاشة بارد",
      colorEn: "cool blue-white screen glow",
      labelAr: `${LIGHT_DIRECTION_LABELS_AR["bottom-up"]} — أزرق شاشة بارد`,
    };
  }
  if (/مصباح|عمود إنارة|كشاف|فانوس|lamp|street\s*lamp|warm/.test(blob)) {
    return {
      direction: "top-left",
      colorAr: "أصفر عمود إنارة",
      colorEn: "warm sodium amber streetlamp light",
      labelAr: `${LIGHT_DIRECTION_LABELS_AR["top-left"]} — أصفر عمود إنارة`,
    };
  }
  if (/زجاج|نافذة|بوابة|ممر|باب|glass|window|gate|doorway/.test(blob)) {
    return {
      direction: "backlit",
      colorAr: "إضاءة حافة باردة",
      colorEn: "crisp cool rim light",
      labelAr: `${LIGHT_DIRECTION_LABELS_AR.backlit} — إضاءة حافة باردة`,
    };
  }
  if (/نهار|صباح|شمس|morning|noon|day/.test(blob)) {
    return {
      direction: "top-right",
      colorAr: "ضوء نهار ناعم",
      colorEn: "soft neutral daylight",
      labelAr: `${LIGHT_DIRECTION_LABELS_AR["top-right"]} — ضوء نهار ناعم`,
    };
  }
  return {
    direction: "overhead",
    colorAr: "أبيض بارد خافت",
    colorEn: "dim cool ambient light",
    labelAr: `${LIGHT_DIRECTION_LABELS_AR.overhead} — أبيض بارد خافت`,
  };
}

export function buildLightVectorPromptClause(
  lv?: SceneLightVector | null,
  options?: { preserveEnvPalette?: boolean },
): string {
  if (!lv) return "";
  if (options?.preserveEnvPalette) {
    return `LIGHT_VECTOR_LOCK: ${LIGHT_DIRECTION_EN[lv.direction]}. Keep exact locked background surface hues and matte local colors untouched (shadow direction only, zero color wash or heavy tint).`;
  }
  return `LIGHT_VECTOR_LOCK: ${LIGHT_DIRECTION_EN[lv.direction]} with subtle ${lv.colorEn} edge highlights (preserve exact environment palette colors without washing or recoloring walls). Maintain identical shadow side across every cut in this scene.`;
}

export function buildLutCssFilter(lut?: ColorScriptLutTone | null): string {
  switch (lut) {
    case "noir-cold":
      return "contrast(1.03) saturate(0.95)";
    case "rain-slate":
      return "contrast(1.02) saturate(0.94)";
    case "amber-memory":
      return "sepia(0.14) contrast(0.98) saturate(0.96)";
    case "crimson-shock":
      return "contrast(1.05) saturate(1.05)";
    case "twilight-indigo":
      return "contrast(1.03) saturate(0.96)";
    case "daylight-clean":
    default:
      return "";
  }
}

const WEAR_PATTERNS: Array<{
  rx: RegExp;
  conditionAr: string;
  conditionEn: string;
}> = [
  { rx: /مبلل|رطب|غارق بالماء|مطر|wet|soaked|drenched/i, conditionAr: "ملابس مبللة بالمطر", conditionEn: "rain-dampened wet clothing fabric" },
  { rx: /جرح|خدش|نزف|دم|مصاب|injured|bleeding|scar|wound|scratch/i, conditionAr: "خدش أو جرح ظاهر", conditionEn: "visible fresh facial/hand scratch and slight bruise" },
  { rx: /ممزق|تمزق|تقطع|torn|ripped/i, conditionAr: "ملابس ممزقة", conditionEn: "slightly torn weathered sleeve or hem" },
  { rx: /غبار|طين|اتساخ|وحل|mud|dust|dirty/i, conditionAr: "آثار غبار أو طين على الملابس", conditionEn: "light dust and mud scuffs on lower jacket and shoes" },
  { rx: /هاتف\s*(?:مكسور|متشقق)|شاشة\s*مكسورة|cracked\s+phone/i, conditionAr: "شاشة هاتف متشققة", conditionEn: "cracked smartphone glass screen" },
  { rx: /محروق|دخان|رماد|burn|ash|soot/i, conditionAr: "آثار دخان أو رماد", conditionEn: "subtle soot smudges on face and collar" },
];

export function extractWearLedgerLocal(
  project: StudioProject,
  chapter: ChapterEntry,
): WearLedgerEntry[] {
  const existing = [...(project.characterWearLedger || [])];
  const existingKeys = new Set(
    existing.filter((e) => e.active).map((e) => `${e.characterId}::${e.conditionAr}`),
  );
  const textCorpus = [
    chapter.revisions.find((r) => r.id === chapter.activeRevisionId)?.text || "",
    ...(chapter.panels || []).map((p) => `${p.action} ${p.resultingState || ""} ${p.outfitNotes || ""}`),
  ].join("\n");

  const added: WearLedgerEntry[] = [];
  for (const ch of project.characters || []) {
    const names = [ch.canonicalName, ...(ch.aliases || [])].filter(Boolean);
    const sentences = textCorpus
      .split(/[.،!\n؟]+/)
      .filter((s) => names.some((nm) => nm.length >= 2 && s.includes(nm)));
    const charContext = sentences.join(" ");
    if (!charContext) continue;
    for (const pat of WEAR_PATTERNS) {
      if (!pat.rx.test(charContext)) continue;
      const key = `${ch.id}::${pat.conditionAr}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      added.push({
        id: `wear-${ch.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        characterId: ch.id,
        characterName: ch.canonicalName,
        conditionAr: pat.conditionAr,
        conditionEn: pat.conditionEn,
        fromChapter: chapter.number,
        active: true,
      });
    }
  }
  return added;
}

export function buildWearLedgerPromptClause(
  project: StudioProject,
  chapterNumber: number,
  characterIds: string[],
): string {
  const activeEntries = (project.characterWearLedger || []).filter(
    (e) => e.active && e.fromChapter <= chapterNumber && characterIds.includes(e.characterId),
  );
  if (activeEntries.length === 0) return "";
  return `CUMULATIVE_WEAR_LOCK: ${activeEntries
    .map((e) => `${e.characterName} keeps ${e.conditionEn}`)
    .join("; ")}.`;
}

function suggestContextualSfxForPanel(panel: StoryboardPanel): string | null {
  const txt = `${panel.action || ""} ${panel.handAndPropAction || ""}`;
  if ((panel.bubbles || []).some((b) => b.kind === "sfx")) return null;
  if (/تحطم|انكسر|تشقق|زجاج|باب|بوابة|صدئ|crack|shatter|creak/i.test(txt)) return "كراااك!";
  if (/انفجار|ضربة|صدام|ارتطم|سقوط|صفع|boom|slam|impact|crash/i.test(txt)) return "بااام!";
  if (/ساعة|توقيت|انتظار|دقيقة|ثانية|clock|tick|timer/i.test(txt)) return "تِك.. تِك";
  if (/بخار|دخان|مطر|هواء|ريح|صمت|steam|hiss|rain|wind/i.test(txt)) return "هسس!";
  return null;
}

export function analyzeScrollFoldAndRhythm(chapter: ChapterEntry): ScrollFoldReport {
  const panels = chapter.panels || [];
  const issues: ScrollFoldIssue[] = [];
  let totalHeight = 0;
  const nonVerticalCount = panels.filter((p) => p.panelFormat && p.panelFormat !== "vertical").length;

  panels.forEach((p, idx) => {
    const h =
      p.panelFormat === "splash"
        ? 1100
        : p.panelFormat === "wide"
          ? 420
          : p.splitPosition === "left" || p.splitPosition === "right"
            ? 500
            : 760;
    const gutter = buildProGutterHeightPx(p.gutterAfter);
    totalHeight += h + gutter;

    const prev = idx > 0 ? panels[idx - 1] : null;
    if (prev && prev.shotType && p.shotType && prev.shotType === p.shotType) {
      issues.push({
        panelId: p.id,
        orderIndex: p.orderIndex,
        severity: "warn",
        code: "repeated-shot",
        messageAr: `اللوحة ${p.orderIndex} تكرّر نفس حجم اللقطة (${p.shotType}) مباشرة بعد اللوحة ${prev.orderIndex}.`,
        suggestionAr: "بدّل زاوية الكاميرا أو اجعل اللوحة عريضة/قريبة لتجديد إيقاع التمرير.",
      });
    }

    const longBubble = (p.bubbles || []).find((b) => b.kind !== "sfx" && (b.text || "").trim().length > 125);
    if (longBubble) {
      issues.push({
        panelId: p.id,
        orderIndex: p.orderIndex,
        severity: "warn",
        code: "long-bubble",
        messageAr: `اللوحة ${p.orderIndex} تحتوي فقاعة نصية طويلة قد تُرهق القارئ على الهاتف.`,
        suggestionAr: "قسّم الجملة إلى فقاعتين متتابعتين أو انقل جزءاً لمربع سرد قصير.",
      });
    }

    const sfxIdea = suggestContextualSfxForPanel(p);
    if (sfxIdea && idx < 18) {
      issues.push({
        panelId: p.id,
        orderIndex: p.orderIndex,
        severity: "info",
        code: "missing-sfx-opportunity",
        messageAr: `اللوحة ${p.orderIndex} مناسبة لمؤثر صوتي تلقائي (${sfxIdea}).`,
        suggestionAr: `أضف المؤثر الصوتي «${sfxIdea}» لرفع حيوية التمرير.`,
      });
    }
  });

  if (panels.length >= 6 && nonVerticalCount === 0) {
    issues.push({
      panelId: panels[0].id,
      orderIndex: panels[0].orderIndex,
      severity: "info",
      code: "flat-layout-rhythm",
      messageAr: "كل لوحات الفصل حالياً بتخطيط «عمودي» واحد فقط.",
      suggestionAr: "نوّع الإيقاع تلقائياً بإضافة لقطة «عريض 16:9» للتأسيس أو «ذروة 5:12» للنهاية.",
    });
  }

  if (panels.length >= 3) {
    const beforeLast = panels[panels.length - 2];
    if (beforeLast.gutterAfter !== "dramatic") {
      issues.push({
        panelId: beforeLast.id,
        orderIndex: beforeLast.orderIndex,
        severity: "warn",
        code: "missing-cliffhanger-pause",
        messageAr: "تفتقر اللوحة الأخيرة إلى فراغ صمت درامي طويل قبل الـ Cliffhanger.",
        suggestionAr: "ارفع الفاصل قبل اللوحة الأخيرة إلى «درامي» لزيادة التشويق.",
      });
    }
  }

  const warnCount = issues.filter((i) => i.severity === "warn").length;
  const infoCount = issues.filter((i) => i.severity === "info").length;
  const score = Math.max(45, Math.min(100, 100 - warnCount * 8 - infoCount * 2));

  return {
    totalEstimatedHeightPx: totalHeight,
    estimatedFolds: Math.max(1, Math.round(totalHeight / 700)),
    score,
    issues,
  };
}

export interface AiArtDirectionPayload {
  sceneDirections?: Array<{
    sceneIndex: number;
    lutTone: ColorScriptLutTone;
    moodLabelAr: string;
    lightDirection: LightVectorDirection;
    lightColorAr: string;
    lightColorEn: string;
  }>;
  wearUpdates?: Array<{
    characterName: string;
    conditionAr: string;
    conditionEn: string;
  }>;
}

export function mergeAiArtDirectionIntoProject(
  project: StudioProject,
  chapter: ChapterEntry,
  payload: AiArtDirectionPayload | null | undefined,
): {
  project: StudioProject;
  chapter: ChapterEntry;
  aiWearAdded: number;
  aiScenesUpdated: number;
} {
  if (!payload) {
    return { project, chapter, aiWearAdded: 0, aiScenesUpdated: 0 };
  }

  let aiScenesUpdated = 0;
  const dirByIndex = new Map<number, NonNullable<AiArtDirectionPayload["sceneDirections"]>[number]>();
  for (const d of payload.sceneDirections || []) {
    if (d && typeof d.sceneIndex === "number") dirByIndex.set(d.sceneIndex, d);
  }

  const nextScenes = (chapter.plan?.scenes || []).map((sc, idx) => {
    const match = dirByIndex.get(idx + 1) || dirByIndex.get(idx);
    if (!match) return sc;
    const preset = COLOR_SCRIPT_PRESETS[match.lutTone] || COLOR_SCRIPT_PRESETS["daylight-clean"];
    const dirLabel = LIGHT_DIRECTION_LABELS_AR[match.lightDirection] || LIGHT_DIRECTION_LABELS_AR.overhead;
    aiScenesUpdated += 1;
    return {
      ...sc,
      colorScript: {
        paletteHex: preset.paletteHex,
        accentHex: preset.accentHex,
        moodLabelAr: match.moodLabelAr?.trim() || preset.moodLabelAr,
        lutTone: match.lutTone in COLOR_SCRIPT_PRESETS ? match.lutTone : preset.lutTone,
      },
      lightVector: {
        direction: match.lightDirection in LIGHT_DIRECTION_LABELS_AR ? match.lightDirection : "overhead",
        colorAr: match.lightColorAr?.trim() || "ضوء محايد",
        colorEn: match.lightColorEn?.trim() || "neutral directional light",
        labelAr: `${dirLabel} — ${match.lightColorAr?.trim() || "ضوء محايد"}`,
      },
    };
  });

  const existingLedger = [...(project.characterWearLedger || [])];
  const existingKeys = new Set(
    existingLedger.filter((e) => e.active).map((e) => `${e.characterId}::${e.conditionAr}`),
  );
  const addedWear: WearLedgerEntry[] = [];
  for (const w of payload.wearUpdates || []) {
    if (!w?.characterName || !w?.conditionAr || !w?.conditionEn) continue;
    const ch = (project.characters || []).find(
      (c) =>
        c.canonicalName === w.characterName ||
        c.canonicalName.includes(w.characterName) ||
        w.characterName.includes(c.canonicalName) ||
        (c.aliases || []).some((a) => a && (a === w.characterName || w.characterName.includes(a))),
    );
    if (!ch) continue;
    const key = `${ch.id}::${w.conditionAr.trim()}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    addedWear.push({
      id: `wear-ai-${ch.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      characterId: ch.id,
      characterName: ch.canonicalName,
      conditionAr: w.conditionAr.trim(),
      conditionEn: w.conditionEn.trim(),
      fromChapter: chapter.number,
      active: true,
    });
  }

  const nextChapter: ChapterEntry = {
    ...chapter,
    colorScriptEnabled: chapter.colorScriptEnabled ?? false,
    plan: {
      ...chapter.plan,
      scenes: nextScenes,
      updatedAt: new Date().toISOString(),
    },
  };
  const nextProject: StudioProject = {
    ...project,
    characterWearLedger: addedWear.length > 0 ? [...existingLedger, ...addedWear] : project.characterWearLedger,
    chapters: project.chapters.map((c) => (c.id === chapter.id ? nextChapter : c)),
  };

  return {
    project: nextProject,
    chapter: nextChapter,
    aiWearAdded: addedWear.length,
    aiScenesUpdated,
  };
}

export function applyAutoArtDirectionAndRhythmFix(
  project: StudioProject,
  chapter: ChapterEntry,
  options?: {
    applySfx?: boolean;
    applyLayoutVariety?: boolean;
    applyWearLedger?: boolean;
    applyVfx?: boolean;
  },
): {
  project: StudioProject;
  chapter: ChapterEntry;
  addedWearCount: number;
  addedSfxCount: number;
  adjustedLayoutsCount: number;
  addedVfxCount: number;
} {
  const applySfx = options?.applySfx !== false;
  const applyLayoutVariety = options?.applyLayoutVariety !== false;
  const applyWearLedger = options?.applyWearLedger !== false;
  const applyVfx = options?.applyVfx !== false;

  const nextScenes = (chapter.plan?.scenes || []).map((sc) => ({
    ...sc,
    colorScript: sc.colorScript || inferSceneColorScriptLocal(sc),
    lightVector: sc.lightVector || inferSceneLightVectorLocal(sc),
  }));

  let addedSfxCount = 0;
  let adjustedLayoutsCount = 0;
  let addedVfxCount = 0;
  const totalPanels = chapter.panels.length;
  const shotCycle = [
    "لقطة واسعة تأسيسية",
    "لقطة فوق الكتف (OTS)",
    "لقطة متوسطة حركية",
    "لقطة مقربة للوجه والعيون",
    "لقطة تفاصيل ماكرو (غرض/يد)",
    "لقطة زاوية منخفضة درامية",
  ];
  let prevResolvedShot = "";
  const nextPanels = chapter.panels.map((p, idx) => {
    let nextFormat = p.panelFormat || "vertical";
    let nextGutterAfter = p.gutterAfter;
    let nextBubbles = p.bubbles || [];
    let nextEffect = p.mangaEffect;
    let nextShotType = (p.shotType || "").trim();
    let nextCameraAngle = (p.cameraAngle || "").trim();

    if (applyLayoutVariety && nextShotType && prevResolvedShot && nextShotType === prevResolvedShot) {
      const alt = shotCycle.find((cand) => cand !== prevResolvedShot) || "لقطة مقربة للوجه والعيون";
      nextShotType = alt;
      adjustedLayoutsCount += 1;
    }
    if (
      applyLayoutVariety &&
      (!nextCameraAngle || nextCameraAngle === "مستوى العين" || nextCameraAngle === "eye-level") &&
      /صدمة|ارتطام|ركض|فزع|ذعر|انفجار|كمين|هرب|tilt|shock|impact/i.test(p.action)
    ) {
      nextCameraAngle = idx % 2 === 0 ? "زاوية مائلة (Dutch Angle)" : "زاوية منخفضة";
    }
    prevResolvedShot = nextShotType || p.shotType;

    // 1) Smart layout variety: establishing wide 16:9, cliffhanger splash 5:12
    if (applyLayoutVariety && totalPanels >= 6) {
      if (idx === 0 && (!p.panelFormat || p.panelFormat === "vertical") && /واسع|تأسيس|موقف|شارع|محطة|wide|establish/i.test(p.action)) {
        nextFormat = "wide";
        adjustedLayoutsCount += 1;
      } else if (idx === totalPanels - 1 && (!p.panelFormat || p.panelFormat === "vertical")) {
        nextFormat = "splash";
        adjustedLayoutsCount += 1;
      } else if (idx === totalPanels - 2 && p.gutterAfter !== "dramatic") {
        nextGutterAfter = "dramatic";
      }
    }

    // 2) Auto VFX cue when missing
    if (applyVfx && (!nextEffect || nextEffect === "none")) {
      if (/مطر|رطب|rain/i.test(p.action)) {
        nextEffect = "rain";
        addedVfxCount += 1;
      } else if (/انفجار|شرار|ضربة|sparks|impact/i.test(p.action)) {
        nextEffect = "sparks";
        addedVfxCount += 1;
      } else if (/ركض|انسل|مطاردة|sprint|chase/i.test(p.action)) {
        nextEffect = "speed-vertical";
        addedVfxCount += 1;
      }
    }

    // 3) Contextual SFX without duplicating existing SFX
    if (applySfx) {
      const sfx = suggestContextualSfxForPanel(p);
      if (sfx) {
        nextBubbles = [
          ...nextBubbles,
          {
            id: `sfx-auto-${p.id}`,
            kind: "sfx",
            speaker: "SFX",
            text: sfx,
            xPercent: 72,
            yPercent: 14,
            widthPercent: 24,
            fontSize: "lg",
            showSpeaker: false,
          },
        ];
        addedSfxCount += 1;
      }
    }

    return {
      ...p,
      shotType: nextShotType || p.shotType,
      cameraAngle: nextCameraAngle || p.cameraAngle,
      panelFormat: nextFormat,
      gutterAfter: nextGutterAfter,
      mangaEffect: nextEffect,
      bubbles: nextBubbles,
    };
  });

  // Also ensure editorial frame cuts, gutter transitions, and reaction stickers
  // are automatically populated without manual toggles when layout variety is enabled.
  const directedPanels = applyLayoutVariety
    ? applyAutoReactionStickersToPanels(
        enforceEditorialCutBudget(
          nextPanels.map((p, idx) => {
            const dir = derivePanelDirectionDefaults(p, idx > 0 ? nextPanels[idx - 1] : null);
            return {
              ...p,
              frameShape: p.frameShape || dir.frameShape,
              gutterTheme: p.gutterTheme || dir.gutterTheme,
              panelMoodMode: p.panelMoodMode || dir.panelMoodMode,
              transitionType: p.transitionType || dir.transitionType,
            };
          }),
        ),
        project,
      )
    : nextPanels;

  const newWear = applyWearLedger ? extractWearLedgerLocal(project, chapter) : [];
  const nextWearLedger =
    newWear.length > 0
      ? [...(project.characterWearLedger || []), ...newWear]
      : project.characterWearLedger;

  const nextChapter: ChapterEntry = {
    ...chapter,
    colorScriptEnabled: chapter.colorScriptEnabled ?? false,
    plan: {
      ...chapter.plan,
      scenes: nextScenes,
      updatedAt: new Date().toISOString(),
    },
    panels: directedPanels,
  };

  const nextProject: StudioProject = {
    ...project,
    characterWearLedger: nextWearLedger,
    chapters: project.chapters.map((c) => (c.id === chapter.id ? nextChapter : c)),
  };

  return {
    project: nextProject,
    chapter: nextChapter,
    addedWearCount: newWear.length,
    addedSfxCount,
    adjustedLayoutsCount,
    addedVfxCount,
  };
}
