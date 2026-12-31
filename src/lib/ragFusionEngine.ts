import type { FusionMetadata, KnowledgeWork, RagCollection, RagDomain } from "../types/studio";
import { isEligibleForRag } from "./knowledgeRag";
import { RAG_DOMAIN_META } from "./megaLegalCorpus";

const VISUAL_BLOCKED_DOMAINS = new Set<RagDomain>(["style_guide", "page_templates", "lighting", "motion"]);

export function inferFusionCollection(domains: RagDomain[]): Exclude<RagCollection, "series"> {
  if (domains.some((d) => d === "combat")) return "action";
  if (domains.some((d) => d === "literature")) return "literature";
  return "story";
}

export function formatFusionFullText(work: KnowledgeWork): string {
  const meta = work.fusionMeta;
  if (!meta) {
    return [work.title, work.excerptOrNotes || ""].filter(Boolean).join("\n\n").trim();
  }
  return [
    `# ${work.title}`,
    "",
    `التصنيف السردي الهجين: ${meta.domainLabels.join(" × ")}`,
    meta.sourceTitles.length > 0 ? `المصادر النصية المستلهمة: ${meta.sourceTitles.join(" + ")}` : "",
    "",
    "## قانون العالم والسرد الجديد",
    meta.novelRule,
    "",
    meta.lightingRule ? "## إيقاع الصراع والحوار الدرامي" : "",
    meta.lightingRule || "",
    "",
    "## الخطاف الافتتاحي (Cold Open)",
    meta.chapterHook,
    "",
    "## النبضات السردية والحوارية الثلاث",
    ...meta.visualSequence.map((beat, idx) => `${idx + 1}. ${beat}`),
  ]
    .filter((line) => line !== undefined && line !== "")
    .join("\n")
    .trim();
}

export interface FusionResult {
  work: KnowledgeWork;
  fusionMeta: FusionMetadata;
}

const HYBRID_TITLE_TEMPLATES: {
  domains: [RagDomain, RagDomain];
  title: string;
  novelRule: string;
  chapterHook: string;
}[] = [
  {
    domains: ["economics", "combat"],
    title: "مبارزة الديون — كل مواجهة تُحسم بشروط العقد والثروة",
    novelRule:
      "في هذا القسم السردي الهجين، لا ينتصر الخصم بالقوة المجردة وحدها؛ كل قرار قتالي أو تحالف مرتبط بدين مُسجّل في دفتر النقابة، وكشف ثغرة في العقد أو قطع الإمداد المالي يُعد ضربة قاضية في الحوار والمواجهة.",
    chapterHook:
      "قبل أن يرفع السيف، ألقى صكّ دينٍ مختوم بالرصاص على طاولة التحقيق: «أمامك ثلاث دقائق... بعدها تصبح قلعتك ملكًا للدائن.»",
  },
  {
    domains: ["science", "fantasy"],
    title: "تشريح الأساطير — منطق الطبيعة داخل عالم الخيال",
    novelRule:
      "كل قدرة استثنائية أو ظاهرة أسطورية تخضع لقانون سبب ونتيجة صارم: ثمن جسدي، شروط منطقية، وعواقب درامية واضحة تجعل الاستنتاج والحوار الذكي أخطر من القوة الغاشمة.",
    chapterHook:
      "لم يرفع المحقق سلاحه؛ بل سأل بهدوء بارد: «لماذا تتجنب فتح النافذة الشرقية كلما ذُكر اسم الشاهد الأول؟»",
  },
  {
    domains: ["deception", "study"],
    title: "مسرح الشك المتبادل — التحقيق كحرب نفسية وحوار مبطّن",
    novelRule:
      "كل جملة في الحوار تحمل نيتين: ظاهرًا مهذبًا يخفي الفخ، ونصًا ضمنيًا يختبر رد فعل الخصم. التوتر الدرامي يتصاعد عبر الأسئلة الاستدراجية والصمت المدروس بدل الشرح المباشر.",
    chapterHook:
      "«أنا أصدق روايتك بالكامل...» قالها وهو يضع التقرير الثاني الموقّع بتاريخ الأمس بينهما.",
  },
  {
    domains: ["horror", "deception"],
    title: "اعتراف تحت الضغط — رعب نفسي يتغذى على كشف الأسرار",
    novelRule:
      "الخطر لا يأتي من مجهول خارجي فقط، بل من الشك بين الشخصيات نفسها: كل سر يُكشف ينقذ الشخصية لحظيًا لكنه يفتح بابًا لابتزاز جديد أو تصدع تحالف حرج.",
    chapterHook:
      "أغلق الملف وقال بصوت خافت: «إذا كان كلانا بريئًا من تلك الليلة... فمن الذي وقّع أمر الإغلاق باسمي؟»",
  },
  {
    domains: ["scifi", "economics"],
    title: "احتكار الساعة — اقتصاد الطاقة النادرة وصراع المصالح",
    novelRule:
      "التقنية المتقدمة لا تُمنح مجانًا: كل تشغيل لمفاعل أو ساعة تزامن يستهلك موردًا نادرًا تحتكره جهة واحدة، فتنفجر حروب الولاء والخيانة داخل الحوارات والمفاوضات.",
    chapterHook:
      "توقفت آلات الورشة فجأة… لأن المموّل أغلق الصمّام قبل دقيقتين من إعلان الشهادة.",
  },
  {
    domains: ["fantasy", "deception"],
    title: "عهود المكر — إسقاط الخصوم عبر ثغرات الاتفاقيات",
    novelRule:
      "بدل المواجهة المباشرة المتكررة، تدور الحبكة حول صياغة شروط العهد القديم بثغرات قانونية ومنطقية تقلب موازين القوة بالحجة والحوار الحاد.",
    chapterHook:
      "لم يخرق المفاوض العهد... لكنه أشار إلى سطرٍ واحد لم ينتبه إليه أحد منذ عشرين عامًا.",
  },
  {
    domains: ["success", "deception"],
    title: "إمبراطورية الظل العصامية — الصعود من الصفر بالتخطيط والمناورات",
    novelRule:
      "يبدأ البطل مهمّشًا، لكنه يوظف قراءة النفوس والتخطيط المنهجي لبناء شبكته الخاصة، ثم يُسقط خصومه الأثرياء بأدلة موثقة ومناورات كلامية حاسمة.",
    chapterHook:
      "ضحك التجار على معطفه البسيط… دون أن يعلموا أنه اشترى صكّ الدَّين الوحيد لميناء القافلة قبل ساعة.",
  },
  {
    domains: ["horror", "fantasy"],
    title: "ثمن العهد الملعون — صراع بقاء نفسي وأخلاقي",
    novelRule:
      "كل مكسب تحققه الشخصية يفرض كلفة نفسية أو فقدانًا تدريجيًا للثقة، مما يحوّل التحالفات إلى اختبارات إنسانية قاسية داخل الحوار.",
    chapterHook:
      "نجا الجميع من الحصار… إلا أن أول سؤال وُجّه له عند الفجر كان: «بأي ثمن اشتريت هدنة الليلة؟»",
  },
];

function inferDomain(work: KnowledgeWork): RagDomain {
  if (work.domain && !VISUAL_BLOCKED_DOMAINS.has(work.domain)) return work.domain;
  const hay = `${work.title} ${(work.tags || []).join(" ")} ${work.excerptOrNotes}`.toLowerCase();
  if (/success|self made|robinson|franklin|قصة نجاح|عصامي|صعود|من الصفر/.test(hay)) return "success";
  if (/horror|gothic|dracula|carmilla|jekyll|nightmare|رعب|كابوس|أشباح|قوطي/.test(hay)) return "horror";
  if (/econom|money|debt|trade|wealth|مال|اقتصاد|دين|ثروة|تجارة/.test(hay)) return "economics";
  if (/decept|trap|spy|betray|lupin|خداع|مكر|خيانة|تضليل|نفسية/.test(hay)) return "deception";
  if (/scifi|time|future|reactor|خيال علمي|تكنولوجيا|زمن/.test(hay)) return "scifi";
  if (/science|optic|physic|علم|فيزياء|منطق/.test(hay)) return "science";
  if (/study|detective|clue|research|دراسة|تحقيق|استنتاج|لغز/.test(hay)) return "study";
  if (/combat|sword|battle|war|samurai|duel|قتال|معركة|حرب|سيف/.test(hay)) return "combat";
  if (/dragon|fantasy|myth|beast|murim|تنين|فانتازيا|أسطورة/.test(hay)) return "fantasy";
  return "literature";
}

function domainLabel(d: RagDomain): string {
  return RAG_DOMAIN_META[d]?.shortLabel || d;
}

export function buildHybridFusionBlueprint(params: {
  textSources: KnowledgeWork[];
  visualSources?: KnowledgeWork[];
  customTitle?: string;
  customGoal?: string;
  aiEnhanced?: {
    title?: string;
    novelRule?: string;
    lightingRule?: string;
    chapterHook?: string;
    visualSequence?: string[];
    paletteMood?: string;
  };
}): FusionResult {
  // Strictly restrict fusion to text/narrative sources; visual references are permanently excluded
  const textSources = (params.textSources || []).filter(
    (s) => s.assetType !== "image" && s.collection !== "drawing" && s.collection !== "color_light",
  );
  const { customTitle, customGoal, aiEnhanced } = params;
  const uniqueDomains = Array.from(new Set(textSources.map(inferDomain)));
  const primaryD = uniqueDomains[0] || "study";
  const secondaryD = uniqueDomains[1] || "deception";

  const matchedTemplate =
    HYBRID_TITLE_TEMPLATES.find(
      (t) => t.domains.includes(primaryD) && t.domains.includes(secondaryD),
    ) ||
    HYBRID_TITLE_TEMPLATES.find(
      (t) => t.domains.includes(primaryD) || t.domains.includes(secondaryD),
    );

  const dLabels = uniqueDomains.length > 0 ? uniqueDomains.slice(0, 4).map(domainLabel) : [domainLabel(primaryD), domainLabel(secondaryD)];
  const srcTitles = textSources.map((s) => s.title);
  const primaryText = textSources[0] || null;

  const autoTitle =
    aiEnhanced?.title?.trim() ||
    customTitle?.trim() ||
    matchedTemplate?.title ||
    `قسم سردي هجين: ${domainLabel(primaryD)} × ${domainLabel(secondaryD)} — تصعيد درامي وحوار`;

  const novelRule =
    aiEnhanced?.novelRule?.trim() ||
    (matchedTemplate
      ? `${matchedTemplate.novelRule}${customGoal ? ` تركيز القصة: ${customGoal.trim()}.` : ""}`
      : `يدمج هذا القسم السردي الهجين منطق «${primaryText?.title || domainLabel(primaryD)}» مع أدوات الصراع والحوار في «${domainLabel(secondaryD)}» لصناعة توتر درامي وحوار ذي ثمن واضح.${customGoal ? ` تركيز: ${customGoal.trim()}.` : ""}`);

  const dramaticRule =
    aiEnhanced?.lightingRule?.trim() ||
    "تدرّج الحوار من نص ضمني متوتر إلى مواجهة كاشفة بثلاث نقلات: استدراج، تضييق الخناق بالدليل، ثم قرار يغيّر موازين القوة دون حشو.";

  const chapterHook =
    aiEnhanced?.chapterHook?.trim() ||
    matchedTemplate?.chapterHook ||
    `خطاف افتتاحي يجمع ${dLabels.join(" + ")}: معلومة ناقصة تقلب افتراض البطل الأول في جملة حوارية حاسمة واحدة.`;

  const narrativeBeats =
    aiEnhanced?.visualSequence && aiEnhanced.visualSequence.length >= 3
      ? aiEnhanced.visualSequence.slice(0, 4)
      : [
          `النبضة 1 (تأسيس الصراع): طرح هدف المشهد والعائق المخفي مع سؤال أو تفصيل غير متوقع في الحوار.`,
          `النبضة 2 (تصعيد وتضليل): تفعيل قاعدة «${domainLabel(primaryD)} × ${domainLabel(secondaryD)}» عبر اختبار ولاء أو كشف نصف حقيقة.`,
          `النبضة 3 (انقلاب وخطاف): جملة ختامية أو اعتراف غير متوقع يعيد تشكيل دافع الشخصية ويفتح الفصل التالي على سؤال حرج.`,
        ];

  const fusionMeta: FusionMetadata = {
    sourceWorkIds: textSources.map((s) => s.id),
    sourceTitles: srcTitles,
    domainLabels: dLabels,
    novelRule,
    lightingRule: dramaticRule,
    chapterHook,
    visualSequence: narrativeBeats,
    paletteMood: "",
  };

  const today = new Date().toISOString().slice(0, 10);
  const fusionCollection = inferFusionCollection(uniqueDomains);

  const work: KnowledgeWork = {
    id: `kw-fusion-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    title: autoTitle,
    creator: "مختبر الدمج السردي — سِفر (تأليفك الداخلي)",
    yearAndOrigin: `قسم سردي هجين (${dLabels.join(" × ")})`,
    publicationYear: today,
    language: "ar",
    sourceUrl: "",
    licenseName: "محتوى داخلي مبتكر — مختبر الدمج السردي (سِفر)",
    licenseUrl: "",
    assetType: "fusion",
    domain: "fusion",
    collection: fusionCollection,
    originType: "internal_authored",
    sourceKind: "fusion",
    tags: [
      "fusion",
      "سردي",
      "حوار",
      "محتوى داخلي",
      ...uniqueDomains,
      ...dLabels,
    ],
    autoDiscovered: false,
    rightsStatus: "pending",
    permissions: {
      storeFull: true,
      analyze: true,
      retrieveInGeneration: false,
      derivatives: true,
      republish: false,
    },
    attributionNotice: `قسم سردي هجين من مختبر الدمج (مستلهم بنيويًا من: ${srcTitles.slice(0, 4).join(" + ") || "مصادر نصية"}). مخصص للنصوص والسرد والحوار فقط.`,
    sha256: "",
    hasFullText: false,
    usPublicDomainStatus: "n_a",
    jordanPublicDomainStatus: "n_a",
    verificationStatus: "verified",
    verificationIssues: [
      "بانتظار الحفظ كملف محلي وبصمة SHA-256 وفحص التشابه ثم الاعتماد اليدوي في فاحص RAG",
    ],
    imageDataUrl: null,
    excerptOrNotes: [
      `【قانون السرد والحبكة】 ${novelRule}`,
      `【إيقاع الصراع والحوار】 ${dramaticRule}`,
      `【خطاف فصل جاهز】 ${chapterHook}`,
      `【تتابع 3 نبضات سردية】 ${narrativeBeats.join(" | ")}`,
    ].join("\n"),
    fusionMeta,
    reviewedAt: "-",
    reviewerName: "-",
    revokedAt: null,
  };

  return { work, fusionMeta };
}

/**
 * Smartly picks 2–3 contrasting NARRATIVE text sources (never images or visual style/lighting docs)
 * to invent an unexpected cross-domain dramatic hybrid section.
 */
export function pickSurpriseFusionCombination(library: KnowledgeWork[]): {
  textSources: KnowledgeWork[];
  visualSources: KnowledgeWork[];
} {
  const approved = library.filter(
    (w) =>
      isEligibleForRag(w) &&
      w.assetType !== "fusion" &&
      w.assetType !== "image" &&
      w.collection !== "drawing" &&
      w.collection !== "color_light" &&
      (!w.domain || !VISUAL_BLOCKED_DOMAINS.has(w.domain)),
  );

  const shuffle = <T,>(arr: T[]): T[] => [...arr].sort(() => Math.random() - 0.5);
  const shuffledTexts = shuffle(approved);
  const pickedTexts: KnowledgeWork[] = [];
  const usedDomains = new Set<RagDomain>();

  for (const t of shuffledTexts) {
    const d = inferDomain(t);
    if (!usedDomains.has(d) || pickedTexts.length < 2) {
      pickedTexts.push(t);
      usedDomains.add(d);
    }
    if (pickedTexts.length >= 2) break;
  }

  return { textSources: pickedTexts, visualSources: [] };
}

/**
 * Builds 3 signature starter hybrid narrative sections directly from approved text sources.
 */
export function buildStarterFusionSections(library: KnowledgeWork[]): KnowledgeWork[] {
  const approved = library.filter(
    (w) =>
      isEligibleForRag(w) &&
      w.assetType !== "fusion" &&
      w.assetType !== "image" &&
      w.collection !== "drawing" &&
      w.collection !== "color_light" &&
      (!w.domain || !VISUAL_BLOCKED_DOMAINS.has(w.domain)),
  );
  const byDomain = (d: RagDomain) => approved.find((w) => inferDomain(w) === d);

  const combos: { texts: (KnowledgeWork | undefined)[]; goal: string }[] = [
    {
      texts: [byDomain("economics"), byDomain("combat")],
      goal: "تحويل الديون والندرة إلى صراع تفاوضي ومواجهة حاسمة",
    },
    {
      texts: [byDomain("science"), byDomain("fantasy")],
      goal: "بناء قواعد عالم منطقية وصراع استنتاجي داخل الفانتازيا",
    },
    {
      texts: [byDomain("deception"), byDomain("study")],
      goal: "استخدام النص الضمني والأسئلة الاستدراجية كحرب نفسية داخل الحوار",
    },
  ];

  const out: KnowledgeWork[] = [];
  for (const c of combos) {
    const ts = c.texts.filter((x): x is KnowledgeWork => Boolean(x));
    if (ts.length === 0) continue;
    const { work } = buildHybridFusionBlueprint({
      textSources: ts,
      visualSources: [],
      customGoal: c.goal,
    });
    work.id = `kw-fusion-starter-${out.length + 1}`;
    out.push(work);
  }
  return out;
}
