import {
  buildLightVectorPromptClause,
  buildWearLedgerPromptClause,
  inferSceneLightVectorLocal,
} from "./artDirectionEngine";
import { inferCharacterGender, inferEntityType } from "./bibleExtractor";
import {
  resolveActiveOutfitForChapter,
  resolveEnvironmentAngleForPanel,
  resolveEnvironmentThreeAngleDirectives,
} from "./chapterAutoBinder";
import {
  buildImageNegativeGuardrail,
  buildImagePositiveGuardrail,
  resolveGuardrails,
} from "./contentGuardrails";
import {
  buildAdvancedStyleDirectives,
  buildPoseAnatomyLock,
  prioritizePanelCharacters,
} from "./promptCompiler";
import {
  sanitizePositivePromptToPureEnglish,
  toPureEnglishVisualText,
  transliterateArabicNameToLatin,
} from "./promptHygiene";
import {
  buildPhysicalBarrierPromptClause,
  derivePanelDirectionDefaults,
} from "./smartChapterDirector";
import {
  isScreenFacingRequired,
  resolveProjectStyleContract,
  sanitizeStyleTextForContract,
} from "./styleContract";
import { buildDynamicCinematicDirective } from "./cinematicDirection";
import type { ChapterEntry, StoryboardPanel, StudioProject } from "../types/studio";

export interface SequenceStripPromptResult {
  fullPrompt: string;
  compactPrompt: string;
  negativePrompt: string;
  panelCount: 2 | 3;
  leadCharacterIds: string[];
  environmentId: string;
  environmentAngle: "establishing" | "reverse" | "depth";
}

function summarizeStripFrameEnglish(
  panel: StoryboardPanel,
  project: StudioProject,
  prevPanel?: StoryboardPanel,
): string {
  const shot = toPureEnglishVisualText(panel.shotType, "medium shot");
  const angle = toPureEnglishVisualText(panel.cameraAngle, "eye-level angle");
  const visualRaw =
    toPureEnglishVisualText(panel.englishVisualPrompt) ||
    toPureEnglishVisualText(panel.action, "dramatic character reaction beat");
  const action = toPureEnglishVisualText(panel.action);
  const lighting = toPureEnglishVisualText(panel.lighting);
  const charNames = prioritizePanelCharacters(project, panel, 2)
    .map((c) => transliterateArabicNameToLatin(c.canonicalName))
    .filter(Boolean);
  const poseLock = buildPoseAnatomyLock(panel, prevPanel);
  const dir = derivePanelDirectionDefaults(panel, prevPanel || null);
  const barrierClause = buildPhysicalBarrierPromptClause(dir.physicalBarrier);

  const parts = [
    `${shot}, ${angle}`,
    charNames.length > 0 ? `featuring ${charNames.join(" and ")}` : "focused scene view",
    visualRaw,
    action && action !== visualRaw ? `beat action: ${action}` : "",
    poseLock.compactPoseCue ? poseLock.compactPoseCue : "",
    barrierClause ? `Barrier: ${barrierClause}` : "",
    lighting ? `lighting: ${lighting}` : "",
  ].filter(Boolean);

  return sanitizePositivePromptToPureEnglish(parts.join(", "));
}

/**
 * Picks up to 3 consecutive candidate panels starting from `startPanelId` (or first pending panels)
 * that belong to the same scene/location for coherent 1-call vertical strip generation.
 */
export function pickSequenceCandidatePanels(
  chapter: ChapterEntry,
  startPanelId?: string,
  maxCount: 2 | 3 = 3,
): StoryboardPanel[] {
  const panels = chapter.panels || [];
  if (panels.length === 0) return [];

  let startIdx = startPanelId ? panels.findIndex((p) => p.id === startPanelId) : -1;
  if (startIdx < 0) {
    startIdx = panels.findIndex((p) => !p.imageUrl);
  }
  if (startIdx < 0) startIdx = 0;

  const anchor = panels[startIdx];
  const group: StoryboardPanel[] = [anchor];
  for (let i = startIdx + 1; i < panels.length && group.length < maxCount; i++) {
    const next = panels[i];
    // Prefer panels in the same location or same scene for seamless lighting/palette strip continuity
    if (
      next.environmentId === anchor.environmentId ||
      next.sceneIndex === anchor.sceneIndex ||
      group.length === 1
    ) {
      group.push(next);
    } else {
      break;
    }
  }
  return group;
}

/**
 * Generates 2 deterministic continuation dialogue/reaction beats immediately following an anchor panel
 * so authors can expand short chapters (e.g. 13 panels -> 25-35 panels) cleanly in 1 click.
 */
export function buildContinuationBeatsDraft(
  anchorPanel: StoryboardPanel,
  count: 1 | 2 = 2,
): StoryboardPanel[] {
  const makeId = (suffix: string) =>
    `pan-ext-${Date.now().toString(36)}-${suffix}-${Math.random().toString(36).slice(2, 6)}`;

  const reactionBeat: StoryboardPanel = {
    ...anchorPanel,
    id: makeId("react"),
    orderIndex: anchorPanel.orderIndex + 1,
    shotType: "لقطة متوسطة قريبة",
    cameraAngle: "زاوية مستوى العين مائلة قليلًا",
    action: `رد فعل مباشر وحوار متابع بعد اللقطة السابقة: ${anchorPanel.resultingState || anchorPanel.action}`.slice(
      0,
      240,
    ),
    priorState: anchorPanel.resultingState || anchorPanel.action,
    resultingState: "تفاعل الشخصية واستعدادها للخطوة التالية في نفس المكان",
    englishVisualPrompt: sanitizePositivePromptToPureEnglish(
      `Medium close-up reaction beat continuing immediately from previous shot in same location, tense facial expression and subtle gesture, ${toPureEnglishVisualText(anchorPanel.lighting, "consistent dramatic interior lighting")}`,
    ),
    imageUrl: null,
    imageUpdatedAt: undefined,
    panelFormat: anchorPanel.panelFormat === "splash" ? "vertical" : anchorPanel.panelFormat,
    gutterAfter: "tight",
    approvalStatus: "pending",
    seed: (anchorPanel.seed || 420000) + 17,
    bubbles: [],
    qualityAudit: undefined,
    gateStatus: undefined,
    recoveryStrategy: undefined,
    autoRetryCount: 0,
  };

  if (count === 1) return [reactionBeat];

  const followUpBeat: StoryboardPanel = {
    ...anchorPanel,
    id: makeId("reply"),
    orderIndex: anchorPanel.orderIndex + 2,
    shotType: "لقطة قريبة",
    cameraAngle: "زاوية عكسية خفيفة",
    action: `نظرة حاسمة وتثبيت للموقف الحواري في نفس الخلفية: ${anchorPanel.action}`.slice(0, 240),
    priorState: reactionBeat.resultingState,
    resultingState: "تثبيت التوتر البصري والانتقال السلس للمشهد التالي",
    englishVisualPrompt: sanitizePositivePromptToPureEnglish(
      `Intense close-up counter-beat in the exact same location, focused eyes and atmospheric rim lighting, ${toPureEnglishVisualText(anchorPanel.lighting, "consistent dramatic interior lighting")}`,
    ),
    imageUrl: null,
    imageUpdatedAt: undefined,
    panelFormat: anchorPanel.panelFormat === "splash" ? "vertical" : anchorPanel.panelFormat,
    gutterAfter: anchorPanel.gutterAfter || "normal",
    approvalStatus: "pending",
    seed: (anchorPanel.seed || 420000) + 34,
    bubbles: [],
    qualityAudit: undefined,
    gateStatus: undefined,
    recoveryStrategy: undefined,
    autoRetryCount: 0,
  };

  return [reactionBeat, followUpBeat];
}

/**
 * Compiles a 100% pure-English prompt for rendering 2 or 3 consecutive manhwa panels stacked vertically
 * inside one master image separated by crisp #FFFFFF gutters, strictly locked to the 13-panel 2D cel-shaded manhwa style.
 */
export function buildThreePanelSequencePrompt(
  project: StudioProject,
  chapter: ChapterEntry,
  panels: StoryboardPanel[],
): SequenceStripPromptResult {
  const activePanels = panels.slice(0, 3);
  const panelCount: 2 | 3 = activePanels.length <= 2 ? 2 : 3;
  const anchorPanel = activePanels[0];

  const envObj =
    project.environments.find((e) => e.id === anchorPanel?.environmentId) || project.environments[0];
  const envAngle = anchorPanel
    ? resolveEnvironmentAngleForPanel(
        anchorPanel.shotType,
        anchorPanel.cameraAngle,
        anchorPanel.blockingAxis,
        anchorPanel.action,
      )
    : "establishing";

  const seenCharIds = new Set<string>();
  const leadCharIds: string[] = [];
  for (const pan of activePanels) {
    for (const c of prioritizePanelCharacters(project, pan, 2)) {
      if (!seenCharIds.has(c.id)) {
        seenCharIds.add(c.id);
        leadCharIds.push(c.id);
      }
    }
  }

  const activeChars = leadCharIds
    .slice(0, 2)
    .map((cid) => project.characters.find((c) => c.id === cid))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const charRosterDesc = activeChars
    .map((c) => {
      const latin = transliterateArabicNameToLatin(c.canonicalName);
      const et = inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook);
      const ageBuild = toPureEnglishVisualText(`${c.visualFixed.ageLook || ""} ${c.visualFixed.build || ""}`, "");
      const hair = toPureEnglishVisualText(c.visualFixed.hair, "distinct styled anime hair");
      const eyes = toPureEnglishVisualText(c.visualFixed.faceAndEyes, "sharp luminous anime eyes");
      const marks = toPureEnglishVisualText(c.visualFixed.marks, "");
      const activeOutfit = resolveActiveOutfitForChapter(
        project.outfits || [],
        c.id,
        chapter.number,
      );
      const outfit = toPureEnglishVisualText(
        `${activeOutfit?.frontDesc || ""} ${activeOutfit?.materialsAndColors || ""}`.trim() ||
          c.visualFixed.palette,
        "consistent character outfit",
      );
      const refHint =
        et === "human" && c.portraitUrl
          ? "match attached character sheet 1:1 in clean flat 2D anime cel lineart"
          : ageBuild;
      return `${latin} (${[refHint, hair, eyes, marks && marks.toLowerCase() !== "none" ? marks : "", `wearing ${outfit}`].filter(Boolean).join("; ")})`;
    })
    .join(" | ");

  const envName = envObj
    ? toPureEnglishVisualText(envObj.englishDesc || envObj.name, "consistent architectural setting")
    : "consistent architectural manhwa interior";
  const resolvedStripAngles = envObj ? resolveEnvironmentThreeAngleDirectives(envObj, project) : null;
  const activeStripAngleSpecEn = resolvedStripAngles?.en[envAngle] || "";

  const styleContract = resolveProjectStyleContract(project);
  const advStyle = buildAdvancedStyleDirectives(project.styleProfile.advanced);
  const sanitizedStyleRaw = sanitizeStyleTextForContract(
    `${project.styleProfile.lineworkAndTone || ""} ${project.styleProfile.colorPaletteDesc || ""}`,
    styleContract,
  );
  const styleProfileRaw = toPureEnglishVisualText(
    sanitizedStyleRaw,
    styleContract.positiveArtCueEn,
  );
  const guardrails = resolveGuardrails(project);
  const charTargets = activeChars
    .filter((c) => inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook) === "human")
    .map((c) => ({
      name: c.canonicalName,
      gender: inferCharacterGender(c.canonicalName, c.role, c.gender),
    }));
  const guardrailPositive = buildImagePositiveGuardrail(guardrails, charTargets);
  const guardrailNegative = buildImageNegativeGuardrail(guardrails);

  const matchedScene =
    chapter.plan?.scenes && chapter.plan.scenes.length > 0
      ? chapter.plan.scenes[
          Math.min(chapter.plan.scenes.length - 1, Math.max(0, (anchorPanel?.sceneIndex || 1) - 1))
        ]
      : undefined;
  const dynamicCinematic = anchorPanel
    ? buildDynamicCinematicDirective({
        styleContract,
        panel: anchorPanel,
        env: envObj,
        scene: matchedScene,
        hasArtStyleRef: Boolean(project.artStyleReferenceUrl),
        resolvedEnvAngle: envAngle,
      })
    : null;
  const flat2dManhwaLock = dynamicCinematic
    ? `STRICT 2D KOREAN ANIME MANHWA STYLE (${styleContract.family}): ${dynamicCinematic.directiveEn}`
    : `STRICT 2D KOREAN ANIME MANHWA STYLE (${styleContract.family}): ${styleContract.positiveArtCueEn}. ${styleContract.lightingCueEn}.`;
  const flat2dManhwaLockCompact = dynamicCinematic
    ? dynamicCinematic.compactDirectiveEn
    : `2D Korean manhwa cel-shaded finish (${styleContract.family}): ${styleContract.positiveArtCueEn}.`;
  const lightVector = matchedScene ? matchedScene.lightVector || inferSceneLightVectorLocal(matchedScene) : undefined;
  const lightVectorCue = buildLightVectorPromptClause(lightVector, {
    preserveEnvPalette: chapter.colorScriptEnabled !== true,
  });
  const wearLedgerCue = buildWearLedgerPromptClause(project, chapter.number || 1, leadCharIds);
  const styleRefGrammar = chapter.actionRefNote?.trim()
    ? `STYLE GRAMMAR: ${toPureEnglishVisualText(chapter.actionRefNote, "")}.`
    : "";

  const slotNames =
    panelCount === 2
      ? ["TOP PANEL (FRAME 1)", "BOTTOM PANEL (FRAME 2)"]
      : ["TOP PANEL (FRAME 1)", "MIDDLE PANEL (FRAME 2)", "BOTTOM PANEL (FRAME 3)"];

  const frameLines = activePanels.slice(0, panelCount).map((pan, idx) => {
    const prevPan = idx > 0 ? activePanels[idx - 1] : undefined;
    const screenCue = isScreenFacingRequired(`${pan.action || ""} ${pan.handAndPropAction || ""}`)
      ? " [SCREEN FACING: illuminated front screen clearly angled toward viewer/character, NOT rear camera casing]"
      : "";
    const facialCue = pan.facialMechanics?.trim()
      ? ` [EXPRESSION: ${toPureEnglishVisualText(pan.facialMechanics, "")}]`
      : "";
    return `${slotNames[idx]}: ${summarizeStripFrameEnglish(pan, project, prevPan)}${screenCue}${facialCue}`;
  });

  const dividerRule =
    panelCount === 2
      ? "LAYOUT (SINGLE VERTICAL 2-PANEL WEBTOON STRIP): Exactly 2 balanced rectangular vertical-scroll webtoon frames stacked vertically TOP-to-BOTTOM with clear headroom for speech bubbles, separated by one clean solid pure white (#FFFFFF) horizontal gutter bar (~6% image height). ZERO decorative borders, ZERO thin black box frames bleeding outside edges."
      : "LAYOUT (SINGLE VERTICAL 3-PANEL WEBTOON STRIP): Exactly 3 crisp balanced vertical-scroll webtoon frames stacked strictly TOP, MIDDLE, BOTTOM with clean headroom, separated by two clean wide solid pure white (#FFFFFF) horizontal dividing gutter bars (~5% image height each). ZERO overlapping frames, ZERO extra sub-panels.";

  const fullPrompt = sanitizePositivePromptToPureEnglish(
    [
      dividerRule,
      flat2dManhwaLock,
      `ART STYLE: ${styleProfileRaw}${advStyle.compactCue ? `, ${advStyle.compactCue}` : ""}.`,
      ...advStyle.detailBlock,
      styleRefGrammar,
      guardrailPositive,
      `SHARED CONTINUITY: Exact same character identity, garments, colors, and ${envName} lighting across all ${panelCount} stacked frames.`,
      charRosterDesc ? `CAST LOCK: ${charRosterDesc}.` : "",
      wearLedgerCue,
      lightVectorCue,
      `LOCATION LOCK: ${envName} (${envAngle} camera view)${activeStripAngleSpecEn ? ` — ${activeStripAngleSpecEn.slice(0, 180)}` : ""}.`,
      ...frameLines,
      "STRICT CLEAN ART ONLY: ZERO speech bubbles, ZERO text, ZERO Arabic/English/Korean typography, ZERO panel numbers, ZERO watermarks.",
    ]
      .filter(Boolean)
      .join(" "),
  );

  const compactPrompt = sanitizePositivePromptToPureEnglish(
    [
      `Vertical ${panelCount}-panel stacked 2D Korean manhwa webtoon strip separated by crisp pure white (#FFFFFF) horizontal gutters.`,
      flat2dManhwaLockCompact,
      charRosterDesc ? `Cast: ${charRosterDesc}.` : "",
      wearLedgerCue,
      lightVectorCue,
      `Setting (${envAngle}): ${envName}${activeStripAngleSpecEn ? ` (${activeStripAngleSpecEn.slice(0, 110)})` : ""}.`,
      ...frameLines,
      `Style: ${styleProfileRaw}${advStyle.compactCue ? `, ${advStyle.compactCue}` : ""}. NO text, NO speech bubbles, NO numbers.`,
    ]
      .filter(Boolean)
      .join(" "),
  ).slice(0, 1800);

  const negativePrompt = [
    toPureEnglishVisualText(project.styleProfile.negativeGlobal, ""),
    styleContract.negativeLeaksEn,
    guardrailNegative,
    ...advStyle.negative,
    "semi-realistic, photorealistic, realistic skin pores, 3D volumetric render, painterly oil rendering, soft airbrushed gradients, blurred digital painting, realistic fabric noise, western comic crosshatch realism",
    "speech bubbles, dialogue text, captions, sound effects letters, panel numbers, arabic text, english text, korean text, overlapping frames, collage chaos, blurry faces, extra limbs, inconsistent outfit, watermark, signature",
  ]
    .filter(Boolean)
    .join(", ");

  return {
    fullPrompt,
    compactPrompt,
    negativePrompt,
    panelCount,
    leadCharacterIds: leadCharIds.slice(0, 2),
    environmentId: envObj?.id || "",
    environmentAngle: envAngle,
  };
}
