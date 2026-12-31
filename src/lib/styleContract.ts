import type {
  CharacterEntry,
  GraspArchetype,
  StyleProfile,
  StudioProject,
} from "../types/studio";

export type ProjectGenreFamily =
  | "grounded-mystery"
  | "psychological-thriller"
  | "dark-fantasy"
  | "romance-drama"
  | "scifi-system"
  | "comedy-slice"
  | "historical-drama"
  | "general-manhwa";

export type EntitySemanticKind =
  | "handheld-prop"
  | "document-or-screen"
  | "architectural-landmark"
  | "lighting-or-weather"
  | "abstract-concept";

export interface ProjectStyleContract {
  family: ProjectGenreFamily;
  labelAr: string;
  allowsSupernatural: boolean;
  allowsPastelBubbles: boolean;
  allowsChibi: boolean;
  preferPortraitOrHybrid2x: boolean;
  positiveArtCueEn: string;
  lightingCueEn: string;
  negativeLeaksEn: string;
  forbiddenBubblePresets: string[];
  defaultStyleProfile: {
    lineworkAndTone: string;
    colorPaletteDesc: string;
    negativeGlobal: string;
  };
}

const NO_SUPERNATURAL_RE =
  /لا\s*(?:وجود\s*ل)?(?:أي\s*)?(?:ظواهر\s*خارقة|سحر|خوارق|شعوذة|قدرات\s*خارقة|أرواح)|بدون\s*سحر|واقعي\s*(?:بالكامل|تمامًا|تام)|قوانين\s*(?:الملاحظة\s*المادية|الفيزياء|الواقع)|no\s+magic|no\s+supernatural|grounded\s+realism|realistic\s+mystery/i;

const DARK_FANTASY_LEAK_RE =
  /\b(?:solo\s*leveling|orv|dark-?fantasy|blazing\s+amber-gold\s+lightning|soul-?lantern(?:\s+rim\s+highlights)?|obsidian\s+ruins|luminous\s+glowing\s+eyes|electric\s+amber\s+arcs|magic\s+sparks|spell\s+aura|molten\s+ember)\b/gi;

const ABSTRACT_OR_TITLE_RE =
  /الساعة\s*الصفرية|لعنة|ظاهرة|قضية|أسطورة|السر|المجهول|حادث[ةه]|صمت|تردد|خوف|ذعر|همسات|شائعات|اختفاء(?:ات)?|تحقيق|الماضي|المستقبل|المعنى|الفراغ|صوت\s*(?:احتكاك|رنين|خطوات)|رنين\s*معدني|احتكاك\s*معدني|zero\s*hour|curse|mystery|rumor|whisper|silence|tension/i;

const ARCHITECTURAL_LANDMARK_RE =
  /الساعة\s*المركزية|واجهة\s*الساعة|برج\s*الساعة|ساعة\s*(?:حائط|المحطة|الميدان|البرج)|عمود\s*(?:إنارة|انارة|حديدي|فولاذي|حجري)|أعمدة|سياج|بوابة\s*(?:حديدية|خارجية|رئيسية|رابعة)|البوابة\s*الرابعة|رصيف|بلاط\s*الرصيف|نفق|فوهة\s*نفق|موقف\s*سيارات|شارع|درج|سلم|سقف|جدار|نافذة|غرفة|قاعة|قوس|سكة\s*حديد|قضبان|سلاسل\s*(?:البوابة|صدئة)?|محطة|مبنى|ممر|أرشيف|خزانة|central\s*clock|station\s*clock|clock\s*tower|street\s*lamp|lamppost|iron\s*gate|rusted\s*gate|platform|tunnel|pillar|column|archway|building|roof|wall\s*clock|fence|parking\s*lot/i;

const LIGHTING_WEATHER_RE =
  /ضوء\s*(?:عمود|إنارة|انارة|الشمس|القمر|الشارع|خافت|أحمر|أزرق|برتقالي|سماوي)?|بقعة\s*ضوء|شعاع|إضاءة|اضاءة|ظلال?|ضباب|مطر|أمطار|عاصفة|برق|رعد|ريح|رياح|بخار|دخان|غبار|ظلام|عتمة|street\s*light|lamp\s*glow|fog|mist|rain|storm|shadow|steam|smoke|haze|darkness|lighting|moonlight/i;

const DOCUMENT_OR_SCREEN_RE =
  /هاتف|جوال|موبايل|شاشة|رسالة|إشعار|اشعار|خبر\s*عاجل|تعليقات|منشور|صحيفة|جريدة|مقال|وثيقة|ملف\s*(?:تحقيق|القضية|رسمي)?|تذكرة|مظروف|دفتر\s*ملاحظات|مذكرة|خريطة|مخطط|صورة|لوحة\s*تحكم|كاميرا\s*مراقبة|سجل|تقرير|smartphone|phone|screen|message|notification|news|article|newspaper|document|dossier|file|folder|ticket|envelope|notebook|map|blueprint|photo|cctv|monitor/i;

const HANDHELD_PROP_RE =
  /مصباح\s*يدوي|كشاف|ساعة\s*جيب|ساعة\s*يد|طباشير|قلم|مفتاح|مفاتيح|سكين|سيف|سلاح|مسدس|خنجر|عصا|حقيبة|كوب|كأس|فنجان|زجاجة|قارورة|فانوس|خاتم|قلادة|دبوس|عملة|نظارة|عدسة|مسجل|بطارية|بوصلة|منظار|مفك|مطرقة|ولاعة|منديل|وشاح|قفاز|flashlight|pocket\s*watch|wrist\s*watch|wristwatch|chalk|pen|pencil|key|knife|sword|weapon|gun|dagger|staff|bag|briefcase|cup|mug|bottle|lantern|ring|necklace|pin|coin|glasses|recorder|compass|lighter/i;

/**
 * Classifies any item/prop phrase into its physical semantic category so architectural
 * landmarks, ambient lighting, weather, and story titles never become handheld props.
 */
export function classifyEntitySemantics(text: string): EntitySemanticKind {
  const clean = (text || "").trim();
  if (!clean) return "abstract-concept";

  // Check explicit handheld compounds first (e.g., "مصباح يدوي" beats "ضوء عمود", "ساعة جيب" beats "ساعة مركزية")
  if (/(?:مصباح\s*يدوي|كشاف\s*يدوي|ساعة\s*(?:جيب|يد)|قطعة\s*طباشير|طباشير|قلم\b|مفاتيح|مفتاح|سكين|سيف|مسدس|فنجان|كوب|كأس|دفتر|تذكرة|مظروف|smartphone|phone|flashlight|pocket\s*watch|wristwatch|chalk)/i.test(clean)) {
    if (/(?:هاتف|جوال|موبايل|شاشة|خبر|تعليقات|منشور|تذكرة|مظروف|ملف|دفتر|وثيقة|جريدة|صحيفة|smartphone|phone|screen|ticket|envelope|folder|document|newspaper)/i.test(clean)) {
      return "document-or-screen";
    }
    return "handheld-prop";
  }

  // Explicit lighting phrases like "ضوء عمود إنارة" must classify as lighting-or-weather rather than architectural-landmark
  if (/^(?:ضوء|إضاءة|اضاءة|بقعة\s*ضوء|شعاع|وهج|ظلال?|ضباب|مطر|أمطار|بخار|دخان|عاصفة|lighting|lamp\s*glow|fog|mist|rain|steam|smoke)/i.test(clean)) {
    return "lighting-or-weather";
  }
  // Compound "X أو Y" where second part is lighting/landmark — if explicit architectural or ambient lighting, protect it
  if (ARCHITECTURAL_LANDMARK_RE.test(clean) && !HANDHELD_PROP_RE.test(clean)) {
    return "architectural-landmark";
  }
  if (LIGHTING_WEATHER_RE.test(clean) && !HANDHELD_PROP_RE.test(clean)) {
    return "lighting-or-weather";
  }
  if (DOCUMENT_OR_SCREEN_RE.test(clean)) {
    return "document-or-screen";
  }
  if (HANDHELD_PROP_RE.test(clean)) {
    return "handheld-prop";
  }
  if (ABSTRACT_OR_TITLE_RE.test(clean)) {
    return "abstract-concept";
  }
  return "abstract-concept";
}

/**
 * Returns true if the phrase should NOT become a PropCard or receive a hand grasp archetype.
 */
export function isNonHandheldEntity(text: string): boolean {
  const kind = classifyEntitySemantics(text);
  return kind === "architectural-landmark" || kind === "lighting-or-weather" || kind === "abstract-concept";
}

/**
 * Splits compound "X أو Y" / "X و Y" prop descriptions into the primary handheld subject only
 * when creating a prop reference card so unrelated items (like a clock + phone) are never fused.
 */
export function extractPrimaryPropSubject(text: string): string {
  const raw = (text || "").trim();
  if (!raw) return "";
  const orSplit = raw.split(/\s+(?:أو|or)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (orSplit.length > 1) {
    const handheld = orSplit.find((seg) => !isNonHandheldEntity(seg));
    if (handheld) return handheld;
  }
  return raw;
}

/**
 * Validates and guards a grasp archetype against entity semantics so characters never
 * try to "power-grip" a giant central station clock, streetlight glow, or abstract title.
 */
export function sanitizeGraspForEntity(
  rawGrasp: GraspArchetype | undefined,
  entityText: string,
): GraspArchetype | undefined {
  const clean = (entityText || "").trim();
  if (!clean) return undefined;
  const kind = classifyEntitySemantics(clean);
  if (kind === "architectural-landmark" || kind === "lighting-or-weather" || kind === "abstract-concept") {
    return undefined;
  }
  if (kind === "document-or-screen") {
    if (/(?:هاتف|جوال|موبايل|smartphone|phone|screen|tablet|جهاز)/i.test(clean)) {
      return "palm-cradle";
    }
    return "paper-edge";
  }
  if (/(?:ساعة\s*يد|wristwatch)/i.test(clean)) {
    return "rest";
  }
  if (/(?:ساعة\s*جيب|pocket\s*watch)/i.test(clean)) {
    return "palm-cradle";
  }
  if (/(?:طباشير|عملة|خاتم|دبوس|مفتاح\s*صغير|chalk|coin|ring|pin)/i.test(clean)) {
    return "pinch";
  }
  if (/(?:قلم|فرشاة|pen|pencil)/i.test(clean)) {
    return "pinch";
  }
  return rawGrasp || "power-grip";
}

/**
 * Detects whether a panel describes viewing/reading an illuminated phone/tablet/screen
 * so the image compiler explicitly keeps the screen facing forward rather than the camera back.
 */
export function isScreenFacingRequired(text: string): boolean {
  const t = (text || "").toLowerCase();
  if (!/هاتف|جوال|موبايل|شاشة|تابلت|جهاز|smartphone|phone|screen|tablet/.test(t)) return false;
  return /تعرض|يعرض|تظهر|يظهر|مضيئة|مضيء|خبر|رسالة|إشعار|اشعار|تعليقات|منشور|يقرأ|تقرأ|يتفحص|تتفحص|تتصفح|يتصفح|reading|displaying|glowing\s+screen|lit\s+screen|checking|showing|message|news|notification/.test(t);
}

/**
 * Strips accidental dark-fantasy / Solo Leveling / lightning leaks from a style string
 * when the active project contract forbids supernatural/fantasy motifs.
 */
export function sanitizeStyleTextForContract(
  rawText: string,
  contract: ProjectStyleContract,
): string {
  const text = (rawText || "").trim();
  if (!text) return "";
  if (contract.allowsSupernatural && contract.family === "dark-fantasy") return text;
  const cleaned = text
    .replace(DARK_FANTASY_LEAK_RE, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s*[,;]\s*[,;]+/g, ", ")
    .replace(/^\s*[,;.]+\s*|\s*[,;.]+\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned;
}

/**
 * Derives a single unified Genre & Style Contract from ANY StudioProject.
 * Drives style prompts, negative leak filters, bubble moods, prologue pacing, and sanitization.
 */
export function resolveProjectStyleContract(
  project?: Partial<
    Pick<
      StudioProject,
      "title" | "format" | "discovery" | "synopsis" | "styleProfile" | "narrativeToneMode" | "worldFacts" | "seasonArcs"
    >
  > | null,
): ProjectStyleContract {
  const worldRulesText = [
    ...(project?.worldFacts || []).map((f) => `${f.category} ${f.fact}`),
    ...(project?.seasonArcs || []).map((a) => a.scientificOrWorldRule || ""),
    project?.discovery?.worldTwist || "",
    project?.synopsis?.premise || "",
    project?.synopsis?.logline || "",
    project?.synopsis?.emotionalCore || "",
  ]
    .filter(Boolean)
    .join(" ");

  const explicitNoSupernatural = NO_SUPERNATURAL_RE.test(worldRulesText);

  const primaryGenreText = [
    project?.discovery?.primaryGenre,
    project?.discovery?.secondaryGenres,
    project?.discovery?.tone,
    project?.discovery?.primaryGenre ? "" : project?.format,
    project?.title,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let family: ProjectGenreFamily = "general-manhwa";

  if (project?.narrativeToneMode === "noir-investigation") {
    family = "grounded-mystery";
  } else if (project?.narrativeToneMode === "psychological-thriller") {
    family = "psychological-thriller";
  } else if (project?.narrativeToneMode === "dark-fantasy" && !explicitNoSupernatural) {
    family = "dark-fantasy";
  } else if (project?.narrativeToneMode === "scifi-system") {
    family = "scifi-system";
  } else if (project?.narrativeToneMode === "human-drama") {
    family = "romance-drama";
  } else if (/تحقيق|جريمة|بوليسي|نوير|نوار|محقق|غموض|اختفاء|mystery|detective|noir|crime|investigation/.test(primaryGenreText)) {
    family = "grounded-mystery";
  } else if (/رعب|تشويق\s*نفسي|كابوس|إثارة\s*نفسية|horror|psychological|thriller|suspense/.test(primaryGenreText)) {
    family = "psychological-thriller";
  } else if (/رومانسي|دراما\s*إنسان|عاطف|romance|rofan|melodrama/.test((project?.discovery?.primaryGenre || "").toLowerCase())) {
    family = "romance-drama";
  } else if (/كوميدي|ساخر|حياة\s*يومي|مدرسي|شريحة\s*من\s*الحياة|comedy|slice\s*of\s*life|romcom/.test(primaryGenreText)) {
    family = "comedy-slice";
  } else if (/خيال\s*علمي|نظام|سايبربانك|مستقبل|فضاء|sci-?fi|cyber|system/.test(primaryGenreText)) {
    family = "scifi-system";
  } else if (/رومانسي|دراما\s*إنسان|عاطف|romance|rofan|drama|melodrama/.test(primaryGenreText)) {
    family = "romance-drama";
  } else if (/تاريخي|ملحمي\s*تاريخي|عصر|historical|period/.test(primaryGenreText)) {
    family = "historical-drama";
  } else if (
    /فانتازيا|سحر|صياد|زنزانة|وحوش|تنين|أكشن\s*خارق|dark\s*fantasy|fantasy|hunter|dungeon|magic|shonen/.test(
      primaryGenreText,
    ) &&
    !explicitNoSupernatural
  ) {
    family = "dark-fantasy";
  }

  switch (family) {
    case "grounded-mystery":
      return {
        family,
        labelAr: "تحقيق واقعي ونوير سينمائي",
        allowsSupernatural: !explicitNoSupernatural && /سحر|خارق|magic|supernatural/i.test(primaryGenreText),
        allowsPastelBubbles: false,
        allowsChibi: false,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean crime-mystery webtoon art style, crisp clean black ink line-art, bold readable outlines, controlled flat 2-tone cel shading, grounded realistic everyday architecture and attire, natural cinematic shadows, mobile-first vertical composition",
        lightingCueEn:
          "grounded practical lighting from street lamps, window light, overcast sky, or interior bulbs with crisp moody shadow planes and zero magical glow",
        negativeLeaksEn:
          "magic sparks, fire aura, glowing eyes, floating embers, lightning arcs, supernatural energy, fantasy runes, soul lantern glow, pastel romance sparkles, bokeh petals, chibi, 3d render, photorealistic, watercolor, painterly oil texture, western comic crosshatching",
        forbiddenBubblePresets: ["dream-petal", "golden-sunburst"],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean crime-mystery webtoon style, crisp manhwa line-art, bold clean black outlines, controlled 2-tone cel shading, grounded realistic proportions and environments, expressive subtle faces",
          colorPaletteDesc:
            "muted rain-washed slate, deep navy shadows, warm practical amber streetlamp pools, natural fabric tones, understated realistic contrast",
          negativeGlobal:
            "magic sparks, fire aura, glowing supernatural eyes, lightning arcs, floating embers, pastel bokeh petals, 3d cgi render, photorealistic photo, watercolor, painterly oil smudges, western comic style, baked random text, gibberish letters, hangul watermark",
        },
      };

    case "psychological-thriller":
      return {
        family,
        labelAr: "تشويق وإثارة نفسية",
        allowsSupernatural: false,
        allowsPastelBubbles: false,
        allowsChibi: false,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean psychological thriller webtoon style, sharp tense black ink line-art, high-contrast controlled cel shading, claustrophobic framing, stark shadows, unsettled micro-expressions, mobile-first vertical composition",
        lightingCueEn:
          "harsh directional shadow play, dim practical interior fixtures, cool desaturated ambient fill, zero fantasy bloom",
        negativeLeaksEn:
          "magic sparks, glowing anime eyes, fire aura, lightning bolts, cheerful pastel palette, bokeh petals, chibi, 3d render, photorealistic, watercolor, painterly smudges",
        forbiddenBubblePresets: ["dream-petal", "golden-sunburst"],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean psychological thriller webtoon style, crisp tense ink line-art, stark two-tone cel shadows, claustrophobic cinematic framing, sharp micro-expressions",
          colorPaletteDesc:
            "desaturated charcoal, cold teal-slate shadows, stark bone-white highlights, restrained single-accent tension",
          negativeGlobal:
            "magic sparks, fire aura, glowing fantasy eyes, pastel romance colors, bokeh petals, chibi, 3d render, photorealistic, watercolor, baked text, hangul",
        },
      };

    case "romance-drama":
      return {
        family,
        labelAr: "دراما ورومانسية",
        allowsSupernatural: /فانتازيا|ملكي|سحر|rofan|fantasy/i.test(primaryGenreText) && !explicitNoSupernatural,
        allowsPastelBubbles: true,
        allowsChibi: true,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean drama-romance webtoon style, crisp delicate ink line-art, clean luminous 2-tone cel shading, expressive eyes, natural soft atmospheric lighting, sleek modern or period attire, mobile-first vertical composition",
        lightingCueEn:
          "soft natural daylight, golden hour window glow, or gentle evening interior warmth with clean cel-shaded shadow boundaries",
        negativeLeaksEn:
          "3d render, photorealistic, gruesome horror gore, excessive dark-fantasy lightning, rough western crosshatching, muddy oil painting",
        forbiddenBubblePresets: [],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean romance-drama webtoon style, crisp fine ink outlines, refined controlled cel shading, expressive nuanced faces, clean fabric folds",
          colorPaletteDesc:
            "balanced warm cream, muted sky slate, soft rose-gold sunlight accents, clean skin tones and airy shadows",
          negativeGlobal:
            "3d render, photorealistic, harsh horror gore, messy rough crosshatching, western comic style, gibberish text, hangul watermark",
        },
      };

    case "comedy-slice":
      return {
        family,
        labelAr: "كوميديا وحياة يومية",
        allowsSupernatural: false,
        allowsPastelBubbles: true,
        allowsChibi: true,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean slice-of-life comedy webtoon style, crisp expressive ink line-art, clean vibrant flat cel shading, lively body language, everyday modern settings, mobile-first vertical composition",
        lightingCueEn:
          "bright clean daylight or cozy everyday indoor lighting with clear crisp shadows and high readability",
        negativeLeaksEn:
          "dark-fantasy lightning, blood gore, horror gloom, 3d cgi render, photorealistic, painterly oil smudges, rough western crosshatching",
        forbiddenBubblePresets: ["noir-abyss", "ominous-spikes"],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean slice-of-life comedy webtoon style, clean bold ink outlines, vibrant flat cel shading, expressive comedic timing and clear silhouettes",
          colorPaletteDesc:
            "fresh daylight blues, warm café neutrals, clean saturated clothing accents, bright readable backgrounds",
          negativeGlobal:
            "dark-fantasy gloom, horror gore, lightning aura, 3d render, photorealistic, watercolor smudges, gibberish text, hangul",
        },
      };

    case "scifi-system":
      return {
        family,
        labelAr: "خيال علمي ونظام",
        allowsSupernatural: false,
        allowsPastelBubbles: false,
        allowsChibi: false,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean sci-fi webtoon style, razor-sharp technical ink line-art, clean 2-tone cel shading, sleek futuristic architecture and practical interfaces, crisp atmospheric depth, mobile-first vertical composition",
        lightingCueEn:
          "cool clean fluorescent, architectural LED strips, and crisp screen bounce light with hard shadow edges",
        negativeLeaksEn:
          "medieval fantasy runes, magic embers, bokeh petals, watercolor, 3d render, photorealistic, oil painting, western comic style",
        forbiddenBubblePresets: ["dream-petal", "golden-sunburst"],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean sci-fi webtoon style, crisp geometric ink line-art, controlled flat cel shading, sharp industrial and technological detail",
          colorPaletteDesc:
            "cool slate steel, clean off-white panels, crisp cyan/ice display accents, grounded matte architectural shadows",
          negativeGlobal:
            "medieval magic, bokeh petals, watercolor smudges, 3d cgi render, photorealistic, oil painting, gibberish letters, hangul",
        },
      };

    case "historical-drama":
      return {
        family,
        labelAr: "دراما تاريخية",
        allowsSupernatural: !explicitNoSupernatural && /سحر|أسطوري|خارق/i.test(primaryGenreText),
        allowsPastelBubbles: false,
        allowsChibi: false,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean historical webtoon style, crisp detailed ink line-art, controlled cel shading, period-accurate architecture and layered textiles, grounded atmospheric lighting, mobile-first vertical composition",
        lightingCueEn:
          "natural daylight, oil lamps, candles, or moonlit courtyards with crisp cel-shaded contrast",
        negativeLeaksEn:
          "modern smartphones, neon sci-fi HUD, anime lightning aura, bokeh petals, 3d render, photorealistic, watercolor, western comic style",
        forbiddenBubblePresets: ["electronic-hud"],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean historical webtoon style, crisp refined ink line-art, bold clear silhouettes, controlled flat cel shading with textured period garments",
          colorPaletteDesc:
            "earthy ochre, warm timber, muted crimson/indigo textiles, lantern amber and cool stone shadows",
          negativeGlobal:
            "modern technology, magic neon beams, 3d cgi render, photorealistic, blurry painterly texture, gibberish text, hangul",
        },
      };

    case "dark-fantasy":
      return {
        family,
        labelAr: "فانتازيا داكنة وأكشن",
        allowsSupernatural: true,
        allowsPastelBubbles: false,
        allowsChibi: false,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean dark-fantasy action webtoon style, sharp crisp black ink line-art, bold dynamic outlines, controlled vibrant 2-tone cel shading, dramatic cinematic contrast, mobile-first vertical composition",
        lightingCueEn:
          "dramatic directional rim lighting, atmospheric depth haze, and story-justified arcane or elemental glow",
        negativeLeaksEn:
          "3d cgi render, photorealistic, soft painterly oil texture, watercolor smudges, chibi unless requested, pastel romance bokeh, western comic style",
        forbiddenBubblePresets: ["dream-petal"],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean dark-fantasy webtoon style, sharp dynamic ink line-art, bold outlines, controlled vibrant 2-tone cel shading, dramatic cinematic lighting",
          colorPaletteDesc:
            "deep obsidian slate, midnight indigo shadows, crisp metallic silver, vivid story-justified accent energy",
          negativeGlobal:
            "3d render, photorealistic, soft airbrushed painterly oil, watercolor, pastel bokeh petals, western comic style, gibberish text, hangul",
        },
      };

    default:
      return {
        family: "general-manhwa",
        labelAr: "مانهوا كورية احترافية",
        allowsSupernatural: !explicitNoSupernatural,
        allowsPastelBubbles: false,
        allowsChibi: false,
        preferPortraitOrHybrid2x: true,
        positiveArtCueEn:
          "premium Korean webtoon style, crisp manhwa line-art, clean bold black ink outlines, controlled 2-tone cel shading, clear readable silhouettes, cinematic lighting, mobile-first vertical composition",
        lightingCueEn:
          "consistent cinematic directional lighting matching the scene's time of day, weather, and setting",
        negativeLeaksEn:
          "3d cgi render, photorealistic, semi-realistic digital painting, watercolor, soft painterly rendering, western comic style, gibberish text",
        forbiddenBubblePresets: [],
        defaultStyleProfile: {
          lineworkAndTone:
            "premium Korean webtoon style, crisp manhwa line-art, bold clean black ink outlines, controlled flat cel shading, expressive character designs",
          colorPaletteDesc:
            "cohesive story-driven palette with clean natural shadows, balanced saturation, and readable foreground/background separation",
          negativeGlobal:
            "3d render, photorealistic, semi-realistic oil painting, watercolor, western comic style, gibberish random text, hangul watermark",
        },
      };
  }
}

/**
 * Computes a clean, contract-aligned style profile without destroying user-authored
 * custom profiles; only replaces/cleans leaked template strings that violate the story contract.
 */
export function buildCleanStyleProfileForContract(
  existing: StyleProfile | undefined,
  contract: ProjectStyleContract,
): StyleProfile {
  const cleanedLinework = existing?.lineworkAndTone
    ? sanitizeStyleTextForContract(existing.lineworkAndTone, contract)
    : "";
  const cleanedPalette = existing?.colorPaletteDesc
    ? sanitizeStyleTextForContract(existing.colorPaletteDesc, contract)
    : "";
  const needsLineworkReplace =
    !cleanedLinework ||
    cleanedLinework.length < 24 ||
    (!contract.allowsSupernatural && /solo\s*leveling|orv|dark-?fantasy|glowing\s+eyes/i.test(existing?.lineworkAndTone || ""));
  const needsPaletteReplace =
    !cleanedPalette ||
    cleanedPalette.length < 18 ||
    (!contract.allowsSupernatural && /lightning|soul-?lantern|obsidian\s+ruins/i.test(existing?.colorPaletteDesc || ""));

  return {
    id:
      needsLineworkReplace || needsPaletteReplace
        ? `style-${contract.family}-v1`
        : existing?.id || `style-${contract.family}-v1`,
    name:
      needsLineworkReplace || needsPaletteReplace
        ? `مانهوا كورية — ${contract.labelAr}`
        : existing?.name || `مانهوا كورية — ${contract.labelAr}`,
    version: existing?.version || "v1.0",
    locked: existing?.locked ?? true,
    lineworkAndTone: needsLineworkReplace
      ? contract.defaultStyleProfile.lineworkAndTone
      : cleanedLinework,
    colorPaletteDesc: needsPaletteReplace
      ? contract.defaultStyleProfile.colorPaletteDesc
      : cleanedPalette,
    negativeGlobal: Array.from(
      new Set(
        [
          ...(existing?.negativeGlobal || "").split(",").map((s) => s.trim()),
          ...contract.defaultStyleProfile.negativeGlobal.split(",").map((s) => s.trim()),
        ].filter(Boolean),
      ),
    ).join(", "),
    advanced: existing?.advanced,
  };
}

const DISTINCT_MALE_HAIR_POOL = [
  "tousled jet-black short hair with uneven windswept front bangs",
  "angular silver-ash short hair swept cleanly back at the temples",
  "cropped wavy warm-auburn hair with textured side layers",
  "medium slate-gray hair with asymmetrical bangs covering one brow",
  "curly dark espresso hair with defined undercut at the nape",
  "neatly parted dark chestnut short hair with side-swept temple fringe",
  "spiky charcoal-black hair trimmed tight around the ears",
  "slicked-back deep bronze-brown hair with a single loose strand",
  "shaggy dark-olive-black medium hair reaching the collar",
  "clean short tapered ink-black fade with structured front crop",
  "textured dark walnut wavy hair parted sharply off-center",
  "straight collar-length ash-brown hair tucked behind one ear",
];

const DISTINCT_FEMALE_HAIR_POOL = [
  "long dark chestnut hair tied neatly in a low bun with loose temple strands",
  "shoulder-length straight jet-black hair tucked behind both ears",
  "soft wavy espresso hair gathered into a modest low ponytail",
  "sleek dark auburn bob hair framing the jawline neatly",
  "braided midnight-indigo hair draped over one shoulder",
  "softly layered warm-brown mid-back hair with light side bangs",
  "chin-length textured charcoal bob with crisp curved tips",
  "high sleek ponytail of dark mahogany hair with wispy side locks",
  "shoulder-grazing caramel-brown waves with center-parted curtain bangs",
  "low braided dark-espresso crown with neat loose forehead strands",
];

const DISTINCT_MALE_EYES_POOL = [
  "sharp narrowed amber-gold eyes, sculpted square jawline, straight high nose bridge, thick dark brows",
  "cool hooded steel-blue eyes, lean angular face, calm flat mouth line, straight brows",
  "intense deep crimson-brown eyes, broad determined chin, firm jaw, heavy brows",
  "tired sharp slate-gray eyes with subtle under-eye shadows, defined cheekbones, crisp brow ridge",
  "alert golden-olive eyes, rugged mature square jaw, faint laugh lines",
  "warm hazel-copper eyes behind thin wire-rim glasses, lean rectangular jaw, composed brow",
  "focused dark-umber eyes, slightly narrow chin, clean straight brows",
  "keen charcoal-blue eyes, sturdy jawline, defined brow arch",
];

const DISTINCT_FEMALE_EYES_POOL = [
  "expressive almond emerald-green eyes with defined upper lashes, softer oval jawline, neatly arched brows",
  "warm hazel-amber rounded eyes, delicate tapered chin, gentle cheekbones, graceful curved brows",
  "clear slate-blue eyes with crisp lashes, refined heart-shaped face, poised calm lips",
  "sharp dark-espresso almond eyes behind thin oval glasses, graceful narrow jaw, refined arched brows",
  "soft violet-gray expressive eyes, smooth rounded cheekbones, neat slender brows",
  "keen honey-brown eyes, balanced oval face, slender nose bridge, crisp upper lashes",
  "calm dark-teal almond eyes, delicate jawline, structured natural brows",
];

/**
 * Guarantees NO two human characters in the same project share an identical hairstyle
 * or conflicting duplicate glasses description unless the user manually locked that field.
 */
export function ensureDistinctCharacterVisuals(
  characters: CharacterEntry[],
): { characters: CharacterEntry[]; changedCount: number } {
  const usedHair = new Set<string>();
  const usedEyes = new Set<string>();
  let changedCount = 0;

  // First pass: preserve locked characters and lead characters first
  const next = characters.map((c) => ({ ...c, visualFixed: { ...c.visualFixed } }));
  const order = next
    .map((c, idx) => ({ c, idx }))
    .sort((a, b) => {
      const aLead = /بطل|رئيسي|lead|protagonist/i.test(a.c.role || "") ? 0 : 1;
      const bLead = /بطل|رئيسي|lead|protagonist/i.test(b.c.role || "") ? 0 : 1;
      return aLead - bLead || a.idx - b.idx;
    });

  for (const { c } of order) {
    if (c.entityType && c.entityType !== "human") continue;
    const locked = new Set(c.lockedFields || []);
    const isFemale =
      c.gender === "female" ||
      /أمينة|صحفية|فتاة|امرأة|أخت|أم|بنت|زوجة|ندى|ليلى|سارة|مريم|نور|ريم|هبة|آية|زينب|ياسمين|منى|فاطمة|دينا|رنا|ميرا|جنى|لين|لينا/i.test(
        `${c.canonicalName} ${c.role}`,
      );
    const hairPool = isFemale ? DISTINCT_FEMALE_HAIR_POOL : DISTINCT_MALE_HAIR_POOL;
    const eyePool = isFemale ? DISTINCT_FEMALE_EYES_POOL : DISTINCT_MALE_EYES_POOL;

    const currentHair = (c.visualFixed?.hair || "").trim();
    const hairKey = currentHair.toLowerCase();
    const genderMismatchHair =
      isFemale && /medium slate-gray hair with asymmetrical bangs|spiky charcoal-black|undercut/i.test(currentHair);

    if ((!hairKey || usedHair.has(hairKey) || genderMismatchHair) && !locked.has("hair")) {
      const freshHair = hairPool.find((h) => !usedHair.has(h.toLowerCase()));
      if (freshHair) {
        c.visualFixed.hair = freshHair;
        changedCount += 1;
      }
    }
    if (c.visualFixed?.hair?.trim()) {
      usedHair.add(c.visualFixed.hair.trim().toLowerCase());
    }

    const currentEyes = (c.visualFixed?.faceAndEyes || "").trim();
    const eyeKey = currentEyes.toLowerCase();
    if ((!eyeKey || usedEyes.has(eyeKey)) && !locked.has("faceAndEyes")) {
      // Never put glasses accidentally on a lead who doesn't already wear them
      const hasGlassesAlready = /glass|نظار/i.test(currentEyes);
      const freshEye =
        eyePool.find(
          (e) =>
            !usedEyes.has(e.toLowerCase()) &&
            (hasGlassesAlready ? true : !/glasses/i.test(e)),
        ) || eyePool.find((e) => !usedEyes.has(e.toLowerCase()));
      if (freshEye) {
        c.visualFixed.faceAndEyes = freshEye;
        changedCount += 1;
      }
    }
    if (c.visualFixed?.faceAndEyes?.trim()) {
      usedEyes.add(c.visualFixed.faceAndEyes.trim().toLowerCase());
    }
  }

  return { characters: next, changedCount };
}

/**
 * Formats a concise, crystal-clear Reference Priority & Conditional Previous-Panel block
 * adapted from professional interactive manhwa director standards.
 */
export function buildReferencePriorityBlock(options: {
  hasArtStyleRef: boolean;
  hasCharacterRefs: boolean;
  hasExpressionRefs: boolean;
  hasLocationRef: boolean;
  hasPropRef: boolean;
  hasPreviousPanelRef: boolean;
  previousPanelOrder?: number;
}): string {
  const lines: string[] = [
    "REFERENCE_PRIORITY: Approved reference images > Character Anchor Prompt > Written scene description > Creative interpretation. Never redesign approved faces, hairstyles, outfits, glasses/no-glasses, or architecture.",
  ];
  const order: string[] = [];
  if (options.hasArtStyleRef) order.push("Art Style Reference (line-art, cel-shading, color language)");
  if (options.hasCharacterRefs) order.push("Character Reference Sheet(s) (exact identity, hair, eyes, glasses status, outfit)");
  if (options.hasExpressionRefs) order.push("Character Expression Sheet (match exact facial emotion mechanics while keeping identity locked)");
  if (options.hasLocationRef) order.push("Approved Location Reference (architecture, layout, materials, landmarks)");
  if (options.hasPropRef) order.push("Approved Handheld Prop/Document Reference (exact shape and scale)");
  if (options.hasPreviousPanelRef) {
    order.push(
      `Previous Panel${options.previousPanelOrder ? ` #${options.previousPanelOrder}` : ""} Continuity Reference (CONTINUITY ONLY: preserve clothing state, wet/dry condition, props, dirt, lighting, and environment state — DO NOT copy camera angle, pose, or exact framing)`,
    );
  }
  if (order.length > 0) {
    lines.push(`ATTACHED_REFS_ORDER: ${order.map((item, i) => `(${i + 1}) ${item}`).join(" | ")}.`);
  }
  return lines.join(" ");
}

/**
 * Universally cleans ANY StudioProject (legacy or new) against its derived genre/style contract
 * without overwriting user-uploaded images, pinned references, or locked character fields.
 */
export function sanitizeProjectWithStyleContract(project: StudioProject): {
  project: StudioProject;
  cleanedStyle: boolean;
  fixedCharacters: number;
  removedBogusProps: number;
  fixedPropGrasps: number;
  cleanedEnvironments: number;
} {
  const contract = resolveProjectStyleContract(project);
  const nextStyle = buildCleanStyleProfileForContract(project.styleProfile, contract);
  const cleanedStyle =
    nextStyle.lineworkAndTone !== project.styleProfile?.lineworkAndTone ||
    nextStyle.colorPaletteDesc !== project.styleProfile?.colorPaletteDesc;

  const distinctRes = ensureDistinctCharacterVisuals(project.characters || []);

  let removedBogusProps = 0;
  let fixedPropGrasps = 0;
  const nextPropCards = (project.propCards || []).flatMap((pr) => {
    const label = (pr.name || "").trim();
    const keepUserPinned = Boolean(pr.pinnedRef);
    if (!keepUserPinned && isNonHandheldEntity(label)) {
      removedBogusProps += 1;
      return [];
    }
    const guarded = sanitizeGraspForEntity(pr.defaultGrasp, `${label} ${pr.canonicalDescAr || ""}`);
    if (!keepUserPinned && !guarded) {
      removedBogusProps += 1;
      return [];
    }
    if (guarded && guarded !== pr.defaultGrasp) {
      fixedPropGrasps += 1;
      return [{ ...pr, defaultGrasp: guarded }];
    }
    return [pr];
  });

  const validPropIds = new Set(nextPropCards.map((p) => p.id));

  let cleanedEnvironments = 0;
  const projectMentionsSteam = /بخار|غلاية|مصنع|بركان|قاطرة\s*بخار|steam\s*engine|boiler|volcano|factory/i.test(
    `${project.title || ""} ${project.synopsis?.premise || ""} ${(project.worldFacts || []).map((f) => f.fact).join(" ")}`,
  );
  const nextEnvironments = (project.environments || []).map((env) => {
    const rawDesc = env.englishDesc || "";
    if (!rawDesc) return env;
    const envMentionsSteam = /بخار|غلاية|steam|boiler/i.test(`${env.name} ${env.landmarks || ""} ${env.weatherAndTime || ""}`);
    if (/dramatic\s+atmospheric\s+steam\s+bursts/i.test(rawDesc) && !projectMentionsSteam && !envMentionsSteam) {
      cleanedEnvironments += 1;
      return {
        ...env,
        englishDesc: rawDesc
          .replace(/,?\s*dramatic\s+atmospheric\s+steam\s+bursts/gi, "")
          .replace(/\s{2,}/g, " ")
          .trim(),
      };
    }
    return env;
  });

  const nextChapters = (project.chapters || []).map((ch) => ({
    ...ch,
    panels: (ch.panels || []).map((pan) => {
      if (pan.activePropId && !validPropIds.has(pan.activePropId)) {
        return { ...pan, activePropId: undefined, graspType: undefined };
      }
      if (pan.graspType && (pan.handAndPropAction || pan.action)) {
        const guarded = sanitizeGraspForEntity(pan.graspType, pan.handAndPropAction || "");
        if (pan.handAndPropAction && guarded !== pan.graspType) {
          return { ...pan, graspType: guarded };
        }
      }
      return pan;
    }),
  }));

  return {
    project: {
      ...project,
      styleProfile: nextStyle,
      characters: distinctRes.characters,
      propCards: nextPropCards,
      environments: nextEnvironments,
      chapters: nextChapters,
    },
    cleanedStyle,
    fixedCharacters: distinctRes.changedCount,
    removedBogusProps,
    fixedPropGrasps,
    cleanedEnvironments,
  };
}

export type SpatialScope = "exterior" | "interior" | "transition" | "unknown";

const EXPLICIT_EXTERIOR_RE =
  /خارجي|خارجية|خارج\s+(?:المبنى|المحطة|المقهى|المنزل|الشقة|الغرفة)|ممر\s*خارجي|شارع|زقاق|جادة|ساحة|ميدان|موقف\s*(?:سيارات)?|رصيف\s*(?:الشارع|خارجي)?|حديقة|غابة|صحراء|سطح(?:\s+المبنى|\s+البرج|\s+العمارة)?|بوابة\s*(?:خارجية|حديدية|رئيسية|الشارع)|سياج|فناء|شرفة|جسر|طريق|exterior|outdoor|outside|street|alley|plaza|square|parking|courtyard|rooftop|bridge|sidewalk|garden|forest|desert|balcony/i;

const EXPLICIT_INTERIOR_RE =
  /داخلي|داخلية|داخل\s+(?:المبنى|المحطة|المقهى|المنزل|الشقة|المكتب|القاعة)|غرفة|مكتب|قاعة|ردهة|بهو|صالة|مطبخ|حمام|قبو|سرداب|مخزن|مستودع|مختبر|فصل\s*دراسي|مكتبة|أرشيف|متجر|دكان|شقة|منزل|interior|indoor|inside|room|office|hall|lobby|kitchen|basement|warehouse|lab|laboratory|classroom|library|archive|shop|apartment/i;

const VENUE_ARCHETYPE_PATTERNS: Array<{ key: string; labelAr: string; re: RegExp }> = [
  { key: "alley-corridor", labelAr: "ممر خارجي", re: /ممر\s*خارجي|exterior\s*(?:corridor|passage|walkway)|outdoor\s*(?:corridor|walkway)/i },
  { key: "parking", labelAr: "موقف سيارات", re: /موقف\s*سيارات|ساحة\s*انتظار|parking\s*lot|garage/i },
  { key: "rooftop", labelAr: "سطح", re: /سطح\s*(?:المبنى|البرج|العمارة)?|rooftop/i },
  { key: "cafe", labelAr: "مقهى", re: /مقهى|كافيه|caf[eé]|coffee\s*shop/i },
  { key: "hospital", labelAr: "مستشفى", re: /مستشفى|عيادة|hospital|clinic/i },
  { key: "school", labelAr: "مدرسة", re: /مدرسة|جامعة|كلية|school|university|campus/i },
  { key: "market", labelAr: "سوق", re: /سوق|مول|مركز\s*تجاري|market|bazaar|mall/i },
  { key: "harbor", labelAr: "مرفأ", re: /مرفأ|ميناء|harbor|port|dock|pier/i },
  { key: "office-hq", labelAr: "مقر رسمي", re: /مقر\s*التحقيق|مخفر|قسم\s*شرطة|police\s*station|precinct|headquarters/i },
  { key: "park", labelAr: "حديقة", re: /حديقة|متنزه|park|garden/i },
  { key: "street", labelAr: "شارع", re: /شارع|زقاق|جادة|street|alley|avenue/i },
  { key: "home", labelAr: "سكن", re: /شقة|منزل|بيت|قصر|apartment|house|home|mansion/i },
  { key: "station", labelAr: "محطة", re: /محطة|station|terminal|metro/i },
];

const LOCAL_DETAIL_ONLY_RE =
  /^(?:لوحة|طاولة|منضدة|كاونتر|مقعد|كرسي|نافذة|شباك|باب|عمود|لافتة|ملصق|رف|خزانة|ساعة\s*حائط|واجهة\s*الساعة|شاشة|جهاز|آلة|حوض|أريكة|سرير|مدفأة|مصباح|ركن|زاوية|جدار|حائط|درج|سلم|plaque|board|table|counter|bench|chair|window|door|pillar|sign|poster|shelf|cabinet|clock\s*dial|desk|sofa|bed|lamp|corner)/i;

function stripOverlookingClause(text: string): string {
  return (text || "")
    .replace(/\s*(?:تطل|يطل|المطلة|المطل|تفتح|المفتوحة|بجانب\s+نافذة\s+تطل|overlooking)\s+(?:على\s+)?[^،,.()]*$/i, "")
    .trim();
}

/**
 * Classifies a location or landmark phrase as exterior, interior, transition, or unknown.
 */
export function classifySpatialScope(text: string): SpatialScope {
  const clean = stripOverlookingClause(text);
  if (!clean) return "unknown";
  const hasExt = EXPLICIT_EXTERIOR_RE.test(clean);
  const hasInt = EXPLICIT_INTERIOR_RE.test(clean);
  if (hasExt && hasInt) return "transition";
  if (hasExt) return "exterior";
  if (hasInt) return "interior";
  return "unknown";
}

function matchedVenueKeys(text: string): Array<{ key: string; labelAr: string }> {
  const clean = stripOverlookingClause(text);
  if (!clean) return [];
  return VENUE_ARCHETYPE_PATTERNS.filter((v) => v.re.test(clean)).map(({ key, labelAr }) => ({
    key,
    labelAr,
  }));
}

/**
 * Deterministically decides whether a candidate sub-landmark should be promoted to its own
 * standalone EnvironmentEntry (e.g., indoor↔outdoor boundary or distinct standalone venue).
 */
export function shouldPromoteSubLandmarkToLocation(
  parentEnvName: string,
  candidateName: string,
  candidateDesc?: string,
): { shouldPromote: boolean; reasonAr: string } {
  const parentClean = (parentEnvName || "").trim();
  const candHead = stripOverlookingClause(candidateName);
  const candCombined = `${candHead} ${stripOverlookingClause(candidateDesc || "")}`.trim();
  if (!candHead) return { shouldPromote: false, reasonAr: "" };

  const parentScope = classifySpatialScope(parentClean);
  const candHeadScope = classifySpatialScope(candHead);
  const candScope = candHeadScope !== "unknown" ? candHeadScope : classifySpatialScope(candCombined);

  const isLocalFixture = LOCAL_DETAIL_ONLY_RE.test(candHead);
  const hasExplicitBoundaryWord =
    /خارجي|خارجية|داخلي|داخلية|exterior|outdoor|interior|indoor/i.test(candHead);

  // 1) Explicit interior <-> exterior disagreement always promotes (unless it's just a fixture without an explicit boundary label)
  if (
    ((parentScope === "interior" && candScope === "exterior") ||
      (parentScope === "exterior" && candScope === "interior")) &&
    (!isLocalFixture || hasExplicitBoundaryWord)
  ) {
    return {
      shouldPromote: true,
      reasonAr:
        candScope === "exterior"
          ? "معلم خارجي منفصل عن الموقع الداخلي"
          : "موقع داخلي منفصل عن الموقع الخارجي",
    };
  }

  // 2) Exterior corridor/parking/rooftop attached to an ambiguous/station/room parent promotes
  const parentVenues = new Set(matchedVenueKeys(parentClean).map((v) => v.key));
  const candHeadVenues = matchedVenueKeys(candHead);
  const strongExteriorVenue = candHeadVenues.find((v) =>
    v.key === "alley-corridor" || v.key === "parking" || v.key === "rooftop" || v.key === "street",
  );
  if (
    strongExteriorVenue &&
    !parentVenues.has(strongExteriorVenue.key) &&
    parentScope !== "exterior" &&
    (!isLocalFixture || hasExplicitBoundaryWord)
  ) {
    return {
      shouldPromote: true,
      reasonAr: `نطاق خارجي مستقل (${strongExteriorVenue.labelAr}) يختلف عن الموقع الأب`,
    };
  }

  // 3) Distinct standalone venue type different from parent (e.g. café inside a room)
  if (!isLocalFixture && candHeadVenues.length > 0) {
    const distinctVenue = candHeadVenues.find(
      (v) =>
        !parentVenues.has(v.key) &&
        // Avoid falsely treating a modifier like "مقهى المحطة" inside "محطة" if the parent itself IS that modifier
        !(v.key === "station" && /محطة/.test(candHead) && parentVenues.size > 0 && /محطة/.test(parentClean)),
    );
    if (distinctVenue) {
      return {
        shouldPromote: true,
        reasonAr: `موقع مستقل من نوع مختلف (${distinctVenue.labelAr})`,
      };
    }
  }

  return { shouldPromote: false, reasonAr: "" };
}
