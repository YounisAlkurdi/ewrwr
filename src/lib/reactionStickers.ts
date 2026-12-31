import type {
  ReactionStickerKind,
  ReactionStickerSpec,
  StoryboardPanel,
} from "../types/studio";

export type WorkReactionTone =
  | "dark-serious"
  | "mystery"
  | "comedic-light"
  | "balanced";

export interface ReactionStickerMeta {
  kind: ReactionStickerKind;
  labelAr: string;
  shortDescAr: string;
  defaultColor: string;
}

export const REACTION_STICKER_CATALOG: ReactionStickerMeta[] = [
  {
    kind: "pause-ticks",
    labelAr: "شرطات الصمت والاستغراب (- - -)",
    shortDescAr: "4 شرطات منحنية بحدّ أبيض للصمت المفاجئ أو الاستغراب الهادئ",
    defaultColor: "#111827",
  },
  {
    kind: "shock-lines",
    labelAr: "خطوط الصدمة الحادة",
    shortDescAr: "إشعاعات حبرية للصدمة والذهول والانكشاف المفاجئ",
    defaultColor: "#111827",
  },
  {
    kind: "sweatdrop",
    labelAr: "قطرة التوتر / الإحراج",
    shortDescAr: "قطرة مانهوا جانبية للارتباك والإحراج والتوتر الكوميدي",
    defaultColor: "#38bdf8",
  },
  {
    kind: "anger-vein",
    labelAr: "عِرق الغضب والانزعاج",
    shortDescAr: "علامة غضب رباعية للضيق والانزعاج المكبوت",
    defaultColor: "#ef4444",
  },
  {
    kind: "question-mark",
    labelAr: "علامة الاستفهام (؟)",
    shortDescAr: "استفهام حبري للحيرة والشك والتساؤل الصامت",
    defaultColor: "#111827",
  },
  {
    kind: "exclamation",
    labelAr: "علامة التنبه / التعجب (!)",
    shortDescAr: "تعجب حاد للحظة الإدراك أو الانتباه المفاجئ",
    defaultColor: "#ef4444",
  },
  {
    kind: "gloom-lines",
    labelAr: "خطوط الإحباط واليأس",
    shortDescAr: "ظلال رأسية للإحباط أو الانهيار الكوميدي الخفيف",
    defaultColor: "#334155",
  },
  {
    kind: "sparkle",
    labelAr: "بريق الإعجاب والدهشة",
    shortDescAr: "نجوم بريق رقيقة للإعجاب أو لحظة الإلهام",
    defaultColor: "#f59e0b",
  },
  {
    kind: "sigh-puff",
    labelAr: "تنهّد / نفحة ارتياح",
    shortDescAr: "نفثة هواء خفيفة للتنهد أو الإرهاق أو الارتياح",
    defaultColor: "#64748b",
  },
];

export function getReactionStickerMeta(kind: ReactionStickerKind): ReactionStickerMeta {
  return (
    REACTION_STICKER_CATALOG.find((c) => c.kind === kind) ||
    REACTION_STICKER_CATALOG[0]
  );
}

export type WorkToneProjectInput = {
  format?: string | null;
  discovery?: {
    primaryGenre?: string;
    secondaryGenres?: string;
    tone?: string;
  } | null;
  styleProfile?: {
    name?: string;
    lineworkAndTone?: string;
    colorPaletteDesc?: string;
  } | null;
  synopsis?: {
    logline?: string;
    premise?: string;
  } | null;
};

/**
 * Classifies the overall work's dramatic register so reaction stickers never break
 * the series tone (e.g., keeping dark fantasy grounded with pause-ticks/shock/question
 * while unlocking comedic sweatdrop/gloom/anger for comedy/slice-of-life or chibi beats).
 */
export function classifyWorkReactionTone(
  project?: WorkToneProjectInput | null,
): WorkReactionTone {
  if (!project) return "balanced";
  const primaryText = [
    project.discovery?.primaryGenre,
    project.format,
    project.styleProfile?.name,
    project.styleProfile?.lineworkAndTone,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const fullText = [
    primaryText,
    project.discovery?.secondaryGenres,
    project.discovery?.tone,
    project.styleProfile?.colorPaletteDesc,
    project.synopsis?.logline,
    project.synopsis?.premise,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const comedicRe = /كوميدي|ساخر|رومانسي|حياة\s*يومي|مدرسي|slice\s*of\s*life|comedy|romcom/;
  const darkRe = /فانتازيا\s*(?:مظلمة|داكنة)|مظلم|داكن|ملحمي|رعب|دماء|أكشن|dark\s*fantasy|gritty|grim|horror/;
  const mysteryRe = /تحقيق|غموض|جريمة|نفسي|بوليسي|mystery|detective|noir|thriller/;

  if (comedicRe.test(primaryText)) return "comedic-light";
  if (darkRe.test(primaryText)) return "dark-serious";
  if (mysteryRe.test(primaryText) || mysteryRe.test(fullText)) return "mystery";
  if (comedicRe.test(fullText)) return "comedic-light";
  if (darkRe.test(fullText)) return "dark-serious";
  return "balanced";
}

interface CandidateSpot {
  xPercent: number;
  yPercent: number;
  flipX?: boolean;
}

const HEAD_HALO_SPOTS: CandidateSpot[] = [
  { xPercent: 68, yPercent: 22, flipX: false },
  { xPercent: 22, yPercent: 22, flipX: true },
  { xPercent: 72, yPercent: 34, flipX: false },
  { xPercent: 18, yPercent: 34, flipX: true },
  { xPercent: 62, yPercent: 15, flipX: false },
  { xPercent: 28, yPercent: 15, flipX: true },
];

/**
 * Picks a clean head-adjacent coordinate that avoids overlapping dialogue bubbles
 * and screen overlays inside the panel.
 */
export function pickSafeReactionSpot(panel: StoryboardPanel): CandidateSpot {
  const occupied: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  for (const b of panel.bubbles || []) {
    const x1 = Math.max(0, (b.xPercent ?? 10) - 3);
    const w = Math.max(18, b.widthPercent ?? 36);
    const y1 = Math.max(0, (b.yPercent ?? 10) - 3);
    const h = b.kind === "sfx" ? 16 : 22;
    occupied.push({ x1, y1, x2: x1 + w + 4, y2: y1 + h + 4 });
  }

  for (const ov of panel.screenOverlays || []) {
    const x1 = Math.max(0, (ov.xPercent ?? 10) - 2);
    const y1 = Math.max(0, (ov.yPercent ?? 10) - 2);
    occupied.push({
      x1,
      y1,
      x2: x1 + (ov.widthPercent ?? 60) + 4,
      y2: y1 + 30,
    });
  }

  for (const spot of HEAD_HALO_SPOTS) {
    const sx1 = spot.xPercent;
    const sy1 = spot.yPercent;
    const sx2 = sx1 + 14;
    const sy2 = sy1 + 16;
    const hits = occupied.some(
      (box) => sx1 < box.x2 && sx2 > box.x1 && sy1 < box.y2 && sy2 > box.y1,
    );
    if (!hits) return spot;
  }

  return HEAD_HALO_SPOTS[0];
}

/**
 * Infers the single best situation- & tone-appropriate reaction sticker for a panel,
 * or returns `null` when the beat shouldn't carry a reaction mark (e.g. wide landscapes,
 * major explosions, or screen-only panels).
 */
export function inferReactionStickerForPanel(
  panel: StoryboardPanel,
  options?: {
    workTone?: WorkReactionTone;
    panelMoodMode?: StoryboardPanel["panelMoodMode"];
  },
): { sticker: ReactionStickerSpec; priority: number } | null {
  if (!panel) return null;
  if (panel.panelFormat === "wide" || panel.frameShape === "borderless") return null;
  if (panel.mangaEffect === "impact-burst" || panel.mangaEffect === "sparks") return null;
  if ((panel.screenOverlays || []).length > 0 && (panel.characterIds || []).length === 0) {
    return null;
  }

  const workTone = options?.workTone || "balanced";
  const moodMode = options?.panelMoodMode || panel.panelMoodMode || "normal";
  const isLightOrComedy =
    moodMode === "comedic-chibi" || workTone === "comedic-light";

  const action = panel.action || "";
  const shot = panel.shotType || "";
  const camera = panel.cameraAngle || "";
  const hasCharacters = (panel.characterIds || []).length > 0;
  const isFaceOrUpperShot =
    /مقربة|قريبة|فائقة القرب|الوجه|عيون|عينا|شخصية|بطل|بطلة|close|eye|portrait|mcu|hero/i.test(
      `${shot} ${action} ${camera}`,
    );
  const isObjectOnlyMacro =
    /تفصيلية\s*أداة|macro.*hand|يد|قبضة|أداة|مصباح|فانوس|خاتم/i.test(
      `${shot} ${camera}`,
    ) && !/وجه|عيون|عينا|face|eye|portrait/i.test(`${shot} ${camera} ${action}`);

  // Never drop head-reaction marks on empty establishing landscapes or pure object macro shots
  if (!hasCharacters && panel.beatRole !== "reaction") return null;
  if (isObjectOnlyMacro && panel.beatRole !== "reaction") return null;

  const bubblesText = (panel.bubbles || [])
    .filter((b) => b.kind !== "narration" && b.kind !== "sfx")
    .map((b) => b.text || "")
    .join(" ");
  const fullText = `${action} ${shot} ${panel.resultingState || ""} ${bubblesText}`.toLowerCase();

  let kind: ReactionStickerKind | null = null;
  let priority = 0;

  const isMajorCombat = /انفجار|تتحطم|معركة|قتال|سيف|صاعقة|explosion|shatter|battle|clash/i.test(
    action,
  );

  // 1) Sweatdrop (comedic anxiety, awkwardness, embarrassed reactions)
  if (
    (isLightOrComedy && /حرج|مرتبك|محرج|توتر|عرق|مزح|تشيبي|هزلي|ساخر|sweat|awkward|embarrass|nervous|comedic|chibi/.test(fullText)) ||
    (moodMode === "comedic-chibi")
  ) {
    kind = "sweatdrop";
    priority = moodMode === "comedic-chibi" ? 9 : 7;
  }
  // 2) Anger vein (annoyance, suppressed rage, exasperation)
  else if (
    /انزعاج|غاضب|غضب مكبوت|يصر أسنان|سحقاً|مزعج|تذمر|irritat|annoy|vein|scowl/.test(
      fullText,
    ) &&
    (!isMajorCombat || isLightOrComedy)
  ) {
    kind = "anger-vein";
    priority = 8;
  }
  // 3) Gloom lines (defeated comedic despair or heavy slump)
  else if (
    (isLightOrComedy || /إحباط|خيبة|منهك|محبط|gloom|deject|slump/.test(fullText)) &&
    /إحباط|يأس|خيبة|محبط|منهك|gloom|deject|slump|defeat/.test(fullText)
  ) {
    kind = "gloom-lines";
    priority = 7;
  }
  // 4) Question / suspicion / mystery puzzle
  else if (
    (/لماذا|ما هذا|من هذا|من فتح|غريب|مريب|لغز|شك|؟|\?|why|what is|suspicious|confused/.test(
      fullText,
    ) &&
      (isFaceOrUpperShot || panel.beatRole === "reaction" || workTone === "mystery"))
  ) {
    kind = "question-mark";
    priority = 8;
  }
  // 5) Shock / wide-eyed gasp
  else if (
    /صدمة|ذهول|مذهول|تتسع عينا|دهشة|شهق|يفزع|تتجمد|مستحيل|shock|gasp|wide[-\s]?eyed|startled|stunned/.test(
      fullText,
    ) &&
    !isMajorCombat
  ) {
    kind = "shock-lines";
    priority = 8;
  }
  // 6) Realization / sudden alert
  else if (
    /يكتشف|أدرك|إدراك|انتبه|فجأة|هنا!|تنبّه|realize|discover|notice|sudden/.test(
      fullText,
    ) &&
    isFaceOrUpperShot &&
    !isMajorCombat
  ) {
    kind = "exclamation";
    priority = 7;
  }
  // 7) Silent pause / subtle bewilderment / awkward stare ticks (matching user's reference!)
  else if (
    (/صمت|سكون|تردد|يحدق|تحدق|رمش|استغراب|تأمل|مندهش|يبتلع ريقه|هاه|blink|stare|speechless|hesitat|silent pause/.test(
      fullText,
    ) &&
      !isMajorCombat) ||
    /^(?:\.{3}|…)+$/.test(bubblesText.trim()) ||
    (panel.beatRole === "reaction" && isFaceOrUpperShot && !isMajorCombat)
  ) {
    kind = "pause-ticks";
    priority = isFaceOrUpperShot ? 9 : 7;
  }
  // 8) Sparkle (admiration, glowing discovery, awe)
  else if (
    /بريق|إعجاب|مبهر|تلمع عينا|فكرة رائعة|أخيراً.*وجد|أخيرًا.*وجد|sparkle|awestruck|admire|epiphany/.test(
      fullText,
    ) &&
    !isMajorCombat
  ) {
    kind = "sparkle";
    priority = 6;
  }
  // 9) Sigh / relief puff
  else if (/ارتياح|تنهّد|تنهد|يزفر|نجونا|sigh|relief|exhale|phew/.test(fullText)) {
    kind = "sigh-puff";
    priority = 5;
  }

  if (!kind) return null;

  const meta = getReactionStickerMeta(kind);
  const spot = pickSafeReactionSpot(panel);

  return {
    priority,
    sticker: {
      id: `react-auto-${panel.id}`,
      kind,
      xPercent: spot.xPercent,
      yPercent: spot.yPercent,
      scale: panel.frameShape === "eye-slit" ? 0.85 : 1,
      rotation: kind === "pause-ticks" ? (spot.flipX ? -6 : 6) : 0,
      flipX: spot.flipX,
      color: meta.defaultColor,
      autoPlaced: true,
    },
  };
}

/**
 * Resolves reaction stickers for every panel in a chapter, respecting explicitly saved
 * `panel.reactionStickers` arrays while computing smart, budgeted auto-stickers for
 * panels with `reactionStickers === undefined`.
 */
export function resolveChapterReactionStickers(
  panels: StoryboardPanel[],
  project?: WorkToneProjectInput | null,
  options?: { forceRecomputeAuto?: boolean },
): ReactionStickerSpec[][] {
  const workTone = classifyWorkReactionTone(project);
  const n = panels.length;
  const maxAutoStickers = n <= 3 ? n : Math.max(2, Math.round(n * 0.28));

  const results: ReactionStickerSpec[][] = panels.map((p) => {
    if (!options?.forceRecomputeAuto && Array.isArray(p.reactionStickers)) {
      return p.reactionStickers;
    }
    return [];
  });

  const candidates: Array<{
    idx: number;
    sticker: ReactionStickerSpec;
    priority: number;
  }> = [];

  for (let i = 0; i < n; i++) {
    const p = panels[i];
    if (!options?.forceRecomputeAuto && Array.isArray(p.reactionStickers)) {
      continue;
    }
    const inferred = inferReactionStickerForPanel(p, { workTone });
    if (inferred) {
      candidates.push({ idx: i, ...inferred });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority || a.idx - b.idx);

  let usedCount = 0;
  const usedKinds = new Set<ReactionStickerKind>();
  const remaining = [...candidates];

  while (remaining.length > 0 && usedCount < maxAutoStickers) {
    // Prefer fresh kinds first so a chapter never spams one identical sticker
    remaining.sort((a, b) => {
      const aScore = a.priority - (usedKinds.has(a.sticker.kind) ? 1.6 : 0);
      const bScore = b.priority - (usedKinds.has(b.sticker.kind) ? 1.6 : 0);
      return bScore - aScore || a.idx - b.idx;
    });

    const cand = remaining.shift()!;
    const prev1Has = cand.idx >= 1 && results[cand.idx - 1].length > 0;
    const prev2Has = cand.idx >= 2 && results[cand.idx - 2].length > 0;
    const next1Has = cand.idx + 1 < n && results[cand.idx + 1].length > 0;
    if ((prev1Has && prev2Has) || (prev1Has && next1Has)) continue;

    results[cand.idx] = [cand.sticker];
    usedKinds.add(cand.sticker.kind);
    usedCount += 1;
  }

  return results;
}

/**
 * Persists automatic reaction stickers onto chapter panels (non-destructive for panels
 * whose stickers were already customized or explicitly cleared by the user).
 */
export function applyAutoReactionStickersToPanels(
  panels: StoryboardPanel[],
  project?: WorkToneProjectInput | null,
  options?: { forceRecomputeAuto?: boolean },
): StoryboardPanel[] {
  const resolved = resolveChapterReactionStickers(panels, project, options);
  return panels.map((p, idx) => {
    if (!options?.forceRecomputeAuto && Array.isArray(p.reactionStickers)) {
      return p;
    }
    return {
      ...p,
      reactionStickers: resolved[idx],
    };
  });
}

/**
 * Returns crisp, self-contained inner SVG markup (`viewBox="0 0 64 64"`) for any
 * reaction sticker kind — complete with thick white halo stroke behind dark ink
 * so reactions pop clearly on light, shaded, or dark manhwa panels.
 */
export function buildReactionStickerInnerSvg(
  kind: ReactionStickerKind,
  customColor?: string,
): string {
  const ink = customColor || getReactionStickerMeta(kind).defaultColor;
  switch (kind) {
    case "pause-ticks":
      // 4 curved rounded black ticks with crisp white halo (matches classic manhwa silent blink/reaction)
      return `
        <g stroke="#ffffff" stroke-width="7.4" stroke-linecap="round" fill="none">
          <path d="M17 11 L26 15" />
          <path d="M23 24 L33 27" />
          <path d="M23 39 L33 38" />
          <path d="M17 52 L26 48" />
        </g>
        <g stroke="${ink}" stroke-width="3.9" stroke-linecap="round" fill="none">
          <path d="M17 11 L26 15" />
          <path d="M23 24 L33 27" />
          <path d="M23 39 L33 38" />
          <path d="M17 52 L26 48" />
        </g>
      `;
    case "shock-lines":
      return `
        <g stroke="#ffffff" stroke-width="4.4" stroke-linecap="round" fill="none">
          <path d="M16 14 L28 24" />
          <path d="M36 9 L36 22" />
          <path d="M51 20 L40 28" />
          <path d="M49 42 L39 38" />
        </g>
        <g stroke="${ink}" stroke-width="2.3" stroke-linecap="round" fill="none">
          <path d="M16 14 L28 24" />
          <path d="M36 9 L36 22" />
          <path d="M51 20 L40 28" />
          <path d="M49 42 L39 38" />
        </g>
      `;
    case "sweatdrop":
      return `
        <path d="M32 8 C24 22, 18 32, 18 41 A14 14 0 0 0 46 41 C46 32, 40 22, 32 8 Z"
          fill="${ink}" stroke="#ffffff" stroke-width="4" stroke-linejoin="round" />
        <path d="M32 8 C24 22, 18 32, 18 41 A14 14 0 0 0 46 41 C46 32, 40 22, 32 8 Z"
          fill="${ink}" stroke="#0f172a" stroke-width="2.2" stroke-linejoin="round" />
        <path d="M25 39 C25 34, 28 29, 30 26" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" fill="none" />
      `;
    case "anger-vein":
      return `
        <g stroke="#ffffff" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" fill="none">
          <path d="M19 26 Q28 28 26 17" />
          <path d="M38 17 Q36 28 45 26" />
          <path d="M19 38 Q28 36 26 47" />
          <path d="M38 47 Q36 36 45 38" />
        </g>
        <g stroke="${ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none">
          <path d="M19 26 Q28 28 26 17" />
          <path d="M38 17 Q36 28 45 26" />
          <path d="M19 38 Q28 36 26 47" />
          <path d="M38 47 Q36 36 45 38" />
        </g>
      `;
    case "question-mark":
      return `
        <text x="32" y="48" text-anchor="middle" font-family="Alexandria, Plus Jakarta Sans, sans-serif" font-size="44" font-weight="900"
          fill="${ink}" stroke="#ffffff" stroke-width="6" stroke-linejoin="round" paint-order="stroke fill">؟</text>
      `;
    case "exclamation":
      return `
        <text x="32" y="49" text-anchor="middle" font-family="Alexandria, Plus Jakarta Sans, sans-serif" font-size="46" font-weight="900"
          fill="${ink}" stroke="#ffffff" stroke-width="6" stroke-linejoin="round" paint-order="stroke fill">!</text>
      `;
    case "gloom-lines":
      return `
        <g stroke="#ffffff" stroke-width="4" stroke-linecap="round">
          <line x1="18" y1="10" x2="18" y2="54" />
          <line x1="27" y1="8" x2="27" y2="56" />
          <line x1="36" y1="11" x2="36" y2="52" />
          <line x1="45" y1="14" x2="45" y2="48" />
        </g>
        <g stroke="${ink}" stroke-width="2.2" stroke-linecap="round" opacity="0.88">
          <line x1="18" y1="10" x2="18" y2="54" />
          <line x1="27" y1="8" x2="27" y2="56" />
          <line x1="36" y1="11" x2="36" y2="52" />
          <line x1="45" y1="14" x2="45" y2="48" />
        </g>
      `;
    case "sparkle":
      return `
        <path d="M32 6 L37 25 L56 30 L37 35 L32 54 L27 35 L8 30 L27 25 Z"
          fill="${ink}" stroke="#ffffff" stroke-width="4.2" stroke-linejoin="round" />
        <path d="M32 6 L37 25 L56 30 L37 35 L32 54 L27 35 L8 30 L27 25 Z"
          fill="${ink}" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round" />
        <path d="M51 10 L53 16 L59 18 L53 20 L51 26 L49 20 L43 18 L49 16 Z"
          fill="#fef08a" stroke="#0f172a" stroke-width="1.2" stroke-linejoin="round" />
      `;
    case "sigh-puff":
      return `
        <g fill="none" stroke="#ffffff" stroke-width="4.6" stroke-linecap="round">
          <path d="M16 32 Q28 24 38 30 Q46 34 42 42" />
          <path d="M22 44 Q32 39 38 45" />
        </g>
        <g fill="none" stroke="${ink}" stroke-width="2.4" stroke-linecap="round">
          <path d="M16 32 Q28 24 38 30 Q46 34 42 42" />
          <path d="M22 44 Q32 39 38 45" />
        </g>
      `;
  }
}
