import type {
  BackgroundExtras,
  ChapterScenePlan,
  EnvironmentEntry,
  GraspArchetype,
  PropCard,
  StoryboardPanel,
  SubLandmarkRef,
} from "../types/studio";
import type { StudioNodeType } from "../types/workflow";

/**
 * Built-in universal bilingual visual prop dictionary covering everyday,
 * investigation, fantasy, sci-fi, and modern props so an Arabic prop name never
 * turns into a vague placeholder ("detailed key story prop object").
 */
const UNIVERSAL_PROP_GLOSSARY: Array<{
  rx: RegExp;
  descEn: string;
  grasp: GraspArchetype;
}> = [
  {
    rx: /مصباح\s*يدوي|كشاف/i,
    descEn: "matte black anodized metal handheld flashlight with cylindrical grip and clear glass lens emitting focused warm beam",
    grasp: "palm-cradle",
  },
  {
    rx: /مصباح\s*زيتي|فانوس/i,
    descEn: "vintage brass oil lantern with glass globe housing a warm glowing wick flame and curved wire bail handle",
    grasp: "palm-cradle",
  },
  {
    rx: /مصباح\s*(?:مكتب|طاولة|معلق|حائط)?|مصابيح/i,
    descEn: "classic brass-and-glass illuminated lamp with warm amber shade and distinct bulb housing (strictly a lamp, NOT a weapon or blade)",
    grasp: "palm-cradle",
  },
  {
    rx: /شمعة/i,
    descEn: "wax pillar candle with soft flickering amber flame in brass holder",
    grasp: "palm-cradle",
  },
  {
    rx: /سيف|نصل/i,
    descEn: "forged steel single-edged sword with wrapped leather hilt and bronze crossguard",
    grasp: "power-grip",
  },
  {
    rx: /خنجر|سكين/i,
    descEn: "short steel dagger with riveted dark wood grip and metallic guard",
    grasp: "power-grip",
  },
  {
    rx: /سلاح|مسدس|بندقية/i,
    descEn: "dark steel service pistol with textured grip and brushed metal slide",
    grasp: "power-grip",
  },
  {
    rx: /عصا(?:\s*سحرية)?/i,
    descEn: "carved dark wooden staff with subtle bronze ferruled grip",
    grasp: "power-grip",
  },
  {
    rx: /ساعة\s*جيب/i,
    descEn: "antique brass pocket watch with Roman numeral enamel dial and fine chain link",
    grasp: "pinch",
  },
  {
    rx: /ساعة\s*يد/i,
    descEn: "classic silver-bezel analog wristwatch with dark dial and stitched leather strap",
    grasp: "rest",
  },
  {
    rx: /تذكرة/i,
    descEn: "worn cream paper transit ticket with punched circular hole and stamped date marks",
    grasp: "paper-edge",
  },
  {
    rx: /ملف|وثيقة|سجل|تقرير/i,
    descEn: "worn manila investigation dossier folder clipped with aged evidence documents",
    grasp: "paper-edge",
  },
  {
    rx: /دفتر|مذكرة/i,
    descEn: "leather-bound field notebook with worn cloth bookmark ribbon and lined cream pages",
    grasp: "palm-cradle",
  },
  {
    rx: /مخطط|خريطة|لفافة/i,
    descEn: "unfolded aged parchment architectural blueprint map with neat technical line markings",
    grasp: "paper-edge",
  },
  {
    rx: /رسالة|مظروف/i,
    descEn: "creased ivory paper envelope sealed with crimson wax stamp",
    grasp: "paper-edge",
  },
  {
    rx: /هاتف|جوال|موبايل/i,
    descEn: "modern slim matte black smartphone with glowing illuminated front display screen",
    grasp: "palm-cradle",
  },
  {
    rx: /مفتاح/i,
    descEn: "heavy antique brass skeleton key with ornate bow ring and notched bit",
    grasp: "pinch",
  },
  {
    rx: /عدسة(?:\s*مكبرة)?/i,
    descEn: "brass-rimmed optical magnifying glass with polished dark walnut handle",
    grasp: "palm-cradle",
  },
  {
    rx: /نظارة/i,
    descEn: "thin wire-rimmed spectacles with clear anti-reflective lenses",
    grasp: "pinch",
  },
  {
    rx: /حقيبة|شنطة/i,
    descEn: "weathered dark leather investigator satchel with brass buckles and stitched handle",
    grasp: "power-grip",
  },
  {
    rx: /كأس|كوب|فنجان/i,
    descEn: "matte ceramic coffee mug with warm amber liquid",
    grasp: "palm-cradle",
  },
  {
    rx: /جرعة|قارورة|زجاجة/i,
    descEn: "faceted clear glass apothecary vial sealed with cork stopper and luminous liquid inside",
    grasp: "pinch",
  },
  {
    rx: /بلورة|حجر/i,
    descEn: "translucent faceted mineral crystal shard with subtle internal refraction",
    grasp: "palm-cradle",
  },
  {
    rx: /خاتم/i,
    descEn: "engraved brushed silver signet ring with small inlaid stone",
    grasp: "pinch",
  },
  {
    rx: /عملة/i,
    descEn: "tarnished embossed gold-bronze coin with notched rim",
    grasp: "pinch",
  },
  {
    rx: /كاميرا/i,
    descEn: "vintage compact rangefinder camera with silver top plate and dark leather body",
    grasp: "palm-cradle",
  },
  {
    rx: /بوصلة/i,
    descEn: "pocket brass magnetic compass with hinged lid and glass crystal dial",
    grasp: "palm-cradle",
  },
];

export function resolvePropEnglishCue(params: {
  name: string;
  canonicalDescAr?: string;
  canonicalDescEn?: string;
}): {
  cueEn: string;
  inferredGrasp?: GraspArchetype;
  matchedGlossary: boolean;
  needsAiTranslation: boolean;
} {
  const rawEn = (params.canonicalDescEn || "").trim();
  const hasRealEnglish =
    rawEn.length >= 6 &&
    /[a-zA-Z]{3,}/.test(rawEn) &&
    !/detailed key story prop object/i.test(rawEn);

  const combinedAr = `${params.name || ""} ${params.canonicalDescAr || ""}`.trim();
  const glossaryHit = UNIVERSAL_PROP_GLOSSARY.find((item) => item.rx.test(combinedAr));

  if (hasRealEnglish) {
    return {
      cueEn: rawEn,
      inferredGrasp: glossaryHit?.grasp,
      matchedGlossary: Boolean(glossaryHit),
      needsAiTranslation: false,
    };
  }

  if (glossaryHit) {
    return {
      cueEn: glossaryHit.descEn,
      inferredGrasp: glossaryHit.grasp,
      matchedGlossary: true,
      needsAiTranslation: false,
    };
  }

  return {
    cueEn: rawEn || "",
    inferredGrasp: undefined,
    matchedGlossary: false,
    needsAiTranslation: true,
  };
}

export function classifyPropGrasp(text: string): GraspArchetype | undefined {
  const t = (text || "").toLowerCase();
  const hit = UNIVERSAL_PROP_GLOSSARY.find((item) => item.rx.test(t));
  return hit?.grasp;
}

const ARABIC_STOPWORDS = new Set([
  "ال",
  "في",
  "من",
  "على",
  "إلى",
  "الى",
  "عن",
  "مع",
  "عند",
  "بعد",
  "قبل",
  "بين",
  "القديم",
  "القديمة",
  "الجديد",
  "الجديدة",
  "الصغير",
  "الصغيرة",
  "الكبير",
  "الكبيرة",
  "الرئيسي",
  "الرئيسية",
  "جانبي",
  "جانبية",
  "مبنى",
  "منطقة",
  "مكان",
  "موقع",
]);

export function tokenizeNormalizedArabicEntity(raw: string): string[] {
  const normalized = (raw || "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[«»"'()[\]:：.,،؛!؟\-–_\/]/g, " ")
    .toLowerCase();

  return normalized
    .split(/\s+/)
    .map((tok) => tok.replace(/^(?:وال|فال|بال|كال|لل|ال)/, ""))
    .filter((tok) => tok.length >= 2 && !ARABIC_STOPWORDS.has(tok));
}

/**
 * Computes semantic/lexical similarity (0..1) between two Arabic/English asset names.
 * Used to reuse existing verified references (~70%+ match) when chapter drafts evolve.
 */
export function computeArabicVisualSimilarity(a: string, b: string): number {
  const cleanA = (a || "").trim().toLowerCase();
  const cleanB = (b || "").trim().toLowerCase();
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 1;

  const toksA = tokenizeNormalizedArabicEntity(a);
  const toksB = tokenizeNormalizedArabicEntity(b);
  if (toksA.length === 0 || toksB.length === 0) return 0;

  const setA = new Set(toksA);
  const setB = new Set(toksB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) {
      overlap += 1;
      continue;
    }
    // Partial stem match for Arabic prefixed/suffixed forms (>= 4 chars)
    if (
      t.length >= 4 &&
      Array.from(setB).some((tb) => tb.length >= 4 && (tb.includes(t) || t.includes(tb)))
    ) {
      overlap += 0.8;
    }
  }

  const unionSize = new Set([...setA, ...setB]).size;
  const minSize = Math.min(setA.size, setB.size);
  const jaccard = unionSize > 0 ? overlap / unionSize : 0;
  const containment = minSize > 0 ? overlap / minSize : 0;

  // Blend Jaccard + containment when the smaller phrase has >= 2 meaningful tokens
  if (minSize >= 2 && containment >= 0.99) {
    return Math.max(jaccard, 0.78);
  }
  return Math.max(jaccard, containment * 0.72);
}

export function findReusableSubLandmark(
  candidateName: string,
  subLandmarks: SubLandmarkRef[] | undefined,
  threshold = 0.7,
): { match: SubLandmarkRef; similarity: number } | null {
  let best: { match: SubLandmarkRef; similarity: number } | null = null;
  for (const sl of subLandmarks || []) {
    if (!sl.referenceUrl) continue;
    const sim = computeArabicVisualSimilarity(candidateName, sl.name);
    if (sim >= threshold && (!best || sim > best.similarity)) {
      best = { match: sl, similarity: sim };
    }
  }
  return best;
}

export function findReusablePropCard(
  candidateName: string,
  propCards: PropCard[] | undefined,
  threshold = 0.7,
): { match: PropCard; similarity: number } | null {
  let best: { match: PropCard; similarity: number } | null = null;
  for (const pr of propCards || []) {
    if (!pr.heroImageUrl) continue;
    const sim = computeArabicVisualSimilarity(candidateName, pr.name);
    if (sim >= threshold && (!best || sim > best.similarity)) {
      best = { match: pr, similarity: sim };
    }
  }
  return best;
}

/**
 * Dynamically determines scene background extras (crowds, patrons, guards, etc.)
 * based on the current panel action + environment + story scene, while strictly
 * respecting explicit panel overrides and true isolated/abandoned locations.
 */
export function inferDynamicPanelBackgroundExtras(
  panel: Partial<Pick<StoryboardPanel, "backgroundExtras" | "action" | "englishVisualPrompt" | "lighting">>,
  env?: Partial<Pick<EnvironmentEntry, "name" | "landmarks" | "weatherAndTime" | "defaultExtras">>,
  scene?: Partial<Pick<ChapterScenePlan, "locationName" | "conflict" | "timeOfDay">>,
): BackgroundExtras {
  if (panel.backgroundExtras !== undefined) {
    return panel.backgroundExtras;
  }
  if (env?.defaultExtras && env.defaultExtras !== "none") {
    return env.defaultExtras;
  }

  const hay = [
    panel.action,
    panel.englishVisualPrompt,
    scene?.locationName,
    scene?.conflict,
    scene?.timeOfDay,
    env?.name,
    env?.landmarks,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (!hay.trim()) return "none";

  // Strict isolation cues take precedence
  if (
    /مهجور|مغلق|موصد|سري|سرداب|قبو|زنزانة|خالي تمام|بلا مارة|غرفة خاصة|منعزل|abandoned|deserted|empty room|locked inside|secret chamber|isolated/i.test(
      hay,
    ) &&
    !/مقهى|سوق|مارة|جمهور|عابرين|حشد|مزدحم|crowd|passersby|pedestrians|busy street/i.test(hay)
  ) {
    return "none";
  }

  if (/سوق|ميدان|بازار|متاجر|باعة|market|bazaar|plaza|crowd/i.test(hay)) {
    return "busy-street-market";
  }
  if (/مقهى|حانة|مطعم|كافيه|نقابة|cafe|coffee shop|tavern|restaurant|inn|guild/i.test(hay)) {
    return "tavern-guild-patrons";
  }
  if (/ثكنة|حراسة|نقطة تفتيش|دورية|شرطة|بوابة أمنية|guard|patrol|checkpoint|barracks/i.test(hay)) {
    return "patrolling-guards";
  }
  if (/معركة|جبهة|حصار|قتال واسع|جيش|battlefield|siege|troops|warfront/i.test(hay)) {
    return "distant-battle-troops";
  }
  if (
    /مكتبة|أرشيف|هيئة|مختبر|معمل|مرصد|جامعة|أكاديمية|مكتب عام|library|archive|laboratory|observatory|academy/i.test(
      hay,
    ) &&
    !/مهجور|مغلق|رطب|متواضع/i.test(hay)
  ) {
    return "scholars-alchemists";
  }
  if (
    /شارع|رصيف|حي|مدينة|محطة عاملة|مطار|مدرسة|ممر عام|عابرين|مارة|مشاة|ركاب|street|sidewalk|city|public station|commuters|pedestrians|passersby/i.test(
      hay,
    )
  ) {
    return "silhouetted-pedestrians";
  }

  return env?.defaultExtras ?? "none";
}

export interface NodeWarningGateDecision {
  shouldBlockDownstream: boolean;
  canAttemptSelfHeal: boolean;
  reasonAr?: string;
}

const CRITICAL_GATE_NODES = new Set<StudioNodeType>([
  "reference_generator",
  "panel_image_renderer",
  "gemini_web_bridge",
  "vision_qc_gate",
  "storyboard_splitter",
  "chapter_drafter",
]);

/**
 * Evaluates whether a node ending with `status === "warning"` should trigger
 * automatic recovery, block downstream execution, or safely proceed as advisory.
 */
export function evaluateNodeWarningGate(
  nodeType: StudioNodeType,
  output: Record<string, unknown> | undefined,
  alreadySelfHealed: boolean,
): NodeWarningGateDecision {
  if (!CRITICAL_GATE_NODES.has(nodeType)) {
    return { shouldBlockDownstream: false, canAttemptSelfHeal: false };
  }

  const out = output || {};

  if (nodeType === "reference_generator") {
    if (out.skipped === true) {
      return {
        shouldBlockDownstream: true,
        canAttemptSelfHeal: false,
        reasonAr: String(out.reason || "توقف البوابة: يجب اكتمال المسودة المرجعية قبل توليد الصور."),
      };
    }
    return { shouldBlockDownstream: false, canAttemptSelfHeal: false };
  }

  if (nodeType === "gemini_web_bridge" || nodeType === "panel_image_renderer") {
    const completed = Number(out.completedCount ?? out.renderedCount ?? 0);
    const failed = Number(out.failedCount ?? 0);
    const disconnected = Boolean(out.disconnectedBail);
    if (completed <= 0 || disconnected) {
      return {
        shouldBlockDownstream: true,
        canAttemptSelfHeal: !disconnected && !alreadySelfHealed,
        reasonAr: disconnected
          ? "توقف وقائي: إضافة المتصفح غير متصلة أو لم تستلم لوحات."
          : "توقف وقائي: لم تكتمل أي صورة لوحة — تم منع التصدير والتركيب فوق لوحات فارغة.",
      };
    }
    if (failed > 0 && !alreadySelfHealed) {
      return {
        shouldBlockDownstream: false,
        canAttemptSelfHeal: true,
        reasonAr: `فشل توليد ${failed} لوحة — جارٍ تفعيل التعافي التلقائي لإعادة المحاولة.`,
      };
    }
    if (failed > 0) {
      return {
        shouldBlockDownstream: true,
        canAttemptSelfHeal: false,
        reasonAr: `توقف وقائي: بقي ${failed} لوحة فاشلة بعد محاولة التعافي التلقائي.`,
      };
    }
  }

  if (nodeType === "vision_qc_gate") {
    const inspected = Number(out.inspectedCount ?? 0);
    const reviewCount = Number(out.reviewCount ?? 0);
    if (inspected <= 0) {
      return {
        shouldBlockDownstream: true,
        canAttemptSelfHeal: false,
        reasonAr: "توقف وقائي: بوابة الفحص البصري لم تجد أي لوحات مولّدة لتدقيقها.",
      };
    }
    if (reviewCount > 0 && !alreadySelfHealed) {
      return {
        shouldBlockDownstream: false,
        canAttemptSelfHeal: true,
        reasonAr: `رصد الفحص البصري ${reviewCount} لوحة بحاجة لإصلاح — جارٍ إعادة توليدها تلقائياً.`,
      };
    }
    if (reviewCount > 0) {
      return {
        shouldBlockDownstream: true,
        canAttemptSelfHeal: false,
        reasonAr: `توقف وقائي: ما زالت ${reviewCount} لوحة تفشل في الفحص البصري بعد محاولة الإصلاح.`,
      };
    }
  }

  return {
    shouldBlockDownstream: true,
    canAttemptSelfHeal: !alreadySelfHealed,
    reasonAr: "توقف وقائي عند تحذير حرج لحماية جودة المخرجات.",
  };
}

export function canAttemptSelfHealForError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as {
    name?: string;
    creditExhausted?: boolean;
    status?: number;
    message?: string;
  };
  if (anyErr.name === "AbortError") return false;
  if (anyErr.creditExhausted) return false;
  if (anyErr.status === 402 || anyErr.status === 429 || anyErr.status === 401 || anyErr.status === 403) {
    return false;
  }
  const msg = String(anyErr.message || "");
  if (/نفاد|رصيد|حصة|quota|credit|aborted|cancelled|إلغاء/i.test(msg)) {
    return false;
  }
  return true;
}
