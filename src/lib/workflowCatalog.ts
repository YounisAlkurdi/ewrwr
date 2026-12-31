import type {
  NodeCatalogItem,
  NodeCategoryId,
  StudioNodeType,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
  WorkflowPresetTemplate,
} from "../types/workflow";

export const NODE_CATEGORIES: {
  id: NodeCategoryId;
  label: string;
  badgeClass: string;
  accentHex: string;
}[] = [
  {
    id: "triggers",
    label: "المحفزات والبدء",
    badgeClass: "text-emerald-700 dark:text-emerald-300",
    accentHex: "#059669",
  },
  {
    id: "story",
    label: "القصة والتخطيط",
    badgeClass: "text-blue-700 dark:text-blue-300",
    accentHex: "#1d4ed8",
  },
  {
    id: "knowledge",
    label: "المعرفة والـ RAG",
    badgeClass: "text-violet-700 dark:text-violet-300",
    accentHex: "#6d28d9",
  },
  {
    id: "bible",
    label: "المرجع والوضعيات",
    badgeClass: "text-amber-700 dark:text-amber-300",
    accentHex: "#d97706",
  },
  {
    id: "visuals",
    label: "اللوحات والصور",
    badgeClass: "text-cyan-700 dark:text-cyan-300",
    accentHex: "#0891b2",
  },
  {
    id: "gates_output",
    label: "البوابات والتصدير",
    badgeClass: "text-rose-700 dark:text-rose-300",
    accentHex: "#e11d48",
  },
];

export const NODE_CATALOG: NodeCatalogItem[] = [
  {
    type: "manual_trigger",
    title: "تشغيل يدوي للاستوديو",
    shortDesc: "نقطة انطلاق المسار بتحديد الفصل والهدف الإبداعي.",
    category: "triggers",
    icon: "Play",
    inputs: [],
    outputs: [{ id: "main", label: "تدفق", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      goalHint: "",
      targetPanelCount: 13,
      enableRagForNarrative: true,
    },
    defaultSubSteps: [
      { id: "load-proj", label: "تهيئة سياق المشروع النشط", status: "pending" },
      { id: "bind-ch", label: "ربط بيانات الفصل المستهدف", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل المستهدف", type: "number", min: 0, max: 500 },
      { key: "targetPanelCount", label: "عدد اللوحات المستهدف", type: "number", min: 4, max: 90 },
      { key: "goalHint", label: "توجيه إبداعي للفصل", type: "textarea", placeholder: "مثال: تصعيد الصراع وكشف سر المخطوطة..." },
      { key: "enableRagForNarrative", label: "تفعيل مراجع RAG للسرد", type: "boolean" },
    ],
  },
  {
    type: "batch_trigger",
    title: "محفز دفعة فصول",
    shortDesc: "إطلاق إنتاج متسلسل لعدة فصول بالترتيب.",
    category: "triggers",
    icon: "Layers",
    inputs: [],
    outputs: [{ id: "main", label: "دفعة", kind: "main" }],
    defaultParameters: {
      batchMode: "append-next",
      startChapter: 1,
      chapterCount: 5,
      targetPanelCount: 24,
    },
    defaultSubSteps: [
      { id: "queue-build", label: "تجهيز طابور الفصول", status: "pending" },
      { id: "causality", label: "ربط السببية بين الفصول", status: "pending" },
    ],
    paramFields: [
      {
        key: "batchMode",
        label: "وضع الدفعة",
        type: "select",
        options: [
          { value: "append-next", label: "إضافة الفصول التالية تلقائياً" },
          { value: "from-chapter", label: "البدء من رقم فصل محدد" },
        ],
      },
      { key: "startChapter", label: "فصل البداية", type: "number", min: 0, max: 500 },
      { key: "chapterCount", label: "عدد الفصول في الدفعة", type: "number", min: 1, max: 12 },
      { key: "targetPanelCount", label: "عدد اللوحات لكل فصل", type: "number", min: 4, max: 90 },
    ],
  },
  {
    type: "telegram_trigger",
    title: "محفز بوت Telegram",
    shortDesc: "استقبال أوامر التشغيل عن بُعد ومراقبة حالة Webhook.",
    category: "triggers",
    icon: "Send",
    inputs: [],
    outputs: [{ id: "main", label: "أمر", kind: "main" }],
    defaultParameters: {
      checkWebhookStatus: true,
      autoReplySummary: true,
    },
    defaultSubSteps: [
      { id: "tg-health", label: "فحص حالة اتصال Telegram Bot", status: "pending" },
      { id: "tg-auth", label: "التحقق من الدردشات المصرح بها", status: "pending" },
    ],
    paramFields: [
      { key: "checkWebhookStatus", label: "فحص Webhook عند التشغيل", type: "boolean" },
      { key: "autoReplySummary", label: "إرسال ملخص التقدم للقناة", type: "boolean" },
    ],
  },
  {
    type: "idea_season_planner",
    title: "مخطط الفكرة والمواسم",
    shortDesc: "تعبئة هدف البطل ونقطة ضعفه وقانون العالم تلقائياً، وبناء الملخص وخريطة المواسم والأقواس.",
    category: "story",
    icon: "Sparkles",
    inputs: [{ id: "main", label: "مدخل", kind: "main" }],
    outputs: [{ id: "main", label: "مخطط", kind: "main" }],
    defaultParameters: {
      discoveryMode: "fill-empty",
      preserveExistingArcs: true,
      syncWorldTwistToFacts: true,
      requestedSeasons: 2,
      requestedSeason1Chapters: 24,
      storyRuleFocus: "",
      regenerateSynopsis: false,
    },
    defaultSubSteps: [
      { id: "discovery-core", label: "تعبئة هدف البطل ونقطة ضعفه + قانون العالم", status: "pending" },
      { id: "brief", label: "توليد الفرضية والملخص", status: "pending" },
      { id: "seasons", label: "توزيع المواسم والأقواس", status: "pending" },
      { id: "market", label: "مواءمة إيقاع الخطافات", status: "pending" },
    ],
    paramFields: [
      {
        key: "discoveryMode",
        label: "وضع تعبئة هدف البطل وقانون العالم",
        type: "select",
        options: [
          { value: "fill-empty", label: "تعبئة الفارغ فقط (افتراضي)" },
          { value: "overwrite", label: "إعادة توليد وتحديث الحقلين" },
        ],
      },
      { key: "preserveExistingArcs", label: "الحفاظ على الأقواس الحالية والاكتفاء بتعبئة الحقول الناقصة", type: "boolean" },
      { key: "syncWorldTwistToFacts", label: "مزامنة قانون العالم مع حقائق القصة (Canon)", type: "boolean" },
      { key: "requestedSeasons", label: "عدد المواسم المقترح", type: "number", min: 1, max: 8 },
      { key: "requestedSeason1Chapters", label: "فصول الموسم الأول", type: "number", min: 12, max: 120 },
      { key: "storyRuleFocus", label: "تركيز القاعدة الدرامية", type: "text", placeholder: "مثال: تصاعد التكلفة مع كل استخدام للقوة" },
      { key: "regenerateSynopsis", label: "إعادة توليد الملخص والأقواس من الصفر", type: "boolean" },
    ],
  },
  {
    type: "rag_search",
    title: "استعلام المعرفة RAG (للسرد فقط)",
    shortDesc: "استرجاع مقاطع الأسلوب الأدبي وقواعد القصة فقط (ممنوع من الصور واللوحات).",
    category: "knowledge",
    icon: "Search",
    inputs: [{ id: "main", label: "سياق", kind: "main" }],
    outputs: [{ id: "main", label: "مقاطع", kind: "main" }],
    defaultParameters: {
      query: "",
      topKPerCollection: 3,
      collections: "story,literature,action",
    },
    defaultSubSteps: [
      { id: "detect-col", label: "حصر البحث في مجموعات القصة والأدب", status: "pending" },
      { id: "retrieve", label: "سحب المقاطع السردية المعتمدة", status: "pending" },
      { id: "overlap-guard", label: "فحص منع النسخ الحرفي وعزل الصور", status: "pending" },
    ],
    paramFields: [
      { key: "query", label: "استعلام البحث السردي (اتركه فارغاً للاستعلام التلقائي)", type: "text", placeholder: "بداية مشوقة وتحقيق درامي..." },
      { key: "topKPerCollection", label: "عدد النتائج لكل مجموعة", type: "number", min: 1, max: 8 },
      { key: "collections", label: "مجموعات السرد فقط (تُرفض مجموعات الصور)", type: "text", placeholder: "story,literature,series,action" },
    ],
  },
  {
    type: "rag_fusion",
    title: "دمج المعرفة السردية والـ Fusion",
    shortDesc: "توليف قواعد سردية وأدبية جديدة للقصة والحبكة فقط.",
    category: "knowledge",
    icon: "GitMerge",
    inputs: [{ id: "main", label: "مقاطع", kind: "main" }],
    outputs: [{ id: "main", label: "قواعد", kind: "main" }],
    defaultParameters: {
      customGoal: "استخراج قاعدة سردية وأسلوبية متفردة للأدب والحبكة فقط",
      maxSources: 4,
    },
    defaultSubSteps: [
      { id: "collect-src", label: "تجميع المصادر الأدبية والسردية", status: "pending" },
      { id: "synthesize", label: "توليد قاعدة سردية أصيلة", status: "pending" },
    ],
    paramFields: [
      { key: "customGoal", label: "هدف التوليف السردي", type: "textarea" },
      { key: "maxSources", label: "أقصى عدد للمصادر المدمجة", type: "number", min: 1, max: 8 },
    ],
  },
  {
    type: "chapter_planner",
    title: "مخطط الفصل والمشاهد",
    shortDesc: "تحويل هدف الفصل والسببية إلى خطة مشاهد ونبضات معتمدة.",
    category: "story",
    icon: "ListChecks",
    inputs: [{ id: "main", label: "سياق", kind: "main" }],
    outputs: [{ id: "main", label: "خطة", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      targetPanelCount: 13,
      goalHint: "",
      autoApprovePlan: true,
    },
    defaultSubSteps: [
      { id: "arc-bind", label: "ربط القوس وملخص الفصل السابق", status: "pending" },
      { id: "plan-scenes", label: "توليد خطة المشاهد والإيقاع", status: "pending" },
      { id: "approve", label: "اعتماد الخطة لفتح بوابة الصياغة", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "targetPanelCount", label: "عدد اللوحات المخطط لها", type: "number", min: 4, max: 90 },
      { key: "goalHint", label: "ملاحظة/هدف المشهد", type: "textarea" },
      { key: "autoApprovePlan", label: "اعتماد الخطة تلقائياً بعد التوليد", type: "boolean" },
    ],
  },
  {
    type: "chapter_drafter",
    title: "صياغة مسودة الفصل المهيكلة",
    shortDesc: "كتابة السيناريو المتسلسل مع نبضات لوحات مهيكلة تفصل الحاضرين عن المذكورين خارج الكادر.",
    category: "story",
    icon: "FileText",
    inputs: [{ id: "main", label: "خطة", kind: "main" }],
    outputs: [{ id: "main", label: "مسودة", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      tone: "درامي مشحون",
      targetPanelCount: 13,
      useRagContext: true,
    },
    defaultSubSteps: [
      { id: "gate-plan", label: "التحقق من اعتماد خطة الفصل", status: "pending" },
      { id: "draft-prose", label: "توليد المسودة ونبضات اللوحات (structuredBeats)", status: "pending" },
      { id: "lock-terms", label: "ضبط ثبات الأسماء وفصل الغائبين", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "tone", label: "النبرة والأسلوب", type: "text" },
      { key: "targetPanelCount", label: "كثافة المشاهد (لوحة)", type: "number", min: 4, max: 90 },
      { key: "useRagContext", label: "حقن مخرجات الـ RAG في الصياغة", type: "boolean" },
    ],
  },
  {
    type: "continuity_auditor",
    title: "مدقق الاستمرارية",
    shortDesc: "فحص الثغرات الزمنية، تعارض الملابس، وحقائق العالم في النص.",
    category: "gates_output",
    icon: "ShieldCheck",
    inputs: [{ id: "main", label: "مسودة", kind: "main" }],
    outputs: [{ id: "main", label: "تقرير", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      strictMode: true,
    },
    defaultSubSteps: [
      { id: "local-audit", label: "فحص القواعد المحلية والملابس", status: "pending" },
      { id: "llm-audit", label: "تدقيق الترابط الدرامي بالذكاء الاصطناعي", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "strictMode", label: "تدقيق صارم للتناقضات", type: "boolean" },
    ],
  },
  {
    type: "bible_extractor",
    title: "استخراج المرجع والمقتنيات (Bible)",
    shortDesc: "تحديث الشخصيات الحاضرة، الأزياء، أوصاف زوايا المواقع، والمقتنيات المحورية من الفصل.",
    category: "bible",
    icon: "BookOpen",
    inputs: [{ id: "main", label: "مسودة", kind: "main" }],
    outputs: [{ id: "main", label: "مراجع", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      mergeWithExisting: true,
      autoBindEnvironment: true,
    },
    defaultSubSteps: [
      { id: "extract-chars", label: "استخراج الشخصيات الحاضرة والأزياء", status: "pending" },
      { id: "extract-envs", label: "تحديث أوصاف الزوايا والمقتنيات", status: "pending" },
      { id: "lock-cards", label: "قفل قائمة حضور الفصل (Reference Lock)", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "mergeWithExisting", label: "دمج ذكي مع الشخصيات الحالية", type: "boolean" },
      { key: "autoBindEnvironment", label: "ربط زوايا البيئة تلقائياً", type: "boolean" },
    ],
  },
  {
    type: "reference_generator",
    title: "توليد صور المراجع (بعد المسودة)",
    shortDesc: "توليد أوراق الشخصيات الحاضرة فقط وأوراق المواقع المستخدمة مع تقسيم الزوايا بعد اعتماد المسودة.",
    category: "bible",
    icon: "Image",
    inputs: [{ id: "main", label: "مراجع", kind: "main" }],
    outputs: [{ id: "main", label: "أوراق جاهزة", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      generateCharacters: true,
      autoGenerateExpressionsSheet: true,
      generateEnvironments: true,
      requireDraftLock: true,
      onlyPresentCast: true,
    },
    defaultSubSteps: [
      { id: "check-lock", label: "التحقق من وجود المسودة وقائمة الحاضرين", status: "pending" },
      { id: "gen-char-refs", label: "توليد صور الشخصيات الحاضرة جسدياً فقط", status: "pending" },
      { id: "gen-env-refs", label: "توليد أوراق المواقع وتقسيم الزوايا الثلاث", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "generateCharacters", label: "توليد أوراق الشخصيات الناقصة", type: "boolean" },
      { key: "autoGenerateExpressionsSheet", label: "توليد ورقة تعابير (6 مشاعر) تلقائياً للشخصيات الأساسية/العاطفية", type: "boolean" },
      { key: "generateEnvironments", label: "توليد أوراق المواقع وتقسيم الزوايا", type: "boolean" },
      { key: "requireDraftLock", label: "منع التوليد قبل وجود مسودة الفصل", type: "boolean" },
      { key: "onlyPresentCast", label: "حصر الشخصيات في الحاضرين فعلياً بالفصل", type: "boolean" },
    ],
  },
  {
    type: "pose_bank_generator",
    title: "بنك الوضعيات ومسكات اليد",
    shortDesc: "توليد شبكة وضعيات متسقة للشخصيات مع فيزياء الإمساك بالأدوات.",
    category: "bible",
    icon: "Accessibility",
    inputs: [{ id: "main", label: "مراجع", kind: "main" }],
    outputs: [{ id: "main", label: "وضعيات", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      poseCount: 4,
      graspType: "rest",
      characterId: "",
    },
    defaultSubSteps: [
      { id: "select-char", label: "تحديد الشخصية والأداة المستهدفة", status: "pending" },
      { id: "gen-sheet", label: "توليد شبكة الوضعيات", status: "pending" },
      { id: "cutouts", label: "قص الشرائح وإزالة الخلفية", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "poseCount", label: "عدد الوضعيات في الشبكة", type: "number", min: 4, max: 6 },
      {
        key: "graspType",
        label: "نمط مسكة اليد",
        type: "select",
        options: [
          { value: "rest", label: "وضعية راحة طبيعية" },
          { value: "sword_grip", label: "إمساك بسلاح / أداة طويلة" },
          { value: "cup_hold", label: "حمل كوب / قارورة" },
          { value: "device_hold", label: "استخدام هاتف / جهاز" },
        ],
      },
      { key: "characterId", label: "معرّف الشخصية (اختياري)", type: "text", placeholder: "تُختار أول شخصية تلقائياً إن تُرك فارغاً" },
    ],
  },
  {
    type: "env_angle_splitter",
    title: "تقسيم زوايا البيئة",
    shortDesc: "تقسيم ورقة الموقع المرجعية إلى زوايا تأسيسية وعكسية وعمق.",
    category: "bible",
    icon: "Compass",
    inputs: [{ id: "main", label: "مراجع", kind: "main" }],
    outputs: [{ id: "main", label: "زوايا", kind: "main" }],
    defaultParameters: {
      environmentId: "",
      enrichDetails: true,
    },
    defaultSubSteps: [
      { id: "pick-env", label: "قراءة الورقة المرجعية للبيئة", status: "pending" },
      { id: "split-3", label: "استخراج الزوايا الثلاث (Establishing/Reverse/Depth)", status: "pending" },
    ],
    paramFields: [
      { key: "environmentId", label: "معرّف البيئة (اختياري)", type: "text", placeholder: "أول بيئة تحتوي على صورة مرجعية" },
      { key: "enrichDetails", label: "إثراء التفاصيل المكانية محلياً", type: "boolean" },
    ],
  },
  {
    type: "storyboard_splitter",
    title: "تقسيم اللوحات والـ Prompt",
    shortDesc: "تحويل المسودة إلى لوحات مترابطة مع برومبت دقيق وفقاعات حوار.",
    category: "visuals",
    icon: "LayoutGrid",
    inputs: [{ id: "main", label: "مسودة", kind: "main" }],
    outputs: [{ id: "main", label: "لوحات", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      targetPanelCount: 13,
      enableDialogueReuse: true,
      autoAssignBubbles: true,
    },
    defaultSubSteps: [
      { id: "split-beats", label: "تقسيم المسودة إلى لقطات كاميرا", status: "pending" },
      { id: "bind-refs", label: "ربط الشخصيات والملابس والمواقع باللوحات", status: "pending" },
      { id: "compile-prompts", label: "ترجمة البرومبت البصري والفقاعات", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "targetPanelCount", label: "عدد اللوحات", type: "number", min: 4, max: 90 },
      { key: "enableDialogueReuse", label: "تفعيل مسار إعادة الاستخدام للحوارات", type: "boolean" },
      { key: "autoAssignBubbles", label: "اختيار قوالب الفقاعات حسب المزاج", type: "boolean" },
    ],
  },
  {
    type: "narrative_gate",
    title: "بوابة السرد وتوزيع المسارات",
    shortDesc: "فحص منطقية التسلسل وتوزيع اللوحات (Reuse / Guided / Hero) مع تفرع شرطي.",
    category: "gates_output",
    icon: "GitBranch",
    inputs: [{ id: "main", label: "لوحات", kind: "main" }],
    outputs: [
      { id: "pass", label: "تمرير (Pass)", kind: "pass" },
      { id: "blocked", label: "محجوب (Blocked)", kind: "blocked" },
    ],
    defaultParameters: {
      chapterNumber: 1,
      enableNarrativeGate: true,
      overrideNarrativeGate: false,
    },
    defaultSubSteps: [
      { id: "scene-anchors", label: "تثبيت مراسي المشاهد", status: "pending" },
      { id: "lane-classify", label: "تصنيف المسارات (Reuse / Guided / Hero)", status: "pending" },
      { id: "gate-verdict", label: "إصدار قرار البوابة (تمرير أو حجب)", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "enableNarrativeGate", label: "تفعيل الحجب عند اكتشاف تعارض", type: "boolean" },
      { key: "overrideNarrativeGate", label: "تجاوز البوابة يدوياً", type: "boolean" },
    ],
  },
  {
    type: "panel_image_renderer",
    title: "توليد صور اللوحات",
    shortDesc: "رسم اللوحات عبر مسار التوليد الموجه مع احترام مراجع الهوية والملابس.",
    category: "visuals",
    icon: "Image",
    inputs: [{ id: "main", label: "لوحات", kind: "main" }],
    outputs: [{ id: "main", label: "صور", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      maxPanelsToRender: 24,
      panelFilter: "missing-only",
      renderMode: "hybrid-2x",
    },
    defaultSubSteps: [
      { id: "select-panels", label: "تحديد اللوحات المطلوب رسمها", status: "pending" },
      { id: "alloc-refs", label: "حقن مراجع الشخصيات والبيئة", status: "pending" },
      { id: "render-exec", label: "توليد الصور وحفظها في media/", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "maxPanelsToRender", label: "الحد الأقصى للوحات في التشغيل الواحد", type: "number", min: 1, max: 60 },
      {
        key: "panelFilter",
        label: "نطاق التوليد",
        type: "select",
        options: [
          { value: "missing-only", label: "اللوحات التي بلا صورة فقط" },
          { value: "all", label: "إعادة توليد اللوحات المحددة" },
          { value: "hero-only", label: "لوحات الـ Hero فقط" },
        ],
      },
      {
        key: "renderMode",
        label: "تقنية التوليد",
        type: "select",
        options: [
          { value: "hybrid-2x", label: "هجين ذكي (لوحتان عادية بطلب + الذروة مفردة — توفير ~38%)" },
          { value: "direct", label: "توليد مباشر مفرد لكل لوحة (1x)" },
          { value: "split-pass", label: "تمرير منفصل (خلفية ثم شخصيات)" },
        ],
      },
    ],
  },
  {
    type: "gemini_web_bridge",
    title: "جسر المتصفح الشامل (ماكرو 5 نقرات)",
    shortDesc: "يرسل اللوحات والمراجع لأي موقع توليد صور (Gemini / Whisk / Grok) مع معايرة 5 نقرات (... ثم Download) ومراقبة مجلد التنزيلات تلقائياً.",
    category: "visuals",
    icon: "Globe",
    inputs: [{ id: "main", label: "لوحات", kind: "main" }],
    outputs: [
      { id: "main", label: "صور", kind: "main" },
      { id: "blocked", label: "نفدت الحصة", kind: "blocked" },
    ],
    defaultParameters: {
      chapterNumber: 1,
      maxPanelsToQueue: 6,
      panelFilter: "missing-only",
      stripMode: "single",
      smartAdaptiveHeroRouting: true,
      expandSinglePanelsTo3x: false,
      targetUrl: "https://gemini.google.com/image",
      captureMode: "auto",
      autoDownloadPanelKit: false,
      waitForCompletion: true,
      pollTimeoutSec: 240,
    },
    defaultSubSteps: [
      { id: "pack-refs", label: "تجميع البرومبت والمراجع والسكربت", status: "pending" },
      { id: "push-queue", label: "دفع اللوحات لطابور جسر المتصفح", status: "pending" },
      { id: "wait-bridge", label: "استلام الصور من الموقع أو مجلد التنزيلات", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "maxPanelsToQueue", label: "أقصى عدد لوحات للإرسال", type: "number", min: 1, max: 90 },
      {
        key: "panelFilter",
        label: "نطاق الإرسال",
        type: "select",
        options: [
          { value: "missing-only", label: "اللوحات التي بلا صورة فقط" },
          { value: "all", label: "جميع لوحات الفصل" },
          { value: "hero-only", label: "لوحات الـ Hero فقط" },
        ],
      },
      {
        key: "targetUrl",
        label: "رابط الموقع المستهدف (URL)",
        type: "text",
        placeholder: "https://gemini.google.com/image",
      },
      {
        key: "captureMode",
        label: "طريقة التقاط النتيجة",
        type: "select",
        options: [
          { value: "auto", label: "تلقائي (مراقب التنزيلات + الصفحة)" },
          { value: "downloads-watch", label: "مراقب التنزيلات (Downloads) عبر زر التنزيل" },
          { value: "dom-image", label: "التقاط الصورة من الصفحة مباشرة" },
        ],
      },
      {
        key: "stripMode",
        label: "وضع التوليد الاقتصادي",
        type: "select",
        options: [
          { value: "single", label: "مفردة (صورة واحدة = لوحة واحدة)" },
          { value: "strip-2x", label: "هجين 2-Up: شريط لوحتين عالية الدقة (+ عزل الذروة مفردة 1440px)" },
          { value: "strip-3x", label: "شريط 3 لوحات عمودي (صورة واحدة ← 3 لوحات مقصوصة تلقائياً)" },
        ],
      },
      { key: "smartAdaptiveHeroRouting", label: "تفعيل التوجيه الهجين: عزل الذروة والأكشن وشاشات الهاتف مفردة (1x)", type: "boolean" },
      { key: "expandSinglePanelsTo3x", label: "تفعيل التوسيع الدرامي عبر الذكاء الاصطناعي فقط (بدون حشو آلي)", type: "boolean" },
      {
        key: "stripTargetPanels",
        label: "هدف عدد لوحات الفصل",
        type: "select",
        options: [
          { value: "13", label: "13 لوحة صافية (القصة كاملة دون توسيع — 5 أشرطة)" },
          { value: "24", label: "24 لوحة (توسيع ذكي عبر AI فقط دون حشو)" },
          { value: "39", label: "39 لوحة (توسيع شامل عبر AI فقط دون حشو)" },
        ],
      },
      { key: "autoDownloadPanelKit", label: "تنزيل مجلد مراجع اللوحة والسكربت تلقائياً (Sifr-Panels/)", type: "boolean" },
      { key: "waitForCompletion", label: "انتظار استلام الصور قبل متابعة العقدة التالية", type: "boolean" },
      { key: "pollTimeoutSec", label: "مهلة الانتظار بالثواني", type: "number", min: 30, max: 900 },
    ],
  },
  {
    type: "bridge_smoke_test",
    title: "اختبار جسر المتصفح (بدون مجلد)",
    shortDesc: "عقدة اختبار سريعة تفتح أي موقع تحدده، تكتب نصاً تجريبياً، تضغط إرسال وتنتظر النتيجة للتحقق من عمل الماكرو.",
    category: "visuals",
    icon: "Globe",
    inputs: [{ id: "main", label: "بدء", kind: "main" }],
    outputs: [
      { id: "main", label: "نتيجة", kind: "main" },
      { id: "blocked", label: "نفدت الحصة", kind: "blocked" },
    ],
    defaultParameters: {
      targetUrl: "https://gemini.google.com/image",
      testPrompt:
        "Place the attached anime traveler character (short dark navy hair, dark teal jacket with gold trim) standing on a vibrant sunset rooftop overlooking a calm coastal city, crisp manhwa lineart, NO text, NO speech bubbles",
      includeDefaultTestRef: true,
      aspectRatio: "2:3",
      captureMode: "auto",
      pollTimeoutSec: 120,
    },
    defaultSubSteps: [
      { id: "send-test", label: "إرسال النص والصورة التجريبية للموقع المستهدف", status: "pending" },
      { id: "wait-result", label: "انتظار النتيجة من الصفحة أو التنزيلات", status: "pending" },
      { id: "verify-image", label: "عرض صورة الاختبار داخل فحص العقدة", status: "pending" },
    ],
    paramFields: [
      {
        key: "targetUrl",
        label: "رابط الموقع المراد اختباره (URL)",
        type: "text",
        placeholder: "https://gemini.google.com/image",
      },
      {
        key: "testPrompt",
        label: "النص التجريبي الذي سيُكتب في الموقع",
        type: "textarea",
        placeholder: "A clean vibrant anime rooftop at sunset...",
      },
      {
        key: "aspectRatio",
        label: "نسبة أبعاد الصورة",
        type: "select",
        options: [
          { value: "2:3", label: "عمودي (2:3)" },
          { value: "9:16", label: "ويب تون طويل (9:16)" },
          { value: "1:1", label: "مربع (1:1)" },
          { value: "16:9", label: "عريض (16:9)" },
        ],
      },
      {
        key: "captureMode",
        label: "طريقة التقاط النتيجة",
        type: "select",
        options: [
          { value: "auto", label: "تلقائي (مراقب التنزيلات + الصفحة)" },
          { value: "downloads-watch", label: "مراقب التنزيلات فقط (زر Download)" },
          { value: "dom-image", label: "التقاط الصورة من الصفحة مباشرة" },
        ],
      },
      { key: "includeDefaultTestRef", label: "إرفاق صورة شخصية افتراضية لاختبار رفع/لصق المراجع", type: "boolean" },
      { key: "pollTimeoutSec", label: "مهلة الانتظار بالثواني", type: "number", min: 30, max: 300 },
    ],
  },
  {
    type: "vision_qc_gate",
    title: "فحص الجودة البصري (Vision QC)",
    shortDesc: "مراجعة الصور بالرؤية الآلية لاكتشاف النص المحروق أو تبديل الشخصيات.",
    category: "gates_output",
    icon: "Eye",
    inputs: [{ id: "main", label: "صور", kind: "main" }],
    outputs: [
      { id: "pass", label: "مقبول", kind: "pass" },
      { id: "review", label: "للمراجعة", kind: "retry" },
    ],
    defaultParameters: {
      chapterNumber: 1,
      maxPanelsToInspect: 3,
      detectSurfaces: true,
    },
    defaultSubSteps: [
      { id: "inspect-vision", label: "فحص الهوية والملابس والنصوص المحروقة", status: "pending" },
      { id: "surface-detect", label: "كشف إحداثيات الشاشات والساعات", status: "pending" },
      { id: "gate-route", label: "فرز اللوحات المقبولة مقابل المراجعة", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "maxPanelsToInspect", label: "عدد اللوحات المفحوصة", type: "number", min: 1, max: 15 },
      { key: "detectSurfaces", label: "كشف الساعات والشاشات تلقائياً", type: "boolean" },
    ],
  },
  {
    type: "bubble_placement_audit",
    title: "تدقيق وتمركز الفقاعات بعد التوليد",
    shortDesc: "فحص محلي مجاني (0 تكلفة) لمنع حجب الوجوه وضبط ذيول المتحدثين، مع خيار تدقيق دُفعي واحد للفصل.",
    category: "visuals",
    icon: "Eye",
    inputs: [{ id: "main", label: "صور", kind: "main" }],
    outputs: [{ id: "main", label: "مضبوطة", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      auditMode: "local",
      respectUserMoved: true,
    },
    defaultSubSteps: [
      { id: "scan-faces", label: "مسح محلي مجاني لمناطق الوجوه والفراغات", status: "pending" },
      { id: "place-tails", label: "توجيه الفقاعات والذيول للشخصيات المتحدثة", status: "pending" },
      { id: "optional-batch", label: "تدقيق دُفعي اختياري (طلب واحد للفصل)", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      {
        key: "auditMode",
        label: "وضع التحليل",
        type: "select",
        options: [
          { value: "local", label: "محلي مجاني 100% (الافتراضي — 0 استدعاءات)" },
          { value: "hybrid", label: "هجين (محلي + طلب دُفعي واحد عند تعدد الشخصيات)" },
          { value: "batch-ai", label: "دُفعي ذكي (ورقة اتصال واحدة للفصل كله)" },
        ],
      },
      { key: "respectUserMoved", label: "احترام الفقاعات التي حرّكها المستخدم يدوياً", type: "boolean" },
    ],
  },
  {
    type: "layer_compositor_bubbles",
    title: "مركّب الطبقات والفقاعات",
    shortDesc: "تركيب الفقاعات المتجهية الـ 12 والمؤثرات الصوتية ومؤثرات الورق.",
    category: "visuals",
    icon: "MessageSquare",
    inputs: [{ id: "main", label: "صور", kind: "main" }],
    outputs: [{ id: "main", label: "جاهز", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      applyMoodStyles: true,
      paperGrainOpacity: 0.12,
    },
    defaultSubSteps: [
      { id: "mood-map", label: "ضبط أنماط الفقاعات حسب الانفعال", status: "pending" },
      { id: "layer-sync", label: "تجهيز طبقات الشاشة والمؤثرات", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "applyMoodStyles", label: "مواءمة شكل الفقاعة مع مزاج الحوار", type: "boolean" },
      { key: "paperGrainOpacity", label: "نسبة ملمس الورق", type: "number", min: 0, max: 1 },
    ],
  },
  {
    type: "art_direction_qa",
    title: "الإخراج الفني والضوء وفحص التمرير",
    shortDesc: "مخطط الألوان الموحّد، قفل اتجاه الضوء، ذاكرة الملابس والجروح التراكمية، فاحص إيقاع 700px، وتوزيع VFX والتخطيط (عمودي / 16:9 / 5:12 / 2-up) وSFX (كراااك! / بااام! / تِك.. تِك / هسس!).",
    category: "visuals",
    icon: "Sparkles",
    inputs: [{ id: "main", label: "مركّب", kind: "main" }],
    outputs: [{ id: "main", label: "مُخرَج", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      phase: "full",
      useAiDirector: true,
      enableColorScriptLut: false,
      applyVfx: true,
      applyLayoutVariety: true,
      applySfx: true,
      applyWearLedger: true,
    },
    defaultSubSteps: [
      { id: "color-light", label: "تثبيت مخطط الألوان واتجاه الضوء الرئيسي", status: "pending" },
      { id: "wear-ledger", label: "تحديث ذاكرة الملابس والإصابات التراكمية", status: "pending" },
      { id: "scroll-qa", label: "فحص طيّة الهاتف وإيقاع التخطيط وVFX وSFX", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      {
        key: "phase",
        label: "مرحلة التنفيذ",
        type: "select",
        options: [
          { value: "pre-render", label: "قبل الرسم (قفل الضوء والألوان والملابس للبرومبت)" },
          { value: "post-render", label: "بعد الرسم (فاحص التمرير + VFX + تخطيط + SFX)" },
          { value: "full", label: "شامل (كل الخطوات معاً)" },
        ],
      },
      { key: "useAiDirector", label: "استخدام المخرج الفني الذكي (LLM) مع بديل محلي", type: "boolean" },
      { key: "enableColorScriptLut", label: "تفعيل فلتر مخطط الألوان (LUT) في القارئ", type: "boolean" },
      { key: "applyVfx", label: "تطبيق طبقات VFX التلقائية (مطر/شرار/خطوط سرعة)", type: "boolean" },
      { key: "applyLayoutVariety", label: "تنويع التخطيط تلقائياً (عمودي / 16:9 / 5:12 / 2-up)", type: "boolean" },
      { key: "applySfx", label: "إضافة مؤثرات صوتية دون تكرار (كراااك!/بااام!/تِك.. تِك/هسس!)", type: "boolean" },
      { key: "applyWearLedger", label: "تفعيل الذاكرة التراكمية للملابس والجروح عبر الفصول", type: "boolean" },
    ],
  },
  {
    type: "reader_export",
    title: "القارئ العمودي والتصدير",
    shortDesc: "تحديث عرض القارئ العمودي وتجهيز حزمة التصدير أو النشر.",
    category: "gates_output",
    icon: "Download",
    inputs: [{ id: "main", label: "جاهز", kind: "main" }],
    outputs: [{ id: "main", label: "مكتمل", kind: "main" }],
    defaultParameters: {
      chapterNumber: 1,
      openReaderOnComplete: true,
      exportFormat: "webtoon-strip",
    },
    defaultSubSteps: [
      { id: "sync-reader", label: "دفع اللوحات إلى القارئ الجانبي", status: "pending" },
      { id: "pack-ready", label: "تجهيز بيانات التصدير", status: "pending" },
    ],
    paramFields: [
      { key: "chapterNumber", label: "رقم الفصل", type: "number", min: 0, max: 500 },
      { key: "openReaderOnComplete", label: "فتح القارئ الجانبي تلقائياً عند الانتهاء", type: "boolean" },
      {
        key: "exportFormat",
        label: "صيغة التجهيز",
        type: "select",
        options: [
          { value: "webtoon-strip", label: "شريط ويب تون عمودي" },
          { value: "zip-bundle", label: "حزمة ZIP كاملة" },
          { value: "youtube-slides", label: "تجهيز عرض YouTube" },
        ],
      },
    ],
  },
];

export function getNodeCatalogItem(type: StudioNodeType): NodeCatalogItem {
  return NODE_CATALOG.find((c) => c.type === type) || NODE_CATALOG[0];
}

export function createWorkflowNode(
  type: StudioNodeType,
  position: { x: number; y: number },
  overrides?: Partial<WorkflowNode>,
): WorkflowNode {
  const def = getNodeCatalogItem(type);
  return {
    id: `node-${type}-${Math.random().toString(36).slice(2, 7)}`,
    type: def.type,
    title: def.title,
    category: def.category,
    position,
    expanded: false,
    disabled: false,
    status: "idle",
    ...overrides,
    parameters: { ...def.defaultParameters, ...(overrides?.parameters || {}) },
    subSteps: overrides?.subSteps ?? def.defaultSubSteps.map((s) => ({ ...s })),
  };
}

export const WORKFLOW_PRESETS: WorkflowPresetTemplate[] = [
  {
    id: "full-manhwa-pipeline",
    name: "المسار المبسط لإنتاج الفصل",
    category: "production",
    description: "مسار متكامل من التخطيط + RAG السردي ← صياغة متكيفة ← تقسيم اللوحات ← الرسم ← تدقيق الفقاعات ← الإخراج الفني والضوء وفحص التمرير ← القارئ.",
    build: (chapterNumber: number) => {
      const ch = Math.max(0, chapterNumber);
      const n1 = createWorkflowNode("manual_trigger", { x: 1080, y: 180 }, { id: "n-trigger", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", enableRagForNarrative: true } });
      const nRag = createWorkflowNode("rag_search", { x: 760, y: 40 }, { id: "n-rag", parameters: { query: "", topKPerCollection: 3, collections: "story,literature,action" } });
      const nPlan = createWorkflowNode("chapter_planner", { x: 760, y: 180 }, { id: "n-plan", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", autoApprovePlan: true } });
      const nDraft = createWorkflowNode("chapter_drafter", { x: 440, y: 180 }, { id: "n-draft", parameters: { chapterNumber: ch, tone: "درامي مشحون", targetPanelCount: 13, useRagContext: true } });
      const nBible = createWorkflowNode("bible_extractor", { x: 160, y: 180 }, { id: "n-bible", parameters: { chapterNumber: ch, mergeWithExisting: true, autoBindEnvironment: true } });
      const nRefs = createWorkflowNode("reference_generator", { x: -120, y: 180 }, { id: "n-refs", parameters: { chapterNumber: ch, generateCharacters: true, generateEnvironments: true, onlyPresentCast: true } });
      const nStory = createWorkflowNode("storyboard_splitter", { x: -400, y: 180 }, { id: "n-storyboard", parameters: { chapterNumber: ch, targetPanelCount: 13, enableDialogueReuse: true, autoAssignBubbles: true } });
      const nArtPre = createWorkflowNode("art_direction_qa", { x: -720, y: 180 }, { id: "n-art-pre", title: "قفل الضوء والألوان والملابس (قبل الرسم)", parameters: { chapterNumber: ch, phase: "pre-render", useAiDirector: true, enableColorScriptLut: false, applyVfx: false, applyLayoutVariety: false, applySfx: false, applyWearLedger: true } });
      const nRender = createWorkflowNode("panel_image_renderer", { x: -1040, y: 180 }, { id: "n-render", parameters: { chapterNumber: ch, maxPanelsToRender: 24, panelFilter: "missing-only", renderMode: "hybrid-2x" } });
      const nAudit = createWorkflowNode("bubble_placement_audit", { x: -1360, y: 180 }, { id: "n-bubble-audit", parameters: { chapterNumber: ch, auditMode: "local", respectUserMoved: true } });
      const nCompose = createWorkflowNode("layer_compositor_bubbles", { x: -1680, y: 180 }, { id: "n-compose", parameters: { chapterNumber: ch, applyMoodStyles: true, paperGrainOpacity: 0.12 } });
      const nArtDir = createWorkflowNode("art_direction_qa", { x: -2000, y: 180 }, { id: "n-art-dir", title: "الإخراج الفني وفاحص التمرير (VFX/SFX/تخطيط)", parameters: { chapterNumber: ch, phase: "post-render", useAiDirector: false, enableColorScriptLut: false, applyVfx: true, applyLayoutVariety: true, applySfx: true, applyWearLedger: true } });
      const nReader = createWorkflowNode("reader_export", { x: -2320, y: 180 }, { id: "n-reader", parameters: { chapterNumber: ch, openReaderOnComplete: true, exportFormat: "webtoon-strip" } });

      const edges: WorkflowEdge[] = [
        { id: "e-1", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: nRag.id, targetPort: "main" },
        { id: "e-2", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: nPlan.id, targetPort: "main" },
        { id: "e-3", sourceNodeId: nRag.id, sourcePort: "main", targetNodeId: nDraft.id, targetPort: "main" },
        { id: "e-4", sourceNodeId: nPlan.id, sourcePort: "main", targetNodeId: nDraft.id, targetPort: "main" },
        { id: "e-5", sourceNodeId: nDraft.id, sourcePort: "main", targetNodeId: nBible.id, targetPort: "main" },
        { id: "e-5b", sourceNodeId: nBible.id, sourcePort: "main", targetNodeId: nRefs.id, targetPort: "main" },
        { id: "e-6", sourceNodeId: nRefs.id, sourcePort: "main", targetNodeId: nStory.id, targetPort: "main" },
        { id: "e-7a", sourceNodeId: nStory.id, sourcePort: "main", targetNodeId: nArtPre.id, targetPort: "main" },
        { id: "e-7b", sourceNodeId: nArtPre.id, sourcePort: "main", targetNodeId: nRender.id, targetPort: "main" },
        { id: "e-8", sourceNodeId: nRender.id, sourcePort: "main", targetNodeId: nAudit.id, targetPort: "main" },
        { id: "e-9", sourceNodeId: nAudit.id, sourcePort: "main", targetNodeId: nCompose.id, targetPort: "main" },
        { id: "e-10", sourceNodeId: nCompose.id, sourcePort: "main", targetNodeId: nArtDir.id, targetPort: "main" },
        { id: "e-11", sourceNodeId: nArtDir.id, sourcePort: "main", targetNodeId: nReader.id, targetPort: "main" },
      ];

      return { nodes: [n1, nRag, nPlan, nDraft, nBible, nRefs, nStory, nArtPre, nRender, nAudit, nCompose, nArtDir, nReader], edges };
    },
  },
  {
    id: "gemini-web-multi-chapter",
    name: "طابور فصول + جسر المتصفح الشامل (ماكرو أي موقع)",
    category: "merged",
    hiddenInSelector: true,
    mergedIntoPresetId: "gemini-web-3panel-strip",
    statusNoteAr: "مُدمج داخل مسار جسر المتصفح الموحد — غيّر وضع الشريط من عقدة الجسر.",
    description: "تشغيل متسلسل لعدة فصول مع جسر المتصفح الشامل + الإخراج الفني والضوء وفاحص إيقاع التمرير تلقائياً (VFX/تخطيط/SFX).",
    build: (chapterNumber: number) => {
      const ch = Math.max(0, chapterNumber);
      const n1 = createWorkflowNode("batch_trigger", { x: 1080, y: 180 }, { id: "gw-1", parameters: { batchMode: "from-chapter", startChapter: ch, chapterCount: 3, targetPanelCount: 13 } });
      const nRag = createWorkflowNode("rag_search", { x: 760, y: 40 }, { id: "gw-rag", parameters: { query: "", topKPerCollection: 3, collections: "story,literature,action" } });
      const nPlan = createWorkflowNode("chapter_planner", { x: 760, y: 180 }, { id: "gw-plan", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", autoApprovePlan: true } });
      const nDraft = createWorkflowNode("chapter_drafter", { x: 440, y: 180 }, { id: "gw-draft", parameters: { chapterNumber: ch, tone: "درامي مشحون", targetPanelCount: 13, useRagContext: true } });
      const nBible = createWorkflowNode("bible_extractor", { x: 160, y: 180 }, { id: "gw-bible", parameters: { chapterNumber: ch, mergeWithExisting: true, autoBindEnvironment: true } });
      const nRefs = createWorkflowNode("reference_generator", { x: -120, y: 180 }, { id: "gw-refs", parameters: { chapterNumber: ch, generateCharacters: true, generateEnvironments: true, onlyPresentCast: true } });
      const nStory = createWorkflowNode("storyboard_splitter", { x: -400, y: 180 }, { id: "gw-story", parameters: { chapterNumber: ch, targetPanelCount: 13, enableDialogueReuse: true, autoAssignBubbles: true } });
      const nArtPre = createWorkflowNode("art_direction_qa", { x: -720, y: 180 }, { id: "gw-art-pre", title: "قفل الضوء والألوان والملابس (قبل الرسم)", parameters: { chapterNumber: ch, phase: "pre-render", useAiDirector: true, enableColorScriptLut: false, applyVfx: false, applyLayoutVariety: false, applySfx: false, applyWearLedger: true } });
      const nBridge = createWorkflowNode("gemini_web_bridge", { x: -1040, y: 180 }, { id: "gw-bridge", parameters: { chapterNumber: ch, maxPanelsToQueue: 8, panelFilter: "missing-only", targetUrl: "https://gemini.google.com/image", captureMode: "auto", autoDownloadPanelKit: false, waitForCompletion: true, pollTimeoutSec: 240 } });
      const nAudit = createWorkflowNode("bubble_placement_audit", { x: -1360, y: 180 }, { id: "gw-bubble-audit", parameters: { chapterNumber: ch, auditMode: "local", respectUserMoved: true } });
      const nCompose = createWorkflowNode("layer_compositor_bubbles", { x: -1680, y: 180 }, { id: "gw-compose", parameters: { chapterNumber: ch, applyMoodStyles: true, paperGrainOpacity: 0.12 } });
      const nArtDir = createWorkflowNode("art_direction_qa", { x: -2000, y: 180 }, { id: "gw-art-dir", title: "الإخراج الفني وفاحص التمرير (VFX/SFX/تخطيط)", parameters: { chapterNumber: ch, phase: "post-render", useAiDirector: false, enableColorScriptLut: false, applyVfx: true, applyLayoutVariety: true, applySfx: true, applyWearLedger: true } });
      const nReader = createWorkflowNode("reader_export", { x: -2320, y: 180 }, { id: "gw-reader", parameters: { chapterNumber: ch, openReaderOnComplete: true, exportFormat: "webtoon-strip" } });

      const edges: WorkflowEdge[] = [
        { id: "gwe-1", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: nRag.id, targetPort: "main" },
        { id: "gwe-2", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: nPlan.id, targetPort: "main" },
        { id: "gwe-3", sourceNodeId: nRag.id, sourcePort: "main", targetNodeId: nDraft.id, targetPort: "main" },
        { id: "gwe-4", sourceNodeId: nPlan.id, sourcePort: "main", targetNodeId: nDraft.id, targetPort: "main" },
        { id: "gwe-5", sourceNodeId: nDraft.id, sourcePort: "main", targetNodeId: nBible.id, targetPort: "main" },
        { id: "gwe-5b", sourceNodeId: nBible.id, sourcePort: "main", targetNodeId: nRefs.id, targetPort: "main" },
        { id: "gwe-6", sourceNodeId: nRefs.id, sourcePort: "main", targetNodeId: nStory.id, targetPort: "main" },
        { id: "gwe-7a", sourceNodeId: nStory.id, sourcePort: "main", targetNodeId: nArtPre.id, targetPort: "main" },
        { id: "gwe-7b", sourceNodeId: nArtPre.id, sourcePort: "main", targetNodeId: nBridge.id, targetPort: "main" },
        { id: "gwe-8", sourceNodeId: nBridge.id, sourcePort: "main", targetNodeId: nAudit.id, targetPort: "main" },
        { id: "gwe-9", sourceNodeId: nAudit.id, sourcePort: "main", targetNodeId: nCompose.id, targetPort: "main" },
        { id: "gwe-10", sourceNodeId: nCompose.id, sourcePort: "main", targetNodeId: nArtDir.id, targetPort: "main" },
        { id: "gwe-11", sourceNodeId: nArtDir.id, sourcePort: "main", targetNodeId: nReader.id, targetPort: "main" },
      ];

      return { nodes: [n1, nRag, nPlan, nDraft, nBible, nRefs, nStory, nArtPre, nBridge, nAudit, nCompose, nArtDir, nReader], edges };
    },
  },
  {
    id: "gemini-web-3panel-strip",
    name: "طابور فصول + جسر المتصفح (شريط 3 لوحات ← 24 لوحة افتراضياً)",
    category: "production",
    description: "مسار جسر المتصفح الموحد (يدعم الشريط 3x/2x أو اللوحة المفردة): يوسّع إلى 24 أو 39 لوحة، يثبت الضوء واللون قبل الرسم، يقطّع تلقائياً، ثم يشغّل فاحص التمرير وVFX/SFX.",
    build: (chapterNumber: number) => {
      const ch = Math.max(0, chapterNumber);
      const n1 = createWorkflowNode("batch_trigger", { x: 1080, y: 180 }, { id: "gws-1", parameters: { batchMode: "from-chapter", startChapter: ch, chapterCount: 3, targetPanelCount: 13 } });
      const nRag = createWorkflowNode("rag_search", { x: 760, y: 40 }, { id: "gws-rag", parameters: { query: "", topKPerCollection: 3, collections: "story,literature,action" } });
      const nPlan = createWorkflowNode("chapter_planner", { x: 760, y: 180 }, { id: "gws-plan", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", autoApprovePlan: true } });
      const nDraft = createWorkflowNode("chapter_drafter", { x: 440, y: 180 }, { id: "gws-draft", parameters: { chapterNumber: ch, tone: "درامي مشحون", targetPanelCount: 13, useRagContext: true } });
      const nBible = createWorkflowNode("bible_extractor", { x: 160, y: 180 }, { id: "gws-bible", parameters: { chapterNumber: ch, mergeWithExisting: true, autoBindEnvironment: true } });
      const nRefs = createWorkflowNode("reference_generator", { x: -120, y: 180 }, { id: "gws-refs", parameters: { chapterNumber: ch, generateCharacters: true, generateEnvironments: true, onlyPresentCast: true } });
      const nStory = createWorkflowNode("storyboard_splitter", { x: -400, y: 180 }, { id: "gws-story", parameters: { chapterNumber: ch, targetPanelCount: 13, enableDialogueReuse: true, autoAssignBubbles: true } });
      const nArtPre = createWorkflowNode("art_direction_qa", { x: -720, y: 180 }, { id: "gws-art-pre", title: "قفل الضوء والألوان والملابس (قبل الرسم)", parameters: { chapterNumber: ch, phase: "pre-render", useAiDirector: true, enableColorScriptLut: false, applyVfx: false, applyLayoutVariety: false, applySfx: false, applyWearLedger: true } });
      const nBridge = createWorkflowNode(
        "gemini_web_bridge",
        { x: -1040, y: 180 },
        {
          id: "gws-bridge",
          title: "جسر المتصفح (شريط 3 لوحات + قصّ تلقائي)",
          parameters: {
            chapterNumber: ch,
            maxPanelsToQueue: 8,
            panelFilter: "missing-only",
            stripMode: "strip-3x",
            expandSinglePanelsTo3x: true,
            stripTargetPanels: "24",
            targetUrl: "https://gemini.google.com/image",
            captureMode: "auto",
            autoDownloadPanelKit: false,
            waitForCompletion: true,
            pollTimeoutSec: 360,
          },
        },
      );
      const nAudit = createWorkflowNode("bubble_placement_audit", { x: -1360, y: 180 }, { id: "gws-bubble-audit", parameters: { chapterNumber: ch, auditMode: "local", respectUserMoved: true } });
      const nCompose = createWorkflowNode("layer_compositor_bubbles", { x: -1680, y: 180 }, { id: "gws-compose", parameters: { chapterNumber: ch, applyMoodStyles: true, paperGrainOpacity: 0.12 } });
      const nArtDir = createWorkflowNode("art_direction_qa", { x: -2000, y: 180 }, { id: "gws-art-dir", title: "الإخراج الفني وفاحص التمرير (VFX/SFX/تخطيط)", parameters: { chapterNumber: ch, phase: "post-render", useAiDirector: false, enableColorScriptLut: false, applyVfx: true, applyLayoutVariety: true, applySfx: true, applyWearLedger: true } });
      const nReader = createWorkflowNode("reader_export", { x: -2320, y: 180 }, { id: "gws-reader", parameters: { chapterNumber: ch, openReaderOnComplete: true, exportFormat: "webtoon-strip" } });

      const edges: WorkflowEdge[] = [
        { id: "gwse-1", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: nRag.id, targetPort: "main" },
        { id: "gwse-2", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: nPlan.id, targetPort: "main" },
        { id: "gwse-3", sourceNodeId: nRag.id, sourcePort: "main", targetNodeId: nDraft.id, targetPort: "main" },
        { id: "gwse-4", sourceNodeId: nPlan.id, sourcePort: "main", targetNodeId: nDraft.id, targetPort: "main" },
        { id: "gwse-5", sourceNodeId: nDraft.id, sourcePort: "main", targetNodeId: nBible.id, targetPort: "main" },
        { id: "gwse-5b", sourceNodeId: nBible.id, sourcePort: "main", targetNodeId: nRefs.id, targetPort: "main" },
        { id: "gwse-6", sourceNodeId: nRefs.id, sourcePort: "main", targetNodeId: nStory.id, targetPort: "main" },
        { id: "gwse-7a", sourceNodeId: nStory.id, sourcePort: "main", targetNodeId: nArtPre.id, targetPort: "main" },
        { id: "gwse-7b", sourceNodeId: nArtPre.id, sourcePort: "main", targetNodeId: nBridge.id, targetPort: "main" },
        { id: "gwse-8", sourceNodeId: nBridge.id, sourcePort: "main", targetNodeId: nAudit.id, targetPort: "main" },
        { id: "gwse-9", sourceNodeId: nAudit.id, sourcePort: "main", targetNodeId: nCompose.id, targetPort: "main" },
        { id: "gwse-10", sourceNodeId: nCompose.id, sourcePort: "main", targetNodeId: nArtDir.id, targetPort: "main" },
        { id: "gwse-11", sourceNodeId: nArtDir.id, sourcePort: "main", targetNodeId: nReader.id, targetPort: "main" },
      ];

      return { nodes: [n1, nRag, nPlan, nDraft, nBible, nRefs, nStory, nArtPre, nBridge, nAudit, nCompose, nArtDir, nReader], edges };
    },
  },
  {
    id: "bridge-macro-test",
    name: "مسار اختبار جسر المتصفح (5 نقرات)",
    category: "diagnostic",
    hiddenInSelector: true,
    statusNoteAr: "نُقل كزر فحص مباشر داخل نافذة «المزودون ← جسر المتصفح الشامل».",
    description: "مسار اختبار بسيط جداً بدون مجلد أو فصل: يفتح الموقع المستهدف، يكتب نصاً تجريبياً، يضغط إرسال، ويعرض الصورة الناتجة للتأكد من عمل الإضافة.",
    build: () => {
      const nTrigger = createWorkflowNode(
        "manual_trigger",
        { x: 260, y: 180 },
        {
          id: "bt-test-trigger",
          title: "بدء الاختبار السريع",
          parameters: { chapterNumber: 1, targetPanelCount: 1, goalHint: "اختبار الماكرو", enableRagForNarrative: false },
        },
      );
      const nSmoke = createWorkflowNode(
        "bridge_smoke_test",
        { x: -120, y: 180 },
        {
          id: "bt-test-smoke",
          parameters: {
            targetUrl: "https://gemini.google.com/image",
            testPrompt:
              "Place the attached anime traveler character (short dark navy hair, dark teal jacket with gold trim) standing on a vibrant sunset rooftop overlooking a calm coastal city, crisp manhwa lineart, NO text, NO speech bubbles",
            includeDefaultTestRef: true,
            aspectRatio: "2:3",
            captureMode: "auto",
            pollTimeoutSec: 120,
          },
        },
      );
      return {
        nodes: [nTrigger, nSmoke],
        edges: [
          {
            id: "bt-test-edge-1",
            sourceNodeId: nTrigger.id,
            sourcePort: "main",
            targetNodeId: nSmoke.id,
            targetPort: "main",
          },
        ],
      };
    },
  },
  {
    id: "story-world-rag",
    name: "مسار القصة والمعرفة والمرجع",
    category: "production",
    description: "بناء المواسم ودمج الـ RAG واستخراج الشخصيات والبيئات وفحص الاستمرارية.",
    build: (chapterNumber: number) => {
      const ch = Math.max(0, chapterNumber);
      const n1 = createWorkflowNode("manual_trigger", { x: 960, y: 180 }, { id: "sw-1", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", enableRagForNarrative: true } });
      const n2 = createWorkflowNode("idea_season_planner", { x: 640, y: 80 }, { id: "sw-2" });
      const n3 = createWorkflowNode("rag_search", { x: 640, y: 300 }, { id: "sw-3" });
      const n4 = createWorkflowNode("rag_fusion", { x: 320, y: 300 }, { id: "sw-4" });
      const n5 = createWorkflowNode("chapter_planner", { x: 320, y: 80 }, { id: "sw-5", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", autoApprovePlan: true } });
      const n6 = createWorkflowNode("chapter_drafter", { x: 0, y: 180 }, { id: "sw-6", parameters: { chapterNumber: ch, tone: "ملحمي متصاعد", targetPanelCount: 13, useRagContext: true } });
      const n7 = createWorkflowNode("bible_extractor", { x: -320, y: 80 }, { id: "sw-7", parameters: { chapterNumber: ch, mergeWithExisting: true, autoBindEnvironment: true } });
      const n8 = createWorkflowNode("continuity_auditor", { x: -320, y: 300 }, { id: "sw-8", parameters: { chapterNumber: ch, strictMode: true } });
      return {
        nodes: [n1, n2, n3, n4, n5, n6, n7, n8],
        edges: [
          { id: "swe-1", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: n2.id, targetPort: "main" },
          { id: "swe-2", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: n3.id, targetPort: "main" },
          { id: "swe-3", sourceNodeId: n3.id, sourcePort: "main", targetNodeId: n4.id, targetPort: "main" },
          { id: "swe-4", sourceNodeId: n2.id, sourcePort: "main", targetNodeId: n5.id, targetPort: "main" },
          { id: "swe-5", sourceNodeId: n5.id, sourcePort: "main", targetNodeId: n6.id, targetPort: "main" },
          { id: "swe-6", sourceNodeId: n4.id, sourcePort: "main", targetNodeId: n6.id, targetPort: "main" },
          { id: "swe-7", sourceNodeId: n6.id, sourcePort: "main", targetNodeId: n7.id, targetPort: "main" },
          { id: "swe-8", sourceNodeId: n6.id, sourcePort: "main", targetNodeId: n8.id, targetPort: "main" },
        ],
      };
    },
  },
  {
    id: "visual-compositor-pipeline",
    name: "مسار الرسم والوضعيات والمركّب",
    category: "production",
    description: "تركيز بصري على الوضعيات، زوايا البيئة، رسم اللوحات، الفحص البصري، والفقاعات.",
    build: (chapterNumber: number) => {
      const ch = Math.max(0, chapterNumber);
      const n1 = createWorkflowNode("manual_trigger", { x: 960, y: 180 }, { id: "vp-1", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", enableRagForNarrative: false } });
      const n2 = createWorkflowNode("pose_bank_generator", { x: 640, y: 60 }, { id: "vp-2", parameters: { chapterNumber: ch, poseCount: 4, graspType: "rest", characterId: "" } });
      const n3 = createWorkflowNode("env_angle_splitter", { x: 640, y: 300 }, { id: "vp-3" });
      const n4 = createWorkflowNode("storyboard_splitter", { x: 320, y: 180 }, { id: "vp-4", parameters: { chapterNumber: ch, targetPanelCount: 13, enableDialogueReuse: true, autoAssignBubbles: true } });
      const n5 = createWorkflowNode("panel_image_renderer", { x: 0, y: 180 }, { id: "vp-5", parameters: { chapterNumber: ch, maxPanelsToRender: 24, panelFilter: "missing-only", renderMode: "hybrid-2x" } });
      const n6 = createWorkflowNode("vision_qc_gate", { x: -320, y: 180 }, { id: "vp-6", parameters: { chapterNumber: ch, maxPanelsToInspect: 3, detectSurfaces: true } });
      const n7 = createWorkflowNode("layer_compositor_bubbles", { x: -640, y: 100 }, { id: "vp-7", parameters: { chapterNumber: ch, applyMoodStyles: true, paperGrainOpacity: 0.12 } });
      const n8 = createWorkflowNode("reader_export", { x: -960, y: 100 }, { id: "vp-8", parameters: { chapterNumber: ch, openReaderOnComplete: true, exportFormat: "webtoon-strip" } });
      return {
        nodes: [n1, n2, n3, n4, n5, n6, n7, n8],
        edges: [
          { id: "vpe-1", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: n2.id, targetPort: "main" },
          { id: "vpe-2", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: n3.id, targetPort: "main" },
          { id: "vpe-3", sourceNodeId: n2.id, sourcePort: "main", targetNodeId: n4.id, targetPort: "main" },
          { id: "vpe-4", sourceNodeId: n3.id, sourcePort: "main", targetNodeId: n4.id, targetPort: "main" },
          { id: "vpe-5", sourceNodeId: n4.id, sourcePort: "main", targetNodeId: n5.id, targetPort: "main" },
          { id: "vpe-6", sourceNodeId: n5.id, sourcePort: "main", targetNodeId: n6.id, targetPort: "main" },
          { id: "vpe-7", sourceNodeId: n6.id, sourcePort: "pass", targetNodeId: n7.id, targetPort: "main" },
          { id: "vpe-8", sourceNodeId: n7.id, sourcePort: "main", targetNodeId: n8.id, targetPort: "main" },
        ],
      };
    },
  },
  {
    id: "batch-telegram-automation",
    name: "مسار الأتمتة المجدولة و Telegram",
    category: "disabled",
    hiddenInSelector: true,
    statusNoteAr: "معطّل حالياً لأن هذا القالب يتخطى بناء الشخصيات والبيئات ورسم اللوحات.",
    description: "تشغيل دفعات متعددة الفصول مع بوابة السرد وفحص Telegram Bot.",
    build: (chapterNumber: number) => {
      const ch = Math.max(0, chapterNumber);
      const n1 = createWorkflowNode("telegram_trigger", { x: 840, y: 80 }, { id: "bt-1" });
      const n2 = createWorkflowNode("batch_trigger", { x: 840, y: 290 }, { id: "bt-2", parameters: { batchMode: "append-next", startChapter: ch, chapterCount: 2, targetPanelCount: 13 } });
      const n3 = createWorkflowNode("chapter_planner", { x: 520, y: 180 }, { id: "bt-3", parameters: { chapterNumber: ch, targetPanelCount: 13, goalHint: "", autoApprovePlan: true } });
      const n4 = createWorkflowNode("chapter_drafter", { x: 200, y: 180 }, { id: "bt-4", parameters: { chapterNumber: ch, tone: "سرد متوازن", targetPanelCount: 13, useRagContext: true } });
      const n5 = createWorkflowNode("storyboard_splitter", { x: -120, y: 180 }, { id: "bt-5", parameters: { chapterNumber: ch, targetPanelCount: 13, enableDialogueReuse: true, autoAssignBubbles: true } });
      const n6 = createWorkflowNode("narrative_gate", { x: -440, y: 180 }, { id: "bt-6", parameters: { chapterNumber: ch, enableNarrativeGate: true, overrideNarrativeGate: false } });
      const n7 = createWorkflowNode("reader_export", { x: -760, y: 120 }, { id: "bt-7", parameters: { chapterNumber: ch, openReaderOnComplete: true, exportFormat: "zip-bundle" } });
      return {
        nodes: [n1, n2, n3, n4, n5, n6, n7],
        edges: [
          { id: "bte-1", sourceNodeId: n1.id, sourcePort: "main", targetNodeId: n3.id, targetPort: "main" },
          { id: "bte-2", sourceNodeId: n2.id, sourcePort: "main", targetNodeId: n3.id, targetPort: "main" },
          { id: "bte-3", sourceNodeId: n3.id, sourcePort: "main", targetNodeId: n4.id, targetPort: "main" },
          { id: "bte-4", sourceNodeId: n4.id, sourcePort: "main", targetNodeId: n5.id, targetPort: "main" },
          { id: "bte-5", sourceNodeId: n5.id, sourcePort: "main", targetNodeId: n6.id, targetPort: "main" },
          { id: "bte-6", sourceNodeId: n6.id, sourcePort: "pass", targetNodeId: n7.id, targetPort: "main" },
        ],
      };
    },
  },
];

export const PRODUCTION_WORKFLOW_PRESETS: WorkflowPresetTemplate[] = WORKFLOW_PRESETS.filter(
  (preset) => !preset.hiddenInSelector && preset.category !== "disabled",
);

export function getSelectableWorkflowPresets(activePresetId?: string): WorkflowPresetTemplate[] {
  if (!activePresetId) return PRODUCTION_WORKFLOW_PRESETS;
  if (PRODUCTION_WORKFLOW_PRESETS.some((p) => p.id === activePresetId)) {
    return PRODUCTION_WORKFLOW_PRESETS;
  }
  const activeHidden = WORKFLOW_PRESETS.find((p) => p.id === activePresetId);
  return activeHidden ? [...PRODUCTION_WORKFLOW_PRESETS, activeHidden] : PRODUCTION_WORKFLOW_PRESETS;
}

export function createWorkflowFromPreset(
  presetId: string,
  chapterNumber = 1,
): WorkflowDefinition {
  const preset = WORKFLOW_PRESETS.find((p) => p.id === presetId) || WORKFLOW_PRESETS[0];
  const { nodes, edges } = preset.build(chapterNumber);
  return {
    id: `wf-${preset.id}-${Date.now().toString(36)}`,
    name: preset.name,
    description: preset.description,
    presetId: preset.id,
    nodes,
    edges,
    updatedAt: new Date().toISOString(),
  };
}

const ART_DIRECTION_ENABLED_PRESETS = new Set([
  "full-manhwa-pipeline",
  "gemini-web-multi-chapter",
  "gemini-web-3panel-strip",
]);

export function reconcilePresetWorkflowNodes(wf: WorkflowDefinition): WorkflowDefinition {
  if (!wf.presetId || !ART_DIRECTION_ENABLED_PRESETS.has(wf.presetId)) return wf;
  const hasPre = wf.nodes.some(
    (n) => n.type === "art_direction_qa" && n.parameters?.phase === "pre-render",
  );
  const hasPost = wf.nodes.some(
    (n) => n.type === "art_direction_qa" && n.parameters?.phase === "post-render",
  );
  if (hasPre && hasPost) return wf;

  const preset = WORKFLOW_PRESETS.find((p) => p.id === wf.presetId);
  if (!preset) return wf;

  const triggerNode = wf.nodes.find(
    (n) => n.type === "manual_trigger" || n.type === "batch_trigger",
  );
  const inferredChapter = Math.max(
    0,
    Number(
      triggerNode?.parameters?.chapterNumber ??
        triggerNode?.parameters?.startChapter ??
        1,
    ),
  );
  const fresh = preset.build(inferredChapter);
  const existingById = new Map(wf.nodes.map((n) => [n.id, n]));
  const existingByType = new Map<string, WorkflowNode>();
  for (const n of wf.nodes) {
    if (!existingByType.has(n.type)) existingByType.set(n.type, n);
  }

  const migratedNodes = fresh.nodes.map((templateNode) => {
    const prev =
      existingById.get(templateNode.id) ||
      (templateNode.type !== "art_direction_qa"
        ? existingByType.get(templateNode.type)
        : undefined);
    if (!prev) return templateNode;
    return {
      ...templateNode,
      disabled: prev.disabled,
      expanded: prev.expanded,
      parameters: {
        ...templateNode.parameters,
        ...(prev.parameters || {}),
      },
      status: prev.status,
      subSteps: prev.subSteps?.length ? prev.subSteps : templateNode.subSteps,
      lastOutput: prev.lastOutput,
      error: prev.error,
      durationMs: prev.durationMs,
      itemCount: prev.itemCount,
    };
  });

  return {
    ...wf,
    name: preset.name,
    description: preset.description,
    nodes: migratedNodes,
    edges: fresh.edges,
    updatedAt: new Date().toISOString(),
  };
}

