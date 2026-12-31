import type { StudioProject } from "../types/studio";

export type NarrativeToneModeId =
  | "auto"
  | "noir-investigation"
  | "psychological-thriller"
  | "dark-fantasy"
  | "human-drama"
  | "scifi-system";

export interface NarrativeDirectionProfile {
  resolvedMode: Exclude<NarrativeToneModeId, "auto">;
  labelAr: string;
  systemPromptBlock: string;
  proseRulesAr: string[];
}

export function resolveNarrativeModeId(project: {
  narrativeToneMode?: NarrativeToneModeId;
  discovery?: Partial<StudioProject["discovery"]>;
  synopsis?: Partial<StudioProject["synopsis"]>;
}): Exclude<NarrativeToneModeId, "auto"> {
  if (project.narrativeToneMode && project.narrativeToneMode !== "auto") {
    return project.narrativeToneMode;
  }
  const hay = [
    project.discovery?.primaryGenre || "",
    project.discovery?.secondaryGenres || "",
    project.discovery?.tone || "",
    project.discovery?.worldTwist || "",
    project.discovery?.centralQuestion || "",
    project.synopsis?.premise || "",
    project.synopsis?.logline || "",
  ]
    .join(" ")
    .toLowerCase();

  if (/تحقيق|جريمة|جنائي|لغز|محقق|مخبر|غموض|ساعة|جثة|شرطة|noir|detective|mystery|crime/.test(hay)) {
    return "noir-investigation";
  }
  if (/نفسي|كابوس|هلوسة|توجس|جنون|رعب|تسلل|مطاردة|psychological|thriller|horror|gothic/.test(hay)) {
    return "psychological-thriller";
  }
  if (/فانتازيا|تنين|سحر|موريم|سيوف|معركة|بوابة|زنزانة|fantasy|dungeon|murim|sword|magic/.test(hay)) {
    return "dark-fantasy";
  }
  if (/خيال علمي|نظام|مختبر|آلة|سايبر|ذكاء اصطناعي|مداري|زمن|scifi|cyber|system|time|tech/.test(hay)) {
    return "scifi-system";
  }
  if (/دراما|شريحة حياة|عائلة|صداقة|اجتماعي|مدرسة|إنساني|drama|slice|romance|family/.test(hay)) {
    return "human-drama";
  }
  return "noir-investigation";
}

const DIRECTION_PROFILES: Record<Exclude<NarrativeToneModeId, "auto">, NarrativeDirectionProfile> = {
  "noir-investigation": {
    resolvedMode: "noir-investigation",
    labelAr: "تحقيق جنائي ونوار مشحون",
    proseRulesAr: [
      "سرد أدبي رصين يعتمد على الملاحظة الدقيقة والتفاصيل المادية الصامتة (برودة المعدن، رائحة الرطوبة، نبض الساعة المطفأة) بدل التقرير الآلي.",
      "حوار اقتصادي حاد ذو طبقة تحتية (Subtext): الشخصيات لا تشرح مشاعرها جهاراً بل تكشفها بنظرة أو تردد أو تناقض في الإجابة.",
      "بناء تصاعدي للشك: كل مشهد يترك تفصيلاً صغيراً يثير الريبة قبل الانتقال للقطة التالية، مع خواتيم مشحونة.",
    ],
    systemPromptBlock:
      "النبرة الأدبية المختارة: تحقيق نوار مكثّف. اكتب بعربية أدبية حيّة وموحية تتنفّس توتر المكان وتقرأ لغة الجسد والتفاصيل الصامتة، واجعل الحوار مشحوناً بالإيجاز والدهاء النفسي دون شروحات تقريرية باردة.",
  },
  "psychological-thriller": {
    resolvedMode: "psychological-thriller",
    labelAr: "إثارة نفسية وتوجس متصاعد",
    proseRulesAr: [
      "تداخل ذكي بين الواقع الخارجي والضغط الداخلي للشخصية عبر جمل قصيرة متوترة في لحظات الذروة وجمل أهدأ في لحظات الترقب.",
      "استغلال الأصوات الخافتة والظلال والمساحات الضيقة لرفع التوتر النفسي دون اللجوء إلى المبالغة الميلودرامية.",
      "الانتقالات الزمنية والمكانية تعكس تصدع اليقين وتبدّل قناعة الشخصية.",
    ],
    systemPromptBlock:
      "النبرة الأدبية المختارة: إثارة نفسية عميقة. ركّز على إيقاع الترقب والريبة، واجعل جمل السرد تنكمش وتتسارع عند الخطر وتتمدد عند الصمت الخانق، بأسلوب عربي مشوّق وغير متكلف.",
  },
  "dark-fantasy": {
    resolvedMode: "dark-fantasy",
    labelAr: "فانتازيا داكنة وأكشن ملحمي",
    proseRulesAr: [
      "لغة جزلة ذات وقع بصري قوي تُشعر القارئ بثقل العالم وخطورة القوى وكلفة استخدامها الجسدية.",
      "مشاهد الحركة تُسرد عبر الإيقاع الحركي المتتابع (تحضير، اندفاع، ارتداد، نتيجة) لا عبر تعداد ميكانيكي جاف.",
      "توازن بين مهابة الحدث الدرامي والارتباط الإنساني لدوافع الشخصيات.",
    ],
    systemPromptBlock:
      "النبرة الأدبية المختارة: فانتازيا داكنة وأكشن سينمائي. اكتب بلغة عربية قوية الإيقاع تنقل ثقل الضربات ومهابة العالم وتبرز التكلفة الإنسانية لكل قرار دون عبارات مفتعلة.",
  },
  "human-drama": {
    resolvedMode: "human-drama",
    labelAr: "دراما إنسانية وحوار طبيعي",
    proseRulesAr: [
      "حوار سلس دافئ يشبه كلام البشر الحقيقيين في مواقف الضغط والعتاب والصمت المشترك.",
      "إظهار التحولات الشعورية عبر الأفعال الصغيرة وتغيير النبرة والمسافات بين الشخصيات.",
      "تجنّب الفصحى المتقعرة الثقيلة أو التكرار اللفظي؛ حافظ على رشاقة الجملة العربية الحديثة.",
    ],
    systemPromptBlock:
      "النبرة الأدبية المختارة: دراما إنسانية نابضة. اعتمد لغة عربية حديثة رشيقة ودافئة تلتقط الصدق الشعوري في الحوارات والأفعال اليومية العميقة.",
  },
  "scifi-system": {
    resolvedMode: "scifi-system",
    labelAr: "خيال علمي ونظام منضبط",
    proseRulesAr: [
      "دمج المعطيات التقنية والشاشات والأنظمة ضمن انفعال الشخصية وقرارها اللحظي دون محاضرات شرح طويلة.",
      "إبقاء القواعد الفيزيائية أو قواعد النظام متماسكة وغير متناقضة طوال الفصل.",
      "سرعة إيقاع نظيفة وحاسمة بين الكشف الرقمي ورد الفعل الميداني.",
    ],
    systemPromptBlock:
      "النبرة الأدبية المختارة: خيال علمي ونظام دقيق. ادمج التفاصيل التقنية والرقمية بانسيابية داخل الحدث الحي دون استطراد نظري ممل، مع جمل واضحة وحاسمة.",
  },
};

export function resolveNarrativeDirection(input: {
  narrativeToneMode?: NarrativeToneModeId;
  discovery?: Partial<StudioProject["discovery"]>;
  synopsis?: Partial<StudioProject["synopsis"]>;
}): NarrativeDirectionProfile {
  const mode = resolveNarrativeModeId(input);
  return DIRECTION_PROFILES[mode];
}
