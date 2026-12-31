import { buildCacheKey } from "../cache/contentHashCache";
import {
  type CharacterRecord,
  type EnvironmentRecord,
  type MotionRuleRecord,
  type OutfitRecord,
  type PanelRecord,
  type ProjectSnapshot,
  type PropCardRecord,
  type SubLandmarkRecord,
  isPermanentCloudUrl,
  normalizeEntityKey,
} from "../domain/entities";

export interface CompiledPromptResult {
  panelId: string;
  prompt: string;
  negativePrompt: string;
  referenceUrls: string[];
  cacheKey: string;
  estimatedTokens: number;
  trimmedFields: string[];
  warnings: string[];
}

export interface CompilePromptOptions {
  model?: string;
  styleLine?: string;
  maxChars?: number;
  maxRefs?: number;
  promptVersion?: number;
}

const DEFAULT_STYLE_LINE = "korean manhwa webtoon illustration, crisp ink lineart, cinematic lighting";
const DEFAULT_NEGATIVE_PROMPT =
  "no speech bubbles, no text, no captions, no watermark, no signature, no white border, no panel frame, no extra fingers, no deformed hands";

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;

function cleanFragment(raw: string): string {
  return String(raw || "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/\b([A-Za-z]+)\s+\1\b/gi, "$1")
    .replace(/[,;]+$/g, "")
    .trim();
}

function toReadableText(value: unknown): string {
  if (typeof value === "string") return cleanFragment(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => toReadableText(item))
      .filter(Boolean)
      .join(", ");
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const preferredKeys = ["faceAndEyes", "hair", "build", "marks", "palette", "lineworkAndTone", "colorPaletteDesc", "en", "name", "label"];
    const parts: string[] = [];
    for (const key of preferredKeys) {
      if (typeof obj[key] === "string" && obj[key].trim()) {
        parts.push(cleanFragment(obj[key] as string));
      }
    }
    if (parts.length > 0) return parts.join(", ");
    return Object.values(obj)
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .slice(0, 4)
      .map((v) => cleanFragment(v))
      .join(", ");
  }
  return "";
}

function formatVisualFixed(value: unknown): string {
  if (typeof value === "string") return cleanFragment(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const obj = value as Record<string, unknown>;
  const compactParts: string[] = [];
  for (const key of ["hair", "faceAndEyes", "palette"]) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) {
      compactParts.push(cleanFragment(val));
    }
  }
  if (compactParts.length > 0) return compactParts.join(", ");
  return toReadableText(value);
}

function extractStyleLine(styleProfile: unknown): string {
  if (typeof styleProfile === "string" && styleProfile.trim()) {
    return cleanFragment(styleProfile);
  }
  if (styleProfile && typeof styleProfile === "object" && !Array.isArray(styleProfile)) {
    const obj = styleProfile as Record<string, unknown>;
    if (typeof obj.lineworkAndTone === "string" && obj.lineworkAndTone.trim()) {
      return cleanFragment(obj.lineworkAndTone);
    }
  }
  return DEFAULT_STYLE_LINE;
}

function extractNegativePrompt(styleProfile: unknown): string {
  if (styleProfile && typeof styleProfile === "object" && !Array.isArray(styleProfile)) {
    const obj = styleProfile as Record<string, unknown>;
    if (typeof obj.negativeGlobal === "string" && obj.negativeGlobal.trim()) {
      return `${DEFAULT_NEGATIVE_PROMPT}, ${cleanFragment(obj.negativeGlobal)}`;
    }
  }
  return DEFAULT_NEGATIVE_PROMPT;
}

const EMPTY_PROP_TOKENS = new Set([
  "",
  "-",
  "—",
  "–",
  "none",
  "n/a",
  "na",
  "null",
  "nil",
  "بدون",
  "لا يوجد",
  "لايوجد",
  "لا أداة",
  "لا اداة",
  "لا شيء",
  "لاشيء",
  "بلا",
  "بلا أداة",
  "فارغ",
]);

export function isEmptyPropName(raw: string | null | undefined): boolean {
  const norm = normalizeEntityKey(String(raw ?? ""));
  return EMPTY_PROP_TOKENS.has(norm);
}

function stripArabicDefinite(token: string): string {
  const t = token.trim();
  if (t.length > 3 && t.startsWith("ال")) return t.slice(2);
  return t;
}

function propTokens(text: string): string[] {
  return normalizeEntityKey(text)
    .split(/\s+/)
    .map(stripArabicDefinite)
    .filter((t) => t.length >= 2);
}

function truncateClean(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 12) return text.slice(0, maxLen).trim();
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function estimateTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function detectBarrierStateLock(text: string): string {
  const t = text.trim();
  if (!t) return "";
  const mentionsBarrier =
    /(?:باب|بوابة|حاجز|قفل|سلسلة|زجاج|door|gate|barrier|padlock|chained|entrance|exit)/i.test(t);
  if (!mentionsBarrier) return "";
  const isLockedOrClosed =
    /(?:مغلق|مقفول|مقفل|موصد|سلسلة|أقفال|قفل|closed|locked|chained|padlock|shut|sealed|barred)/i.test(
      t,
    );
  const isOpen = /(?:مفتوح|مشرع|موارب|opened|swung open|wide open|ajar)/i.test(t);
  if (isLockedOrClosed && !isOpen) {
    return "both leaves tightly closed flush together, locked securely, zero open gap, no ajar doorway";
  }
  if (isOpen && !isLockedOrClosed) {
    return "barrier swung open clearly with unobstructed passage";
  }
  return "";
}

export function detectLightVectorLock(text: string): string {
  const t = text.toLowerCase();
  if (/bottom-up|هاتف|شاشة|جوال|screen glow|phone glow/.test(t)) {
    return "LIGHT_VECTOR_LOCK: upward dramatic under-lighting glowing beneath chin and eyes, keep shadow side consistent across cuts";
  }
  if (/top-left|مصباح|عمود إنارة|كشاف|فانوس|street\s*lamp|warm lamp/.test(t)) {
    return "LIGHT_VECTOR_LOCK: upper-left key light casting shadows toward lower-right, keep shadow side consistent across cuts";
  }
  if (/backlit|زجاج|نافذة|بوابة|window|doorway|rim light/.test(t)) {
    return "LIGHT_VECTOR_LOCK: strong rear backlit rim light outlining silhouettes, keep shadow side consistent across cuts";
  }
  if (/side-left|جانبي يسار/.test(t)) {
    return "LIGHT_VECTOR_LOCK: strong left-side cross light carving half-shadow across faces";
  }
  if (/side-right|جانبي يمين/.test(t)) {
    return "LIGHT_VECTOR_LOCK: strong right-side cross light carving half-shadow across faces";
  }
  if (/top-right|نهار|صباح|شمس|morning|noon|daylight/.test(t)) {
    return "LIGHT_VECTOR_LOCK: upper-right soft neutral daylight casting shadows toward lower-left";
  }
  if (/ليل|عتمة|مظلم|مطر|night|dark|rain|storm/.test(t)) {
    return "LIGHT_VECTOR_LOCK: dim cool overhead key light casting crisp vertical shadows";
  }
  return "";
}

export function detectColorScriptCue(moodText: string): string {
  const t = moodText.toLowerCase();
  if (/amber|flashback|ذكرى|ماضي|دافئ/.test(t)) return "color_script: warm amber memory grade";
  if (/crimson|shock|danger|دم|خطر|صدمة|قتال/.test(t)) return "color_script: high-tension crimson accent mood";
  if (/rain|slate|مطر|رطب|ضباب/.test(t)) return "color_script: cool slate rain atmosphere";
  if (/noir|cold|ليل|توتر|مظلم/.test(t)) return "color_script: deep cold noir shadow grade";
  if (/twilight|indigo|غسق|غموض|مساء/.test(t)) return "color_script: muted twilight indigo mood";
  return "";
}

export function findMatchingProp(
  propCards: PropCardRecord[],
  activePropName: string,
): PropCardRecord | null {
  if (isEmptyPropName(activePropName)) return null;
  const targetKey = normalizeEntityKey(activePropName);
  if (!targetKey) return null;

  // 1. Exact normalized match
  for (const prop of propCards) {
    if (prop.normalizedKey === targetKey || normalizeEntityKey(prop.name) === targetKey) {
      return prop;
    }
  }

  // 2. Arabic-aware token containment match (e.g. "ملف القضية الأصفر" -> "ملف قضية أصفر مغلق")
  const targetToks = propTokens(activePropName);
  if (targetToks.length === 0) return null;
  let bestProp: PropCardRecord | null = null;
  let bestScore = 0;

  for (const prop of propCards) {
    const cardToks = propTokens(prop.name);
    if (cardToks.length === 0) continue;
    const cardSet = new Set(cardToks);
    const hits = targetToks.filter((t) => cardSet.has(t)).length;
    const coverage = hits / targetToks.length;
    if (coverage >= 0.7 && hits >= Math.min(2, targetToks.length)) {
      const score = coverage * 100 + hits - Math.abs(cardToks.length - targetToks.length);
      if (score > bestScore) {
        bestScore = score;
        bestProp = prop;
      }
    }
  }

  return bestProp;
}

function findPanelCharacters(
  panel: PanelRecord,
  characters: CharacterRecord[],
): CharacterRecord[] {
  const ids = Array.isArray(panel.extra?.characterIds)
    ? panel.extra.characterIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
  if (ids.length === 0) return [];
  const wanted = new Set(ids);
  return characters.filter((c) => wanted.has(c.id));
}

function findMotionRule(
  motionRules: MotionRuleRecord[],
  shotType: string,
): MotionRuleRecord | null {
  const key = normalizeEntityKey(shotType);
  if (!key) return null;
  return (
    motionRules.find(
      (r) =>
        normalizeEntityKey(r.shotName) === key ||
        normalizeEntityKey(String(r.extra?.framingCode ?? "")) === key,
    ) ?? null
  );
}

function findPrimaryOutfit(
  outfits: OutfitRecord[],
  characterId: string,
): OutfitRecord | null {
  return outfits.find((o) => o.characterId === characterId) ?? null;
}

function pushSafeUniqueRef(target: string[], candidate: string | null | undefined, maxRefs: number): void {
  if (target.length >= maxRefs) return;
  if (!isPermanentCloudUrl(candidate)) return;
  const trimmed = (candidate as string).trim();
  if (!target.includes(trimmed)) {
    target.push(trimmed);
  }
}

/**
 * Deterministic, minimal, budget-capped image prompt compiler for Sifr Studio v2.
 * - Zero LLM calls, zero side effects.
 * - Pulls ONLY the entities directly referenced by the panel (no full-bible bloat!).
 * - Orders slots deterministically and emits a Phase 2 ContentHashCache key.
 * - Prioritizes permanent https:// references and keeps prompt within `maxChars`.
 */
export function compilePanelPrompt(
  snapshot: ProjectSnapshot,
  panel: PanelRecord,
  options: CompilePromptOptions = {},
): CompiledPromptResult {
  const maxChars = Math.max(240, Math.min(2400, options.maxChars ?? 1350));
  const maxRefs = Math.max(1, Math.min(8, options.maxRefs ?? 4));
  const promptVersion = options.promptVersion ?? 1;
  const styleLine = cleanFragment(
    options.styleLine ?? extractStyleLine(snapshot.project.metadata?.styleProfile),
  );
  const negativePrompt = extractNegativePrompt(snapshot.project.metadata?.styleProfile);

  const trimmedFields: string[] = [];
  const warnings: string[] = [];

  // Resolve ONLY directly referenced entities
  const env: (EnvironmentRecord & { subLandmarks: SubLandmarkRecord[] }) | null = panel.environmentId
    ? snapshot.environments.find((e) => e.id === panel.environmentId) ?? null
    : null;
  const sub: SubLandmarkRecord | null =
    env && panel.subLandmarkId
      ? env.subLandmarks.find((s) => s.id === panel.subLandmarkId) ?? null
      : null;
  const prop: PropCardRecord | null = !isEmptyPropName(panel.activePropName)
    ? findMatchingProp(snapshot.propCards, panel.activePropName)
    : null;
  const panelChars = findPanelCharacters(panel, snapshot.characters);
  const motionRule = findMotionRule(snapshot.motionRules, panel.shotType);

  // Build ordered slots (highest visual priority kept safest under budget)
  const shotParts = [
    cleanFragment(panel.shotType),
    motionRule ? toReadableText(motionRule.extra?.framingCode) : "",
    toReadableText(panel.extra?.cameraAngle),
  ].filter(Boolean);
  const shotSlot = shotParts.length > 0 ? `shot: ${shotParts.join(", ")}` : "";

  const settingParts = [
    env ? cleanFragment(env.englishDesc || env.name) : "",
    sub ? cleanFragment(sub.descriptionEn || sub.name) : "",
    toReadableText(panel.extra?.lighting ?? env?.lightingDefault ?? ""),
  ].filter(Boolean);
  const settingSlot = settingParts.length > 0 ? `setting: ${settingParts.join(", ")}` : "";

  const subjectParts = panelChars.slice(0, 3).map((ch) => {
    const outfit = findPrimaryOutfit(snapshot.outfits, ch.id);
    const visualFixed = formatVisualFixed(ch.extra?.visualFixed);
    const garment = toReadableText(ch.extra?.primaryGarment ?? outfit?.name ?? "");
    const desc = [cleanFragment(ch.canonicalName), visualFixed, garment].filter(Boolean).join(", ");
    return truncateClean(desc, 160);
  });
  if (panelChars.length > 3) {
    trimmedFields.push("characters_overflow");
    warnings.push(`تم الاقتصار على أول 3 شخصيات في البرومبت (إجمالي ${panelChars.length}).`);
  }
  const subjectSlot = subjectParts.length > 0 ? `subjects: ${subjectParts.join("; ")}` : "";

  const graspClean = cleanFragment(panel.graspType);
  const propLabel = !isEmptyPropName(panel.activePropName)
    ? prop
      ? cleanFragment(prop.canonicalDescEn || prop.name)
      : cleanFragment(panel.activePropName)
    : "";
  const propParts = [
    propLabel,
    propLabel && graspClean && graspClean !== "rest" ? `grasp=${graspClean}` : "",
  ].filter(Boolean);
  const propSlot = propParts.length > 0 ? `prop: ${propParts.join(", ")}` : "";

  const rawEnglishPrompt = cleanFragment(panel.englishVisualPrompt);
  const fallbackAction = cleanFragment(panel.action);
  if (rawEnglishPrompt && ARABIC_CHAR_RE.test(rawEnglishPrompt)) {
    warnings.push("يوجد نص عربي داخل englishVisualPrompt؛ يُفضّل ترجمته إلى الإنجليزية لثبات أفضل.");
  }
  const actionBody = rawEnglishPrompt || fallbackAction;
  const actionSlot = actionBody ? `action: ${actionBody}` : "";
  const barrierLockText = detectBarrierStateLock(
    [panel.englishVisualPrompt, panel.action, sub?.descriptionEn, sub?.name].filter(Boolean).join(" "),
  );
  const barrierSlot = barrierLockText ? `barrier: ${barrierLockText}` : "";
  const explicitLightDir = toReadableText(panel.extra?.lightVectorDirection ?? "");
  const lightContext = [
    explicitLightDir,
    toReadableText(panel.extra?.lighting ?? env?.lightingDefault ?? ""),
    toReadableText(panel.extra?.colorMood ?? ""),
    panel.action,
  ]
    .filter(Boolean)
    .join(" ");
  const lightVectorSlot = detectLightVectorLock(lightContext);
  const colorScriptSlot = detectColorScriptCue(
    [
      toReadableText(panel.extra?.colorScriptTone ?? ""),
      toReadableText(panel.extra?.colorMood ?? ""),
      toReadableText(panel.extra?.lighting ?? ""),
    ]
      .filter(Boolean)
      .join(" "),
  );

  const slots: Array<{ key: string; text: string; priority: number }> = [
    { key: "style", text: styleLine, priority: 10 },
    { key: "shot", text: shotSlot, priority: 8 },
    { key: "action", text: actionSlot, priority: 9 },
    { key: "barrier", text: barrierSlot, priority: 9 },
    { key: "prop", text: propSlot, priority: 9 },
    { key: "subject", text: subjectSlot, priority: 8 },
    { key: "setting", text: settingSlot, priority: 6 },
    { key: "light", text: lightVectorSlot, priority: 7 },
    { key: "color_script", text: colorScriptSlot, priority: 6 },
  ].filter((s) => Boolean(s.text));

  // Enforce maxChars budget by trimming lowest-priority slots first (never dropping prop/action completely)
  const render = (items: typeof slots): string => items.map((s) => s.text).join(" | ");
  let compiled = render(slots);
  if (compiled.length > maxChars) {
    const trimOrder = ["color_script", "setting", "light", "subject", "shot", "action", "style"];
    for (const key of trimOrder) {
      if (compiled.length <= maxChars) break;
      const slot = slots.find((s) => s.key === key);
      if (!slot) continue;
      const excess = compiled.length - maxChars;
      const targetLen = Math.max(40, slot.text.length - excess);
      if (targetLen < slot.text.length) {
        slot.text = truncateClean(slot.text, targetLen);
        if (!trimmedFields.includes(key)) trimmedFields.push(key);
        compiled = render(slots);
      }
    }
    if (compiled.length > maxChars) {
      compiled = truncateClean(compiled, maxChars);
      if (!trimmedFields.includes("total")) trimmedFields.push("total");
    }
    warnings.push(`تم اختصار البرومبت ليلتزم بسقف ${maxChars} حرفاً (${trimmedFields.join(", ")}).`);
  }

  // Minimal priority-ordered permanent https:// reference URLs
  const referenceUrls: string[] = [];
  pushSafeUniqueRef(referenceUrls, env?.referenceUrl, maxRefs);
  pushSafeUniqueRef(referenceUrls, sub?.referenceUrl, maxRefs);
  pushSafeUniqueRef(referenceUrls, prop?.heroImageUrl, maxRefs);
  for (const ch of panelChars) {
    pushSafeUniqueRef(referenceUrls, ch.portraitUrl, maxRefs);
  }

  const cacheKey = buildCacheKey({
    kind: "panel-image",
    model: options.model ?? "default-image-model",
    version: promptVersion,
    prompt: compiled,
    refs: referenceUrls,
    params: { negative: negativePrompt },
  });

  return {
    panelId: panel.id,
    prompt: compiled,
    negativePrompt,
    referenceUrls,
    cacheKey,
    estimatedTokens: estimateTokens(compiled) + estimateTokens(negativePrompt),
    trimmedFields,
    warnings,
  };
}
