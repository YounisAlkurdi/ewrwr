import type { ChapterEntry, ChapterScenePlan, StudioProject } from "../types/studio";

export type PrologueArchetype =
  | "mystery-investigation"
  | "dark-fantasy-action"
  | "scifi-system"
  | "psychological-horror"
  | "comedy-slice-of-life"
  | "drama-romance";

export interface PrologueArchetypeSpec {
  id: PrologueArchetype;
  labelAr: string;
  recommendedPanels: number;
  hookFormulaAr: string;
  defaultTitlePrefixAr: string;
  suggestedOverlayHintAr: string;
  continuityRuleAr: string;
  psychologyPacingAr: string;
}

const ARCHETYPE_SPECS: Record<PrologueArchetype, PrologueArchetypeSpec> = {
  "mystery-investigation": {
    id: "mystery-investigation",
    labelAr: "تمهيد تحقيق وغموض",
    recommendedPanels: 10,
    hookFormulaAr:
      "همسات الشارع حول ظاهرة غريبة ← لقطة خبر أو منشور عن اختفاءات/بلاغات ← لمحة عابرة لموقع أو شاهد قبل الحدث ← المحقق يغلق الملف بجملة حاسمة تعلن بداية التحقيق.",
    defaultTitlePrefixAr: "تمهيد: قبل فتح الملف",
    suggestedOverlayHintAr: "خبر عاجل أو تعليقات ناس تتساءل عن الوقائع الغريبة",
    continuityRuleAr:
      "ازرع دليلاً بصرياً واحداً (توقيت/منشور/شاهد عابر) دون حرق هوية الفاعل أو لغز الفصل 1.",
    psychologyPacingAr:
      "افتح بفجوة معرفية (أثر ناقص أو خبر متداول دون تفسير) ← صعّد القلق بهمس عابر وإيقاع هادئ يضغط على الأعصاب ← اكسر الأمان بتباين بين شارع عادي وتفصيل غير منطقي ← أظهر تردد الشاهد أو المحقق بلغة الجسد (نظرة معلّقة أو قبضة يد على الملف) قبل الجملة الحاسمة.",
  },
  "dark-fantasy-action": {
    id: "dark-fantasy-action",
    labelAr: "تمهيد فانتازيا داكنة وأكشن",
    recommendedPanels: 10,
    hookFormulaAr:
      "نذير صامت في العالم أو الطقس ← قلق وهمسات السكان حول الشذوذ ← لمحة سريعة عن أثر أو حادثة مجهولة ← البطل أو القوى الخفية تستشعر اقتراب العاصفة.",
    defaultTitlePrefixAr: "تمهيد: قبل السقوط الأول",
    suggestedOverlayHintAr: "إشعار إنذار أو سجل مراقبة قديم يعكس حجم الخطر",
    continuityRuleAr:
      "اعرض خطورة العالم بالصور والأجواء فقط دون شرح تاريخ الإمبراطوريات أو قوانين القوة مطوّلاً.",
    psychologyPacingAr:
      "ازرع سؤال خطر غامض دون كشف العدو كاملاً ← صعّد التوتر من صمت ثقيل إلى تصدّع أو شرارة أولى ← اصنع تبايناً بين هدوء الناس وثِقَل النذير ← أظهر حذر البطل بلغة جسد صامتة (توقّف أنفاس، شدّ الأصابع على الأثر) قبل الاقتحام.",
  },
  "scifi-system": {
    id: "scifi-system",
    labelAr: "تمهيد خيال علمي ونظام",
    recommendedPanels: 10,
    hookFormulaAr:
      "بث إخباري أو إشعار رقمي متقطع ← ظاهرة تقنية شاذة يلاحظها العابرون ← قراءة عدّاد أو سجل زمني مقلق ← لحظة الصفر قبل أن ينطلق الحدث في الفصل 1.",
    defaultTitlePrefixAr: "تمهيد: ما قبل الإشارة صفر",
    suggestedOverlayHintAr: "واجهة إشعار نظام أو شريط أخبار رقمي متقطع",
    continuityRuleAr:
      "ازرع المصطلح/الظاهرة عبر شاشة أو لقطة سريعة بدون شرح علمي طويل أو حوار تعليمي.",
    psychologyPacingAr:
      "اخلق فجوة معرفية بإشعار مبتور أو توقيت مستحيل ← صعّد ضغط الوقت بعدّاد أو نبضة صامتة ← اصنع تبايناً بين تجاهل المارة وإدراك شاهد واحد للخطر ← أظهر تردد اليد فوق الشاشة واتساع الحدقتين قبل لحظة الصفر.",
  },
  "psychological-horror": {
    id: "psychological-horror",
    labelAr: "تمهيد رعب وتشويق نفسي",
    recommendedPanels: 9,
    hookFormulaAr:
      "تفصيل يومي مألوف وهادئ ← ملاحظة صغيرة غير منطقية في الشارع أو المكان ← همسة أو خبر متداول يزيد الارتياب ← نظرة صامتة تكسر الأمان وتفتح الفصل 1.",
    defaultTitlePrefixAr: "تمهيد: حين تغيّر الصمت",
    suggestedOverlayHintAr: "تعليق أو رسالة قصيرة غامضة من شخص لا يجيب بعد ذلك",
    continuityRuleAr:
      "حافظ على الصمت والفواصل الواسعة ولا تكشف مصدر التهديد بالكامل في الفصل 0.",
    psychologyPacingAr:
      "راهن على الفجوة المعرفية (تُظهر الأثر وتُخفي الفاعل تماماً) ← صعّد الارتياب ببطء عبر فواصل واسعة وصمت ثقيل ← اضرب بتباين حاد بين لحظة منزلية آمنة وتفصيل واحد مريب ← ركّز على لغة الجسد الدقيقة (جمود الكتفين، التردد قبل فتح الباب، نظرة جانبية حذرة).",
  },
  "comedy-slice-of-life": {
    id: "comedy-slice-of-life",
    labelAr: "تمهيد كوميدي / حياة يومية",
    recommendedPanels: 9,
    hookFormulaAr:
      "موقف يومي طريف أو شائعة في الشارع/المدرسة ← تعليقات وردود أفعال متناقضة ← مفارقة صغيرة تُعرّف طبع البطل بسرعة ← تلميح خفيف للورطة التي يبدأ بها الفصل 1.",
    defaultTitlePrefixAr: "تمهيد: يوم عادي جداً… تقريباً",
    suggestedOverlayHintAr: "منشور أو سلسلة تعليقات طريفة تشرح سمعة البطل أو الموقف",
    continuityRuleAr:
      "اعتمد على الإيقاع الخفيف وردود الفعل والتعبيرات المضحكة دون حشو أو تعريفات طويلة للشخصيات.",
    psychologyPacingAr:
      "اخلق فضولاً طريفاً عبر التناقض بين الشائعة الضخمة والواقع الساخر ← صعّد التوقّع بإيقاع متلاحق ← استخدم التباين بين تعبير جاد وموقف محرج ← أبرز لغة الجسد والتعابير المترددة قبل أن ينكشف البطل.",
  },
  "drama-romance": {
    id: "drama-romance",
    labelAr: "تمهيد درامي / إنساني",
    recommendedPanels: 9,
    hookFormulaAr:
      "لحظة يومية هادئة تحمل ثغرة عاطفية ← لمحة عن حياة البطل وما يهمسه الناس عنه ← غرض أو رسالة قديمة عالقة ← تقاطع عابر يمهّد للقاء أو القرار في الفصل 1.",
    defaultTitlePrefixAr: "تمهيد: قبل أن يلتقيا",
    suggestedOverlayHintAr: "رسالة هاتفية قديمة أو إشعار موعد متروك بلا رد",
    continuityRuleAr:
      "ركّز على لغة الجسد والتفاصيل الصغيرة الحميمية بدل المونولوج التفسيري الطويل.",
    psychologyPacingAr:
      "افتح بسؤال عاطفي صامت حول رسالة أو غرض عالق ← صعّد الإحساس بهدوء عبر تفاصيل قريبة لا خطابات طويلة ← اصنع تبايناً بين ضجيج المكان وعزلة الشخصية ← اجعل التردد في الخطوة أو إبعاد النظر يقول كل شيء قبل النطق.",
  },
};

export function isPrologueChapter(
  chapter?: Pick<ChapterEntry, "number" | "isPrologue"> | null,
): boolean {
  if (!chapter) return false;
  return Boolean(chapter.isPrologue) || chapter.number === 0;
}

export function formatChapterLabel(
  chapter?: Pick<ChapterEntry, "number" | "isPrologue"> | null,
  options?: { compact?: boolean },
): string {
  if (!chapter) return "الفصل";
  if (isPrologueChapter(chapter)) {
    return options?.compact ? "الفصل 0 · تمهيد" : "الفصل 0 (تمهيد)";
  }
  return `الفصل ${chapter.number}`;
}

export function sortChaptersChronologically(chapters: ChapterEntry[]): ChapterEntry[] {
  return [...chapters].sort((a, b) => {
    const aIsP = isPrologueChapter(a) ? -1 : 0;
    const bIsP = isPrologueChapter(b) ? -1 : 0;
    if (a.number !== b.number) return a.number - b.number;
    return aIsP - bIsP;
  });
}

export function getPrologueArchetypeSpec(archetype: PrologueArchetype): PrologueArchetypeSpec {
  return ARCHETYPE_SPECS[archetype];
}

export function classifyPrologueArchetype(
  project?: Pick<
    StudioProject,
    "format" | "discovery" | "synopsis" | "narrativeToneMode" | "styleProfile"
  > | null,
): PrologueArchetype {
  if (!project) return "mystery-investigation";

  if (project.narrativeToneMode === "noir-investigation") return "mystery-investigation";
  if (project.narrativeToneMode === "psychological-thriller") return "psychological-horror";
  if (project.narrativeToneMode === "dark-fantasy") return "dark-fantasy-action";
  if (project.narrativeToneMode === "scifi-system") return "scifi-system";
  if (project.narrativeToneMode === "human-drama") return "drama-romance";

  const primaryText = [
    project.discovery?.primaryGenre,
    project.format,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const matchArchetype = (src: string): PrologueArchetype | null => {
    if (/كوميدي|ساخر|حياة\s*يومي|مدرسي|comedy|slice\s*of\s*life|romcom/.test(src)) {
      return "comedy-slice-of-life";
    }
    if (/تحقيق|جريمة|بوليسي|نوار|محقق|mystery|detective|noir|crime/.test(src)) {
      return "mystery-investigation";
    }
    if (/فانتازيا|داكنة|أكشن|قتال|شينوبي|سحر|صياد|قوى|dark\s*fantasy|fantasy|action|shonen/.test(src)) {
      return "dark-fantasy-action";
    }
    if (/غموض|اختفاء/.test(src)) {
      return "mystery-investigation";
    }
    if (/رعب|تشويق\s*نفسي|كابوس|horror|psychological|thriller/.test(src)) {
      return "psychological-horror";
    }
    if (/خيال\s*علمي|نظام|سايبربانك|مستقبل|فضاء|sci-?fi|cyber|system/.test(src)) {
      return "scifi-system";
    }
    if (/رومانسي|دراما\s*إنسان|إنساني|مشاعر|romance|drama/.test(src)) {
      return "drama-romance";
    }
    return null;
  };

  const primaryHit = matchArchetype(primaryText);
  if (primaryHit) return primaryHit;

  const secondaryText = [
    project.discovery?.secondaryGenres,
    project.discovery?.tone,
    project.synopsis?.logline,
    project.synopsis?.premise,
    project.styleProfile?.name,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return matchArchetype(secondaryText) || "drama-romance";
}

function getChapterOne(project: StudioProject): ChapterEntry | undefined {
  return (
    project.chapters.find((c) => c.number === 1) ||
    sortChaptersChronologically(project.chapters).find((c) => c.number > 0)
  );
}

/**
 * Generates a short, suspenseful, genre-tailored Chapter 0 (prologue) entry for ANY
 * studio project, automatically planting atmosphere/rumor/news hooks and handing off
 * seamlessly into Chapter 1 without spoiling Chapter 1's twist.
 */
export function buildPrologueChapterEntry(
  project: StudioProject,
  options?: { customTitle?: string; panelCount?: number },
): ChapterEntry {
  const archetype = classifyPrologueArchetype(project);
  const spec = getPrologueArchetypeSpec(archetype);
  const ch1 = getChapterOne(project);
  const totalPanels = Math.min(12, Math.max(8, options?.panelCount ?? spec.recommendedPanels));

  const mainEnv = project.environments[0]?.name || "الشارع الرئيسي";
  const secondEnv =
    project.environments[1]?.name ||
    ch1?.plan.scenes[0]?.locationName ||
    project.environments[0]?.name ||
    "الموقع المحوري";
  const leadChar = project.characters[0]?.canonicalName || "الشخصية الرئيسية";
  const witnessOrSecond = project.characters[1]?.canonicalName;

  const ch1Title = ch1?.title?.trim();
  const ch1FirstLoc = ch1?.plan.scenes[0]?.locationName?.trim();
  const hookTarget = ch1Title
    ? `تمهيد مشوّق يسلم مباشرة إلى الفصل 1 («${ch1Title}»)`
    : "تمهيد مشوّق يسلم مباشرة إلى افتتاحية الفصل 1";

  const scenes: ChapterScenePlan[] = buildArchetypeScenes({
    archetype,
    spec,
    mainEnv,
    secondEnv,
    leadChar,
    witnessOrSecond,
    ch1FirstLoc,
    projectTitle: project.title,
    totalPanels,
  });

  const closingHook = ch1Title
    ? `إغلاق مفاجئ يربط الخيط المزروع هنا ببداية الفصل 1 («${ch1Title}»)${ch1FirstLoc ? ` في ${ch1FirstLoc}` : ""} دون حرق المفاجأة.`
    : `لقطة أخيرة معلّقة تفتح باب الحدث الأول في «${project.title}» فوراً.`;

  const title =
    options?.customTitle?.trim() ||
    (archetype === "mystery-investigation"
      ? `تمهيد: همسات ما قبل «${ch1Title || project.title}»`
      : spec.defaultTitlePrefixAr);

  const actualBudgetTotal = scenes.reduce((acc, s) => acc + Math.max(1, s.panelBudget || 0), 0);

  return {
    id: `ch-0-prologue-${Date.now().toString(36)}`,
    number: 0,
    isPrologue: true,
    title,
    arcName: ch1?.arcName || project.seasonArcs?.[0]?.name || "تمهيد القوس الأول",
    standardSize: ch1?.standardSize || "webtoon-long-800x1600",
    actionRefNote: `${spec.labelAr} (${actualBudgetTotal} لوحات سريعة): ${spec.hookFormulaAr}`,
    status: "planning",
    editedAfterCanon: false,
    plan: {
      version: 1,
      objective: `تقديم مدخل قصير ومشوّق (${actualBudgetTotal} لوحات) لـ«${project.title}» يكشف أجواء العالم ويزرع خيط القصة الرئيسي قبل بدء الفصل 1، بأسلوب العرض البصري السريع دون شرح ممل.`,
      arcFunction: hookTarget,
      closingHook,
      allowedReveals: [
        `الأجواء العامة والظاهرة/التوتر الذي يسبق أحداث «${project.title}»`,
        `إشارة عابرة (خبر/همسة/تفصيل بصري) تجعل دخلة الفصل 1 مفهومة فوراً`,
      ],
      continuityRequirements: [
        spec.continuityRuleAr,
        `إجمالي هذا التمهيد مضبوط بالضبط على ${actualBudgetTotal} لوحة سريعة الإيقاع (قراءة أقل من دقيقة).`,
        "قاعدة العرض لا الشرح: استخدم حواراً قصيراً (3–9 كلمات للفقاعة) واجعل الأخبار أو الهمسات أو الصحف تندمج عضوياً في المشهد.",
        ch1Title
          ? `يجب أن تسلم آخر لوحة مباشرة إلى بداية الفصل 1 («${ch1Title}») دون تكرار أحداثه.`
          : "يجب أن تنتهي اللوحة الأخيرة بخطاف يجرّ القارئ مباشرة إلى الفصل 1.",
      ],
      scenes,
      approvalStatus: "pending",
      updatedAt: new Date().toISOString(),
    },
    revisions: [],
    activeRevisionId: null,
    panels: [],
    latestSnapshot: null,
    continuityIssues: [],
  };
}

function buildArchetypeScenes(args: {
  archetype: PrologueArchetype;
  spec: PrologueArchetypeSpec;
  mainEnv: string;
  secondEnv: string;
  leadChar: string;
  witnessOrSecond?: string;
  ch1FirstLoc?: string;
  projectTitle: string;
  totalPanels: number;
}): ChapterScenePlan[] {
  const b1 = Math.max(2, Math.floor(args.totalPanels * 0.3));
  const b2 = Math.max(3, Math.floor(args.totalPanels * 0.35));
  const b3 = Math.max(2, args.totalPanels - b1 - b2);

  switch (args.archetype) {
    case "mystery-investigation":
      return [
        {
          id: "sc-0-1",
          title: "أجواء العالم وهمسات الناس",
          locationName: args.mainEnv,
          timeOfDay: "مساء — أجواء يومية مشحونة",
          clockTime: "21:15",
          entryTransition: "لقطة افتتاحية طبيعية في شارع حي أو مقهى أو زاوية يومية حيث تتقاطع أحاديث الناس مع عنوان عابر",
          requiredProps: ["شاشة هاتف أو صحيفة مطوية تعرض عنواناً عابراً"],
          causalLink: "انتشار الحديث عن ظاهرة أو اختفاءات قبل يوم من حادثة الفصل 1",
          charactersInScene: [],
          conflict: "الناس تتداول أخباراً غير مفسّرة عن وقائع غريبة وسط روتينهم اليومي.",
          outcomeShift: "تتضح للقارئ خلفية العالم وأهمية الظاهرة قبل دخول المحقق إلى الموقع الرئيسي.",
          panelBudget: b1,
        },
        {
          id: "sc-0-2",
          title: "خيط عابر قبل اليوم الحاسم",
          locationName: args.ch1FirstLoc || args.secondEnv,
          timeOfDay: "ليل — قبل أحداث الفصل 1 بيوم",
          clockTime: "22:40",
          entryTransition: "قطع بصري سريع نحو المكان المحوري أو لقطة عابرة للشاهد",
          requiredProps: ["تفصيل مادي صغير يُزرع كدليل مبكر"],
          causalLink: "الواقعة العابرة تترك أثراً صامتاً سيصبح محور الفصل 1",
          charactersInScene: args.witnessOrSecond ? [args.witnessOrSecond] : [],
          conflict: "ملاحظة تفصيل غير مألوف أو لقاء عابر يمرّ سريعاً لكنه مقلق.",
          outcomeShift: "زرع أول سؤال حقيقي في ذهن القارئ حول ما حدث هنا.",
          panelBudget: b2,
        },
        {
          id: "sc-0-3",
          title: "قرار فتح التحقيق",
          locationName: args.secondEnv,
          timeOfDay: "ليلة متأخرة",
          clockTime: "23:30",
          entryTransition: "انتقال إلى مكتب أو زاوية هادئة يضيئها مصباح واحد",
          requiredProps: ["ملف القضية أو صورة/إشعار مرتبط بالواقعة"],
          causalLink: "الأخبار والأثر العابر يدفعان البطل لأخذ القضية بجدية",
          charactersInScene: [args.leadChar],
          conflict: `${args.leadChar} يراجع الإشارات المتفرقة ويقرر أنه لن ينتظر حتى تتكرر الواقعة.`,
          outcomeShift: "جملة حاسمة قصيرة تغلق التمهيد وتفتح الباب مباشرة للفصل 1.",
          panelBudget: b3,
        },
      ];

    case "comedy-slice-of-life":
      return [
        {
          id: "sc-0-1",
          title: "شائعة اليوم في الشارع",
          locationName: args.mainEnv,
          timeOfDay: "صباح حيوي",
          clockTime: "08:10",
          entryTransition: "لقطة خفيفة للعابرين أو منشور سريع تتداوله الناس بضحك ودهشة",
          requiredProps: ["منشور أو سلسلة تعليقات طريفة على الهاتف"],
          causalLink: "سمعة البطل أو الموقف الغريب يسبق ظهوره الفعلي",
          charactersInScene: [],
          conflict: "الجميع يروي نسخة مبالغاً فيها عمّا يحدث في المكان.",
          outcomeShift: "تمهيد مرح يضبط نبرة العمل من أول لحظة.",
          panelBudget: b1,
        },
        {
          id: "sc-0-2",
          title: "الواقع بعكس الشائعة",
          locationName: args.secondEnv,
          timeOfDay: "صباح",
          clockTime: "08:30",
          entryTransition: "قطع كوميدي سريع يكشف حقيقة الموقف أو ارتباك البطل",
          requiredProps: [],
          causalLink: "مقارنة ساخرة بين كلام الناس وحقيقة تصرفات البطل",
          charactersInScene: args.witnessOrSecond ? [args.leadChar, args.witnessOrSecond] : [args.leadChar],
          conflict: `${args.leadChar} يقع في مفارقة يومية تكشف طبعه ورد فعله الطريف.`,
          outcomeShift: "تعلق القارئ بالشخصية وابتسامته قبل بدء الحبكة.",
          panelBudget: b2,
        },
        {
          id: "sc-0-3",
          title: "بداية الورطة",
          locationName: args.ch1FirstLoc || args.secondEnv,
          timeOfDay: "قبيل الحدث الأول",
          clockTime: "09:00",
          entryTransition: "إشعار مفاجئ أو دخول شخصية غير متوقعة",
          requiredProps: ["إشعار أو رسالة تُفجّر الموقف"],
          causalLink: "هذا الإشعار هو الشرارة المباشرة لأحداث الفصل 1",
          charactersInScene: [args.leadChar],
          conflict: "يتلقى البطل خبراً يفسد خطته الهادئة لليوم.",
          outcomeShift: "خاتمة خفيفة ومشوّقة تقود مباشرة للوحة الأولى من الفصل 1.",
          panelBudget: b3,
        },
      ];

    case "scifi-system":
      return [
        {
          id: "sc-0-1",
          title: "إشارة غير مسجّلة",
          locationName: args.mainEnv,
          timeOfDay: "ليل — إضاءة تقنية باردة",
          clockTime: "23:40",
          entryTransition: "شريط أخبار أو شاشة عامة ترمش بإشعار غريب للحظة",
          requiredProps: ["واجهة خبر أو تنبيه رقمي شاذ"],
          causalLink: "رصد أول خلل طفيف قبل الصدمة الكبرى في الفصل 1",
          charactersInScene: [],
          conflict: "المارة يتجاهلون وميض الإشعار بينما تسجّل الأنظمة شذوذاً حقيقياً.",
          outcomeShift: "تأسيس لغز تقني يثير الفضول دون أي شرح إنشائي.",
          panelBudget: b1,
        },
        {
          id: "sc-0-2",
          title: "ملاحظة العابرين للظاهرة",
          locationName: args.ch1FirstLoc || args.secondEnv,
          timeOfDay: "ليل متأخر",
          clockTime: "23:50",
          entryTransition: "لقطة قريبة على ساعة/عدّاد أو انعكاس الشاشة على الوجوه",
          requiredProps: ["عدّاد زمني أو خريطة إشارات"],
          causalLink: "الخلل يتسارع ويقترب من نطاق البطل",
          charactersInScene: args.witnessOrSecond ? [args.witnessOrSecond] : [],
          conflict: "شاهد واحد يدرك أن التوقيت أو الظاهرة ليست عطلاً عابراً.",
          outcomeShift: "رفع التوتر الزمني قبيل انطلاق النظام.",
          panelBudget: b2,
        },
        {
          id: "sc-0-3",
          title: "العدّ التنازلي للفصل الأول",
          locationName: args.secondEnv,
          timeOfDay: "قبيل لحظة الصفر",
          clockTime: "23:58",
          entryTransition: "تركيز قريب على عيني البطل وانعكاس التنبيه",
          requiredProps: ["جهاز/إشعار يستيقظ للمرة الأولى"],
          causalLink: "لحظة الالتقاء الأولى مع القاعدة التي ستحكم الفصل 1",
          charactersInScene: [args.leadChar],
          conflict: `${args.leadChar} يلتقط الإشارة الشاذة قبل الجميع ويأخذ قراره الأول.`,
          outcomeShift: "توقف حاد يسلّم مباشرة للحظة انفجار الفصل 1.",
          panelBudget: b3,
        },
      ];

    case "psychological-horror":
      return [
        {
          id: "sc-0-1",
          title: "تفصيل مألوف يشوبه خلل",
          locationName: args.mainEnv,
          timeOfDay: "غسق رمادي هادئ",
          clockTime: "18:45",
          entryTransition: "مشهد عادي جداً يكسره تفصيل واحد غير مريح في الخلفية",
          requiredProps: [],
          causalLink: "الارتياب يبدأ من شيء صغير يتجاهله معظم الناس",
          charactersInScene: [],
          conflict: "المارة يمرّون بسرعة وهم يتهامسون حول واقعة لا أحد يجرؤ على تفسيرها.",
          outcomeShift: "زرع قلق خفي يجعل القارئ يراقب كل زاوية.",
          panelBudget: b1,
        },
        {
          id: "sc-0-2",
          title: "رسالة بلا رد",
          locationName: args.ch1FirstLoc || args.secondEnv,
          timeOfDay: "ليل صامت",
          clockTime: "21:20",
          entryTransition: "انتقال صامت إلى شاشة هاتف أو أثر متروك",
          requiredProps: ["رسالة أو منشور غريب لم يُحذف"],
          causalLink: "الأثر الرقمي أو المادي يؤكد أن الشائعة ليست خيالاً",
          charactersInScene: args.witnessOrSecond ? [args.witnessOrSecond] : [],
          conflict: "شخص ما يحاول تنبيه الآخرين بكلمة واحدة قبل أن ينقطع أثره.",
          outcomeShift: "تثبيت التوتر النفسي قبل ظهور البطل.",
          panelBudget: b2,
        },
        {
          id: "sc-0-3",
          title: "بداية المراقبة",
          locationName: args.secondEnv,
          timeOfDay: "ليل عميق",
          clockTime: "23:10",
          entryTransition: "لقطة مقربة صامتة على البطل يحدق في التفصيل غير المنطقي",
          requiredProps: ["التفصيل الغامض نفسه الذي يظهر مجدداً"],
          causalLink: "تقاطع خط البطل مع الخيط المزروع في المشهد الأول",
          charactersInScene: [args.leadChar],
          conflict: `${args.leadChar} يدرك أن الشيء نفسه يقترب من محيطه هذه المرة.`,
          outcomeShift: "نهاية صامتة مرعبة تسلم مباشرة إلى الفصل 1.",
          panelBudget: b3,
        },
      ];

    case "drama-romance":
      return [
        {
          id: "sc-0-1",
          title: "إيقاع الحياة اليومية",
          locationName: args.mainEnv,
          timeOfDay: "مساء دافئ هادئ",
          clockTime: "17:30",
          entryTransition: "لقطة دافئة لعالم العمل وحركة الناس العادية",
          requiredProps: [],
          causalLink: "تأسيس الهدوء الذي سيغيّره لقاء أو حدث الفصل 1",
          charactersInScene: [],
          conflict: "همسات عابرة عن تغيّر صغير أو سمعة تلاحق البطل بصمت.",
          outcomeShift: "تعاطف سريع مع جو القصة ومزاجها العاطفي.",
          panelBudget: b1,
        },
        {
          id: "sc-0-2",
          title: "غرض أو رسالة عالقة",
          locationName: args.secondEnv,
          timeOfDay: "غسق",
          clockTime: "18:10",
          entryTransition: "لقطة قريبة على تفصيل يعبّر عن ذاكرة أو فراغ داخلي",
          requiredProps: ["رسالة قديمة أو غرض شخصي محفوظ"],
          causalLink: "الدافع العاطفي الذي يجعل أحداث الفصل 1 ذات معنى",
          charactersInScene: [args.leadChar],
          conflict: `${args.leadChar} يحتفظ بأثر يذكّره بما فقده أو بما يتجنب مواجهته.`,
          outcomeShift: "يتضّح الهدف الإنساني للبطل في لقطتين بلا إطالة.",
          panelBudget: b2,
        },
        {
          id: "sc-0-3",
          title: "العابر الذي يغيّر المسار",
          locationName: args.ch1FirstLoc || args.secondEnv,
          timeOfDay: "مساء",
          clockTime: "19:00",
          entryTransition: "لمحة سريعة أو تقاطع نظرات عابر",
          requiredProps: [],
          causalLink: "تمهيد رقيق يفتح باب اللقاء أو القرار في الفصل 1",
          charactersInScene: args.witnessOrSecond ? [args.leadChar, args.witnessOrSecond] : [args.leadChar],
          conflict: "لحظة قصيرة تكسر روتين البطل وتزرع سؤالاً دافئاً.",
          outcomeShift: "ختام أنيق يشدّ القارئ لبداية الفصل 1.",
          panelBudget: b3,
        },
      ];

    case "dark-fantasy-action":
    default:
      return [
        {
          id: "sc-0-1",
          title: "نذير في الأفق",
          locationName: args.mainEnv,
          timeOfDay: "غسق ثقيل ومشحون",
          clockTime: "20:30",
          entryTransition: "لقطة واسعة تؤسس لرهبة العالم وهمسات سكانه القلقة",
          requiredProps: [],
          causalLink: "بوادر الشذوذ تظهر في أطراف العالم قبل ليلة الفصل 1",
          charactersInScene: [],
          conflict: "العابرون يتبادلون الهمس حول نذير لم يروه منذ سنوات.",
          outcomeShift: "فهم القارئ لمستوى الخطر والأجواء قبل دخول المعركة.",
          panelBudget: b1,
        },
        {
          id: "sc-0-2",
          title: "الأثر الذي استيقظ",
          locationName: args.ch1FirstLoc || args.secondEnv,
          timeOfDay: "ليل",
          clockTime: "22:15",
          entryTransition: "قطع حاد إلى موقع الظاهرة أو تفصيل غامض يتصدّع",
          requiredProps: ["أثر/إشارة غريبة تلمح لقاعدة العالم"],
          causalLink: "الظاهرة الصغيرة تفسّر لماذا سينفجر الوضع في الفصل 1",
          charactersInScene: args.witnessOrSecond ? [args.witnessOrSecond] : [],
          conflict: "لحظة توتر تكشف أن الحاجز أو التوازن القديم لم يعد ثابتاً.",
          outcomeShift: "رفع الترقب وزرع أول سؤال مشوّق.",
          panelBudget: b2,
        },
        {
          id: "sc-0-3",
          title: "قبل العاصفة",
          locationName: args.secondEnv,
          timeOfDay: "ليلة الحدث",
          clockTime: "23:45",
          entryTransition: "لقطة مقربة للبطل أو الظل المحرك وهو يلمح النذير",
          requiredProps: [],
          causalLink: "ربط النذير مباشرة بالخطاف الافتتاحي للفصل 1",
          charactersInScene: [args.leadChar],
          conflict: `${args.leadChar} يدرك أن الهدوء لن يصمد هذه الليلة.`,
          outcomeShift: "جملة قصيرة معلّقة تسلّم فوراً إلى الفصل 1.",
          panelBudget: b3,
        },
      ];
  }
}

/**
 * Builds an explicit Arabic LLM prompt block for Chapter 0 (prologue) so planning,
 * drafting, and storyboarding always stay short (8-12 panels), visual, genre-native,
 * and spoiler-free with a direct hook into Chapter 1.
 */
export function buildProloguePromptDirective(args: {
  projectTitle?: string;
  genre?: string;
  tone?: string;
  synopsis?: string;
  narrativeToneMode?: StudioProject["narrativeToneMode"];
  targetPanelCount?: number;
  ch1Title?: string;
}): string {
  const archetype = classifyPrologueArchetype({
    format: args.genre || "",
    discovery: {
      format: "",
      primaryGenre: args.genre || "",
      secondaryGenres: "",
      audience: "",
      rating: "",
      tone: args.tone || "",
      centralQuestion: "",
      protagonistGoalAndFlaw: "",
      worldTwist: "",
      avoids: "",
      lengthPlan: "",
      endingPreference: "",
    },
    synopsis: {
      logline: args.synopsis || "",
      premise: "",
      dramaticPromise: "",
      emotionalCore: "",
      distinctivePoints: [],
      openQuestions: [],
      endingNote: "",
      status: "pending",
    },
    styleProfile: {
      id: "tmp",
      name: "",
      version: "1",
      lineworkAndTone: "",
      colorPaletteDesc: "",
      negativeGlobal: "",
    },
    narrativeToneMode: args.narrativeToneMode,
  });
  const spec = getPrologueArchetypeSpec(archetype);
  const count = Math.min(12, Math.max(8, args.targetPanelCount || spec.recommendedPanels));

  return `
**توجيه إلزامي خاص بالفصل 0 (البرولوج التمهيدي القصير — ${spec.labelAr})**:
- هذا **فصل تمهيدي قصير (Prologue)** مدته أقل من دقيقة (${count} لوحات سريعة فقط) لتمهيد القصة وجعل دخول القارئ للفصل 1 سلساً ومشوّقاً.
- **البنية الإلزامية لهذا العمل:** ${spec.hookFormulaAr}
- **محرّك التشويق النفسي والانغماس للقارئ:**
  * طبّق هذه الإستراتيجية المناسبة لنوع القصة: ${spec.psychologyPacingAr}
  * اجمع دائماً بين: (1) **فجوة معرفية للفضول** (تُلمّح للأثر دون كشف السبب فوراً)، (2) **تصعيد توتر تدريجي** عبر فواصل وإيقاع مدروس، (3) **تباين عاطفي** يكسر التوقّع بين مشهد مألوف وتفصيل غير مطمئن، (4) **لغة جسد وتردد قبل القرار** (أيدٍ متشددة، نظرة معلّقة، صمت قصير).
- **عنصر بصري مقترح لشدّ القارئ:** ${spec.suggestedOverlayHintAr} (عند ملاءمته لعالم القصة — استعمله كـ \`screenOrDocumentContent\` / \`screenOverlays\` موجز بدل فقرة شرح طويلة).
- **ممنوعات صارمة:**
  * ممنوع حشو المعلومات أو الشرح المطوّل للتاريخ والقوانين (Show, Don't Tell).
  * ممنوع حرق مفاجأة أو نهاية الفصل 1${args.ch1Title ? ` («${args.ch1Title}»)` : ""}.
  * اجعل كل فقاعة حوار قصيرة ومكثفة (3–9 كلمات)، مع لوحة أو لوحتين صامتتين ترفعان التوتر.
- **التسليم الإلزامي:** اختم اللوحة الأخيرة بخطاف قصير يمهّد مباشرةً إلى الفصل 1${args.ch1Title ? ` («${args.ch1Title}»)` : ""}.
`;
}
