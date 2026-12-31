import { parseComicScript } from "./comicScriptEngine";
import { resolveCleanEnglishField } from "./promptHygiene";
import {
  ensureDistinctCharacterVisuals,
  extractPrimaryPropSubject,
  isNonHandheldEntity,
  sanitizeGraspForEntity,
} from "./styleContract";
import {
  computeArabicVisualSimilarity,
  resolvePropEnglishCue,
} from "./workflowAutoHeal";
import type {
  BackgroundExtras,
  ChapterEntry,
  CharacterEntityType,
  CharacterEntry,
  CharacterGender,
  EnvironmentAngleDescriptions,
  EnvironmentEntry,
  GraspArchetype,
  ModelRun,
  OutfitVersion,
  PropCard,
  ShotMotionRule,
  StudioProject,
  VfxOverlayAsset,
  WorldFact,
} from "../types/studio";

export interface ExtractedKnowledgeRuleInput {
  secretOrFact: string;
  knownFromChapter?: number | null;
  forbiddenPhraseHint?: string;
}

export interface ExtractedCharacterInput {
  canonicalName: string;
  aliases?: string[];
  entityType?: CharacterEntityType;
  gender?: CharacterGender;
  role?: string;
  externalGoal?: string;
  internalNeed?: string;
  flaw?: string;
  voiceNotes?: string;
  visualFixed?: Partial<CharacterEntry["visualFixed"]>;
  exclusions?: string[];
  currentItems?: string;
  knowledgeRules?: ExtractedKnowledgeRuleInput[];
}

export interface ExtractedOutfitInput {
  characterName: string;
  label: string;
  validFromChapter?: number;
  garmentCategory?: string;
  primaryColorHex?: string;
  frontDesc?: string;
  backDesc?: string;
  materialsAndColors?: string;
  conditionState?: string;
}

export interface ExtractedEnvironmentInput {
  name: string;
  compassLayout?: string;
  landmarks?: string;
  lightingDefault?: string;
  weatherAndTime?: string;
  materialsAndPalette?: string;
  stateChanges?: string;
  spatialZones?: {
    foreground?: string;
    midground?: string;
    background?: string;
  };
  movementPaths?: string;
  elevationAndScale?: string;
  sheetMode?: "single-establishing" | "multi-angle-sheet";
  sheetModeReason?: string;
  angleDescriptions?: Partial<EnvironmentAngleDescriptions>;
  defaultExtras?: BackgroundExtras;
  englishDesc?: string;
  englishLandmarks?: string;
}

export interface ExtractedPropCardInput {
  name: string;
  canonicalDescAr?: string;
  canonicalDescEn?: string;
  defaultGrasp?: GraspArchetype;
}

export interface ExtractedMotionRuleInput {
  shotName: string;
  framingCode?: string;
  cameraAngle?: string;
  narrativeUse?: string;
  axisRule?: string;
  bodyMechanics?: string;
  lensAndDepth?: string;
  continuityRule?: string;
}

export interface ExtractedFactInput {
  category: string;
  fact: string;
  validFromChapter?: number;
  sourceNote?: string;
}

export interface ExtractedBiblePayload {
  characters: ExtractedCharacterInput[];
  outfits: ExtractedOutfitInput[];
  environments: ExtractedEnvironmentInput[];
  propCards?: ExtractedPropCardInput[];
  motionRules?: ExtractedMotionRuleInput[];
  worldFacts: ExtractedFactInput[];
}

export interface BibleMergeStats {
  addedCharacters: number;
  updatedCharacters: number;
  addedOutfits: number;
  addedEnvironments: number;
  addedPropCards?: number;
  addedMotionRules: number;
  addedFacts: number;
  dedupedPropsRemoved?: number;
  dedupedVfxRemoved?: number;
  dedupedEnvironmentsRemoved?: number;
  dedupedSubLandmarksRemoved?: number;
}

const NON_CHARACTER_SPEAKERS = new Set([
  "الراوي",
  "راوي",
  "راو",
  "سرد",
  "صوت",
  "صوتي",
  "الصوتي",
  "اصوات",
  "الاصوات",
  "مؤثر",
  "المؤثر",
  "مؤثر صوتي",
  "المشهد",
  "مشهد",
  "الشخصيه",
  "شخصيه",
  "النظام",
  "نظام",
  "ملاحظه",
  "الملاحظه",
  "ملاحظات",
  "توقيت",
  "التوقيت",
  "وقت",
  "الوقت",
  "ساعه",
  "الساعه",
  "ساعات",
  "دقيقه",
  "الدقيقه",
  "دقائق",
  "الدقائق",
  "ست دقائق",
  "ثلاث دقائق",
  "ثانيه",
  "ثواني",
  "الثواني",
  "لحظه",
  "اللحظه",
  "لحظات",
  "منتصف الليل",
  "فجر",
  "الفجر",
  "ليل",
  "الليل",
  "باب",
  "الباب",
  "باب حديدي",
  "فاصل زجاجي",
  "زجاج",
  "الزجاج",
  "ركض",
  "الركض",
  "مشي",
  "المشي",
  "سقوط",
  "تاريخ",
  "التاريخ",
  "زمان",
  "الزمان",
  "حاله",
  "الحاله",
  "تاثير",
  "التاثير",
  "نبره",
  "النبره",
  "تعليق",
  "التعليق",
  "مونولوج",
  "تفكير",
  "فكره",
  "لوحه",
  "اللوحه",
  "نبضه",
  "النبضه",
  "فصل",
  "الفصل",
  "مكان",
  "المكان",
  "موقع",
  "الموقع",
  "وصف",
  "الوصف",
  "وصف بصري",
  "الوصف البصري",
  "حركه",
  "الحركه",
  "لقطه",
  "اللقطه",
  "كاميرا",
  "الكاميرا",
  "زاويه",
  "الزاويه",
  "اضاءه",
  "الاضاءه",
  "فاصل",
  "الفاصل",
  "فلاشباك",
  "انتقال",
  "رساله",
  "اشعار",
  "لاهث",
  "لاهثه",
  "لاهثا",
  "هامس",
  "هامسه",
  "هامسا",
  "صارخ",
  "صارخه",
  "صارخا",
  "مرتجف",
  "مرتعش",
  "غاضب",
  "غاضبه",
  "غاضبا",
  "هادئ",
  "متوتر",
  "باكي",
  "ساخر",
  "مبحوح",
  "خافت",
  "صامت",
  "مندهش",
  "مذعور",
  "مستعجل",
  "حزين",
  "ضاحك",
  "متحمس",
  "مجهول",
  "مجهوله",
  "متحدث",
  "احدهم",
  "الجميع",
  "صوت من الهاتف",
  "صوت داخلي",
  "صوت خافت",
  "صوت عابر",
  "صوت بعيد",
  "صوت مجهول",
  "صوت غريب",
  "صوت غامض",
  "صوت هامس",
  "نداء بعيد",
  "نداء آلي",
  "اعلان",
  "إعلان",
  "مذيع",
  "راوي",
  "الراوي",
  "حشد",
  "حشود",
  "مارة",
  "عابر",
  "عابرون",
  "همس",
  "narrator",
  "sfx",
  "system",
  "scene",
  "time",
  "timestamp",
  "timecode",
  "audio",
  "sound",
  "voice",
  "breathless",
  "panting",
  "whisper",
  "whispering",
  "shout",
  "shouting",
  "trembling",
  "caption",
  "narration",
  "monologue",
  "thought",
  "description",
  "visual",
  "action",
  "location",
  "setting",
  "camera",
  "angle",
  "shot",
  "lighting",
  "effect",
  "note",
  "notes",
  "unknown",
]);

const PLACEHOLDER_VISUAL_TOKENS = new Set([
  "",
  "unspecified age",
  "average build",
  "distinctive eyes",
  "dark hair",
  "none yet",
  "neutral earth and slate",
]);

export function normalizeArabicEntityKey(raw: string): string {
  return (raw || "")
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const NON_CHARACTER_SPEAKER_PREFIX_RX =
  /^(?:صوت|اصوات|أصوات|نداء|همس|اعلان|إعلان|مذيع|راوي|حشد|حشود|ماره|عابر|تنبيه|رساله)(?:\s+|$)/;

export function isNonCharacterSpeaker(raw: string): boolean {
  const key = normalizeArabicEntityKey(raw);
  if (!key) return true;
  if (NON_CHARACTER_SPEAKERS.has(key)) return true;
  if (NON_CHARACTER_SPEAKER_PREFIX_RX.test(key)) return true;
  if (/^\d+$/.test(key)) return true;
  return false;
}

const PROP_SYNONYM_GROUPS: string[][] = [
  ["مصباح", "اباجوره", "فانوس", "كشاف", "lamp", "lantern", "flashlight", "desk lamp"],
  ["هاتف", "جوال", "موبايل", "phone", "smartphone", "mobile"],
  ["تذكره", "بطاقه", "ticket", "pass", "card"],
  ["مستند", "ملف", "وثيقه", "ورقه", "تقرير", "اوراق", "document", "folder", "file", "paper", "report", "dossier"],
  ["لوحي", "جهاز لوحي", "تابلت", "شاشه", "tablet", "screen", "display", "pad"],
  ["ساعه", "ساعه جيب", "ساعه يد", "watch", "pocket watch", "clock"],
  ["مفتاح", "مفاتيح", "key", "keys"],
  ["دفتر", "مذكره", "يوميات", "notebook", "journal", "diary"],
  ["حقيبه", "شنطه", "bag", "satchel", "briefcase"],
  ["كوب", "كاس", "فنجان", "cup", "mug", "glass"],
  ["سلاح", "خنجر", "سكين", "سيف", "blade", "dagger", "knife", "sword"],
];

function extractPropConceptIds(input: { name?: string; canonicalDescAr?: string; canonicalDescEn?: string }): Set<string> {
  const combined = normalizeArabicEntityKey(
    `${input.name || ""} ${input.canonicalDescAr || ""} ${input.canonicalDescEn || ""}`,
  );
  const nameOnly = normalizeArabicEntityKey(input.name || "");
  const ids = new Set<string>();
  PROP_SYNONYM_GROUPS.forEach((terms, idx) => {
    // Match primarily on the name or strong explicit cue so incidental background words don't over-merge.
    const hit = terms.some((term) => {
      const nt = normalizeArabicEntityKey(term);
      if (!nt) return false;
      if (nameOnly.includes(nt)) return true;
      if (nt.length >= 5 && combined.includes(nt)) return true;
      return false;
    });
    if (hit) ids.add(`g-${idx}`);
  });
  return ids;
}

function getEnglishPropCoreTokens(input: { name?: string; canonicalDescEn?: string }): Set<string> {
  const stop = new Set([
    "consistent", "story", "prop", "crisp", "manhwa", "linework", "zero", "baked", "readable",
    "text", "isolated", "object", "plain", "white", "background", "with", "and", "the", "for",
    "dark", "worn", "old", "small", "metallic", "vintage", "sleek", "cracked", "item", "single",
  ]);
  const raw = `${input.name || ""} ${input.canonicalDescEn || ""}`.toLowerCase();
  return new Set(
    raw
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4 && !stop.has(t)),
  );
}

/**
 * Checks whether two prop cards represent the same underlying story prop via normalized names,
 * synonym concept groups, shared English core nouns, or high Arabic visual similarity.
 */
export function arePropsSemanticallyDuplicate(
  a: { name?: string; canonicalDescAr?: string; canonicalDescEn?: string },
  b: { name?: string; canonicalDescAr?: string; canonicalDescEn?: string },
): boolean {
  const keyA = normalizeArabicEntityKey(a.name || "");
  const keyB = normalizeArabicEntityKey(b.name || "");
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  if ((keyA.length >= 4 && keyB.includes(keyA)) || (keyB.length >= 4 && keyA.includes(keyB))) {
    return true;
  }
  const sim = computeArabicVisualSimilarity(a.name || "", b.name || "");
  if (sim >= 0.68) return true;

  const conceptsA = extractPropConceptIds(a);
  const conceptsB = extractPropConceptIds(b);
  for (const cid of conceptsA) {
    if (conceptsB.has(cid)) return true;
  }

  const enA = getEnglishPropCoreTokens(a);
  const enB = getEnglishPropCoreTokens(b);
  if (enA.size > 0 && enB.size > 0) {
    let shared = 0;
    for (const tok of enA) {
      if (enB.has(tok)) shared += 1;
    }
    if (shared >= 2 || (shared === 1 && enA.size <= 2 && enB.size <= 2)) return true;
  }
  return false;
}

const VFX_CANDIDATE_PATTERNS: Array<{
  category: VfxOverlayAsset["category"];
  rx: RegExp;
}> = [
  { category: "rain", rx: /(?:^|\s)(?:مطر|أمطار|امطار|هطول\s+المطر|قطرات\s+المطر|خطوط\s+مطر|عاصفه\s+مطريه|rain|raindrop|rain\s+streak|downpour|drizzle)(?:\s|$)/i },
  { category: "smoke", rx: /(?:^|\s)(?:دخان|ادخنه|أدخنة|ضباب|غيمه\s+دخان|سحابه\s+دخان|بخار|عتمه\s+ضبابيه|smoke|fog|mist|vapor|fume|steam\s+plume|haze)(?:\s|$)/i },
  { category: "sparks", rx: /(?:^|\s)(?:شرار|شراره|شرارات|شرر|برق|صاعقه|ومضه\s+كهربائيه|تطاير\s+شرر|spark|sparks|ember|embers|electric\s+arc|lightning\s+bolt)(?:\s|$)/i },
  { category: "dust", rx: /(?:^|\s)(?:غبار|اتربه|أتربة|ذرات\s+غبار|رماد\s+متطاير|تراب\s+متطاير|dust|dust\s+motes|ash\s+particles)(?:\s|$)/i },
  { category: "glow", rx: /(?:^|\s)(?:وهج|توهج|هاله|هالة|شعاع|بريق\s+ضوئي|اشعاع|إشعاع|طيف\s+ضوئي|glow|aura|halo|lens\s+flare|light\s+beam)(?:\s|$)/i },
  { category: "speedlines", rx: /(?:^|\s)(?:خطوط\s+سرعه|خطوط\s+حركه|تاثير\s+سرعه|تأثير\s+انفجار\s+حركي|speed\s*lines?|motion\s+blur|action\s+lines?)(?:\s|$)/i },
];

const HANDHELD_PHYSICAL_NOUN_RX =
  /(?:مصباح|اباجوره|فانوس|كشاف|هاتف|جوال|موبايل|تذكره|بطاقه|مستند|ملف|وثيقه|ورقه|تقرير|لوحي|تابلت|ساعه|مفتاح|مفاتيح|دفتر|مذكره|كتاب|حقيبه|شنطه|كوب|كاس|فنجان|سلاح|خنجر|سكين|سيف|عصا|مسدس|درع|خاتم|عقد|قلاده|نظاره|قناع|خريطه|رساله|ولاعه|شمعه|كاميرا|سماعه|lamp|lantern|flashlight|phone|smartphone|ticket|card|document|file|folder|paper|tablet|watch|key|notebook|diary|book|bag|briefcase|cup|mug|sword|dagger|knife|blade|gun|shield|ring|necklace|glasses|mask|map|letter|lighter|candle|camera)/i;

/**
 * Classifies an extracted item across story/scenes into:
 * - "prop": genuine handheld/physical story prop
 * - "vfx": atmospheric or graphic effect (rain, smoke, sparks, dust, glow, speedlines)
 * - "non-prop": abstract phrase or architectural landmark unsuitable for PropCards
 */
export function classifyPropVsVfxCandidate(
  name: string,
  descAr?: string,
  descEn?: string,
): { kind: "prop" | "vfx" | "non-prop"; vfxCategory?: VfxOverlayAsset["category"] } {
  const clean = (name || "").trim();
  if (!clean || clean.length < 2) return { kind: "non-prop" };
  const normName = normalizeArabicEntityKey(clean);
  const normFull = normalizeArabicEntityKey(`${clean} ${descAr || ""} ${descEn || ""}`);
  const isExplicitOverlay = /(?:^|\s)(?:مؤثر|مؤثرات|طبقه|تاثير|تأثير|خطوط|vfx|overlay|particles?)(?:\s|$)/i.test(normName);
  const hasHandheldNoun = HANDHELD_PHYSICAL_NOUN_RX.test(normName);

  for (const rule of VFX_CANDIDATE_PATTERNS) {
    if (rule.rx.test(normName) && (!hasHandheldNoun || isExplicitOverlay)) {
      return { kind: "vfx", vfxCategory: rule.category };
    }
  }
  if (!hasHandheldNoun) {
    for (const rule of VFX_CANDIDATE_PATTERNS) {
      if (rule.rx.test(normFull) && /(?:طائر|متطاير|عالق|شفاف|في الجو|على العدسة|overlay|transparent)/i.test(normFull)) {
        return { kind: "vfx", vfxCategory: rule.category };
      }
    }
  }
  if (!hasHandheldNoun && isNonHandheldEntity(clean)) {
    return { kind: "non-prop" };
  }
  return { kind: "prop" };
}

/**
 * Deduplicates prop cards while preferring pinned items, items with hero images,
 * and richer English descriptions. Also outputs an idRemap dictionary so panel activePropId
 * references can be rewritten seamlessly to the surviving canonical prop ID.
 */
export function dedupePropCards(list: PropCard[]): {
  items: PropCard[];
  removedCount: number;
  idRemap: Record<string, string>;
} {
  const score = (p: PropCard): number =>
    (p.pinnedRef ? 8 : 0) +
    (p.heroImageUrl ? 4 : 0) +
    (p.canonicalDescEn?.trim() ? 2 : 0) +
    (p.canonicalDescAr?.trim() ? 1 : 0);

  const kept: PropCard[] = [];
  const rawRemap: Record<string, string> = {};
  let removedCount = 0;
  for (const item of list || []) {
    const dupIdx = kept.findIndex((existing) => arePropsSemanticallyDuplicate(existing, item));
    if (dupIdx < 0) {
      kept.push(item);
      continue;
    }
    removedCount += 1;
    const existing = kept[dupIdx];
    const winner = score(item) > score(existing) ? item : existing;
    const loser = winner === item ? existing : item;
    rawRemap[loser.id] = winner.id;
    kept[dupIdx] = {
      ...winner,
      heroImageUrl: winner.heroImageUrl || loser.heroImageUrl || null,
      canonicalDescAr: winner.canonicalDescAr?.trim() || loser.canonicalDescAr?.trim() || winner.name,
      canonicalDescEn: winner.canonicalDescEn?.trim() || loser.canonicalDescEn?.trim() || "",
      pinnedRef: Boolean(winner.pinnedRef || loser.pinnedRef),
      useRefInCloseUp: Boolean(winner.useRefInCloseUp || loser.useRefInCloseUp),
    };
  }
  const resolveFinalId = (id: string): string => {
    let cur = id;
    const seen = new Set<string>();
    while (rawRemap[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = rawRemap[cur];
    }
    return cur;
  };
  const idRemap: Record<string, string> = {};
  for (const k of Object.keys(rawRemap)) {
    idRemap[k] = resolveFinalId(k);
  }
  return { items: kept, removedCount, idRemap };
}

/**
 * Deduplicates VFX overlay assets by normalized name or identical category + base label.
 */
export function dedupeVfxLibrary(list: VfxOverlayAsset[]): { items: VfxOverlayAsset[]; removedCount: number } {
  const kept: VfxOverlayAsset[] = [];
  let removedCount = 0;
  const seenKeys = new Set<string>();
  const seenCategories = new Set<string>();
  for (const item of list || []) {
    const nameKey = normalizeArabicEntityKey(item.name || "");
    const catKey = (item.category || "").toLowerCase().trim();
    const isDup =
      (nameKey && seenKeys.has(nameKey)) ||
      (catKey && catKey !== "custom" && seenCategories.has(`${catKey}:${nameKey}`)) ||
      kept.some((existing) => {
        const ek = normalizeArabicEntityKey(existing.name || "");
        if (!ek || !nameKey) return false;
        return computeArabicVisualSimilarity(existing.name || "", item.name || "") >= 0.72;
      });
    if (isDup) {
      removedCount += 1;
      continue;
    }
    if (nameKey) seenKeys.add(nameKey);
    if (catKey) seenCategories.add(`${catKey}:${nameKey}`);
    kept.push(item);
  }
  return { items: kept, removedCount };
}

const ENV_PLACEHOLDER_KEYS = new Set([
  "موقع غير محدد",
  "غير محدد",
  "مجهول",
  "مكان مجهول",
  "موقع مجهول",
  "مكان غير معروف",
  "موقع عام",
  "خلفية عامة",
  "مؤقت",
  "unknown",
  "unspecified",
  "unspecified location",
  "generic location",
  "منتصف الليل",
  "الليل",
  "ليل",
  "الصباح",
  "صباح",
  "الفجر",
  "فجر",
  "المساء",
  "مساء",
]);

const ENV_ARCHITECTURAL_PLACE_RX =
  /(?:محطه|رصيف|ميناء|غرفه|قاعه|ممر|ردهة|شارع|طريق|زقاق|مكتب|بيت|منزل|شقه|جسر|حديقه|ساحه|بوابه|مدخل|مستشفي|مدرسه|مكتبه|سوق|متجر|محل|مقهي|مطعم|ورشه|مختبر|سجن|مقبره|قلعه|قصر|برج|مبني|عماره|غابه|صحراء|كهف|سطح|سقف|قبو|نفق|سلم|درج|مصعد|ملعب|معبد|جامعه|كليه|مطار|station|platform|harbor|port|room|hall|corridor|street|alley|office|house|apartment|bridge|park|plaza|gate|entrance|hospital|school|library|market|shop|cafe|workshop|lab|prison|castle|palace|tower|building|forest|desert|cave|roof|basement|tunnel|stairs|elevator)/i;

/**
 * Identifies bogus / placeholder / pure-VFX / pure-time strings mistakenly captured as environments.
 */
export function isNonEnvironmentNoise(rawName: string): boolean {
  const clean = (rawName || "").trim();
  if (!clean || clean.length < 2) return true;
  const norm = normalizeArabicEntityKey(clean);
  if (!norm || norm.length < 2) return true;
  if (ENV_PLACEHOLDER_KEYS.has(norm)) return true;
  if (/^\d+$/.test(norm)) return true;
  const propCheck = classifyPropVsVfxCandidate(clean);
  if (propCheck.kind === "vfx" && !ENV_ARCHITECTURAL_PLACE_RX.test(norm)) {
    return true;
  }
  return false;
}

function stripLocationFillerWords(normKey: string): string {
  return normKey
    .replace(
      /\b(?:داخل|امام|خلف|قرب|بجانب|في|من|علي|الي|نحو|موقع|مكان|مشهد|المشهد|بيئه|بيئة|المنطقه|منطقه)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

const ENV_CONFLICT_GROUPS: string[][] = [
  ["شمال", "جنوب", "شرق", "غرب", "شمالي", "جنوبي", "شرقي", "غربي", "north", "south", "east", "west"],
  ["علوي", "سفلي", "فوقي", "تحتي", "امامي", "خلفي", "upper", "lower", "front", "rear", "back"],
  ["داخلي", "خارجي", "interior", "exterior"],
];

function extractLocationConflictSignature(normKey: string): {
  ordinals: Set<string>;
  groupHits: Map<number, string>;
} {
  const tokens = normKey.split(/\s+/).filter(Boolean);
  const ordinals = new Set<string>();
  const ordinalWords = new Set([
    "اول", "الاول", "ثاني", "الثاني", "ثالث", "الثالث", "رابع", "الرابع",
    "خامس", "الخامس", "سادس", "السادس", "سابع", "السابع", "ثامن", "الثامن",
  ]);
  for (const t of tokens) {
    if (/^\d+$/.test(t) || ordinalWords.has(t)) {
      ordinals.add(t.replace(/^ال/, ""));
    }
  }
  const groupHits = new Map<number, string>();
  ENV_CONFLICT_GROUPS.forEach((group, gIdx) => {
    for (const term of group) {
      const nt = normalizeArabicEntityKey(term);
      if (tokens.includes(nt)) {
        groupHits.set(gIdx, nt);
      }
    }
  });
  return { ordinals, groupHits };
}

function hasConflictingLocationQualifiers(keyA: string, keyB: string): boolean {
  const sigA = extractLocationConflictSignature(keyA);
  const sigB = extractLocationConflictSignature(keyB);
  if (sigA.ordinals.size > 0 && sigB.ordinals.size > 0) {
    for (const o of sigA.ordinals) {
      if (!sigB.ordinals.has(o)) return true;
    }
    for (const o of sigB.ordinals) {
      if (!sigA.ordinals.has(o)) return true;
    }
  }
  for (const [gIdx, termA] of sigA.groupHits.entries()) {
    const termB = sigB.groupHits.get(gIdx);
    if (termB && termB !== termA) return true;
  }
  return false;
}

/**
 * Checks whether two environment/location entries refer to the same physical setting,
 * while guarding against over-merging distinct numbered/directional locations (e.g., "الممر الغربي" vs "الممر الشرقي").
 */
export function areEnvironmentsSemanticallyDuplicate(
  a: { name?: string },
  b: { name?: string },
): boolean {
  const rawA = (a.name || "").trim();
  const rawB = (b.name || "").trim();
  const keyA = normalizeArabicEntityKey(rawA);
  const keyB = normalizeArabicEntityKey(rawB);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  if (hasConflictingLocationQualifiers(keyA, keyB)) return false;

  const coreA = stripLocationFillerWords(keyA);
  const coreB = stripLocationFillerWords(keyB);
  if (!coreA || !coreB) return false;
  if (coreA === coreB) return true;

  const minLen = Math.min(coreA.length, coreB.length);
  if (minLen >= 4 && (coreA.includes(coreB) || coreB.includes(coreA))) {
    return true;
  }
  if (minLen >= 5 && computeArabicVisualSimilarity(coreA, coreB) >= 0.78) {
    return true;
  }
  return false;
}

function dedupeSubLandmarkItems(
  list: NonNullable<EnvironmentEntry["subLandmarks"]>,
): {
  items: NonNullable<EnvironmentEntry["subLandmarks"]>;
  removedCount: number;
  subIdRemap: Record<string, string>;
} {
  type SubItem = NonNullable<EnvironmentEntry["subLandmarks"]>[number];
  const scoreSub = (s: SubItem): number =>
    (s.referenceUrl ? 8 : 0) +
    (s.locked ? 3 : 0) +
    (s.englishDesc?.trim() || s.descriptionEn?.trim() ? 2 : 0) +
    (s.descriptionAr?.trim() ? 1 : 0);

  const kept: SubItem[] = [];
  const rawRemap: Record<string, string> = {};
  let removedCount = 0;

  for (const sub of list || []) {
    const cleanName = (sub.name || "").trim();
    if (!cleanName) continue;
    const keySub = normalizeArabicEntityKey(cleanName);
    const dupIdx = kept.findIndex((existing) => {
      const keyEx = normalizeArabicEntityKey(existing.name || "");
      if (!keyEx || !keySub) return false;
      if (hasConflictingLocationQualifiers(keyEx, keySub)) return false;
      if (keyEx === keySub) return true;
      const minLen = Math.min(keyEx.length, keySub.length);
      if (minLen >= 4 && (keyEx.includes(keySub) || keySub.includes(keyEx))) return true;
      return minLen >= 5 && computeArabicVisualSimilarity(keyEx, keySub) >= 0.72;
    });

    if (dupIdx < 0) {
      kept.push(sub);
      continue;
    }

    removedCount += 1;
    const existing = kept[dupIdx];
    const winner = scoreSub(sub) > scoreSub(existing) ? sub : existing;
    const loser = winner === sub ? existing : sub;
    if (loser.id && winner.id && loser.id !== winner.id) {
      rawRemap[loser.id] = winner.id;
    }
    const mergedChapters = Array.from(
      new Set([...(winner.chapterNumbers || []), ...(loser.chapterNumbers || [])]),
    );
    kept[dupIdx] = {
      ...winner,
      referenceUrl: winner.referenceUrl || loser.referenceUrl || null,
      descriptionAr: winner.descriptionAr?.trim() || loser.descriptionAr?.trim() || winner.name,
      descriptionEn: winner.descriptionEn?.trim() || loser.descriptionEn?.trim() || undefined,
      englishDesc: winner.englishDesc?.trim() || loser.englishDesc?.trim() || undefined,
      locked: Boolean(winner.locked || loser.locked),
      isDetailRef: Boolean(winner.isDetailRef || loser.isDetailRef),
      ...(mergedChapters.length > 0 ? { chapterNumbers: mergedChapters } : {}),
    };
  }

  const subIdRemap: Record<string, string> = {};
  for (const k of Object.keys(rawRemap)) {
    let cur = k;
    const seen = new Set<string>();
    while (rawRemap[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = rawRemap[cur];
    }
    subIdRemap[k] = cur;
  }

  return { items: kept, removedCount, subIdRemap };
}

function mergeLandmarkStrings(a?: string, b?: string): string {
  const parts = `${a || ""}؛ ${b || ""}`
    .split(/[؛;|،\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const k = normalizeArabicEntityKey(part);
    if (!k || seen.has(k)) continue;
    const isSubDup = out.some((ex) => {
      const ek = normalizeArabicEntityKey(ex);
      return ek.length >= 4 && k.length >= 4 && (ek.includes(k) || k.includes(ek));
    });
    if (isSubDup) continue;
    seen.add(k);
    out.push(part);
  }
  return out.join("؛ ");
}

/**
 * Deduplicates EnvironmentEntry locations & each location's subLandmarks + landmark segments,
 * preferring entries with reference images, 3-angle splits, and bilingual 3-angle descriptions.
 * Outputs canonical ID remaps for rewriting chapters/panels cleanly.
 */
export function dedupeEnvironments(
  list: EnvironmentEntry[],
  projectContext?: StudioProject,
): {
  items: EnvironmentEntry[];
  removedCount: number;
  duplicateSubLandmarksRemoved: number;
  envIdRemap: Record<string, string>;
  subLandmarkIdRemap: Record<string, string>;
} {
  const hasBilingualAngles = (env: EnvironmentEntry): boolean => {
    const ad = env.angleDescriptions;
    return Boolean(
      ad?.establishing && /\bEN:\s*\S/.test(ad.establishing) &&
      ad?.reverse && /\bEN:\s*\S/.test(ad.reverse) &&
      ad?.depth && /\bEN:\s*\S/.test(ad.depth),
    );
  };
  const scoreEnv = (env: EnvironmentEntry): number =>
    (env.referenceUrl ? 8 : 0) +
    (env.referenceAngles?.establishing || env.referenceAngles?.reverse || env.referenceAngles?.depth ? 6 : 0) +
    ((env.subLandmarks || []).some((s) => s.referenceUrl) ? 4 : 0) +
    (hasBilingualAngles(env) ? 3 : 0) +
    (env.englishDesc?.trim() ? 2 : 0) +
    (env.landmarks?.trim() && !env.landmarks.trim().startsWith("معالم «") ? 2 : 0) +
    ((env.lockedFields || []).length > 0 ? 1 : 0);

  const kept: EnvironmentEntry[] = [];
  const rawEnvRemap: Record<string, string> = {};
  const combinedSubRemap: Record<string, string> = {};
  let removedCount = 0;
  let duplicateSubLandmarksRemoved = 0;

  for (const rawItem of list || []) {
    const item: EnvironmentEntry = projectContext && !hasBilingualAngles(rawItem)
      ? enrichEnvironmentDetailsLocally(rawItem, projectContext)
      : rawItem;
    const dupIdx = kept.findIndex((existing) => areEnvironmentsSemanticallyDuplicate(existing, item));
    if (dupIdx < 0) {
      const cleanedLandmarks = mergeLandmarkStrings(item.landmarks);
      const subRes = item.subLandmarks && item.subLandmarks.length > 0
        ? dedupeSubLandmarkItems(item.subLandmarks)
        : null;
      if (subRes && subRes.removedCount > 0) {
        duplicateSubLandmarksRemoved += subRes.removedCount;
        Object.assign(combinedSubRemap, subRes.subIdRemap);
      }
      kept.push({
        ...item,
        ...(cleanedLandmarks ? { landmarks: cleanedLandmarks } : {}),
        ...(subRes ? { subLandmarks: subRes.items } : {}),
      });
      continue;
    }

    removedCount += 1;
    const existing = kept[dupIdx];
    const winner = scoreEnv(item) > scoreEnv(existing) ? item : existing;
    const loser = winner === item ? existing : item;
    if (loser.id && winner.id && loser.id !== winner.id) {
      rawEnvRemap[loser.id] = winner.id;
    }

    const pickAngleText = (wText?: string, lText?: string): string => {
      const wt = (wText || "").trim();
      const lt = (lText || "").trim();
      if (wt && /\bEN:\s*\S/.test(wt)) return wt;
      if (lt && /\bEN:\s*\S/.test(lt)) return lt;
      return wt || lt;
    };

    const mergedSubs = dedupeSubLandmarkItems([
      ...(winner.subLandmarks || []),
      ...(loser.subLandmarks || []).map((s) => ({
        ...s,
        parentEnvironmentId: winner.id,
      })),
    ]);
    duplicateSubLandmarksRemoved += mergedSubs.removedCount;
    Object.assign(combinedSubRemap, mergedSubs.subIdRemap);

    const mergedAngles =
      winner.referenceAngles || loser.referenceAngles
        ? {
            establishing: winner.referenceAngles?.establishing || loser.referenceAngles?.establishing,
            reverse: winner.referenceAngles?.reverse || loser.referenceAngles?.reverse,
            depth: winner.referenceAngles?.depth || loser.referenceAngles?.depth,
            splitAt: winner.referenceAngles?.splitAt || loser.referenceAngles?.splitAt,
          }
        : undefined;

    const mergedAngleDescs: EnvironmentAngleDescriptions | undefined =
      winner.angleDescriptions || loser.angleDescriptions
        ? {
            establishing: pickAngleText(winner.angleDescriptions?.establishing, loser.angleDescriptions?.establishing),
            reverse: pickAngleText(winner.angleDescriptions?.reverse, loser.angleDescriptions?.reverse),
            depth: pickAngleText(winner.angleDescriptions?.depth, loser.angleDescriptions?.depth),
          }
        : undefined;

    kept[dupIdx] = {
      ...winner,
      landmarks: mergeLandmarkStrings(winner.landmarks, loser.landmarks),
      compassLayout: winner.compassLayout?.trim() || loser.compassLayout?.trim() || "",
      lightingDefault: winner.lightingDefault?.trim() || loser.lightingDefault?.trim() || "",
      weatherAndTime: winner.weatherAndTime?.trim() || loser.weatherAndTime?.trim() || "",
      materialsAndPalette: winner.materialsAndPalette?.trim() || loser.materialsAndPalette?.trim() || "",
      stateChanges: winner.stateChanges?.trim() || loser.stateChanges?.trim() || "",
      spatialZones: winner.spatialZones || loser.spatialZones,
      angleDescriptions: mergedAngleDescs,
      movementPaths: winner.movementPaths?.trim() || loser.movementPaths?.trim() || undefined,
      elevationAndScale: winner.elevationAndScale?.trim() || loser.elevationAndScale?.trim() || undefined,
      englishDesc: winner.englishDesc?.trim() || loser.englishDesc?.trim() || undefined,
      englishLandmarks: winner.englishLandmarks?.trim() || loser.englishLandmarks?.trim() || undefined,
      referenceUrl: winner.referenceUrl || loser.referenceUrl || null,
      referenceAngles: mergedAngles,
      subLandmarks: mergedSubs.items.length > 0 ? mergedSubs.items : undefined,
      lockedFields: Array.from(
        new Set([...(winner.lockedFields || []), ...(loser.lockedFields || [])]),
      ) as EnvironmentEntry["lockedFields"],
    };
  }

  const envIdRemap: Record<string, string> = {};
  for (const k of Object.keys(rawEnvRemap)) {
    let cur = k;
    const seen = new Set<string>();
    while (rawEnvRemap[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = rawEnvRemap[cur];
    }
    envIdRemap[k] = cur;
  }

  return {
    items: kept,
    removedCount,
    duplicateSubLandmarksRemoved,
    envIdRemap,
    subLandmarkIdRemap: combinedSubRemap,
  };
}

const NON_CHARACTER_ARABIC_TOKENS = new Set(
  [
    // Common verbs & conjugated forms appearing after role words in Arabic prose
    "يسعى", "تسعى", "نسعى", "يضع", "يضعه", "يضعها", "تضع", "يبحث", "تبحث", "يحاول", "تحاول",
    "يتجه", "تتجه", "يقف", "تقف", "يكشف", "تكشف", "يكتشف", "تكتشف", "يدخل", "تدخل",
    "يخرج", "تخرج", "يريد", "تريد", "يعود", "تعود", "يبدا", "تبدا", "يبدأ", "تبدأ",
    "ينطلق", "تنطلق", "يواجه", "تواجه", "يتغير", "تتغير", "يتحول", "تتحول", "ينكشف", "تنكشف",
    "يرى", "ترى", "يسمع", "تسمع", "يعلم", "تعلم", "يظن", "يجد", "تجد", "ياخذ", "يأخذ",
    "يعطي", "يترك", "يبقى", "ينتظر", "يقترب", "يبتعد", "يستخدم", "يحمي", "يمنع", "يساعد",
    "يهدد", "يخفي", "يظهر", "تظهر", "يمر", "يصل", "يتعلم", "يتخذ", "يتردد", "يضطر",
    "يخسر", "ينجح", "يفشل", "يقرر", "يدرك", "يشعر", "يخاف", "يهرب", "يتابع", "يواصل",
    "يواجهه", "يصطدم", "يلتقي", "يلاحظ", "يرصد", "يحمل", "ينكر", "يعرض", "يحذر", "يقود",
    // Adverbs & temporal/manner words
    "مباشره", "مباشرة", "متاخرا", "متأخرا", "متاخر", "متأخر", "سريعا", "اخيرا", "أخيرا",
    "فورا", "دوما", "دائما", "تقريبا", "فعليا", "فعلا", "اولا", "أولا", "ثانيا", "ثالثا",
    "غالبا", "ابدا", "أبدا", "جدا", "معا", "تماما", "حقا", "طبعا", "رسميا", "سرا", "علنا",
    "لاحقا", "سابقا", "مؤخرا", "فجاه", "فجأة", "صامتا", "صامت", "هادئا", "مضطرا", "وحيدا",
    "جاهزا", "مستعدا", "خائفا", "حذرا", "بعيدا", "قريبا", "جيدا", "كثيرا", "قليلا",
    // Prepositions, pronouns & narrative/abstract nouns
    "من", "في", "على", "إلى", "الى", "عن", "مع", "عند", "بعد", "قبل", "خلال", "بين",
    "بمن", "لمن", "عمن", "ممن", "كما", "لكن", "حتى", "عبر", "فقط", "دون", "رغم", "منذ",
    "حول", "امام", "أمام", "تحت", "فوق", "ضد", "هذا", "هذه", "ذلك", "تلك", "هنا", "هناك",
    "لذلك", "بذلك", "كذلك", "هكذا", "بسبب", "بنفسه", "نفسه", "نفسها", "وحده", "وحدها",
    "الذي", "التي", "الذين", "اللواتي", "حيث", "بينما", "عندما", "لماذا", "كيف", "متى",
    "تحقيق", "التحقيق", "موازين", "زين", "ادله", "أدلة", "الادله", "الأدلة", "دليل",
    "تخلي", "التخلي", "للادله", "للأدلة", "للتخلي", "علاقه", "علاقة", "علاقته", "علاقتها",
    "وعلاقته", "وعلاقتها", "حقيقه", "حقيقة", "قضيه", "قضية", "مؤامره", "مؤامرة", "صراع",
    "خطه", "خطة", "مواجهه", "مواجهة", "مغامره", "مغامرة", "مهمه", "مهمة", "رحله", "رحلة",
    "خطر", "انتقال", "فصل", "قوس", "موسم", "سر", "لغز", "توازن", "تضحيه", "تضحية",
    "خيانه", "خيانة", "ثقه", "ثقة", "عداله", "عدالة", "هويه", "هوية", "مصير", "ماضي",
    "حاضر", "مستقبل", "ثمن", "قرار", "خيار", "حدث", "موقف", "مشكله", "مشكلة", "عقبه", "عقبة",
    "فرصه", "فرصة", "طريقه", "طريقة", "وسيله", "وسيلة", "نتيجه", "نتيجة", "بدايه", "بداية",
    "نهايه", "نهاية", "نقطه", "نقطة", "ذروه", "ذروة", "خطاف", "مقدمه", "مقدمة", "خاتمه", "خاتمة",
    "شخصيه", "شخصية", "شخصيات", "بطل", "البطل", "البطله", "البطلة", "احد", "أحد", "بعض",
    "كل", "جميع", "اكثر", "أكثر", "غير", "بلا", "اخر", "آخر", "الاخر", "الآخر", "الاخرين", "الآخرين",
    "معه", "معها", "منه", "منها", "عنه", "عنها", "اليه", "إليه", "اليها", "إليها", "عليه", "عليها",
    "حوله", "حولها", "امامه", "أمامه", "قوته", "ضعفه", "هدفه", "حياته", "عالمه", "فريقه", "ماضيه",
    // Temporal & numerical units (prevents phantom characters like "دقائق" or "ست دقائق")
    "دقيقه", "دقيقة", "الدقيقه", "الدقيقة", "دقائق", "الدقائق", "ثانيه", "ثانية", "ثواني", "ثوان",
    "ساعه", "ساعة", "الساعه", "الساعة", "ساعات", "لحظه", "لحظة", "لحظات", "ثلاث", "ست", "خمس",
    "عشر", "اربع", "أربع", "سبع", "ثمان", "تسع", "اثنتي", "منتصف", "الليل", "ليل", "فجر", "صباح", "مساء",
    // Architectural barriers, props & actions (should become props/sub-landmarks, never characters)
    "باب", "الباب", "حديدي", "الحديدي", "حديد", "فاصل", "الفاصل", "زجاج", "الزجاج", "زجاجي", "الزجاجي",
    "نافذه", "نافذة", "شباك", "الشباك", "رصيف", "الرصيف", "قضبان", "القضبان", "سكة", "سكة حديد",
    // Dialogue verbs, active participles & speaker-tag modifiers (prevents "قاطعة", "يجيب", "يرد" etc.)
    "قاطع", "قاطعه", "قاطعة", "مقاطع", "مقاطعه", "مقاطعة", "يجيب", "تجيب", "اجاب", "أجاب", "اجابت", "أجابت",
    "يرد", "ترد", "سأل", "سال", "يسأل", "تسأل", "يقول", "تقول", "قال", "قالت", "تهمس", "يهمس", "همس", "همست",
    "هامس", "هامسه", "هامسة", "يصرخ", "تصرخ", "صرخ", "صرخت", "صارخ", "صارخه", "صارخة", "يبتسم", "تبتسم",
    "مبتسم", "مبتسمه", "مبتسمة", "يضحك", "تضحك", "ضاحك", "ضاحكه", "ضاحكة", "يبكي", "تبكي", "باكي", "باكيه", "باكية",
    "يتنهد", "تتنهد", "يتساءل", "تتساءل", "يتمتم", "تتمتم", "يستدير", "تستدير", "يلتفت", "تلتفت", "ينظر", "تنظر",
    "يحدق", "تحدق", "يضيف", "تضيف", "يكمل", "تكمل", "يعلق", "تعلق", "يعترض", "تعترض", "يوافق", "توافق", "يرفض", "ترفض",
    "يتوقف", "تتوقف", "توقف", "توقفت", "يتراجع", "تتراجع", "ينسحب", "تنسحب", "ينسل", "تنسل", "يطلق", "تطلق", "يمسك", "تمسك",
    "يرفع", "ترفع", "يخفض", "تخفض", "يطرق", "تطرق", "يشير", "تشير", "يؤمي", "تؤمي", "يهز", "تهز", "يغمض", "تغمض",
    "يشهق", "تشهق", "يبتلع", "تبتلع", "يزفر", "تزفر", "يرتجف", "ترتجف", "يعبس", "تعبس", "يميل", "تميل", "يتقدم", "تتقدم",
    "متفاجئ", "متفاجئه", "متفاجئة", "مندهش", "مندهشه", "مندهشة", "مذهول", "مذهوله", "مذهولة", "غاضب", "غاضبه", "غاضبة",
    "منفعل", "منفعله", "منفعلة", "متوتر", "متوتره", "متوترة", "مذعور", "مذعوره", "مذعورة", "حزين", "حزينه", "حزينة",
    "سعيد", "سعيده", "سعيدة", "متعب", "متعبه", "متعبة", "منهك", "منهكه", "منهكة", "واقف", "واقفه", "واقفة",
    "جالس", "جالسه", "جالسة", "صامته", "صامتة", "هادئه", "هادئة", "خائفه", "خائفة", "حذره", "حذرة", "مستعده", "مستعدة",
    "رافض", "رافضه", "رافضة", "مؤكد", "مؤكده", "مؤكدة", "مضيف", "مضيفه", "مضيفة", "متابع", "متابعه", "متابعة",
    "سياره", "سيارة", "سيارته", "سيارتها", "هاتف", "هاتفه", "هاتفها", "مضيئه", "مضيئة", "مضيء", "صدئه", "صدئة",
    "زقاق", "الزقاق", "مظلم", "المظلم", "جانبي", "الجانبي", "جانبيه", "جانبية", "ستره", "سترة", "سترته", "سترتها",
    // Shot labels that must never leak as character names
    "wide", "shot", "close", "medium", "over", "shoulder", "establishing", "angle", "panel", "scene", "cut", "fx", "sfx", "vo", "os",
  ].map((w) => normalizeArabicEntityKey(w)),
);

const ARABIC_PRESENT_VERB_PREFIX_RX = /^(?:ي|ت)(?:ق|ف|ج|د|ر|ز|س|ش|ص|ض|ط|ظ|ع|غ|ك|ل|م|ن|ه|و|ت|ب)/;
const SAFE_Y_T_GIVEN_NAMES = new Set(
  ["ياسر", "يوسف", "يونس", "يزيد", "يزن", "يحيى", "ياسمين", "يارا", "تامر", "توفيق", "تيم", "تالا", "تولين", "تميم", "تسنيم", "تاليا"].map(
    (n) => normalizeArabicEntityKey(n),
  ),
);

/**
 * Guards local regex extractors from promoting Arabic verbs, adverbs, proclitic phrases,
 * active participles ("قاطعة", "يجيب"), or abstract story words to characters.
 */
export function isLikelyArabicCharacterName(raw: string): boolean {
  const cleaned = raw.replace(/[\u064B-\u065F\u0670]/g, "").replace(/[()[\]:：«»"،.؛:!؟"]/g, "").trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 28) return false;
  if (isNonCharacterSpeaker(cleaned)) return false;
  if (/\d/.test(cleaned)) return false;
  const fullKey = normalizeArabicEntityKey(cleaned);
  if (NON_CHARACTER_ARABIC_TOKENS.has(fullKey)) return false;
  if (/(?:دقيقه|دقائق|ثانيه|ثواني|ساعه|ساعات|منتصف\s+الليل|باب\s+حديدي|فاصل\s+زجاجي|سكة\s+حديد|بوابه\s+جانبي|زقاق\s+جانبي)/.test(fullKey)) {
    return false;
  }
  if (/^[a-z\s_-]+$/i.test(cleaned)) {
    const enTokens = cleaned.toLowerCase().split(/[\s_-]+/).filter(Boolean);
    if (
      /\b(?:wide|close|closeup|medium|extreme|full|long|over|shoulder|ots|ecu|mcu|ws|ms|cs|shot|angle|pov|dutch|establishing|pan|tilt|zoom|tracking|birds|worms|eye|level|two)\b/i.test(
        cleaned,
      ) ||
      enTokens.some((t) => NON_CHARACTER_ARABIC_TOKENS.has(t))
    ) {
      return false;
    }
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) return false;

  const first = tokens[0];
  const firstNorm = normalizeArabicEntityKey(first);
  if (!firstNorm || firstNorm.length < 2) return false;
  // Reject first words with attached Arabic definite article or preposition/conjunction proclitics
  // (keep ول/وف/وا allowed so real names like وليد، وفاء، وائل remain valid)
  if (/^(?:ال|لل|بال|كال|وال|فال|وي|وت|ون|وع|وب|فل|فب)/.test(firstNorm)) return false;
  // Reject tanween / adverbial forms (e.g. "متأخرا", "سريعا", "مباشرة")
  if (/(?:اً|ًا|يا|را|قا|ما|نا|دا|لا|سا)$/.test(first) && tokens.length === 1 && first.length >= 5) return false;
  // Reject single-token active participle/verbal mood ending with ta marbuta if not in common given names
  if (
    tokens.length === 1 &&
    first.length >= 5 &&
    /^م(?:ت|ن|س)/.test(firstNorm) &&
    /(?:ة|ه)$/.test(firstNorm)
  ) {
    return false;
  }
  // Reject obvious single-token Arabic present-tense verb forms (e.g. "يجيب", "يتحرك", "يسأل")
  if (
    tokens.length === 1 &&
    firstNorm.length >= 4 &&
    !SAFE_Y_T_GIVEN_NAMES.has(firstNorm) &&
    (/^(?:ي|ت)ت/.test(firstNorm) ||
      /^(?:ي|ت)س/.test(firstNorm) ||
      (ARABIC_PRESENT_VERB_PREFIX_RX.test(firstNorm) && /(?:يب|يد|ير|يز|يس|يش|يع|يق|يل|يم|ين|يك)$/.test(firstNorm)))
  ) {
    return false;
  }
  if (NON_CHARACTER_ARABIC_TOKENS.has(firstNorm)) return false;

  for (const tok of tokens) {
    const tk = normalizeArabicEntityKey(tok);
    if (!tk || tk.length < 2) return false;
    if (NON_CHARACTER_ARABIC_TOKENS.has(tk)) return false;
    if (/^(?:لل|بال|كال|وال|فال)/.test(tk)) return false;
  }

  return true;
}

function isUsefulVisualValue(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return trimmed.length > 0 && !PLACEHOLDER_VISUAL_TOKENS.has(trimmed.toLowerCase());
}

function findMatchingCharacter(
  characters: CharacterEntry[],
  candidateName: string,
): CharacterEntry | undefined {
  const key = normalizeArabicEntityKey(candidateName);
  if (!key) return undefined;

  const exact = characters.find(
    (c) =>
      normalizeArabicEntityKey(c.canonicalName) === key ||
      (Array.isArray(c.aliases) ? c.aliases : []).some((a) => normalizeArabicEntityKey(a) === key),
  );
  if (exact) return exact;

  // Allow safe first-token matching when unique (e.g., "طارق" vs "طارق المنصور")
  const firstToken = key.split(" ")[0];
  if (firstToken.length >= 2) {
    const partialMatches = characters.filter((c) => {
      const cFirst = normalizeArabicEntityKey(c.canonicalName).split(" ")[0];
      return cFirst === firstToken;
    });
    if (partialMatches.length === 1) return partialMatches[0];
  }
  return undefined;
}

export function inferEntityType(
  name: string,
  roleHint?: string,
  existingType?: CharacterEntityType,
  visualHint?: string,
): CharacterEntityType {
  if (existingType && ["human", "dragon", "creature", "spirit"].includes(existingType)) {
    return existingType;
  }
  const cleanName = (name || "").toLowerCase();
  const cleanRole = (roleHint || "")
    .toLowerCase()
    .replace(/(?:قاتل|صياد|صائده?|صائد|مروض|عدو|قاهر|سلالة|ضد)\s*(?:ال)?تنانين|dragon[-_\s]?slayer|dragon[-_\s]?hunter/gi, "");
  const cleanVis = (visualHint || "").toLowerCase();

  // Check canonical name first (strongest signal)
  if (/^تنين|تنين\s|فرخ\s*(?:ال)?تنين|التنين\s|wyvern|drake|dragon/.test(cleanName)) {
    return "dragon";
  }
  if (/الهمس\s*المظلم|همس\s*مظلم|^طيف|^شبح|^روح|wraith|spirit|ghost|phantom|shadow entity/.test(cleanName)) {
    return "spirit";
  }
  if (/^وحش|^مخلوق|^كائن|^غول|^عفريت|beast|monster|creature|mutant|hound/.test(cleanName)) {
    return "creature";
  }

  // Fallback to role/anatomy ONLY when unambiguous creature terms remain (never human-role phrases)
  if (/\b(?:ancient|colossal|massive|winged)\b.*\bdragon\b|آخر التنانين|تنين قديم|تنين أسود|تنين اسود|reptilian|wingspan|dragon skull/.test(`${cleanRole} ${cleanVis}`)) {
    return "dragon";
  }
  if (/كيان ظلي|طيف غير بشري|spectral apparition|amorphous shadow/.test(`${cleanRole} ${cleanVis}`)) {
    return "spirit";
  }
  if (/وحش غير بشري|مخلوق غير بشري|non-humanoid monster|quadrupedal beast/.test(`${cleanRole} ${cleanVis}`)) {
    return "creature";
  }
  return "human";
}

export function isNonHumanEntity(char: {
  canonicalName: string;
  role?: string;
  entityType?: CharacterEntityType;
  visualFixed?: Partial<CharacterEntry["visualFixed"]>;
}): boolean {
  const t = inferEntityType(
    char.canonicalName,
    char.role,
    char.entityType,
    `${char.visualFixed?.ageLook || ""} ${char.visualFixed?.build || ""}`,
  );
  return t !== "human";
}

const FEMALE_NAMES_HINT = [
  "ليلى", "ندى", "سلمى", "مريم", "نور", "سارة", "ساره", "آية", "اية", "هبة", "فاطمة",
  "عائشة", "أمل", "امل", "دينا", "رنا", "ياسمين", "هند", "زهراء", "زينب", "حسناء",
  "أمينة", "امينة", "مي", "لينا", "تالا", "جنى", "ريم", "شيرين", "هناء", "هدى",
  "إيمان", "سميرة", "نورة", "منى", "أروى", "شهد", "لجين", "سعاد", "عبير", "ربى",
  "layla", "leila", "nada", "salma", "maryam", "noor", "sara", "sarah", "aya", "heba",
  "fatima", "aisha", "amal", "dina", "rana", "yasmin", "hend", "zahra", "zainab",
  "amina", "lina", "reem", "hana", "huda", "mona", "arwa", "elena", "maya", "claire",
];

export function inferCharacterGender(
  name: string,
  roleHint?: string,
  explicitGender?: CharacterGender | string | null,
): CharacterGender {
  if (explicitGender === "female" || explicitGender === "male") return explicitGender;
  const hayRaw = `${name || ""} ${roleHint || ""}`.toLowerCase();
  if (/\bfemale\b|\bwoman\b|\bgirl\b|\bheroine\b|\blady\b|\bqueen\b|\bprincess\b/.test(hayRaw)) {
    return "female";
  }
  if (/\bmale\b|\bman\b|\bboy\b|\bhero\b|\bking\b|\bprince\b/.test(hayRaw)) {
    return "male";
  }
  const firstToken = (name || "").trim().split(/\s+/)[0]?.toLowerCase() || "";
  if (FEMALE_NAMES_HINT.some((fn) => firstToken === fn || firstToken.startsWith(fn))) {
    return "female";
  }
  if (/بطلة|صحفية|الصحفية|أمينة|امينة|محققة|مهندسة|طبيبة|أستاذة|باحثة|مراسلة|محاسبة|ملكة|أميرة|امرأة|فتاة|أخت|زوجة|ابنة/.test(hayRaw)) {
    return "female";
  }
  return "male";
}

export interface CastPalettePreset {
  id: string;
  labelAr: string;
  colorNameEn: string;
  hex: string;
  accentEn: string;
}

export const DISTINCT_CAST_PALETTES: CastPalettePreset[] = [
  { id: "deep-navy", labelAr: "كحلي داكن مع فضي", colorNameEn: "deep navy", hex: "#1F3557", accentEn: "cool silver clasps" },
  { id: "muted-burgundy", labelAr: "عنابي هادئ مع كريمي", colorNameEn: "muted burgundy", hex: "#6B2D3D", accentEn: "warm cream inner layer" },
  { id: "dusty-teal", labelAr: "أزرق مخضّر مغبّر مع رمادي", colorNameEn: "dusty teal", hex: "#2D5F66", accentEn: "pale stone buttons" },
  { id: "olive-green", labelAr: "زيتي عسكري مع نحاسي", colorNameEn: "olive green", hex: "#4B5939", accentEn: "brushed brass trim" },
  { id: "warm-taupe", labelAr: "بيج رمادي دافئ مع شوكولاتة", colorNameEn: "warm taupe", hex: "#7A6B58", accentEn: "dark espresso leather" },
  { id: "charcoal-obsidian", labelAr: "فحمي داكن مع لؤلؤي", colorNameEn: "charcoal obsidian", hex: "#26282E", accentEn: "pearl-gray piping" },
  { id: "ochre-camel", labelAr: "جملي دافئ مع أردوازي", colorNameEn: "warm camel ochre", hex: "#9E7038", accentEn: "slate wool trim" },
  { id: "rust-terracotta", labelAr: "قرميدي محروق مع كحلي", colorNameEn: "rust terracotta", hex: "#8A4632", accentEn: "matte iron buckles" },
  { id: "forest-pine", labelAr: "أخضر صنوبري مع عاجي", colorNameEn: "forest pine", hex: "#24473A", accentEn: "muted ivory collar" },
  { id: "slate-plum", labelAr: "برقوقي رمادي مع ذهبي مطفأ", colorNameEn: "slate plum", hex: "#4E3A54", accentEn: "aged bronze accents" },
  { id: "steel-blue", labelAr: "أزرق فولاذي مع أبيض مائل للرمادي", colorNameEn: "steel blue", hex: "#456380", accentEn: "off-white ribbed knit" },
  { id: "ash-cream", labelAr: "كريمي رمادي مع جرافيت", colorNameEn: "ash cream", hex: "#B9B2A3", accentEn: "graphite seams" },
];

export interface WardrobeTemplate {
  category: string;
  labelAr: string;
  genderFit: "male" | "female" | "any";
  roleKeywords: string[];
  frontTemplate: (colorEn: string, accentEn: string, modestSuffix: string) => string;
  backTemplate: (colorEn: string, accentEn: string) => string;
  materialsAr: (labelAr: string) => string;
}

export const ROLE_WARDROBE_CATALOG: WardrobeTemplate[] = [
  {
    category: "trench-coat",
    labelAr: "معطف تحقيق طويل",
    genderFit: "male",
    roleKeywords: ["محقق", "تحقيق", "بطل", "ضابط", "رئيسي"],
    frontTemplate: (c, a, m) => `Tailored double-breasted ${c} wool trench coat with storm flap and ${a}, worn over a high-neck dark knit shirt, straight trousers, lace-up leather boots${m}`,
    backTemplate: (c, a) => `Long ${c} trench coat rear with inverted center vent, belted waist tab with ${a}, structured shoulder yoke`,
    materialsAr: (l) => `صوف سميك ${l}، أزرار مطفأة، وحذاء جلدي عملي`,
  },
  {
    category: "three-piece-suit",
    labelAr: "بدلة رسمية ثلاثية القطع",
    genderFit: "male",
    roleKeywords: ["منسق", "مدير", "رجل أعمال", "دبلوماسي", "مستشار", "وزير", "هيئة", "تاجر"],
    frontTemplate: (c, a, m) => `Crisp ${c} three-piece tailored suit with fitted waistcoat, structured lapels, crisp pale collar shirt, silk tie and ${a}, dress shoes${m}`,
    backTemplate: (c, a) => `Sharp tailored ${c} suit jacket rear with twin side vents and tapered trousers, clean shoulder seams with ${a}`,
    materialsAr: (l) => `قماش صوفي مفصّل ${l}، قميص قطني ناعم، وحزام جلدي`,
  },
  {
    category: "tweed-jacket",
    labelAr: "سترة تويد أكاديمية",
    genderFit: "male",
    roleKeywords: ["محاسب", "أستاذ", "باحث", "كاتب", "أرشيف", "طبيب", "عالم", "مؤرخ"],
    frontTemplate: (c, a, m) => `Textured ${c} tweed blazer with suede elbow patches, buttoned waistcoat over pale shirt, rolled cuff detail, relaxed chinos and ${a}${m}`,
    backTemplate: (c) => `Structured ${c} tweed jacket back showing woven herringbone grain and central pleat, simple trouser silhouette`,
    materialsAr: (l) => `صوف تويد محبوك ${l}، رقع مرفق جلدية، وقميص كتان`,
  },
  {
    category: "work-shirt",
    labelAr: "قميص عمل ميداني عملي",
    genderFit: "male",
    roleKeywords: ["عامل", "مهندس", "فني", "حرفي", "حداد", "ميكانيكي", "متقاعد", "صياد"],
    frontTemplate: (c, a, m) => `Sturdy ${c} heavy-cotton button work shirt with chest utility pockets, rolled sleeves over ribbed undershirt, reinforced canvas trousers, heavy work boots and ${a}${m}`,
    backTemplate: (c) => `Simple practical ${c} work shirt back with shoulder gusset pleats and utility loop, rugged canvas trouser seat`,
    materialsAr: (l) => `قطن متين ${l}، جيوب أدوات، وأحذية عمل سميكة`,
  },
  {
    category: "bomber-jacket",
    labelAr: "سترة طيار / ميدان قصيرة",
    genderFit: "male",
    roleKeywords: ["سائق", "كشاف", "لص", "مقاتل", "طيار", "مراس", "شاب"],
    frontTemplate: (c, a, m) => `Cropped ${c} canvas field bomber jacket with stand-up ribbed collar and ${a}, layered over grey crewneck tee, tactical cargo pants, sturdy high-top boots${m}`,
    backTemplate: (c) => `Compact ${c} bomber jacket rear with gathered ribbed hem and articulated shoulder seams, utility cargo legs`,
    materialsAr: (l) => `قماش قنب معالج ${l}، ياقة محبوكة، وبنطال عملي متعدد الجيوب`,
  },
  {
    category: "field-parka",
    labelAr: "سترة باركا بقبعة عملية",
    genderFit: "male",
    roleKeywords: ["مراقب", "جندي", "حارس", "كشاف", "رحالة", "استطلاع"],
    frontTemplate: (c, a, m) => `Weatherproof ${c} hip-length field parka with drawstring waist, matte zip placket and ${a}, layered wool sweater underneath, dark insulated boots${m}`,
    backTemplate: (c) => `Clean ${c} hooded parka rear with flat folded hood, fishtail hem split and reinforced seams`,
    materialsAr: (l) => `قماش مقاوم للمطر ${l}، بطانة داخلية دافئة، وحبال شد قطنية`,
  },
  {
    category: "blazer-coat",
    labelAr: "بليزر طويل مفصّل للنساء",
    genderFit: "female",
    roleKeywords: ["صحفية", "مراسلة", "محامية", "محققة", "قائدة", "بطلة", "مديرة"],
    frontTemplate: (c, a, m) => `Modest longline ${c} structured blazer coat worn open over a high-neck blouse and ${a}, belted high-waist wide trousers, practical low-heel ankle boots${m}`,
    backTemplate: (c, a) => `Streamlined long ${c} tailored blazer back falling to mid-thigh with center vent and subtle waist darting, ${a}`,
    materialsAr: (l) => `كريب صوفي متماسك ${l}، بلوزة قطنية ساترة، وحقيبة كتف جلدية`,
  },
  {
    category: "long-cardigan",
    labelAr: "كارديغان طويل بأزرار وطبقات",
    genderFit: "female",
    roleKeywords: ["أمينة", "أرشيف", "باحثة", "كاتبة", "طبيبة", "معلمة", "أستاذة", "محاسبة"],
    frontTemplate: (c, a, m) => `Modest knee-length ${c} knitted trench cardigan layered over a crisp tucked high-collar shirt and ${a}, pleated midi skirt or relaxed wide-leg trousers, flat oxford shoes${m}`,
    backTemplate: (c) => `Softly draped ${c} knit cardigan rear with ribbed cuffs, waist sash tie, and flowing modest lower silhouette`,
    materialsAr: (l) => `صوف ناعم محبوك ${l}، قميص قطني فاتح، وأزرار خشبية مطفأة`,
  },
  {
    category: "tunic-vest",
    labelAr: "صديرية عملية فوق تونيك طويل",
    genderFit: "female",
    roleKeywords: ["مهندسة", "حرفية", "مقاتلة", "صانعة", "فنية", "رحالة", "استطلاع"],
    frontTemplate: (c, a, m) => `Modest mid-thigh ${c} structured vest worn over a loose long-sleeve linen tunic with ${a}, leather utility crossbody strap, full-length tapered cargo trousers, sturdy boots${m}`,
    backTemplate: (c, a) => `Practical ${c} utility vest back with small buckle cinch over flowing tunic hem, ${a}`,
    materialsAr: (l) => `كتان ثقيل وقماش متين ${l}، حزام جلدي عملي، وحذاء ميداني`,
  },
  {
    category: "flowing-overcoat",
    labelAr: "معطف كلاسيكي ناعم بحزام",
    genderFit: "female",
    roleKeywords: ["سيدة", "أميرة", "دبلوماسية", "مستشارة", "مريضة", "شخصية"],
    frontTemplate: (c, a, m) => `Elegant modest calf-length ${c} belted wool overcoat with rounded shawl collar and ${a}, long sleeves covering wrists, full-length tailored trousers, modest leather boots${m}`,
    backTemplate: (c) => `Graceful ${c} wrap overcoat rear with wide waist tie sash and flared modest pleated hem`,
    materialsAr: (l) => `جوخ صوفي ناعم ${l}، حزام قماشي عريض، وحواف مطرزة بهدوء`,
  },
  {
    category: "scholar-robe",
    labelAr: "رداء باحث/أكاديمي بطبقات",
    genderFit: "any",
    roleKeywords: ["عالم", "فيلسوف", "قاض", "حكيم", "مكتبي", "أرشيف", "كيميائي"],
    frontTemplate: (c, a, m) => `Layered modest ${c} scholar coat-robe with wide mandarin collar and ${a}, woven sash belt holding notebook satchel, full-length straight trousers, soft leather shoes${m}`,
    backTemplate: (c) => `Flowing ${c} scholar robe rear with double box-pleat along shoulder yoke and clean long hem`,
    materialsAr: (l) => `كتان منسوج ثقيل ${l}، ياقة مرتفعة، وحزام قماشي`,
  },
  {
    category: "hooded-cloak",
    labelAr: "عباءة سفر عملية بقبعة",
    genderFit: "any",
    roleKeywords: ["مسافر", "منفي", "هارب", "ساحر", "متجول", "حارس", "مخادع"],
    frontTemplate: (c, a, m) => `Layered travel outfit featuring a practical ${c} short hooded shoulder cloak clasped with ${a} over a high-neck long-sleeve tunic, belted trousers, worn travel boots${m}`,
    backTemplate: (c) => `Sweeping ${c} travel cloak rear draped smoothly over upper back and tunic, structured shoulder clasp`,
    materialsAr: (l) => `صوف سفر كثيف ${l}، مشبك معدني مطفأ، وجلد مدبوغ`,
  },
];

export function defaultVisualForEntityType(
  project: StudioProject,
  entityType: CharacterEntityType,
  name: string,
  roleHint?: string,
  indexSeed = 0,
  explicitGender?: CharacterGender,
): CharacterEntry["visualFixed"] {
  const isBw = project.styleProfile.id === "style-manga-bw-screentone";
  const isHatchling = /فرخ|صغير|hatchling|young|baby/.test(`${name} ${roleHint || ""}`.toLowerCase());

  if (entityType === "dragon") {
    if (isHatchling) {
      return {
        ageLook: "newly hatched mutated dragon hatchling (strictly non-humanoid beast)",
        build: "compact sinewy quadrupedal reptilian hatchling body, oversized jagged claws, stubby torn leathery wings, barbed whip tail",
        faceAndEyes: "elongated horned reptilian muzzle with sharp needle fangs, burning crimson slit-pupil eyes, jagged obsidian skull plates",
        hair: "NO hair — sharp ash-black bone spikes and serrated dorsal crest running down spine",
        marks: "cracked glowing magma fissures pulsing between wet dark scales, dripping dark venom around fangs",
        palette: isBw
          ? "Pure ink black scales, crisp white halftone bone ridges"
          : "Charred obsidian-black scales, volcanic ash-gray underbelly, glowing ember-crimson cracks and eye slits",
      };
    }
    return {
      ageLook: "colossal ancient winged black ash dragon (strictly non-humanoid four-legged winged beast)",
      build: "monumental armored reptilian body, massive tattered bat-like leather wings spanning wider than cliffs, thick muscular neck, heavy clawed talons, long spiked tail",
      faceAndEyes: "ferocious horned dragon skull with swept-back obsidian horns, gaping fanged jaws exhaling smoke, intense glowing amber-crimson slit-pupil eyes",
      hair: "NO hair — jagged charred-bone spinal crests, neck plates, and overlapping razor-edged volcanic scales",
      marks: "deep glowing magma cracks along chest ribs and wing membranes, drifting volcanic ash and embers pouring from scales",
      palette: isBw
        ? "Deep ink-black armored scales, stark white ember glow rim, harsh screentone ash"
        : "Matte charcoal-obsidian dragon scales, dark ash-slate wing membranes, molten ember-amber and crimson furnace glow inside chest and jaws",
    };
  }

  if (entityType === "creature") {
    return {
      ageLook: "feral non-humanoid dark-fantasy monster creature",
      build: "predatory hunched quadrupedal or monstrous non-human silhouette, razor claws, jagged dorsal carapace, powerful limbs",
      faceAndEyes: "monstrous fanged head with alien bone plates and glowing predatory slit eyes (zero human face)",
      hair: "NO human hair — textured armored hide, chitin ridges, jagged spines, or coarse dark mane",
      marks: "battle scars and glowing dark energy veins across hide",
      palette: isBw
        ? "Stark black silhouette hide, crisp halftone grey ridges"
        : "Ash charcoal hide, bone-ivory claws, sharp crimson or amber bioluminescent accents",
    };
  }

  if (entityType === "spirit") {
    return {
      ageLook: "abstract ethereal shadow entity / dark whisper apparition (non-humanoid spectral form)",
      build: "shifting amorphous pillar of jagged ink-black smoke tendrils, swirling ash ribbons, and fractured shadow silhouette with zero human body",
      faceAndEyes: "no human face — only hollow swirling darkness pierced by faint glowing pale-crimson or ember pinpoint eyes",
      hair: "NO hair — dissolving soot wisps and tattered ink smoke trails",
      marks: "floating faint fractured ember motes and smoky ink distortion streaks",
      palette: isBw
        ? "Pure pitch ink silhouette with jagged white negative-space cracks"
        : "Deep void obsidian ink smoke, muted cold slate mist, razor-thin glowing crimson-amber edge wisps",
    };
  }

  const gender = inferCharacterGender(name, roleHint, explicitGender);
  const castPalette = DISTINCT_CAST_PALETTES[Math.abs(indexSeed) % DISTINCT_CAST_PALETTES.length];
  const paletteDefault = isBw
    ? `Crisp black ink ${castPalette.id.replace("-", " ")} tonal split, stark white shirt highlights, monochrome halftone grey`
    : `${castPalette.colorNameEn} (${castPalette.hex}) dominant garment with ${castPalette.accentEn} and neutral slate shadows`;

  const maleHairOptions = [
    "tousled jet-black short hair with uneven windswept front bangs",
    "angular silver-ash short hair swept cleanly back at the temples",
    "cropped wavy warm-auburn hair with textured side layers",
    "medium slate-gray hair with asymmetrical bangs covering one brow",
    "curly dark espresso hair with defined undercut at the nape",
    "neatly parted dark chestnut short hair with side-swept temple fringe",
    "spiky charcoal-black hair trimmed tight around the ears",
  ];
  const femaleHairOptions = [
    "long dark chestnut hair tied neatly in a low bun with loose temple strands",
    "shoulder-length straight jet-black hair tucked behind both ears",
    "soft wavy espresso hair gathered into a modest low ponytail",
    "sleek dark auburn bob hair framing the jawline neatly",
    "braided midnight-indigo hair draped over one shoulder",
    "softly layered warm-brown mid-back hair with light side bangs",
  ];
  const maleEyeOptions = [
    "sharp narrowed amber-gold eyes, sculpted masculine square jawline, straight high nose bridge, thick dark brows",
    "cool hooded steel-blue eyes, lean angular masculine face, calm flat mouth line, straight brows",
    "intense deep crimson-brown eyes, broad determined chin, firm jaw, heavy brows",
    "tired sharp slate-gray eyes with subtle under-eye shadows, defined cheekbones, crisp brow ridge",
    "alert golden-olive eyes, rugged mature square jaw, faint laugh lines",
    "warm hazel-copper eyes behind thin wire-rim glasses, lean rectangular jaw, composed brow",
  ];
  const femaleEyeOptions = [
    "expressive almond emerald-green eyes with defined upper lashes, softer oval feminine jawline, neatly arched brows",
    "warm hazel-amber rounded eyes, delicate tapered chin, gentle cheekbones, graceful curved brows",
    "clear slate-blue eyes with crisp lashes, refined heart-shaped feminine face, poised calm lips",
    "sharp dark-espresso almond eyes behind thin oval glasses, graceful narrow jaw, refined arched brows",
    "soft violet-gray expressive eyes, smooth rounded cheekbones, subtle rosy lips, neat slender brows",
    "keen honey-brown eyes, balanced oval feminine face, slender nose bridge, crisp upper lashes",
  ];
  const maleAgeBuildOptions = [
    { age: "early 20s agile young man", build: "tall lean athletic male silhouette with broad shoulders and narrow waist" },
    { age: "late 20s composed man", build: "medium upright masculine build with firm shoulders and poised hands" },
    { age: "mid 30s seasoned veteran man", build: "broad sturdy muscular male build with grounded stance" },
    { age: "early 40s austere authority man", build: "tall narrow imposing masculine silhouette with squared shoulders" },
    { age: "late 50s older weathered man", build: "slightly stooped wiry male frame with seasoned posture" },
    { age: "mid 20s observant male scholar", build: "slim bookish masculine frame with neat posture" },
  ];
  const femaleAgeBuildOptions = [
    { age: "early 20s poised young woman", build: "slender graceful feminine silhouette with softer narrower shoulders" },
    { age: "mid 20s sharp observant woman", build: "slim medium-height feminine build with poised upright posture" },
    { age: "late 20s confident professional woman", build: "tall slender feminine silhouette with balanced shoulder-to-hip ratio" },
    { age: "early 30s composed woman", build: "mature graceful feminine frame with calm steady posture" },
    { age: "late teens bright apprentice woman", build: "petite nimble feminine frame with alert lively posture" },
  ];
  const marksOptions = [
    "faint diagonal nick across the outer left eyebrow",
    "small dark mole beneath the right lower eyelid",
    "clean thin-framed brass reading glasses and ink-stained fingertips",
    "subtle pale burn scar along the side of the neck",
    "faint expression crease between the brows",
    "minimalist silver ear stud and defined cheekbones",
    "light freckles dusted lightly across the nose bridge",
    "short healed scar along the outer jawline",
  ];

  const isFemale = gender === "female";
  const agePool = isFemale ? femaleAgeBuildOptions : maleAgeBuildOptions;
  const hairPool = isFemale ? femaleHairOptions : maleHairOptions;
  const eyePool = isFemale ? femaleEyeOptions : maleEyeOptions;
  const pickedProfile = agePool[Math.abs(indexSeed * 3 + name.length) % agePool.length];
  const pickedHair = hairPool[Math.abs(indexSeed * 5 + name.length) % hairPool.length];
  const pickedEyes = eyePool[Math.abs(indexSeed * 7 + name.length) % eyePool.length];
  const pickedMark = marksOptions[Math.abs(indexSeed * 11 + name.length) % marksOptions.length];

  const isCombatRole = roleHint?.includes("مقاتل") || roleHint?.includes("حارس");
  const buildFinal = isCombatRole
    ? isFemale
      ? "fit agile feminine athletic build with toned poise and balanced shoulders"
      : "sturdy athletic masculine combat build with broad shoulders"
    : pickedProfile.build;

  return {
    ageLook: pickedProfile.age,
    build: buildFinal,
    faceAndEyes: pickedEyes,
    hair: pickedHair,
    marks: pickedMark,
    palette: paletteDefault,
  };
}

export function defaultExclusionsForEntityType(entityType: CharacterEntityType): string[] {
  if (entityType === "dragon" || entityType === "creature") {
    return [
      "human face",
      "human body",
      "humanoid dragon",
      "dragon-man",
      "gijinka",
      "anime boy",
      "anime girl",
      "human hair",
      "wearing clothes",
      "coat",
      "armor suit",
      "3d plastic shading",
    ];
  }
  if (entityType === "spirit") {
    return [
      "human face",
      "anime boy",
      "anime girl",
      "normal clothing",
      "trench coat",
      "flesh skin",
      "3d plastic shading",
    ];
  }
  return ["wrong hair color", "inconsistent eyes", "3d plastic shading"];
}

function defaultCharacterVisual(
  project: StudioProject,
  name: string,
  roleHint?: string,
  indexSeed = 0,
  explicitType?: CharacterEntityType,
  explicitGender?: CharacterGender,
): CharacterEntry["visualFixed"] {
  const entityType = inferEntityType(name, roleHint, explicitType);
  return defaultVisualForEntityType(project, entityType, name, roleHint, indexSeed, explicitGender);
}

export function pickDistinctWardrobeAndPalette(
  project: StudioProject,
  character: CharacterEntry,
  existingOutfits: OutfitVersion[] = project.outfits,
  seedOffset = 0,
): { template: WardrobeTemplate; palette: CastPalettePreset } {
  const gender = inferCharacterGender(character.canonicalName, character.role, character.gender);
  const roleLower = (character.role || "").toLowerCase();

  const usedColors = new Set<string>();
  const usedCategories = new Set<string>();
  for (const o of existingOutfits) {
    if (o.characterId === character.id) continue;
    if (o.primaryColorHex) usedColors.add(o.primaryColorHex.toUpperCase());
    if (o.garmentCategory) usedCategories.add(o.garmentCategory);
  }
  for (const c of project.characters) {
    if (c.id === character.id) continue;
    if (c.primaryColorHex) usedColors.add(c.primaryColorHex.toUpperCase());
    if (c.primaryGarment) usedCategories.add(c.primaryGarment);
  }

  const genderPool = ROLE_WARDROBE_CATALOG.filter(
    (t) => t.genderFit === gender || t.genderFit === "any",
  );
  const roleMatched = genderPool.filter((t) =>
    t.roleKeywords.some((kw) => roleLower.includes(kw)),
  );
  const candidateTemplates = roleMatched.length > 0 ? roleMatched : genderPool;

  const unusedTemplate = candidateTemplates.find((t) => !usedCategories.has(t.category))
    || genderPool.find((t) => !usedCategories.has(t.category))
    || candidateTemplates[Math.abs(seedOffset + character.canonicalName.length) % candidateTemplates.length];

  const startIdx = Math.abs(seedOffset + project.characters.findIndex((c) => c.id === character.id) + character.canonicalName.length);
  let chosenPalette: CastPalettePreset | undefined;
  for (let i = 0; i < DISTINCT_CAST_PALETTES.length; i += 1) {
    const p = DISTINCT_CAST_PALETTES[(startIdx + i) % DISTINCT_CAST_PALETTES.length];
    if (!usedColors.has(p.hex.toUpperCase())) {
      chosenPalette = p;
      break;
    }
  }
  if (!chosenPalette) {
    chosenPalette = DISTINCT_CAST_PALETTES[startIdx % DISTINCT_CAST_PALETTES.length];
  }

  return { template: unusedTemplate, palette: chosenPalette };
}

export function defaultOutfitForCharacter(
  project: StudioProject,
  character: CharacterEntry,
  chapterNumber: number,
  outfitHint?: ExtractedOutfitInput,
  existingOutfits: OutfitVersion[] = project.outfits,
): OutfitVersion {
  const isBw = project.styleProfile.id === "style-manga-bw-screentone";
  const entityType = inferEntityType(character.canonicalName, character.role, character.entityType, character.visualFixed.ageLook);
  if (entityType !== "human") {
    const surfaceDesc =
      entityType === "dragon"
        ? "Natural volcanic obsidian dragon scales, armored chest plates, jagged dorsal spikes, leathery tattered wings (ZERO human clothing)"
        : entityType === "spirit"
          ? "Swirling ink-black smoke tendrils and ash-slate ethereal mist (ZERO human clothing)"
          : "Natural armored creature hide, bone plates, jagged claws (ZERO human clothing)";
    return {
      id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      characterId: character.id,
      label: outfitHint?.label?.trim() || `الهيئة الطبيعية — غير بشري`,
      versionTag: `nat-v${chapterNumber}.0`,
      validFromChapter: outfitHint?.validFromChapter || Math.max(1, chapterNumber),
      validToChapter: null,
      garmentCategory: `natural-${entityType}`,
      primaryColorHex: "#1E1F24",
      frontDesc: surfaceDesc,
      backDesc: surfaceDesc,
      materialsAndColors:
        entityType === "dragon"
          ? "حراشف بازلتية سوداء، قرون، وأغشية أجنحة متوهجة بالحمم"
          : entityType === "spirit"
            ? "دخان حبر أسود وشظايا رماد طافية"
            : "جلد وحش مدرّع ومخالب عظمية",
      conditionState: outfitHint?.conditionState?.trim() || "هيئة طبيعية كاملة",
    };
  }

  const gender = inferCharacterGender(character.canonicalName, character.role, character.gender);
  const { template, palette } = pickDistinctWardrobeAndPalette(project, character, existingOutfits);
  const preferHijab = gender === "female" && project.contentGuardrails?.preferHijabForWomen === true;
  const modestSuffix = preferHijab
    ? ", paired with a matching modest headscarf/hijab neatly covering hair and neck"
    : "";

  const fallbackFront = isBw
    ? `${template.frontTemplate("stark monochrome charcoal/slate", "clean white contrast seams", modestSuffix)} (crisp black ink halftone finish)`
    : template.frontTemplate(palette.colorNameEn, palette.accentEn, modestSuffix);
  const fallbackBack = template.backTemplate(
    isBw ? "monochrome charcoal" : palette.colorNameEn,
    isBw ? "crisp white contrast trim" : palette.accentEn,
  );

  return {
    id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    characterId: character.id,
    label: outfitHint?.label?.trim() || `${template.labelAr} — ${palette.labelAr.split(" ")[0]}`,
    versionTag: `out-v${chapterNumber}.0`,
    validFromChapter: outfitHint?.validFromChapter || Math.max(1, chapterNumber),
    validToChapter: null,
    garmentCategory: outfitHint?.garmentCategory || template.category,
    primaryColorHex: outfitHint?.primaryColorHex || palette.hex,
    frontDesc: outfitHint?.frontDesc?.trim() || fallbackFront,
    backDesc: outfitHint?.backDesc?.trim() || fallbackBack,
    materialsAndColors:
      outfitHint?.materialsAndColors?.trim() ||
      (isBw ? `حبر أسود صلب وتظليل شبكي رمادي (${template.labelAr})` : template.materialsAr(palette.labelAr)),
    conditionState: outfitHint?.conditionState?.trim() || "سليم وجاهز للمشهد",
  };
}

/**
 * Non-destructively merges extracted Characters, Outfits, Environments, MotionRules, and WorldFacts
 * into a StudioProject without overwriting locked fields, approved portraits, or canon facts.
 */
export function mergeExtractedBible(
  prev: StudioProject,
  payload: ExtractedBiblePayload,
  chapterNumber = 1,
): { project: StudioProject; stats: BibleMergeStats } {
  const stats: BibleMergeStats = {
    addedCharacters: 0,
    updatedCharacters: 0,
    addedOutfits: 0,
    addedEnvironments: 0,
    addedPropCards: 0,
    addedMotionRules: 0,
    addedFacts: 0,
  };

  const nextCharacters = prev.characters.map((c) => ({
    ...c,
    aliases: Array.isArray(c.aliases) ? [...c.aliases] : [],
    exclusions: Array.isArray(c.exclusions) ? [...c.exclusions] : [],
    visualFixed: { ...(c.visualFixed || {}) },
    knowledgeMatrix: Array.isArray(c.knowledgeMatrix) ? [...c.knowledgeMatrix] : [],
    lockedFields: Array.isArray(c.lockedFields) ? [...c.lockedFields] : [],
  }));

  // 1. Merge Characters
  const autoPromotedProps: ExtractedPropCardInput[] = [];
  (payload.characters || []).forEach((incoming, idx) => {
    const cleanName = (incoming.canonicalName || "").trim();
    if (!cleanName || cleanName.length < 2) return;
    if (isNonCharacterSpeaker(cleanName)) {
      if (/(?:باب|فاصل|زجاج|مفتاح|ساعة|تذكرة|ملف|مستند|كشاف|هاتف|نافذة|بوابة)/.test(cleanName)) {
        autoPromotedProps.push({
          name: cleanName,
          canonicalDescAr: incoming.role?.trim() || cleanName,
          defaultGrasp: inferLocalPropGrasp(cleanName),
        });
      }
      return;
    }

    const existing = findMatchingCharacter(nextCharacters, cleanName);
    if (!existing) {
      const resolvedEntityType = inferEntityType(
        cleanName,
        incoming.role,
        incoming.entityType,
        `${incoming.visualFixed?.ageLook || ""} ${incoming.visualFixed?.build || ""}`,
      );
      if (resolvedEntityType === "human" && /[\u0600-\u06FF]/.test(cleanName) && !isLikelyArabicCharacterName(cleanName)) {
        // Promote physical barriers / props if accidentally emitted as a character
        if (/(?:باب|فاصل|زجاج|مفتاح|ساعة|تذكرة|ملف|مستند|كشاف|هاتف|نافذة|بوابة)/.test(cleanName)) {
          autoPromotedProps.push({
            name: cleanName,
            canonicalDescAr: incoming.role?.trim() || cleanName,
            defaultGrasp: inferLocalPropGrasp(cleanName),
          });
        }
        return;
      }
      const resolvedGender =
        resolvedEntityType === "human"
          ? inferCharacterGender(cleanName, incoming.role, incoming.gender)
          : undefined;
      const defaults = defaultCharacterVisual(
        prev,
        cleanName,
        incoming.role,
        nextCharacters.length + idx,
        resolvedEntityType,
        resolvedGender,
      );
      const vf = incoming.visualFixed || {};
      const incomingAgeLooksHuman =
        resolvedEntityType !== "human" &&
        /young adult|early 20s|teen|manhwa facial proportions|anime boy|anime girl/i.test(
          `${vf.ageLook || ""} ${vf.hair || ""}`,
        );
      const newChar: CharacterEntry = {
        id: `char-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        canonicalName: cleanName,
        aliases: Array.isArray(incoming.aliases)
          ? incoming.aliases.map((a) => a.trim()).filter(Boolean)
          : [],
        entityType: resolvedEntityType,
        gender: resolvedGender,
        role: (incoming.role || (resolvedEntityType === "dragon" ? "تنين / كيان أسطوري" : resolvedEntityType === "spirit" ? "طيف / همس مظلم" : resolvedEntityType === "creature" ? "مخلوق / وحش" : "شخصية محورية")).trim(),
        externalGoal: (incoming.externalGoal || "").trim(),
        internalNeed: (incoming.internalNeed || "").trim(),
        flaw: (incoming.flaw || "").trim(),
        voiceNotes: (incoming.voiceNotes || "نبرة متماسكة قصيرة الجمل مناسبة للمانهوا").trim(),
        visualFixed: incomingAgeLooksHuman
          ? defaults
          : {
              ageLook: isUsefulVisualValue(vf.ageLook) ? vf.ageLook.trim() : defaults.ageLook,
              build: isUsefulVisualValue(vf.build) ? vf.build.trim() : defaults.build,
              faceAndEyes: isUsefulVisualValue(vf.faceAndEyes) ? vf.faceAndEyes.trim() : defaults.faceAndEyes,
              hair: isUsefulVisualValue(vf.hair) ? vf.hair.trim() : defaults.hair,
              marks: isUsefulVisualValue(vf.marks) ? vf.marks.trim() : defaults.marks,
              palette: isUsefulVisualValue(vf.palette) ? vf.palette.trim() : defaults.palette,
            },
        exclusions:
          Array.isArray(incoming.exclusions) && incoming.exclusions.length > 0 && !incomingAgeLooksHuman
            ? incoming.exclusions.map((e) => e.trim()).filter(Boolean)
            : defaultExclusionsForEntityType(resolvedEntityType),
        portraitUrl: null,
        referenceApproved: false,
        referenceVersion: "ref-v1.0",
        knowledgeMatrix: Array.isArray(incoming.knowledgeRules)
          ? incoming.knowledgeRules
              .filter((r) => r?.secretOrFact?.trim())
              .map((r, rIdx) => ({
                id: `kr-${Date.now()}-${idx}-${rIdx}`,
                secretOrFact: r.secretOrFact.trim(),
                knownFromChapter:
                  typeof r.knownFromChapter === "number" && r.knownFromChapter > 0
                    ? r.knownFromChapter
                    : null,
                forbiddenPhraseHint: r.forbiddenPhraseHint?.trim() || undefined,
              }))
          : [],
        currentInjuries: "لا توجد إصابات مسجلة",
        currentItems: (incoming.currentItems || "").trim(),
        lockedFields: ["canonicalName"],
      };
      nextCharacters.push(newChar);
      stats.addedCharacters += 1;
      return;
    }

    // Update only unlocked & empty/placeholder fields on existing character
    const locked = new Set(existing.lockedFields);
    let touched = false;

    if (!locked.has("role") && !existing.role.trim() && incoming.role?.trim()) {
      existing.role = incoming.role.trim();
      touched = true;
    }
    if (!locked.has("externalGoal") && !existing.externalGoal.trim() && incoming.externalGoal?.trim()) {
      existing.externalGoal = incoming.externalGoal.trim();
      touched = true;
    }
    if (!locked.has("internalNeed") && !existing.internalNeed.trim() && incoming.internalNeed?.trim()) {
      existing.internalNeed = incoming.internalNeed.trim();
      touched = true;
    }
    if (!locked.has("flaw") && !existing.flaw.trim() && incoming.flaw?.trim()) {
      existing.flaw = incoming.flaw.trim();
      touched = true;
    }
    if (!locked.has("voiceNotes") && !existing.voiceNotes.trim() && incoming.voiceNotes?.trim()) {
      existing.voiceNotes = incoming.voiceNotes.trim();
      touched = true;
    }
    if (!locked.has("currentItems") && !existing.currentItems.trim() && incoming.currentItems?.trim()) {
      existing.currentItems = incoming.currentItems.trim();
      touched = true;
    }

    if (!locked.has("visualFixed") && incoming.visualFixed) {
      const vfKeys: (keyof CharacterEntry["visualFixed"])[] = [
        "ageLook",
        "build",
        "faceAndEyes",
        "hair",
        "marks",
        "palette",
      ];
      for (const k of vfKeys) {
        const cur = existing.visualFixed[k];
        const inc = incoming.visualFixed[k];
        if (!isUsefulVisualValue(cur) && isUsefulVisualValue(inc)) {
          existing.visualFixed[k] = inc.trim();
          touched = true;
        }
      }
    }

    if (Array.isArray(incoming.knowledgeRules)) {
      for (const kr of incoming.knowledgeRules) {
        const factText = (kr.secretOrFact || "").trim();
        if (!factText) continue;
        const factKey = normalizeArabicEntityKey(factText);
        const dup = existing.knowledgeMatrix.some(
          (k) => normalizeArabicEntityKey(k.secretOrFact) === factKey,
        );
        if (!dup) {
          existing.knowledgeMatrix.push({
            id: `kr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            secretOrFact: factText,
            knownFromChapter:
              typeof kr.knownFromChapter === "number" && kr.knownFromChapter > 0
                ? kr.knownFromChapter
                : null,
            forbiddenPhraseHint: kr.forbiddenPhraseHint?.trim() || undefined,
          });
          touched = true;
        }
      }
    }

    if (touched) stats.updatedCharacters += 1;
  });

  // 2. Merge Outfits (and guarantee every character has at least 1 distinct starter outfit)
  const nextOutfits = [...prev.outfits];
  (payload.outfits || []).forEach((incomingOutfit) => {
    const owner = findMatchingCharacter(nextCharacters, incomingOutfit.characterName);
    if (!owner) return;
    const labelClean = (incomingOutfit.label || "").trim() || `الزي الرئيسي — الفصل ${chapterNumber}`;
    const labelKey = normalizeArabicEntityKey(labelClean);
    const isGenericStarter = /^(?:الزي\s*(?:الافتتاحي|الأساسي|الرئيسي))(?:\s*[—–-]\s*الفصل\s*\d+)?$/i.test(labelClean);
    const ownerHasAnyOutfit = nextOutfits.some((o) => o.characterId === owner.id);
    if (isGenericStarter && ownerHasAnyOutfit) return;
    const dup = nextOutfits.some(
      (o) =>
        o.characterId === owner.id &&
        normalizeArabicEntityKey(o.label) === labelKey,
    );
    if (!dup) {
      const created = defaultOutfitForCharacter(prev, owner, chapterNumber, incomingOutfit, nextOutfits);
      if (!owner.primaryGarment && created.garmentCategory) owner.primaryGarment = created.garmentCategory;
      if (!owner.primaryColorHex && created.primaryColorHex) owner.primaryColorHex = created.primaryColorHex;
      nextOutfits.push(created);
      stats.addedOutfits += 1;
    }
  });

  nextCharacters.forEach((char) => {
    const hasOutfit = nextOutfits.some((o) => o.characterId === char.id);
    if (!hasOutfit) {
      const created = defaultOutfitForCharacter(prev, char, chapterNumber, undefined, nextOutfits);
      if (!char.primaryGarment && created.garmentCategory) char.primaryGarment = created.garmentCategory;
      if (!char.primaryColorHex && created.primaryColorHex) char.primaryColorHex = created.primaryColorHex;
      nextOutfits.push(created);
      stats.addedOutfits += 1;
    }
  });

  // 3. Merge Environments (with deep spatial, directional, semantic dedupe, and movement enrichment)
  const nextEnvironments = [...prev.environments];
  (payload.environments || []).forEach((incomingEnv) => {
    const cleanName = (incomingEnv.name || "").trim();
    if (isNonEnvironmentNoise(cleanName)) return;
    const targetIdx = nextEnvironments.findIndex((e) =>
      areEnvironmentsSemanticallyDuplicate(e, { name: cleanName }),
    );
    const normalizedZones =
      incomingEnv.spatialZones &&
      (incomingEnv.spatialZones.foreground || incomingEnv.spatialZones.midground || incomingEnv.spatialZones.background)
        ? {
            foreground: incomingEnv.spatialZones.foreground?.trim() || "",
            midground: incomingEnv.spatialZones.midground?.trim() || "",
            background: incomingEnv.spatialZones.background?.trim() || "",
          }
        : undefined;
    const normalizedAngles =
      incomingEnv.angleDescriptions &&
      (incomingEnv.angleDescriptions.establishing ||
        incomingEnv.angleDescriptions.reverse ||
        incomingEnv.angleDescriptions.depth)
        ? {
            establishing: incomingEnv.angleDescriptions.establishing?.trim() || "",
            reverse: incomingEnv.angleDescriptions.reverse?.trim() || "",
            depth: incomingEnv.angleDescriptions.depth?.trim() || "",
          }
        : undefined;

    if (targetIdx < 0) {
      const baseEnv: EnvironmentEntry = {
        id: `env-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        versionTag: `env-v${chapterNumber}.0`,
        compassLayout: incomingEnv.compassLayout?.trim() || "",
        landmarks: incomingEnv.landmarks?.trim() || "",
        lightingDefault: incomingEnv.lightingDefault?.trim() || "",
        weatherAndTime: incomingEnv.weatherAndTime?.trim() || "",
        materialsAndPalette: incomingEnv.materialsAndPalette?.trim() || "",
        stateChanges: incomingEnv.stateChanges?.trim() || `رُصد في الفصل ${chapterNumber}`,
        spatialZones: normalizedZones,
        angleDescriptions: normalizedAngles,
        movementPaths: incomingEnv.movementPaths?.trim() || undefined,
        elevationAndScale: incomingEnv.elevationAndScale?.trim() || undefined,
        sheetMode: incomingEnv.sheetMode,
        sheetModeReason: incomingEnv.sheetModeReason?.trim() || undefined,
        defaultExtras: incomingEnv.defaultExtras,
        englishDesc: incomingEnv.englishDesc?.trim() || undefined,
        englishLandmarks: incomingEnv.englishLandmarks?.trim() || undefined,
        referenceUrl: null,
      };
      nextEnvironments.push(enrichEnvironmentDetailsLocally(baseEnv, prev));
      stats.addedEnvironments += 1;
    } else {
      const cur = nextEnvironments[targetIdx];
      const locked = new Set(cur.lockedFields || []);
      const isGenericCompassVal = (v?: string) =>
        !v?.trim() || v.trim() === "مدخل رئيسي أمامي وعمق معماري متدرج";
      const isGenericLandmarksVal = (v?: string) =>
        !v?.trim() || v.trim().startsWith("معالم ") || /^موقع\s+من\b/i.test(v.trim());
      const merged: EnvironmentEntry = {
        ...cur,
        compassLayout:
          locked.has("compassLayout") || !isGenericCompassVal(cur.compassLayout)
            ? cur.compassLayout
            : incomingEnv.compassLayout?.trim() || cur.compassLayout,
        landmarks:
          locked.has("landmarks") || !isGenericLandmarksVal(cur.landmarks)
            ? cur.landmarks
            : incomingEnv.landmarks?.trim() || cur.landmarks,
        lightingDefault:
          locked.has("lightingDefault") || cur.lightingDefault?.trim()
            ? cur.lightingDefault
            : incomingEnv.lightingDefault?.trim() || "",
        weatherAndTime:
          locked.has("weatherAndTime") || cur.weatherAndTime?.trim()
            ? cur.weatherAndTime
            : incomingEnv.weatherAndTime?.trim() || "",
        materialsAndPalette:
          locked.has("materialsAndPalette") || cur.materialsAndPalette?.trim()
            ? cur.materialsAndPalette
            : incomingEnv.materialsAndPalette?.trim() || "",
        stateChanges:
          locked.has("stateChanges") || (cur.stateChanges && cur.stateChanges !== "لا تغييرات بعد")
            ? cur.stateChanges
            : incomingEnv.stateChanges?.trim() || `رُصد في الفصل ${chapterNumber}`,
        spatialZones: locked.has("spatialZones")
          ? cur.spatialZones
          : {
              foreground: cur.spatialZones?.foreground?.trim() || normalizedZones?.foreground || "",
              midground: cur.spatialZones?.midground?.trim() || normalizedZones?.midground || "",
              background: cur.spatialZones?.background?.trim() || normalizedZones?.background || "",
            },
        angleDescriptions: locked.has("angleDescriptions")
          ? cur.angleDescriptions
          : {
              establishing:
                cur.angleDescriptions?.establishing?.trim() || normalizedAngles?.establishing || "",
              reverse:
                cur.angleDescriptions?.reverse?.trim() || normalizedAngles?.reverse || "",
              depth:
                cur.angleDescriptions?.depth?.trim() || normalizedAngles?.depth || "",
            },
        movementPaths:
          locked.has("movementPaths") || cur.movementPaths?.trim()
            ? cur.movementPaths
            : incomingEnv.movementPaths?.trim() || undefined,
        elevationAndScale:
          locked.has("elevationAndScale") || cur.elevationAndScale?.trim()
            ? cur.elevationAndScale
            : incomingEnv.elevationAndScale?.trim() || undefined,
        sheetMode: cur.sheetMode || incomingEnv.sheetMode,
        sheetModeReason: cur.sheetModeReason?.trim() || incomingEnv.sheetModeReason?.trim() || undefined,
        defaultExtras: cur.defaultExtras ?? incomingEnv.defaultExtras,
        englishDesc:
          locked.has("englishDesc") || cur.englishDesc?.trim()
            ? cur.englishDesc
            : incomingEnv.englishDesc?.trim() || undefined,
        englishLandmarks:
          locked.has("englishLandmarks") || cur.englishLandmarks?.trim()
            ? cur.englishLandmarks
            : incomingEnv.englishLandmarks?.trim() || undefined,
      };
      nextEnvironments[targetIdx] = enrichEnvironmentDetailsLocally(merged, prev);
    }
  });

  // 3b. Merge Prop Cards (non-destructive, protects pinned/rendered hero refs)
  const ALLOWED_PROP_GRASPS = new Set<GraspArchetype>([
    "pinch",
    "palm-cradle",
    "power-grip",
    "flat-brace",
    "paper-edge",
    "rest",
  ]);
  const nextPropCards: PropCard[] = [...(prev.propCards || [])];
  const autoPromotedSet = new Set(autoPromotedProps);
  [...(payload.propCards || []), ...autoPromotedProps].forEach((incomingProp) => {
    const rawName = (incomingProp.name || "").trim();
    if (!rawName || rawName.length < 2) return;
    const cleanName = extractPrimaryPropSubject(rawName);
    const isAutoPromotedBarrier =
      autoPromotedSet.has(incomingProp) && /(?:باب|فاصل|زجاج|نافذة|بوابة)/.test(cleanName);
    const propKind = classifyPropVsVfxCandidate(
      cleanName,
      incomingProp.canonicalDescAr,
      incomingProp.canonicalDescEn,
    );
    if (propKind.kind === "vfx") return;
    if (!cleanName || cleanName.length < 2 || (!isAutoPromotedBarrier && propKind.kind === "non-prop")) return;
    const propKey = normalizeArabicEntityKey(cleanName);
    if (!propKey) return;
    const incomingCandidate = {
      name: cleanName,
      canonicalDescAr: incomingProp.canonicalDescAr?.trim() || cleanName,
      canonicalDescEn: incomingProp.canonicalDescEn?.trim() || "",
    };
    const existingIdx = nextPropCards.findIndex((pr) =>
      arePropsSemanticallyDuplicate(pr, incomingCandidate),
    );
    const rawGrasp =
      incomingProp.defaultGrasp && ALLOWED_PROP_GRASPS.has(incomingProp.defaultGrasp)
        ? incomingProp.defaultGrasp
        : inferLocalPropGrasp(`${cleanName} ${incomingProp.canonicalDescAr || ""} ${incomingProp.canonicalDescEn || ""}`);
    const guardedGrasp = sanitizeGraspForEntity(rawGrasp, `${cleanName} ${incomingProp.canonicalDescAr || ""}`);
    if (!guardedGrasp && !isAutoPromotedBarrier) return;
    const resolvedGrasp: GraspArchetype = guardedGrasp || "flat-brace";
    if (existingIdx < 0) {
      nextPropCards.push({
        id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        canonicalDescAr: incomingProp.canonicalDescAr?.trim() || cleanName,
        canonicalDescEn:
          incomingProp.canonicalDescEn?.trim() ||
          `Consistent story prop (${cleanName}), crisp manhwa linework, zero baked readable text`,
        defaultGrasp: resolvedGrasp,
        heroImageUrl: null,
        useRefInCloseUp: true,
        pinnedRef: false,
      });
      stats.addedPropCards = (stats.addedPropCards || 0) + 1;
    } else {
      const cur = nextPropCards[existingIdx];
      if (!cur.pinnedRef) {
        nextPropCards[existingIdx] = {
          ...cur,
          canonicalDescAr: cur.canonicalDescAr?.trim() || incomingProp.canonicalDescAr?.trim() || cur.name,
          canonicalDescEn: cur.canonicalDescEn?.trim() || incomingProp.canonicalDescEn?.trim() || "",
          defaultGrasp: cur.defaultGrasp && cur.defaultGrasp !== "rest" ? cur.defaultGrasp : resolvedGrasp,
        };
      }
    }
  });

  // 4. Merge Camera & Motion Rules
  const nextMotionRules: ShotMotionRule[] = [...(prev.motionRules || [])];
  (payload.motionRules || []).forEach((incomingRule) => {
    const shotName = (incomingRule.shotName || "").trim();
    if (!shotName || shotName.length < 2) return;
    const shotKey = normalizeArabicEntityKey(shotName);
    const angleKey = normalizeArabicEntityKey(incomingRule.cameraAngle || "");
    const exists = nextMotionRules.some(
      (r) =>
        normalizeArabicEntityKey(r.shotName) === shotKey &&
        (!angleKey || normalizeArabicEntityKey(r.cameraAngle) === angleKey),
    );
    if (!exists) {
      nextMotionRules.push({
        id: `mot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        shotName,
        framingCode: (incomingRule.framingCode || "MS").trim().toUpperCase().slice(0, 12),
        cameraAngle: (incomingRule.cameraAngle || "زاوية درامية متوازنة").trim(),
        narrativeUse:
          (incomingRule.narrativeUse || "إبراز إيقاع الحركة ورد الفعل داخل المشهد").trim(),
        axisRule:
          (incomingRule.axisRule || "الحفاظ على محور 180° واتجاه حركة ثابت بين اللوحات المتتالية.").trim(),
        bodyMechanics: incomingRule.bodyMechanics?.trim() || undefined,
        lensAndDepth: incomingRule.lensAndDepth?.trim() || undefined,
        continuityRule: incomingRule.continuityRule?.trim() || undefined,
      });
      stats.addedMotionRules += 1;
    }
  });

  // 5. Merge World Facts
  const nextFacts: WorldFact[] = [...(prev.worldFacts || [])];
  (payload.worldFacts || []).forEach((incomingFact) => {
    const cleanFact = (incomingFact.fact || "").trim();
    if (!cleanFact || cleanFact.length < 8) return;
    const factKey = normalizeArabicEntityKey(cleanFact);
    const exists = nextFacts.some((f) => {
      const ek = normalizeArabicEntityKey(f.fact);
      return ek === factKey || (ek.length > 20 && factKey.includes(ek.slice(0, 24)));
    });
    if (!exists) {
      nextFacts.unshift({
        id: `fact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: incomingFact.category?.trim() || "قواعد العالم",
        fact: cleanFact,
        validFromChapter: Math.max(1, Number(incomingFact.validFromChapter) || chapterNumber),
        validToChapter: null,
        status: "approved",
        sourceNote: incomingFact.sourceNote?.trim() || `مستخرج تلقائيًا (الفصل ${chapterNumber})`,
      });
      stats.addedFacts += 1;
    }
  });

  const distinctResult = ensureDistinctCharacterVisuals(nextCharacters);
  const propDedupeResult = dedupePropCards(nextPropCards);
  const envDedupeResult = dedupeEnvironments(nextEnvironments, prev);
  const vfxDedupeResult =
    Array.isArray(prev.vfxLibrary) && prev.vfxLibrary.length > 0
      ? dedupeVfxLibrary(prev.vfxLibrary)
      : null;

  const hasPropRemap = Object.keys(propDedupeResult.idRemap).length > 0;
  const hasEnvRemap =
    Object.keys(envDedupeResult.envIdRemap).length > 0 ||
    Object.keys(envDedupeResult.subLandmarkIdRemap).length > 0;

  const finalChapters =
    hasPropRemap || hasEnvRemap
      ? (prev.chapters || []).map((ch) => ({
          ...ch,
          panels: (ch.panels || []).map((pan) => ({
            ...pan,
            ...(pan.activePropId && propDedupeResult.idRemap[pan.activePropId]
              ? { activePropId: propDedupeResult.idRemap[pan.activePropId] }
              : {}),
            ...(pan.environmentId && envDedupeResult.envIdRemap[pan.environmentId]
              ? { environmentId: envDedupeResult.envIdRemap[pan.environmentId] }
              : {}),
            ...(pan.subLandmarkId && envDedupeResult.subLandmarkIdRemap[pan.subLandmarkId]
              ? { subLandmarkId: envDedupeResult.subLandmarkIdRemap[pan.subLandmarkId] }
              : {}),
          })),
          ...(ch.referenceLock?.usedEnvironmentIds
            ? {
                referenceLock: {
                  ...ch.referenceLock,
                  usedEnvironmentIds: Array.from(
                    new Set(
                      ch.referenceLock.usedEnvironmentIds.map(
                        (eid) => envDedupeResult.envIdRemap[eid] || eid,
                      ),
                    ),
                  ),
                },
              }
            : {}),
        }))
      : prev.chapters;

  if (propDedupeResult.removedCount > 0) {
    stats.dedupedPropsRemoved = propDedupeResult.removedCount;
  }
  if (vfxDedupeResult && vfxDedupeResult.removedCount > 0) {
    stats.dedupedVfxRemoved = vfxDedupeResult.removedCount;
  }
  if (envDedupeResult.removedCount > 0) {
    stats.dedupedEnvironmentsRemoved = envDedupeResult.removedCount;
  }
  if (envDedupeResult.duplicateSubLandmarksRemoved > 0) {
    stats.dedupedSubLandmarksRemoved = envDedupeResult.duplicateSubLandmarksRemoved;
  }

  return {
    project: {
      ...prev,
      characters: distinctResult.characters,
      outfits: nextOutfits,
      environments: envDedupeResult.items,
      propCards: propDedupeResult.items,
      ...(vfxDedupeResult ? { vfxLibrary: vfxDedupeResult.items } : {}),
      motionRules: nextMotionRules,
      worldFacts: nextFacts,
      chapters: finalChapters,
      updatedAt: new Date().toISOString().slice(0, 10),
    },
    stats,
  };
}

function inferLocalPropGrasp(text: string): GraspArchetype {
  const guarded = sanitizeGraspForEntity(undefined, text);
  if (guarded) return guarded;
  const t = text.toLowerCase();
  if (/هاتف|جوال|موبايل|phone|device|كأس|كوب|فانوس|مصباح|كشاف|شمعة|lantern|flashlight|lamp|candle|cup/.test(t)) return "palm-cradle";
  if (/تذكرة|ورقة|ملف|رسالة|دفتر|مذكرة|خريطة|ticket|paper|file|note|folder|document/.test(t)) return "paper-edge";
  if (/سيف|خنجر|سكين|عصا|مفتاح|مفك|سلاح|sword|knife|dagger|weapon|hammer/.test(t)) return "power-grip";
  if (/ساعة\s*جيب|ساعة\s*يد|خاتم|عملة|زر|دبوس|طباشير|pocket\s*watch|wristwatch|ring|coin|pin|chalk/.test(t)) return "pinch";
  if (/جدار|باب|طاولة|حقيبة|door|table|wall|brace/.test(t)) return "flat-brace";
  return "rest";
}

export function inferFramingCode(shotText: string): string {
  const s = (shotText || "").toLowerCase().replace(/[_-]+/g, " ").trim();
  if (/\b(?:ecu|extreme\s*close\s*up|macro|detail\s*insert)\b|فائقه?\s*القرب|على\s*العينين|تفصيل\s*قريب|مقربه?\s*جدا/.test(s)) {
    return "ECU";
  }
  if (/\b(?:mcu|medium\s*close\s*up|bust\s*shot)\b|متوسطه?\s*قريب|صدري/.test(s)) {
    return "MCU";
  }
  if (/\b(?:ots|over\s*the\s*shoulder|over\s*shoulder)\b|فوق\s*الكتف|من\s*خلف\s*الكتف/.test(s)) {
    return "OTS";
  }
  if (/\b(?:cu|close\s*up|portrait\s*shot)\b|لقطه?\s*قريب|مقرب/.test(s)) {
    return "CU";
  }
  if (/\b(?:ews|establishing|extreme\s*wide|long\s*shot)\b|تاسيس|تأسيس|بانورام|بعيد/.test(s)) {
    return "EST";
  }
  if (/\b(?:ws|wide\s*shot|full\s*shot|full\s*body)\b|واسع|اطار\s*كامل|إطار\s*كامل|كامل/.test(s)) {
    return "WS";
  }
  if (/\b(?:two\s*shot|2\s*shot)\b|ثنائي/.test(s)) {
    return "TWO";
  }
  if (/\b(?:dutch|tilted|canted)\b|مائل/.test(s)) {
    return "DUTCH";
  }
  if (/\b(?:low\s*angle|worm'?s?\s*eye|low)\b|منخفض|سفلي/.test(s)) {
    return "LOW";
  }
  if (/\b(?:high\s*angle|bird'?s?\s*eye|top\s*down|overhead|high)\b|علوي|طائر|فوقي/.test(s)) {
    return "HIGH";
  }
  if (/\b(?:ms|medium\s*shot|mid\s*shot|waist\s*shot)\b|متوسط/.test(s)) {
    return "MS";
  }
  return "MS";
}

export const CANONICAL_FRAMING_LABEL_AR: Record<string, string> = {
  EST: "لقطة تأسيسية",
  WS: "لقطة واسعة",
  MS: "لقطة متوسطة",
  MCU: "لقطة متوسطة قريبة",
  CU: "لقطة قريبة",
  ECU: "لقطة فائقة القرب",
  OTS: "لقطة فوق الكتف",
  TWO: "لقطة ثنائية",
  LOW: "زاوية منخفضة",
  HIGH: "زاوية علوية",
  DUTCH: "زاوية مائلة",
};

/**
 * Deterministic instant extractor (0 API calls): extracts speakers, scene locations,
 * camera/motion cues, protagonist/world rules, and starter outfits from plans & Fountain scripts.
 */
export function extractBibleLocallyFromProject(
  project: StudioProject,
  targetChapterId?: string,
): ExtractedBiblePayload {
  const charMap = new Map<string, ExtractedCharacterInput>();
  const envMap = new Map<string, ExtractedEnvironmentInput>();
  const propMap = new Map<string, ExtractedPropCardInput>();
  const motionMap = new Map<string, ExtractedMotionRuleInput>();
  const facts: ExtractedFactInput[] = [];
  const offscreenBlacklist = new Set<string>();

  const registerProp = (rawName: string, descAr?: string, graspHint?: GraspArchetype) => {
    const name = rawName.replace(/[()[\]:：«»"]/g, "").trim();
    if (!name || name.length < 2 || name.length > 48) return;
    const key = normalizeArabicEntityKey(name);
    if (!key) return;
    const normalizedName = extractPrimaryPropSubject(name);
    if (!normalizedName || isNonHandheldEntity(normalizedName)) return;
    const propSemantic = resolvePropEnglishCue({
      name: normalizedName,
      canonicalDescAr: descAr?.trim() || normalizedName,
    });
    const guarded = sanitizeGraspForEntity(graspHint || propSemantic.inferredGrasp, `${normalizedName} ${descAr || ""}`);
    if (!guarded) return;
    const candidate = {
      name: normalizedName,
      canonicalDescAr: descAr?.trim() || normalizedName,
      canonicalDescEn: propSemantic.cueEn || "",
    };
    const isSemanticDup = Array.from(propMap.values()).some((existing) =>
      arePropsSemanticallyDuplicate(existing, candidate),
    );
    if (!propMap.has(key) && !isSemanticDup) {
      propMap.set(key, {
        name: normalizedName,
        canonicalDescAr: descAr?.trim() || normalizedName,
        canonicalDescEn: propSemantic.cueEn || undefined,
        defaultGrasp: guarded,
      });
    }
  };

  const registerChar = (rawName: string, roleHint = "شخصية في الفصل") => {
    const name = rawName.replace(/[()[\]:：«»"]/g, "").trim();
    if (!name || name.length < 2 || name.length > 28) return;
    const key = normalizeArabicEntityKey(name);
    if (!key || !isLikelyArabicCharacterName(name)) return;
    if (!charMap.has(key)) {
      charMap.set(key, {
        canonicalName: name,
        role: roleHint,
      });
    }
  };

  const registerEnv = (rawLocation: string, timeHint?: string, landmarksHint?: string) => {
    const cleaned = rawLocation
      .replace(/[\[\]()]/g, "")
      .replace(
        /^(?:المشهد|مشهد|الموقع|المكان|بيئة المشهد)(?:\s+(?:الأول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|\d+))?\s*[:：\-–]?\s*/i,
        "",
      )
      .trim();
    const parts = cleaned.split(/\s*[—–|]\s*/);
    const loc = (parts[0] || cleaned).trim();
    const weatherPart = timeHint?.trim() || parts[1]?.trim() || undefined;
    if (!loc || loc.length < 2 || loc.length > 64 || isNonEnvironmentNoise(loc)) return;
    const key = normalizeArabicEntityKey(loc);
    if (!key) return;
    const existingEntry = Array.from(envMap.entries()).find(([, item]) =>
      areEnvironmentsSemanticallyDuplicate({ name: item.name }, { name: loc }),
    );
    const targetKey = existingEntry ? existingEntry[0] : key;
    const incomingLandmarks = landmarksHint?.trim();
    if (!envMap.has(targetKey)) {
      envMap.set(targetKey, {
        name: loc,
        landmarks: incomingLandmarks || `معالم «${loc}» المستخرجة من سياق المشاهد`,
        weatherAndTime: weatherPart,
      });
    } else if (incomingLandmarks) {
      const existing = envMap.get(targetKey)!;
      const isGeneric =
        !existing.landmarks?.trim() ||
        existing.landmarks.trim().startsWith("معالم «") ||
        /^موقع\s+من\b/i.test(existing.landmarks.trim());
      if (isGeneric) {
        existing.landmarks = incomingLandmarks;
      } else if (!normalizeArabicEntityKey(existing.landmarks || "").includes(normalizeArabicEntityKey(incomingLandmarks))) {
        existing.landmarks = `${existing.landmarks}؛ ${incomingLandmarks}`.slice(0, 320);
      }
      if (!existing.weatherAndTime && weatherPart) {
        existing.weatherAndTime = weatherPart;
      }
    }
  };

  const registerMotionRule = (
    rawShotName: string,
    cameraAngle?: string,
    narrativeUse?: string,
    axisRule?: string,
  ) => {
    const shotNameRaw = rawShotName.replace(/[\[\]()]/g, "").trim();
    if (!shotNameRaw || shotNameRaw.length < 2 || shotNameRaw.length > 56) return;
    const framingCode = inferFramingCode(`${shotNameRaw} ${cameraAngle || ""}`);
    const canonicalName = CANONICAL_FRAMING_LABEL_AR[framingCode] || shotNameRaw;
    if (!motionMap.has(framingCode)) {
      motionMap.set(framingCode, {
        shotName: canonicalName,
        framingCode,
        cameraAngle: cameraAngle?.trim() || "زاوية سينمائية ديناميكية",
        narrativeUse: narrativeUse?.trim() || "توجيه بؤرة الانتباه وإيقاع الحركة في المانهوا",
        axisRule: axisRule?.trim() || "ثبّت محور 180° وحافظ على اتجاه النظر والحركة بين اللوحات.",
      });
    }
  };

  const chaptersToScan = targetChapterId
    ? project.chapters.filter((c) => c.id === targetChapterId)
    : project.chapters;

  for (const ch of chaptersToScan) {
    // Collect offscreen-mentioned characters so they are never accidentally registered as cast
    for (const sc of ch.plan.scenes) {
      for (const off of sc.mentionedOffscreenCharacters || []) {
        const k = normalizeArabicEntityKey(off);
        if (k) offscreenBlacklist.add(k);
      }
      for (const reqProp of sc.requiredProps || []) {
        registerProp(reqProp, `مقتنى مطلوب في مشهد «${sc.title || sc.locationName || ch.title}»`);
      }
    }
    const activeRev =
      ch.revisions.find((r) => r.id === ch.activeRevisionId) ||
      ch.revisions[ch.revisions.length - 1];
    for (const beat of activeRev?.structuredBeats || []) {
      for (const off of beat.mentionedOffscreenCharacters || []) {
        const k = normalizeArabicEntityKey(off);
        if (k) offscreenBlacklist.add(k);
      }
      if (beat.locationName?.trim()) {
        const beatDetail = [
          beat.midground?.trim(),
          beat.background?.trim(),
          beat.foreground?.trim(),
          beat.activePropName?.trim(),
        ]
          .filter(Boolean)
          .join("؛ ");
        registerEnv(
          beat.locationName,
          undefined,
          beatDetail || undefined,
        );
      }
      for (const vName of beat.visibleCharacters || []) {
        const vk = normalizeArabicEntityKey(vName);
        if (vk && !offscreenBlacklist.has(vk)) registerChar(vName, `حاضر في الفصل ${ch.number}`);
      }
      for (const hName of beat.handsOnlyCharacters || []) {
        const hk = normalizeArabicEntityKey(hName);
        if (hk && !offscreenBlacklist.has(hk)) registerChar(hName, `ظهور يدوي في الفصل ${ch.number}`);
      }
      if (beat.activePropName?.trim()) {
        const cleanedProp = extractPrimaryPropSubject(beat.activePropName);
        if (cleanedProp && !isNonHandheldEntity(cleanedProp)) {
          registerProp(cleanedProp, beat.activeHandAndProp || cleanedProp, sanitizeGraspForEntity(beat.graspType, cleanedProp));
        }
      }
      if (beat.screenOrDocumentContent?.kind && beat.screenOrDocumentContent.kind !== "clock") {
        const label =
          beat.screenOrDocumentContent.kind === "document"
            ? "مستند / تذكرة"
            : "هاتف / شاشة عرض";
        registerProp(label, beat.screenOrDocumentContent.title || beat.screenOrDocumentContent.bodyAr, beat.screenOrDocumentContent.kind === "document" ? "paper-edge" : "palm-cradle");
      }
    }

    // Scan plan scenes
    for (const sc of ch.plan.scenes) {
      if (sc.locationName) {
        const sceneHint = [
          sc.title?.trim(),
          Array.isArray(sc.requiredProps) && sc.requiredProps.length > 0
            ? sc.requiredProps.join("، ")
            : "",
          sc.conflict?.trim()?.slice(0, 80),
        ]
          .filter(Boolean)
          .join("؛ ");
        registerEnv(
          sc.locationName,
          sc.timeOfDay,
          sceneHint || undefined,
        );
      }
      for (const person of sc.charactersInScene || []) {
        const pk = normalizeArabicEntityKey(person);
        if (pk && !offscreenBlacklist.has(pk)) {
          registerChar(person, "شخصية من مخطط المشاهد");
        }
      }
    }

    // Scan storyboard panels & bubbles (skip offscreen-listed names)
    for (const p of ch.panels) {
      for (const off of p.offscreenCharacterNames || []) {
        const k = normalizeArabicEntityKey(off);
        if (k) offscreenBlacklist.add(k);
      }
      if (p.shotType && p.shotType.trim()) {
        registerMotionRule(p.shotType, p.cameraAngle, p.action, p.blockingAxis);
      }
      for (const b of p.bubbles) {
        if (b.kind !== "narration" && b.kind !== "sfx" && b.speaker) {
          const sk = normalizeArabicEntityKey(b.speaker);
          if (sk && !offscreenBlacklist.has(sk)) {
            registerChar(b.speaker, "متحدث في اللوحات");
          }
        }
      }
    }

    // Scan active & other revisions
    const texts = ch.revisions.map((r) => r.text).filter(Boolean);
    for (const rawText of texts) {
      const parsed = parseComicScript(rawText);
      for (const pan of parsed.panels) {
        if (pan.locationName?.trim()) {
          registerEnv(pan.locationName);
        }
        if (pan.shotType?.trim()) {
          registerMotionRule(pan.shotType, pan.cameraAngle, pan.actionLines.join(" ").slice(0, 70));
        }
        for (const b of pan.bubbles) {
          if ((b.kind === "speech" || b.kind === "thought") && b.speaker) {
            registerChar(b.speaker, `متحدث في الفصل ${ch.number}`);
          }
        }
      }

      const lines = rawText.split(/\r?\n/);
      for (const l of lines) {
        const trimmed = l.trim();
        const sceneHeader = trimmed.match(
          /^#*\s*\[?(?:المشهد|مشهد)(?:\s+(?:الأول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|\d+))?\s*[:：\-–]\s*(.+?)\]?$/,
        );
        if (sceneHeader?.[1]) {
          registerEnv(sceneHeader[1]);
        }

        const placeLine = trimmed.match(
          /^#*\s*(?:المكان|الموقع|بيئة المشهد|مكان الحدث)\s*[:：\-–]\s*(.+)$/,
        );
        if (placeLine?.[1]) {
          registerEnv(placeLine[1]);
        }

        const bracketLoc = trimmed.match(
          /[\[(](?:المكان|الموقع|موقع|بيئة)\s*[:：\-–]\s*([^\]\)]+)[\])]/i,
        );
        if (bracketLoc?.[1]) {
          registerEnv(bracketLoc[1]);
        }

        const bracketCam = trimmed.match(
          /[\[(](?:لقطة|كاميرا|زاوية|حركة)\s*[:：\-–]\s*([^\]\)]+)[\])]/i,
        );
        if (bracketCam?.[1]) {
          const camParts = bracketCam[1].split(/[—–\-|،]/).map((s) => s.trim()).filter(Boolean);
          registerMotionRule(camParts[0] || bracketCam[1], camParts[1], camParts[2]);
        }
      }
    }
  }

  // Also mine explicit bracketed locations, character roles, locations, and world rules
  // from Outline, Synopsis, SeasonArcs, and Discovery (so planned stories populate the Bible immediately).
  const storyTexts: { text: string; fromChapter: number; sourceNote: string }[] = [];
  if (project.synopsis.logline?.trim()) {
    storyTexts.push({ text: project.synopsis.logline, fromChapter: 1, sourceNote: "من الفكرة المحورية" });
  }
  if (project.synopsis.premise?.trim()) {
    storyTexts.push({ text: project.synopsis.premise, fromChapter: 1, sourceNote: "من الفرضية السردية" });
  }
  if (project.synopsis.endingNote?.trim()) {
    storyTexts.push({ text: project.synopsis.endingNote, fromChapter: 1, sourceNote: "من مسار الموسم" });
  }

  for (const beat of project.outline || []) {
    const bracketLoc = beat.summary?.match(/[\[(](?:المكان|الموقع|بيئة)\s*[:：\-–]\s*([^\]\)]+)[\])]/i);
    if (bracketLoc?.[1]) registerEnv(bracketLoc[1]);
    if (beat.summary?.trim()) {
      storyTexts.push({ text: beat.summary, fromChapter: 1, sourceNote: `من ${beat.stageLabel}` });
    }
    if (beat.turningPoint?.trim()) {
      storyTexts.push({ text: beat.turningPoint, fromChapter: 1, sourceNote: `من تحول ${beat.stageLabel}` });
    }
  }

  for (const arc of project.seasonArcs || []) {
    if (arc.scientificOrWorldRule?.trim()) {
      facts.push({
        category: "قانون العالم والسرد",
        fact: arc.scientificOrWorldRule.trim(),
        validFromChapter: arc.chapterRange?.[0] || 1,
        sourceNote: `من قوس «${arc.name}»`,
      });
    }
    for (const ev of arc.majorEvents || []) {
      if (ev?.trim()) {
        storyTexts.push({
          text: ev,
          fromChapter: arc.chapterRange?.[0] || 1,
          sourceNote: `من أحداث قوس «${arc.name}»`,
        });
      }
    }
    for (const chBeat of arc.chapters || []) {
      const chText = [chBeat.plotBeat, chBeat.transitionOut].filter(Boolean).join(" ");
      if (chText.trim()) {
        storyTexts.push({
          text: chText,
          fromChapter: chBeat.chapterNumber || 1,
          sourceNote: `من خطة الفصل ${chBeat.chapterNumber}`,
        });
      }
      if (chBeat.worldRuleApplied?.trim() && chBeat.worldRuleApplied.length > 18) {
        const keyNorm = normalizeArabicEntityKey(chBeat.worldRuleApplied);
        if (!facts.some((f) => normalizeArabicEntityKey(f.fact) === keyNorm)) {
          facts.push({
            category: "تطبيق قواعد القوس",
            fact: chBeat.worldRuleApplied.trim(),
            validFromChapter: chBeat.chapterNumber || 1,
            sourceNote: `من الفصل ${chBeat.chapterNumber}`,
          });
        }
      }
    }
  }

  const STOP_ARABIC_NAMES = new Set([
    "من", "في", "على", "إلى", "الى", "عن", "مع", "عند", "بعد", "قبل", "خلال", "بين",
    "الذي", "التي", "الذين", "الشاب", "الشابة", "المتقاعد", "القديم", "القديمة", "الجديد",
    "الأول", "الاول", "الثاني", "الثانية", "الرئيسي", "الرئيسية", "المحلي", "الميداني",
    "حول", "أمام", "امام", "تحت", "فوق", "ضد", "هذا", "هذه", "ذلك", "تلك", "كما", "لكن",
    "هنا", "هناك", "نفسه", "بسبب", "رغم", "منذ", "حتى", "عبر", "فقط", "دون",
    "ذو", "ذات", "ضبط", "فتح", "كسر", "جمع", "حل", "فك", "أثر", "سر", "أمر",
  ]);
  const ROLE_TITLE_PATTERN =
    /(?:المحقق(?:ة)?|الصحفي(?:ة)?(?:\s+الشابة)?|الشاهد(?:ة)?|المحاسب(?:ة)?|عامل\s+التحويل(?:\s+المتقاعد)?|أمينة\s+الأرشيف|أمين\s+الأرشيف|المنسق\s+الميداني|القائد(?:ة)?|الطبيب(?:ة)?|المهندس(?:ة)?|الأستاذ(?:ة)?|المعلم(?:ة)?|الضابط|العميل(?:ة)?|الحارس(?:ة)?|الوزير|الأمير(?:ة)?|الملك(?:ة)?)\s+(?:الشاب(?:ة)?\s+|المتقاعد(?:ة)?\s+|المخضرم(?:ة)?\s+)?([\p{L}]{2,14}(?:\s+[\p{L}]{2,14})?)/gu;

  const SUPPORTING_ROLE_RE =
    /شاهد|عامل|أمينة|أمين|صحفي|منسق|حارس|مساعد|طبيب|مهندس|ثانوي|مهمش/i;

  const ENV_PHRASE_PATTERN =
    /(?:داخل|في|إلى|نحو|قرب|أمام|على)\s+((?:محطة|رصيف|الرصيف|أرشيف|بوابة|البوابة|مستودع|مقطورة|مقر|قاعة|مكتب|مختبر|مرصد|حجرة|الحي|المسار|معبد|قلعة|غابة|برج|ساحة|سوق|ميناء|مدرسة|أكاديمية|نفق|جسر|مستشفى|سجن|مكتبة)\s+(?:«[^»]{2,28}»|[\p{L}\p{N}]{2,16}(?:\s+(?:ال)?[\p{L}\p{N}]{2,16}){0,2}))/gu;

  for (const item of storyTexts) {
    const txt = item.text;
    for (const match of txt.matchAll(ROLE_TITLE_PATTERN)) {
      const fullHeader = match[0] || "";
      const candidateRaw = (match[1] || "").trim();
      const tokens: string[] = [];
      for (const tok of candidateRaw.split(/\s+/)) {
        const cleanTok = tok.replace(/[،.؛:!؟«»]/g, "");
        if (!cleanTok || cleanTok.length < 2 || STOP_ARABIC_NAMES.has(cleanTok)) break;
        if (NON_CHARACTER_ARABIC_TOKENS.has(normalizeArabicEntityKey(cleanTok))) break;
        if (/^(?:ب|ل|و|ف|ك)?ال/.test(cleanTok) && tokens.length === 0) break;
        if (/^(?:لل|بال|كال|وال|فال)/.test(cleanTok)) break;
        tokens.push(cleanTok);
        if (tokens.length >= 2) break;
      }
      if (tokens.length === 0) continue;
      const cleanName = tokens.join(" ");
      if (!isLikelyArabicCharacterName(cleanName)) continue;
      const rolePrefix = fullHeader.slice(0, fullHeader.lastIndexOf(match[1] || "")).trim();
      const isSupporting = SUPPORTING_ROLE_RE.test(rolePrefix);
      const roleText = isSupporting
        ? `${rolePrefix || "شخصية"} (شخصية ثانوية / محورية في الأحداث)`
        : rolePrefix || "شخصية محورية";

      // If single token matches existing full name (e.g. "طارق" vs "طارق المنصور"), keep fuller name
      const cleanKey = normalizeArabicEntityKey(cleanName);
      const alreadyLonger = Array.from(charMap.values()).some((c) => {
        const ck = normalizeArabicEntityKey(c.canonicalName);
        return ck !== cleanKey && ck.startsWith(`${cleanKey} `);
      });
      if (alreadyLonger) continue;

      registerChar(cleanName, roleText);
    }

    // Detect action-verb + Arabic full name (e.g. "يرتدي طارق المنصور", "يضرب طارق المنصور")
    const VERB_NAME_PATTERN =
      /(?:يرتدي|يتسلل|يتجه|يلتقي|يلاحظ|يرصد|يضرب|يعيد|يحمل|ينكر|يعرض|يحذر|يقود|ينفذ|يكشف|يلتقط|تتجه|تلتقي|تكشف)\s+([\p{L}]{2,12}\s+ال[\p{L}]{3,14})/gu;
    for (const match of txt.matchAll(VERB_NAME_PATTERN)) {
      const fullName = (match[1] || "").trim();
      if (!isLikelyArabicCharacterName(fullName)) continue;
      registerChar(fullName, "شخصية رئيسية في القصة");
    }

    for (const match of txt.matchAll(ENV_PHRASE_PATTERN)) {
      const locCandidate = (match[1] || "")
        .replace(/[«»]/g, "")
        .replace(/\s+(?:الذي|التي|حيث|عند|قبل|بعد|في|من|مع|تحت|فوق|وتدرك|لمقابلة|بأدلة|برجال|المتصلة).*$/, "")
        .trim();
      if (locCandidate.length >= 4 && locCandidate.length <= 48) {
        const inferredPreset = inferSpatialArchetype(locCandidate, txt);
        registerEnv(locCandidate, undefined, `${inferredPreset.midground}؛ ${inferredPreset.background}`);
      }
    }
  }

  if (project.discovery.worldTwist?.trim()) {
    facts.push({
      category: "قانون العالم",
      fact: project.discovery.worldTwist.trim(),
      validFromChapter: 1,
      sourceNote: "من بطاقة الاكتشاف (World Twist)",
    });
  }
  // Never promote the first word of protagonistGoalAndFlaw into a character name (it is usually a verb/noun).

  const characters = Array.from(charMap.values()).filter(
    (c) => !offscreenBlacklist.has(normalizeArabicEntityKey(c.canonicalName)),
  );
  const outfits: ExtractedOutfitInput[] = characters
    .filter((c) => {
      const existingChar = findMatchingCharacter(project.characters, c.canonicalName);
      if (!existingChar) return true;
      return !project.outfits.some((o) => o.characterId === existingChar.id);
    })
    .map((c) => ({
      characterName: c.canonicalName,
      label: "الزي الافتتاحي — الفصل 1",
      validFromChapter: 1,
    }));

  return {
    characters,
    outfits,
    environments: Array.from(envMap.values()),
    propCards: Array.from(propMap.values()),
    motionRules: Array.from(motionMap.values()),
    worldFacts: facts,
  };
}

/**
 * Counts dialogue speakers, scene locations, & camera/motion cues across chapters not yet tracked in the Bible.
 */
export function countUnsyncedScriptEntities(project: StudioProject): {
  missingCharacters: string[];
  missingEnvironments: string[];
  missingMotionRules: string[];
  total: number;
} {
  const local = extractBibleLocallyFromProject(project);
  const missingCharacters = local.characters
    .map((c) => c.canonicalName)
    .filter((name) => !findMatchingCharacter(project.characters, name));

  const missingEnvironments = local.environments
    .map((e) => e.name)
    .filter((name) => {
      const envKey = normalizeArabicEntityKey(name);
      return !project.environments.some((env) => {
        const ek = normalizeArabicEntityKey(env.name);
        return (
          ek === envKey ||
          (ek.length >= 6 && envKey.includes(ek)) ||
          (envKey.length >= 6 && ek.includes(envKey))
        );
      });
    });

  // Standard cinematic camera shots (EST, LOW, MS, etc.) are built-in framing vocabulary,
  // not missing Encyclopedia entities, so exclude them from unsynced warnings.
  return {
    missingCharacters,
    missingEnvironments,
    missingMotionRules: [],
    total: missingCharacters.length + missingEnvironments.length,
  };
}

/**
 * Unified AI + local fallback Bible synchronizer used by Overview, Workspace, and BibleView.
 */
export async function syncProjectBible(params: {
  project: StudioProject;
  targetChapter?: ChapterEntry | null;
  mode: "ai" | "local";
  aiOnly?: boolean;
  runId?: string;
  signal?: AbortSignal;
}): Promise<{
  payload: ExtractedBiblePayload;
  source: "ai" | "local";
  provider?: string;
  model?: string;
  durationMs?: number;
  errorMessage?: string;
}> {
  const { project, targetChapter, mode, aiOnly = false, runId, signal } = params;
  const emptyPayload: ExtractedBiblePayload = {
    characters: [],
    outfits: [],
    environments: [],
    propCards: [],
    motionRules: [],
    worldFacts: [],
  };
  const localPayload = aiOnly
    ? emptyPayload
    : extractBibleLocallyFromProject(project, targetChapter?.id);

  if (mode === "local") {
    return { payload: extractBibleLocallyFromProject(project, targetChapter?.id), source: "local" };
  }

  const activeRevText = targetChapter
    ? targetChapter.revisions.find((r) => r.id === targetChapter.activeRevisionId)?.text || ""
    : project.chapters
        .map((c) => {
          const rev = c.revisions.find((r) => r.id === c.activeRevisionId);
          return rev?.text ? `--- الفصل ${c.number}: ${c.title} ---\n${rev.text}` : "";
        })
        .filter(Boolean)
        .join("\n\n");

  const hasAnyStoryInput = Boolean(
    activeRevText.trim() ||
      project.synopsis.logline.trim() ||
      project.synopsis.premise.trim() ||
      project.outline.length > 0 ||
      (project.seasonArcs?.length || 0) > 0 ||
      project.discovery.protagonistGoalAndFlaw.trim() ||
      project.discovery.worldTwist.trim() ||
      targetChapter?.plan.scenes.length ||
      project.chapters.some((c) => c.plan.scenes.length > 0),
  );

  if (!hasAnyStoryInput) {
    return {
      payload: localPayload,
      source: "local",
      errorMessage: "أضف فكرة القصة أو مسودة فصل أولًا حتى يتمكن النظام من استخراج الشخصيات والأزياء والمواقع.",
    };
  }

  try {
    const res = await fetch("/api/studio/extract-bible", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        providerId: project.selectedTextProviderId || "gemini-server",
        modelOverride: project.selectedTextModel || undefined,
        runId,
        projectTitle: project.title,
        styleProfile: project.styleProfile,
        discovery: project.discovery,
        synopsis: project.synopsis,
        outline: project.outline,
        seasonArcs: (project.seasonArcs || []).map((arc) => ({
          arcNumber: arc.arcNumber,
          name: arc.name,
          chapterRange: arc.chapterRange,
          scientificOrWorldRule: arc.scientificOrWorldRule,
          majorEvents: arc.majorEvents,
          climaxAndHook: arc.climaxAndHook,
          chapters: (arc.chapters || []).slice(0, 12).map((ch) => ({
            chapterNumber: ch.chapterNumber,
            title: ch.title,
            plotBeat: ch.plotBeat,
            worldRuleApplied: ch.worldRuleApplied,
            transitionOut: ch.transitionOut,
          })),
        })),
        chapterNumber: targetChapter?.number || 1,
        chapterTitle: targetChapter?.title || "",
        chapterPlan: targetChapter?.plan || null,
        allChapterPlans: project.chapters.map((c) => ({
          number: c.number,
          title: c.title,
          scenes: c.plan.scenes,
        })),
        draftText: activeRevText,
        existingCharacters: project.characters.map((c) => ({
          canonicalName: c.canonicalName,
          role: c.role,
          hasVisualFixed: isUsefulVisualValue(c.visualFixed.faceAndEyes),
        })),
        existingEnvironments: project.environments.map((e) => e.name),
        existingPropCards: (project.propCards || []).map((pr) => pr.name),
        existingMotionRules: project.motionRules.map((m) => m.shotName),
        existingFacts: project.worldFacts.map((f) => f.fact),
      }),
    });
    const json = await res.json();
    if (!res.ok || !json?.data) {
      return {
        payload: localPayload,
        source: "local",
        errorMessage: json?.error || (aiOnly ? "تعذّر استخراج المراجع بالذكاء الاصطناعي." : "تعذّر الاستخراج الذكي، تم التحويل للاستخراج المحلي الفوري."),
      };
    }

    const aiData = json.data as Partial<ExtractedBiblePayload>;
    if (aiOnly) {
      return {
        payload: {
          characters: Array.isArray(aiData.characters) ? aiData.characters : [],
          outfits: Array.isArray(aiData.outfits) ? aiData.outfits : [],
          environments: Array.isArray(aiData.environments) ? aiData.environments : [],
          propCards: Array.isArray(aiData.propCards) ? aiData.propCards : [],
          motionRules: Array.isArray(aiData.motionRules) ? aiData.motionRules : [],
          worldFacts: Array.isArray(aiData.worldFacts) ? aiData.worldFacts : [],
        },
        source: "ai",
        provider: json.provider,
        model: json.model,
        durationMs: json.durationMs,
      };
    }

    const mergedPayload: ExtractedBiblePayload = {
      characters: Array.isArray(aiData.characters) ? [...aiData.characters] : [...localPayload.characters],
      outfits: Array.isArray(aiData.outfits) ? [...aiData.outfits] : [...localPayload.outfits],
      environments: Array.isArray(aiData.environments)
        ? [...aiData.environments]
        : [...localPayload.environments],
      propCards: Array.isArray(aiData.propCards)
        ? [...aiData.propCards]
        : [...(localPayload.propCards || [])],
      motionRules: Array.isArray(aiData.motionRules)
        ? [...aiData.motionRules]
        : [...(localPayload.motionRules || [])],
      worldFacts: Array.isArray(aiData.worldFacts) ? [...aiData.worldFacts] : [...localPayload.worldFacts],
    };

    // Ensure local extracted propCards not returned by AI are preserved
    for (const lp of localPayload.propCards || []) {
      const k = normalizeArabicEntityKey(lp.name);
      if (
        !(mergedPayload.propCards || []).some(
          (pr) => normalizeArabicEntityKey(pr.name) === k,
        )
      ) {
        mergedPayload.propCards = [...(mergedPayload.propCards || []), lp];
      }
    }

    // Ensure any local Fountain speakers not returned by AI are still included
    for (const lc of localPayload.characters) {
      const k = normalizeArabicEntityKey(lc.canonicalName);
      if (
        !mergedPayload.characters.some(
          (c) => normalizeArabicEntityKey(c.canonicalName) === k,
        )
      ) {
        mergedPayload.characters.push(lc);
      }
    }

    // Ensure any local scene/plan environments omitted by AI are still included
    for (const le of localPayload.environments) {
      const k = normalizeArabicEntityKey(le.name);
      if (
        !mergedPayload.environments.some(
          (e) => normalizeArabicEntityKey(e.name) === k,
        )
      ) {
        mergedPayload.environments.push(le);
      }
    }

    // Ensure any local motion/shot rules omitted by AI are still included
    for (const lm of localPayload.motionRules || []) {
      const k = normalizeArabicEntityKey(lm.shotName);
      if (
        !(mergedPayload.motionRules || []).some(
          (m) => normalizeArabicEntityKey(m.shotName) === k,
        )
      ) {
        mergedPayload.motionRules = [...(mergedPayload.motionRules || []), lm];
      }
    }

    return {
      payload: mergedPayload,
      source: "ai",
      provider: json.provider,
      model: json.model,
      durationMs: json.durationMs,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    return {
      payload: localPayload,
      source: "local",
      errorMessage: aiOnly
        ? "تعذر الاتصال بالخادم لاستخراج المراجع بالذكاء الاصطناعي."
        : "تعذر الاتصال بالخادم، تم تطبيق الاستخراج المحلي من النصوص.",
    };
  }
}

export function buildBibleSyncRunLog(params: {
  runId: string;
  projectTitle: string;
  chapterLabel: string;
  provider?: string;
  model?: string;
  durationMs?: number;
  stats: BibleMergeStats;
}): ModelRun {
  const { runId, chapterLabel, provider, model, durationMs, stats } = params;
  return {
    id: runId,
    stage: "مزامنة الموسوعة تلقائيًا",
    chapterLabel,
    provider: provider || "gemini-server",
    model: model || "-",
    promptVersion: "bible-extract-v2.0",
    snapshotId: null,
    branchLabel: "bible-sync",
    status: "completed",
    durationMs: durationMs || 0,
    costDisplay: "غير متاحة من المزود",
    createdAt: new Date().toLocaleString("ar-EG"),
    note: `أُضيف: ${stats.addedCharacters} شخصيات، ${stats.addedOutfits} أزياء، ${stats.addedEnvironments} مواقع، ${stats.addedPropCards || 0} مقتنيات، ${stats.addedMotionRules} قواعد كاميرا، ${stats.addedFacts} حقائق.`,
  };
}

interface SpatialArchetypePreset {
  compassLayout: string;
  foreground: string;
  midground: string;
  background: string;
  movementPaths: string;
  elevationAndScale: string;
  englishDesc: string;
}

function inferSpatialArchetype(envName: string, extraText: string): SpatialArchetypePreset {
  const nameLower = (envName || "").toLowerCase();
  const hay = `${envName} ${extraText}`.toLowerCase();
  // 1. Exterior gates, fences, courtyards, and parking lots MUST differ from interior train halls
  if (/بوابة|سياج|مدخل\s*خارجي|ساحة\s*خارجية|موقف|gate|fence|exterior\s*entrance|parking/.test(nameLower)) {
    return {
      compassLayout: "الجنوب: الرصيف الخارجي وموقف المركبات | الوسط: البوابة الحديدية والسياج الفاصل | الشمال: الواجهة المغلقة والساحة الخلفية | الشرق/الغرب: أسوار خارجية وأعمدة إنارة متباعدة",
      foreground: "أسفلت خارجي رطب وبرك مطر خفيفة تعكس ضوء أعمدة الشارع في أسفل الكادر",
      midground: "بوابة حديدية مرتفعة مشبّكة بسلسلة وقفل ثقيل مع لافتة معدنية باهتة فارغة",
      background: "واجهة المبنى المظلمة وخط سماء مسائي ملبّد بالسحب خارج السياج",
      movementPaths: "اقتراب مباشر من الشارع الجنوبي نحو البوابة الحديدية المغلقة مع ممر جانبي بمحاذاة السور",
      elevationAndScale: "فضاء خارجي مفتوح للسماء تحيط به أسوار بارتفاع 3 أمتار وبوابة شاهقة أمام الواجهة",
      englishDesc: "Exterior rusted iron gate and perimeter fence seen from outside street, wet asphalt and curb foreground, locked tall wrought-iron gate with weathered blank plaque midground, dark shuttered building facade and open moody sky background",
    };
  }
  // 2. Street / café / diner / newsstand / everyday gathering spots
  if (/مقهى|قهوة|مطعم|كافيه|دكان|مكتبة\s*صحف|كشك\s*جرائد|caf[eé]|coffee|diner|newsstand|shop/.test(nameLower)) {
    return {
      compassLayout: "الجنوب: واجهة زجاجية مطلة على الشارع | الوسط: طاولات جلوس متقاربة وممر خدمة | الشمال: منضدة التحضير ورفوف الأكواب | الشرق/الغرب: جدران دافئة وملصقات أو صحف",
      foreground: "سطح طاولة خشبية أو رخامية عليها أكواب وصحيفة مطوية في مقدمة الكادر",
      midground: "مقاعد جلوس دافئة الإضاءة وأرفف جانبية تبرز حركة الزوار والأحاديث",
      background: "نافذة زجاجية واسعة تطل على المارة والشارع المسائي في العمق",
      movementPaths: "مدخل من الواجهة الزجاجية نحو ممر الطاولات المركزي باتجاه منضدة الخدمة",
      elevationAndScale: "مساحة داخلية مريحة بارتفاع 3.2 أمتار مع إضاءة عملية دافئة فوق كل طاولة",
      englishDesc: "Grounded everyday corner cafe interior, wooden tabletop with ceramic cup and folded blank newspaper foreground, warm pendant lamps and seated booth silhouettes midground, large glass storefront looking onto wet evening street background",
    };
  }
  // 3. Harbor / port / dockyard stations (distinct from urban underground train concourses)
  if (/ميناء|مرسى|رصيف\s*بحري|بحر|مرفأ|harbor|port|dock|pier/.test(nameLower)) {
    return {
      compassLayout: "الجنوب: مستودعات الميناء وساحة الشحن | الوسط: رصيف مائي ومرابط حديدية وألواح مبللة | الشمال: مياه داكنة وأفق الضباب البحري | الشرق/الغرب: رافعات صدئة وأسلاك حديدية",
      foreground: "ألواح رصيف رطبة ومرابط حبل حديدية وحافة مبللة عند أسفل الكادر",
      midground: "مبنى انتظار مهجور بجوار رافعة شحن صدئة ومصابيح مرسى خافتة",
      background: "مياه ميناء ساكنة تعكس أضواء بعيدة وأفق ضبابي مفتوح",
      movementPaths: "ممشى مفتوح بمحاذاة المياه يربط المستودعات الجنوبية برصيف التحميل الشمالي",
      elevationAndScale: "واجهة مرفأ مفتوحة للسماء بسقف خشبي متآكل ورافعات معدنية عالية",
      englishDesc: "Abandoned old harbor dockside station, damp concrete and rusted mooring bollards foreground, weathered wooden cargo shed and tall harbor crane midground, dark still water reflections and misty coastal horizon background",
    };
  }
  if (/محطة|قطار|رصيف|سكة|station|train|platform|railway/.test(hay)) {
    return {
      compassLayout: "الجنوب: مدخل التذاكر والممر المؤدي للرصيف | الوسط: الرصيف ومسار السكة المحوري | الشمال: نفق السكة المظلم | الشرق/الغرب: أعمدة فولاذية ومقاعد متقابلة",
      foreground: "بلاط رصيف مشروخ بحافة تحذير متآكلة ومسامير سكة صدئة في أسفل الكادر",
      midground: "أعمدة حديدية مبرشمة، لوحة مواعيد معلّقة، وممر ضيق يمتد بمحاذاة الرصيف",
      background: "قوس نفق خرساني غائر في الضباب وسقف زجاجي مكسور ينفذ منه ضوء مائل",
      movementPaths: "محور حركة طولي على امتداد الرصيف (شمال-جنوب) مع مخرج طوارئ شرقي وممرين متقاطعين تحت القوس",
      elevationAndScale: "سقف مقبب بارتفاع 9 أمتار مع انخفاض حوض السكة 1.4 متر تحت حافة الرصيف",
      englishDesc: "Abandoned railway station concourse, cracked stone platform edge foreground, riveted iron pillars and hanging departure board midground, rusted sunken tracks leading into misty arched tunnel background",
    };
  }
  if (/مختبر|ورشة|أجهزة|تجارب|lab|laboratory|workshop|alchemy/.test(hay)) {
    return {
      compassLayout: "الجنوب: الباب المصفح ومدخل الممر | الوسط: طاولة التجارب المركزية وحاملات الزجاج | الشمال: جدار الخزائن والأنابيب النحاسية | الشرق/الغرب: نوافذ تهوية علوية ورفوف أدوات",
      foreground: "أرضية حجرية داكنة مع أنابيب أرضية وأدوات قياس زجاجية على حافة المنضدة القريبة",
      midground: "طاولة عمل عريضة تتوسط الفضاء تحيط بها أجهزة تقطير نحاسية ورفوف مخطوطات",
      background: "جدار حجري مقوس تخترقه مواسير بخار ولوحة صمامات، وممر جانبي نصف مضاء",
      movementPaths: "ممر دائري ضيق حول الطاولة المركزية يقود إلى الباب الجنوبي وباب مخزن جانبي شمالاً",
      elevationAndScale: "غرفة حجرية مغلقة بسقف مرتفع 4.5 أمتار تتدلى منه سلاسل ومصابيح نحاسية",
      englishDesc: "Shadowy alchemical workshop interior, stone floor cables foreground, central copper-and-glass apparatus workbench midground, vaulted masonry arches and pipe wall background",
    };
  }
  if (/أرشيف|مكتبة|سجل|مخطوط|archive|library|vault/.test(hay)) {
    return {
      compassLayout: "الجنوب: البوابة الخشبية الثقيلة ومكتب الأمين | الوسط: ممرات الخزائن الطولية والمصباح المعلق | الشمال: خزنة المخطوطات السرية | الشرق/الغرب: سلالم منزلقة وشرفة علوية",
      foreground: "مكتب خشبي داكن متراكم عليه لفائف وخاتم حبر مع أرضية باركيه قديمة",
      midground: "صفوف متوازية من رفوف الأرشيف الشاهقة تصنع ممرًا منظوريًا ضيقًا في الوسط",
      background: "رواق علوي بدرابزين حديدي ونافذة زجاجية غائرة خلف بوابة الخزنة",
      movementPaths: "ممر مركزي مستقيم بين الأرفف مع ممرات عرضية ضيقة وسلم معدني يصعد للشرفة الشرقية",
      elevationAndScale: "قاعة مزدوجة الارتفاع (7 أمتار) ذات طابق ميزانين محيطي وأرفف ممتدة حتى السقف",
      englishDesc: "Towering dark-wood archive hall, ledger desk and stacked scrolls foreground, narrow corridor of floor-to-ceiling bookshelves midground, iron mezzanine balcony and arched vault background",
    };
  }
  if (/مرصد|برج|سطح|قبة|observatory|tower|rooftop|dome/.test(hay)) {
    return {
      compassLayout: "الجنوب: درج الصعود اللولبي | الوسط: منصة الرصد الدائرية والتلسكوب النحاسي | الشمال: الحافة المطلة على المدينة والوادي | الشرق/الغرب: أعمدة متصدعة وسور حجري منخفض",
      foreground: "درابزين حجري متشقق وأرضية مرصعة بدوائر رصد فلكية محفورة",
      midground: "جهاز الرصد المركزي وأعمدة قوسية تحيط بالمنصة المفتوحة",
      background: "قبة مفتوحة جزئيًا تكشف سماء ليلية عالية وخط أفق المدينة المتدرج",
      movementPaths: "دخول من الدرج اللولبي الجنوبي إلى محيط المنصة الدائرية مع ممر مكشوف نحو الشرفة الشمالية",
      elevationAndScale: "منصة مرتفعة مفتوحة للسماء بارتفاع قبة 11 مترًا وإطلالة سحيقة على المحيط",
      englishDesc: "Elevated stone observatory terrace, engraved brass compass floor foreground, cracked stone pillars and bronze astronomical rig midground, shattered dome opening onto deep night skyline background",
    };
  }
  if (/جسر|قنطرة|معبر|bridge|overpass|viaduct/.test(hay)) {
    return {
      compassLayout: "الشرق والغرب: طرفا العبور المربوطان بالضفتين | الوسط: قوس الجسر المكشوف وفوانيس الحافة | الأسفل: هاوية نهرية أو وادٍ ضبابي عميق",
      foreground: "حجر الرصف المبلل وحافة السور الحجري المكسور في مقدمة الكادر",
      midground: "امتداد ممر الجسر المكشوف وصف الفوانيس الحديدية المتباعدة بإيقاع منتظم",
      background: "بوابة القلعة أو أبراج الضفة المقابلة الغارقة في الضباب البعيد",
      movementPaths: "خط حركة مستقيم حرج (شرق-غرب) مع بروز جانبي عند الأعمدة للاحتماء",
      elevationAndScale: "جسر حجري طويل بعرض 5 أمتار يرتفع فوق هاوية بعمق شاهق",
      englishDesc: "Suspended ancient stone bridge, rain-slicked cobblestones and low parapet foreground, row of iron lanterns along narrow crossing midground, mist-shrouded fortress gatehouse on far bank background",
    };
  }
  if (/سوق|شارع|حي|ميناء|زقاق|market|street|alley|harbor|port/.test(hay)) {
    return {
      compassLayout: "الجنوب: مدخل الشارع الرئيسي | الوسط: ساحة الأكشاك المتقابلة وممر العربات | الشمال: تقاطع الأزقة الضيقة والدرج الحجري | الشرق/الغرب: واجهات حجرية وشرفات خشبية متدلية",
      foreground: "حجارة رصف مبللة وبرك مياه تعكس ضوء الفوانيس عند أسفل الكادر",
      midground: "أكشاك خشبية بأقمشة مظللة وأقواس حجرية تحدد عرض الممر الرئيسي",
      background: "زقاق صاعد متعرج وأسطح متدرجة مع فوانيس متباعدة في العمق",
      movementPaths: "شارع عرضي رئيسي تتفرع منه ثلاثة أزقة ضيقة جانبية ودرج حجري يربط بالمستوى العلوي",
      elevationAndScale: "ممر حضري بعرض 6 أمتار تحفه واجهات من طابقين إلى ثلاثة طوابق",
      englishDesc: "Atmospheric cobbled district alley, wet stone pavement and lantern reflections foreground, timber awnings and arched masonry storefronts midground, winding stepped passage and tiered rooftops background",
    };
  }
  if (/نفق|كهف|سرداب|مغارة|tunnel|cave|crypt|cavern/.test(hay)) {
    return {
      compassLayout: "الجنوب: فتحة الانحدار الضيقة | الوسط: الصالة الصخرية المشقوقة والدعامات الخشبية | الشمال: ممر متشعب غارق في الظلمة | الأسفل: صدع أرضي أو مجرى ماء",
      foreground: "صخور متكسرة وحافة صدع أرضي داكن في أسفل المنظور",
      midground: "دعامات خشبية متآكلة وأعمدة صخرية تحدد ممر الصدام الضيق",
      background: "تفرع نفق بعيد يبتلعه الظلام مع بصيص ضوء بارد أو جمر خافت",
      movementPaths: "مسار متعرج محصور بين الجدران الصخرية ينفتح على مفترق ممرين في الشمال",
      elevationAndScale: "تجويف صخري متغير الارتفاع (3 إلى 8 أمتار) بسقف صخري غير منتظم",
      englishDesc: "Jagged subterranean cavern passage, fractured basalt rock floor foreground, weathered timber bracing and rocky pillars midground, branching shadowed tunnel depths background",
    };
  }
  return {
    compassLayout: `الجنوب: المدخل الرئيسي لـ«${envName}» | الوسط: ساحة التمركز المركزية | الشمال: الممر الداخلي العميق | الشرق/الغرب: جدران ونوافذ أو أعمدة جانبية`,
    foreground: `تفاصيل أرضية وملمس مقدمة «${envName}» القريبة من الكاميرا`,
    midground: `الكتلة المعمارية الوسطى ونقطة المواجهة داخل «${envName}»`,
    background: `المخارج الخلفية وعمق الأفق أو الجدار البعيد لـ«${envName}»`,
    movementPaths: "مدخل رئيسي أمامي، مسار عبور مركزي واضح، ومخرج خلفي/جانبي للمناورة والانسحاب",
    elevationAndScale: "تدرج معماري واضح بين مستوى الأرضية والكتل الجانبية والسقف/السماء",
    englishDesc: `Architectural manhwa setting for ${envName}, detailed foreground ground plane, distinct midground focal architecture, layered background exits and atmospheric depth, zero people`,
  };
}

export function recommendEnvironmentSheetMode(
  env: Pick<EnvironmentEntry, "name" | "compassLayout" | "landmarks" | "movementPaths" | "elevationAndScale">,
  contextText = "",
): { sheetMode: "single-establishing" | "multi-angle-sheet"; reason: string } {
  const hay = `${env.name} ${env.compassLayout || ""} ${env.landmarks || ""} ${env.movementPaths || ""} ${env.elevationAndScale || ""} ${contextText}`.toLowerCase();
  const isCompactSingleRoom =
    /حجره|غرفه صغير|مكتب صغير|زنزان|خزان|كشك|ممر ضيق|حمام|قبو صغير|انتظار|متواضع|مخزن صغير|small room|office|cell|closet|booth|waiting room|tiny/.test(
      hay,
    ) && !/محطه|قطار|ساحه|قصر|قلعه|جسر|سوق|ميناء|قاعه كب|ضخم|واسع|شاسع|مستوي|طوابق|نفق|station|plaza|cathedral|castle|bridge|market|harbor|massive|vast|multi-level|overpass/.test(hay);

  if (isCompactSingleRoom) {
    return {
      sheetMode: "single-establishing",
      reason: "مقترح تلقائيًا: لقطة تأسيسية مفردة لمساحة محدودة أو ذات زاوية تركيز واحدة",
    };
  }

  const isComplexHub =
    /محطه|قطار|قصر|قلعه|برج|ساحه|ميدان|جسر|سوق|ميناء|قاعه|ارشيف|مستودع|معمل|مكتبه|مرصد|نفق|غابه|معركه|مطار|station|train|palace|castle|tower|bridge|market|harbor|archive|warehouse|hall|observatory|tunnel|overpass|multi|east|west|north|south|شرق|غرب|شمال|جنوب|سلم|سلالم|جسر/.test(
      hay,
    );

  if (isComplexHub) {
    return {
      sheetMode: "multi-angle-sheet",
      reason: "مقترح تلقائيًا: ورقة متعددة الزوايا لتعدّد المداخل والمستويات وحاجة المشهد لزاوية عكسية وعمق",
    };
  }

  return {
    sheetMode: "single-establishing",
    reason: "مقترح تلقائيًا: لقطة تأسيسية مفردة (16:9) للحفاظ على نقاء المرجع وسهولة التوليد",
  };
}

export function recommendEnvironmentExtras(
  envName: string,
  contextText = "",
): BackgroundExtras {
  const hay = `${envName} ${contextText}`.toLowerCase();
  if (/مهجور|مغلق|سري|نفق|كهف|حجره|غرفه متواضعه|انتظار محروس|سرداب|بندول|abandoned|sealed|empty|deserted|crypt|secret|cell/.test(hay)) {
    return "none";
  }
  if (/سوق|ميدان|بزار|market|bazaar|square/.test(hay)) return "busy-street-market";
  if (/حراسه|ثكنه|بوابه امن|سور|نقطه تفتيش|guard|checkpoint|barracks|wall/.test(hay)) return "patrolling-guards";
  if (/حانه|مقهي|مطعم|نقابه|tavern|inn|guild|cafe/.test(hay)) return "tavern-guild-patrons";
  if (/معمل|مختبر|مرصد|مكتبه|ارشيف|هيئه|اكاديم|lab|observatory|library|archive|academy/.test(hay)) {
    return /مهجور|مغلق|رطب|متواضع/.test(hay) ? "none" : "scholars-alchemists";
  }
  if (/معركه|ساحه حرب|جبهه|حصار|battle|war|siege/.test(hay)) return "distant-battle-troops";
  if (/شارع|حي|مدينه|طريق|ميناء|street|city|alley|district|port|harbor/.test(hay)) {
    return /مهجور|مغلق/.test(hay) ? "none" : "silhouetted-pedestrians";
  }
  return "none";
}

function unifyEnglishLightingAndTextRules(raw: string): string {
  return (raw || "")
    .replace(/\b(?:no text|without text|zero text|signs with text|readable text)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Enriches a single EnvironmentEntry deterministically across all 14 card fields.
 * By default (`overwriteAll: false`) protects custom user edits while upgrading placeholders.
 * With `overwriteAll: true`, refreshes every spatial, lighting, weather, extras, and sheetMode field.
 */
export function enrichEnvironmentDetailsLocally(
  env: EnvironmentEntry,
  project?: Pick<StudioProject, "chapters" | "discovery" | "styleProfile">,
  options?: { overwriteAll?: boolean },
): EnvironmentEntry {
  const overwriteAll = Boolean(options?.overwriteAll);
  const chapterNumbers: number[] = [];
  const chapterTimes: string[] = [];
  const chapterTextHints: string[] = [];
  if (project?.chapters) {
    const normEnv = normalizeArabicEntityKey(env.name);
    for (const ch of project.chapters) {
      let matchedInCh = false;
      for (const s of ch.plan?.scenes || []) {
        const sn = normalizeArabicEntityKey(s.locationName || "");
        if (sn && (sn === normEnv || sn.includes(normEnv) || normEnv.includes(sn))) {
          matchedInCh = true;
          if (s.timeOfDay?.trim()) chapterTimes.push(s.timeOfDay.trim());
          chapterTextHints.push(`${s.locationName} ${s.conflict}`);
        }
      }
      for (const p of ch.panels || []) {
        if (p.environmentId === env.id) {
          matchedInCh = true;
          chapterTextHints.push(`${p.action} ${p.blockingAxis} ${p.lighting}`);
        }
      }
      if (matchedInCh) chapterNumbers.push(ch.number);
    }
  }

  const combinedHints = `${env.landmarks || ""} ${env.compassLayout || ""} ${env.materialsAndPalette || ""} ${env.weatherAndTime || ""} ${env.lightingDefault || ""} ${chapterTextHints.join(" ")}`;
  const preset = inferSpatialArchetype(env.name, combinedHints);
  const recommendedMode = recommendEnvironmentSheetMode(
    {
      name: env.name,
      compassLayout: overwriteAll ? preset.compassLayout : env.compassLayout || preset.compassLayout,
      landmarks: overwriteAll ? preset.midground : env.landmarks || preset.midground,
      movementPaths: overwriteAll ? preset.movementPaths : env.movementPaths || preset.movementPaths,
      elevationAndScale: overwriteAll ? preset.elevationAndScale : env.elevationAndScale || preset.elevationAndScale,
    },
    combinedHints,
  );
  const recommendedExtras = recommendEnvironmentExtras(env.name, combinedHints);

  const isGenericCompass =
    !env.compassLayout?.trim() ||
    env.compassLayout.trim() === "مدخل رئيسي أمامي وعمق معماري متدرج";
  const isGenericLandmarks =
    !env.landmarks?.trim() ||
    env.landmarks.trim().startsWith("معالم «") ||
    env.landmarks.trim().startsWith("معالم ") ||
    /^موقع\s+من\b/i.test(env.landmarks.trim());
  const isGenericLighting =
    !env.lightingDefault?.trim() || env.lightingDefault.trim() === "إضاءة متوسطة متباينة";
  const isGenericWeather =
    !env.weatherAndTime?.trim() ||
    env.weatherAndTime.trim() === "نهار معتدل" ||
    env.weatherAndTime.trim() === "وفق توقيت المشهد";
  const isGenericMaterials =
    !env.materialsAndPalette?.trim() || env.materialsAndPalette.trim() === "حدد الألوان والخامات";
  const isGenericState =
    !env.stateChanges?.trim() || env.stateChanges.trim() === "لا تغييرات بعد";

  const nextForeground = overwriteAll ? preset.foreground : env.spatialZones?.foreground?.trim() || preset.foreground;
  const nextMidground = overwriteAll ? preset.midground : env.spatialZones?.midground?.trim() || preset.midground;
  const nextBackground = overwriteAll ? preset.background : env.spatialZones?.background?.trim() || preset.background;

  const isDarkOrNight = /ليل|منتصف الليل|عتم|ظلام|مهجور|نفق|رعب|غموض|night|midnight|dark|shadow|tunnel/.test(combinedHints.toLowerCase());
  const defaultLighting = isDarkOrNight
    ? "إضاءة درامية متباينة بظلال نيلية داكنة ومصادر ضوء كهرمانية خافتة وموحّدة في كل الزوايا (Rim Lighting)"
    : "إضاءة سينمائية متوازنة موحّدة الحرارة والاتجاه عبر كل الزوايا المرجعية";
  const defaultWeather =
    chapterTimes[0] ||
    (isDarkOrNight ? "ليل بارد وضباب خفيف ثابت في جميع الزوايا" : "نهار معتدل مع ضبابية عمق خفيفة موحّدة");
  const defaultMaterials =
    project?.styleProfile?.colorPaletteDesc?.trim() ||
    "حجر داكن ومعدن مصقول/صدئ بلمسات نيلية وكهرمانية موحّدة";
  const uniqueChapters = Array.from(new Set(chapterNumbers)).sort((a, b) => a - b);
  const derivedStateChanges =
    uniqueChapters.length > 0
      ? `رُصد في ${uniqueChapters.length === 1 ? `الفصل ${uniqueChapters[0]}` : `الفصول ${uniqueChapters.join("، ")}`}`
      : env.stateChanges?.trim() || "لا تغييرات مسجلة بعد";

  const nextEnglishRaw = overwriteAll
    ? preset.englishDesc
    : env.englishDesc?.trim() || preset.englishDesc;
  const nextEnglishClean = `${unifyEnglishLightingAndTextRules(nextEnglishRaw)}${
    /unified lighting|single consistent/i.test(nextEnglishRaw)
      ? ""
      : ", single consistent weather and lighting temperature across every view, blank weathered surfaces with zero readable signage or letters"
  }`;

  const dedupeSegments = (raw: string): string => {
    const parts = raw
      .split(/[؛;|،]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of parts) {
      const k = normalizeArabicEntityKey(part);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(part);
    }
    return out.join("؛ ");
  };

  const resolvedCompass = overwriteAll || isGenericCompass ? preset.compassLayout : env.compassLayout.trim();
  const resolvedLandmarks = dedupeSegments(
    overwriteAll || isGenericLandmarks ? `${nextMidground}؛ ${nextBackground}` : env.landmarks.trim(),
  );
  const resolvedLighting = overwriteAll || isGenericLighting ? defaultLighting : env.lightingDefault.trim();
  const resolvedWeather = overwriteAll || isGenericWeather ? defaultWeather : env.weatherAndTime.trim();
  const resolvedMovement = overwriteAll ? preset.movementPaths : env.movementPaths?.trim() || preset.movementPaths;
  const resolvedScale = overwriteAll ? preset.elevationAndScale : env.elevationAndScale?.trim() || preset.elevationAndScale;

  // Avoid repeating midground/background text already included in landmarks
  const landmarkCoreKeys = new Set(
    resolvedLandmarks
      .split(/[؛;|،]+/)
      .map((s) => normalizeArabicEntityKey(s))
      .filter(Boolean),
  );
  const uniqueBgNote = landmarkCoreKeys.has(normalizeArabicEntityKey(nextBackground))
    ? ""
    : `، والخلفية (${nextBackground})`;

  const englishLandmarksResolved = overwriteAll
    ? resolveCleanEnglishField("", resolvedLandmarks, nextEnglishClean)
    : resolveCleanEnglishField(env.englishLandmarks, resolvedLandmarks, nextEnglishClean);

  const enMood = isDarkOrNight
    ? "moody deep slate-blue shadows with restrained warm amber practical rim lights"
    : "balanced cinematic directional lighting with consistent color temperature";
  const enLandmarksCore =
    (englishLandmarksResolved || "").trim() ||
    "fixed architectural pillars, doorway frames, and repeating structural fixtures";
  const enEnvSummary = (nextEnglishClean || "").split(",")[0]?.trim() || "consistent interior/exterior location";

  const derivedAngleDescriptions: EnvironmentAngleDescriptions = {
    establishing: [
      `لقطة تأسيسية واسعة لـ«${env.name}»: المقدمة (${nextForeground})، المعالم الرئيسية (${resolvedLandmarks})${uniqueBgNote}، وفق التوزيع (${resolvedCompass}) تحت ${resolvedLighting}.`,
      `EN: Wide establishing shot of ${enEnvSummary}, showcasing fixed landmarks (${enLandmarksCore}), crisp foreground floor plane to deep horizon, ${enMood}, zero people, zero readable text.`,
    ].join("\n"),
    reverse: [
      `لقطة عكسية (180°) من داخل «${env.name}» باتجاه المدخل/المخرج المقابل على محور الحركة (${resolvedMovement}) مع ثبات ${resolvedWeather} وخلوّ الكادر من النصوص واللافتات المقروءة.`,
      `EN: 180-degree reverse angle inside ${enEnvSummary} looking back toward the opposite entrance/exit along the same movement axis, preserving identical landmarks (${enLandmarksCore}), matching weather and ${enMood}, blank weathered signage, zero people.`,
    ].join("\n"),
    depth: [
      `لقطة عمق ومنظور طولي داخل «${env.name}» تبرز المقياس والارتفاع (${resolvedScale}) والمعالم المحورية (${resolvedLandmarks}) وتدرّج الضباب والعمق بنفس درجة الإضاءة.`,
      `EN: Deep longitudinal perspective shot down the main axis of ${enEnvSummary}, emphasizing vertical elevation and scale, repeating ${enLandmarksCore} receding into atmospheric haze under identical ${enMood}, zero people, zero text.`,
    ].join("\n"),
  };

  const hasBilingualEn = (val?: string) => Boolean(val && /\bEN:\s*\S/.test(val));
  const nextAngleDescriptions: EnvironmentAngleDescriptions = {
    establishing:
      overwriteAll || !env.angleDescriptions?.establishing?.trim() || !hasBilingualEn(env.angleDescriptions.establishing)
        ? derivedAngleDescriptions.establishing
        : env.angleDescriptions.establishing.trim(),
    reverse:
      overwriteAll || !env.angleDescriptions?.reverse?.trim() || !hasBilingualEn(env.angleDescriptions.reverse)
        ? derivedAngleDescriptions.reverse
        : env.angleDescriptions.reverse.trim(),
    depth:
      overwriteAll || !env.angleDescriptions?.depth?.trim() || !hasBilingualEn(env.angleDescriptions.depth)
        ? derivedAngleDescriptions.depth
        : env.angleDescriptions.depth.trim(),
  };

  return {
    ...env,
    compassLayout: resolvedCompass,
    landmarks: resolvedLandmarks,
    lightingDefault: resolvedLighting,
    weatherAndTime: resolvedWeather,
    materialsAndPalette: overwriteAll || isGenericMaterials ? defaultMaterials : env.materialsAndPalette.trim(),
    stateChanges: overwriteAll || isGenericState ? derivedStateChanges : env.stateChanges.trim(),
    spatialZones: {
      foreground: nextForeground,
      midground: nextMidground,
      background: nextBackground,
    },
    angleDescriptions: nextAngleDescriptions,
    movementPaths: resolvedMovement,
    elevationAndScale: resolvedScale,
    defaultExtras: overwriteAll || !env.defaultExtras ? recommendedExtras : env.defaultExtras,
    sheetMode: overwriteAll || !env.sheetMode ? recommendedMode.sheetMode : env.sheetMode,
    sheetModeReason:
      overwriteAll || !env.sheetModeReason?.trim()
        ? recommendedMode.reason
        : env.sheetModeReason.trim(),
    englishDesc: nextEnglishClean,
    englishLandmarks: englishLandmarksResolved,
  };
}

export interface DetectedSceneVfxHint {
  chapterNumber: number;
  sceneLabel: string;
  name: string;
  category: VfxOverlayAsset["category"];
}

export interface StoryPropVfxAuditReport {
  duplicatePropsRemoved: number;
  reclassifiedVfxFromProps: number;
  nonPropNoiseRemoved: number;
  duplicateVfxRemoved: number;
  sceneDuplicatePropsRemoved: number;
  remappedPanelPropRefs: number;
  characterItemsCleaned: number;
  duplicateEnvironmentsRemoved: number;
  nonEnvNoiseRemoved: number;
  duplicateSubLandmarksRemoved: number;
  remappedPanelEnvRefs: number;
  sceneLocationNamesNormalized: number;
  environmentsAnglesFilled: number;
  detectedSceneVfxHints: DetectedSceneVfxHint[];
  totalIssuesFixed: number;
  summaryAr: string;
}

/**
 * Smart Story, Scene & Encyclopedia Audit & Filter:
 * 1) Filters mistagged VFX atmospheric cues and abstract non-prop noise out of propCards & scene.requiredProps.
 * 2) Deduplicates story propCards semantically while preserving pinned/hero references and remapping panel activePropId links.
 * 3) Deduplicates vfxLibrary overlays and characters.currentItems.
 * 4) Filters non-location noise & semantically deduplicates environments + subLandmarks + landmarks,
 *    rewrites panel.environmentId, panel.subLandmarkId, chapter.referenceLock.usedEnvironmentIds, and scene.locationName.
 * 5) Backfills missing bilingual 3-angle camera specifications (establishing, reverse, depth) on environments.
 */
export function auditAndCleanStoryPropsAndVfx(project: StudioProject): {
  project: StudioProject;
  changed: boolean;
  report: StoryPropVfxAuditReport;
} {
  const originalProps = project.propCards || [];
  const keptPropCandidates: PropCard[] = [];
  const removedNonPropById = new Map<string, PropCard>();
  const detectedSceneVfxHints: DetectedSceneVfxHint[] = [];
  const hintSeen = new Set<string>();
  let reclassifiedVfxFromProps = 0;
  let nonPropNoiseRemoved = 0;

  for (const card of originalProps) {
    const cls = classifyPropVsVfxCandidate(card.name, card.canonicalDescAr, card.canonicalDescEn);
    if (!card.pinnedRef && cls.kind === "vfx") {
      reclassifiedVfxFromProps += 1;
      removedNonPropById.set(card.id, card);
      const hk = `${cls.vfxCategory || "smoke"}:${normalizeArabicEntityKey(card.name)}`;
      if (!hintSeen.has(hk)) {
        hintSeen.add(hk);
        detectedSceneVfxHints.push({
          chapterNumber: 1,
          sceneLabel: "بطاقة مقتنيات مصنّفة كـ VFX",
          name: card.name,
          category: cls.vfxCategory || "smoke",
        });
      }
      continue;
    }
    if (!card.pinnedRef && !card.heroImageUrl && cls.kind === "non-prop") {
      nonPropNoiseRemoved += 1;
      removedNonPropById.set(card.id, card);
      continue;
    }
    keptPropCandidates.push(card);
  }

  const dedupedProps = dedupePropCards(keptPropCandidates);
  const survivingProps = dedupedProps.items;
  const survivingPropIds = new Set(survivingProps.map((p) => p.id));

  const rawVfx = project.vfxLibrary || [];
  const dedupedVfx = dedupeVfxLibrary(rawVfx);

  // Clean & deduplicate environments + subLandmarks + backfill missing bilingual 3-angle directives
  const originalEnvs = project.environments || [];
  const keptEnvCandidates: EnvironmentEntry[] = [];
  const removedEnvById = new Map<string, EnvironmentEntry>();
  let nonEnvNoiseRemoved = 0;
  let environmentsAnglesFilled = 0;

  const hasBilingualThreeAngles = (env: EnvironmentEntry): boolean => {
    const ad = env.angleDescriptions;
    return Boolean(
      ad?.establishing && /\bEN:\s*\S/.test(ad.establishing) &&
      ad?.reverse && /\bEN:\s*\S/.test(ad.reverse) &&
      ad?.depth && /\bEN:\s*\S/.test(ad.depth),
    );
  };

  for (const env of originalEnvs) {
    const hasPinnedAsset = Boolean(
      env.referenceUrl ||
      env.referenceAngles?.establishing ||
      env.referenceAngles?.reverse ||
      env.referenceAngles?.depth ||
      (env.subLandmarks || []).some((s) => s.referenceUrl),
    );
    if (!hasPinnedAsset && isNonEnvironmentNoise(env.name)) {
      nonEnvNoiseRemoved += 1;
      removedEnvById.set(env.id, env);
      continue;
    }
    if (!hasBilingualThreeAngles(env)) {
      environmentsAnglesFilled += 1;
      keptEnvCandidates.push(enrichEnvironmentDetailsLocally(env, project));
    } else {
      keptEnvCandidates.push(env);
    }
  }

  const dedupedEnvs = dedupeEnvironments(keptEnvCandidates, project);
  const survivingEnvs = dedupedEnvs.items;
  const survivingEnvById = new Map(survivingEnvs.map((e) => [e.id, e]));
  const survivingSubIdsByEnv = new Map<string, Set<string>>();
  for (const e of survivingEnvs) {
    survivingSubIdsByEnv.set(
      e.id,
      new Set((e.subLandmarks || []).map((s) => s.id)),
    );
  }
  const landmarksCleanedInEnvs = keptEnvCandidates.some(
    (orig, idx) => dedupedEnvs.removedCount === 0 && survivingEnvs[idx] && survivingEnvs[idx].landmarks !== orig.landmarks,
  );

  let characterItemsCleaned = 0;
  const nextCharacters = (project.characters || []).map((char) => {
    const rawItems = (char.currentItems || "").trim();
    if (!rawItems) return char;
    const tokens = rawItems
      .split(/[،,;؛|\n]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const cleanedTokens: string[] = [];
    let removedHere = 0;
    for (const tok of tokens) {
      const cls = classifyPropVsVfxCandidate(tok);
      if (cls.kind === "vfx") {
        removedHere += 1;
        continue;
      }
      const dup = cleanedTokens.some(
        (existing) =>
          normalizeArabicEntityKey(existing) === normalizeArabicEntityKey(tok) ||
          arePropsSemanticallyDuplicate({ name: existing }, { name: tok }),
      );
      if (dup) {
        removedHere += 1;
        continue;
      }
      const matchedCard = survivingProps.find((p) => arePropsSemanticallyDuplicate(p, { name: tok }));
      cleanedTokens.push(matchedCard ? matchedCard.name : tok);
    }
    if (removedHere === 0 && cleanedTokens.join("، ") === rawItems) return char;
    characterItemsCleaned += removedHere;
    return { ...char, currentItems: cleanedTokens.join("، ") };
  });

  let sceneDuplicatePropsRemoved = 0;
  let remappedPanelPropRefs = 0;
  let remappedPanelEnvRefs = 0;
  let sceneLocationNamesNormalized = 0;
  let chaptersChanged = false;

  const nextChapters = (project.chapters || []).map((ch) => {
    let chDirty = false;
    const nextScenes = (ch.plan?.scenes || []).map((sc, sIdx) => {
      let scDirty = false;
      let nextLocationName = sc.locationName;

      // Normalize scene.locationName against surviving canonical environments
      if (sc.locationName && sc.locationName.trim()) {
        const rawLoc = sc.locationName.trim();
        if (isNonEnvironmentNoise(rawLoc) && survivingEnvs.length > 0) {
          // If noise placeholder like "موقع غير محدد" and project only has a canonical env from same name match or keep placeholder untouched unless matched
        } else {
          const matchedEnv = survivingEnvs.find((e) =>
            areEnvironmentsSemanticallyDuplicate(e, { name: rawLoc }),
          );
          if (matchedEnv && matchedEnv.name.trim() !== rawLoc) {
            nextLocationName = matchedEnv.name;
            sceneLocationNamesNormalized += 1;
            scDirty = true;
          }
        }
      }

      const reqs = Array.isArray(sc.requiredProps) ? sc.requiredProps : [];
      const cleanedReqs: string[] = [];
      for (const rawReq of reqs) {
        const trimmed = String(rawReq || "").trim();
        if (!trimmed) {
          scDirty = true;
          continue;
        }
        const cls = classifyPropVsVfxCandidate(trimmed);
        if (cls.kind === "vfx") {
          reclassifiedVfxFromProps += 1;
          scDirty = true;
          const hk = `${cls.vfxCategory || "smoke"}:${normalizeArabicEntityKey(trimmed)}`;
          if (!hintSeen.has(hk)) {
            hintSeen.add(hk);
            detectedSceneVfxHints.push({
              chapterNumber: ch.number,
              sceneLabel: sc.title || `مشهد ${sIdx + 1}`,
              name: trimmed,
              category: cls.vfxCategory || "smoke",
            });
          }
          continue;
        }
        if (cls.kind === "non-prop") {
          nonPropNoiseRemoved += 1;
          scDirty = true;
          continue;
        }
        const canonicalMatch = survivingProps.find((p) =>
          arePropsSemanticallyDuplicate(p, { name: trimmed }),
        );
        const canonicalName = canonicalMatch ? canonicalMatch.name : trimmed;
        const alreadyInScene = cleanedReqs.some(
          (ex) =>
            normalizeArabicEntityKey(ex) === normalizeArabicEntityKey(canonicalName) ||
            arePropsSemanticallyDuplicate({ name: ex }, { name: canonicalName }),
        );
        if (alreadyInScene) {
          sceneDuplicatePropsRemoved += 1;
          scDirty = true;
          continue;
        }
        if (canonicalName !== trimmed) scDirty = true;
        cleanedReqs.push(canonicalName);
      }
      if (!scDirty) return sc;
      chDirty = true;
      return {
        ...sc,
        locationName: nextLocationName,
        requiredProps: cleanedReqs,
      };
    });

    const nextPanels = (ch.panels || []).map((pan) => {
      let nextPan = pan;
      let panChanged = false;

      if (pan.activePropId) {
        if (dedupedProps.idRemap[pan.activePropId]) {
          remappedPanelPropRefs += 1;
          nextPan = { ...nextPan, activePropId: dedupedProps.idRemap[pan.activePropId] };
          panChanged = true;
        } else if (!survivingPropIds.has(pan.activePropId)) {
          const orphaned = removedNonPropById.get(pan.activePropId);
          const fallbackCard = orphaned
            ? survivingProps.find((p) => arePropsSemanticallyDuplicate(p, orphaned))
            : undefined;
          remappedPanelPropRefs += 1;
          nextPan = { ...nextPan, activePropId: fallbackCard ? fallbackCard.id : undefined };
          panChanged = true;
        }
      }

      if (pan.environmentId) {
        const remappedEnvId = dedupedEnvs.envIdRemap[pan.environmentId];
        if (remappedEnvId && survivingEnvById.has(remappedEnvId)) {
          remappedPanelEnvRefs += 1;
          nextPan = { ...nextPan, environmentId: remappedEnvId };
          panChanged = true;
        } else if (!survivingEnvById.has(pan.environmentId)) {
          const orphanedEnv = removedEnvById.get(pan.environmentId);
          const matched = orphanedEnv
            ? survivingEnvs.find((e) => areEnvironmentsSemanticallyDuplicate(e, orphanedEnv))
            : undefined;
          remappedPanelEnvRefs += 1;
          nextPan = { ...nextPan, environmentId: matched ? matched.id : "" };
          panChanged = true;
        }
      }

      const resolvedEnvId = nextPan.environmentId;
      if (nextPan.subLandmarkId) {
        const remappedSubId = dedupedEnvs.subLandmarkIdRemap[nextPan.subLandmarkId];
        if (remappedSubId) {
          remappedPanelEnvRefs += 1;
          nextPan = { ...nextPan, subLandmarkId: remappedSubId };
          panChanged = true;
        } else if (resolvedEnvId && survivingSubIdsByEnv.has(resolvedEnvId)) {
          const validSubs = survivingSubIdsByEnv.get(resolvedEnvId)!;
          if (!validSubs.has(nextPan.subLandmarkId)) {
            nextPan = { ...nextPan, subLandmarkId: undefined };
            remappedPanelEnvRefs += 1;
            panChanged = true;
          }
        }
      }

      if (panChanged) chDirty = true;
      return nextPan;
    });

    let nextRefLock = ch.referenceLock;
    const prevUsedEnvs = ch.referenceLock?.usedEnvironmentIds;
    if (ch.referenceLock && prevUsedEnvs && prevUsedEnvs.length > 0) {
      const remappedUsedEnvs = Array.from(
        new Set(
          prevUsedEnvs
            .map((eid) => dedupedEnvs.envIdRemap[eid] || eid)
            .filter((eid) => survivingEnvById.has(eid)),
        ),
      );
      if (
        remappedUsedEnvs.length !== prevUsedEnvs.length ||
        remappedUsedEnvs.some((id, idx) => id !== prevUsedEnvs[idx])
      ) {
        nextRefLock = { ...ch.referenceLock, usedEnvironmentIds: remappedUsedEnvs };
        chDirty = true;
      }
    }

    if (!chDirty) return ch;
    chaptersChanged = true;
    return {
      ...ch,
      plan: ch.plan ? { ...ch.plan, scenes: nextScenes } : ch.plan,
      panels: nextPanels,
      ...(nextRefLock ? { referenceLock: nextRefLock } : {}),
    };
  });

  const totalIssuesFixed =
    dedupedProps.removedCount +
    reclassifiedVfxFromProps +
    nonPropNoiseRemoved +
    dedupedVfx.removedCount +
    sceneDuplicatePropsRemoved +
    remappedPanelPropRefs +
    characterItemsCleaned +
    dedupedEnvs.removedCount +
    nonEnvNoiseRemoved +
    dedupedEnvs.duplicateSubLandmarksRemoved +
    remappedPanelEnvRefs +
    sceneLocationNamesNormalized +
    environmentsAnglesFilled;

  const changed =
    totalIssuesFixed > 0 ||
    chaptersChanged ||
    landmarksCleanedInEnvs;

  const parts: string[] = [];
  if (dedupedEnvs.removedCount > 0) parts.push(`دمج ${dedupedEnvs.removedCount} موقع/بيئة مكررة`);
  if (dedupedEnvs.duplicateSubLandmarksRemoved > 0) {
    parts.push(`دمج ${dedupedEnvs.duplicateSubLandmarksRemoved} معلم فرعي مكرر`);
  }
  if (nonEnvNoiseRemoved > 0) parts.push(`استبعاد ${nonEnvNoiseRemoved} موقع وهمي`);
  if (sceneLocationNamesNormalized > 0) parts.push(`توحيد أسماء ${sceneLocationNamesNormalized} موقع في المشاهد`);
  if (remappedPanelEnvRefs > 0) parts.push(`تحديث ${remappedPanelEnvRefs} ربط بيئة بلوحة`);
  if (dedupedProps.removedCount > 0) parts.push(`دمج ${dedupedProps.removedCount} مقتنى مكرر`);
  if (sceneDuplicatePropsRemoved > 0) parts.push(`تنقية ${sceneDuplicatePropsRemoved} تكرار داخل المشاهد`);
  if (reclassifiedVfxFromProps > 0) parts.push(`فرز ${reclassifiedVfxFromProps} عنصر VFX عن المقتنيات`);
  if (nonPropNoiseRemoved > 0) parts.push(`استبعاد ${nonPropNoiseRemoved} عنصر غير مادي`);
  if (dedupedVfx.removedCount > 0) parts.push(`إزالة ${dedupedVfx.removedCount} طبقة VFX مكررة`);
  if (remappedPanelPropRefs > 0) parts.push(`تحديث ${remappedPanelPropRefs} ربط مقتنى بلوحة`);
  if (characterItemsCleaned > 0) parts.push(`تنقية ${characterItemsCleaned} عهدة شخصية`);
  if (environmentsAnglesFilled > 0) parts.push(`استكمال زوايا التصوير الثلاث لـ ${environmentsAnglesFilled} بيئة`);

  const summaryAr =
    parts.length > 0
      ? `تم فحص وتحديث الموسوعة والمشاهد بلا ازدواجية: ${parts.join("، ")}.`
      : "سجل المواقع والمقتنيات والـ VFX وزوايا التصوير الثلاث نظيف ومتزامن بلا تكرار.";

  const nextProject: StudioProject = changed
    ? {
        ...project,
        propCards: survivingProps,
        ...(project.vfxLibrary || dedupedVfx.items.length > 0 ? { vfxLibrary: dedupedVfx.items } : {}),
        characters: nextCharacters,
        chapters: nextChapters,
        environments: survivingEnvs,
        updatedAt: new Date().toISOString().slice(0, 10),
      }
    : project;

  return {
    project: nextProject,
    changed,
    report: {
      duplicatePropsRemoved: dedupedProps.removedCount,
      reclassifiedVfxFromProps,
      nonPropNoiseRemoved,
      duplicateVfxRemoved: dedupedVfx.removedCount,
      sceneDuplicatePropsRemoved,
      remappedPanelPropRefs,
      characterItemsCleaned,
      duplicateEnvironmentsRemoved: dedupedEnvs.removedCount,
      nonEnvNoiseRemoved,
      duplicateSubLandmarksRemoved: dedupedEnvs.duplicateSubLandmarksRemoved,
      remappedPanelEnvRefs,
      sceneLocationNamesNormalized,
      environmentsAnglesFilled,
      detectedSceneVfxHints,
      totalIssuesFixed,
      summaryAr,
    },
  };
}


