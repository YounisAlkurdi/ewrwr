import {
  enrichEnvironmentDetailsLocally,
  inferCharacterGender,
  inferEntityType,
  normalizeArabicEntityKey,
} from "./bibleExtractor";
import {
  buildImageNegativeGuardrail,
  buildImagePositiveGuardrail,
  resolveGuardrails,
} from "./contentGuardrails";
import { buildRichEnvironmentVisualCue, translateArabicVisualCues } from "./motionLibrary";
import {
  resolveCleanEnglishField,
  sanitizePositivePromptToPureEnglish,
  toPureEnglishVisualText,
} from "./promptHygiene";
import { resolveProjectStyleContract, sanitizeStyleTextForContract } from "./styleContract";
import type {
  ChapterEntry,
  CharacterEntry,
  EnvironmentAngleDescriptions,
  EnvironmentEntry,
  OutfitVersion,
  StoryboardPanel,
  StudioProject,
} from "../types/studio";

export function resolveActiveOutfitForChapter(
  outfits: OutfitVersion[],
  characterId: string,
  chapterNumber: number,
): OutfitVersion | undefined {
  const charOutfits = outfits.filter((o) => o.characterId === characterId);
  if (charOutfits.length === 0) return undefined;

  const isGen = (label: string | undefined) => /^(الزي الافتتاحي|الزي الأساسي)/i.test((label || "").trim()) ? 1 : 0;
  const valid = charOutfits
    .filter(
      (o) =>
        o.validFromChapter <= chapterNumber &&
        (o.validToChapter === null || chapterNumber <= o.validToChapter),
    )
    .sort((a, b) => {
      if (b.validFromChapter !== a.validFromChapter) {
        return b.validFromChapter - a.validFromChapter;
      }
      return isGen(a.label) - isGen(b.label);
    });

  if (valid[0]) return valid[0];

  const fallbackPrior = charOutfits
    .filter((o) => o.validFromChapter <= chapterNumber)
    .sort((a, b) => {
      if (b.validFromChapter !== a.validFromChapter) {
        return b.validFromChapter - a.validFromChapter;
      }
      return isGen(a.label) - isGen(b.label);
    });

  return fallbackPrior[0] || charOutfits.find((o) => isGen(o.label) === 0) || charOutfits[0];
}

function textMentionsCharacter(normText: string, char: CharacterEntry): boolean {
  if (!normText) return false;
  const canonical = normalizeArabicEntityKey(char.canonicalName);
  if (canonical && normText.includes(canonical)) return true;

  for (const alias of Array.isArray(char.aliases) ? char.aliases : []) {
    const aKey = normalizeArabicEntityKey(alias);
    if (aKey.length >= 2 && normText.includes(aKey)) return true;
  }

  const firstToken = canonical.split(" ")[0];
  if (firstToken && firstToken.length >= 2 && normText.includes(firstToken)) {
    return true;
  }
  return false;
}

function matchEnvironmentForPanel(
  environments: EnvironmentEntry[],
  currentEnvId: string,
  sceneLocationName: string | undefined,
  actionText: string,
): string {
  const normAction = normalizeArabicEntityKey(actionText);
  const normSceneLoc = normalizeArabicEntityKey(sceneLocationName || "");

  if (normSceneLoc) {
    const byScene = environments.find((e) => {
      const ek = normalizeArabicEntityKey(e.name);
      return ek === normSceneLoc || ek.includes(normSceneLoc) || normSceneLoc.includes(ek);
    });
    if (byScene) return byScene.id;
  }

  if (normAction) {
    const byAction = environments.find((e) => {
      const ek = normalizeArabicEntityKey(e.name);
      return ek.length >= 3 && normAction.includes(ek);
    });
    if (byAction) return byAction.id;
  }

  if (currentEnvId && environments.some((e) => e.id === currentEnvId)) {
    return currentEnvId;
  }
  return environments[0]?.id || "";
}

/**
 * Removes offscreen/screen/message/document/memory clauses before checking which
 * characters are physically present in a panel frame (prevents e.g. adding "يوسف"
 * when Tariq reads a text message "المرسلة من «يوسف»" on his phone).
 */
export function stripOffscreenMentionClauses(rawText: string): string {
  if (!rawText) return "";
  return rawText
    .replace(
      /(?:رسالة|الرسالة|رسالة\s+نصية|إشعار|اشعار|مكالمة|اتصال|بريد|وثيقة|ملف|تذكرة|صورة|تسجيل|مذكرة|تقرير|برقية)(?:\s+(?:عاجلة|مؤكدة|قديمة|مسموعة|صوتية|نصية|مرفقة|مختومة))?\s+(?:مرسلة\s+|المرسلة\s+|مكتوبة\s+|المكتوبة\s+|واردة\s+|الواردة\s+|موجهة\s+|الموجهة\s+|موقعة\s+|الموقعة\s+)?(?:من|باسم|عن|إلى|الى|لـ|ل)\s*(?:«[^»]{1,40}»|"[^"]{1,40}"|[\p{L}]{2,20}(?:\s+[\p{L}]{2,20})?)/gu,
      " ",
    )
    .replace(/(?:المرسلة|مرسلة|الواردة|واردة|الموقعة|موقعة|باسم|مكتوب\s+عليه|تحمل\s+اسم|تذكر\s+اسم|تخص|صوت)\s*(?:من\s+)?(?:«[^»]{1,40}»|"[^"]{1,40}"|[\p{L}]{2,20}(?:\s+[\p{L}]{2,20})?)/gu, " ")
    .replace(/(?:message|text|sms|email|call|notification|photo|note|document|letter|signed|from)\s+(?:from|by|of|sent\s+by)\s+[A-Za-z«»"'][\w\s«»"']{1,30}/gi, " ")
    .replace(/(?:تمهيد[اًًا]?\s+(?:للمشهد|للقطة|للفصل|لظهور|لدخول|للقاء)|في\s+المشهد\s+التالي|لاحق[اًًا]?\s+يظهر|في\s+انتظار\s+وصول)[^.,،;؛\n]{0,60}/gu, " ")
    .replace(/«[^»]{1,40}»/g, (m) => {
      // Quoted short proper names inside visual action are commonly screen labels; keep plain text outside quotes
      return rawText.includes("رسالة") || rawText.includes("شاشة") || rawText.includes("هاتف") || rawText.includes("وثيقة") || rawText.includes("ملف")
        ? " "
        : m;
    });
}

function isNameInList(list: string[] | undefined, char: CharacterEntry): boolean {
  if (!Array.isArray(list) || list.length === 0) return false;
  const normChar = normalizeArabicEntityKey(char.canonicalName);
  const firstToken = normChar.split(" ")[0];
  return list.some((raw) => {
    const k = normalizeArabicEntityKey(raw);
    if (!k) return false;
    if (k === normChar) return true;
    if ((Array.isArray(char.aliases) ? char.aliases : []).some((a) => normalizeArabicEntityKey(a) === k)) return true;
    if (firstToken && firstToken.length >= 2 && (k === firstToken || k.startsWith(`${firstToken} `) || normChar.startsWith(`${k} `))) {
      return true;
    }
    return false;
  });
}

/**
 * Extracts character names that appear strictly inside offscreen/phone/message clauses
 * of a text block (e.g., "الرسالة النصية المرسلة من «يوسف»").
 */
export function extractOffscreenMentionedCharacters(
  characters: CharacterEntry[],
  text: string,
): string[] {
  if (!text) return [];
  const stripped = stripOffscreenMentionClauses(text);
  const normRaw = normalizeArabicEntityKey(text);
  const normStripped = normalizeArabicEntityKey(stripped);
  const offscreenNames: string[] = [];
  for (const c of characters) {
    if (textMentionsCharacter(normRaw, c) && !textMentionsCharacter(normStripped, c)) {
      offscreenNames.push(c.canonicalName);
    }
  }
  return Array.from(new Set(offscreenNames));
}

/**
 * Detects ghost-cast characters: IDs included in panel.characterIds that actually appear
 * only in offscreen/message/phone overlays or explicitly in offscreenCharacterNames.
 */
export function detectGhostCastIssues(
  project: StudioProject,
  panel: StoryboardPanel,
): { charId: string; charName: string; reasonAr: string }[] {
  const issues: { charId: string; charName: string; reasonAr: string }[] = [];
  const visualCombined = [
    panel.action,
    panel.priorState,
    panel.resultingState,
    panel.poseDirective || "",
    panel.handAndPropAction || "",
  ].join(" ");
  const strippedVisual = normalizeArabicEntityKey(stripOffscreenMentionClauses(visualCombined));
  const rawVisual = normalizeArabicEntityKey(visualCombined);
  const overlayText = normalizeArabicEntityKey(
    (panel.screenOverlays || []).map((ov) => `${ov.title || ""} ${ov.bodyAr || ""}`).join(" "),
  );
  const bubbleTexts = normalizeArabicEntityKey((panel.bubbles || []).map((b) => b.text).join(" "));
  const explicitOffscreen = panel.offscreenCharacterNames || [];

  for (const charId of panel.characterIds || []) {
    const ch = project.characters.find((c) => c.id === charId);
    if (!ch) continue;
    if ((panel.handsOnlyCharacterIds || []).includes(charId)) continue;

    if (isNameInList(explicitOffscreen, ch)) {
      issues.push({
        charId,
        charName: ch.canonicalName,
        reasonAr: `«${ch.canonicalName}» مصنّف كمذكور خارج الكادر / عبر رسالة لكنه موجود داخل الحاضرين بصرياً.`,
      });
      continue;
    }

    const inStrippedVisual = textMentionsCharacter(strippedVisual, ch);
    const inRawVisual = textMentionsCharacter(rawVisual, ch);
    const inOverlay = textMentionsCharacter(overlayText, ch);
    const inBubbleBody = textMentionsCharacter(bubbleTexts, ch);
    const isDirectSpeechSpeaker = (panel.bubbles || []).some(
      (b) => b.kind === "speech" && textMentionsCharacter(normalizeArabicEntityKey(b.speaker || ""), ch) && !/هاتف|اتصال|رسالة|phone|offscreen/i.test(b.speaker || ""),
    );

    if (!inStrippedVisual && !isDirectSpeechSpeaker && (inRawVisual || inOverlay || inBubbleBody)) {
      issues.push({
        charId,
        charName: ch.canonicalName,
        reasonAr: `«${ch.canonicalName}» مذكور داخل رسالة/شاشة أو حوار فقط وليس حاضراً جسدياً في الكادر.`,
      });
    }
  }
  return issues;
}

/**
 * Automatically binds characters physically present in the chapter/scene/panel,
 * excludes offscreen/screen-message names (preventing ghost casting),
 * selects each character's active outfit for the current chapter number,
 * and maps matching locations so every panel carries its portrait & location references.
 */
export function autoBindPanelsToChapterBible(
  project: StudioProject,
  chapterNumber: number,
  chapterPlan: ChapterEntry["plan"],
  panels: StoryboardPanel[],
): { panels: StoryboardPanel[]; boundCharactersCount: number; boundOutfitsCount: number; strippedGhostCount: number } {
  let boundCharactersCount = 0;
  let boundOutfitsCount = 0;
  let strippedGhostCount = 0;

  const updated = panels.map((panel) => {
    const scene =
      chapterPlan.scenes[Math.max(0, (panel.sceneIndex || 1) - 1)] ||
      chapterPlan.scenes[0];

    const visualRawText = [
      panel.action,
      panel.priorState,
      panel.resultingState,
      panel.poseDirective || "",
      panel.handAndPropAction || "",
    ].join(" ");
    const visualSafeText = normalizeArabicEntityKey(stripOffscreenMentionClauses(visualRawText));
    const overlayAndScreenText = (panel.screenOverlays || [])
      .map((ov) => `${ov.title || ""} ${ov.bodyAr || ""}`)
      .join(" ");
    const offscreenDetected = extractOffscreenMentionedCharacters(
      project.characters,
      `${visualRawText} ${overlayAndScreenText}`,
    );
    const mergedOffscreenNames = Array.from(
      new Set([...(panel.offscreenCharacterNames || []), ...offscreenDetected]),
    );

    const sceneCharsText = normalizeArabicEntityKey(
      (scene?.charactersInScene || []).join(" "),
    );

    const validExistingIds = panel.characterIds.filter((id) =>
      project.characters.some((c) => c.id === id),
    );
    const detectedIds = new Set<string>();

    // Keep explicitly assigned IDs ONLY if not explicitly marked offscreen (unless hands-only)
    for (const id of validExistingIds) {
      const ch = project.characters.find((c) => c.id === id);
      if (!ch) continue;
      const isHandsOnly = (panel.handsOnlyCharacterIds || []).includes(id);
      if (!isHandsOnly && isNameInList(mergedOffscreenNames, ch)) {
        // Still allow if clearly described physically outside offscreen clauses
        if (!textMentionsCharacter(visualSafeText, ch)) {
          strippedGhostCount += 1;
          continue;
        }
      }
      detectedIds.add(id);
    }

    // Infer additional physically present characters ONLY from safe visual prose + direct in-frame speech speakers
    // NEVER scan bubbles.text or screenOverlays or offscreen/message clauses!
    for (const c of project.characters) {
      if (isNameInList(mergedOffscreenNames, c)) continue;
      if (textMentionsCharacter(visualSafeText, c)) {
        detectedIds.add(c.id);
        continue;
      }
      const speaksOnScreen = (panel.bubbles || []).some(
        (b) =>
          b.kind === "speech" &&
          !/هاتف|رسالة|اتصال|صوت\s+من|phone|call|offscreen/i.test(b.speaker || "") &&
          textMentionsCharacter(normalizeArabicEntityKey(b.speaker || ""), c),
      );
      if (speaksOnScreen) {
        detectedIds.add(c.id);
      }
    }

    // Keep hands-only characters bound so reference lock stays intact
    for (const hid of panel.handsOnlyCharacterIds || []) {
      if (project.characters.some((c) => c.id === hid)) {
        detectedIds.add(hid);
      }
    }

    // If visual text/dialogue didn't explicitly name anyone, inherit from the matching scene's cast
    // (excluding anyone flagged offscreen in this panel or scene)
    if (detectedIds.size === 0 && sceneCharsText) {
      for (const c of project.characters) {
        if (isNameInList(mergedOffscreenNames, c)) continue;
        if (isNameInList(scene?.mentionedOffscreenCharacters, c)) continue;
        if (textMentionsCharacter(sceneCharsText, c)) {
          detectedIds.add(c.id);
        }
      }
    }

    const nextCharacterIds = Array.from(detectedIds);
    if (nextCharacterIds.length > validExistingIds.length) {
      boundCharactersCount += nextCharacterIds.length - validExistingIds.length;
    }

    const nextEnvId = matchEnvironmentForPanel(
      project.environments,
      panel.environmentId,
      scene?.locationName,
      panel.action,
    );

    // Resolve valid outfit for current chapter
    let nextOutfitId = panel.outfitId;
    const currentOutfit = nextOutfitId
      ? project.outfits.find((o) => o.id === nextOutfitId)
      : undefined;
    const isCurrentOutfitExpired =
      currentOutfit &&
      currentOutfit.validToChapter !== null &&
      chapterNumber > currentOutfit.validToChapter;

    const primaryCharId = nextCharacterIds[0];
    if ((!currentOutfit || isCurrentOutfitExpired) && primaryCharId) {
      const chapterOutfit = resolveActiveOutfitForChapter(
        project.outfits,
        primaryCharId,
        chapterNumber,
      );
      if (chapterOutfit) {
        nextOutfitId = chapterOutfit.id;
        boundOutfitsCount += 1;
      }
    }

    // Build clean outfit summary covering all bound characters in frame for this chapter
    const activeOutfitSummaries = nextCharacterIds
      .map((cid) => {
        const ch = project.characters.find((c) => c.id === cid);
        const out = resolveActiveOutfitForChapter(project.outfits, cid, chapterNumber);
        if (!ch || !out) return null;
        return `${ch.canonicalName}: ${out.label} (${out.conditionState})`;
      })
      .filter((x): x is string => Boolean(x));

    const nextOutfitNotes =
      activeOutfitSummaries.length > 0
        ? activeOutfitSummaries.join(" | ")
        : panel.outfitNotes;

    const sceneTextForFx = [
      panel.action,
      panel.lighting,
      panel.colorMood,
      panel.englishVisualPrompt,
      scene?.title,
      scene?.locationName,
      scene?.timeOfDay,
    ]
      .filter(Boolean)
      .join(" ");

    const autoFx = inferAutoVfxForPanel(sceneTextForFx, panel.shotType, panel.panelFormat);
    const shouldAutoFillFx = !panel.mangaEffect || panel.mangaEffect === "none";
    const nextMangaEffect = shouldAutoFillFx && autoFx ? autoFx.effect : panel.mangaEffect;

    // Auto-attach matching transparent VFX library asset (if already generated) once per panel
    let nextLayerStack = panel.layerStack;
    if (
      autoFx?.vfxCategory &&
      (project.vfxLibrary || []).length > 0 &&
      !(panel.layerStack?.overlays || []).some((o) => o.kind === "vfx")
    ) {
      const matchedAsset = (project.vfxLibrary || []).find(
        (v) => v.category === autoFx.vfxCategory,
      );
      if (matchedAsset) {
        const prevStack = panel.layerStack || {
          backgroundUrl: panel.imageUrl,
          characters: [],
          overlays: [],
          updatedAt: new Date().toISOString(),
        };
        nextLayerStack = {
          ...prevStack,
          overlays: [
            ...prevStack.overlays,
            {
              id: `lvfx-auto-${panel.id}`,
              kind: "vfx",
              assetId: matchedAsset.id,
              label: matchedAsset.name,
              imageUrl: matchedAsset.imageUrl,
              x: 50,
              y: 50,
              scale: 1,
              rotation: 0,
              opacity: matchedAsset.defaultOpacity ?? 0.45,
              blendMode: matchedAsset.defaultBlendMode || "screen",
              zIndex: prevStack.overlays.length + 1,
            },
          ],
          updatedAt: new Date().toISOString(),
        };
      }
    }

    const matchedEnvForSub = project.environments.find((e) => e.id === nextEnvId);
    const scopedSubLandmarks = matchedEnvForSub?.subLandmarks || [];
    const sceneSideIds = scene?.sideLandmarkIds || [];
    const panelSearchBlob = `${panel.action || ""} ${panel.handAndPropAction || ""} ${panel.englishVisualPrompt || ""}`.toLowerCase();
    const sceneNotesBlob = (scene?.sideLandmarkNotes || "").toLowerCase();
    const matchedSubLandmark =
      (panel.subLandmarkId ? scopedSubLandmarks.find((sl) => sl.id === panel.subLandmarkId) : undefined) ||
      scopedSubLandmarks.find((sl) => panelSearchBlob.includes(sl.name.toLowerCase())) ||
      (sceneSideIds.length > 0 ? scopedSubLandmarks.find((sl) => sceneSideIds.includes(sl.id)) : undefined) ||
      (sceneNotesBlob ? scopedSubLandmarks.find((sl) => sceneNotesBlob.includes(sl.name.toLowerCase())) : undefined);
    const nextSubLandmarkId = matchedSubLandmark?.id;

    return {
      ...panel,
      characterIds: nextCharacterIds,
      offscreenCharacterNames: mergedOffscreenNames.length > 0 ? mergedOffscreenNames : panel.offscreenCharacterNames,
      environmentId: nextEnvId,
      subLandmarkId: nextSubLandmarkId,
      outfitId: nextOutfitId,
      outfitNotes: nextOutfitNotes,
      mangaEffect: nextMangaEffect,
      layerStack: nextLayerStack,
    };
  });

  return { panels: updated, boundCharactersCount, boundOutfitsCount, strippedGhostCount };
}

/**
 * Deterministic zero-cost VFX detector invoked when Draft/Plan binds to Storyboard panels.
 * Picks subtle atmospheric or dramatic effects without spending any image credits.
 */
export function inferAutoVfxForPanel(
  text: string,
  shotType = "",
  panelFormat = "",
): {
  effect: NonNullable<StoryboardPanel["mangaEffect"]>;
  vfxCategory?: "rain" | "smoke" | "dust" | "sparks" | "glow" | "speedlines";
} | null {
  const src = `${text} ${shotType} ${panelFormat}`;
  if (/انفجار|شرار|شرر|نار|لهب|حريق|sparks?|fire|explosion|flame/i.test(src)) {
    return { effect: "sparks", vfxCategory: "sparks" };
  }
  if (/مطر|عاصفة|بلل|قطرات|رعد|rain|storm|downpour|drizzle/i.test(src)) {
    return { effect: "rain", vfxCategory: "rain" };
  }
  if (/ضباب|دخان|بخار|عتمة|ظلال|fog|mist|smoke|steam|haze/i.test(src)) {
    return { effect: "smoke", vfxCategory: "smoke" };
  }
  if (/توهج|بريق|مصباح|شاشة|هاتف|كشاف|glow|neon|screen|flashlight|lantern/i.test(src)) {
    return { effect: "glow", vfxCategory: "glow" };
  }
  if (/أرشيف|مكتبة|غبار|أطلال|قديم|مقبرة|dust|archive|ruins|attic|old room/i.test(src)) {
    return { effect: "dust", vfxCategory: "dust" };
  }
  if (/توتر|غموض|رعب|خوف|صمت ثقيل|suspense|dread|horror|tense/i.test(src)) {
    return { effect: "dark-frame" };
  }
  return null;
}

export type CharacterSheetLayout =
  | "turnaround-4"
  | "turnaround-3-expr"
  | "expressions-sheet"
  | "portrait";

/**
 * Builds a studio-grade character reference sheet prompt locked to StyleProfile & current chapter outfit.
 * Defaults to a 4-angle horizontal turnaround sheet (Front, 3/4, Side Profile, Back) in ONE image
 * so image generators keep consistent face, hair, scars, and outfit seams from every camera angle.
 */
export function compileCharacterSheetPrompt(
  project: StudioProject,
  character: CharacterEntry,
  chapterNumber = 1,
  layoutOverride?: CharacterSheetLayout,
): {
  prompt: string;
  compactPrompt: string;
  negativePrompt: string;
  size: "1536x1024" | "1024x1536";
  aspectRatio: "16:9" | "2:3";
  layout: CharacterSheetLayout;
} {
  const layout: CharacterSheetLayout = layoutOverride || character.sheetLayout || "turnaround-4";
  const entityType = inferEntityType(
    character.canonicalName,
    character.role,
    character.entityType,
    `${character.visualFixed.ageLook} ${character.visualFixed.build}`,
  );
  const isNonHuman = entityType !== "human";
  const activeOutfit = isNonHuman
    ? undefined
    : resolveActiveOutfitForChapter(project.outfits, character.id, chapterNumber);
  const outfitDesc = isNonHuman
    ? entityType === "dragon"
      ? "Natural obsidian dragon scales, armored chest plates, jagged dorsal spikes, tattered leathery bat-like wings (STRICTLY NO human clothing, NO coat, NO armor suit)."
      : entityType === "spirit"
        ? "Amorphous swirling ink-black smoke tendrils, tattered ash-slate shadow ribbons, zero physical clothing or flesh."
        : "Natural armored creature hide, bone plates, jagged claws (STRICTLY NO human clothing)."
    : activeOutfit
      ? `${activeOutfit.label} [${activeOutfit.versionTag}] — front: ${activeOutfit.frontDesc}${activeOutfit.backDesc ? `, back: ${activeOutfit.backDesc}` : ""}, materials/colors: ${activeOutfit.materialsAndColors || "matching character palette"} (${activeOutfit.conditionState})`
      : "Signature manhwa attire matching story role, consistent from front and back.";

  const compositionDirective = isNonHuman
    ? layout === "turnaround-4"
      ? `COMPOSITION (NON-HUMAN ${entityType.toUpperCase()} 4-ANGLE TURNAROUND — SINGLE WIDE IMAGE, PURE SOLID WHITE #FFFFFF BACKGROUND): Strictly 4 SEPARATE, DISTINCT, NON-REPEATING full-body views aligned left-to-right with generous empty white margin between them on a flat pure solid white (#FFFFFF) transparent-ready studio cutout background (NO scenery, NO floor texture, NO box borders, NO alignment lines, NO dark backdrop): (1) FAR LEFT = 0° Direct Front View facing camera straight on, (2) MID-LEFT = 45° Three-Quarter Angled View, (3) MID-RIGHT = 90° Strict Pure Side Profile facing right (only ONE side eye visible), (4) FAR RIGHT = 180° Direct Rear Back View (back of head/horns/wings/tail only, NO face visible). EVERY angle MUST be clearly different — NEVER repeat or duplicate any view. Identical scale pattern, horns, claws, glowing markings, and proportions across all 4 angles. ZERO humans anywhere.`
      : layout === "turnaround-3-expr"
        ? `COMPOSITION (NON-HUMAN ${entityType.toUpperCase()} TURNAROUND + EXPRESSIONS — PURE SOLID WHITE #FFFFFF BACKGROUND): Clean cutout sheet on flat pure solid white (#FFFFFF) with NO scenery, NO dark backdrop, NO grid lines. LEFT ZONE shows 3 strictly DISTINCT full-body beast views with generous white spacing (0° Front, 90° Pure Side Profile facing right, 180° Rear Back with no face visible). RIGHT ZONE shows 3 distinct creature head close-ups (Calm, Roaring Fangs, Slit Eyes). Never repeat the same angle twice. ZERO humans anywhere.`
        : layout === "expressions-sheet"
          ? `COMPOSITION (NON-HUMAN ${entityType.toUpperCase()} 6-EXPRESSION CLOSE-UP SHEET — 3x2 CLEAN LAYOUT, PURE SOLID WHITE #FFFFFF BACKGROUND): Dedicated facial expression reference sheet displaying the EXACT SAME ${entityType.toUpperCase()} head/face in 6 evenly spaced close-up busts arranged in a clean 3 columns × 2 rows grid with generous pure solid white (#FFFFFF) margins between portraits (NO drawn grid lines, NO borders, NO captions, NO scenery, NO dark backdrop): TOP ROW: (1) Calm Neutral Stare, (2) Focused Hunting Slit Eyes, (3) Snarling Roar with Fangs. BOTTOM ROW: (4) Shocked / Startled Recoil, (5) Cold Menacing Glare, (6) Battle-Weary / Wounded Panting. Identical horns, scales, glowing markings, and head silhouette across all 6 portraits. ZERO humans anywhere.`
          : `COMPOSITION (SINGLE NON-HUMAN ${entityType.toUpperCase()} REFERENCE CUTOUT): Iconic three-quarter full-body creature portrait showing head, horns, wings/limbs, tail, and glowing markings completely isolated on a flat pure solid white (#FFFFFF) transparent-ready studio background. ZERO scenery, ZERO shadows on walls, ZERO floor clutter.`
    : layout === "turnaround-4"
      ? `COMPOSITION (4 UNIQUE NON-REPEATING CHARACTER ANGLES — FULL-BODY HEAD TO TOE, PURE SOLID WHITE #FFFFFF BACKGROUND): Professional anime production turnaround model sheet displaying THE EXACT SAME CHARACTER 4 times left-to-right from head to toe with legs and footwear fully visible (CRITICAL: NEVER crop at waist, thighs, or knees; every figure must stand fully visible from crown of head to shoes) with clean empty white gaps between figures on a FLAT PURE SOLID WHITE (#FFFFFF) transparent-ready cutout background (ZERO scenery, ZERO room/sky, ZERO dark backdrop, ZERO box frames, ZERO horizontal grid/alignment lines): (1) FAR LEFT = 0° Direct Front Full-Body View (straight-on symmetrical face, chest, legs, and shoes facing viewer), (2) MID-LEFT = 45° Three-Quarter Full-Body View (head, torso, and legs turned 45 degrees toward right), (3) MID-RIGHT = 90° Strict Pure Side Profile Full-Body View (exact lateral silhouette facing right, showing full body, legs, and boots), (4) FAR RIGHT = 180° Direct Rear Back Full-Body View (completely turned away showing full back from hair down to heels — ZERO face visible). CRITICAL: All 4 angles MUST show 4 completely DIFFERENT full-body orientations — NEVER duplicate the front view, NEVER show two side profiles, NEVER crop legs.`
      : layout === "turnaround-3-expr"
        ? `COMPOSITION (3 UNIQUE FULL-BODY ANGLES + 3 EXPRESSIONS — PURE SOLID WHITE #FFFFFF BACKGROUND): Clean character cutout sheet isolated on a flat pure solid white (#FFFFFF) background (ZERO scenery, ZERO dark backdrop, ZERO box borders, ZERO grid lines). LEFT ZONE shows 3 strictly DIFFERENT full-body views left-to-right from head to toe (legs and boots fully visible, never cropped): (1) 0° Direct Front Full-Body View, (2) 90° Pure Side Profile Full-Body View facing right, (3) 180° Rear Back Full-Body View (no face visible). RIGHT ZONE shows 3 stacked close-up expression headshots (Calm Neutral, Fierce Determination, Surprised/Wary). Never repeat any angle twice. Identical outfit, colors, and hair across every drawing.`
        : layout === "expressions-sheet"
          ? `COMPOSITION (DEDICATED 6-EXPRESSION FACIAL REFERENCE SHEET — 3x2 CLEAN HEADSHOTS, PURE SOLID WHITE #FFFFFF BACKGROUND): Professional anime/manhwa facial expression model sheet depicting THE EXACT SAME SINGLE CHARACTER 6 times as shoulder-up close-up portraits arranged in 3 columns × 2 rows with wide empty white gaps between portraits on a FLAT PURE SOLID WHITE (#FFFFFF) background (ZERO drawn grid lines, ZERO frames/boxes, ZERO text labels, ZERO scenery, ZERO dark backdrop): TOP ROW: (1) Calm Neutral resting expression, (2) Determined / Focused narrowed eyes, (3) Shocked / Surprised wide eyes and parted mouth. BOTTOM ROW: (4) Subtle Warm Smile / Confident Smirk, (5) Angry / Fierce furrowed brows, (6) Worried / Wary guarded side-glance. CRITICAL: Maintain 100% IDENTICAL hair shape, eye color, scars, jawline, age, and collar/outfit across all 6 headshots — ONLY facial emotion changes. ZERO second character.`
          : `COMPOSITION (SINGLE FULL-BODY CHARACTER REFERENCE CUTOUT): Clear front-facing 3/4 full-body character portrait standing from head to toe (legs and boots fully visible inside frame, NEVER cropped at waist or knees), completely isolated on a flat pure solid white (#FFFFFF) transparent-ready studio background. Even neutral studio lighting, ZERO scenery, ZERO dark backdrop, ZERO props behind character, sharp eyes and crisp hair silhouette for reference consistency.`;

  const finishDirective =
    "FINISH: Authentic high-budget anime/manhwa studio production lineart — crisp tapered black/charcoal ink outlines separating the character cleanly from pure solid #FFFFFF white background (easy cutout), flat clean local colors, sharp hard-edge two-tone cel shading, zero airbrushed plastic skin, zero 3D render sheen, zero background environment.";

  const resolvedGender = isNonHuman
    ? undefined
    : inferCharacterGender(character.canonicalName, character.role, character.gender);
  const genderPresentationLine = isNonHuman
    ? ""
    : resolvedGender === "female"
      ? "GENDER/PRESENTATION: STRICTLY FEMALE WOMAN — clearly feminine facial structure, softer jawline, defined upper lashes, graceful neck and narrower shoulders, modest feminine tailored proportions."
      : "GENDER/PRESENTATION: STRICTLY MALE MAN — clearly masculine facial structure, firmer square/angular jawline, thicker straight brows, broader shoulders and masculine torso proportions.";
  const genderNegativeCue = isNonHuman
    ? ""
    : resolvedGender === "female"
      ? "male anatomy, masculine square jaw, facial hair, stubble, beard, mustache, broad male chest, gender swap, ambiguous male-looking face"
      : "female anatomy, feminine breasts, lipstick, makeup lashes, hijab, headscarf, dress, skirt, gender swap, ambiguous female-looking face";

  const guardrails = resolveGuardrails(project);
  const guardrailPositive = isNonHuman
    ? ""
    : buildImagePositiveGuardrail(guardrails, [
        { name: character.canonicalName, gender: resolvedGender },
      ]);
  const guardrailNegative = isNonHuman ? "" : buildImageNegativeGuardrail(guardrails);

  const prompt = [
    isNonHuman
      ? `NON-HUMAN ${entityType.toUpperCase()} ISOLATED MODEL SHEET (STRICTLY 1 SINGLE CREATURE ONLY — ZERO SECOND CHARACTER OR HUMAN) ON PURE WHITE #FFFFFF BACKGROUND:`
      : layout === "portrait"
        ? "ISOLATED SINGLE-CHARACTER REFERENCE CUTOUT (STRICTLY 1 PERSON ONLY — ZERO SECOND PERSON) ON PURE WHITE #FFFFFF BACKGROUND (NO SCENERY):"
        : layout === "expressions-sheet"
          ? "6-EXPRESSION FACIAL REFERENCE SHEET (STRICTLY 1 SINGLE CHARACTER ONLY — IDENTICAL FACE, HAIR, SCARS & COLLAR ACROSS ALL 6 CLOSE-UPS) ON PURE WHITE #FFFFFF BACKGROUND (NO GRID LINES, NO LABELS):"
          : "4-ANGLE UNIQUE SINGLE-CHARACTER TURNAROUND SHEET (STRICTLY 1 CHARACTER ONLY — ALL 4 VIEWS ARE THE SAME SINGLE PERSON, ZERO SECOND CHARACTER) ON PURE WHITE #FFFFFF BACKGROUND (NO SCENERY, NO DUPLICATE ANGLES):",
    `STYLE: ${project.styleProfile.name} (${project.styleProfile.version}): ${project.styleProfile.lineworkAndTone}. Palette: ${project.styleProfile.colorPaletteDesc}.`,
    ...(genderPresentationLine ? [genderPresentationLine] : []),
    `SINGLE_CHARACTER_RULE: Depict STRICTLY ONE character (${character.canonicalName}) across the entire sheet. NEVER add a second person, companion, antagonist, or bystander.`,
    `SUBJECT: ${character.canonicalName} — ${isNonHuman ? `STRICTLY NON-HUMAN ${entityType.toUpperCase()}` : `${resolvedGender === "female" ? "female woman" : "male man"}, ${character.role}`}. ${character.visualFixed.ageLook}, ${character.visualFixed.build}, head/eyes: ${character.visualFixed.faceAndEyes}, crest/hair: ${character.visualFixed.hair}, distinctive marks: ${character.visualFixed.marks}, 60-30-10 color accents: ${character.visualFixed.palette}.`,
    `SURFACE/OUTFIT: ${outfitDesc}.`,
    compositionDirective,
    finishDirective,
    ...(guardrailPositive ? [guardrailPositive] : []),
    "BACKGROUND & CLEANUP: Pure flat #FFFFFF white isolated background only. ZERO letters, ZERO Arabic/English/Korean captions, ZERO arrows or labels, ZERO logos, ZERO speech bubbles, ZERO watermarks, ZERO scenery.",
  ].join("\n");

  const compactLayoutRule =
    layout === "portrait"
      ? "STRICTLY 1 SINGLE CHARACTER ONLY, full-body 3/4 cutout head-to-toe on flat pure solid #FFFFFF white background, wide margin, ZERO scenery, ZERO second person."
      : layout === "turnaround-3-expr"
        ? "STRICTLY 1 SINGLE CHARACTER ONLY (exact same character in every view, ZERO second person). Left side: 3 distinct full-body head-to-toe views (0° Front, 90° Side Profile, 180° Rear Back) with wide white gaps. Right side: 3 expression headshots. Pure flat #FFFFFF white background, ZERO scenery, ZERO text/grid."
        : layout === "expressions-sheet"
          ? "STRICTLY 1 SINGLE CHARACTER ONLY (identical face, hair, scars, eye color, and collar in all 6 shoulder-up headshots, ZERO second person). Clean 3x2 grid of 6 expressions: (1) calm neutral, (2) determined focused, (3) shocked surprised, (4) subtle smirk/smile, (5) angry fierce, (6) worried wary. Pure flat #FFFFFF white background, wide gaps, ZERO text, ZERO grid borders."
          : "STRICTLY 1 SINGLE CHARACTER ONLY (exact same character across all 4 views, ZERO second person). 4 distinct full-body head-to-toe views aligned left-to-right with wide white gaps between figures: (1) 0° Front, (2) 45° 3/4, (3) 90° Side Profile right, (4) 180° Rear Back (no face). Pure flat #FFFFFF white background, ZERO scenery, ZERO grid lines, ZERO text.";

  const compactPrompt = sanitizePositivePromptToPureEnglish(
    [
      `${isNonHuman ? `NON-HUMAN ${entityType.toUpperCase()} MODEL SHEET (1 ENTITY ONLY):` : `SINGLE-CHARACTER MODEL SHEET (${resolvedGender === "female" ? "STRICTLY FEMALE WOMAN" : "STRICTLY MALE MAN"}, 1 PERSON ONLY):`} ${compactLayoutRule}`,
      `Subject: ${toPureEnglishVisualText(character.visualFixed.ageLook, "young adult")}, ${toPureEnglishVisualText(character.visualFixed.build, "slender build")}, face/eyes: ${toPureEnglishVisualText(character.visualFixed.faceAndEyes, "sharp expressive eyes")}, hair/crest: ${toPureEnglishVisualText(character.visualFixed.hair, "neat hair")}, distinctive marks: ${toPureEnglishVisualText(character.visualFixed.marks, "none")}.`,
      `Outfit/Surface: ${toPureEnglishVisualText(outfitDesc, "signature manhwa outfit").slice(0, 220)}.`,
      `Style: ${toPureEnglishVisualText(project.styleProfile.lineworkAndTone, "Korean manhwa crisp linework").slice(0, 180)}. Crisp clean ink outlines, hard-edge 2-tone cel shading, pure solid #FFFFFF white background only, borderless, clean cutout.`,
      guardrailPositive ? toPureEnglishVisualText(guardrailPositive, "").slice(0, 160) : "",
    ]
      .filter(Boolean)
      .join(" "),
  )
    .replace(/\s{2,}/g, " ")
    .trim();

  const nonHumanNegatives = isNonHuman
    ? "human, humanoid, human face, anime boy, anime girl, dragon-man, gijinka, half-human, human hair, wearing clothes, coat, robe, suit, anthropomorphic"
    : "";

  const layoutNegatives =
    layout === "portrait"
      ? "two characters, second person, duo, couple, companion, multiple people, crowd, cropped head, complex background, scenery, room, landscape, dark background, grey backdrop, gradient background"
      : "two different characters, second person, companion character, duo, couple, rival beside character, crowd, duplicate angle, repeated pose, repeated view, same angle twice, two front views, two side views, two back views, mirrored duplicate, cloned figure, different characters, inconsistent outfits between views, mismatched hair colors, overlapping bodies, cropped heads, extra limbs, text labels, arrows, color swatches with words, scenery, landscape, room interior, dark background, slate background, grey background, gradient backdrop, floor texture, cast shadow on wall, grid lines, alignment lines, panel borders, frames, boxes";

  const negativePrompt = [
    project.styleProfile.negativeGlobal,
    guardrailNegative,
    nonHumanNegatives,
    genderNegativeCue,
    ...(character.exclusions || []),
    layoutNegatives,
    "glossy plastic skin, 3d cgi render, blurry face, distorted hands, watermark, signature, text overlays, speech bubbles",
  ]
    .filter(Boolean)
    .join(", ");

  if (layout === "portrait") {
    return { prompt, compactPrompt, negativePrompt, size: "1024x1536", aspectRatio: "2:3", layout };
  }
  return { prompt, compactPrompt, negativePrompt, size: "1536x1024", aspectRatio: "16:9", layout };
}

export function resolveEnvironmentAngleForPanel(
  shotType?: string,
  cameraAngle?: string,
  blockingAxis?: string,
  action?: string,
  explicitOverride?: "auto" | "establishing" | "reverse" | "depth",
): "establishing" | "reverse" | "depth" {
  if (
    explicitOverride === "establishing" ||
    explicitOverride === "reverse" ||
    explicitOverride === "depth"
  ) {
    return explicitOverride;
  }
  const shotAndAngle = `${shotType || ""} ${cameraAngle || ""}`.toLowerCase();
  const norm = `${shotAndAngle} ${blockingAxis || ""} ${action || ""}`.toLowerCase();
  // Explicit reverse / OTS framing always wins
  if (/خلف|ظهر|من الخلف|عكسي|فوق الكتف|over[-_\s]?(?:the[-_\s]?)?shoulder|\bots\b|reverse|rear|from behind|counter[-_\s]?shot/.test(shotAndAngle)) {
    return "reverse";
  }
  // Explicit establishing shot should stay on the establishing view even if the character enters
  if (/تأسيس|تاسيس|establishing|extreme wide|master shot/.test(shotAndAngle)) {
    return "establishing";
  }
  if (/خلف|ظهر|من الخلف|عكسي|فوق الكتف|بوابه|بوابة|مخرج|مدخل|دخول|خروج|over[-_\s]?(?:the[-_\s]?)?shoulder|\bots\b|reverse|rear|from behind|gate|doorway|exit|entrance|counter[-_\s]?shot/.test(norm)) {
    return "reverse";
  }
  if (/علوي|منخفض|عمق|مسار|نفق|جسر|سلم|سلالم|مطارده|مطاردة|اندفاع|سقوط|قفز|سقف|سكة|سكة حديد|high[-_\s]?angle|low[-_\s]?angle|bird|top[-_\s]?down|dutch|tilt|chase|tunnel|bridge|overpass|track|rail|depth|vertical|sprint|dash/.test(norm)) {
    return "depth";
  }
  return "establishing";
}

export function extractEnglishAngleDirective(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const enMatch = trimmed.match(/\bEN:\s*(.+)$/is);
  if (enMatch && enMatch[1]?.trim()) return enMatch[1].trim();
  return toPureEnglishVisualText(trimmed, trimmed);
}

/**
 * Resolves all 3 canonical camera angle specifications (establishing, reverse, depth)
 * for an environment, deriving any missing or incomplete bilingual EN descriptions locally
 * without overwriting existing user-edited or locked angle notes.
 */
export function resolveEnvironmentThreeAngleDirectives(
  env?: EnvironmentEntry | null,
  project?: StudioProject | null,
): {
  full: EnvironmentAngleDescriptions;
  en: { establishing: string; reverse: string; depth: string };
} {
  if (!env) {
    return {
      full: { establishing: "", reverse: "", depth: "" },
      en: {
        establishing: "Wide establishing architectural framing showing spatial layout and fixed landmarks, zero people",
        reverse: "180-degree reverse angle looking toward the opposite entrance/exit preserving identical landmarks",
        depth: "Longitudinal depth perspective shot emphasizing vertical elevation and atmospheric horizon",
      },
    };
  }
  const existingDesc = env.angleDescriptions;
  const hasEn = (val?: string) => Boolean(val && /\bEN:\s*\S/.test(val));
  const needsDerive =
    !hasEn(existingDesc?.establishing) ||
    !hasEn(existingDesc?.reverse) ||
    !hasEn(existingDesc?.depth);
  const derived = needsDerive ? enrichEnvironmentDetailsLocally(env, project || undefined).angleDescriptions : undefined;

  const establishing =
    (hasEn(existingDesc?.establishing) ? existingDesc?.establishing?.trim() : "") ||
    existingDesc?.establishing?.trim() ||
    derived?.establishing ||
    "";
  const reverse =
    (hasEn(existingDesc?.reverse) ? existingDesc?.reverse?.trim() : "") ||
    existingDesc?.reverse?.trim() ||
    derived?.reverse ||
    "";
  const depth =
    (hasEn(existingDesc?.depth) ? existingDesc?.depth?.trim() : "") ||
    existingDesc?.depth?.trim() ||
    derived?.depth ||
    "";

  return {
    full: { establishing, reverse, depth },
    en: {
      establishing:
        extractEnglishAngleDirective(establishing) ||
        extractEnglishAngleDirective(derived?.establishing) ||
        "Wide establishing view preserving all fixed architectural landmarks",
      reverse:
        extractEnglishAngleDirective(reverse) ||
        extractEnglishAngleDirective(derived?.reverse) ||
        "180-degree reverse angle facing the opposite entrance/exit with identical landmarks",
      depth:
        extractEnglishAngleDirective(depth) ||
        extractEnglishAngleDirective(derived?.depth) ||
        "Deep longitudinal perspective shot highlighting vertical scale and atmospheric depth",
    },
  };
}

/**
 * Builds a clean architectural/location reference sheet prompt locked to StyleProfile
 * and project ethics guardrails (zero people/text so it serves purely as background continuity).
 */
export function compileEnvironmentSheetPrompt(
  project: StudioProject,
  env: EnvironmentEntry,
): {
  prompt: string;
  compactPrompt: string;
  negativePrompt: string;
  size: "1536x1024";
  aspectRatio: "16:9";
} {
  const guardrails = resolveGuardrails(project);
  const guardrailPositive = buildImagePositiveGuardrail(guardrails);
  const guardrailNegative = buildImageNegativeGuardrail(guardrails);

  const richVisualCue = buildRichEnvironmentVisualCue(env, env.lightingDefault, env.materialsAndPalette, "wide establishing");
  const isMultiAngle = (env.sheetMode || "multi-angle-sheet") === "multi-angle-sheet";
  const fg = env.spatialZones?.foreground || "textured foreground architectural ground plane";
  const mg = env.spatialZones?.midground || env.landmarks || "central focal structures";
  const bg = env.spatialZones?.background || "deep background exits and skyline haze";
  const rawLandmarksClean = (env.landmarks || "").trim();
  const hasRealLandmarks = Boolean(rawLandmarksClean) && !/^(?:موقع\s+من|معالم\s)/i.test(rawLandmarksClean);
  const fixedLandmarksRaw = hasRealLandmarks
    ? rawLandmarksClean
    : [env.spatialZones?.midground, env.spatialZones?.background].filter(Boolean).join(", ");
  const fixedLandmarksEn = fixedLandmarksRaw ? translateArabicVisualCues(fixedLandmarksRaw) : "";
  const fixedLandmarksLine = fixedLandmarksRaw
    ? [fixedLandmarksEn, fixedLandmarksRaw].filter(Boolean).join(" | ")
    : mg;
  const paths = env.movementPaths || "clear main entrance corridor and secondary exit path";
  const scale = env.elevationAndScale || "tiered architectural elevation and realistic ceiling scale";
  const unifiedWeather = env.weatherAndTime || "single consistent atmospheric condition";
  const unifiedLighting = env.lightingDefault || "single consistent dramatic rim lighting temperature";

  const resolvedThreeAngles = resolveEnvironmentThreeAngleDirectives(env, project);
  const angleEstDesc = resolvedThreeAngles.en.establishing;
  const angleRevDesc = resolvedThreeAngles.en.reverse;
  const angleDepthDesc = resolvedThreeAngles.en.depth;
  const angleDirectivesBlock = [
    `EXACT PER-VIEW SPECIFICATIONS (FOLLOW STRICTLY FOR EACH PANEL):`,
    `- LEFT 56% (ESTABLISHING VIEW): ${angleEstDesc || `Wide establishing view showing foreground (${fg}), midground (${mg}), and background (${bg}).`}`,
    `- TOP-RIGHT (180° REVERSE VIEW): ${angleRevDesc || `Opposite 180-degree reverse angle looking back toward the entrance/rear wall from the midground focal area.`}`,
    `- BOTTOM-RIGHT (DEPTH / CORRIDOR VIEW): ${angleDepthDesc || `Dramatic spatial depth shot down the main movement corridor (${paths}) showing vertical elevation (${scale}).`}`,
  ].join("\n");

  const styleContract = resolveProjectStyleContract(project);
  const cleanLinework = sanitizeStyleTextForContract(
    project.styleProfile.lineworkAndTone || "",
    styleContract,
  ) || styleContract.defaultStyleProfile.lineworkAndTone;
  const cleanPalette = sanitizeStyleTextForContract(
    project.styleProfile.colorPaletteDesc || "",
    styleContract,
  ) || styleContract.defaultStyleProfile.colorPaletteDesc;

  const prompt = isMultiAngle
    ? [
        `Wide 16:9 anime cel-shaded architectural LOCATION TURNAROUND REFERENCE SHEET (${styleContract.positiveArtCueEn}) composed as 3 cleanly separated rectangular views with crisp 24px pure solid white (#FFFFFF) gutters ONLY (NO overlapping art across seams): LEFT 56% = primary wide establishing angle; TOP-RIGHT = 180-degree opposite reverse angle facing the entrance/exit; BOTTOM-RIGHT = dramatic spatial depth view along the main corridor or elevated axis. ZERO people, ZERO text, ZERO labels, ZERO signs, ZERO readable letters or numbers anywhere.`,
        `FIXED MANDATORY LANDMARKS (MUST BE CLEARLY BUILT INTO THE ARCHITECTURE ACROSS ALL 3 ANGLES): ${fixedLandmarksLine}.`,
        ...(angleDirectivesBlock ? [angleDirectivesBlock] : []),
        `ARCHITECTURAL VISUAL SPEC: ${richVisualCue}.`,
        `STYLE: ${cleanLinework}. Palette: ${cleanPalette}.`,
        `SPATIAL ZONES & COMPASS: ${env.name} [${env.versionTag}] — Compass/Entrances: ${env.compassLayout || "clear directional axes"}; Foreground: ${fg}; Midground: ${mg}; Background: ${bg}; Corridors/Movement Paths: ${paths}; Scale/Elevation: ${scale}.`,
        `UNIFIED LIGHTING & WEATHER LOCK (MANDATORY): ALL THREE camera views MUST depict the EXACT SAME moment, weather (${unifiedWeather}), and lighting temperature/direction (${unifiedLighting}). Keep every wall plaque, sign, display board, and door plate completely BLANK or weathered without letters/digits.`,
        `CONSISTENCY: Identical stone/metal textures, fixture spacing, pillar geometry, rust patterns, and fixed landmark positions across all three angles; crisp tapered ink lineart, hard-edge two-tone cel shadows, no thick black comic frame strokes.`,
        ...(guardrailPositive ? [guardrailPositive] : []),
      ].join("\n")
    : [
        `Wide 16:9 anime cel-shaded architectural environment concept art (${styleContract.positiveArtCueEn}; empty location, zero people, zero text, borderless full-bleed illustration).`,
        `FIXED MANDATORY LANDMARKS (MUST BE CLEARLY VISIBLE IN PRIMARY COMPOSITION): ${fixedLandmarksLine}.`,
        ...(angleEstDesc ? [`PRIMARY VIEW SPEC: ${angleEstDesc}.`] : []),
        `ARCHITECTURAL VISUAL SPEC: ${richVisualCue}.`,
        `STYLE: ${cleanLinework}. Palette: ${cleanPalette}.`,
        `SPATIAL ZONES & COMPASS: ${env.name} [${env.versionTag}] — Compass/Entrances: ${env.compassLayout || "clear foreground-to-horizon axis"}; Foreground: ${fg}; Midground: ${mg}; Background: ${bg}; Corridors: ${paths}; Scale: ${scale}; Lighting: ${unifiedLighting}; Atmosphere: ${unifiedWeather}; Materials: ${env.materialsAndPalette || cleanPalette}.`,
        `COMPOSITION: Distinct foreground floor/ground plane, midground focal architecture featuring all fixed landmarks, deep atmospheric background exits, crisp tapered ink lineart, hard-edge two-tone shadows, completely blank weathered signage without any letters or numbers.`,
        ...(guardrailPositive ? [guardrailPositive] : []),
      ].join("\n");

  const compactLandmarkClause = resolveCleanEnglishField(
    env.englishLandmarks,
    fixedLandmarksEn || fixedLandmarksRaw || richVisualCue,
    "architectural landmarks",
  ).slice(0, 420);
  const compactAngles =
    angleEstDesc || angleRevDesc || angleDepthDesc
      ? ` Views: LEFT=[${toPureEnglishVisualText(angleEstDesc || fg, "wide establishing view").slice(0, 110)}], TOP-RIGHT=[${toPureEnglishVisualText(angleRevDesc || "reverse angle facing entrance", "reverse 180 degree angle facing entrance").slice(0, 110)}], BOTTOM-RIGHT=[${toPureEnglishVisualText(angleDepthDesc || paths, "corridor spatial depth view").slice(0, 110)}].`
      : "";
  const compactPrompt = sanitizePositivePromptToPureEnglish(
    isMultiAngle
      ? `3-view architectural location reference sheet in 16:9 anime cel-shaded art separated by clean solid #FFFFFF white gutters (LEFT 56% wide establishing view, TOP-RIGHT reverse angle, BOTTOM-RIGHT corridor depth view), ZERO people, ZERO text, ZERO signs. FIXED LANDMARKS CLEAR IN ALL 3 VIEWS: ${compactLandmarkClause}.${compactAngles} Setting: ${toPureEnglishVisualText(richVisualCue, "architectural setting").slice(0, 220)}. Same lighting (${toPureEnglishVisualText(unifiedLighting, styleContract.lightingCueEn)}) and weather (${toPureEnglishVisualText(unifiedWeather, "consistent atmosphere")}) in all 3 views. Style: ${toPureEnglishVisualText(cleanLinework, styleContract.defaultStyleProfile.lineworkAndTone).slice(0, 160)}.`
      : `Wide 16:9 anime cel-shaded architectural environment concept art, empty location with ZERO people, ZERO text, ZERO signs, full-bleed borderless frame. FIXED LANDMARKS CLEARLY BUILT INTO SCENE: ${compactLandmarkClause}. Setting: ${toPureEnglishVisualText(richVisualCue, "architectural setting").slice(0, 320)}. Lighting: ${toPureEnglishVisualText(unifiedLighting, styleContract.lightingCueEn)}. Style: ${toPureEnglishVisualText(cleanLinework, styleContract.defaultStyleProfile.lineworkAndTone).slice(0, 180)}.`,
  )
    .replace(/\s{2,}/g, " ")
    .trim();

  const negativePrompt = [
    project.styleProfile.negativeGlobal,
    guardrailNegative,
    "people, characters, crowd, silhouettes, faces, blurry background, 3d cgi render, photo, text, letters, gibberish text, words, signage text, door plaque letters, clock numbers gibberish, numbers, labels, compass letters, arrows, watermark, signature, speech bubbles, inconsistent weather between panels, lightning mismatch, mismatched lighting temperature, thick black panel frames",
  ]
    .filter(Boolean)
    .join(", ");

  return { prompt, compactPrompt, negativePrompt, size: "1536x1024", aspectRatio: "16:9" };
}

export function resolveImageAdapter(
  providerId?: string | null,
): "gemini-image" | "cloudflare-ai" | "pollinations-free" | "openai-compatible" | "comfyui" | "a1111-webui" {
  const id = (providerId || "gemini-image").trim();
  if (id === "gemini-image") return "gemini-image";
  if (id === "cloudflare-ai") return "cloudflare-ai";
  if (id === "pollinations-free") return "pollinations-free";
  if (id === "custom-image") return "openai-compatible";
  if (id === "a1111-webui") return "a1111-webui";
  return "comfyui";
}

/**
 * Builds a vertical 2:3 (1024x1536) commercial webtoon key-visual cover prompt
 * for either the entire Series/Work (when chapter is omitted) or a specific Chapter.
 * Zero baked text so the studio overlays crisp Arabic titles cleanly.
 */
export function compileCoverPrompt(
  project: StudioProject,
  chapter?: ChapterEntry | null,
): {
  prompt: string;
  negativePrompt: string;
  size: "1024x1536";
  aspectRatio: "2:3";
  characterReferences: { id: string; name: string; url: string }[];
  environmentReference: { id: string; name: string; url: string } | null;
} {
  const guardrails = resolveGuardrails(project);
  const guardrailPositive = buildImagePositiveGuardrail(guardrails);
  const guardrailNegative = buildImageNegativeGuardrail(guardrails);

  const chapterNum = chapter?.number || 1;
  const targetChars = (() => {
    if (chapter) {
      const boundIds = new Set<string>();
      for (const pan of chapter.panels) {
        for (const cid of pan.characterIds) boundIds.add(cid);
      }
      const fromPanels = project.characters.filter((c) => boundIds.has(c.id));
      if (fromPanels.length > 0) return fromPanels.slice(0, 2);
    }
    return project.characters.slice(0, 2);
  })();

  const targetEnv = (() => {
    if (chapter) {
      const firstEnvId = chapter.panels.find((p) => p.environmentId)?.environmentId;
      const byPanel = firstEnvId ? project.environments.find((e) => e.id === firstEnvId) : undefined;
      if (byPanel) return byPanel;
      const firstLoc = chapter.plan.scenes.find((s) => s.locationName)?.locationName;
      if (firstLoc) {
        const byScene = project.environments.find(
          (e) =>
            e.name.includes(firstLoc.trim()) || firstLoc.includes(e.name.trim()),
        );
        if (byScene) return byScene;
      }
    }
    return project.environments.find((e) => e.referenceUrl) || project.environments[0] || null;
  })();

  const charDescLines = targetChars.map((c) => {
    const safeCharName = toPureEnglishVisualText(c.canonicalName, "Character");
    const safeRole = toPureEnglishVisualText(c.role, "Lead");
    if (c.portraitUrl && c.portraitUrl.trim()) {
      return `${safeCharName} (${safeRole}): match exact face, hair, glasses, build and clothing from attached character reference image`;
    }
    const outfit = resolveActiveOutfitForChapter(project.outfits, c.id, chapterNum);
    const visualBits = [
      resolveCleanEnglishField(c.visualFixed.ageLook, "young adult"),
      resolveCleanEnglishField(c.visualFixed.faceAndEyes, "expressive eyes"),
      `hair: ${resolveCleanEnglishField(c.visualFixed.hair, "neat dark hair")}`,
      c.visualFixed.marks ? `marks: ${resolveCleanEnglishField(c.visualFixed.marks, "")}` : "",
      outfit
        ? `wearing: ${resolveCleanEnglishField(outfit.label, "signature outfit")} (${resolveCleanEnglishField(outfit.frontDesc, "tailored dark coat")})`
        : "",
    ]
      .filter(Boolean)
      .join(", ");
    return `${safeCharName} (${safeRole}): ${visualBits}`;
  });

  const characterReferences = targetChars
    .filter((c) => Boolean(c.portraitUrl))
    .slice(0, 2)
    .map((c) => ({
      id: c.id,
      name: c.canonicalName,
      url: String(c.portraitUrl),
      sheetLayout: c.sheetLayout || "turnaround-4",
      entityType: inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook),
    }));

  const environmentReference = targetEnv?.referenceUrl
    ? { id: targetEnv.id, name: targetEnv.name, url: targetEnv.referenceUrl }
    : null;

  const focusMoodRaw = chapter
    ? `${chapter.plan.objective || "mystery tension"} — ${chapter.plan.closingHook || project.discovery.tone || "suspenseful night"}`
    : `${project.synopsis.logline || project.discovery.centralQuestion || project.discovery.primaryGenre}`;
  const focusMoodEn = resolveCleanEnglishField(focusMoodRaw, "dramatic suspenseful night tension");
  const focusBlock = chapter
    ? `SCENE MOOD: Dramatic vertical anime episode scene reflecting ${focusMoodEn}.`
    : `SCENE MOOD: Iconic vertical dark-mystery anime illustration reflecting ${focusMoodEn}.`;

  const envNameEn = targetEnv ? toPureEnglishVisualText(targetEnv.name, "Main Architectural Setting") : "";
  const envLandmarksEn = targetEnv
    ? resolveCleanEnglishField(
        targetEnv.englishLandmarks || targetEnv.landmarks,
        "detailed architectural interior landmarks",
      )
    : "";
  const envLightEn = targetEnv
    ? resolveCleanEnglishField(targetEnv.lightingDefault, "dramatic rim light and cool shadows")
    : "";
  const envWeatherEn = targetEnv
    ? resolveCleanEnglishField(targetEnv.weatherAndTime, "night atmosphere")
    : "";

  const rawPrompt = [
    "PURE WORDLESS VERTICAL 2:3 ANIME ILLUSTRATION:",
    `STYLE: ${resolveCleanEnglishField(project.styleProfile.name, "Korean Webtoon Clean Ink")}: ${resolveCleanEnglishField(project.styleProfile.lineworkAndTone, "sharp tapered ink linework and cel shading")}. Palette: ${resolveCleanEnglishField(project.styleProfile.colorPaletteDesc, "deep slate shadows with warm tungsten highlights")}.`,
    focusBlock,
    `GENRE & TONE: ${resolveCleanEnglishField(project.discovery.primaryGenre, "dark mystery thriller")} — ${resolveCleanEnglishField(project.discovery.tone, "cinematic, high-stakes")}.`,
    charDescLines.length > 0
      ? `FOREGROUND CHARACTERS: ${charDescLines.join(" | ")}.`
      : "FOREGROUND: Lone protagonist silhouette standing inside the atmospheric setting.",
    targetEnv
      ? `BACKGROUND SETTING: ${envNameEn} — ${envLandmarksEn}, ${envLightEn}, ${envWeatherEn}.`
      : "BACKGROUND SETTING: Atmospheric dramatic architectural vista with depth haze and rim-lit focal point.",
    "COMPOSITION: Vertical 2:3 full-bleed art, dynamic foreground stance, quiet uncluttered dark atmospheric ceiling/sky across the upper third for clean breathing room. Dramatic backlight rim glow, sharp tapered ink linework, crisp cel shading, pure blank-sky borderless painted background.",
    ...(guardrailPositive ? [guardrailPositive] : []),
    "Single cohesive full-bleed illustration where each character appears strictly once.",
  ].join("\n");
  const prompt =
    sanitizePositivePromptToPureEnglish(rawPrompt) ||
    "Pure wordless vertical 2:3 manhwa illustration, dramatic lighting, detailed architectural setting.";

  const negativePrompt = [
    project.styleProfile.negativeGlobal,
    guardrailNegative,
    "title text, cover title, magazine cover, poster text, logo, typography, letters, words, arabic text, english text, korean text, hangul, yumoh, watermark, signature, speech bubbles, panel grid, turnaround sheet, multiple views of same character, blurry face, distorted hands, glossy plastic 3d render",
  ]
    .filter(Boolean)
    .join(", ");

  return {
    prompt,
    negativePrompt,
    size: "1024x1536",
    aspectRatio: "2:3",
    characterReferences,
    environmentReference,
  };
}
