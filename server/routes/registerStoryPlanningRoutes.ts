import type { GoogleGenAI } from "@google/genai";
import type { Express, Request, Response } from "express";
import {
  normalizePlanScenesWithCausality,
  type ArcChapterBlueprintContext,
} from "../../src/lib/arcChapterCausality";
import {
  buildPacingInstruction,
  resolvePlannerPrompts,
} from "../../src/lib/plannerPrompts";
import { buildProloguePromptDirective } from "../../src/lib/prologueEngine";
import { analyzeProjectLinks, autoRepairProjectLinks } from "../../src/lib/projectLinker";
import {
  ensureArcsHaveChapterBeats,
  recommendMarketSizing,
} from "../../src/lib/seasonPlanner";
import type { StudioProject } from "../../src/types/studio";

export interface StoryPlanningRoutesDeps {
  geminiModel: string;
  getAiClient: () => GoogleGenAI;
  resolveProviderId: (requested: unknown) => string;
  runStructuredProvider: <T>(
    providerId: any,
    systemInstruction: string,
    userPrompt: string,
    schema: Record<string, unknown>,
    promptVersion: string,
    runId: string | undefined,
    thinkingLevel?: "low" | "medium" | "high",
    modelOverride?: string,
    validateData?: (data: T) => boolean,
  ) => Promise<{
    data: T;
    model: string;
    provider: string;
    durationMs: number;
    promptVersion: string;
    costDisplay: string;
    failoverUsed?: boolean;
    failoverFrom?: string;
    failoverReason?: string;
  }>;
  sendProviderError: (res: Response, err: unknown) => unknown;
  formatRagBlock: (snippets: unknown) => string;
  formatGuardrailsBlock: (raw: unknown) => string;
  readProjectsFromStoreSync: () => StudioProject[];
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    prevRevisionOverride?: number,
    deletedProjectIdsOverride?: string[],
    backupReason?: string,
  ) => { revision: number; updatedAt: string; backupFilename?: string | null };
}

export function registerStoryPlanningRoutes(app: Express, deps: StoryPlanningRoutesDeps) {
  const {
    geminiModel,
    getAiClient,
    resolveProviderId,
    runStructuredProvider,
    sendProviderError,
    formatRagBlock,
    formatGuardrailsBlock,
    readProjectsFromStoreSync,
    writeProjectsToStoreSync,
  } = deps;

  app.post("/api/studio/direct-chapter", async (req: Request, res: Response) => {
    try {
      const anchors = Array.isArray(req.body?.anchors) ? req.body.anchors : [];
      const beatsPerAnchor = Math.min(2, Math.max(1, Math.round(Number(req.body?.beatsPerAnchor) || 2)));
      const genre = typeof req.body?.genre === "string" ? req.body.genre : "مانهوا درامية";
      const worldContext = typeof req.body?.worldContext === "string" ? req.body.worldContext.slice(0, 800) : "";

      if (anchors.length === 0) {
        return res.status(400).json({ error: "لا توجد لوحات أساس لإخراجها." });
      }

      const ai = getAiClient();
      const schema = {
        type: "object",
        properties: {
          expansions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                anchorId: { type: "string" },
                anchorTransitionType: {
                  type: "string",
                  enum: ["moment-to-moment", "action-to-action", "subject-to-subject", "aspect-to-aspect", "scene-to-scene", "non-sequitur"],
                },
                anchorGutterTheme: {
                  type: "string",
                  enum: ["white", "black", "gradient", "zigzag"],
                },
                anchorMoodMode: {
                  type: "string",
                  enum: ["normal", "imagination", "flashback", "comedic-chibi", "system-ui", "media-feed"],
                },
                anchorFrameShape: {
                  type: "string",
                  enum: ["rect", "slanted", "chamfered", "borderless"],
                },
                barrierType: {
                  type: "string",
                  enum: ["none", "glass-partition", "iron-gate", "window-rain", "doorway", "crowd-foreground", "shadow-beam"],
                },
                barrierContinuityEn: { type: "string" },
                followUpBeats: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      shotType: { type: "string" },
                      cameraAngle: { type: "string" },
                      actionAr: { type: "string" },
                      englishVisualPrompt: { type: "string" },
                      transitionType: {
                        type: "string",
                        enum: ["moment-to-moment", "action-to-action", "subject-to-subject", "aspect-to-aspect", "scene-to-scene", "non-sequitur"],
                      },
                      gutterTheme: {
                        type: "string",
                        enum: ["white", "black", "gradient", "zigzag"],
                      },
                      gutterAfter: {
                        type: "string",
                        enum: ["none", "tight", "normal", "dramatic"],
                      },
                      frameShape: {
                        type: "string",
                        enum: ["rect", "slanted", "chamfered", "borderless"],
                      },
                      panelMoodMode: {
                        type: "string",
                        enum: ["normal", "imagination", "flashback", "comedic-chibi", "system-ui", "media-feed"],
                      },
                      beatRole: {
                        type: "string",
                        enum: ["establishing", "movement", "prop-insert", "reaction", "reveal", "hook", "barrier-frame"],
                      },
                      narrationAnchor: {
                        type: "string",
                        enum: ["inside", "top-bridge", "bottom-bridge"],
                      },
                      dialogueKind: {
                        type: "string",
                        enum: ["none", "speech", "thought", "narration"],
                      },
                      dialogueSpeaker: { type: "string" },
                      dialogueTextAr: { type: "string" },
                    },
                    required: [
                      "shotType",
                      "cameraAngle",
                      "actionAr",
                      "englishVisualPrompt",
                      "transitionType",
                      "gutterTheme",
                      "gutterAfter",
                      "frameShape",
                      "panelMoodMode",
                      "beatRole",
                      "narrationAnchor",
                    ],
                  },
                },
              },
              required: [
                "anchorId",
                "anchorTransitionType",
                "anchorGutterTheme",
                "anchorMoodMode",
                "anchorFrameShape",
                "barrierType",
                "followUpBeats",
              ],
            },
          },
        },
        required: ["expansions"],
      };

      const prompt = [
        `You are a senior Korean Webtoon / Manhwa storyboard director (${genre}).`,
        worldContext ? `World context: ${worldContext}` : "",
        `For each anchor panel below, design UP TO ${beatsPerAnchor} story-driven continuation beats that advance plot causality seamlessly into the NEXT anchor.`,
        "Rules:",
        "- NEVER invent repetitive filler reactions or clone the anchor action. Every beat MUST move the micro-action, reveal a clue, or deepen the exchange before the next anchor.",
        "- Include natural Arabic dialogue (dialogueKind + dialogueSpeaker + dialogueTextAr) when characters speak or think so follow-up panels carry living story momentum (or 'none' for silent insert/atmosphere beats).",
        "- If an anchor is already complete and adding a beat would feel repetitive or slow the scene, return an empty followUpBeats array [].",
        "- Vary camera framing naturally across beats (establishing WS, prop insert ECU, low-angle movement, OTS through barrier, eye-level tension CU).",
        "- Apply Scott McCloud's 6 vertical transitions: moment-to-moment (tight), action-to-action (tight), subject-to-subject (normal), aspect-to-aspect (normal/dramatic), scene-to-scene (dramatic), non-sequitur (dramatic/zigzag).",
        "- Track physical barriers strictly so cuts never teleport people through glass or drop doors/gates.",
        "- Keep englishVisualPrompt 100% pure English with ZERO speech bubbles, ZERO embedded text, ZERO watermarks.",
        `Anchors:\n${JSON.stringify(anchors.slice(0, 20))}`,
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: geminiModel,
        input: prompt,
        generation_config: { thinking_level: "low" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{"expansions":[]}') as {
        expansions?: unknown[];
      };
      return res.json({
        ok: true,
        model: geminiModel,
        expansions: Array.isArray(parsed.expansions) ? parsed.expansions : [],
      });
    } catch (err) {
      return res.status(500).json({
        error: `تعذّر تشغيل مخرج الفصول الذكي: ${String((err as Error)?.message || err)}`,
      });
    }
  });

  app.post("/api/studio/art-direct-chapter", async (req: Request, res: Response) => {
    try {
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const characters = Array.isArray(req.body?.characters) ? req.body.characters : [];
      const draftText = typeof req.body?.draftText === "string" ? req.body.draftText.slice(0, 6000) : "";

      if (scenes.length === 0) {
        return res.status(400).json({ error: "لا توجد مشاهد لإخراجها فنياً." });
      }

      const ai = getAiClient();
      const schema = {
        type: "object",
        properties: {
          sceneDirections: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sceneIndex: { type: "integer" },
                lutTone: {
                  type: "string",
                  enum: ["daylight-clean", "noir-cold", "rain-slate", "amber-memory", "crimson-shock", "twilight-indigo"],
                },
                moodLabelAr: { type: "string" },
                lightDirection: {
                  type: "string",
                  enum: ["top-left", "top-right", "overhead", "side-left", "side-right", "backlit", "bottom-up"],
                },
                lightColorAr: { type: "string" },
                lightColorEn: { type: "string" },
              },
              required: ["sceneIndex", "lutTone", "moodLabelAr", "lightDirection", "lightColorAr", "lightColorEn"],
            },
          },
          wearUpdates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                characterName: { type: "string" },
                conditionAr: { type: "string" },
                conditionEn: { type: "string" },
              },
              required: ["characterName", "conditionAr", "conditionEn"],
            },
          },
        },
        required: ["sceneDirections", "wearUpdates"],
      };

      const prompt = [
        "You are a senior Korean Webtoon Color Scripter and Lighting Supervisor (Redice / Studio Lico standard).",
        "For each scene below, assign a cohesive Color Script LUT tone and ONE locked Master Light Vector so every cut in the scene shares consistent shadows and palette.",
        "Also extract any NEW persistent physical wear, wet clothing, injuries, scratches, soot, or broken props happening to the characters in this chapter (empty array if none).",
        "Keep lightColorEn 100% pure English. Keep moodLabelAr, lightColorAr, conditionAr concise natural Arabic.",
        `Known characters: ${JSON.stringify(characters.slice(0, 20))}`,
        `Scenes: ${JSON.stringify(scenes.slice(0, 20))}`,
        draftText.trim() ? `Draft excerpt:\n${draftText}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: geminiModel,
        input: prompt,
        generation_config: { thinking_level: "low" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      });

      const parsed = JSON.parse(
        interaction.output_text?.trim() || '{"sceneDirections":[],"wearUpdates":[]}',
      ) as { sceneDirections?: unknown[]; wearUpdates?: unknown[] };
      return res.json({
        ok: true,
        model: geminiModel,
        sceneDirections: Array.isArray(parsed.sceneDirections) ? parsed.sceneDirections : [],
        wearUpdates: Array.isArray(parsed.wearUpdates) ? parsed.wearUpdates : [],
      });
    } catch (err) {
      return res.status(500).json({
        error: `تعذّر تشغيل الإخراج الفني واللوني: ${String((err as Error)?.message || err)}`,
      });
    }
  });

  app.post("/api/studio/orchestrate-project", async (req: Request, res: Response) => {
    try {
      const rawProject = req.body?.project as StudioProject | undefined;
      if (!rawProject || !Array.isArray(rawProject.chapters)) {
        return res.status(400).json({ error: "بيانات المشروع غير مكتملة للتحليل والربط." });
      }

      const repair = autoRepairProjectLinks(rawProject);
      const updatedProject = repair.updatedProject;
      const report = analyzeProjectLinks(updatedProject);

      const preferredProvider = resolveProviderId(
        req.body?.providerId || updatedProject.selectedTextProviderId || "gemini-server",
      );
      const modelOverride =
        typeof req.body?.modelOverride === "string"
          ? req.body.modelOverride
          : updatedProject.selectedTextModel || undefined;

      const compactSummary = {
        title: updatedProject.title,
        logline: updatedProject.synopsis.logline,
        genre: updatedProject.discovery.primaryGenre,
        style: updatedProject.styleProfile.name,
        characters: updatedProject.characters.map((c) => ({
          name: c.canonicalName,
          role: c.role,
          hasPortrait: Boolean(c.portraitUrl),
        })),
        environments: updatedProject.environments.map((e) => ({
          name: e.name,
          hasReference: Boolean(e.referenceUrl),
        })),
        chapters: updatedProject.chapters.map((ch) => ({
          number: ch.number,
          title: ch.title,
          status: ch.status,
          panelsCount: ch.panels.length,
          renderedCount: ch.panels.filter((p) => Boolean(p.imageUrl)).length,
          unlinkedCount: ch.panels.filter((p) => p.characterIds.length === 0 || !p.environmentId).length,
        })),
        readinessPercent: report.readinessPercent,
        remainingGaps: report.gaps.map((g) => ({ title: g.titleAr, severity: g.severity })),
        autoFixesApplied: repair.notesAr,
      };

      interface OrchestrationAdvice {
        diagnosisSummary: string;
        prioritizedActions: string[];
        suggestedChapterFixes: string[];
        continuityAdvice: string[];
        exportReadinessNote: string;
      }

      let orchestration: OrchestrationAdvice | null = null;
      let llmUsed = false;
      let providerUsed: string | null = null;
      let modelUsed: string | null = null;
      let failoverUsed = false;
      let failoverFrom: string | undefined;

      try {
        const llmRes = await runStructuredProvider<OrchestrationAdvice>(
          preferredProvider,
          "أنت منسق إنتاج مانهوا محترف. اقرأ حالة المشروع بعد الربط التلقائي، وأرجع تشخيصاً عربياً عملياً ومباشراً يحدد الأولويات الدقيقة، والفصول التي تحتاج تحسيناً، ونصائح ثبات الشخصيات والاستمرارية، وجاهزية التصدير لـ Reels/YouTube. لا تستخدم مقدمات طويلة.",
          `حالة المشروع:\n${JSON.stringify(compactSummary, null, 2)}`,
          {
            type: "object",
            properties: {
              diagnosisSummary: { type: "string" },
              prioritizedActions: { type: "array", items: { type: "string" } },
              suggestedChapterFixes: { type: "array", items: { type: "string" } },
              continuityAdvice: { type: "array", items: { type: "string" } },
              exportReadinessNote: { type: "string" },
            },
            required: [
              "diagnosisSummary",
              "prioritizedActions",
              "suggestedChapterFixes",
              "continuityAdvice",
              "exportReadinessNote",
            ],
          },
          "orchestrate-v1",
          undefined,
          "low",
          modelOverride,
        );
        orchestration = llmRes.data;
        llmUsed = true;
        providerUsed = llmRes.provider;
        modelUsed = llmRes.model;
        failoverUsed = Boolean(llmRes.failoverUsed);
        failoverFrom = llmRes.failoverFrom;
      } catch {
        orchestration = {
          diagnosisSummary:
            repair.totalFixes > 0
              ? `أُنجز الربط البنيوي التلقائي لـ ${repair.totalFixes} موضع داخل المشروع، وارتفعت الجاهزية إلى ${report.readinessPercent}%.`
              : `البنية الداخلية للمشروع مترابطة بنسبة جاهزية ${report.readinessPercent}% ولا توجد فجوات ربط عاجلة.`,
          prioritizedActions:
            report.gaps.length > 0
              ? report.gaps.slice(0, 4).map((g) => `${g.titleAr}: ${g.detailAr}`)
              : ["استكمال توليد اللوحات غير المرسومة أو الانتقال مباشرة لتصدير Reels/YouTube."],
          suggestedChapterFixes: updatedProject.chapters
            .filter((ch) => ch.panels.length === 0 || ch.panels.some((p) => !p.imageUrl))
            .slice(0, 3)
            .map((ch) => {
              const unrendered = ch.panels.filter((p) => !p.imageUrl).length;
              return ch.panels.length === 0
                ? `الفصل ${ch.number} («${ch.title}») فارغ — أضف لوحات عبر الأتمتة أو المحرر.`
                : `الفصل ${ch.number} («${ch.title}»): ${unrendered} لوحة بانتظار الرسم.`;
            }),
          continuityAdvice: [
            "حافظ على الصور المرجعية للشخصيات والمواقع لتبقى الهوية والأزياء مقفلة عند التحويل التلقائي بين مزودات الرسم.",
          ],
          exportReadinessNote:
            report.totalPanels > 0
              ? `يضم المشروع ${report.totalPanels} لوحة مرتبطة جاهزة للتقسيم النظيف بدون فقاعات لتصدير Reels وYouTube.`
              : "أضف لوحات للفصل الأول لتفعيل التصدير النظيف لـ Reels وYouTube.",
        };
      }

      const stored = readProjectsFromStoreSync();
      if (stored.some((p) => p.id === updatedProject.id)) {
        writeProjectsToStoreSync(
          stored.map((p) => (p.id === updatedProject.id ? updatedProject : p)),
        );
      }

      return res.json({
        updatedProject,
        report,
        repair: {
          linkedCharactersCount: repair.linkedCharactersCount,
          linkedOutfitsCount: repair.linkedOutfitsCount,
          linkedEnvironmentsCount: repair.linkedEnvironmentsCount,
          fixedContinuityCount: repair.fixedContinuityCount,
          totalFixes: repair.totalFixes,
          notesAr: repair.notesAr,
        },
        orchestration,
        llmUsed,
        providerUsed,
        modelUsed,
        failoverUsed,
        failoverFrom,
      });
    } catch (err) {
      return sendProviderError(res, err);
    }
  });

  app.post("/api/studio/generate-brief", async (req: Request, res: Response) => {
    try {
      const { title, answers, providerId, modelOverride, runId, ragSnippets } = req.body ?? {};
      if (!answers || typeof answers !== "object") {
        return res.status(400).json({ error: "إجابات معالج الاكتشاف مطلوبة." });
      }

      const schema = {
        type: "object",
        properties: {
          suggestedTitle: { type: "string" },
          logline: { type: "string" },
          premise: { type: "string" },
          dramaticPromise: { type: "string" },
          emotionalCore: { type: "string" },
          distinctivePoints: { type: "array", items: { type: "string" } },
          openQuestions: { type: "array", items: { type: "string" } },
          endingNote: { type: "string" },
          outline: {
            type: "array",
            items: {
              type: "object",
              properties: {
                stageLabel: { type: "string" },
                summary: { type: "string" },
                turningPoint: { type: "string" },
              },
              required: ["stageLabel", "summary", "turningPoint"],
            },
          },
        },
        required: [
          "suggestedTitle",
          "logline",
          "premise",
          "dramaticPromise",
          "emotionalCore",
          "distinctivePoints",
          "openQuestions",
          "endingNote",
          "outline",
        ],
      };

      const result = await runStructuredProvider(
        resolveProviderId(providerId),
        "أنت مؤلف ومطور قصص مانهوا وويب تون محترف تعمل بعقلية كاتب ومخرج بصري معًا (دون نسخ أي قصة محمية). طبّق مراجع الحرفة المرفقة في approved_craft_and_reference_data بدقة: ابنِ رهانًا شخصيًا حادًا، نظام قوة/ثمنًا مرئيًا على الجسد، تباينًا واضحًا في أصوات الشخصيات، بطلًا ذا دهاء ومفاجأة متصاعدة، وموعدًا نهائيًا يخلق توترًا دائمًا. تجنّب الكليشيهات الجامدة والنثر البطيء. أنشئ 7 خطوات متصاعدة في outline.",
        `العنوان المؤقت: ${String(title || "بدون عنوان")}\nإجابات الاكتشاف:\n${JSON.stringify(answers, null, 2)}${formatRagBlock(ragSnippets)}${formatGuardrailsBlock(req.body?.guardrails)}`,
        schema,
        "brief-v5.0-pro-writer-rag",
        runId ? String(runId) : undefined,
        "medium",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/generate-season-arcs", async (req: Request, res: Response) => {
    try {
      const {
        projectTitle,
        discovery,
        synopsis,
        outline,
        totalChapters,
        scientificFocus,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
      } = req.body ?? {};

      const chapters = Math.max(12, Math.min(120, Number(totalChapters) || 60));
      const arcCount = chapters >= 48 ? 5 : chapters >= 24 ? 4 : 3;

      const schema = {
        type: "object",
        properties: {
          seasonSummary: { type: "string" },
          totalChapters: { type: "number" },
          arcs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                arcNumber: { type: "number" },
                name: { type: "string" },
                chapterStart: { type: "number" },
                chapterEnd: { type: "number" },
                scientificOrWorldRule: { type: "string" },
                majorEvents: { type: "array", items: { type: "string" } },
                climaxAndHook: { type: "string" },
              },
              required: [
                "id",
                "arcNumber",
                "name",
                "chapterStart",
                "chapterEnd",
                "scientificOrWorldRule",
                "majorEvents",
                "climaxAndHook",
              ],
            },
          },
        },
        required: ["seasonSummary", "totalChapters", "arcs"],
      };

      try {
        const result = await runStructuredProvider<{
          seasonSummary: string;
          totalChapters: number;
          arcs: Array<{
            id: string;
            arcNumber: number;
            name: string;
            chapterStart: number;
            chapterEnd: number;
            scientificOrWorldRule: string;
            majorEvents: string[];
            climaxAndHook: string;
          }>;
        }>(
          resolveProviderId(providerId),
          `أنت مهندس حبكة ومطور مواسم مانهوا/قصص مصورة محترف متخصص في هيكلة المواسم المتسلسلة (حتى ${chapters} فصلاً).
مهم: التزم التزاماً تاماً بالنوع الفعلي للقصة (${discovery?.primaryGenre || "حسب المعطيات"}) ونبرتها (${discovery?.tone || "متوازنة"}). لا تفرض فيزياء أو كيمياء أو مصطلحات علمية إطلاقاً إلا إذا كانت القصة فعلياً خيالاً علمياً أو طلب الكاتب ذلك صراحةً!
1. قسّم الموسم بالكامل (${chapters} فصلاً) إلى ${arcCount} أقواس كبرى متتالية ومتصاعدة.
2. لكل قوس سردي:
   - حدد نطاق الفصول بدقة (مثلاً: فصول 1-12، 13-24...).
   - scientificOrWorldRule: اكتب المحرّك السردي أو القاعدة الرئيسية للقوس بما يناسب نوع القصة (دراما اجتماعية، صراع عائلي، لغز وتحقيق، قاعدة عالم خيالي، نظام قوى، أو مبدأ علمي فقط إن كانت القصة خيالاً علمياً).
   - majorEvents: ضع من 4 إلى 5 أحداث ملموسة وقابلة للرسم المباشر تشمل أدوار الشخصيات الرئيسية والثانوية/المهمّشة بإنصاف.
   - climaxAndHook: ذروة حاسمة وخاتمة معلقة تدفع القارئ إلى القوس التالي.
3. ابتعد عن الإنشائية والتكرار واجعل الأحداث مرتبطة مباشرةً بعالم المشروع.`,
          `مشروع المانهوا: ${projectTitle || "سفر مانهوا"}\nالملخص والمقدمة:\n${JSON.stringify({ discovery, synopsis, outline, storyRuleFocus: scientificFocus }, null, 2)}${formatRagBlock(ragSnippets)}${formatGuardrailsBlock(req.body?.guardrails)}`,
          schema,
          "season-arcs-v2.0",
          runId ? String(runId) : undefined,
          "high",
          typeof modelOverride === "string" ? modelOverride : undefined,
        );

        const formattedArcs = (result.data?.arcs || []).map((a, idx) => ({
          id: a.id || `arc-${idx + 1}-${Date.now().toString(36)}`,
          arcNumber: a.arcNumber || idx + 1,
          name: a.name,
          chapterRange: [a.chapterStart || 1, a.chapterEnd || chapters] as [number, number],
          scientificOrWorldRule: a.scientificOrWorldRule,
          majorEvents: a.majorEvents || [],
          climaxAndHook: a.climaxAndHook,
        }));

        return res.json({
          ...result,
          data: {
            seasonSummary: result.data?.seasonSummary || `هيكلة الموسم الممتد (${chapters} فصلاً)`,
            totalChapters: chapters,
            arcs: formattedArcs,
          },
        });
      } catch (providerError) {
        const reasonMsg = providerError instanceof Error ? providerError.message : String(providerError || "خطأ غير معروف");
        if (reasonMsg.includes("TIMEOUT")) {
          return res.status(504).json({
            error: "انتهت مهلة نموذج الذكاء الاصطناعي أثناء توليد أقواس الموسم. أعد المحاولة الآن.",
            code: "PLANNER_TIMEOUT",
          });
        }
        return sendProviderError(res, providerError);
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/plan-stage-foundation", async (req: Request, res: Response) => {
    try {
      const {
        title,
        discovery,
        requestedSeasons,
        requestedSeason1Chapters,
        storyRuleFocus,
        plannerPrompts,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      } = req.body ?? {};

      if (!discovery || typeof discovery !== "object" || !String(discovery.centralQuestion || discovery.primaryGenre || "").trim()) {
        return res.status(400).json({ error: "أدخل فكرة القصة أو نوع المانهوا أولاً قبل توليد التأسيس." });
      }

      const baselineMarket = recommendMarketSizing(discovery, guardrails, {
        requestedSeasons: requestedSeasons ? Number(requestedSeasons) : undefined,
        requestedSeason1Chapters: requestedSeason1Chapters ? Number(requestedSeason1Chapters) : undefined,
      });
      const resolved = resolvePlannerPrompts(plannerPrompts);
      const pacingNote = buildPacingInstruction(resolved.requirePlantedClues, resolved.pacingIntensity);

      const schema = {
        type: "object",
        properties: {
          suggestedTitle: { type: "string" },
          protagonistGoalAndFlaw: { type: "string" },
          worldTwist: { type: "string" },
          logline: { type: "string" },
          premise: { type: "string" },
          dramaticPromise: { type: "string" },
          emotionalCore: { type: "string" },
          distinctivePoints: { type: "array", items: { type: "string" } },
          openQuestions: { type: "array", items: { type: "string" } },
          endingNote: { type: "string" },
          outline: {
            type: "array",
            items: {
              type: "object",
              properties: {
                stageLabel: { type: "string" },
                summary: { type: "string" },
                turningPoint: { type: "string" },
              },
              required: ["stageLabel", "summary", "turningPoint"],
            },
          },
          audienceCalculation: {
            type: "object",
            properties: {
              recommendedSeasons: { type: "integer" },
              season1Chapters: { type: "integer" },
              chaptersPerArc: { type: "integer" },
              readerRetentionReason: { type: "string" },
              genreAppealFactors: { type: "array", items: { type: "string" } },
              seasonsRoadmap: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    seasonNumber: { type: "integer" },
                    title: { type: "string" },
                    chapterCount: { type: "integer" },
                    focusSummary: { type: "string" },
                  },
                  required: ["seasonNumber", "title", "chapterCount", "focusSummary"],
                },
              },
            },
            required: ["recommendedSeasons", "season1Chapters", "chaptersPerArc", "readerRetentionReason", "genreAppealFactors", "seasonsRoadmap"],
          },
          styleProfile: {
            type: "object",
            properties: {
              name: { type: "string" },
              version: { type: "string" },
              lineworkAndTone: { type: "string" },
              colorPaletteDesc: { type: "string" },
              negativeGlobal: { type: "string" },
            },
            required: ["name", "version", "lineworkAndTone", "colorPaletteDesc", "negativeGlobal"],
          },
        },
        required: [
          "suggestedTitle",
          "protagonistGoalAndFlaw",
          "worldTwist",
          "logline",
          "premise",
          "dramaticPromise",
          "emotionalCore",
          "distinctivePoints",
          "openQuestions",
          "endingNote",
          "outline",
          "audienceCalculation",
          "styleProfile",
        ],
      };

      const systemPrompt = `${resolved.foundationPrompt}

توجيهات الإيقاع والتمهيد:
${pacingNote}

ملاحظة حساب الجمهور القياسي المقترح (التزم به ما لم يقتضِ التحليل تعديلاً طفيفاً):
- المواسم المقترحة: ${baselineMarket.recommendedSeasons}
- فصول الموسم الأول: ${baselineMarket.season1Chapters}
- عدد الأقواس المقترح: ${baselineMarket.arcCount} (~${baselineMarket.chaptersPerArc} فصول لكل قوس)
- التزم بالنوع الفعلي (${discovery.primaryGenre || "حسب المعطيات"}) والنبرة (${discovery.tone || "متزنة"}).`;

      try {
        const result = await Promise.race([
          runStructuredProvider<{
            suggestedTitle: string;
            protagonistGoalAndFlaw: string;
            worldTwist: string;
            logline: string;
            premise: string;
            dramaticPromise: string;
            emotionalCore: string;
            distinctivePoints: string[];
            openQuestions: string[];
            endingNote: string;
            outline: { stageLabel: string; summary: string; turningPoint: string }[];
            audienceCalculation: {
              recommendedSeasons: number;
              season1Chapters: number;
              chaptersPerArc: number;
              readerRetentionReason: string;
              genreAppealFactors: string[];
              seasonsRoadmap: { seasonNumber: number; title: string; chapterCount: number; focusSummary: string }[];
            };
            styleProfile: {
              name: string;
              version: string;
              lineworkAndTone: string;
              colorPaletteDesc: string;
              negativeGlobal: string;
            };
          }>(
            resolveProviderId(providerId),
            systemPrompt,
            `عنوان العمل: ${String(title || "بدون عنوان")}\nمعطيات الفكرة:\n${JSON.stringify({ discovery, storyRuleFocus, baselineMarket }, null, 2)}${formatRagBlock(ragSnippets)}${formatGuardrailsBlock(guardrails)}`,
            schema,
            "stage-1-foundation-v1.0",
            runId ? String(runId) : undefined,
            "low",
            typeof modelOverride === "string" ? modelOverride : undefined,
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("STAGE_FOUNDATION_TIMEOUT")), 60000),
          ),
        ]);

        const calc = result.data?.audienceCalculation;
        const marketPlan = {
          ...baselineMarket,
          recommendedSeasons: calc?.recommendedSeasons || baselineMarket.recommendedSeasons,
          season1Chapters: calc?.season1Chapters || baselineMarket.season1Chapters,
          chaptersPerArc: calc?.chaptersPerArc || baselineMarket.chaptersPerArc,
          arcCount: Math.max(
            1,
            Math.min(
              6,
              requestedSeason1Chapters
                ? baselineMarket.arcCount
                : Math.round((calc?.season1Chapters || baselineMarket.season1Chapters) / Math.max(5, calc?.chaptersPerArc || baselineMarket.chaptersPerArc)) || 1,
            ),
          ),
          readerRetentionReason: calc?.readerRetentionReason || baselineMarket.readerRetentionReason,
          genreAppealFactors:
            Array.isArray(calc?.genreAppealFactors) && calc.genreAppealFactors.length > 0
              ? calc.genreAppealFactors
              : baselineMarket.genreAppealFactors,
          seasonsRoadmap:
            Array.isArray(calc?.seasonsRoadmap) && calc.seasonsRoadmap.length > 0
              ? calc.seasonsRoadmap
              : baselineMarket.seasonsRoadmap,
          updatedAt: new Date().toISOString().slice(0, 10),
        };

        return res.json({
          ...result,
          stage: "foundation",
          usedFallback: false,
          data: {
            suggestedTitle: result.data?.suggestedTitle || title,
            protagonistGoalAndFlaw: String(result.data?.protagonistGoalAndFlaw || "").trim(),
            worldTwist: String(result.data?.worldTwist || "").trim(),
            logline: result.data?.logline || "",
            premise: result.data?.premise || "",
            dramaticPromise: result.data?.dramaticPromise || "",
            emotionalCore: result.data?.emotionalCore || "",
            distinctivePoints: Array.isArray(result.data?.distinctivePoints) ? result.data.distinctivePoints : [],
            openQuestions: Array.isArray(result.data?.openQuestions) ? result.data.openQuestions : [],
            endingNote: result.data?.endingNote || "",
            outline: Array.isArray(result.data?.outline) ? result.data.outline : [],
            marketPlan,
            styleProfile: result.data?.styleProfile || null,
          },
        });
      } catch (providerErr) {
        const reasonMsg = providerErr instanceof Error ? providerErr.message : String(providerErr || "");
        if (reasonMsg.includes("TIMEOUT")) {
          return res.status(504).json({
            error: "انتهت مهلة المرحلة الأولى (تأسيس القصة) بعد 60 ثانية. أعد المحاولة الآن.",
            code: "STAGE_FOUNDATION_TIMEOUT",
          });
        }
        return sendProviderError(res, providerErr);
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/plan-stage-arcs", async (req: Request, res: Response) => {
    try {
      const {
        title,
        discovery,
        synopsis,
        outline,
        marketPlan,
        storyRuleFocus,
        plannerPrompts,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      } = req.body ?? {};

      if (!discovery || typeof discovery !== "object") {
        return res.status(400).json({ error: "معطيات القصة مطلوبة لبناء أقواس الموسم." });
      }

      const totalChapters = Math.max(8, Math.min(120, Number(marketPlan?.season1Chapters) || 30));
      const arcCount = Math.max(1, Math.min(6, Number(marketPlan?.arcCount) || Math.round(totalChapters / 10) || 1));
      const chaptersPerArc = Math.max(4, Math.round(totalChapters / arcCount));
      const resolved = resolvePlannerPrompts(plannerPrompts);
      const pacingNote = buildPacingInstruction(resolved.requirePlantedClues, resolved.pacingIntensity);

      const schema = {
        type: "object",
        properties: {
          seasonSummary: { type: "string" },
          arcs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                arcNumber: { type: "integer" },
                name: { type: "string" },
                chapterStart: { type: "integer" },
                chapterEnd: { type: "integer" },
                scientificOrWorldRule: { type: "string" },
                majorEvents: { type: "array", items: { type: "string" } },
                transitionFromPrev: { type: "string" },
                transitionToNext: { type: "string" },
                climaxAndHook: { type: "string" },
              },
              required: [
                "id",
                "arcNumber",
                "name",
                "chapterStart",
                "chapterEnd",
                "scientificOrWorldRule",
                "majorEvents",
                "transitionFromPrev",
                "transitionToNext",
                "climaxAndHook",
              ],
            },
          },
        },
        required: ["seasonSummary", "arcs"],
      };

      const systemPrompt = `${resolved.arcsPrompt}

توجيهات الإيقاع والتمهيد:
${pacingNote}

مرساة الاكتشاف الإلزامية (يجب أن تُبنى الأقواس حولها صراحةً):
- هدف البطل ونقطة ضعفه: ${String(discovery?.protagonistGoalAndFlaw || "").trim() || "استنتجه من الفكرة والملخص بوضوح"}
- القانون المميز أو سمة العالم: ${String(discovery?.worldTwist || "").trim() || "استنتجه من الفكرة والملخص بوضوح"}

المطلوب الرقمي الدقيق:
- إجمالي فصول الموسم الأول: ${totalChapters} فصلاً.
- عدد الأقواس المطلوب: ${arcCount} قوساً بالضبط (~${chaptersPerArc} فصول لكل قوس، دون فجوات أو تداخل في الأرقام).
- التزم بالنوع الفعلي (${discovery.primaryGenre || "حسب المعطيات"}) ونبرته (${discovery.tone || "متزنة"}).`;

      try {
        const result = await Promise.race([
          runStructuredProvider<{
            seasonSummary: string;
            arcs: Array<{
              id: string;
              arcNumber: number;
              name: string;
              chapterStart: number;
              chapterEnd: number;
              scientificOrWorldRule: string;
              majorEvents: string[];
              transitionFromPrev: string;
              transitionToNext: string;
              climaxAndHook: string;
            }>;
          }>(
            resolveProviderId(providerId),
            systemPrompt,
            `عنوان العمل: ${String(title || "بدون عنوان")}\nالمعطيات والتأسيس:\n${JSON.stringify({ discovery, synopsis, outline, storyRuleFocus, totalChapters, arcCount }, null, 2)}${formatRagBlock(ragSnippets)}${formatGuardrailsBlock(guardrails)}`,
            schema,
            "stage-2-arcs-v1.0",
            runId ? String(runId) : undefined,
            "low",
            typeof modelOverride === "string" ? modelOverride : undefined,
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("STAGE_ARCS_TIMEOUT")), 60000),
          ),
        ]);

        const formattedArcs = (result.data?.arcs || []).map((a, idx) => {
          const start = Number(a.chapterStart) || idx * chaptersPerArc + 1;
          const end = Number(a.chapterEnd) || Math.min(totalChapters, start + chaptersPerArc - 1);
          return {
            id: a.id || `arc-${idx + 1}-${Date.now().toString(36)}`,
            arcNumber: a.arcNumber || idx + 1,
            seasonNumber: 1,
            name: a.name,
            chapterRange: [start, Math.max(start, end)] as [number, number],
            scientificOrWorldRule: a.scientificOrWorldRule,
            majorEvents: Array.isArray(a.majorEvents) ? a.majorEvents : [],
            transitionFromPrev: a.transitionFromPrev || "",
            transitionToNext: a.transitionToNext || "",
            climaxAndHook: a.climaxAndHook || "",
            locked: true,
            chapters: [],
          };
        });

        if (formattedArcs.length === 0) {
          return res.status(502).json({
            error: "أعاد النموذج قائمة أقواس فارغة. أعد المحاولة أو عدّل برومبت الأقواس.",
            code: "EMPTY_ARCS_RESPONSE",
          });
        }

        return res.json({
          ...result,
          stage: "arcs",
          usedFallback: false,
          data: {
            seasonSummary: result.data?.seasonSummary || `هيكلة الموسم الأول (${totalChapters} فصلاً)`,
            totalChapters,
            arcs: formattedArcs,
          },
        });
      } catch (providerErr) {
        const reasonMsg = providerErr instanceof Error ? providerErr.message : String(providerErr || "");
        if (reasonMsg.includes("TIMEOUT")) {
          return res.status(504).json({
            error: "انتهت مهلة المرحلة الثانية (هيكلة الأقواس) بعد 60 ثانية. أعد المحاولة الآن.",
            code: "STAGE_ARCS_TIMEOUT",
          });
        }
        return sendProviderError(res, providerErr);
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/plan-stage-arc-chapters", async (req: Request, res: Response) => {
    try {
      const {
        title,
        discovery,
        synopsis,
        outline,
        arc,
        previousArcSummary,
        nextArcSummary,
        plannerPrompts,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      } = req.body ?? {};

      if (!arc || typeof arc !== "object" || !Array.isArray(arc.chapterRange) || arc.chapterRange.length < 2) {
        return res.status(400).json({ error: "بيانات القوس ونطاق الفصول مطلوبة لتفصيل الفصول." });
      }

      const startCh = Math.max(1, Number(arc.chapterRange[0]) || 1);
      const endCh = Math.max(startCh, Math.min(startCh + 24, Number(arc.chapterRange[1]) || startCh + 9));
      const expectedCount = endCh - startCh + 1;
      const resolved = resolvePlannerPrompts(plannerPrompts);
      const pacingNote = buildPacingInstruction(resolved.requirePlantedClues, resolved.pacingIntensity);

      const schema = {
        type: "object",
        properties: {
          chapters: {
            type: "array",
            items: {
              type: "object",
              properties: {
                chapterNumber: { type: "integer" },
                title: { type: "string" },
                plotBeat: { type: "string" },
                worldRuleApplied: { type: "string" },
                transitionIn: { type: "string" },
                transitionOut: { type: "string" },
              },
              required: ["chapterNumber", "title", "plotBeat", "worldRuleApplied", "transitionIn", "transitionOut"],
            },
          },
        },
        required: ["chapters"],
      };

      const systemPrompt = `${resolved.arcChaptersPrompt}

توجيهات الإيقاع والتمهيد:
${pacingNote}

مرساة الاكتشاف الإلزامية (اجعل كل فصل يختبرها أو يصطدم بها عملياً):
- هدف البطل ونقطة ضعفه: ${String(discovery?.protagonistGoalAndFlaw || "").trim() || "استنتجه من الملخص والأحداث"}
- القانون المميز أو سمة العالم: ${String(discovery?.worldTwist || "").trim() || String(arc.scientificOrWorldRule || "").trim() || "استنتجه من الملخص والأقواس"}

النطاق الإلزامي لهذا القوس فقط:
- عنوان القوس: ${arc.name || `القوس ${arc.arcNumber || 1}`}
- اكتب بالضبط ${expectedCount} فصلاً مرقماً من الفصل ${startCh} حتى الفصل ${endCh} بالترتيب دون تجاوز أو حذف.`;

      try {
        const result = await Promise.race([
          runStructuredProvider<{
            chapters: Array<{
              chapterNumber: number;
              title: string;
              plotBeat: string;
              worldRuleApplied: string;
              transitionIn: string;
              transitionOut: string;
            }>;
          }>(
            resolveProviderId(providerId),
            systemPrompt,
            `عنوان العمل: ${String(title || "بدون عنوان")}\nسياق القصة والقوس:\n${JSON.stringify({
              discovery,
              synopsis,
              outline,
              targetArc: {
                arcNumber: arc.arcNumber,
                name: arc.name,
                chapterRange: [startCh, endCh],
                scientificOrWorldRule: arc.scientificOrWorldRule,
                majorEvents: arc.majorEvents,
                transitionFromPrev: arc.transitionFromPrev,
                transitionToNext: arc.transitionToNext,
                climaxAndHook: arc.climaxAndHook,
              },
              previousArcSummary: previousArcSummary || null,
              nextArcSummary: nextArcSummary || null,
            }, null, 2)}${formatRagBlock(ragSnippets)}${formatGuardrailsBlock(guardrails)}`,
            schema,
            "stage-3-arc-chapters-v1.0",
            runId ? String(runId) : undefined,
            "low",
            typeof modelOverride === "string" ? modelOverride : undefined,
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("STAGE_CHAPTERS_TIMEOUT")), 60000),
          ),
        ]);

        const rawChapters = Array.isArray(result.data?.chapters) ? result.data.chapters : [];
        if (rawChapters.length === 0) {
          return res.status(502).json({
            error: `أعاد النموذج قائمة فصول فارغة للقوس «${arc.name || startCh + "-" + endCh}». أعد المحاولة الآن.`,
            code: "EMPTY_CHAPTERS_RESPONSE",
          });
        }

        const formattedChapters = rawChapters.map((ch, idx) => ({
          id: `chbeat-${arc.id || arc.arcNumber || 1}-${ch.chapterNumber || startCh + idx}`,
          chapterNumber: Number(ch.chapterNumber) || startCh + idx,
          title: String(ch.title || "").trim(),
          plotBeat: String(ch.plotBeat || "").trim(),
          worldRuleApplied: String(ch.worldRuleApplied || arc.scientificOrWorldRule || "").trim(),
          transitionIn: String(ch.transitionIn || "").trim(),
          transitionOut: String(ch.transitionOut || "").trim(),
          locked: true,
          editedLocally: false,
        }));

        return res.json({
          ...result,
          stage: "arc-chapters",
          arcId: arc.id,
          usedFallback: false,
          data: {
            arcId: arc.id,
            chapters: formattedChapters,
          },
        });
      } catch (providerErr) {
        const reasonMsg = providerErr instanceof Error ? providerErr.message : String(providerErr || "");
        if (reasonMsg.includes("TIMEOUT")) {
          return res.status(504).json({
            error: `انتهت مهلة تفصيل فصول «${arc.name || "القوس"}» بعد 60 ثانية. أعد المحاولة لهذا القوس.`,
            code: "STAGE_CHAPTERS_TIMEOUT",
          });
        }
        return sendProviderError(res, providerErr);
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/autofill-discovery-core", async (req: Request, res: Response) => {
    try {
      const {
        title,
        discovery,
        synopsis,
        outline,
        seasonArcs,
        characters,
        overwriteDiscovery,
        providerId,
        modelOverride,
        runId,
        guardrails,
      } = req.body ?? {};

      if (!discovery || typeof discovery !== "object") {
        return res.status(400).json({ error: "معطيات الفكرة مطلوبة لتعبئة هدف البطل وقانون العالم." });
      }

      const existingGoal = String(discovery.protagonistGoalAndFlaw || "").trim();
      const existingTwist = String(discovery.worldTwist || "").trim();
      const shouldOverwrite = Boolean(overwriteDiscovery);

      const schema = {
        type: "object",
        properties: {
          protagonistGoalAndFlaw: { type: "string" },
          worldTwist: { type: "string" },
          rationale: { type: "string" },
        },
        required: ["protagonistGoalAndFlaw", "worldTwist", "rationale"],
      };

      const arcBriefs = Array.isArray(seasonArcs)
        ? seasonArcs.slice(0, 5).map((a: { arcNumber?: number; name?: string; scientificOrWorldRule?: string; majorEvents?: string[] }) => ({
            arcNumber: a?.arcNumber,
            name: a?.name,
            rule: a?.scientificOrWorldRule,
            events: Array.isArray(a?.majorEvents) ? a.majorEvents.slice(0, 3) : [],
          }))
        : [];

      const charBriefs = Array.isArray(characters)
        ? characters.slice(0, 6).map((c: { canonicalName?: string; role?: string }) => ({
            name: c?.canonicalName,
            role: c?.role,
          }))
        : [];

      const result = await Promise.race([
        runStructuredProvider<{
          protagonistGoalAndFlaw: string;
          worldTwist: string;
          rationale: string;
        }>(
          resolveProviderId(providerId),
          `أنت محلل حبكة ومطوّر قصص مانهوا محترف. مهمتك تعبئة حقلي التأسيس الجوهريين بدقة وإيجاز عملي يصلح للتوجيه المباشر في كتابة الفصول واللوحات:
1. protagonistGoalAndFlaw: جملة أو جملتان ملموستان تحدّدان (ماذا يريد البطل تحديداً) + (العيب النفسي أو العائق الداخلي/العملي الذي يصنع الصراع الحقيقي). استخدم اسم البطل الحقيقي إن وُجد في الشخصيات أو الملخص.
2. worldTwist: جملة أو جملتان ملموستان تحدّدان القانون المميز أو القاعدة المركزية أو سمة العالم التي تحكم الصراع واللغز (متسقة تماماً مع النوع الفعلي والملخص والأقواس الحالية دون فرض خيال علمي أو سحر غير موجود).
3. ممنوع ترك أي من الحقلين فارغاً أو كتابة عبارات عامة باهتة.
${shouldOverwrite ? "أعد صياغة وتطوير الحقلين بوضوح أقوى مع احترام جوهر القصة والأقواس." : `${existingGoal ? "حافظ على protagonistGoalAndFlaw الحالي كما هو." : "املأ protagonistGoalAndFlaw بدقة."} ${existingTwist ? "حافظ على worldTwist الحالي كما هو." : "املأ worldTwist بدقة."}`}`,
          `عنوان العمل: ${String(title || "بدون عنوان")}\nمعطيات المشروع:\n${JSON.stringify({ discovery, synopsis, outline: Array.isArray(outline) ? outline.slice(0, 7) : [], arcsSummary: arcBriefs, characters: charBriefs }, null, 2)}${formatGuardrailsBlock(guardrails)}`,
          schema,
          "autofill-discovery-core-v1.0",
          runId ? String(runId) : undefined,
          "low",
          typeof modelOverride === "string" ? modelOverride : undefined,
        ),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("DISCOVERY_AUTOFILL_TIMEOUT")), 45000),
        ),
      ]);

      return res.json({
        ...result,
        data: {
          protagonistGoalAndFlaw:
            !shouldOverwrite && existingGoal
              ? existingGoal
              : String(result.data?.protagonistGoalAndFlaw || existingGoal || "").trim(),
          worldTwist:
            !shouldOverwrite && existingTwist
              ? existingTwist
              : String(result.data?.worldTwist || existingTwist || "").trim(),
          rationale: String(result.data?.rationale || "").trim(),
        },
      });
    } catch (err) {
      const reasonMsg = err instanceof Error ? err.message : String(err || "");
      if (reasonMsg.includes("TIMEOUT")) {
        return res.status(504).json({
          error: "انتهت مهلة تعبئة هدف البطل وقانون العالم. أعد المحاولة الآن.",
          code: "DISCOVERY_AUTOFILL_TIMEOUT",
        });
      }
      return sendProviderError(res, err);
    }
  });

  app.post("/api/studio/plan-idea-and-seasons", async (req: Request, res: Response) => {
    try {
      const {
        title,
        discovery,
        requestedSeasons,
        requestedSeason1Chapters,
        storyRuleFocus,
        plannerPrompts,
        overwriteDiscovery,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
        guardrails,
      } = req.body ?? {};

      if (!discovery || typeof discovery !== "object") {
        return res.status(400).json({ error: "معطيات الفكرة والنوع مطلوبة." });
      }

      const baselineMarket = recommendMarketSizing(discovery, guardrails, {
        requestedSeasons: requestedSeasons ? Number(requestedSeasons) : undefined,
        requestedSeason1Chapters: requestedSeason1Chapters ? Number(requestedSeason1Chapters) : undefined,
      });
      const resolved = resolvePlannerPrompts(plannerPrompts);
      const pacingNote = buildPacingInstruction(resolved.requirePlantedClues, resolved.pacingIntensity);

      const targetChapters = baselineMarket.season1Chapters;
      const targetSeasons = baselineMarket.recommendedSeasons;
      const targetArcCount = baselineMarket.arcCount;
      const chaptersPerArc = Math.max(5, Math.round(targetChapters / targetArcCount));

      const schema = {
        type: "object",
        properties: {
          suggestedTitle: { type: "string" },
          protagonistGoalAndFlaw: { type: "string" },
          worldTwist: { type: "string" },
          logline: { type: "string" },
          premise: { type: "string" },
          dramaticPromise: { type: "string" },
          emotionalCore: { type: "string" },
          distinctivePoints: { type: "array", items: { type: "string" } },
          openQuestions: { type: "array", items: { type: "string" } },
          endingNote: { type: "string" },
          outline: {
            type: "array",
            items: {
              type: "object",
              properties: {
                stageLabel: { type: "string" },
                summary: { type: "string" },
                turningPoint: { type: "string" },
              },
              required: ["stageLabel", "summary", "turningPoint"],
            },
          },
          audienceCalculation: {
            type: "object",
            properties: {
              recommendedSeasons: { type: "integer" },
              season1Chapters: { type: "integer" },
              chaptersPerArc: { type: "integer" },
              readerRetentionReason: { type: "string" },
              genreAppealFactors: { type: "array", items: { type: "string" } },
              seasonsRoadmap: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    seasonNumber: { type: "integer" },
                    title: { type: "string" },
                    chapterCount: { type: "integer" },
                    focusSummary: { type: "string" },
                  },
                  required: ["seasonNumber", "title", "chapterCount", "focusSummary"],
                },
              },
            },
            required: ["recommendedSeasons", "season1Chapters", "chaptersPerArc", "readerRetentionReason", "genreAppealFactors", "seasonsRoadmap"],
          },
          arcs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                arcNumber: { type: "integer" },
                name: { type: "string" },
                chapterStart: { type: "integer" },
                chapterEnd: { type: "integer" },
                scientificOrWorldRule: { type: "string" },
                majorEvents: { type: "array", items: { type: "string" } },
                transitionFromPrev: { type: "string" },
                transitionToNext: { type: "string" },
                climaxAndHook: { type: "string" },
                chapters: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      chapterNumber: { type: "integer" },
                      title: { type: "string" },
                      plotBeat: { type: "string" },
                      worldRuleApplied: { type: "string" },
                      transitionIn: { type: "string" },
                      transitionOut: { type: "string" },
                    },
                    required: ["chapterNumber", "title", "plotBeat", "transitionIn", "transitionOut"],
                  },
                },
              },
              required: [
                "id",
                "arcNumber",
                "name",
                "chapterStart",
                "chapterEnd",
                "scientificOrWorldRule",
                "majorEvents",
                "transitionFromPrev",
                "transitionToNext",
                "climaxAndHook",
              ],
            },
          },
          styleProfile: {
            type: "object",
            properties: {
              name: { type: "string" },
              version: { type: "string" },
              lineworkAndTone: { type: "string" },
              colorPaletteDesc: { type: "string" },
              negativeGlobal: { type: "string" },
            },
            required: ["name", "version", "lineworkAndTone", "colorPaletteDesc", "negativeGlobal"],
          },
        },
        required: [
          "suggestedTitle",
          "protagonistGoalAndFlaw",
          "worldTwist",
          "logline",
          "premise",
          "dramaticPromise",
          "emotionalCore",
          "distinctivePoints",
          "openQuestions",
          "endingNote",
          "outline",
          "audienceCalculation",
          "arcs",
          "styleProfile",
        ],
      };

      try {
        const result = await Promise.race([
          runStructuredProvider<{
            suggestedTitle: string;
            protagonistGoalAndFlaw: string;
            worldTwist: string;
            logline: string;
            premise: string;
            dramaticPromise: string;
            emotionalCore: string;
            distinctivePoints: string[];
            openQuestions: string[];
            endingNote: string;
            outline: { stageLabel: string; summary: string; turningPoint: string }[];
            audienceCalculation: {
              recommendedSeasons: number;
              season1Chapters: number;
              chaptersPerArc: number;
              readerRetentionReason: string;
              genreAppealFactors: string[];
              seasonsRoadmap: { seasonNumber: number; title: string; chapterCount: number; focusSummary: string }[];
            };
            arcs: Array<{
              id: string;
              arcNumber: number;
              name: string;
              chapterStart: number;
              chapterEnd: number;
              scientificOrWorldRule: string;
              majorEvents: string[];
              transitionFromPrev: string;
              transitionToNext: string;
              climaxAndHook: string;
              chapters?: Array<{
                chapterNumber: number;
                title: string;
                plotBeat: string;
                worldRuleApplied?: string;
                transitionIn: string;
                transitionOut: string;
              }>;
            }>;
            styleProfile: {
              name: string;
              version: string;
              lineworkAndTone: string;
              colorPaletteDesc: string;
              negativeGlobal: string;
            };
          }>(
            resolveProviderId(providerId),
            `أنت مخطط مواسم ومحلل جمهور مانهوا وويب تون محترف. تقوم بمهمة شاملة في خطوة واحدة:
${resolved.foundationPrompt}
توجيهات الإيقاع والتمهيد:
${pacingNote}
1. التزم تماماً بالنوع الفعلي للقصة (${discovery.primaryGenre || "حسب المعطيات"}) ونبرتها (${discovery.tone || "متزنة"}) وجميع الضوابط والمحظورات. لا تفرض الفيزياء أو الكيمياء إطلاقاً ما لم تكن القصة خيالاً علمياً!
2. املأ حقلي الاكتشاف الجوهريين بدقة وارتباط مباشر بالقصة والشخصيات (ممنوع ترك أي منهما فارغاً):
   - protagonistGoalAndFlaw: حدّد هدف البطل الملموس وما يطارده، مع نقطة ضعفه أو عيبه النفسي/العملي الذي يصنع الصراع الدرامي. ${overwriteDiscovery ? "أعد صياغتهما وتطويرهما بوضوح أقوى دون نقض جوهر الفكرة." : "إذا كان الكاتب قد كتب قيمة مسبقاً فحافظ عليها وطوّرها دون نقضها."}
   - worldTwist: حدّد القانون المميز أو القاعدة المركزية أو سمة العالم التي تحكم الصراع واللغز. ${overwriteDiscovery ? "أعد صياغته وتطويره بوضوح أقوى دون نقض جوهر الفكرة." : "إذا كان الكاتب قد كتب قيمة مسبقاً فحافظ عليها وطوّرها دون نقضها."}
3. احسب التخطيط الأنسب لجذب القرّاء واستمرارهم:
   - التقدير القياسي المقترح: ${targetSeasons} مواسم، الموسم الأول ${targetChapters} فصلاً مقسماً إلى ${targetArcCount} أقواس (~${chaptersPerArc} فصول لكل قوس).
   - اشرح في readerRetentionReason لماذا يحب الجمهور هذا الإيقاع في هذا النوع، واذكر 3 عوامل جذب واضحة في genreAppealFactors.
4. ابنِ synopsis كامل + 7 مراحل في outline متطابقة تماماً مع الأحداث والشخصيات.
5. قسّم الموسم الأول بالكامل إلى ${targetArcCount} أقواس متسلسلة (مثلاً فصول 1-${chaptersPerArc}...) مبنية على protagonistGoalAndFlaw و worldTwist مع:
   - scientificOrWorldRule: القوانين أو القواعد الدرامية/العالمية الخاصة بهذا القوس والمناسبة لنوع العمل.
   - majorEvents: 4-5 أحداث ملموسة تشرك الشخصيات الرئيسية والثانوية.
   - transitionFromPrev و transitionToNext: جسور انتقال دقيقة تحافظ على ترابط السرد.
   - بالنسبة للقوس الأول (فصول 1-${chaptersPerArc})، اكتب تفصيل كل فصل باختصار مركز في مصفوفة chapters (رقم الفصل، عنوان جذاب، حبكة الفصل، القاعدة السارية، الانتقال من الفصل السابق، الجسر إلى الفصل التالي).
6. صمّم وابتكر بصمة أسلوب بصري (styleProfile) مخصصة ودقيقة تماماً لطبيعة القصة والنوع الفعلي (${discovery.primaryGenre || "مانهوا"}): تتضمن اسماً معبراً للأسلوب، وإصداراً، وخصائص خطوط والتحبير (lineworkAndTone)، ووصف لوحة الألوان (colorPaletteDesc)، ومحظورات بصرية صارمة (negativeGlobal) لتكون مقفلة ومناسبة لتوليد اللوحات.`,
            `عنوان العمل: ${String(title || "بدون عنوان")}\nمعطيات الفكرة:\n${JSON.stringify({ discovery, storyRuleFocus, baselineMarket }, null, 2)}${formatRagBlock(ragSnippets)}${formatGuardrailsBlock(guardrails)}`,
            schema,
            "unified-idea-season-planner-v2.1-discovery-enforced",
            runId ? String(runId) : undefined,
            "low",
            typeof modelOverride === "string" ? modelOverride : undefined,
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("PLANNER_TIMEOUT_90S")), 90000),
          ),
        ]);

        const rawArcs = (result.data?.arcs || []).map((a, idx) => {
          const start = Number(a.chapterStart) || idx * chaptersPerArc + 1;
          const end = Number(a.chapterEnd) || Math.min(targetChapters, start + chaptersPerArc - 1);
          return {
            id: a.id || `arc-${idx + 1}-${Date.now().toString(36)}`,
            arcNumber: a.arcNumber || idx + 1,
            seasonNumber: 1,
            name: a.name,
            chapterRange: [start, Math.max(start, end)] as [number, number],
            scientificOrWorldRule: a.scientificOrWorldRule,
            majorEvents: a.majorEvents || [],
            transitionFromPrev: a.transitionFromPrev,
            transitionToNext: a.transitionToNext,
            climaxAndHook: a.climaxAndHook,
            locked: true,
            chapters: Array.isArray(a.chapters)
              ? a.chapters.map((ch) => ({
                  id: `chbeat-${idx + 1}-${ch.chapterNumber}`,
                  chapterNumber: ch.chapterNumber,
                  title: ch.title,
                  plotBeat: ch.plotBeat,
                  worldRuleApplied: ch.worldRuleApplied || a.scientificOrWorldRule,
                  transitionIn: ch.transitionIn,
                  transitionOut: ch.transitionOut,
                  locked: true,
                  editedLocally: false,
                }))
              : undefined,
          };
        });

        const enrichedArcs = ensureArcsHaveChapterBeats(rawArcs, discovery.primaryGenre);
        const calc = result.data?.audienceCalculation;
        const marketPlan = {
          ...baselineMarket,
          recommendedSeasons: calc?.recommendedSeasons || baselineMarket.recommendedSeasons,
          season1Chapters: calc?.season1Chapters || baselineMarket.season1Chapters,
          chaptersPerArc: calc?.chaptersPerArc || baselineMarket.chaptersPerArc,
          arcCount: enrichedArcs.length || baselineMarket.arcCount,
          readerRetentionReason: calc?.readerRetentionReason || baselineMarket.readerRetentionReason,
          genreAppealFactors:
            Array.isArray(calc?.genreAppealFactors) && calc.genreAppealFactors.length > 0
              ? calc.genreAppealFactors
              : baselineMarket.genreAppealFactors,
          seasonsRoadmap:
            Array.isArray(calc?.seasonsRoadmap) && calc.seasonsRoadmap.length > 0
              ? calc.seasonsRoadmap
              : baselineMarket.seasonsRoadmap,
          updatedAt: new Date().toISOString().slice(0, 10),
        };

        return res.json({
          ...result,
          usedFallback: false,
          data: {
            suggestedTitle: result.data?.suggestedTitle || title,
            protagonistGoalAndFlaw: String(result.data?.protagonistGoalAndFlaw || "").trim(),
            worldTwist: String(result.data?.worldTwist || "").trim(),
            logline: result.data?.logline,
            premise: result.data?.premise,
            dramaticPromise: result.data?.dramaticPromise,
            emotionalCore: result.data?.emotionalCore,
            distinctivePoints: result.data?.distinctivePoints || [],
            openQuestions: result.data?.openQuestions || [],
            endingNote: result.data?.endingNote || "",
            outline: result.data?.outline || [],
            marketPlan,
            arcs: enrichedArcs,
            styleProfile: result.data?.styleProfile || null,
          },
        });
      } catch (providerErr) {
        const reasonMsg = providerErr instanceof Error ? providerErr.message : String(providerErr || "خطأ غير معروف");
        if (reasonMsg.includes("TIMEOUT")) {
          return res.status(504).json({
            error: "انتهت مهلة توليد الخطة الموحدة بعد 90 ثانية. يُنصح باستخدام التوليد على مراحل أو إعادة المحاولة.",
            code: "PLANNER_TIMEOUT_90S",
          });
        }
        return sendProviderError(res, providerErr);
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/reconcile-transition-bridge", async (req: Request, res: Response) => {
    try {
      const {
        editedKind,
        editedItem,
        nextAnchoredItem,
        projectTitle,
        genre,
        guardrails,
        providerId,
        modelOverride,
      } = req.body ?? {};

      if (!editedItem || !nextAnchoredItem) {
        return res.status(400).json({ error: "العنصر المعدل والعنصر اللاحق المحمي مطلوبان لبناء جسر الانتقال." });
      }

      const schema = {
        type: "object",
        properties: {
          editedTransitionOut: { type: "string" },
          nextTransitionIn: { type: "string" },
        },
        required: ["editedTransitionOut", "nextTransitionIn"],
      };

      try {
        const result = await runStructuredProvider<{
          editedTransitionOut: string;
          nextTransitionIn: string;
        }>(
          resolveProviderId(providerId),
          `أنت محرر استمرارية قصصية. قام الكاتب بتعديل جزء في القصة ويريد الحفاظ على حبكة الفصول/الأقواس اللاحقة كما هي تماماً دون تغيير أو كسر!
مهمتك الوحيدة: كتابة جملتين قصيرتين (editedTransitionOut و nextTransitionIn) تصنعان جسر انتقال منطقي وسلس من التعديل الجديد إلى بداية العنصر اللاحق المحمي كما هو.`,
          JSON.stringify({
            projectTitle,
            genre,
            editedKind,
            editedItem,
            protectedNextItem: nextAnchoredItem,
          }) + formatGuardrailsBlock(guardrails),
          schema,
          "bridge-reconcile-v1.0",
          undefined,
          "low",
          typeof modelOverride === "string" ? modelOverride : undefined,
        );

        return res.json(result);
      } catch {
        return res.json({
          provider: "local-bridge",
          model: "isolated-bridge",
          durationMs: 12,
          data: {
            editedTransitionOut: `جسر تسليم محدّث: يختم أحداث التعديل الجديد ويدفع الموقف منطقياً نحو «${nextAnchoredItem.title || nextAnchoredItem.name || "المرحلة التالية"}» دون المساس بحبكتها.`,
            nextTransitionIn: `يمتص نتيجة التعديل السابق بسلاسة ويبدأ مباشرة في مسار «${nextAnchoredItem.title || nextAnchoredItem.name || "الخطة المحفوظة"}» المحمي.`,
          },
        });
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/generate-chapter-plan", async (req: Request, res: Response) => {
    try {
      const {
        projectTitle,
        chapterNumber,
        chapterTitle,
        goalHint,
        prevRecap,
        canonFacts,
        characters,
        environments,
        avoids,
        targetPanelCount,
        arcContext,
        providerId,
        modelOverride,
        runId,
        ragSnippets,
      } = req.body ?? {};
      const parsedChNum = Number(chapterNumber);
      if (!chapterTitle || chapterNumber === undefined || chapterNumber === null || !Number.isFinite(parsedChNum) || parsedChNum < 0) {
        return res.status(400).json({ error: "رقم الفصل وعنوانه مطلوبان." });
      }
      const safeChNum = Math.floor(parsedChNum);
      const isPrologueReq = safeChNum === 0;
      const clampedTargetPanels = isPrologueReq
        ? Math.min(12, Math.max(8, Number(targetPanelCount) || 10))
        : Math.min(23, Math.max(8, Number(targetPanelCount) || 13));
      const idealSceneCount = isPrologueReq
        ? "3 مشاهد قصيرة ومكثّفة"
        : clampedTargetPanels <= 13
          ? "2 إلى 3 مشاهد مركزة"
          : clampedTargetPanels <= 17
            ? "3 إلى 4 مشاهد"
            : "4 إلى 6 مشاهد";
      const typedArc = arcContext as ArcChapterBlueprintContext | undefined;
      const prologuePlanDirective = isPrologueReq
        ? buildProloguePromptDirective({
            projectTitle: typeof projectTitle === "string" ? projectTitle : undefined,
            genre: typedArc?.genre || "",
            tone: typedArc?.tone || "",
            synopsis: typedArc?.logline || "",
            targetPanelCount: clampedTargetPanels,
            ch1Title: typedArc?.nextChapterBeatTitle?.replace(/\s*\(ممنوع.*\)\s*$/, ""),
          })
        : "";

      const schema = {
        type: "object",
        properties: {
          objective: { type: "string" },
          arcFunction: { type: "string" },
          closingHook: { type: "string" },
          allowedReveals: { type: "array", items: { type: "string" } },
          continuityRequirements: { type: "array", items: { type: "string" } },
          scenes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                locationName: { type: "string" },
                timeOfDay: { type: "string" },
                clockTime: { type: "string" },
                entryTransition: { type: "string" },
                requiredProps: { type: "array", items: { type: "string" } },
                causalLink: { type: "string" },
                charactersInScene: { type: "array", items: { type: "string" } },
                mentionedOffscreenCharacters: { type: "array", items: { type: "string" } },
                conflict: { type: "string" },
                outcomeShift: { type: "string" },
                panelBudget: { type: "integer" },
              },
              required: [
                "title",
                "locationName",
                "timeOfDay",
                "clockTime",
                "entryTransition",
                "requiredProps",
                "causalLink",
                "charactersInScene",
                "conflict",
                "outcomeShift",
                "panelBudget",
              ],
            },
          },
        },
        required: ["objective", "arcFunction", "closingHook", "allowedReveals", "continuityRequirements", "scenes"],
      };

      const coreDiscoveryAnchors = [
        typedArc?.protagonistGoalAndFlaw?.trim()
          ? `- هدف البطل ونقطة ضعفه (اجعل الصراع وقرارات المشاهد تختبرهما فعلياً): ${typedArc.protagonistGoalAndFlaw.trim()}`
          : "",
        typedArc?.worldTwist?.trim()
          ? `- القانون المميز أو سمة العالم الحاكمة للصراع: ${typedArc.worldTwist.trim()}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

      const arcDirectiveBlock = typedArc?.chapterBeat
        ? `
الالتزام الصارم بقوس القصة والمخطط العام (إلزامي دون تحريف الحبكة):
- القوس الفعلي: «${typedArc.arcName}» (${typedArc.arcRangeLabel || "الموسم الأول"}).
- قانون القوس الحاكم: ${typedArc.scientificOrWorldRule || typedArc.worldTwist || "الالتزام التام بقواعد العالم ومنع الخوارق غير المقررة"}.
${coreDiscoveryAnchors ? `${coreDiscoveryAnchors}\n` : ""}- نبضة الفصل ${chapterNumber} الرسمية من المخطط العام («${typedArc.chapterBeat.title}»):
  * الحدث الأساسي الملزم: ${typedArc.chapterBeat.plotBeat}
  * جسر الدخول من الفصل السابق (transitionIn): ${typedArc.chapterBeat.transitionIn || "افتتاحية منضبطة حسب المخطط"}
  * جسر الخروج نحو الفصل التالي (transitionOut): ${typedArc.chapterBeat.transitionOut || "خاتمة معلقة مطابقة للمخطط"}
- ${typedArc.nextChapterBeatTitle ? `حدود الكشف: ممنوع حرق أحداث الفصل التالي «${typedArc.nextChapterBeatTitle}» أو إنهاء اللغز مبكرًا.` : "التزم بنطاق هذا الفصل فقط دون استباق النهاية."}
- ${typedArc.expectedPropsFromBeat?.length ? `أغراض مرئية إلزامية مستخلصة من نبضة الفصل (يجب تضمينها في requiredProps والمشاهد): ${typedArc.expectedPropsFromBeat.join("، ")}.` : ""}`
        : `التزم التزامًا صارمًا بـ canonFacts وقانون العالم والاتساق الدرامي في arcContext إن وُجد.${coreDiscoveryAnchors ? `\n${coreDiscoveryAnchors}` : ""}`;

      const result = await runStructuredProvider<{
        objective?: string;
        arcFunction?: string;
        closingHook?: string;
        allowedReveals?: string[];
        continuityRequirements?: string[];
        scenes?: Array<{
          id?: string;
          title: string;
          locationName: string;
          timeOfDay: string;
          clockTime?: string;
          entryTransition?: string;
          requiredProps?: unknown;
          causalLink?: string;
          charactersInScene?: string[];
          conflict: string;
          outcomeShift: string;
          panelBudget?: number;
        }>;
      }>(
        resolveProviderId(providerId),
        `أنت مخطط فصول مانهوا وويب تون محترف (كاتب + مخرج) ومحرّر استمرارية صارم. صمّم خطة الفصل ${safeChNum} لتُرسَم بالضبط في ${clampedTargetPanels} لوحة كاملة دون بتر أو حشو (${idealSceneCount} متسلسلة من الافتتاح إلى الخاتمة المعلقة):
${prologuePlanDirective}
${arcDirectiveBlock}
قواعد التسلسل الزمني والسببية المرئية والخطاف الدرامي (ملزمة في كل مشهد):
1. افتتح الفصل بـ **Cold Open صادم من 3 نبضات** في أول 3 لوحات (تهديد مباشر أو خلل مادي أو انعكاس مثير للتوتر — ممنوع الشرح البطيء أو الاستيقاظ الممل).
2. **التوقيت الساعي الدقيق (clockTime)**: ضع لكل مشهد توقيتًا رقميًا متصاعدًا بصيغة HH:MM (مثل 23:52 ثم 23:57 ثم 00:02) يحترم التوقيت السابق ولا يرتد للخلف.
3. **وسيلة الوصول والانتقال الفيزيائي (entryTransition)**: ممنوع انتقال الشخصيات فجأة داخل المكان (لا Teleportation)! اذكر في كل مشهد — خاصة المشهد 1 أو عند تغيّر الموقع — كيف وصلت الشخصية جسديًا إلى الموقع.
4. **الأغراض المرئية الإلزامية (requiredProps)**: اذكر في مصفوفة واضحة كل غرض أو شاشة أو دليل يجب رؤيته في اللوحة حتى لا تسقط أثناء الكتابة والرسم.
5. **الرابط السببي (causalLink) والتصعيد المتصل**: اربط كل مشهد بخطاف مصغّر (micro-cliffhanger) يدفع المشهد التالي فورًا، واختم المشهد الأخير بنهاية معلّقة صادمة.
6. **الفصل الصارم للحضور البصري**: ضع في \`charactersInScene\` الشخصيات الحاضرة **جسديًا داخل المشهد فقط**، وضع أي شخصية يُذكر اسمها عبر رسالة هاتف أو اتصال أو وثيقة أو ذاكرة داخل \`mentionedOffscreenCharacters\` (ولا تضعها في \`charactersInScene\`).
7. **سلامة العربية**: اكتب كل الحقول العربية بلغة فصحى سليمة صرفيًا ونحويًا خالية تمامًا من الأخطاء المطبعية.
8. وزّع لوحات الفصل على المشاهد عبر حقل panelBudget بحيث يكون مجموع panelBudget لجميع المشاهد مساويًا لـ ${clampedTargetPanels} بالضبط، والتزم بأسماء المواقع والشخصيات في الموسوعة وقاعدة القوس الحاكمة.`,
        `${JSON.stringify({ projectTitle, chapterNumber, chapterTitle, targetPanelCount: clampedTargetPanels, goalHint, prevRecap, arcContext: typedArc, canonFacts, characters, environments, avoids }, null, 2)}${req.body?.enableRagForNarrative === true ? formatRagBlock(ragSnippets) : ""}${formatGuardrailsBlock(req.body?.guardrails)}`,
        schema,
        "chapter-plan-v7.0-arc-causal",
        runId ? String(runId) : undefined,
        "medium",
        typeof modelOverride === "string" ? modelOverride : undefined,
        (d) => Boolean(d && Array.isArray(d.scenes) && d.scenes.length > 0),
      );

      const planData = result?.data;
      if (!planData || !Array.isArray(planData.scenes) || planData.scenes.length === 0) {
        return res.status(502).json({
          error: "أرجع مزود الذكاء خطة ناقصة بدون مشاهد. أعد المحاولة أو بدّل النموذج من الإعدادات.",
        });
      }

      planData.scenes = normalizePlanScenesWithCausality(planData.scenes, typedArc);

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });
}
