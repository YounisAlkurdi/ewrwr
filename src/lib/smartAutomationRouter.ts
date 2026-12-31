import { parseClockTimeMinutes, validateChapterPlanAgainstArc } from "./arcChapterCausality";
import {
  canonicalizeBlockingAxis,
  canonicalizeCameraAngle,
  canonicalizeShotType,
} from "./cameraCraft";
import { detectGhostCastIssues } from "./chapterAutoBinder";
import { findReusableSubLandmark } from "./workflowAutoHeal";
import type {
  ChapterEntry,
  NarrativeGateIssue,
  NarrativeGateReport,
  PanelGateStatus,
  PanelRenderLane,
  SceneAnchor,
  StoryboardPanel,
  StudioProject,
  SubLandmarkRef,
} from "../types/studio";

export interface PanelLaneDecision {
  lane: PanelRenderLane;
  reasonAr: string;
}

export interface Gate3Decision {
  gateStatus: PanelGateStatus;
  verdict: "pass" | "warn" | "fail";
  shouldRetryOnce: boolean;
  reasonAr: string;
}

const HERO_CUES_RE =
  /splash|climax|reveal|dramatic|explosion|leap|attack|fight|chase|storm|low[-\s]?angle|high[-\s]?angle|dutch|bird|worm|ذروة|انفجار|هجوم|قتال|مطاردة|سقوط|كشف|صدمة|عاصفة|لقطة بطولية|منظور حاد/i;

const INSERT_OR_DIALOGUE_RE =
  /clock|watch|phone|screen|ticket|letter|note|document|react|dialogue|listen|answer|reply|nod|whisper|blink|stare|pause|ساعة|هاتف|شاشة|تذكرة|رسالة|ورقة|رد فعل|حوار|يصمت|يستمع|يهمس|ينظر|يتأمل|يرد|يسأل/i;

/**
 * Gate 1: Deterministic pre-generation narrative & continuity check.
 * Costs ZERO image credits and blocks broken chapters before rendering.
 */
export function runNarrativeGateCheck(
  project: StudioProject,
  chapter: ChapterEntry,
): NarrativeGateReport {
  const issues: NarrativeGateIssue[] = [];

  // 1) Reuse existing causality auditor for clock regressions & missing beat props
  const causality = validateChapterPlanAgainstArc(project, chapter);
  for (const ci of causality.issues) {
    issues.push({
      id: `ng-c-${ci.id}`,
      severity: ci.severity,
      category:
        ci.category.includes("زمن") || ci.category.includes("ساعة")
          ? "clock"
          : ci.category.includes("مقتنى") || ci.category.includes("غرض")
            ? "prop"
            : "scene",
      sceneIndex: ci.sceneIndex,
      messageAr: ci.message,
    });
  }

  // 2) Check clock progression across consecutive scenes inside the chapter
  let prevMins: number | null = null;
  let prevSceneLabel = "";
  const scenes = chapter.plan.scenes || [];
  for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
    const sc = scenes[sIdx];
    const sceneNum = sIdx + 1;
    const mins = parseClockTimeMinutes(sc.clockTime);
    if (mins !== null && prevMins !== null && mins < prevMins && prevMins - mins < 600) {
      issues.push({
        id: `ng-clock-${sceneNum}`,
        severity: "error",
        category: "clock",
        sceneIndex: sceneNum,
        messageAr: `رجوع زمني في المشهد ${sceneNum}: الساعة «${sc.clockTime}» أقدم من «${prevSceneLabel}» دون إشارة فلاشباك.`,
      });
    }
    if (mins !== null) {
      prevMins = mins;
      prevSceneLabel = sc.clockTime || "";
    }
  }

  // 3) Check consecutive identical camera framing & 180° screen-side flips within same scene
  const sortedPanels = [...chapter.panels].sort((a, b) => a.orderIndex - b.orderIndex);
  let sameAngleStreak = 1;
  const charSideByScene = new Map<string, "left" | "center" | "right">();

  for (let i = 0; i < sortedPanels.length; i++) {
    const pan = sortedPanels[i];
    const prev = sortedPanels[i - 1];
    if (
      prev &&
      prev.sceneIndex === pan.sceneIndex &&
      canonicalizeShotType(prev.shotType) === canonicalizeShotType(pan.shotType) &&
      canonicalizeCameraAngle(prev.cameraAngle) === canonicalizeCameraAngle(pan.cameraAngle)
    ) {
      sameAngleStreak++;
      if (sameAngleStreak >= 3) {
        issues.push({
          id: `ng-cam-${pan.id}`,
          severity: "warning",
          category: "camera",
          sceneIndex: pan.sceneIndex,
          messageAr: `تكرار زاوية الكاميرا (${canonicalizeShotType(pan.shotType)}) في ${sameAngleStreak} لوحات متتالية داخل المشهد ${pan.sceneIndex}.`,
        });
      }
    } else {
      sameAngleStreak = 1;
    }

    if (prev && prev.sceneIndex === pan.sceneIndex) {
      const prevAxis = canonicalizeBlockingAxis(prev.blockingAxis);
      const currAxis = canonicalizeBlockingAxis(pan.blockingAxis);
      if (
        (prevAxis === "left-to-right" && currAxis === "right-to-left") ||
        (prevAxis === "right-to-left" && currAxis === "left-to-right")
      ) {
        issues.push({
          id: `ng-axis-${pan.id}`,
          severity: "warning",
          category: "screen-side",
          sceneIndex: pan.sceneIndex,
          messageAr: `انقلاب محور الكاميرا (180°) بين اللوحة ${prev.orderIndex} واللوحة ${pan.orderIndex} داخل المشهد ${pan.sceneIndex}.`,
        });
      }
    }

    if (pan.screenSides) {
      for (const [charId, side] of Object.entries(pan.screenSides)) {
        const key = `${pan.sceneIndex}:${charId}`;
        const prevSide = charSideByScene.get(key);
        if (prevSide && prevSide !== "center" && side !== "center" && prevSide !== side) {
          issues.push({
            id: `ng-side-${pan.id}-${charId}`,
            severity: "warning",
            category: "screen-side",
            sceneIndex: pan.sceneIndex,
            messageAr: `انقلاب موضع شخصية بين اليمين واليسار داخل المشهد ${pan.sceneIndex} (قد يكسر قاعدة 180°).`,
          });
        }
        charSideByScene.set(key, side);
      }
    }

    // 4) Ghost-cast warning when a character is bound to characterIds despite appearing only in a message/screen/dialogue
    const ghostIssues = detectGhostCastIssues(project, pan);
    for (const g of ghostIssues) {
      issues.push({
        id: `ng-ghost-${pan.id}-${g.charId}`,
        severity: "warning",
        category: "ghost-cast",
        sceneIndex: pan.sceneIndex,
        panelId: pan.id,
        messageAr: `لوحة ${pan.orderIndex}: ${g.reasonAr}`,
      });
    }
  }

  const hasError = issues.some((x) => x.severity === "error");
  const status: NarrativeGateReport["status"] = hasError ? "blocked" : "pass";
  const summaryAr = hasError
    ? `توقفت البوابة مؤقتًا لوجود ${issues.filter((x) => x.severity === "error").length} تعارض منطقي أو زمني قبل بدء التوليد.`
    : issues.length > 0
      ? `اجتاز الفصل بوابة السرد مع ${issues.length} تنبيه إخراجي بسيط.`
      : "اجتاز الفصل بوابة السرد والتسلسل الزمني بنجاح — جاهز للتوليد.";

  return {
    status,
    issues,
    checkedAt: new Date().toISOString(),
    summaryAr,
  };
}

/**
 * Builds deterministic SceneAnchor locks per scene so every panel inside
 * the same scene inherits background, clock time, lighting, and left/right sides.
 */
export function buildSceneAnchorsForChapter(
  project: StudioProject,
  chapter: ChapterEntry,
): SceneAnchor[] {
  const existingByScene = new Map<number, SceneAnchor>();
  for (const a of chapter.sceneAnchors || []) {
    existingByScene.set(a.sceneIndex, a);
  }

  const grouped = new Map<number, StoryboardPanel[]>();
  for (const p of chapter.panels) {
    const arr = grouped.get(p.sceneIndex) || [];
    arr.push(p);
    grouped.set(p.sceneIndex, arr);
  }

  const anchors: SceneAnchor[] = [];
  for (const [sceneIndex, panels] of Array.from(grouped.entries()).sort((a, b) => a[0] - b[0])) {
    const ordered = [...panels].sort((a, b) => a.orderIndex - b.orderIndex);
    const first = ordered[0];
    const planScene = (chapter.plan.scenes || [])[sceneIndex - 1];
    const env = project.environments.find((e) => e.id === first?.environmentId);
    const prevAnchor = existingByScene.get(sceneIndex);

    const sides: Record<string, "left" | "center" | "right"> = {
      ...(prevAnchor?.characterSides || {}),
    };
    const seenChars = Array.from(new Set(ordered.flatMap((p) => p.characterIds)));
    if (seenChars.length === 1 && !sides[seenChars[0]]) {
      sides[seenChars[0]] = "center";
    } else if (seenChars.length >= 2) {
      if (!sides[seenChars[0]]) sides[seenChars[0]] = "right";
      if (!sides[seenChars[1]]) sides[seenChars[1]] = "left";
      for (let k = 2; k < seenChars.length; k++) {
        if (!sides[seenChars[k]]) sides[seenChars[k]] = "center";
      }
    }

    anchors.push({
      sceneIndex,
      environmentId: first?.environmentId || prevAnchor?.environmentId || "",
      backgroundUrl: env?.referenceUrl || prevAnchor?.backgroundUrl || null,
      clockTime: planScene?.clockTime || prevAnchor?.clockTime,
      lighting: first?.lighting || prevAnchor?.lighting,
      baseCameraDirection: first?.cameraAngle || prevAnchor?.baseCameraDirection || "eye-level",
      characterSides: sides,
      lockedAt: prevAnchor?.lockedAt || new Date().toISOString(),
    });
  }
  return anchors;
}

/**
 * Gate 2: Zero-cost deterministic 3-lane classifier.
 * - reuse: repeated dialogue, reaction, or clock/phone/ticket insert (uses locked BG + Pose cutout + vector overlay)
 * - hero: splash / climax / dramatic low-high angle / multi-character action
 * - guided: standard narrative panel using SceneAnchor + face/outfit/prop refs (1 image call)
 */
export function classifyPanelLane(
  panel: StoryboardPanel,
  chapter: ChapterEntry,
  indexInChapter: number,
): PanelLaneDecision {
  const textBlob = `${panel.shotType} ${panel.cameraAngle} ${panel.action} ${panel.englishVisualPrompt} ${panel.poseDirective || ""}`;
  const isHeroFormat = panel.panelFormat === "splash" || panel.panelFormat === "tall";
  const isClimaxSpot =
    indexInChapter === chapter.panels.length - 1 && chapter.panels.length >= 8;

  if (
    isHeroFormat ||
    isClimaxSpot ||
    panel.isHeroPropShot ||
    panel.characterIds.length >= 3 ||
    HERO_CUES_RE.test(textBlob)
  ) {
    return {
      lane: "hero",
      reasonAr: "لقطة بطولية أو زاوية درامية تحتاج توليدًا كاملًا بدقة عالية",
    };
  }

  // First panel of a scene establishes the room — keep it guided (unless it's a pure insert)
  const earlierInScene = chapter.panels.filter(
    (p) => p.sceneIndex === panel.sceneIndex && p.orderIndex < panel.orderIndex,
  );
  const isDialogueShot =
    panel.bubbles.length > 0 &&
    panel.characterIds.length <= 1 &&
    earlierInScene.length >= 1;
  const isCloseInsert =
    /insert|close[-\s]?up|extreme close/i.test(panel.shotType) &&
    INSERT_OR_DIALOGUE_RE.test(textBlob);

  if (earlierInScene.length >= 1 && (isDialogueShot || isCloseInsert || INSERT_OR_DIALOGUE_RE.test(textBlob))) {
    return {
      lane: "reuse",
      reasonAr: isCloseInsert
        ? "إدخال تفصيلي أو ساعة/هاتف — يُركَّب بالخلفية الثابتة والفيكتور"
        : "لوحة حوار متكررة — تعيد استخدام خلفية المشهد والوضعية لتوفير التوليد",
    };
  }

  return {
    lane: "guided",
    reasonAr: "لوحة قصصية قياسية — توليد واحد موجّه بمرجع المشهد والشخصية",
  };
}

/**
 * Gate 3: Strict economic QC routing policy.
 * - >= 80 (and no high-severity issue): auto-accept
 * - 60..79: park in Review Queue (0 auto-retries)
 * - < 60: strictly ONE simplified retry, then accept or park in Review Queue
 */
export function evaluateGate3Decision(
  score: number,
  hasHighIssue: boolean,
  currentRetryCount: number,
): Gate3Decision {
  const safeScore = Math.max(0, Math.min(100, Math.round(score)));
  const verdict: "pass" | "warn" | "fail" =
    safeScore >= 80 && !hasHighIssue ? "pass" : safeScore >= 60 ? "warn" : "fail";

  if (verdict === "pass") {
    return {
      gateStatus: "accepted",
      verdict,
      shouldRetryOnce: false,
      reasonAr: "اجتازت اللوحة الفحص الخماسي تلقائيًا.",
    };
  }
  if (verdict === "warn") {
    return {
      gateStatus: "review",
      verdict,
      shouldRetryOnce: false,
      reasonAr: "نتيجة متوسطة (60–79) — أُرسلت للمراجعة دون إعادة توليد لحماية الرصيد.",
    };
  }
  if (currentRetryCount < 1) {
    return {
      gateStatus: "retried",
      verdict,
      shouldRetryOnce: true,
      reasonAr: "نتيجة أقل من 60 — إعادة توليد مبسّطة واحدة فقط.",
    };
  }
  return {
    gateStatus: "review",
    verdict,
    shouldRetryOnce: false,
    reasonAr: "استُنفدت المحاولة التلقائية الوحيدة — أُرسلت للمراجعة اليدوية.",
  };
}

export interface HybridRouteDecision {
  routeTier: "klein-fast" | "gemini-hero" | "klein-2up-split";
  adapter: "cloudflare-ai" | "gemini-image";
  modelOverride?: string;
  reasonAr: string;
  splitShotRecommended: boolean;
  requiresPreviousPanelRef: boolean;
}

const COMPLEX_BARRIER_RE =
  /فاصل\s*زجاج|خلف\s*زجاج|زجاجي|باب\s*حديد|بوابه\s*حديد|بوابة\s*حديد|glass\s*(?:barrier|partition|pane|window)|behind\s*glass|iron\s*door|heavy\s*(?:metal|iron)\s*(?:door|gate)/i;

/**
 * Hybrid Production Router:
 * - Single-character / close-up / establishing panels route to Cloudflare Klein-4B (high daily throughput).
 * - Multi-character interaction, transparent glass barriers, heavy iron-door contact, or climax/hero shots
 *   route to Gemini Image (or recommend 2-up Shot/Reverse-Shot split if strictly economical).
 */
export function resolveHybridPanelRoute(
  panel: StoryboardPanel,
  chapter: ChapterEntry,
  preferredProviderId: string,
  options?: { enableHybridRouting?: boolean; economicalSplitOnly?: boolean; fallbackImageModel?: string },
): HybridRouteDecision {
  const enableHybrid = options?.enableHybridRouting !== false;
  const economicalSplitOnly = Boolean(options?.economicalSplitOnly);
  const textBlob = `${panel.shotType} ${panel.cameraAngle} ${panel.action} ${panel.englishVisualPrompt || ""} ${panel.poseDirective || ""}`;
  const isMultiChar = (panel.characterIds || []).length >= 2;
  const hasBarrierOrDoor = COMPLEX_BARRIER_RE.test(textBlob);
  const isHeroOrClimax =
    panel.panelFormat === "splash" ||
    panel.panelFormat === "tall" ||
    Boolean(panel.isHeroPropShot) ||
    HERO_CUES_RE.test(textBlob);

  const hasEarlierPanelInScene = (chapter.panels || []).some(
    (p) => p.sceneIndex === panel.sceneIndex && p.orderIndex < panel.orderIndex && Boolean(p.imageUrl),
  );

  // If user is explicitly on Gemini already, stay on Gemini
  if (preferredProviderId === "gemini-image") {
    return {
      routeTier: "gemini-hero",
      adapter: "gemini-image",
      reasonAr: "توليد عالي الدقة على Gemini Image",
      splitShotRecommended: isMultiChar,
      requiresPreviousPanelRef: hasEarlierPanelInScene && panel.inheritPreviousPanelRef !== false,
    };
  }

  // Hybrid escalation when running on Cloudflare / economical providers
  if (enableHybrid && (isMultiChar || hasBarrierOrDoor || isHeroOrClimax)) {
    if (economicalSplitOnly && isMultiChar && !hasBarrierOrDoor && !isHeroOrClimax) {
      return {
        routeTier: "klein-2up-split",
        adapter: "cloudflare-ai",
        modelOverride: options?.fallbackImageModel,
        reasonAr: "تقطيع ثنائي متجاور (Shot / Reverse-Shot) بشخصية واحدة لكل نصف على Klein",
        splitShotRecommended: true,
        requiresPreviousPanelRef: hasEarlierPanelInScene && panel.inheritPreviousPanelRef !== false,
      };
    }
    return {
      routeTier: "gemini-hero",
      adapter: "gemini-image",
      modelOverride: "gemini-3.1-flash-lite-image",
      reasonAr: hasBarrierOrDoor
        ? "ترقية هجينة إلى Gemini لضبط العائق الزجاجي/الحديدي بدقة"
        : isMultiChar
          ? "ترقية هجينة إلى Gemini لتفاعل أكثر من شخصية في كادر واحد"
          : "ترقية هجينة إلى Gemini للقطة الذروة الحرجة",
      splitShotRecommended: isMultiChar,
      requiresPreviousPanelRef: hasEarlierPanelInScene && panel.inheritPreviousPanelRef !== false,
    };
  }

  return {
    routeTier: "klein-fast",
    adapter: "cloudflare-ai",
    modelOverride: options?.fallbackImageModel,
    reasonAr: "مسار Klein السريع — شخصية واحدة أو تفصيل/تأسيس مكاني",
    splitShotRecommended: false,
    requiresPreviousPanelRef: hasEarlierPanelInScene && panel.inheritPreviousPanelRef !== false,
  };
}

/**
 * Splits a crowded 2-character StoryboardPanel into two paired Shot / Reverse-Shot (2-up Split) panels
 * so each panel renders STRICTLY 1 character with clean face & hand fidelity.
 */
export function splitMultiCharPanelPair(panel: StoryboardPanel): [StoryboardPanel, StoryboardPanel] {
  const splitGroupId = panel.splitGroupId || `split-${panel.id}`;
  const charA = panel.characterIds?.[0];
  const charB = panel.characterIds?.[1];
  const baseBubbles = panel.bubbles || [];
  const half = Math.ceil(baseBubbles.length / 2);

  const leftPanel: StoryboardPanel = {
    ...panel,
    id: `${panel.id}-a`,
    orderIndex: panel.orderIndex,
    characterIds: charA ? [charA] : [],
    shotType: panel.shotType || "لقطة متوسطة قريبة (زاوية أ)",
    cameraAngle: "ثلاثة أرباع نحو اليمين",
    blockingAxis: "من اليسار إلى اليمين — شخصية واحدة في الكادر",
    panelFormat: "portrait",
    splitGroupId,
    splitPosition: "left",
    inheritPreviousPanelRef: true,
    bubbles: baseBubbles.slice(0, half),
    imageUrl: null,
  };

  const rightPanel: StoryboardPanel = {
    ...panel,
    id: `${panel.id}-b`,
    orderIndex: panel.orderIndex + 0.5,
    characterIds: charB ? [charB] : charA ? [charA] : [],
    shotType: "لقطة عكسية مقابلة (زاوية ب)",
    cameraAngle: "ثلاثة أرباع نحو اليسار",
    blockingAxis: "من اليمين إلى اليسار — رد فعل مقابل",
    panelFormat: "portrait",
    splitGroupId,
    splitPosition: "right",
    inheritPreviousPanelRef: true,
    bubbles: baseBubbles.slice(half),
    imageUrl: null,
  };

  return [leftPanel, rightPanel];
}

const SUB_LANDMARK_PATTERNS: Array<{
  rx: RegExp;
  name: string;
  descriptionAr: string;
  englishDesc: string;
}> = [
  {
    rx: /فاصل\s*زجاج|خلف\s*زجاج|نافذه\s*زجاج|شباك\s*زجاج|glass\s*(?:partition|barrier|pane|booth)/i,
    name: "الفاصل الزجاجي",
    descriptionAr: "فاصل زجاجي شفاف بإطار معدني داكن يفصل بين الممر ومكتب الرقابة مع انعكاسات خفيفة",
    englishDesc: "Thick clear tempered glass security partition set in dark weathered steel frame dividing corridor and booth, subtle rim reflection, empty architectural study, ZERO people",
  },
  {
    rx: /باب\s*حديد|بوابه\s*حديد|بوابة\s*حديد|باب\s*مصفح|iron\s*door|heavy\s*(?:steel|iron)\s*door/i,
    name: "الباب الحديدي الثقيل",
    descriptionAr: "باب حديدي صناعي ثقيل بمفصلات بارزة ومقبض معدني وصدأ خفيف على الحواف",
    englishDesc: "Heavy riveted industrial iron security door with thick steel handle lever, exposed heavy hinges, weathered dark metal surface, clean architectural study, ZERO people",
  },
  {
    rx: /بوابه\s*(?:ال)?رابع|البوابه\s*4|رصيف|تذاكر|شباك\s*التذاكر|gate\s*4|ticket\s*(?:booth|counter)|platform/i,
    name: "بوابة الرصيف وشباك التذاكر",
    descriptionAr: "منطقة بوابة الرصيف بأعمدة حديدية وممرات عبور وشباك تذاكر زجاجي مغلق",
    englishDesc: "Station platform access gate with riveted cast-iron columns, tactile edge paving, and empty shuttered ticket counter frame, ZERO people, ZERO readable text",
  },
  {
    rx: /مدخل\s*النفق|نفق\s*صيانه|ممر\s*تحت|tunnel\s*entrance|maintenance\s*tunnel/i,
    name: "مدخل نفق الصيانة",
    descriptionAr: "قوس نفق خرساني مقوس بأنابيب معدنية ومصابيح إضاءة صفراء خافتة",
    englishDesc: "Arched concrete maintenance tunnel mouth with overhead steel conduit pipes and amber wall sconces receding into mist, clean empty architecture, ZERO people",
  },
  {
    rx: /مكتب\s*(?:التحقيق|خشب|معدني)?|طاولة\s*(?:تحقيق|خشب|معدن)|interrogation\s*(?:desk|table)|wooden\s*desk/i,
    name: "طاولة ومكتب التحقيق",
    descriptionAr: "مكتب تحقيق خشبي/معدني داكن تتناثر فوقه ملفات ورقية ومصباح مكتب موجه",
    englishDesc: "Weathered dark steel and wood interrogation desk with stacked blank case dossiers and directional desk lamp, clean architectural prop study, ZERO people",
  },
  {
    rx: /لوحة\s*تحكم|وحدة\s*تحكم|شاشات?\s*مراقبة|كونسول|control\s*(?:console|panel)|security\s*monitor/i,
    name: "لوحة التحكم والمراقبة",
    descriptionAr: "وحدة تحكم فولاذية مصقولة بمؤشرات ضوئية خافتة وشاشات مراقبة باردة",
    englishDesc: "Brushed dark steel security control console with indicator toggles and dim cold monitor glass panels, empty industrial detail study, ZERO people",
  },
  {
    rx: /ساعة\s*(?:برج|حائط|المحطة|مركزية)|wall\s*clock|tower\s*clock|frozen\s*clock/i,
    name: "الساعة الجدارية المتوقفة",
    descriptionAr: "وجه ساعة محطة نحاسية قديمة متوقفة العقارب بإطار معدني صدئ",
    englishDesc: "Ornate aged brass station wall clock face with frozen hands and weathered iron housing, blank dial without random letters, ZERO people",
  },
  {
    rx: /درج\s*(?:ضيق|معدني|حجري|لولبي)|سلالم|stairwell|staircase/i,
    name: "الدرج والممر الصاعد",
    descriptionAr: "سلالم خرسانية ومعدنية بدرابزين حديدي صدئ تتصاعد نحو الظل",
    englishDesc: "Steep concrete and iron service stairwell with rusted pipe handrail receding into moody overhead shadow, ZERO people",
  },
  {
    rx: /أرشيف|خزانة\s*(?:ملفات|معدنية)|خزائن\s*حديدية|filing\s*cabinet|archive\s*shelves/i,
    name: "خزائن الملفات والأرشيف",
    descriptionAr: "صفوف خزائن أرشيف معدنية رمادية طويلة بأدراج مغبرة ورفوف مكدسة",
    englishDesc: "Tall dented grey steel archive filing cabinets and floor-to-ceiling dossier shelves in cold ambient light, ZERO people",
  },
];

/**
 * Checks whether scenes/panels in the chapter require specific physical sub-landmarks
 * not covered by the parent location's generic establishing sheets, returning new locked SubLandmarkRefs.
 */
const UNIVERSAL_DYNAMIC_PATTERNS: Array<{
  rx: RegExp;
  name: string;
  category: "side-landmark" | "physical-barrier" | "vehicle" | "prop" | "light-source";
  descriptionAr: string;
  englishDesc: string;
}> = [
  {
    rx: /(?:^|[\s،.ووبفلك])(?:ال)?سيار(?:ة|ه|ته|تها|تهم|تنا|تك)|مركب(?:ة|ه|ته|تها)|شاحن(?:ة|ه|ته)|تاكسي|عرب(?:ة|ه|ته)|\b(?:car|sedan|suv|truck|van|vehicle)\b/i,
    name: "المركبة / السيارة",
    category: "vehicle",
    descriptionAr: "سيارة داكنة متوقفة بزاوية جانبية مع انعكاس خافت على الزجاج والهيكل المعدني",
    englishDesc: "Parked dark realistic sedan car seen from side three-quarter angle, subtle wet street reflections on glass and bodywork, clean vehicle reference study, ZERO people",
  },
  {
    rx: /(?:ال)?زقاق(?:\s+ال?جانبي|\s+ال?مظلم|\s+ال?ضيق)?|(?:ال)?ممر\s+ال?جانبي|\b(?:dark\s+)?alley(?:way)?\b/i,
    name: "الزقاق الجانبي المظلم",
    category: "side-landmark",
    descriptionAr: "زقاق جانبي ضيق بجدران رطبة متآكلة وأرضية إسفلتية داكنة وإضاءة خافتة",
    englishDesc: "Narrow dark side alley with damp weathered masonry walls, glossy wet asphalt ground, distant dim street lamp glow, clean architectural study, ZERO people",
  },
  {
    rx: /(?:ال)?بواب(?:ة|ه|ته|تها)\s*(?:ال?جانبي[ةه]|ال?صدئ[ةه]|ال?قديم[ةه]|ال?معدني[ةه]|ال?خلفي[ةه])|rusted\s+gate|side\s+gate|iron\s+gate/i,
    name: "البوابة الجانبية الصدئة",
    category: "physical-barrier",
    descriptionAr: "بوابة معدنية جانبية صدئة بقضبان متآكلة ومفصلات قديمة تفصل بين الخارج والداخل",
    englishDesc: "Weathered rusted side iron gate with corroded bars and heavy chain hinge separating alley from courtyard, clear foreground barrier framing, ZERO people",
  },
  {
    rx: /(?:ال)?محط(?:ة|ه)\s*(?:ال?ميناء|ال?قطار|ال?قديم[ةه]|ال?مهجور[ةه])|بهو\s+ال?محط[ةه]|abandoned\s+(?:port|station)|harbor\s+station/i,
    name: "بهو المحطة المهجورة",
    category: "side-landmark",
    descriptionAr: "بهو محطة قديمة مهجورة بسقف مرتفع وأعمدة متآكلة وأرضية مغبرة مع إضاءة متقطعة",
    englishDesc: "Abandoned old port station main lobby with high vaulted rusted beams, dusty tiled floor, weathered arches, cold moody ambient light, ZERO people",
  },
  {
    rx: /(?:شاش(?:ة|ه|ته)\s*)?(?:ال)?هاتف(?:ه|ها|هم|ك)?(?:\s*ال?مضي[ئء][ةه]?)?|موبايل(?:ه|ها)?|جوال(?:ه|ها)?|\b(?:glowing\s+)?(?:phone|smartphone)(?:\s+screen)?\b/i,
    name: "الهاتف ذو الشاشة المضيئة",
    category: "light-source",
    descriptionAr: "هاتف ذكي داكن بشاشة مضيئة باردة تعكس نوراً أزرق/أبيض خافتاً في العتمة",
    englishDesc: "Dark modern smartphone with bright glowing blank screen emitting cool blue-white rim light in darkness, clean prop reference sheet, ZERO readable text, ZERO hands",
  },
  {
    rx: /(?:ال)?مصباح(?:ه|ها)?(?:\s+يدوي|\s+شارع|\s+مكتب)?|كشاف(?:ه|ها)?|فانوس(?:ه|ها)?|\b(?:flashlight|lantern|lamp|street\s*lamp)\b/i,
    name: "مصدر الإضاءة / المصباح",
    category: "light-source",
    descriptionAr: "مصدر إضاءة موجه يخلق تبايناً قوياً بين النور والعتمة",
    englishDesc: "Industrial handheld flashlight or warm amber lamp emitting directional cone beam in moody dark setting, clean isolated prop study, ZERO people",
  },
  {
    rx: /مفتاح(?:ه|ها)?|مفاتيح(?:ه|ها)?|بطاق[ةه]\s*(?:دخول|هوي[ةه])|ملف(?:\s+قضي[ةه]|\s+سري)?|حقيب(?:ة|ه|ته|تها)|دفتر(?:ه|ها)?|\b(?:key|keycard|dossier|folder|briefcase|notebook)\b/i,
    name: "مقتنى رئيسي بالمشهد",
    category: "prop",
    descriptionAr: "غرض قصصي مهم يظهر بوضوح بين يدي الشخصية أو على السطح القريب",
    englishDesc: "Close-up isolated story prop study on neutral white background, crisp anime/manhwa ink linework and subtle wear details, ZERO readable text, ZERO people",
  },
  {
    rx: /مطر|زجاج\s*مبلل|قطرات|نافذ[ةه]\s*مبلل[ةه]|\b(?:rain|rainy\s+window|wet\s+glass|downpour)\b/i,
    name: "الزجاج والمطر الأمامي",
    category: "physical-barrier",
    descriptionAr: "حاجز زجاجي تغطيه قطرات المطر وانعكاسات الأضواء البعيدة لإعطاء عمق أمامي",
    englishDesc: "Clear window glass streaked with falling raindrops and soft bokeh light reflections acting as foreground barrier layer, ZERO people",
  },
  {
    rx: /موقف(?:\s+ال?سيارات)?|مرآب|كراج|جراج|\b(?:parking\s*(?:lot|garage|deck|area)?|car\s*park|garage)\b/i,
    name: "موقف السيارات الخارجي",
    category: "side-landmark",
    descriptionAr: "موقف سيارات خارجي أو مرآب بأرضية إسفلتية مخططة وأعمدة إضاءة خافتة ومساحات وقوف فارغة",
    englishDesc: "Exterior urban parking lot / underground garage edge with painted asphalt bays, concrete pillars, dim overhead sodium street lights, clean environmental reference study, ZERO people",
  },
  {
    rx: /شارع\s*(?:فرعي|جانبي|خلفي|رئيسي|مظلم|مهجور)?|رصيف(?:\s+ال?شارع)?|طريق\s*جانبي|\b(?:side\s+street|back\s+street|sidewalk|curb|pavement)\b/i,
    name: "الشارع الفرعي والرصيف",
    category: "side-landmark",
    descriptionAr: "شارع فرعي حضري برصيف حجري وأعمدة إنارة ولافتات صامتة دون نصوص وممرات جانبية",
    englishDesc: "Quiet urban side street with damp stone curb, narrow sidewalk, dim streetlamp pools, blank facade silhouettes, crisp architectural reference study, ZERO people, ZERO readable text",
  },
  {
    rx: /درج|سلم(?:\s+طوارئ|\s+خلفي|\s+معدني|\s+خارجي)?|سلالم|\b(?:stair(?:case|well|s)?|fire\s+escape)\b/i,
    name: "الدرج / سلم الطوارئ",
    category: "side-landmark",
    descriptionAr: "سلالم جانبية أو درج طوارئ معدني/إسمنتي بدرابزين واضح يربط بين مستويين",
    englishDesc: "Concrete or rusted metal stairwell / fire escape stairs with handrail leading between floors, crisp architectural perspective study, ZERO people",
  },
  {
    rx: /مصعد|أسانسير|\b(?:elevator|lift)\b/i,
    name: "المصعد والردهة المجاورة",
    category: "side-landmark",
    descriptionAr: "باب مصعد معدني مع إضاءة علوية باردة وإطار ردهة ضيق يفصل الداخل عن الخارج",
    englishDesc: "Brushed steel elevator doors and compact landing frame with cool overhead light strip, clean interior architectural reference, ZERO people, ZERO readable text",
  },
  {
    rx: /سطح(?:\s+ال?مبنى)?|شرف[ةه]|بلكون[ةه]|\b(?:rooftop|balcony|terrace)\b/i,
    name: "السطح / الشرفة الخارجية",
    category: "side-landmark",
    descriptionAr: "سطح مبنى أو شرفة خارجية بسور معدني وخلفية أفق المدينة الليلي أو النهاري",
    englishDesc: "Urban building rooftop edge or balcony with safety railing overlooking distant skyline, clean environmental study, ZERO people",
  },
  {
    rx: /مدخل(?:\s+خلفي|\s+جانبي|\s+ال?مبنى|\s+رئيسي)?|بوابة\s*الدخول|واجهة\s*ال?مبنى|\b(?:back\s+entrance|side\s+entrance|building\s+entrance|lobby\s+door)\b/i,
    name: "المدخل الجانبي / الواجهة",
    category: "side-landmark",
    descriptionAr: "مدخل خارجي جانبي أو خلفي للمبنى بمظلة بسيطة وإضاءة مدخل ودرجات قليلة",
    englishDesc: "Exterior side building entrance with short concrete steps, metal overhang awning, dim doorway sconce light, clean architectural study, ZERO people, ZERO text",
  },
  {
    rx: /جسر|نفق|كوبري|ساح[ةه]\s*خارجي[ةه]|\b(?:bridge|tunnel|overpass|plaza|courtyard)\b/i,
    name: "المعبر / الساحة الخارجية",
    category: "side-landmark",
    descriptionAr: "جسر أو نفق أو ساحة خارجية واسعة تؤسس لانتقال الشخصيات بين موقعين",
    englishDesc: "Atmospheric urban overpass, underpass tunnel, or open stone courtyard serving as transition landmark between locations, crisp architectural study, ZERO people",
  },
];

export function detectPhysicalBarrierFromText(rawText: string): {
  type: "none" | "glass-partition" | "iron-gate" | "window-rain" | "doorway" | "crowd-foreground" | "shadow-beam";
  labelAr?: string;
  continuityRuleEn?: string;
  reflective?: boolean;
} {
  const t = (rawText || "").toLowerCase();
  if (/فاصل\s*زجاج|خلف\s*زجاج|زجاج\s*فاصل|glass\s*partition|glass\s*barrier/.test(t)) {
    return {
      type: "glass-partition",
      labelAr: "فاصل زجاجي",
      continuityRuleEn: "Keep clear tempered glass partition physically separating foreground and background subjects across camera cuts; preserve subtle reflection and never merge characters through the glass.",
      reflective: true,
    };
  }
  if (/نافذ[ةه]|شباك|مطر.*زجاج|window.*rain|rain.*window|glass.*rain/.test(t)) {
    return {
      type: "window-rain",
      labelAr: "نافذة / زجاج ومطر",
      continuityRuleEn: "Render rain-streaked glass windowpane as a persistent foreground optical barrier with soft reflections; keep interior/exterior character positions locked.",
      reflective: true,
    };
  }
  if (/بواب[ةه]\s*(?:حديد|صدئ|جانبي)|باب\s*حديد|iron\s*gate|rusted\s*gate|steel\s*door/.test(t)) {
    return {
      type: "iron-gate",
      labelAr: "بوابة معدنية / صدئة",
      continuityRuleEn: "Maintain heavy iron/rusted gate clearly dividing outside alley and inside space; keep entry direction consistent across shots.",
      reflective: false,
    };
  }
  if (/إطار\s*باب|مدخل|عتب[ةه]|doorway|door\s*frame|threshold/.test(t)) {
    return {
      type: "doorway",
      labelAr: "إطار باب / مدخل",
      continuityRuleEn: "Use doorway frame as a natural spatial divider framing inside vs outside depth consistently.",
      reflective: false,
    };
  }
  if (/حشد|جمهور|مصورين|crowd|silhouette.*foreground|onlookers/.test(t)) {
    return {
      type: "crowd-foreground",
      labelAr: "حشد أمامي",
      continuityRuleEn: "Keep dark foreground crowd silhouettes framing lower corners to create voyeuristic depth around the focal subject.",
      reflective: false,
    };
  }
  if (/ظل\s*قاطع|عتم[ةه]|شعاع\s*ضوء|shadow\s*beam|light\s*shaft|rim\s*light\s*dark/.test(t)) {
    return {
      type: "shadow-beam",
      labelAr: "حاجز ضوئي / ظل",
      continuityRuleEn: "Maintain dramatic chiaroscuro light shaft dividing lit subject from deep dark negative space.",
      reflective: false,
    };
  }
  return { type: "none" };
}

export function extractDynamicSceneAssetsFromText(rawText: string): Array<{
  name: string;
  category: "side-landmark" | "physical-barrier" | "vehicle" | "prop" | "light-source";
  descriptionAr: string;
  englishDesc: string;
}> {
  const text = (rawText || "").trim();
  if (!text) return [];
  const found: Array<{
    name: string;
    category: "side-landmark" | "physical-barrier" | "vehicle" | "prop" | "light-source";
    descriptionAr: string;
    englishDesc: string;
  }> = [];
  const seen = new Set<string>();
  for (const pat of UNIVERSAL_DYNAMIC_PATTERNS) {
    if (!pat.rx.test(text)) continue;
    if (seen.has(pat.name)) continue;
    seen.add(pat.name);
    found.push({
      name: pat.name,
      category: pat.category,
      descriptionAr: pat.descriptionAr,
      englishDesc: pat.englishDesc,
    });
  }
  return found;
}

export function detectMissingSubLandmarksForChapter(
  project: StudioProject,
  chapter: ChapterEntry,
): Array<{ envId: string; subLandmark: SubLandmarkRef }> {
  const results: Array<{ envId: string; subLandmark: SubLandmarkRef }> = [];
  const seenKeys = new Set<string>();

  // 1) First include any dynamic draft-aligned sub-landmarks already registered on environments
  //    that belong to this chapter (or bound by panel.subLandmarkId) and still lack referenceUrl.
  const usedEnvIds = new Set<string>(
    (chapter.panels || []).map((p) => p.environmentId).filter(Boolean),
  );
  const boundSubIds = new Set<string>(
    (chapter.panels || []).map((p) => p.subLandmarkId || "").filter(Boolean),
  );
  for (const env of project.environments || []) {
    for (const sl of env.subLandmarks || []) {
      if (sl.referenceUrl) continue;
      const matchesChapter =
        (Array.isArray(sl.chapterNumbers) && sl.chapterNumbers.includes(chapter.number)) ||
        boundSubIds.has(sl.id) ||
        (sl.isDetailRef && usedEnvIds.has(env.id));
      if (!matchesChapter) continue;
      const dedupeKey = `${env.id}::${sl.name}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      results.push({ envId: env.id, subLandmark: sl });
    }
  }

  // Also inspect chapter plan scenes directly (even before storyboard panels exist)
  const sceneBoundSubIds = new Set<string>(
    (chapter.plan?.scenes || []).flatMap((sc) => sc.sideLandmarkIds || []),
  );
  for (const env of project.environments || []) {
    for (const sl of env.subLandmarks || []) {
      if (sl.referenceUrl) continue;
      if (!sceneBoundSubIds.has(sl.id)) continue;
      const dedupeKey = `${env.id}::${sl.name}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      results.push({ envId: env.id, subLandmark: sl });
    }
  }

  for (const panel of chapter.panels || []) {
    const env = project.environments.find((e) => e.id === panel.environmentId);
    if (!env) continue;
    const matchedScene = (chapter.plan?.scenes || [])[Math.max(0, (panel.sceneIndex || 1) - 1)];
    const haystack = [
      panel.action,
      panel.englishVisualPrompt,
      panel.handAndPropAction,
      matchedScene?.conflict,
      matchedScene?.entryTransition,
      matchedScene?.sideLandmarkNotes,
      ...(matchedScene?.requiredProps || []),
    ]
      .filter(Boolean)
      .join(" ");

    for (const pat of SUB_LANDMARK_PATTERNS) {
      if (!pat.rx.test(haystack)) continue;
      const dedupeKey = `${env.id}::${pat.name}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const alreadyExists = (env.subLandmarks || []).some(
        (sl) => sl.name === pat.name && Boolean(sl.referenceUrl),
      );
      if (alreadyExists) continue;

      const existingEntry = (env.subLandmarks || []).find((sl) => sl.name === pat.name);
      results.push({
        envId: env.id,
        subLandmark: existingEntry || {
          id: `sublm-${env.id}-${pat.name.replace(/\s+/g, "-")}`.slice(0, 48),
          name: pat.name,
          descriptionAr: pat.descriptionAr,
          descriptionEn: pat.englishDesc,
          englishDesc: pat.englishDesc,
          parentEnvironmentId: env.id,
          category: /زجاج|باب|بوابة/.test(pat.name) ? "physical-barrier" : "side-landmark",
          referenceUrl: null,
          locked: true,
          isDetailRef: true,
          chapterNumbers: [chapter.number],
        },
      });
    }

    // 3) Universal dynamic extraction for vehicles, side landmarks, glowing props & physical barriers
    for (const asset of extractDynamicSceneAssetsFromText(haystack)) {
      const dedupeKey = `${env.id}::${asset.name}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      const alreadyExists =
        (env.subLandmarks || []).some(
          (sl) => sl.name === asset.name && Boolean(sl.referenceUrl),
        ) || Boolean(findReusableSubLandmark(asset.name, env.subLandmarks, 0.7));
      if (alreadyExists) continue;
      const existingEntry = (env.subLandmarks || []).find((sl) => sl.name === asset.name);
      results.push({
        envId: env.id,
        subLandmark: existingEntry || {
          id: `sublm-${env.id}-${asset.category}-${asset.name.replace(/[^\w\u0600-\u06FF]+/g, "-")}`.slice(0, 56),
          name: asset.name,
          descriptionAr: asset.descriptionAr,
          descriptionEn: asset.englishDesc,
          englishDesc: asset.englishDesc,
          parentEnvironmentId: env.id,
          category: asset.category,
          referenceUrl: null,
          locked: true,
          isDetailRef: true,
          chapterNumbers: [chapter.number],
        },
      });
    }
  }

  return results;
}
