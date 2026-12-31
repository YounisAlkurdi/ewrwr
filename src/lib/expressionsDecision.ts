import type { ChapterEntry, CharacterEntry } from "../types/studio";

export interface ExpressionsNeedDecision {
  needed: boolean;
  score: number;
  reasonAr: string;
  reasons: string[];
}

const LEAD_ROLE_RE =
  /بطل|رئيسي|رئيسية|محوري|محورية|خصم|ند|منافس|شريك|شريكة|قائد|محقق|protagonist|lead|main|hero|heroine|antagonist|rival|deuteragonist/i;

const EMOTIONAL_CUE_RE =
  /صدمة|تردد|خوف|رعب|ذعر|غضب|انفعال|بكاء|دموع|ارتباك|قلق|توتر|شك|ارتياب|سخرية|ابتسامة\s*ماكرة|دهشة|ذهول|ارتياح|فرح|حزن|ألم|يأس|انكسار|صمت\s*متوتر|نظرة\s*باردة|نظرة\s*حادة|اتسعت\s*عينا|ارتجف|انقبضت|قبضة|تنفّس|أنفاس|shock|hesitat|fear|panic|anger|rage|cry|tear|confus|anxious|tension|suspicion|smirk|surprise|relief|grief|despair|cold\s*gaze|wide\s*eyes|trembl|clench/i;

function getChapterCombinedText(chapter: ChapterEntry | undefined): string {
  if (!chapter) return "";
  const activeRev =
    chapter.revisions?.find((r) => r.id === chapter.activeRevisionId) ||
    chapter.revisions?.[chapter.revisions.length - 1];
  const parts: string[] = [];
  if (activeRev?.text) parts.push(activeRev.text);
  if (Array.isArray(activeRev?.structuredBeats)) {
    for (const b of activeRev.structuredBeats) {
      const beatVisual = [b.foreground, b.midground, b.background, b.activeHandAndProp, b.lightingMood]
        .filter(Boolean)
        .join(" ");
      if (beatVisual) parts.push(beatVisual);
      if (Array.isArray(b.dialogueLines)) {
        for (const d of b.dialogueLines) {
          parts.push(`${d.speaker || ""}: ${d.text || ""}`);
        }
      }
    }
  }
  for (const sc of chapter.plan?.scenes || []) {
    if (sc.conflict) parts.push(sc.conflict);
    if (sc.outcomeShift) parts.push(sc.outcomeShift);
  }
  return parts.join("\n");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Deterministically decides after the chapter draft whether a character merits a
 * dedicated 6-expression facial sheet alongside their 4-angle turnaround sheet.
 * Avoids wasting image quota on minor extras, one-line passersby, or off-screen mentions.
 */
export function evaluateCharacterExpressionsNeed(
  chapter: ChapterEntry | undefined,
  character: CharacterEntry,
): ExpressionsNeedDecision {
  if (character.expressionsSheetUrl) {
    return {
      needed: false,
      score: 0,
      reasonAr: "ورقة تعابير الوجه مولّدة ومحفوظة مسبقاً.",
      reasons: ["already-exists"],
    };
  }
  if (character.sheetLayout === "expressions-sheet" && character.portraitUrl) {
    return {
      needed: false,
      score: 0,
      reasonAr: "الشخصية تستخدم ورقة التعابير كمرجع أساسي بالفعل.",
      reasons: ["primary-is-expressions"],
    };
  }

  let score = 0;
  const reasons: string[] = [];
  const labelReasons: string[] = [];

  const roleText = `${character.role || ""} ${character.externalGoal || ""}`;
  if (LEAD_ROLE_RE.test(roleText)) {
    score += 3;
    reasons.push("lead-role");
    labelReasons.push("شخصية رئيسية/محورية");
  }

  if (chapter) {
    const name = (character.canonicalName || "").trim();
    const firstToken = name.split(/\s+/)[0] || name;
    const nameRe =
      firstToken.length >= 2 ? new RegExp(escapeRegExp(firstToken), "i") : null;

    // Scene appearances
    const sceneHits = (chapter.plan?.scenes || []).filter((sc) =>
      (sc.charactersInScene || []).some(
        (n) => n === name || (nameRe ? nameRe.test(n) : false),
      ),
    ).length;
    if (sceneHits >= 2) {
      score += 2;
      reasons.push("multi-scene");
      labelReasons.push(`تظهر في ${sceneHits} مشاهد`);
    } else if (sceneHits === 1) {
      score += 1;
      reasons.push("single-scene");
    }

    // Active draft beats & emotional cues near character
    const activeRev =
      chapter.revisions?.find((r) => r.id === chapter.activeRevisionId) ||
      chapter.revisions?.[chapter.revisions.length - 1];
    const beats = activeRev?.structuredBeats || [];
    let dialogueLinesCount = 0;
    let emotionalBeatHit = false;
    for (const b of beats) {
      const beatVisual = [b.foreground, b.midground, b.background, b.activeHandAndProp]
        .filter(Boolean)
        .join(" ");
      const charInBeat =
        (b.visibleCharacters || []).some(
          (n) => n === name || (nameRe ? nameRe.test(n) : false),
        ) || (nameRe ? nameRe.test(beatVisual) : false);
      const speakerLines = (b.dialogueLines || []).filter(
        (d) =>
          d.speaker === name || (nameRe && d.speaker ? nameRe.test(d.speaker) : false),
      ).length;
      dialogueLinesCount += speakerLines;
      if (charInBeat && EMOTIONAL_CUE_RE.test(beatVisual)) {
        emotionalBeatHit = true;
      }
    }

    if (dialogueLinesCount >= 2) {
      score += 1;
      reasons.push("dialogue-active");
      labelReasons.push("لها حوار فعّال");
    }

    if (emotionalBeatHit) {
      score += 2;
      reasons.push("emotional-closeup");
      labelReasons.push("تحمل مشاهد توتر/تعابير وجه");
    } else if (nameRe) {
      // Fallback scan over prose lines mentioning the character alongside emotional verbs
      const lines = getChapterCombinedText(chapter).split(/\r?\n/);
      const proseEmotionHit = lines.some(
        (line) => nameRe.test(line) && EMOTIONAL_CUE_RE.test(line),
      );
      if (proseEmotionHit) {
        score += 2;
        reasons.push("prose-emotion");
        labelReasons.push("لديها انفعال أو تردد واضح في المسودة");
      }
    }
  }

  const needed = score >= 3;
  const reasonAr = needed
    ? `تحتاج ورقة تعابير مستقلة (${labelReasons.join(" · ") || "حضور قوي"}).`
    : "شخصية ثانوية/ظهور محدود — تكفي ورقة الزوايا الأربع لتوفير الحصّة.";

  return { needed, score, reasonAr, reasons };
}
