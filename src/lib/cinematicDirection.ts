import type {
  ChapterScenePlan,
  EnvironmentEntry,
  StoryboardPanel,
} from "../types/studio";
import type { ProjectGenreFamily, ProjectStyleContract } from "./styleContract";

export type CinematicFramingKind =
  | "prop_closeup"
  | "reverse"
  | "depth"
  | "establishing"
  | "dialogue_medium";

export interface DynamicCinematicDirective {
  family: ProjectGenreFamily;
  framingKind: CinematicFramingKind;
  labelAr: string;
  framingCueEn: string;
  atmosphereCueEn: string;
  colorContrastCueEn: string;
  styleAnchorCueEn: string;
  precisionCueEn: string;
  compactDirectiveEn: string;
  directiveEn: string;
}

export interface CinematicDirectionInput {
  styleContract: ProjectStyleContract;
  panel: Pick<
    StoryboardPanel,
    | "shotType"
    | "cameraAngle"
    | "blockingAxis"
    | "environmentAngle"
    | "lighting"
    | "colorMood"
    | "action"
    | "handAndPropAction"
    | "englishVisualPrompt"
    | "activePropId"
    | "orderIndex"
  >;
  env?: Partial<
    Pick<
      EnvironmentEntry,
      | "name"
      | "landmarks"
      | "englishLandmarks"
      | "englishDesc"
      | "lightingDefault"
      | "weatherAndTime"
      | "materialsAndPalette"
    >
  > | null;
  scene?: Partial<
    Pick<
      ChapterScenePlan,
      "timeOfDay" | "colorScript" | "lightVector" | "locationName"
    >
  > | null;
  prevPanel?: Partial<
    Pick<
      StoryboardPanel,
      | "shotType"
      | "cameraAngle"
      | "blockingAxis"
      | "environmentAngle"
      | "action"
      | "handAndPropAction"
      | "englishVisualPrompt"
      | "activePropId"
    >
  > | null;
  hasArtStyleRef?: boolean;
  resolvedEnvAngle?: "establishing" | "reverse" | "depth";
}

interface GenrePaletteRule {
  labelAr: string;
  finishEn: string;
  precisionFinishEn: string;
  defaultContrastEn: string;
  interiorWarmContrastEn: string;
  daytimeContrastEn: string;
  defaultAtmosphereEn: string;
  wetFloorAtmosphereEn: string;
  dryInteriorAtmosphereEn: string;
}

const GENRE_RULES: Record<ProjectGenreFamily, GenrePaletteRule> = {
  "grounded-mystery": {
    labelAr: "نوار ضبابي · تباين دافئ/بارد",
    finishEn:
      "tapered black ink contours (stronger foreground silhouettes, hairline interior details), crisp 2-tone cel shading with grounded noir chiaroscuro",
    precisionFinishEn: "noir 2-tone cel shading, tapered ink contours",
    defaultContrastEn:
      "cool slate-blue shadows carved by motivated practical light pools (overhead bulbs, distant exit glow, or doorway spill)",
    interiorWarmContrastEn:
      "sharp warm-vs-cool practical split (amber desk/wall lamp carving warm tones across props and faces against cold night-blue window shadows)",
    daytimeContrastEn:
      "overcast muted steel-grey ambient key balanced by deep architectural shadow troughs and crisp silhouette separation",
    defaultAtmosphereEn:
      "subtle drifting low haze and layered atmospheric perspective separating foreground silhouettes from receding architecture",
    wetFloorAtmosphereEn:
      "soft drifting ground mist and glossy wet stone/concrete floor puddles catching overhead light streaks and structural reflections",
    dryInteriorAtmosphereEn:
      "still moody air, fine plaster/wall texture grain, and clean falloff shadows along walls and corners",
  },
  "psychological-thriller": {
    labelAr: "توتر نفسي · فراغ وظلال حادة",
    finishEn:
      "razor crisp ink contours, stark flat cel planes, crushed peripheral vignette shadow framing, minimalist tense negative space",
    precisionFinishEn: "stark flat cel planes, razor crisp ink contours",
    defaultContrastEn:
      "desaturated cold slate ambient interrupted by one restrained focal accent light carving hard angular shadows",
    interiorWarmContrastEn:
      "harsh single-source interior practical bulb casting elongated shadows across cracked walls and tense negative space",
    daytimeContrastEn:
      "bleached stark overcast daylight flattening open zones against sharp unyielding doorway and pillar shadows",
    defaultAtmosphereEn:
      "claustrophobic air stillness with subtle shadow falloff pulling focus onto isolated gaze and posture",
    wetFloorAtmosphereEn:
      "thin cold rain sheen along glass and dark pavement reflecting distorted overhead street fixtures",
    dryInteriorAtmosphereEn:
      "stark silent interior depth with hard shadow edges isolating the subject inside rigid architectural lines",
  },
  "dark-fantasy": {
    labelAr: "فانتازيا مظلمة · تباين حواف درامي",
    finishEn:
      "dynamic variable-weight black ink contours, sharp 2-tone cel shadows with crisp rim-lit character silhouettes and bold foreground blacks",
    precisionFinishEn: "high-contrast 2-tone cel shadows, dynamic rim-lit contours",
    defaultContrastEn:
      "deep indigo-charcoal shadows cut by high-contrast dramatic rim lighting and motivated warm-vs-cool horizon separation",
    interiorWarmContrastEn:
      "warm hearth, torch, or lantern bounce carving amber highlights across armor and stone against deep cold cavern/hall shadows",
    daytimeContrastEn:
      "high-contrast stormy overcast skylight throwing dramatic silhouette shadows across monumental scale terrain",
    defaultAtmosphereEn:
      "layered atmospheric depth haze and drifting ash or dust motes framing towering vertical scale",
    wetFloorAtmosphereEn:
      "mist-slicked stone floor planes catching crisp rim reflections and deep arched corridor shadows",
    dryInteriorAtmosphereEn:
      "dramatic soaring ceiling shadow falloff with crisp dust-lit diagonal shafts framing action beats",
  },
  "romance-drama": {
    labelAr: "دراما عاطفية · ضوء ذهبي ناعم",
    finishEn:
      "delicate clean tapered ink linework, luminous flat 2-tone cel skin shading, breathable upper-frame negative space",
    precisionFinishEn: "luminous 2-tone cel shading, delicate tapered ink linework",
    defaultContrastEn:
      "soft golden-hour backlight or luminous window glow gently separating warm character edges from calm cool-pastel backgrounds",
    interiorWarmContrastEn:
      "warm café or window sunlight pouring softly across tabletops and hair edges against airy cool-tinted room shadows",
    daytimeContrastEn:
      "bright crisp afternoon sunlight filtered through curtains or foliage casting soft translucent shadows",
    defaultAtmosphereEn:
      "light airy depth separation with soft distant background bokeh-like simplicity and calm emotional breathing room",
    wetFloorAtmosphereEn:
      "gentle after-rain pavement sheen reflecting soft sky tones and warm shopfront window glows",
    dryInteriorAtmosphereEn:
      "warm sunlit airiness with soft cream-tinted cel highlights and clean unobtrusive background framing",
  },
  "scifi-system": {
    labelAr: "خيال علمي · خطوط منظور وانعكاس معدني",
    finishEn:
      "razor-sharp architectural technical ink contours, clean hard-edged matte cel panels, sleek metallic and glass specular ribbons",
    precisionFinishEn: "clean hard-edged cel shading, razor architectural ink contours",
    defaultContrastEn:
      "cool steel-cyan and deep navy shadows sliced by crisp practical strip-lighting and clean console bounce glows",
    interiorWarmContrastEn:
      "focused cool cyan display light against crisp dark workstation silhouettes and subtle amber alert accents when scene-motivated",
    daytimeContrastEn:
      "crisp high-altitude sterile daylight glinting sharply along glass facades and clean angled shadow geometry",
    defaultAtmosphereEn:
      "subtle clean depth haze softening distant mega-structure tiers while keeping foreground bevels razor sharp",
    wetFloorAtmosphereEn:
      "mirror-clean polished deck or rain-slicked tarmac catching razor linear reflections of overhead light rails",
    dryInteriorAtmosphereEn:
      "ultra-clean recessed corridor lighting strips drawing rhythmic perspective toward distant bulkhead doors",
  },
  "comedy-slice": {
    labelAr: "كوميديا وحياة يومية · إضاءة نهارية واضحة",
    finishEn:
      "clean energetic uniform ink outlines, bright flat matte cel colors, crisp readable silhouettes and expressive brows",
    precisionFinishEn: "bright flat matte cel colors, clean crisp ink outlines",
    defaultContrastEn:
      "bright high-key daylight balance with clean cool-tinted shadows keeping faces and comic poses immediately readable",
    interiorWarmContrastEn:
      "cheerful bright room illumination with soft warm tabletop highlights and clean uncluttered pastel wall planes",
    daytimeContrastEn:
      "sunny open daylight key with clear sky contrast and playful crisp ground shadows",
    defaultAtmosphereEn:
      "crisp clear air with clean figure-ground separation and zero murky darkness",
    wetFloorAtmosphereEn:
      "fresh bright post-rain sparkle on sidewalks with clean crisp sky reflections",
    dryInteriorAtmosphereEn:
      "bright welcoming interior clarity keeping props and expressive reaction beats unmistakably crisp",
  },
  "historical-drama": {
    labelAr: "دراما تاريخية · فوانيس وأقواس معمارية",
    finishEn:
      "calligraphic tapered brush-ink contours, rich layered garment drapery folds, grounded matte cel shading",
    precisionFinishEn: "calligraphic brush-ink contours, rich matte cel shading",
    defaultContrastEn:
      "warm paper-lantern or candle pools glowing richly against cool moonlit stone courtyards and deep indigo timber shadows",
    interiorWarmContrastEn:
      "intimate flickering amber lantern warmth illuminating woven garments and wooden screens against receding shadow corners",
    daytimeContrastEn:
      "slanted late-afternoon sun cutting cleanly through wooden latticework and colonnade arches",
    defaultAtmosphereEn:
      "subtle drifting courtyard mist or incense haze layering layered archways and distant rooflines",
    wetFloorAtmosphereEn:
      "rain-darkened courtyard flagstones reflecting warm lantern streaks beneath deep shadowed eaves",
    dryInteriorAtmosphereEn:
      "soft dusty shafts of light slanting across tatami, carved wood, and classical silk silhouettes",
  },
  "general-manhwa": {
    labelAr: "إخراج ويب تون سينمائي · ديناميكي",
    finishEn:
      "crisp tapered black ink contours (heavier silhouette edges, hairline inner folds), clean matte 2-tone cel shading",
    precisionFinishEn: "crisp 2-tone cel shading, tapered ink contours",
    defaultContrastEn:
      "motivated directional key light creating crisp warm-vs-cool contrast and clean figure-ground silhouette separation",
    interiorWarmContrastEn:
      "practical warm interior lamp light contrasting cleanly against cooler window or corridor shadows",
    daytimeContrastEn:
      "crisp natural daylight key light with clear sky gradient and grounded cast shadows",
    defaultAtmosphereEn:
      "subtle atmospheric depth separation layering foreground anchor, crisp midground action, and softly receding background",
    wetFloorAtmosphereEn:
      "clean wet surface sheen catching overhead practical light streaks and crisp architectural reflections",
    dryInteriorAtmosphereEn:
      "grounded interior lighting falloff framing textured walls, practical props, and clear gaze lines",
  },
};

const PROP_CLOSEUP_RE =
  /تفصيل|عن\s*قرب|يد\s*تحمل|شاش[ةه]|هاتف|جوال|موبايل|لوح[ةه]\s*رقم|تابلت|تذكر[ةه]|ساع[ةه]\s*جيب|مظروف|وثيق[ةه]|رسالة|مفتاح|insert|prop|object|hand\s+close|extreme\s+close[-_\s]?up|macro|tablet|cracked\s+screen|phone\s+screen|ticket|dossier|pocket\s+watch|clue/i;
const REVERSE_RE =
  /خلف|ظهر|من\s*الخلف|عكسي|فوق\s*الكتف|بواب[ةه]|مخرج|مدخل|over[-_\s]?(?:the[-_\s]?)?shoulder|\bots\b|reverse|rear|from\s+behind|counter[-_\s]?shot|doorway|gate|exit/i;
const DEPTH_RE =
  /علوي|منخفض|عمق|مسار|نفق|جسر|ممر|أقواس|قوس|سلالم|سلم|مطاردة|سقوط|اندفاع|high[-_\s]?angle|low[-_\s]?angle|bird|top[-_\s]?down|dutch|tilt|tunnel|corridor|hallway|arch|arches|bridge|overpass|track|rail|depth|vertical|vanishing/i;
const ESTABLISHING_RE =
  /تأسيسية|واسعة|بانوراما|مشهد\s*عام|محطة|ميدان|ساحة|مدينة|شارع|establishing|wide\s+shot|long\s+shot|extreme\s+wide|panoramic|full\s+view/i;

const WET_SURFACE_RE =
  /مطر|أمطار|مبلل|برك[ةه]|رطب|ضباب|محط[ةه]|نفق|رصيف|شارع|ممر|قوس|أقواس|سكة|بواب[ةه]|ليل|فجر|غسق|rain|wet|puddle|damp|mist|fog|station|platform|tunnel|alley|street|corridor|arch|railway|gate|night|dusk|overcast/i;
const DRY_INTERIOR_RE =
  /غرف[ةه]|مكتب|أرشيف|منزل|شقة|مطبخ|مقهى|مكتبة|صف|فصل|عيادة|قاع[ةه]|طاولة|desk|room|office|archive|apartment|bedroom|cafe|library|classroom|clinic|table/i;
const WARM_PRACTICAL_RE =
  /مصباح\s*مكتب|أباجورة|شمعة|فانوس|مكتب|نافذة\s*ليل|ساعة\s*حائط|ملف|طاولة|دفتر|مقهى|مطبخ|lamp|desk\s*lamp|lantern|candle|warm\s+bulb|amber|sodium|table|window|clock|office|study|archive/i;
const DAYTIME_RE =
  /نهار|صباح|ظهر|شمس|عصر|ساطع|day|morning|noon|afternoon|sunlight|sunny|bright/i;

function resolveFramingKind(
  panel: Partial<
    Pick<
      StoryboardPanel,
      | "shotType"
      | "cameraAngle"
      | "blockingAxis"
      | "action"
      | "handAndPropAction"
      | "englishVisualPrompt"
      | "activePropId"
    >
  >,
  resolvedEnvAngle?: "establishing" | "reverse" | "depth",
): CinematicFramingKind {
  const cameraSignal = [
    panel.shotType,
    panel.cameraAngle,
    panel.blockingAxis,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const propSignal = [
    cameraSignal,
    panel.action,
    panel.handAndPropAction,
    panel.englishVisualPrompt,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (
    panel.activePropId ||
    (/قريب|عن قرب|close[-_\s]?up|insert|macro/.test(propSignal) && PROP_CLOSEUP_RE.test(propSignal))
  ) {
    return "prop_closeup";
  }
  if (REVERSE_RE.test(cameraSignal)) return "reverse";
  if (DEPTH_RE.test(cameraSignal)) return "depth";
  if (ESTABLISHING_RE.test(cameraSignal)) return "establishing";
  if (resolvedEnvAngle === "reverse") return "reverse";
  if (resolvedEnvAngle === "depth") return "depth";
  if (resolvedEnvAngle === "establishing") return "establishing";
  return "dialogue_medium";
}

function buildFramingCue(
  kind: CinematicFramingKind,
  sameAsPrev: boolean,
  family: ProjectGenreFamily,
): string {
  const isActionOrDark =
    family === "dark-fantasy" || family === "grounded-mystery" || family === "psychological-thriller" || family === "scifi-system";

  switch (kind) {
    case "prop_closeup":
      return "diagonal foreground hero-object composition with sharp rim highlights tracing edges/details over soaring hazy architectural depth";
    case "reverse":
      return sameAsPrev
        ? "asymmetric counter-angle depth framing peering past a dark foreground doorframe or pillar toward the lit midground exit"
        : "over-the-shoulder dark silhouette framing pulling gaze cleanly toward the illuminated doorway, gate, or counter-subject";
    case "depth":
      return sameAsPrev
        ? isActionOrDark
          ? "dynamic tilted low-angle foreshortening with stark diagonal leading lines plunging into deep atmospheric shadow"
          : "layered vertical stairway/corridor framing shifting vantage slightly off-center for flowing spatial depth"
        : "strong central vanishing-point perspective with rhythmic overhead practical lights receding into deep atmospheric focal haze";
    case "establishing":
      return sameAsPrev
        ? "elevated three-quarter architectural framing showcasing full spatial layout with strong foreground anchor silhouette"
        : "sweeping symmetrical or golden-ratio architectural framing anchored by clean foreground texture and receding misty horizon depth";
    default:
      return sameAsPrev
        ? "frame-within-frame asymmetric medium cut balancing negative space against rich textured storytelling background"
        : "rule-of-thirds cinematic staging separating the character silhouette cleanly against a textured lived-in background (walls, frames, clock, or window)";
  }
}

export function buildDynamicCinematicDirective(
  input: CinematicDirectionInput,
): DynamicCinematicDirective {
  const { styleContract, panel, env, scene, prevPanel, hasArtStyleRef, resolvedEnvAngle } = input;
  const family = styleContract.family;
  const rule = GENRE_RULES[family] || GENRE_RULES["general-manhwa"];

  const framingKind = resolveFramingKind(panel, resolvedEnvAngle);
  const prevFramingKind = prevPanel ? resolveFramingKind(prevPanel, undefined) : null;
  const sameAsPrev = prevFramingKind !== null && prevFramingKind === framingKind && framingKind !== "prop_closeup";

  const contextSignal = [
    panel.lighting,
    panel.colorMood,
    panel.action,
    panel.englishVisualPrompt,
    env?.name,
    env?.landmarks,
    env?.englishLandmarks,
    env?.englishDesc,
    env?.lightingDefault,
    env?.weatherAndTime,
    env?.materialsAndPalette,
    scene?.timeOfDay,
    scene?.colorScript,
    scene?.locationName,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const envIdentitySignal = [
    env?.name,
    env?.landmarks,
    env?.englishDesc,
    scene?.locationName,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const isDaytime = DAYTIME_RE.test(contextSignal) && !/ليل|ظلام|night|midnight|dusk|moon/.test(contextSignal);
  const isExplicitIndoorVenue =
    DRY_INTERIOR_RE.test(envIdentitySignal) &&
    !/محط[ةه]|رصيف|شارع|نفق|ساح[ةه]|ميدان|station|platform|street|alley|tunnel|courtyard/.test(envIdentitySignal);
  const isDryInterior = DRY_INTERIOR_RE.test(contextSignal) || isExplicitIndoorVenue;
  const isWetCandidate = !isExplicitIndoorVenue && WET_SURFACE_RE.test(contextSignal);
  const hasWarmPractical = WARM_PRACTICAL_RE.test(contextSignal) && !isDaytime;

  const framingCueEn = buildFramingCue(framingKind, sameAsPrev, family);

  const colorContrastCueEn = hasWarmPractical
    ? rule.interiorWarmContrastEn
    : isDaytime
      ? rule.daytimeContrastEn
      : rule.defaultContrastEn;

  const atmosphereCueEn = isWetCandidate
    ? rule.wetFloorAtmosphereEn
    : isDryInterior
      ? rule.dryInteriorAtmosphereEn
      : rule.defaultAtmosphereEn;

  const styleAnchorCueEn = hasArtStyleRef
    ? "STYLE_ANCHOR_LOCK: Lock color temperature, shadow hardness, ink contour weight, and atmospheric mood 1:1 to the attached Style Reference Anchor."
    : "";

  const directiveEn = [
    `ART_DIRECTION_FINISH (${family}): Authentic 2D Korean anime webtoon studio finish — ${rule.finishEn}.`,
    `CINEMATIC_FRAMING: ${framingCueEn}.`,
    `LIGHTING_CONTRAST: ${colorContrastCueEn}.`,
    `ATMOSPHERE_DEPTH: ${atmosphereCueEn}.`,
    "MEDIUM_GUARD: Keep strictly crisp 2D cel-shaded illustration — ZERO photorealistic skin pores, ZERO CGI plastic rendering, ZERO muddy airbrushing.",
    styleAnchorCueEn,
  ]
    .filter(Boolean)
    .join(" ");

  const compactDirectiveEn = [
    `Cinematic 2D webtoon finish (${family}): ${framingCueEn}; ${colorContrastCueEn}; ${atmosphereCueEn}.`,
    hasArtStyleRef ? "Match attached Style Reference Anchor palette & lighting mood 1:1." : "",
  ]
    .filter(Boolean)
    .join(" ");

  const clipShort = (text: string, maxLen: number): string => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length <= maxLen) return clean;
    const sub = clean.slice(0, maxLen);
    const cut = Math.max(sub.lastIndexOf(", "), sub.lastIndexOf(" "), sub.lastIndexOf(";"));
    return (cut > maxLen * 0.55 ? sub.slice(0, cut) : sub).replace(/[,;\s-]+$/, "").trim();
  };

  const precisionCueEn = [
    `${rule.precisionFinishEn} (${family})`,
    clipShort(colorContrastCueEn, 68),
    clipShort(atmosphereCueEn, 58),
    clipShort(framingCueEn, 52),
    hasArtStyleRef ? "match Style Ref Anchor 1:1" : "",
  ]
    .filter(Boolean)
    .join(", ");

  return {
    family,
    framingKind,
    labelAr: rule.labelAr,
    framingCueEn,
    atmosphereCueEn,
    colorContrastCueEn,
    styleAnchorCueEn,
    precisionCueEn,
    compactDirectiveEn,
    directiveEn,
  };
}
