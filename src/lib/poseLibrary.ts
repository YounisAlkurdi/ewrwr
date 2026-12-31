import type { GraspArchetype, StoryboardPanel, StudioProject } from "../types/studio";

export type PoseCategoryId =
  | "auto"
  | "investigation"
  | "barriers"
  | "action"
  | "dialogue"
  | "combat"
  | "emotion";

export interface ManhwaPosePreset {
  id: string;
  category: Exclude<PoseCategoryId, "auto">;
  labelAr: string;
  actionCueEn: string;
  graspType: GraspArchetype;
  keywords: RegExp;
}

export const POSE_CATEGORY_LABELS_AR: Array<{ id: PoseCategoryId; labelAr: string }> = [
  { id: "auto", labelAr: "تلقائي حسب مشاهد الفصل" },
  { id: "investigation", labelAr: "تحقيق ومكتب وملفات" },
  { id: "barriers", labelAr: "أبواب حديدية وفواصل زجاجية" },
  { id: "action", labelAr: "حركة وجري وتسلل" },
  { id: "dialogue", labelAr: "حوار وتوتر ومواجهة" },
  { id: "combat", labelAr: "قتال وإصابة ودفاع" },
  { id: "emotion", labelAr: "صدمة وسقوط وانفعال" },
];

export const MANHWA_POSE_PRESETS: ManhwaPosePreset[] = [
  // Investigation & Desk
  {
    id: "pose-inv-desk-lean",
    category: "investigation",
    labelAr: "جلوس وانحناء على مكتب التحقيق",
    actionCueEn: "seated leaning forward attentively hands inspecting dossier on desk surface, sharp alert posture",
    graspType: "paper-edge",
    keywords: /مكتب|تحقيق|طاولة|ملف|أوراق|جالس|يجلس|desk|interrogation|dossier|file|sitting/i,
  },
  {
    id: "pose-inv-dossier-hold",
    category: "investigation",
    labelAr: "رفع ملف تحقيق وقراءته",
    actionCueEn: "standing 3/4 view holding open paper dossier folder cleanly by bottom edge, focused downward gaze",
    graspType: "paper-edge",
    keywords: /يقرأ|ملف|ورقة|تقرير|مذكرة|تذكرة|dossier|read|inspect|ticket|paper/i,
  },
  {
    id: "pose-inv-floor-crouch",
    category: "investigation",
    labelAr: "انحناء وقرفصاء لفحص أثر أرضي",
    actionCueEn: "low dynamic crouch inspecting floor clue carefully, one hand braced on knee, weight balanced",
    graspType: "rest",
    keywords: /أرض|أثر|طباشير|يفحص|ينحني|ساقط|قرفصاء|crouch|floor|clue|kneel|inspect/i,
  },
  {
    id: "pose-inv-glasses-adjust",
    category: "investigation",
    labelAr: "رفع يد لتعديل النظارة بتفكير",
    actionCueEn: "composed 3/4 thinking stance raising one hand lightly near temple glasses frame, other arm relaxed",
    graspType: "rest",
    keywords: /نظار|يفكر|تأمل|ملاحظ|هدوء|glasses|think|deduce|contemplate/i,
  },
  // Barriers & Doors
  {
    id: "pose-bar-glass-stand",
    category: "barriers",
    labelAr: "وقفة خلف الفاصل الزجاجي",
    actionCueEn: "standing upright beside clear glass partition, head tilted subtly forward, attentive eye line across pane",
    graspType: "flat-brace",
    keywords: /فاصل|زجاج|حاجز|خلف|مراقب|glass|partition|barrier|behind/i,
  },
  {
    id: "pose-bar-glass-palm",
    category: "barriers",
    labelAr: "وضع الكف على الحاجز الزجاجي",
    actionCueEn: "intense 3/4 stance pressing one flat palm gently toward clear vertical pane, opposite arm lowered cleanly",
    graspType: "flat-brace",
    keywords: /يلمس|كف|زجاج|حاجز|نافذة|palm|glass|press|window/i,
  },
  {
    id: "pose-bar-iron-door",
    category: "barriers",
    labelAr: "سحب مقبض الباب الحديدي الثقيل",
    actionCueEn: "leaning weight back pulling heavy iron door lever handle firmly with active hand, boots planted on floor",
    graspType: "power-grip",
    keywords: /باب|بوابة|حديد|مقبض|يفتح|يدفع|يسحب|door|iron|handle|gate|push|pull|open/i,
  },
  {
    id: "pose-bar-door-peek",
    category: "barriers",
    labelAr: "استراق النظر من جانب إطار الباب",
    actionCueEn: "cautious shoulder-led posture peering sideways around doorframe edge, low defensive center of gravity",
    graspType: "rest",
    keywords: /ممر|عتبة|يتسلل|يطل|خلف الباب|corridor|peek|doorframe|hallway/i,
  },
  // Action & Chase
  {
    id: "pose-act-sprint-30",
    category: "action",
    labelAr: "جري سريع للأمام بزاوية مائلة",
    actionCueEn: "dynamic 30-degree forward running stride, front knee raised, rear leg extended, coat tails swept back",
    graspType: "rest",
    keywords: /يركض|جري|هروب|مندفع|يطارد|يسرع|run|sprint|chase|dash|rush/i,
  },
  {
    id: "pose-act-flashlight-walk",
    category: "action",
    labelAr: "مشي حذر مع كشاف يدوي",
    actionCueEn: "cautious slow creeping stride holding heavy flashlight forward at waist-chest height in active hand",
    graspType: "power-grip",
    keywords: /كشاف|مصباح|ظلام|انقطاع|يمشي|يتقدم|flashlight|dark|blackout|walk|creep/i,
  },
  {
    id: "pose-act-turn-back",
    category: "action",
    labelAr: "التفاتة سريعة للخلف بتوتر",
    actionCueEn: "sharp mid-step over-the-shoulder glance back, tense jaw and angled shoulders reacting to rear sound",
    graspType: "rest",
    keywords: /يلتفت|خلف|فجأة|صوت|خطوات|turn|glance|back|behind|sudden/i,
  },
  {
    id: "pose-act-stair-climb",
    category: "action",
    labelAr: "صعود درج ضيق بسرعة",
    actionCueEn: "angled upward stepping climbing motion on stairs, one hand near railing, leaning dynamically forward",
    graspType: "rest",
    keywords: /درج|سلالم|يصعد|يهبط|ممر ضيق|stairs|stairwell|climb|descend/i,
  },
  // Dialogue & Confrontation
  {
    id: "pose-dlg-crossed-arms",
    category: "dialogue",
    labelAr: "وقفة مواجهة بأذرع متقاطعة",
    actionCueEn: "commanding 3/4 confrontation posture with folded arms, upright spine, cold piercing stare straight ahead",
    graspType: "rest",
    keywords: /يرد|برود|يتحدى|مواجهة|استجواب|أمام|confront|arms|cold|stare|argue/i,
  },
  {
    id: "pose-dlg-point-accuse",
    category: "dialogue",
    labelAr: "إشارة اتهام أو تنبيه للأمام",
    actionCueEn: "assertive leaning stance extending right arm forward pointing decisively, intense narrowed eyes",
    graspType: "rest",
    keywords: /يشير|يتهم|يحذر|انظر|هناك|point|accuse|warn|shout/i,
  },
  {
    id: "pose-dlg-phone-check",
    category: "dialogue",
    labelAr: "إمساك الهاتف وقراءة رسالة",
    actionCueEn: "standing head bowed slightly cradling glowing smartphone in active palm near chest, quiet tension",
    graspType: "palm-cradle",
    keywords: /هاتف|جوال|رسالة|شاشة|مكالمة|اتصال|phone|smartphone|message|screen|call/i,
  },
  {
    id: "pose-dlg-pockets-calm",
    category: "dialogue",
    labelAr: "وقفة هادئة واليدان في الجيوب",
    actionCueEn: "relaxed upright silhouette with hands tucked naturally into coat pockets, calm unreadable expression",
    graspType: "rest",
    keywords: /هدوء|صمت|جيوب|ينتظر|بارد|quiet|calm|wait|pockets|silent/i,
  },
  // Combat & Injury
  {
    id: "pose-cmb-guard-brace",
    category: "combat",
    labelAr: "وضعية دفاعية ورفع الساعد",
    actionCueEn: "braced defensive martial stance raising forearm across chest, knees slightly bent, alert combat focus",
    graspType: "rest",
    keywords: /دفاع|صد|هجوم|يتفادى|ضربة|خطر|guard|block|dodge|combat|attack/i,
  },
  {
    id: "pose-cmb-lunge-strike",
    category: "combat",
    labelAr: "اندفاع وضربة قتالية حاسمة",
    actionCueEn: "powerful low forward lunge extending striking arm cleanly toward target, dynamic fabric motion",
    graspType: "power-grip",
    keywords: /يضرب|يطعن|ينقض|يدفع بقوة|سيف|سلاح|strike|lunge|slash|shove|weapon/i,
  },
  {
    id: "pose-cmb-injured-wall",
    category: "combat",
    labelAr: "إصابة واتكاء على الجدار",
    actionCueEn: "staggered wounded posture clutching side ribcage with one hand, shoulder tilted leaning against wall",
    graspType: "flat-brace",
    keywords: /جريح|مصاب|دم|ألم|ينزف|يتكئ|injured|wound|blood|bleed|hurt|wall/i,
  },
  {
    id: "pose-cmb-knockback",
    category: "combat",
    labelAr: "ارتداد للخلف من أثر صدمة",
    actionCueEn: "mid-air backward knockback recoil, torso arched back, arms thrown slightly outward for balance",
    graspType: "rest",
    keywords: /يسقط|يرتد|يقذف|انفجار|صدمة|knockback|impact|blast|thrown/i,
  },
  // Emotion & Shock
  {
    id: "pose-emo-kneel-floor",
    category: "emotion",
    labelAr: "جثو على الركبتين من الصدمة",
    actionCueEn: "dropping to both knees on ground, palms braced forward, head lowered in overwhelmed disbelief",
    graspType: "flat-brace",
    keywords: /يسقط على ركبت|يركع|انهيار|صدمة|فزع|kneel|collapse|shock|despair/i,
  },
  {
    id: "pose-emo-lookup-sky",
    category: "emotion",
    labelAr: "رفع الرأس للأعلى نحو الساعة/السماء",
    actionCueEn: "standing still chin raised looking starkly upward toward high tower or clock, coat catching subtle wind",
    graspType: "rest",
    keywords: /ينظر للأعلى|ساعة|برج|سقف|سماء|look up|tower|clock|sky|ceiling/i,
  },
  {
    id: "pose-emo-recoil-step",
    category: "emotion",
    labelAr: "تراجع خطوة للخلف بذهول",
    actionCueEn: "tense backward step in sudden realization, widened eyes, shoulders pulled slightly back",
    graspType: "rest",
    keywords: /يتراجع|ذهول|مصدوم|خوف|رعب|recoil|step back|stunned|horror/i,
  },
  {
    id: "pose-emo-grip-watch",
    category: "emotion",
    labelAr: "التقاط ساعة جيب أو مفتاح بدقة",
    actionCueEn: "upright 3/4 stance pinching small brass pocket object cleanly between thumb and index finger at chest height",
    graspType: "pinch",
    keywords: /ساعة جيب|مفتاح|قلادة|شارة|دبوس|pocket watch|key|pin|locket|pinch/i,
  },
];

export function selectPosesForContext(params: {
  category?: string;
  contextText?: string;
  graspType?: GraspArchetype;
  poseCount?: number;
  propDescEn?: string;
  presetIds?: string[];
}): ManhwaPosePreset[] {
  const count = Math.min(6, Math.max(4, Math.round(Number(params.poseCount) || 4)));

  if (Array.isArray(params.presetIds) && params.presetIds.length > 0) {
    const byId = new Map(MANHWA_POSE_PRESETS.map((p) => [p.id, p]));
    const picked = params.presetIds.map((id) => byId.get(id)).filter((x): x is ManhwaPosePreset => Boolean(x));
    if (picked.length > 0) {
      return picked.slice(0, count);
    }
  }

  const category = (params.category || "auto").trim().toLowerCase();
  const text = String(params.contextText || "").trim();

  if (category && category !== "auto") {
    const catPoses = MANHWA_POSE_PRESETS.filter((p) => p.category === category);
    if (catPoses.length >= count) {
      return catPoses.slice(0, count);
    }
    const rest = MANHWA_POSE_PRESETS.filter((p) => p.category !== category);
    return [...catPoses, ...rest].slice(0, count);
  }

  // Context-aware scoring against chapter scenes, action text, and graspType
  const scored = MANHWA_POSE_PRESETS.map((preset) => {
    let score = 0;
    if (text && preset.keywords.test(text)) score += 4;
    if (params.graspType && preset.graspType === params.graspType) score += 2;
    if (params.propDescEn && preset.keywords.test(params.propDescEn)) score += 2;
    return { preset, score };
  })
    .sort((a, b) => b.score - a.score);

  const selected: ManhwaPosePreset[] = [];
  const seenCategories = new Set<string>();
  // First pass: pick top scoring poses while encouraging variety when scores tie
  for (const item of scored) {
    if (selected.length >= count) break;
    if (item.score > 0 || !seenCategories.has(item.preset.category)) {
      selected.push(item.preset);
      seenCategories.add(item.preset.category);
    }
  }
  for (const item of scored) {
    if (selected.length >= count) break;
    if (!selected.some((s) => s.id === item.preset.id)) {
      selected.push(item.preset);
    }
  }
  return selected.slice(0, count);
}

export function matchBestPoseReferenceForPanel(
  project: StudioProject,
  panel: StoryboardPanel,
  leadCharId?: string,
): { id: string; name: string; label: string; url: string; score: number } | null {
  const shotLower = `${panel.shotType || ""} ${panel.cameraAngle || ""}`.toLowerCase();
  // Never force a full-body pose sheet onto tiny face/macro ECU close-ups
  if (/extreme[-_\s]?close|\becu\b|ماكرو|تفصيل دقيق/.test(shotLower)) {
    return null;
  }

  const assets = project.poseAssets || [];
  if (assets.length === 0) return null;

  const targetCharId = leadCharId || panel.characterIds?.[0];
  const candidateAssets = targetCharId
    ? assets.filter((a) => a.characterId === targetCharId)
    : assets;
  const poolAssets = candidateAssets.length > 0 ? candidateAssets : assets;

  const panelHaystack = [
    panel.action,
    panel.poseDirective,
    panel.englishVisualPrompt,
    panel.handAndPropAction,
    panel.blockingAxis,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let best: { id: string; name: string; label: string; url: string; score: number } | null = null;

  for (const asset of poolAssets) {
    for (const pose of asset.poses || []) {
      if (!pose.imageUrl || pose.status !== "ready") continue;
      let score = 0;
      if (targetCharId && asset.characterId === targetCharId) score += 2;
      if (panel.activePropId && asset.propCardId === panel.activePropId) score += 3;
      if (panel.graspType && pose.graspType === panel.graspType) score += 2;

      const matchedPreset = MANHWA_POSE_PRESETS.find((p) => p.labelAr === pose.label || p.id === pose.posePresetId);
      if (matchedPreset && matchedPreset.keywords.test(panelHaystack)) {
        score += 4;
      }

      const cueTokens = `${pose.actionCueEn || ""} ${pose.label || ""}`
        .toLowerCase()
        .split(/[^a-z\u0600-\u06FF]+/)
        .filter((t) => t.length >= 4);
      for (const tok of cueTokens) {
        if (panelHaystack.includes(tok)) score += 1;
      }

      if (!best || score > best.score) {
        best = {
          id: pose.id,
          name: pose.actionCueEn || pose.label || "Character Pose Guide",
          label: pose.label,
          url: pose.imageUrl,
          score,
        };
      }
    }
  }

  // Only attach pose reference if there is meaningful contextual alignment
  if (!best || best.score < 3) return null;
  return best;
}
