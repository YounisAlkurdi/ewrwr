import type {
  ChapterEntry,
  GutterTheme,
  PanelFrameShape,
  StoryboardPanel,
} from "../types/studio";

export interface CameraPresetSpec {
  id: string;
  labelAr: string;
  lensMm: "24mm" | "28mm" | "35mm" | "50mm" | "85mm";
  shotType: string;
  cameraAngle: string;
  recommendedFormat: NonNullable<StoryboardPanel["panelFormat"]>;
  purposeAr: string;
}

export const CAMERA_ANGLE_PRESETS: CameraPresetSpec[] = [
  {
    id: "est-24",
    labelAr: "تأسيسية واسعة (24mm)",
    lensMm: "24mm",
    shotType: "لقطة واسعة جدًا (EWS)",
    cameraAngle: "زاوية منخفضة واسعة (24mm)",
    recommendedFormat: "wide",
    purposeAr: "كشف المكان والمقياس الدرامي",
  },
  {
    id: "hero-low-28",
    labelAr: "بطولية منخفضة (28mm)",
    lensMm: "28mm",
    shotType: "لقطة كاملة (WS)",
    cameraAngle: "زاوية منخفضة حادة للأعلى (28mm)",
    recommendedFormat: "tall",
    purposeAr: "إبراز الهيبة أو التهديد الصاعد",
  },
  {
    id: "dutch-35",
    labelAr: "مائلة متوترة (35mm)",
    lensMm: "35mm",
    shotType: "لقطة متوسطة (MS)",
    cameraAngle: "أفق مائل بحدة 18 درجة (35mm)",
    recommendedFormat: "vertical",
    purposeAr: "توتر نفسي أو لحظة صدمة وحركة",
  },
  {
    id: "ots-50",
    labelAr: "فوق الكتف OTS (50mm)",
    lensMm: "50mm",
    shotType: "لقطة فوق الكتف (OTS)",
    cameraAngle: "خلف كتف المتكلم نحو الخصم (50mm)",
    recommendedFormat: "vertical",
    purposeAr: "مواجهة حوارية مع عمق مكاني",
  },
  {
    id: "mcu-50",
    labelAr: "متوسطة قريبة (50mm)",
    lensMm: "50mm",
    shotType: "لقطة متوسطة قريبة (MCU)",
    cameraAngle: "مستوى العين مائل قليلًا (50mm)",
    recommendedFormat: "portrait",
    purposeAr: "رد فعل وحوار واضح الملامح",
  },
  {
    id: "profile-50",
    labelAr: "بروفايل جانبي (50mm)",
    lensMm: "50mm",
    shotType: "لقطة متوسطة (MS)",
    cameraAngle: "بروفايل جانبي حاد (50mm)",
    recommendedFormat: "square",
    purposeAr: "فجوة صمت وتباين بين شخصيتين",
  },
  {
    id: "macro-85",
    labelAr: "ماكرو للعيون/اليد (85mm)",
    lensMm: "85mm",
    shotType: "لقطة فائقة القرب (ECU)",
    cameraAngle: "لقطة ماكرو للعيون أو القبضة (85mm)",
    recommendedFormat: "wide",
    purposeAr: "لحظة حاسمة أو تفصيلة مقتنى",
  },
  {
    id: "topdown-24",
    labelAr: "علوية شاهقة (24mm)",
    lensMm: "24mm",
    shotType: "لقطة واسعة (WS)",
    cameraAngle: "زاوية علوية شاهقة للأسفل (24mm)",
    recommendedFormat: "tall",
    purposeAr: "شعور بالعزلة أو السقوط أو الفخ",
  },
];

export type CanonicalBlockingAxis =
  | "left-to-right"
  | "right-to-left"
  | "toward-camera"
  | "away-from-camera"
  | "diagonal-depth"
  | "vertical-stack"
  | "neutral";

export const BLOCKING_AXIS_OPTIONS: Array<{
  value: CanonicalBlockingAxis;
  labelAr: string;
  englishCue: string;
}> = [
  {
    value: "left-to-right",
    labelAr: "يسار ← يمين (L→R)",
    englishCue: "screen direction strictly LEFT-TO-RIGHT (subject anchored left, facing/moving right)",
  },
  {
    value: "right-to-left",
    labelAr: "يمين ← يسار (R→L)",
    englishCue: "screen direction strictly RIGHT-TO-LEFT (subject anchored right, facing/moving left)",
  },
  {
    value: "toward-camera",
    labelAr: "نحو الكاميرا (Front)",
    englishCue: "subject advancing directly toward the camera axis",
  },
  {
    value: "away-from-camera",
    labelAr: "بعيدًا عن الكاميرا (Depth)",
    englishCue: "subject moving away from camera deeper into the scene",
  },
  {
    value: "diagonal-depth",
    labelAr: "عمق قطري (Diagonal)",
    englishCue: "dynamic diagonal foreground-to-background blocking axis",
  },
  {
    value: "vertical-stack",
    labelAr: "رأسي علوي/سفلي (Vertical)",
    englishCue: "strong vertical high-to-low spatial blocking axis",
  },
  {
    value: "neutral",
    labelAr: "محايد / لقطة تأسيسية",
    englishCue: "balanced neutral centering reset (180-degree axis reset)",
  },
];

export function canonicalizeBlockingAxis(raw?: string | null): CanonicalBlockingAxis {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return "neutral";
  if (/(?:^|\b)(?:right|r)[\s_-]*(?:to|→|←|<-|->|-)[\s_-]*(?:left|l)(?:\b|$)|r→l|يمين\s*(?:إلى|الى|لـ|ل|←|->|→)\s*يسار|من اليمين/.test(s)) {
    return "right-to-left";
  }
  if (/(?:^|\b)(?:left|l)[\s_-]*(?:to|→|←|<-|->|-)[\s_-]*(?:right|r)(?:\b|$)|l→r|يسار\s*(?:إلى|الى|لـ|ل|←|->|→)\s*يمين|من اليسار/.test(s)) {
    return "left-to-right";
  }
  if (/toward|front|approach|نحو الكاميرا|باتجاه الكاميرا|مواجهة الكاميرا/.test(s)) {
    return "toward-camera";
  }
  if (/away|rear|back|بعيد|ظهر|للخلف|العمق/.test(s) && !/قطر|diagonal/.test(s)) {
    return "away-from-camera";
  }
  if (/diagonal|قطر|مائل/.test(s)) {
    return "diagonal-depth";
  }
  if (/vertical|top[-_\s]*down|high[-_\s]*to[-_\s]*low|رأس|عمود|علوي.*سفل/.test(s)) {
    return "vertical-stack";
  }
  return "neutral";
}

export function getBlockingAxisEnglishCue(raw?: string | null): string {
  const key = canonicalizeBlockingAxis(raw);
  return BLOCKING_AXIS_OPTIONS.find((o) => o.value === key)?.englishCue || "";
}

export function canonicalizeShotType(raw?: string | null): string {
  const s = (raw || "").trim();
  const low = s.toLowerCase();
  if (!s) return "لقطة متوسطة (MS)";
  if (/extreme[-_\s]?close|\becu\b|macro|قريبة جد|فائقة القرب|ماكرو/.test(low)) {
    return "لقطة فائقة القرب (ECU)";
  }
  if (/medium[-_\s]?close|\bmcu\b|متوسطة قريبة/.test(low)) {
    return "لقطة متوسطة قريبة (MCU)";
  }
  if (/over[-_\s]?(?:the[-_\s]?)?shoulder|\bots\b|فوق الكتف|خلف الكتف/.test(low)) {
    return "لقطة فوق الكتف (OTS)";
  }
  if (/close[-_\s]?up|\bcu\b|قريبة/.test(low)) {
    return "لقطة قريبة (CU)";
  }
  if (/extreme[-_\s]?wide|\bews\b|establishing|واسعة جد|تأسيسية|بانوراما/.test(low)) {
    return "لقطة واسعة جدًا (EWS)";
  }
  if (/full[-_\s]?body|wide|\bws\b|واسعة|كاملة/.test(low)) {
    return "لقطة كاملة (WS)";
  }
  if (/medium|\bms\b|متوسطة/.test(low)) {
    return "لقطة متوسطة (MS)";
  }
  return s;
}

export function canonicalizeCameraAngle(raw?: string | null): string {
  const s = (raw || "").trim();
  const low = s.toLowerCase();
  if (!s) return "مستوى العين (50mm)";
  if (/dutch|tilt|skew|مائل|أفق مائل/.test(low) && !/منخفض|علوي/.test(low)) {
    return "أفق مائل بحدة 18 درجة (35mm)";
  }
  if (/worm|low[-_\s]?angle|from below|منخفض/.test(low)) {
    return /24mm|واسع|wide/.test(low)
      ? "زاوية منخفضة واسعة (24mm)"
      : "زاوية منخفضة حادة للأعلى (28mm)";
  }
  if (/bird|top[-_\s]?down|overhead|high[-_\s]?angle|علوي|شاهقة/.test(low)) {
    return "زاوية علوية شاهقة للأسفل (24mm)";
  }
  if (/ots|over[-_\s]?the[-_\s]?shoulder|فوق الكتف|خلف كتف/.test(low)) {
    return "خلف كتف المتكلم نحو الخصم (50mm)";
  }
  if (/macro|eyes|hand|ماكرو|العيون|القبضة/.test(low)) {
    return "لقطة ماكرو للعيون أو القبضة (85mm)";
  }
  if (/profile|side|بروفايل|جانب/.test(low)) {
    return "بروفايل جانبي حاد (50mm)";
  }
  if (/eye[-_\s]?level|مستوى العين/.test(low)) {
    return "مستوى العين (50mm)";
  }
  return s;
}

export function inferLensMmFromCamera(shotType: string, cameraAngle: string): string {
  const low = `${shotType} ${cameraAngle}`.toLowerCase();
  const explicit = low.match(/\b(24|28|35|50|85|105)\s*mm\b/);
  if (explicit) return `${explicit[1]}mm`;
  if (/ecu|macro|قريبة جد|فائقة القرب|ماكرو/.test(low)) return "85mm";
  if (/ews|establishing|واسعة جد|تأسيسية|علوية شاهقة/.test(low)) return "24mm";
  if (/low[-_\s]?angle|منخفض|full[-_\s]?body|كاملة/.test(low)) return "28mm";
  if (/dutch|مائل|action|wide|واسعة/.test(low)) return "35mm";
  return "50mm";
}

export type ImageGenerationEstimateMode = "hybrid-2x" | "single" | "strip-3x";

export interface ChapterImageCostEstimate {
  panelCount: number;
  mode: ImageGenerationEstimateMode;
  singleModeImages: number;
  heroSingleImages: number;
  pairedStrip2xPanels: number;
  pairedStrip2xCalls: number;
  reusedZeroCallPanels: number;
  strip3xImages: number;
  strip3xWithReuseImages: number;
  estimatedApiCalls: number;
  savingsPercent: number;
  warningLevel: "ok" | "heavy" | "extreme";
}

export function estimateChapterImageCost(
  panelCount: number,
  dialogueReuseRatio = 0.18,
  mode: ImageGenerationEstimateMode = "hybrid-2x",
): ChapterImageCostEstimate {
  const safe = Math.max(0, Math.round(panelCount));
  const clampedReuse = Math.max(0, Math.min(0.45, dialogueReuseRatio));

  const strip3xImages = safe === 0 ? 0 : Math.ceil(safe / 3);
  const strip3xWithReuseImages =
    strip3xImages === 0 ? 0 : Math.max(1, Math.round(strip3xImages * (1 - clampedReuse)));

  // Realistic hybrid-2x lane breakdown matching server/automationService.ts:
  // ~18% reuse (0 calls), ~42% paired strip-2x (2 panels = 1 call), ~40% hero/action single (1 panel = 1 call)
  const reusedZeroCallPanels = safe === 0 ? 0 : Math.floor(safe * clampedReuse);
  const remaining = Math.max(0, safe - reusedZeroCallPanels);
  const rawPairable = Math.floor(remaining * 0.52);
  const pairedStrip2xPanels = rawPairable % 2 === 0 ? rawPairable : Math.max(0, rawPairable - 1);
  const pairedStrip2xCalls = pairedStrip2xPanels / 2;
  const heroSingleImages = Math.max(0, remaining - pairedStrip2xPanels);

  const estimatedApiCalls =
    safe === 0
      ? 0
      : mode === "single"
        ? safe
        : mode === "strip-3x"
          ? strip3xWithReuseImages
          : heroSingleImages + pairedStrip2xCalls;

  const savingsPercent =
    safe === 0 ? 0 : Math.max(0, Math.round(((safe - estimatedApiCalls) / safe) * 100));

  const warningLevel: "ok" | "heavy" | "extreme" =
    estimatedApiCalls >= 30 ? "extreme" : estimatedApiCalls >= 20 ? "heavy" : "ok";

  return {
    panelCount: safe,
    mode,
    singleModeImages: safe,
    heroSingleImages,
    pairedStrip2xPanels,
    pairedStrip2xCalls,
    reusedZeroCallPanels,
    strip3xImages,
    strip3xWithReuseImages,
    estimatedApiCalls,
    savingsPercent,
    warningLevel,
  };
}

export interface ChapterCameraDiagnostics {
  totalPanels: number;
  uniqueShotTypes: number;
  shotVarietyScore: number; // 0..100
  monotoneRuns: Array<{ startPanel: number; endPanel: number; shotType: string }>;
  axisFlips: Array<{ fromPanel: number; toPanel: number; fromAxis: string; toAxis: string }>;
  emptyActionPanels: number[];
  unboundEnvPanels: number[];
  editorialCutsCount: number;
  cutBreakdown: Record<PanelFrameShape, number>;
  gutterBreakdown: Record<GutterTheme, number>;
  estimatedStrip3xImages: number;
  estimatedRealImages: number;
}

export function analyzeChapterCameraAndCuts(chapter: ChapterEntry): ChapterCameraDiagnostics {
  const ordered = [...(chapter.panels || [])].sort((a, b) => a.orderIndex - b.orderIndex);
  const totalPanels = ordered.length;

  const shotSet = new Set<string>();
  const monotoneRuns: ChapterCameraDiagnostics["monotoneRuns"] = [];
  const axisFlips: ChapterCameraDiagnostics["axisFlips"] = [];
  const emptyActionPanels: number[] = [];
  const unboundEnvPanels: number[] = [];
  const cutBreakdown: Record<PanelFrameShape, number> = {
    rect: 0,
    slanted: 0,
    chamfered: 0,
    borderless: 0,
    "inset-overlap": 0,
    "stepped-cut": 0,
    "peek-overlap": 0,
    "diagonal-slash": 0,
    "corner-overlap": 0,
    "stagger-pair": 0,
    "eye-slit": 0,
    "diagonal-clash": 0,
  };
  const gutterBreakdown: Record<GutterTheme, number> = {
    auto: 0,
    white: 0,
    black: 0,
    gradient: 0,
    zigzag: 0,
    "stepped-dark-white": 0,
  };

  let runStart = 0;
  let runShot = "";
  let runAngle = "";
  let runScene = -1;

  for (let i = 0; i < ordered.length; i++) {
    const p = ordered[i];
    const shotCanon = canonicalizeShotType(p.shotType);
    const angleCanon = canonicalizeCameraAngle(p.cameraAngle);
    shotSet.add(shotCanon);

    if (!p.action?.trim()) emptyActionPanels.push(p.orderIndex);
    if (!p.environmentId?.trim()) unboundEnvPanels.push(p.orderIndex);

    const shape: PanelFrameShape = p.frameShape || "rect";
    cutBreakdown[shape] = (cutBreakdown[shape] || 0) + 1;

    const gt: GutterTheme = p.gutterTheme || "auto";
    gutterBreakdown[gt] = (gutterBreakdown[gt] || 0) + 1;

    if (i === 0) {
      runStart = i;
      runShot = shotCanon;
      runAngle = angleCanon;
      runScene = p.sceneIndex;
    } else {
      const prev = ordered[i - 1];
      if (shotCanon === runShot && angleCanon === runAngle && p.sceneIndex === runScene) {
        // continuing monotone run
      } else {
        if (i - runStart >= 3) {
          monotoneRuns.push({
            startPanel: ordered[runStart].orderIndex,
            endPanel: ordered[i - 1].orderIndex,
            shotType: runShot,
          });
        }
        runStart = i;
        runShot = shotCanon;
        runAngle = angleCanon;
        runScene = p.sceneIndex;
      }

      // Check 180-degree axis flip inside the same scene
      const prevAxis = canonicalizeBlockingAxis(prev.blockingAxis);
      const currAxis = canonicalizeBlockingAxis(p.blockingAxis);
      const isHorizontalFlip =
        (prevAxis === "left-to-right" && currAxis === "right-to-left") ||
        (prevAxis === "right-to-left" && currAxis === "left-to-right");
      if (prev.sceneIndex === p.sceneIndex && isHorizontalFlip) {
        axisFlips.push({
          fromPanel: prev.orderIndex,
          toPanel: p.orderIndex,
          fromAxis: prevAxis,
          toAxis: currAxis,
        });
      }
    }
  }

  if (totalPanels > 0 && totalPanels - runStart >= 3) {
    monotoneRuns.push({
      startPanel: ordered[runStart].orderIndex,
      endPanel: ordered[totalPanels - 1].orderIndex,
      shotType: runShot,
    });
  }

  const editorialCutsCount =
    totalPanels - (cutBreakdown.rect || 0);

  const uniqueShotTypes = shotSet.size;
  const varietyBase = totalPanels === 0 ? 0 : Math.min(100, Math.round((uniqueShotTypes / Math.min(6, totalPanels)) * 100));
  const penalty = monotoneRuns.length * 15 + axisFlips.length * 10;
  const shotVarietyScore = totalPanels === 0 ? 0 : Math.max(0, varietyBase - penalty);

  const cost = estimateChapterImageCost(totalPanels);

  return {
    totalPanels,
    uniqueShotTypes,
    shotVarietyScore,
    monotoneRuns,
    axisFlips,
    emptyActionPanels,
    unboundEnvPanels,
    editorialCutsCount,
    cutBreakdown,
    gutterBreakdown,
    estimatedStrip3xImages: cost.strip3xImages,
    estimatedRealImages: cost.strip3xWithReuseImages,
  };
}
