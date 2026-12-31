import type {
  ForegroundBreakMode,
  GutterTheme,
  NarrationAnchor,
  PanelBeatRole,
  PanelFrameShape,
  PanelMoodMode,
  PhysicalBarrierSpec,
  StoryboardPanel,
  WebtoonTransitionType,
} from "../types/studio";
import { sanitizePositivePromptToPureEnglish, toPureEnglishVisualText } from "./promptHygiene";
import { detectPhysicalBarrierFromText } from "./smartAutomationRouter";

export interface PanelDirectionMetadata {
  transitionType: WebtoonTransitionType;
  gutterTheme: Exclude<GutterTheme, "auto">;
  gutterAfter: NonNullable<StoryboardPanel["gutterAfter"]>;
  physicalBarrier: PhysicalBarrierSpec;
  foregroundBreak: ForegroundBreakMode;
  panelMoodMode: PanelMoodMode;
  frameShape: PanelFrameShape;
  narrationAnchor: NarrationAnchor;
  beatRole: PanelBeatRole;
}

export interface ChapterLengthTier {
  id: "quick" | "standard" | "natural" | "studio";
  panelCount: number;
  labelAr: string;
  heightEstimatePx: string;
  stripsCount: number;
  readingTimeAr: string;
}

export const CHAPTER_LENGTH_TIERS: ChapterLengthTier[] = [
  { id: "quick", panelCount: 24, labelAr: "سريع (24 لوحة)", heightEstimatePx: "~14,000px", stripsCount: 8, readingTimeAr: "دقيقة" },
  { id: "standard", panelCount: 36, labelAr: "ويب تون قياسي (36 لوحة)", heightEstimatePx: "~21,000px", stripsCount: 12, readingTimeAr: "دقيقتان" },
  { id: "natural", panelCount: 42, labelAr: "مانهوا طبيعية (42 لوحة)", heightEstimatePx: "~24,500px", stripsCount: 14, readingTimeAr: "2.5 دقيقة" },
  { id: "studio", panelCount: 60, labelAr: "استوديو كامل (60 لوحة)", heightEstimatePx: "~34,000px", stripsCount: 20, readingTimeAr: "3.5 دقيقة" },
];

export function getChapterLengthTier(panelCount: number): ChapterLengthTier {
  if (panelCount >= 52) return CHAPTER_LENGTH_TIERS[3];
  if (panelCount >= 39) return CHAPTER_LENGTH_TIERS[2];
  if (panelCount >= 30) return CHAPTER_LENGTH_TIERS[1];
  return CHAPTER_LENGTH_TIERS[0];
}

/**
 * Classifies a panel's dramatic mood mode (normal, imagination, flashback, comedic-chibi, system-ui, media-feed)
 * from its text, timeline mode, and bubbles — zero extra user toggles needed.
 */
export function inferPanelMoodMode(panel: StoryboardPanel): PanelMoodMode {
  if (panel.panelMoodMode) return panel.panelMoodMode;
  if (panel.timelineMode === "flashback") return "flashback";
  const text = [
    panel.action,
    panel.colorMood,
    panel.lighting,
    ...(panel.bubbles || []).map((b) => `${b.kind} ${b.text || ""} ${b.register || ""}`),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (/مخيل[ةه]|يتخيل|تتخيل|تخيل|حلم|هلوس|في\s+ذهن|inner\s+world|imagination|daydream|fantasy\s+cut/.test(text)) {
    return "imagination";
  }
  if (/كوميدي|تشيبي|ساخر|مضحك|هزلي|chibi|comedic|gag\s+panel|sweatdrop/.test(text)) {
    return "comedic-chibi";
  }
  if (/بطاق[ةه]\s*نظام|اكتملت\s*المهمة|واجهة\s*النظام|system\s*window|quest\s*complete|status\s*ui/.test(text)) {
    return "system-ui";
  }
  if (/تعليقات|تغطي[ةه]\s*إعلامي|مقال|أخبار|منشور|forum|comment\s*thread|news\s*feed/.test(text)) {
    return "media-feed";
  }
  if (/ذكرى|الماضي|منذ\s*سنوات|فلاشباك|flashback|years\s*ago|memory/.test(text)) {
    return "flashback";
  }
  return "normal";
}

/**
 * Derives full Webtoon visual direction (Scott McCloud's 6 transitions, white/black/gradient/zigzag gutters,
 * physical barrier continuity, narration box bridge overlap, and frame shape) deterministically from panel context.
 */
export function derivePanelDirectionDefaults(
  panel: StoryboardPanel,
  prevPanel?: StoryboardPanel | null,
): PanelDirectionMetadata {
  const haystack = [
    panel.action,
    panel.englishVisualPrompt,
    panel.shotType,
    panel.cameraAngle,
    panel.lighting,
    panel.colorMood,
    panel.handAndPropAction,
    ...(panel.bubbles || []).map((b) => b.text || ""),
  ]
    .filter(Boolean)
    .join(" ");

  const panelMoodMode = inferPanelMoodMode(panel);
  const prevMoodMode = prevPanel ? inferPanelMoodMode(prevPanel) : "normal";

  const detectedBarrier =
    panel.physicalBarrier && panel.physicalBarrier.type !== "none"
      ? panel.physicalBarrier
      : detectPhysicalBarrierFromText(haystack);

  // Determine Scott McCloud panel-to-panel transition type
  let transitionType: WebtoonTransitionType = panel.transitionType || "action-to-action";
  if (!panel.transitionType) {
    if (!prevPanel) {
      transitionType = "aspect-to-aspect";
    } else if (panelMoodMode !== prevMoodMode) {
      transitionType =
        panelMoodMode === "comedic-chibi" ||
        panelMoodMode === "imagination" ||
        prevMoodMode === "comedic-chibi"
          ? "non-sequitur"
          : "scene-to-scene";
    } else if (prevPanel.environmentId && panel.environmentId && prevPanel.environmentId !== panel.environmentId) {
      transitionType = "scene-to-scene";
    } else if (/(?:عين|نظرة|يرتعش|دموع|ابتسامة|finger|eyes|breath|tear|micro|slow)/i.test(haystack)) {
      transitionType = "moment-to-moment";
    } else if (detectedBarrier.type !== "none" || /OTS|فوق الكتف|رد فعل|حوار|dialogue|conversation/i.test(haystack)) {
      transitionType = "subject-to-subject";
    } else if (/واسعة|تأسيس|بانوراما|establishing|atmosphere|alley|lobby|exterior/i.test(haystack)) {
      transitionType = "aspect-to-aspect";
    } else {
      transitionType = "action-to-action";
    }
  }

  // Gutter theme driven by dramatic tone, dark/night mood, flashback, and tonal shifts
  let gutterTheme: Exclude<GutterTheme, "auto"> =
    panel.gutterTheme && panel.gutterTheme !== "auto" ? panel.gutterTheme : "white";
  if (!panel.gutterTheme || panel.gutterTheme === "auto") {
    const isDarkTone =
      panelMoodMode === "flashback" ||
      panel.timelineMode === "future" ||
      /مظلم|عتمة|ليل|ظلام|توتر|خطر|رعب|دماء|غضب|صدمة|dark|night|shadow|noir|dread|void|tense/.test(
        haystack.toLowerCase(),
      );
    const prevWasDark =
      prevPanel &&
      /مظلم|عتمة|ليل|ظلام|توتر|خطر|رعب|dark|night|shadow|noir/.test(
        `${prevPanel.lighting || ""} ${prevPanel.colorMood || ""}`.toLowerCase(),
      );
    if (prevPanel && prevMoodMode === "comedic-chibi" && panelMoodMode !== "comedic-chibi") {
      gutterTheme = "zigzag";
    } else if (prevPanel && !prevWasDark && isDarkTone && transitionType === "scene-to-scene") {
      gutterTheme = "stepped-dark-white";
    } else if (prevPanel && transitionType === "scene-to-scene" && isDarkTone) {
      gutterTheme = "gradient";
    } else if (isDarkTone) {
      gutterTheme = "black";
    } else {
      gutterTheme = "white";
    }
  }

  // Vertical spacing mapped directly from transition velocity
  const gutterAfter: NonNullable<StoryboardPanel["gutterAfter"]> =
    panel.gutterAfter ||
    (transitionType === "moment-to-moment" || transitionType === "action-to-action"
      ? "tight"
      : transitionType === "scene-to-scene" || transitionType === "non-sequitur"
        ? "dramatic"
        : "normal");

  // Frame shape by action energy, gutter theme, reveal staging, and mode
  const hayLower = haystack.toLowerCase();
  const prevDiffContext = Boolean(
    prevPanel &&
      (prevPanel.environmentId !== panel.environmentId ||
        (prevPanel.lighting || "") !== (panel.lighting || "")),
  );
  const frameShape: PanelFrameShape =
    panel.frameShape ||
    (panelMoodMode === "system-ui"
      ? "chamfered"
      : panelMoodMode === "imagination"
        ? "borderless"
        : gutterTheme === "stepped-dark-white"
          ? "stepped-cut"
          : /مواجهة|خصم|تحدي|اشتباك|وجها لوجه|وجهاً لوجه|duel|confront|standoff|face[-\s]?off|rival/.test(hayLower)
            ? "diagonal-clash"
            : /انفجار|صدام|سيف|كسر|تمزق|ضربة قاضية|slash|impact|explode|clash|shatter/.test(hayLower)
              ? "diagonal-slash"
              : /(?:شريط\s*عيون|شريط\s*عين|تتسع\s*عينا?[هها]|اتسعت\s*عينا?[هها]|عيناه\s*بصدمة|eye[-\s]?slit|extreme\s+close[-_\s]?up\s+(?:on|of)\s+eyes|macro\s+eyes|لقطة\s*فائقة\s*القرب\s*على\s*العينين)/i.test(hayLower) &&
                  !/واسعة|بانوراما|wide/i.test(hayLower)
                ? "eye-slit"
                : /في نفس اللحظة|في الأثناء|تزامن|لقطة تفصيل|مفاتيح|قبضة|خطوة|simultaneous|meanwhile|detail insert/.test(hayLower) ||
                    (panel.isHeroPropShot && prevDiffContext)
                  ? "corner-overlap"
                  : /يظهر من|يطل|خلفه|يقترب ظل|ظل.*خلف|peek|looming|emerges/.test(hayLower)
                    ? "peek-overlap"
                    : prevPanel &&
                        transitionType === "subject-to-subject" &&
                        /رد سريع|يرد|تقاطع|حوار|retort|exchange|dialogue/.test(hayLower) &&
                        !prevPanel.frameShape
                      ? "stagger-pair"
                      : transitionType === "moment-to-moment" && prevDiffContext
                        ? "inset-overlap"
                        : /ركض|ضرب|مائلة|dutch|action|chase|sprint/.test(hayLower)
                          ? "slanted"
                          : "rect");

  const hasNarration = (panel.bubbles || []).some((b) => b.kind === "narration" && (b.text || "").trim());
  const hasSfx = (panel.bubbles || []).some((b) => b.kind === "sfx" && (b.text || "").trim());

  const foregroundBreak: ForegroundBreakMode =
    panel.foregroundBreak ||
    (detectedBarrier.type === "glass-partition" || detectedBarrier.type === "window-rain"
      ? "glass-reflection"
      : hasSfx && gutterTheme === "black"
        ? "sfx-bridge"
        : hasNarration && (transitionType === "scene-to-scene" || transitionType === "aspect-to-aspect")
          ? "narration-bridge"
          : "none");

  const narrationAnchor: NarrationAnchor =
    panel.narrationAnchor ||
    (hasNarration && (transitionType === "scene-to-scene" || transitionType === "aspect-to-aspect")
      ? prevPanel
        ? "top-bridge"
        : "bottom-bridge"
      : "inside");

  const beatRole: PanelBeatRole =
    panel.beatRole ||
    (detectedBarrier.type !== "none"
      ? "barrier-frame"
      : transitionType === "aspect-to-aspect"
        ? "establishing"
        : panel.isHeroPropShot
          ? "prop-insert"
          : panelMoodMode === "imagination" || /رد فعل|reaction/.test(haystack.toLowerCase())
            ? "reaction"
            : /صدمة|يكشف|reveal|twist/.test(haystack.toLowerCase())
              ? "reveal"
              : "movement");

  return {
    transitionType,
    gutterTheme,
    gutterAfter,
    physicalBarrier: detectedBarrier,
    foregroundBreak,
    panelMoodMode,
    frameShape,
    narrationAnchor,
    beatRole,
  };
}

/**
 * Compiles explicit English continuity instructions for physical barriers (e.g. glass partitions,
 * rusted gates, rainy windowpanes) so image generators never teleport characters across dividers.
 */
export function buildPhysicalBarrierPromptClause(barrier?: PhysicalBarrierSpec | null): string {
  if (!barrier || barrier.type === "none") return "";
  const parts: string[] = [];
  if (barrier.continuityRuleEn?.trim()) {
    parts.push(barrier.continuityRuleEn.trim());
  }
  if (barrier.characterSides && Object.keys(barrier.characterSides).length > 0) {
    const sideStr = Object.entries(barrier.characterSides)
      .map(([name, side]) => `${name} stays strictly ${side} the ${barrier.labelAr || barrier.type}`)
      .join(", ");
    parts.push(`Spatial side lock: ${sideStr}.`);
  }
  return parts.join(" ");
}

/**
 * Smarter local varied-angle beat expansion (fallback when AI director is offline):
 * Unlike the old identical 2-template reaction loop, it picks cinematic varied beats
 * based on the anchor's actual action, props, physical barrier, and role.
 */
export function buildSmartLocalContinuationBeats(
  anchorPanel: StoryboardPanel,
  count: 1 | 2 = 2,
): StoryboardPanel[] {
  const makeId = (suffix: string) =>
    `pan-ext-${Date.now().toString(36)}-${suffix}-${Math.random().toString(36).slice(2, 6)}`;
  const dir = derivePanelDirectionDefaults(anchorPanel, null);
  const barrierClause = buildPhysicalBarrierPromptClause(dir.physicalBarrier);
  const moodEn = toPureEnglishVisualText(anchorPanel.lighting, "consistent dramatic atmospheric lighting");

  const hasBarrier = dir.physicalBarrier.type !== "none";
  const isOutdoorOrMovement = /ركض|سيارة|زقاق|بوابة|مشي|انسل|يدخل|يخرج|run|car|alley|gate|walk|enter/i.test(
    `${anchorPanel.action} ${anchorPanel.englishVisualPrompt}`,
  );
  const isPropHeavy =
    Boolean(anchorPanel.activePropId) ||
    /هاتف|شاشة|مفتاح|مستند|ملف|تذكرة|ساعة|phone|screen|key|dossier|ticket|clock/i.test(
      `${anchorPanel.action} ${anchorPanel.handAndPropAction || ""}`,
    );

  // First continuation beat: varies by scene type instead of fixed medium close-up reaction
  const beat1: StoryboardPanel = {
    ...anchorPanel,
    id: makeId("b1"),
    orderIndex: anchorPanel.orderIndex + 1,
    shotType: isPropHeavy
      ? "لقطة فائقة القرب"
      : hasBarrier
        ? "لقطة فوق الكتف"
        : isOutdoorOrMovement
          ? "زاوية منخفضة"
          : "لقطة متوسطة قريبة",
    cameraAngle: isPropHeavy
      ? "زاوية علوية مائلة على اليد والمقتنى"
      : hasBarrier
        ? "من خلف الحاجز نحو الشخصية"
        : isOutdoorOrMovement
          ? "زاوية تتبّع منخفضة مع حركة"
          : "زاوية مستوى العين مائلة قليلًا",
    transitionType: isPropHeavy ? "moment-to-moment" : isOutdoorOrMovement ? "action-to-action" : "subject-to-subject",
    gutterTheme: dir.gutterTheme,
    gutterAfter: "tight",
    physicalBarrier: dir.physicalBarrier,
    panelMoodMode: dir.panelMoodMode,
    frameShape: isOutdoorOrMovement ? "slanted" : "rect",
    beatRole: isPropHeavy ? "prop-insert" : hasBarrier ? "barrier-frame" : "movement",
    action: isPropHeavy
      ? `تركيز بصري دقيق على الغرض المحوري في نفس اللقطة: ${anchorPanel.handAndPropAction || anchorPanel.action}`.slice(0, 240)
      : hasBarrier
        ? `زاوية تفصل بين الجانبين عبر ${dir.physicalBarrier.labelAr || "الحاجز الفيزيائي"} دون تغيير مواقع الشخصيات`.slice(0, 240)
        : isOutdoorOrMovement
          ? `متابعة حركية ديناميكية لنفس الخطوة في نفس المكان: ${anchorPanel.resultingState || anchorPanel.action}`.slice(0, 240)
          : `رد فعل تعبيري صادق وتصاعد توتر بعد اللقطة السابقة: ${anchorPanel.resultingState || anchorPanel.action}`.slice(0, 240),
    priorState: anchorPanel.resultingState || anchorPanel.action,
    resultingState: "تصعيد إيقاع اللقطة مع الحفاظ التام على الجغرافيا والإضاءة",
    englishVisualPrompt: sanitizePositivePromptToPureEnglish(
      `${
        isPropHeavy
          ? "Extreme close-up detail insert shot focusing on key prop and hand interaction in the exact same setting"
          : hasBarrier
            ? "Over-the-shoulder framing looking past the physical barrier preserving character separation"
            : isOutdoorOrMovement
              ? "Dynamic low-angle tracking action frame showing forward momentum and footstep/body shift in the same space"
              : "Medium close-up subtle emotional reaction shot continuing seamlessly from previous beat"
      }, ${moodEn}${barrierClause ? `. ${barrierClause}` : ""}`,
    ),
    imageUrl: null,
    imageUpdatedAt: undefined,
    panelFormat: anchorPanel.panelFormat === "splash" ? "vertical" : anchorPanel.panelFormat,
    approvalStatus: "pending",
    seed: (anchorPanel.seed || 420000) + 19,
    bubbles: [],
    qualityAudit: undefined,
    gateStatus: undefined,
    recoveryStrategy: undefined,
    autoRetryCount: 0,
  };

  if (count === 1) return [beat1];

  // Second continuation beat: atmospheric/reveal/eye-level punctuation beat
  const beat2: StoryboardPanel = {
    ...anchorPanel,
    id: makeId("b2"),
    orderIndex: anchorPanel.orderIndex + 2,
    shotType: hasBarrier ? "لقطة قريبة" : isOutdoorOrMovement ? "لقطة واسعة" : "لقطة فائقة القرب",
    cameraAngle: hasBarrier
      ? "زاوية عكسية خفيفة مع انعكاس خافت"
      : isOutdoorOrMovement
        ? "زاوية تأسيسية أوسع لعمق المكان"
        : "تركيز ضيق على العينين أو ملامح الترقّب",
    transitionType: isOutdoorOrMovement ? "aspect-to-aspect" : "moment-to-moment",
    gutterTheme: dir.gutterTheme,
    gutterAfter: dir.gutterAfter === "tight" ? "normal" : dir.gutterAfter,
    physicalBarrier: dir.physicalBarrier,
    panelMoodMode: dir.panelMoodMode,
    foregroundBreak: dir.physicalBarrier.reflective ? "glass-reflection" : dir.foregroundBreak,
    frameShape: "rect",
    beatRole: isOutdoorOrMovement ? "establishing" : "reveal",
    action: hasBarrier
      ? `تثبيت النظرة والانعكاس الخافت عبر ${dir.physicalBarrier.labelAr || "الحاجز"} قبل الانتقال`.slice(0, 240)
      : isOutdoorOrMovement
        ? `لقطة تتنفس بالجو المحيط وتكشف عمق المكان بعد الحركة: ${anchorPanel.action}`.slice(0, 240)
        : `توقف درامي قصير على العينين وتثبيت الإحساس قبل المشهد التالي`.slice(0, 240),
    priorState: beat1.resultingState,
    resultingState: "تهيئة بصرية وانتقال مانهوا طبيعي نحو اللقطة القادمة",
    englishVisualPrompt: sanitizePositivePromptToPureEnglish(
      `${
        hasBarrier
          ? "Intimate close-up through subtle glass or barrier reflection, sharp focused eyes, persistent physical divider"
          : isOutdoorOrMovement
            ? "Atmospheric wide environment depth shot revealing mood, scale, and quiet suspense around the character"
            : "Dramatic narrow horizontal eye-level extreme close-up capturing tension and silent resolve"
      }, ${moodEn}${barrierClause ? `. ${barrierClause}` : ""}`,
    ),
    imageUrl: null,
    imageUpdatedAt: undefined,
    panelFormat: anchorPanel.panelFormat === "splash" ? "vertical" : anchorPanel.panelFormat,
    approvalStatus: "pending",
    seed: (anchorPanel.seed || 420000) + 41,
    bubbles: [],
    qualityAudit: undefined,
    gateStatus: undefined,
    recoveryStrategy: undefined,
    autoRetryCount: 0,
  };

  return [beat1, beat2];
}

/**
 * Allocates 0, 1, or 2 follow-up beats per anchor panel to reach a clean target total
 * (default 24 panels = 8×3 strips, or 39 panels = 13×3 strips) based on each anchor's dramatic weight,
 * keeping quiet transitional moments tight instead of padding every scene equally.
 */
export function allocateSmartBeatBudget(
  anchors: StoryboardPanel[],
  targetTotal = 24,
): number[] {
  const n = anchors.length;
  if (n === 0) return [];
  const clampedTarget = Math.max(n, Math.min(n * 3, Math.round(targetTotal)));
  let extraNeeded = clampedTarget - n;
  const extras = new Array<number>(n).fill(0);
  if (extraNeeded <= 0) return extras;

  const scores = anchors.map((pan, idx) => {
    const txt = `${pan.action || ""} ${pan.handAndPropAction || ""} ${pan.colorMood || ""}`.toLowerCase();
    let score = 0;
    if (idx === 0 || idx === n - 1) score += 3; // Opening hook & cliffhanger
    if (/ركض|انفجار|صدام|ضرب|سيف|سيارة|بوابة|موقف|زقاق|run|chase|car|gate|fight|clash/.test(txt)) score += 4;
    if (/فاصل\s*زجاجي|زجاج|مطر|نافذة|glass|rain|barrier/.test(txt)) score += 3;
    if (/صدمة|يكشف|سر|رسالة|هاتف|شاشة|reveal|shock|phone|key|secret/.test(txt)) score += 3;
    if (pan.isHeroPropShot || pan.activePropId) score += 2;
    if (pan.subLandmarkId) score += 2;
    if ((pan.bubbles || []).some((b) => b.kind === "narration")) score += 1;
    return { idx, score };
  });

  scores.sort((a, b) => b.score - a.score || a.idx - b.idx);

  // First pass: give 1 extra beat to highest-weight anchors
  for (const s of scores) {
    if (extraNeeded <= 0) break;
    extras[s.idx] += 1;
    extraNeeded -= 1;
  }
  // Second pass: if still needed (e.g. target 39), give a 2nd extra beat to top anchors
  for (const s of scores) {
    if (extraNeeded <= 0) break;
    if (extras[s.idx] < 2) {
      extras[s.idx] += 1;
      extraNeeded -= 1;
    }
  }
  return extras;
}

/**
 * Enforces the pro manhwa 15%–25% dynamic editorial cut discipline on auto-generated panels:
 * prevents cutting fatigue (never 3+ special cuts back-to-back) while keeping high-impact beats.
 */
export function enforceEditorialCutBudget(panels: StoryboardPanel[]): StoryboardPanel[] {
  if (panels.length <= 3) return panels;
  const maxSpecialCuts = Math.max(2, Math.round(panels.length * 0.25));
  const out = panels.map((p) => ({ ...p }));

  let usedCuts = 0;
  let consecutiveSpecial = 0;

  for (let i = 0; i < out.length; i++) {
    const shape = out[i].frameShape || "rect";
    if (shape === "rect") {
      consecutiveSpecial = 0;
      continue;
    }
    const mode = inferPanelMoodMode(out[i]);
    const isMoodMandatory = mode === "system-ui" || mode === "imagination";
    if (!isMoodMandatory && (usedCuts >= maxSpecialCuts || consecutiveSpecial >= 2)) {
      out[i].frameShape = "rect";
      consecutiveSpecial = 0;
      continue;
    }
    usedCuts += 1;
    consecutiveSpecial += 1;
  }

  return out;
}

/**
 * Prevents monotonous Webtoon pacing where 3+ consecutive panels repeat the exact same
 * shotType + cameraAngle, while respecting approved panels, hero prop inserts, and mood modes.
 */
export function enforceWebtoonShotRhythm(panels: StoryboardPanel[]): StoryboardPanel[] {
  if (panels.length < 3) return panels;
  const out = panels.map((p) => ({ ...p }));
  const shotKey = (p: Pick<StoryboardPanel, "shotType" | "cameraAngle">): string =>
    `${(p.shotType || "").trim().toLowerCase()}|${(p.cameraAngle || "").trim().toLowerCase()}`;

  for (let i = 2; i < out.length; i++) {
    const cur = out[i];
    if (cur.approvalStatus === "approved" || cur.isHeroPropShot) continue;
    const mode = cur.panelMoodMode || inferPanelMoodMode(cur);
    if (mode === "system-ui" || mode === "imagination") continue;

    const kCur = shotKey(cur);
    if (!kCur || kCur === "|") continue;
    if (kCur !== shotKey(out[i - 1]) || kCur !== shotKey(out[i - 2])) continue;

    const rawSignal = `${cur.shotType || ""} ${cur.cameraAngle || ""} ${cur.action || ""} ${cur.handAndPropAction || ""}`.toLowerCase();
    const hasPropCue = Boolean(cur.activePropId) || /هاتف|مفتاح|ملف|تذكرة|ساعة|جوال|شاشة|phone|key|file|ticket|watch/.test(rawSignal);
    const isWide = /واسع|تأسيس|بانوراما|wide|establish/.test(rawSignal);
    const isMultiCast = (cur.characterIds || []).length >= 2 || /يرد|حوار|مواجهة|رد|تقاطع/.test(rawSignal);

    let nextShot = "لقطة قريبة";
    let nextAngle = "زاوية منخفضة طفيفة";
    if (hasPropCue) {
      nextShot = "لقطة قريبة";
      nextAngle = "زاوية مائلة على اليد والمقتنى";
    } else if (isWide) {
      nextShot = "لقطة متوسطة";
      nextAngle = "زاوية ثلاثة أرباع";
    } else if (isMultiCast) {
      nextShot = "لقطة متوسطة فوق الكتف";
      nextAngle = "زاوية عكسية خفيفة";
    }

    if (`${nextShot.toLowerCase()}|${nextAngle.toLowerCase()}` === kCur) {
      nextShot = "لقطة قريبة";
      nextAngle = "زاوية عكسية طفيفة";
    }

    out[i] = {
      ...cur,
      shotType: nextShot,
      cameraAngle: nextAngle,
    };
  }

  return out;
}

