import { translateArabicVisualCues } from "./motionLibrary";

const ARABIC_SCRIPT_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

export function containsArabicScript(text?: string | null): boolean {
  if (!text) return false;
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

/**
 * Converts mixed Arabic/English visual descriptions into pure clean English
 * before sending any positive prompt to Flux Klein, Gemini Image, or SDXL.
 */
export function toPureEnglishVisualText(
  raw?: string | null,
  fallbackEn = "",
): string {
  const input = String(raw || "").trim();
  if (!input) return fallbackEn;

  let working = input;
  if (containsArabicScript(working)) {
    const translated = translateArabicVisualCues(working);
    const asciiDirect = working
      .replace(ARABIC_SCRIPT_RX, " ")
      .replace(/[،؛؟ـ·•|]+/g, ", ")
      .replace(/\(\s*[-:,.;·•]*\s*\)/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();

    const parts: string[] = [];
    if (translated && /[a-zA-Z]{3,}/.test(translated)) {
      parts.push(translated);
    }
    if (asciiDirect && /[a-zA-Z]{3,}/.test(asciiDirect)) {
      for (const seg of asciiDirect.split(/[,;|]+/)) {
        const s = seg.trim();
        if (
          s.length >= 3 &&
          /[a-zA-Z]{3,}/.test(s) &&
          !parts.some((p) => p.toLowerCase().includes(s.toLowerCase()))
        ) {
          parts.push(s);
        }
      }
    }
    working = parts.join(", ");
  }

  const cleaned = working
    .replace(ARABIC_SCRIPT_RX, " ")
    .replace(/[،؛؟ـ«»""]/g, " ")
    .replace(/\(\s*[-:,.;·•]*\s*\)/g, " ")
    .replace(/(?:^|\s)[-,.;:|/]+(?=\s|$)/g, " ")
    .replace(/,\s*,+/g, ", ")
    .replace(/\.\s*\.+/g, ".")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.;:|-]+|[\s,.;:|-]+$/g, "")
    .trim();

  if (!cleaned || !/[a-zA-Z]{3,}/.test(cleaned)) {
    return fallbackEn;
  }
  return cleaned;
}

const ARABIC_CHAR_TRANSLIT: Record<string, string> = {
  أ: "A",
  إ: "I",
  آ: "A",
  ا: "a",
  ب: "b",
  ت: "t",
  ث: "th",
  ج: "j",
  ح: "h",
  خ: "kh",
  د: "d",
  ذ: "dh",
  ر: "r",
  ز: "z",
  س: "s",
  ش: "sh",
  ص: "s",
  ض: "d",
  ط: "t",
  ظ: "z",
  ع: "a",
  غ: "gh",
  ف: "f",
  ق: "q",
  ك: "k",
  ل: "l",
  م: "m",
  ن: "n",
  ه: "h",
  ة: "a",
  و: "w",
  ي: "y",
  ى: "a",
  ئ: "y",
  ؤ: "w",
  ء: "",
};

const KNOWN_ARABIC_NAMES: Record<string, string> = {
  طارق: "Tariq",
  خالد: "Khaled",
  ليلى: "Layla",
  كريم: "Karim",
  راشد: "Rashid",
  فارس: "Faris",
  سارة: "Sara",
  نور: "Noor",
  عمر: "Omar",
  يوسف: "Youssef",
  آدم: "Adam",
  زين: "Zain",
  مريم: "Mariam",
  ندى: "Nada",
  أزور: "Azur",
};

/**
 * Transliterates an Arabic proper name into clean ASCII/Latin characters
 * so English-only vision/diffusion encoders (Flux Klein, SDXL, Gemini) stay 100% ASCII.
 */
export function transliterateArabicNameToLatin(raw?: string | null): string {
  const input = String(raw || "").trim();
  if (!input) return "";
  if (!containsArabicScript(input)) return input;

  return input
    .split(/\s+/)
    .map((word) => {
      const stripped = word.replace(/[\u064B-\u065F\u0670ـ]/g, "");
      if (!containsArabicScript(stripped)) return stripped;
      if (KNOWN_ARABIC_NAMES[stripped]) return KNOWN_ARABIC_NAMES[stripped];
      let out = "";
      for (const ch of stripped) {
        if (ch in ARABIC_CHAR_TRANSLIT) {
          out += ARABIC_CHAR_TRANSLIT[ch];
        } else if (/[a-zA-Z0-9_-]/.test(ch)) {
          out += ch;
        }
      }
      if (!out) return "";
      return out.charAt(0).toUpperCase() + out.slice(1);
    })
    .filter(Boolean)
    .join(" ");
}

/**
 * Resolves the cleanest English text given an optional English field and an Arabic fallback.
 */
export function resolveCleanEnglishField(
  englishCandidate?: string | null,
  arabicOrMixedFallback?: string | null,
  defaultEn = "",
): string {
  const cleanPrimary = toPureEnglishVisualText(englishCandidate, "");
  if (cleanPrimary && /[a-zA-Z]{3,}/.test(cleanPrimary)) {
    return cleanPrimary;
  }
  const cleanFallback = toPureEnglishVisualText(arabicOrMixedFallback, "");
  if (cleanFallback && /[a-zA-Z]{3,}/.test(cleanFallback)) {
    return cleanFallback;
  }
  return defaultEn;
}

/**
 * Final positive-prompt guard: translates any Arabic visual phrases inline,
 * transliterates remaining Arabic proper names (like Blocking names), and
 * guarantees zero Unicode Arabic script remains in the output.
 */
export function sanitizePositivePromptToPureEnglish(raw?: string | null): string {
  const input = String(raw || "").trim();
  if (!input) return "";
  if (!containsArabicScript(input)) {
    return input.replace(/\s{2,}/g, " ").trim();
  }

  // First replace known visual cues segment-by-segment in Arabic spans
  const withTranslatedSpans = input.replace(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g,
    (span) => {
      const translated = translateArabicVisualCues(span);
      if (translated && /[a-zA-Z]{3,}/.test(translated)) {
        return translated;
      }
      const translit = transliterateArabicNameToLatin(span);
      return translit || " ";
    },
  );

  return withTranslatedSpans
    .replace(ARABIC_SCRIPT_RX, " ")
    .replace(/[،؛؟ـ«»]/g, ", ")
    .replace(/\(\s*[-:,.;·•]*\s*\)/g, " ")
    .replace(/,\s*,+/g, ", ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
