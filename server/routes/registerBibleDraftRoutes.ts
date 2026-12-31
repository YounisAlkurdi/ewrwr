import type { GoogleGenAI } from "@google/genai";
import type { Express, Request, Response } from "express";
import type { ArcChapterBlueprintContext } from "../../src/lib/arcChapterCausality";
import {
  enrichEnvironmentDetailsLocally,
  recommendEnvironmentExtras,
  recommendEnvironmentSheetMode,
} from "../../src/lib/bibleExtractor";
import {
  formatStructuredBeatsAsProse,
  normalizeStructuredDraftBeats,
} from "../../src/lib/draftBeatNormalizer";
import { resolveNarrativeDirection } from "../../src/lib/narrativeDirector";
import { buildProloguePromptDirective } from "../../src/lib/prologueEngine";
import { toPureEnglishVisualText } from "../../src/lib/promptHygiene";
import {
  buildCanonicalGarmentCardPromptBlock,
  sanitizeAndLockStoryText,
} from "../../src/lib/storyConsistencyGuard";
import type { BackgroundExtras, EnvironmentEntry } from "../../src/types/studio";

export interface BibleDraftRoutesDeps {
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
}

export function registerBibleDraftRoutes(app: Express, deps: BibleDraftRoutesDeps) {
  const {
    geminiModel,
    getAiClient,
    resolveProviderId,
    runStructuredProvider,
    sendProviderError,
    formatRagBlock,
    formatGuardrailsBlock,
  } = deps;

  app.post("/api/studio/extract-landmarks", async (req: Request, res: Response) => {
    try {
      const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const draftText = typeof req.body?.draftText === "string" ? req.body.draftText.slice(0, 6000) : "";
      const existingLocations = Array.isArray(req.body?.existingLocations) ? req.body.existingLocations : [];

      if (scenes.length === 0 && !draftText.trim()) {
        return res.status(400).json({ error: "أضف مشاهد أو مسودة فصل لاستخراج المعالم الجانبية." });
      }

      const ai = getAiClient();
      const schema = {
        type: "object",
        properties: {
          landmarks: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                category: {
                  type: "string",
                  enum: ["side-landmark", "physical-barrier", "vehicle", "prop", "light-source"],
                },
                parentLocationName: { type: "string" },
                sceneNumbers: {
                  type: "array",
                  items: { type: "integer" },
                },
                descriptionAr: { type: "string" },
                englishDesc: { type: "string" },
                plotRoleAr: { type: "string" },
              },
              required: [
                "name",
                "category",
                "parentLocationName",
                "sceneNumbers",
                "descriptionAr",
                "englishDesc",
                "plotRoleAr",
              ],
            },
          },
        },
        required: ["landmarks"],
      };

      const prompt = [
        "You are a senior Korean Manhwa / Webtoon production designer and continuity supervisor.",
        "Read the chapter scenes and draft text below and extract ALL distinct SIDE / TRANSITIONAL / ENVIRONMENTAL landmarks, vehicles, physical barriers, and critical glowing/hero props that are NOT already covered by the main room/location establishing shot.",
        "Pay special attention to exterior transition spaces when characters arrive or depart — e.g. parking lots (موقف سيارات), garages (مرآب/كراج), side streets (شارع فرعي), sidewalks (رصيف), alleys (زقاق), rusted side gates (بوابة صدئة), stairwells/fire escapes (درج/سلم), building entrances (مدخل خارجي), elevators, rooftops, glass partitions, rainy windows, parked cars, glowing phones.",
        "Rules:",
        "- Return 2 to 10 concrete, reusable visual landmarks (no abstract feelings, no dialogue verbs, no character names).",
        "- name and descriptionAr and plotRoleAr must be concise natural Arabic.",
        "- englishDesc must be 100% pure English visual architecture/prop study description with ZERO people, ZERO text, ZERO signs.",
        "- sceneNumbers are 1-based indexes matching the scenes where each landmark appears or connects the plot.",
        `Known parent locations: ${JSON.stringify(existingLocations.slice(0, 20))}`,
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

      const parsed = JSON.parse(interaction.output_text?.trim() || '{"landmarks":[]}') as {
        landmarks?: unknown[];
      };
      return res.json({
        ok: true,
        model: geminiModel,
        landmarks: Array.isArray(parsed.landmarks) ? parsed.landmarks : [],
      });
    } catch (err) {
      return res.status(500).json({
        error: `تعذّر استخراج المعالم الجانبية: ${String((err as Error)?.message || err)}`,
      });
    }
  });

  app.post("/api/studio/describe-prop", async (req: Request, res: Response) => {
    try {
      const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
      const canonicalDescAr =
        typeof req.body?.canonicalDescAr === "string" ? req.body.canonicalDescAr.trim().slice(0, 400) : "";
      if (!name && !canonicalDescAr) {
        return res.status(400).json({ error: "اسم المقتنى أو وصفه مطلوب." });
      }

      const ai = getAiClient();
      const schema = {
        type: "object",
        properties: {
          canonicalDescEn: { type: "string" },
          defaultGrasp: {
            type: "string",
            enum: ["pinch", "palm-cradle", "power-grip", "flat-brace", "paper-edge", "rest"],
          },
        },
        required: ["canonicalDescEn", "defaultGrasp"],
      };

      const prompt = [
        "You are a Korean manhwa prop designer. Convert the Arabic story prop below into a concrete, unambiguous 12-22 word English visual object description for an isolated 2D anime prop sheet.",
        "Rules:",
        "- Describe ONLY the exact physical object (material, shape, color, key detail). NEVER misclassify lamps/lanterns/devices/books as weapons or knives.",
        "- Zero people, zero hands, zero readable text.",
        "- Choose the natural defaultGrasp: lamps/phones/notebooks/cups => 'palm-cradle'; swords/knives/tools/bags => 'power-grip'; coins/keys/rings/pocket-watches => 'pinch'; papers/tickets/maps => 'paper-edge'; table/wall bracing => 'flat-brace'; worn/stationary objects => 'rest'.",
        `Arabic Prop Name: ${name}`,
        canonicalDescAr ? `Arabic Description: ${canonicalDescAr}` : "",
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

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}") as {
        canonicalDescEn?: string;
        defaultGrasp?: string;
      };
      return res.json({
        ok: true,
        canonicalDescEn: typeof parsed.canonicalDescEn === "string" ? parsed.canonicalDescEn.trim() : "",
        defaultGrasp: typeof parsed.defaultGrasp === "string" ? parsed.defaultGrasp : undefined,
      });
    } catch (err) {
      return res.status(500).json({
        error: `تعذّر ترجمة وصف المقتنى: ${String((err as Error)?.message || err)}`,
      });
    }
  });

  app.post("/api/studio/draft-chapter", async (req: Request, res: Response) => {
    try {
      const { projectTitle, chapterNumber, chapterTitle, plan, planApproved, arcContext, prevRecap, canonFacts, characters, outfits, environments, avoids, tone, discovery, synopsis, narrativeToneMode, targetPanelCount, providerId, modelOverride, runId, ragSnippets } = req.body ?? {};
      if (!planApproved) {
        return res.status(409).json({
          error: "بوابة الجودة: لا يمكن صياغة مسودة الفصل قبل اعتماد خطة الفصل صراحةً من الكاتب.",
          code: "PLAN_NOT_APPROVED",
        });
      }
      if (!plan) {
        return res.status(400).json({ error: "خطة الفصل مطلوبة قبل التوليد." });
      }
      const draftChNum = Number.isFinite(Number(chapterNumber)) && Number(chapterNumber) >= 0 ? Math.floor(Number(chapterNumber)) : 1;
      const isPrologueDraft = draftChNum === 0;
      const clampedTargetPanels = isPrologueDraft
        ? Math.min(12, Math.max(8, Number(targetPanelCount) || 10))
        : Math.min(23, Math.max(8, Number(targetPanelCount) || 13));
      const typedArc = arcContext as ArcChapterBlueprintContext | undefined;
      const narrativeDir = resolveNarrativeDirection({
        narrativeToneMode,
        discovery: discovery || { tone },
        synopsis,
      });

      const schema = {
        type: "object",
        properties: {
          draftText: { type: "string" },
          structuredBeats: {
            type: "array",
            items: {
              type: "object",
              properties: {
                beatIndex: { type: "integer" },
                sceneIndex: { type: "integer" },
                locationName: { type: "string" },
                environmentAngle: { type: "string", enum: ["auto", "establishing", "reverse", "depth"] },
                shotType: { type: "string" },
                cameraAngle: { type: "string" },
                blockingAxis: { type: "string" },
                visibleCharacters: { type: "array", items: { type: "string" } },
                handsOnlyCharacters: { type: "array", items: { type: "string" } },
                mentionedOffscreenCharacters: { type: "array", items: { type: "string" } },
                foreground: { type: "string" },
                midground: { type: "string" },
                background: { type: "string" },
                activeHandAndProp: { type: "string" },
                activePropName: { type: "string" },
                graspType: {
                  type: "string",
                  enum: ["pinch", "palm-cradle", "power-grip", "flat-brace", "paper-edge", "rest"],
                },
                screenOrDocumentContent: {
                  type: "object",
                  properties: {
                    kind: {
                      type: "string",
                      enum: ["chat", "call", "notification", "document", "map", "clock", "cctv"],
                    },
                    sender: { type: "string" },
                    title: { type: "string" },
                    bodyAr: { type: "string" },
                    attachmentNote: { type: "string" },
                    timestampText: { type: "string" },
                  },
                  required: ["kind", "bodyAr"],
                },
                lightingMood: { type: "string" },
                continuityIn: { type: "string" },
                continuityOut: { type: "string" },
                dialogueLines: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      kind: { type: "string", enum: ["speech", "thought", "narration", "sfx"] },
                      speaker: { type: "string" },
                      text: { type: "string" },
                      isOffscreenOrPhone: { type: "boolean" },
                    },
                    required: ["kind", "speaker", "text"],
                  },
                },
              },
              required: [
                "beatIndex",
                "sceneIndex",
                "locationName",
                "shotType",
                "cameraAngle",
                "visibleCharacters",
                "mentionedOffscreenCharacters",
                "foreground",
                "midground",
                "background",
                "activeHandAndProp",
                "lightingMood",
                "dialogueLines",
              ],
            },
          },
          recapAfterChapter: { type: "string" },
          proposedStateUpdates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                entity: { type: "string" },
                change: { type: "string" },
              },
              required: ["entity", "change"],
            },
          },
          selfCheckNotes: { type: "array", items: { type: "string" } },
        },
        required: ["draftText", "structuredBeats", "recapAfterChapter", "proposedStateUpdates", "selfCheckNotes"],
      };

      const garmentLockBlock = buildCanonicalGarmentCardPromptBlock(
        Array.isArray(characters) ? characters : [],
        Array.isArray(outfits) ? outfits : [],
      );

      const requiredPropsChecklistLines = Array.isArray(plan?.scenes)
        ? plan.scenes
            .map((sc: { title?: string; requiredProps?: string[]; clockTime?: string; entryTransition?: string }, idx: number) => {
              const props = Array.isArray(sc.requiredProps) ? sc.requiredProps.filter((p) => String(p || "").trim()) : [];
              if (props.length === 0) return "";
              return `  * مشهد ${idx + 1}${sc.title ? ` (${sc.title})` : ""}: يجب إظهار [${props.join("، ")}] بصريًا داخل الأحداث الطبيعية في \`draftText\` وكذلك في \`structuredBeats\`.`;
            })
            .filter(Boolean)
        : [];
      const requiredPropsBlock =
        requiredPropsChecklistLines.length > 0
          ? `\n- **الأغراض المرئية الإلزامية لكل مشهد**:\n${requiredPropsChecklistLines.join("\n")}\n`
          : "";

      const proseGuidanceBlock = `\n- **التوجيه الأدبي المتكيف مع نوع هذه القصة (${narrativeDir.labelAr})**:\n  ${narrativeDir.systemPromptBlock}\n${narrativeDir.proseRulesAr.map((r) => `  * ${r}`).join("\n")}\n`;

      const prologueDraftDirective = isPrologueDraft
        ? buildProloguePromptDirective({
            projectTitle: typeof projectTitle === "string" ? projectTitle : undefined,
            genre: typedArc?.genre || discovery?.primaryGenre || "",
            tone: typeof tone === "string" ? tone : discovery?.tone || "",
            synopsis: typeof synopsis?.logline === "string" ? synopsis.logline : typedArc?.logline || "",
            narrativeToneMode,
            targetPanelCount: clampedTargetPanels,
            ch1Title: typedArc?.nextChapterBeatTitle?.replace(/\s*\(ممنوع.*\)\s*$/, ""),
          })
        : "";

      const result = await runStructuredProvider<{
        draftText?: string;
        structuredBeats?: unknown[];
        recapAfterChapter?: string;
        proposedStateUpdates?: Array<{ entity: string; change: string }>;
        selfCheckNotes?: string[];
      }>(
        resolveProviderId(providerId),
        `أنت كاتب أدبي وروائي مانهوا محترف بالعربية. صُغ الفصل ${draftChNum} لتغطي جميع مشاهد الخطة المعتمدة في ${clampedTargetPanels} نبضة/لوحة مترابطة دون إطالة أو بتر.${prologueDraftDirective}${proseGuidanceBlock}${garmentLockBlock}${requiredPropsBlock}
- **الفصل الإبداعي الذكي بين المتعة الأدبية ودقة الإخراج**:
  1) \`draftText\`: اكتب هنا **السرد الأدبي الحي والمشاهد والحوارات** بأسلوب أدبي متدفق آسر للقارئ (يشعر بنبض الشخصيات والأجواء والصراع) — **تجنب تماماً** كتابة قوالب آلية باردة مثل «المقدمة: ... الوسط: ... الخلفية: ...» داخل \`draftText\`! بدلاً من ذلك جسّد التوقيت الساعي (clockTime)، وسيلة الوصول (entryTransition)، وكل غرض إلزامي (requiredProps) بصرياً وبانسيابية ضمن حركة الشخصية وأفعالها الطبيعية.
  2) \`structuredBeats\`: هنا فقط ضع مصفوفة بطول ${clampedTargetPanels} نبضة مهيكلة بصمت لتحويلها إلى لوحات (تتضمن \`foreground\`، \`midground\`، \`background\`، \`activeHandAndProp\`، \`activePropName\`، \`environmentAngle\`, \`visibleCharacters\`، و\`mentionedOffscreenCharacters\`).
  * **فصل الداخل عن الخارج والمواقع المستقلة**: إذا انتقلت الشخصيات من مكان داخلي إلى خارجي أو العكس (مثلاً من غرفة/محطة داخلية إلى ممر خارجي أو شارع أو موقف سيارات)، أو دخلت منشأة مستقلة جديدة (مثل مقهى أو مكتب مختلف)، فحدّد \`locationName\` باسم مستقل واضح يصف المكان الجديد بدقة (مثل «الممر الخارجي للمنطقة الرابعة») بدلاً من إبقاء اسم الغرفة السابقة.
- **منع الشخصيات الوهمية وشاشات الهاتف الثنائية**:
  * أي اسم شخصية يُذكر فقط داخل رسالة هاتف أو مكالمة أو وثيقة (مثل رسالة مرسلة من شخصية غائبة) يوضع في \`mentionedOffscreenCharacters\` فقط ويُمنع وضعه في \`visibleCharacters\`، مع وضع نص الرسالة في \`screenOrDocumentContent\`.
  * إذا احتوت اللوحة على محادثة هاتفية بين طرفين عبر template \`chat\`، اكتب سطور الرسائل المتبادلة داخل \`bodyAr\` بصيغة «المرسل: الرسالة\\nأنت: الرد» ليعرضها الاستوديو كمحادثة حقيقية بين طرفين!
- **الالتزام بالقوس والسببية ومرساة القصة وجودة الإيقاع**:
  * افتتح بـ **Cold Open صادم** في أول 3 نبضات بدون مقدمات باردة، وأغلق كل مشهد بخطاف يشدّ القارئ للفصل/المشهد التالي.
  * التزم بقانون القوس (${typedArc?.scientificOrWorldRule || typedArc?.worldTwist || "قواعد العالم"}) وبسمة العالم (${typedArc?.worldTwist || discovery?.worldTwist || "غير محددة"}) بصمت خلف الأحداث دون تسريب جمل إرشادية أو تعليمية داخل الحوار أو السرد.
  * اجعل قرارات البطل وتوتّره الداخلي تعكس هدفه ونقطة ضعفه (${typedArc?.protagonistGoalAndFlaw || discovery?.protagonistGoalAndFlaw || "حسب سياق الفصل"}) من خلال الأفعال والحوار لا بالوعظ المباشر.
  * اجعل فقاعات الحوار قصيرة ولاذعة (3–10 كلمات للفقاعة) بلغة عربية فصحى سليمة خالية تمامًا من الأخطاء الإملائية (مثل كتابة «أحذرك» وليس «أتحذرك»)، وموسومة بـ \`isOffscreenOrPhone: true\` عند سماع الصوت من هاتف أو خارج الكادر.`,
        `${JSON.stringify({ projectTitle, chapterNumber, chapterTitle, tone, narrativeMode: narrativeDir.resolvedMode, targetPanelCount: clampedTargetPanels, plan, arcContext: typedArc, prevRecap, canonFacts, characters, outfits, environments, avoids }, null, 2)}${req.body?.enableRagForNarrative === true ? formatRagBlock(ragSnippets) : ""}${formatGuardrailsBlock(req.body?.guardrails)}`,
        schema,
        "chapter-draft-v11.0-adaptive-literary",
        runId ? String(runId) : undefined,
        "high",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      const charsForNorm = (Array.isArray(characters) ? characters : []).map(
        (c: { canonicalName?: string; name?: string; aliases?: unknown }) => ({
          ...c,
          canonicalName: String(c?.canonicalName || c?.name || "").trim(),
          aliases: Array.isArray(c?.aliases) ? c.aliases : [],
        }),
      ) as Parameters<typeof normalizeStructuredDraftBeats>[1];
      const fallbackLoc = Array.isArray(plan?.scenes) && plan.scenes[0]?.locationName ? String(plan.scenes[0].locationName) : "";
      const normalizedBeats = normalizeStructuredDraftBeats(
        result?.data?.structuredBeats,
        charsForNorm,
        fallbackLoc,
      );
      if (result?.data) {
        result.data.structuredBeats = normalizedBeats;
        if (!result.data.draftText?.trim() && normalizedBeats.length > 0) {
          result.data.draftText = formatStructuredBeatsAsProse(normalizedBeats);
        }
      }

      const outArr = Array.isArray(outfits) ? outfits : [];
      for (const beat of normalizedBeats) {
        if (beat.screenOrDocumentContent) {
          if (beat.screenOrDocumentContent.title) {
            beat.screenOrDocumentContent.title = sanitizeAndLockStoryText(
              beat.screenOrDocumentContent.title,
              charsForNorm,
              outArr,
            ).text;
          }
          if (beat.screenOrDocumentContent.bodyAr) {
            beat.screenOrDocumentContent.bodyAr = sanitizeAndLockStoryText(
              beat.screenOrDocumentContent.bodyAr,
              charsForNorm,
              outArr,
            ).text;
          }
        }
        if (Array.isArray(beat.dialogueLines)) {
          beat.dialogueLines = beat.dialogueLines.map((dl) => ({
            ...dl,
            text: dl.text ? sanitizeAndLockStoryText(dl.text, charsForNorm, outArr).text : dl.text,
          }));
        }
      }

      if (result?.data?.draftText) {
        const sanitized = sanitizeAndLockStoryText(
          result.data.draftText,
          charsForNorm,
          outArr,
        );
        result.data.draftText = sanitized.text;
        if (sanitized.changes.length > 0) {
          result.data.selfCheckNotes = [
            ...(Array.isArray(result.data.selfCheckNotes) ? result.data.selfCheckNotes : []),
            ...sanitized.changes.slice(0, 6).map((ch) =>
              ch.kind === "outfit-color"
                ? `تصحيح لون لباس ${ch.characterName}: «${ch.from}» ← «${ch.to}» (مطابق لبطاقة الشخصية)`
                : ch.kind === "anatomy-typo"
                  ? `تصحيح لفظي تشريحي: «${ch.from}» ← «${ch.to}»`
                  : ch.kind === "arabic-grammar"
                    ? `تصحيح نحوي: «${ch.from}» ← «${ch.to}»`
                    : `تنقية عبارة مسرّبة: «${ch.from}»`,
            ),
          ];
        }
      }

      if (result?.data && Array.isArray(plan?.scenes)) {
        const checkHaystack = `${result.data.draftText || ""} ${normalizedBeats
          .map(
            (b) =>
              `${b.activePropName || ""} ${b.activeHandAndProp || ""} ${b.foreground || ""} ${b.midground || ""} ${b.background || ""} ${b.screenOrDocumentContent?.title || ""} ${b.screenOrDocumentContent?.bodyAr || ""} ${b.screenOrDocumentContent?.attachmentNote || ""}`,
          )
          .join(" ")}`.toLowerCase();
        const missingProps: string[] = [];
        plan.scenes.forEach((sc: { requiredProps?: string[] }, idx: number) => {
          (Array.isArray(sc.requiredProps) ? sc.requiredProps : []).forEach((prop) => {
            const clean = String(prop || "").trim();
            if (!clean) return;
            const kws = clean
              .split(/[\s،,./()-]+/)
              .map((w) => w.replace(/^ال/, "").trim().toLowerCase())
              .filter((w) => w.length >= 3);
            if (kws.length > 0 && !kws.some((kw) => checkHaystack.includes(kw))) {
              missingProps.push(`مشهد ${idx + 1}: «${clean}»`);
            }
          });
        });
        if (missingProps.length > 0) {
          result.data.selfCheckNotes = [
            ...(Array.isArray(result.data.selfCheckNotes) ? result.data.selfCheckNotes : []),
            `تنبيه أغراض لم تظهر بصريًا بعد (${missingProps.join("، ")}) — استخدم زر «إصلاح الملاحظات في المسودة تلقائيًا» في تقرير الاستمرارية.`,
          ];
        }
      }

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/audit-continuity", async (req: Request, res: Response) => {
    try {
      const { chapterNumber, textToAudit, chapterPlan, arcContext, canonFacts, characters, outfits, avoids, providerId, modelOverride, runId } = req.body ?? {};
      if (!textToAudit || typeof textToAudit !== "string") {
        return res.status(400).json({ error: "النص المراد فحصه مطلوب." });
      }

      const schema = {
        type: "object",
        properties: {
          summary: { type: "string" },
          issues: {
            type: "array",
            items: {
              type: "object",
              properties: {
                severity: { type: "string" },
                category: { type: "string" },
                excerpt: { type: "string" },
                explanation: { type: "string" },
                suggestion: { type: "string" },
              },
              required: ["severity", "category", "excerpt", "explanation", "suggestion"],
            },
          },
        },
        required: ["summary", "issues"],
      };

      const result = await runStructuredProvider(
        resolveProviderId(providerId),
        `أنت مدقق استمرارية (Continuity Editor) صارم ومخرج مانهوا. قارن النص بخطة الفصل (chapterPlan) وسياق القوس (arcContext) والحقائق المقفلة ومصفوفة معرفة الشخصيات وصلاحية الأزياء والإصابات وقائمة المحظورات، ودقّق أيضًا:
1) التوافق مع القوس والمخطط الزمني (هل سقطت ساعة clockTime أو حدث ارتداد زمني؟ هل ظهرت وسيلة الوصول entryTransition لكل مشهد عند الانتقال أم انتقلت الشخصية فجأة بلا رابط سببي؟).
2) ظهور الأغراض المرئية الإلزامية (requiredProps مثل الهاتف وشاشة الرسالة أو التذكرة أو ساعة الجيب) وعدم تحوّلها إلى إشارة كلامية مخفية.
3) استمرارية اليدين والأغراض (هل انتقل غرض من يد إلى أخرى فجأة أو اختفى؟ هل استمرت الإصابة على نفس الطرف؟).
4) الاستمرارية المكانية (اتجاه المداخل والمخارج، يسار/يمين المشهد، وتوحيد الطقس والإضاءة والزمن مع ورقة الموقع).
5) نقص التفاصيل الإخراجية أو تكرار نفس حركة اليد أو الوقوف الجامد في لقطتين متتاليتين.
6) **فحص الشخصيات الوهمية (Ghost Cast)**: أي اسم شخصية مذكور فقط داخل رسالة هاتف أو اتصال أو وثيقة أو ذاكرة لا يجب اعتباره حاضراً جسدياً في الكادر.
7) **الاتساق مع هدف البطل وقانون العالم**: تحقق أن النص لا يناقض هدف البطل ونقطة ضعفه أو القانون المميز للعالم المحددين في arcContext (protagonistGoalAndFlaw / worldTwist).
القيمة المسموحة لـ severity هي: error أو warning أو note. أعطِ اقتراحًا عمليًا مباشرًا قابلًا للتطبيق داخل كل suggestion.`,
        `${JSON.stringify({ chapterNumber, textToAudit, chapterPlan, arcContext, canonFacts, characters, outfits, avoids }, null, 2)}${formatGuardrailsBlock(req.body?.guardrails)}`,
        schema,
        "continuity-audit-v4.0-arc-causal",
        runId ? String(runId) : undefined,
        "medium",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/fix-continuity-issues", async (req: Request, res: Response) => {
    try {
      const {
        chapterNumber,
        chapterTitle,
        draftText,
        structuredBeats,
        issues,
        chapterPlan,
        arcContext,
        canonFacts,
        characters,
        outfits,
        environments,
        providerId,
        modelOverride,
        runId,
      } = req.body ?? {};

      if (!draftText || typeof draftText !== "string") {
        return res.status(400).json({ error: "نص المسودة الحالية مطلوب لإجراء الإصلاح التلقائي." });
      }
      const issueList = Array.isArray(issues) ? issues.filter(Boolean) : [];
      if (issueList.length === 0) {
        return res.status(400).json({ error: "لا توجد ملاحظات استمرارية لإصلاحها." });
      }

      const inputBeats = Array.isArray(structuredBeats) ? structuredBeats : [];
      const schema = {
        type: "object",
        properties: {
          draftText: { type: "string" },
          fixedSummary: { type: "string" },
          appliedFixes: { type: "array", items: { type: "string" } },
          structuredBeats: {
            type: "array",
            items: {
              type: "object",
              properties: {
                beatIndex: { type: "integer" },
                sceneIndex: { type: "integer" },
                locationName: { type: "string" },
                environmentAngle: { type: "string", enum: ["establishing", "reverse", "depth"] },
                shotType: { type: "string" },
                cameraAngle: { type: "string" },
                visibleCharacters: { type: "array", items: { type: "string" } },
                handsOnlyCharacters: { type: "array", items: { type: "string" } },
                mentionedOffscreenCharacters: { type: "array", items: { type: "string" } },
                foreground: { type: "string" },
                midground: { type: "string" },
                background: { type: "string" },
                activeHandAndProp: { type: "string" },
                activePropName: { type: "string" },
                propGrasp: {
                  type: "string",
                  enum: ["pinch", "palm-cradle", "power-grip", "flat-brace", "paper-edge", "rest"],
                },
                screenOrDocumentContent: {
                  type: "object",
                  properties: {
                    kind: {
                      type: "string",
                      enum: ["chat", "call", "notification", "document", "map", "clock", "cctv"],
                    },
                    sender: { type: "string" },
                    title: { type: "string" },
                    bodyAr: { type: "string" },
                    attachmentNote: { type: "string" },
                    timestampText: { type: "string" },
                  },
                  required: ["kind", "bodyAr"],
                },
                lightingMood: { type: "string" },
                continuityIn: { type: "string" },
                continuityOut: { type: "string" },
                dialogueLines: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      kind: { type: "string", enum: ["speech", "thought", "narration", "sfx"] },
                      speaker: { type: "string" },
                      text: { type: "string" },
                      isOffscreenOrPhone: { type: "boolean" },
                    },
                    required: ["kind", "speaker", "text"],
                  },
                },
              },
              required: [
                "beatIndex",
                "sceneIndex",
                "locationName",
                "shotType",
                "cameraAngle",
                "visibleCharacters",
                "mentionedOffscreenCharacters",
                "foreground",
                "midground",
                "background",
                "activeHandAndProp",
                "lightingMood",
                "dialogueLines",
              ],
            },
          },
        },
        required: ["draftText", "fixedSummary", "appliedFixes", "structuredBeats"],
      };

      const issuesBlock = issueList
        .map(
          (iss: { severity?: string; category?: string; explanation?: string; suggestion?: string }, idx: number) =>
            `${idx + 1}. [${iss.category || "ملاحظة"}] ${iss.explanation || ""} — المطلوب: ${iss.suggestion || "أصلح الملاحظة بصريًا في النص والنبضات."}`,
        )
        .join("\n");

      const garmentLockBlock = buildCanonicalGarmentCardPromptBlock(
        Array.isArray(characters) ? characters : [],
        Array.isArray(outfits) ? outfits : [],
      );

      const result = await runStructuredProvider<{
        draftText?: string;
        fixedSummary?: string;
        appliedFixes?: string[];
        structuredBeats?: unknown[];
      }>(
        resolveProviderId(providerId),
        `أنت محرر استمرارية ومخرج مانهوا محترف. مهمتك **تعديل المسودة الحالية والنبضات المهيكلة (structuredBeats) تعديلاً جراحياً دقيقاً** لإصلاح **جميع** ملاحظات الاستمرارية المدرجة أدناه مع الحفاظ على ترتيب المشاهد وأصوات الشخصيات والحوار الأساسي كما هو قدر الإمكان.${garmentLockBlock}

الملاحظات الإلزامية المطلوب حلّها الآن داخل \`draftText\` و\`structuredBeats\`:
${issuesBlock}

القواعد الصارمة:
1. لكل غرض مرئي مفقود (requiredProp): اذكره **بنفس اسمه العربي الصريح** في الموضع الطبيعي داخل المشهد في \`draftText\` **وكذلك** في \`activePropName\` أو \`activeHandAndProp\` أو \`foreground/midground\` أو \`screenOrDocumentContent\` داخل نبضة ذلك المشهد في \`structuredBeats\`.
2. إن كان هناك خلل في وسيلة الوصول (\`entryTransition\`) أو التوقيت (\`clockTime\`) أو إصابة/زي أو شخصية وهمية مذكورة خارج الكادر، فأصلحه مباشرة في \`draftText\` و\`structuredBeats\`.
3. حافظ على نفس عدد النبضات قدر الإمكان (${inputBeats.length > 0 ? inputBeats.length : "حسب مشاهد المسودة"}) ولا تحذف أي مشهد أو حوار سليم.
4. ضع قائمة مختصرة وواضحة بما أصلحته فعليًا في \`appliedFixes\`, وملخصًا من جملة واحدة في \`fixedSummary\`.`,
        JSON.stringify(
          {
            chapterNumber,
            chapterTitle,
            draftText,
            structuredBeats: inputBeats,
            chapterPlan,
            arcContext,
            canonFacts,
            characters,
            outfits,
            environments,
          },
          null,
          2,
        ) + formatGuardrailsBlock(req.body?.guardrails),
        schema,
        "continuity-auto-fix-v1.0",
        runId ? String(runId) : undefined,
        "high",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      const charsForNorm = (Array.isArray(characters) ? characters : []).map(
        (c: { canonicalName?: string; name?: string; aliases?: unknown }) => ({
          ...c,
          canonicalName: String(c?.canonicalName || c?.name || "").trim(),
          aliases: Array.isArray(c?.aliases) ? c.aliases : [],
        }),
      ) as Parameters<typeof normalizeStructuredDraftBeats>[1];
      const fallbackLoc =
        Array.isArray(chapterPlan?.scenes) && chapterPlan.scenes[0]?.locationName
          ? String(chapterPlan.scenes[0].locationName)
          : "";
      const normalizedBeats = normalizeStructuredDraftBeats(
        result?.data?.structuredBeats,
        charsForNorm,
        fallbackLoc,
      );

      if (result?.data) {
        result.data.structuredBeats = normalizedBeats;
        if (!result.data.draftText?.trim() && normalizedBeats.length > 0) {
          result.data.draftText = formatStructuredBeatsAsProse(normalizedBeats);
        }
        if (result.data.draftText) {
          const sanitized = sanitizeAndLockStoryText(
            result.data.draftText,
            charsForNorm,
            Array.isArray(outfits) ? outfits : [],
          );
          result.data.draftText = sanitized.text;
        }
      }

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/generate-storyboard", async (req: Request, res: Response) => {
    try {
      if (req.body && typeof req.body === "object") {
        delete req.body.ragSnippets;
        req.body.enableRagForNarrative = false;
      }
      const {
        chapterNumber,
        chapterPlan,
        arcContext,
        draftText,
        structuredBeats,
        propCards,
        characters,
        outfits,
        environments,
        motionRules,
        styleProfile,
        providerId,
        modelOverride,
        runId,
        targetPanelCount,
      } = req.body ?? {};
      if (!draftText || typeof draftText !== "string") {
        return res.status(400).json({ error: "نص الفصل مطلوب لتحويله إلى لوحات storyboard." });
      }
      const clampedCount = Math.min(23, Math.max(8, Number(targetPanelCount) || 13));

      const schema = {
        type: "object",
        properties: {
          panels: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sceneIndex: { type: "integer" },
                shotType: { type: "string" },
                cameraAngle: { type: "string" },
                blockingAxis: { type: "string" },
                action: { type: "string" },
                priorState: { type: "string" },
                resultingState: { type: "string" },
                lighting: { type: "string" },
                colorMood: { type: "string" },
                environmentId: { type: "string" },
                characterIds: { type: "array", items: { type: "string" } },
                handsOnlyCharacterNames: { type: "array", items: { type: "string" } },
                offscreenCharacterNames: { type: "array", items: { type: "string" } },
                outfitId: { type: "string" },
                outfitNotes: { type: "string" },
                exclusions: { type: "string" },
                englishVisualPrompt: { type: "string" },
                activePropName: { type: "string" },
                graspType: {
                  type: "string",
                  enum: ["pinch", "palm-cradle", "power-grip", "flat-brace", "paper-edge", "rest"],
                },
                timelineMode: { type: "string", enum: ["present", "flashback", "future", "parallel"] },
                screenOverlays: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      template: {
                        type: "string",
                        enum: ["chat", "call", "notification", "document", "map", "clock", "cctv", "news-feed"],
                      },
                      title: { type: "string" },
                      bodyAr: { type: "string" },
                      timestampText: { type: "string" },
                    },
                    required: ["template", "bodyAr"],
                  },
                },
                backgroundExtras: {
                  type: "string",
                  enum: [
                    "none",
                    "silhouetted-pedestrians",
                    "busy-street-market",
                    "patrolling-guards",
                    "tavern-guild-patrons",
                    "scholars-alchemists",
                    "distant-battle-troops",
                  ],
                },
                outfitWearCondition: {
                  type: "string",
                  enum: ["pristine", "battle-damaged", "ash-stained", "stealth-hooded"],
                },
                scientificPrinciple: { type: "string" },
                environmentAngle: {
                  type: "string",
                  enum: ["auto", "establishing", "reverse", "depth"],
                },
                poseDirective: { type: "string" },
                handAndPropAction: { type: "string" },
                bubbles: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      kind: { type: "string" },
                      speaker: { type: "string" },
                      text: { type: "string" },
                    },
                    required: ["kind", "speaker", "text"],
                  },
                },
              },
              required: [
                "sceneIndex",
                "shotType",
                "cameraAngle",
                "blockingAxis",
                "action",
                "priorState",
                "resultingState",
                "lighting",
                "colorMood",
                "environmentId",
                "characterIds",
                "outfitNotes",
                "exclusions",
                "englishVisualPrompt",
                "environmentAngle",
                "poseDirective",
                "handAndPropAction",
                "bubbles",
              ],
            },
          },
        },
        required: ["panels"],
      };

      const sbGarmentLockBlock = buildCanonicalGarmentCardPromptBlock(
        Array.isArray(characters) ? characters : [],
        Array.isArray(outfits) ? outfits : [],
      );

      const sbChNum = Number.isFinite(Number(chapterNumber)) && Number(chapterNumber) >= 0 ? Math.floor(Number(chapterNumber)) : 1;
      const sbPrologueDirective = sbChNum === 0
        ? buildProloguePromptDirective({
            genre: typeof (arcContext as { genre?: string } | undefined)?.genre === "string" ? (arcContext as { genre?: string }).genre : "",
            tone: typeof (arcContext as { tone?: string } | undefined)?.tone === "string" ? (arcContext as { tone?: string }).tone : "",
            targetPanelCount: clampedCount,
          })
        : "";

      const result = await runStructuredProvider<{ panels?: unknown[] }>(
        resolveProviderId(providerId),
        `أنت مخرج فني ورسام ستوريبورد مانهوا عمودية محترف. قسّم كامل الفصل ${sbChNum} إلى ${clampedCount} لوحة متسلسلة بالضبط (يجب أن يكون طول مصفوفة panels مساويًا لـ ${clampedCount} بالضبط — لا أقل ولا أكثر) بحيث تغطي اللوحات الـ ${clampedCount} **كل مشاهد الفصل من الافتتاح إلى الخاتمة المعلقة (Cliffhanger)** دون بتر النهاية:${sbPrologueDirective}${sbGarmentLockBlock}
1. توزيع القوس على ${clampedCount} لوحة والربط السببي للمشاهد:
   - وزّع sceneIndex نسبيًا على كل مشاهد chapterPlan.scenes (1..N) مع احترام panelBudget، بحيث تكون اللوحة 1..2 للخطاف الافتتاحي واللوحة ${clampedCount} لخاتمة التشويق المعلقة.
   - في أول لوحة من كل sceneIndex (خاصة المشهد 1 أو عند انتقال الموقع) جسّد **وسيلة الوصول والانتقال (entryTransition)** والتوقيت الساعي (clockTime) بصريًا داخل action وenglishVisualPrompt.
   - أظهر كل غرض في **requiredProps** لكل مشهد داخل handAndPropAction وenglishVisualPrompt (مثل: close-up of ONE sleek smartphone screen أو punched yellow ticket in hand أو stopped pocket watch) ولا تحذف أي غرض محوري.
2. تشابك اللوحات المتتالية وتنوع الكاميرا والزخم الحركي (Cinematic Shot Rhythm):
   - اجعل priorState في كل لوحة امتدادًا مباشرًا لـ resultingState في اللوحة السابقة لها، وثبّت blockingAxis بدقة واتجاه الضوء داخل كل مشهد.
   - **ممنوع تكرار نفس shotType في لوحتين متتاليتين**: بدّل بذكاء بين (Wide Establishing ← Over-the-Shoulder ← Dynamic Dutch-Tilt Action ← Extreme Close-Up Eyes ← Detail Macro Prop ← Silent Reaction ← Vertical Impact Splash).
   - **الزخم وتجنب الوقوف المتصلّب**: استعمل منظورات مائلة (Dutch angle) وتكوينًا قطريًا في لحظات التوتر والحركة، وضع بؤرة الوجه والعيون ضمن الثلث العلوي أو السفلي من الإطار لحماية التأطير على شاشات الهاتف.
3. الحوار والفقاعات والشاشات الثنائية:
   - 3 إلى 10 كلمات فقط للفقاعة بلغة عربية فصحى سليمة خالية من الأخطاء الإملائية والصرفية (مثل: «أحذرك» لا «أتحذرك»)، بحد أقصى فقاعتين للوحة، مع ترك لوحات صامتة مشحونة بالتوتر.
   - عندما تظهر شاشة هاتف تتبادل الرسائل بين طرفين، استخدم template \`chat\` في \`screenOverlays\` واكتب \`bodyAr\` كسطور متبادلة: «المرسل: نص\\nأنت: نص».
4. قواعد الربط والتوجيه الفني (englishVisualPrompt) ومنع الشخصيات الوهمية:
   - إذا توفرت مصفوفة \`structuredBeats\` فالتزم بها 1:1 لكل لوحة ولا تخمن أو تحذف أو تضف شخصيات جديدة.
   - ضع في \`characterIds\` الشخصيات الظاهرة جسدياً داخل اللوحة فقط (1–3 شخصيات كحد أقصى). **تحذير صارم:** إذا ورد اسم شخصية فقط داخل رسالة هاتف أو اتصال أو وثيقة أو صورة مرفقة (مثل «الرسالة المرسلة من يوسف»)، ممنوع وضعها في \`characterIds\`! ضع اسمها في \`offscreenCharacterNames\` فقط، وحوّل محتوى الرسالة/الشاشة إلى \`screenOverlays\`.
   - إن ظهر غرض محوري مسجل في \`propCards\` فاذكره في \`activePropName\` وحدد \`graspType\`.
   - اكتب englishVisualPrompt بإنجليزية مركزة (300–450 حرفًا): حدد الزاوية الدقيقة (low-angle hero / dutch-angle / over-the-shoulder / extreme close-up / 3-4 dynamic coil)، ميكانيكا الجسد المتحركة، تفاصيل الموقع المعمارية، الأغراض الإلزامية، واتجاه الإضاءة، بأسلوب crisp 2D Korean manhwa cel-shaded illustration مع الحفاظ التام على ألوان الخلفية المرجعية دون صبغة واقعية، وبمساحة هادئة نظيفة في أعلى أو أسفل 22% لفقاعات الويب تون العابرة للحدود.
   - ممنوع كتابة كلمات مثل Korean أو manhwa أو webtoon أو speech bubbles أو dialogue boxes أو No text داخل englishVisualPrompt.
5. حشود ومارة الخلفية (backgroundExtras): اختر بعناية نوع الحشد المناسب للبيئة (silhouetted-pedestrians، busy-street-market، patrolling-guards، tavern-guild-patrons، scholars-alchemists، distant-battle-troops، أو none) لمنع الفراغ أو استنساخ البطل بالخلفية.
6. حالة الزي (outfitWearCondition) والمبدأ العلمي (scientificPrinciple): حدد تآكل الزي والمبدأ الحاكم للحركة دون تسريب نص القواعد للقرّاء.
7. زاوية مرجع الموقع (environmentAngle): اختر الزاوية الأنسب (establishing / reverse / depth).
8. قاعدة اليد الواحدة البسيطة (poseDirective و handAndPropAction): حدد بوضوح يد **فاعلة واحدة فقط** تمسك الغرض بينما تبقى اليد الأخرى مسترخية — وممنوع تكرار نفس حركة اليد في لوحتين متتاليتين!`,
        `${JSON.stringify(
          {
            chapterNumber: sbChNum,
            targetPanelCount: clampedCount,
            chapterPlan,
            arcContext,
            structuredBeats: Array.isArray(structuredBeats) ? structuredBeats : undefined,
            propCards: Array.isArray(propCards) ? propCards : undefined,
            draftText,
            characters,
            outfits,
            environments,
            motionRules,
            styleProfile,
          },
          null,
          2,
        )}${formatGuardrailsBlock(req.body?.guardrails)}`,
        schema,
        "storyboard-v12.0-master-craft",
        runId ? String(runId) : undefined,
        "high",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      if (Array.isArray(result.data?.panels)) {
        if (result.data.panels.length > clampedCount) {
          result.data.panels = result.data.panels.slice(0, clampedCount);
        }
        const charsArr = Array.isArray(characters) ? characters : [];
        const outfitsArr = Array.isArray(outfits) ? outfits : [];
        result.data.panels = result.data.panels.map((rawPanel) => {
          const p = rawPanel as Record<string, unknown>;
          if (typeof p.action === "string") {
            p.action = sanitizeAndLockStoryText(p.action, charsArr, outfitsArr).text;
          }
          if (Array.isArray(p.bubbles)) {
            p.bubbles = p.bubbles.map((rb) => {
              const b = rb as Record<string, unknown>;
              if (typeof b.text === "string") {
                b.text = sanitizeAndLockStoryText(b.text, charsArr, outfitsArr).text;
              }
              return b;
            });
          }
          if (Array.isArray(p.screenOverlays)) {
            p.screenOverlays = p.screenOverlays.map((ro) => {
              const ov = ro as Record<string, unknown>;
              if (typeof ov.title === "string") {
                ov.title = sanitizeAndLockStoryText(ov.title, charsArr, outfitsArr).text;
              }
              if (typeof ov.bodyAr === "string") {
                ov.bodyAr = sanitizeAndLockStoryText(ov.bodyAr, charsArr, outfitsArr).text;
              }
              return ov;
            });
          }
          return p;
        });
      }

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/extract-bible", async (req: Request, res: Response) => {
    try {
      const {
        projectTitle,
        styleProfile,
        discovery,
        synopsis,
        outline,
        seasonArcs,
        chapterNumber,
        chapterTitle,
        chapterPlan,
        allChapterPlans,
        draftText,
        existingCharacters,
        existingEnvironments,
        existingMotionRules,
        existingFacts,
        providerId,
        modelOverride,
        runId,
      } = req.body ?? {};

      const schema = {
        type: "object",
        properties: {
          characters: {
            type: "array",
            items: {
              type: "object",
              properties: {
                canonicalName: { type: "string" },
                aliases: { type: "array", items: { type: "string" } },
                entityType: {
                  type: "string",
                  enum: ["human", "dragon", "creature", "spirit"],
                },
                role: { type: "string" },
                externalGoal: { type: "string" },
                internalNeed: { type: "string" },
                flaw: { type: "string" },
                voiceNotes: { type: "string" },
                currentItems: { type: "string" },
                exclusions: { type: "array", items: { type: "string" } },
                visualFixed: {
                  type: "object",
                  properties: {
                    ageLook: { type: "string" },
                    build: { type: "string" },
                    faceAndEyes: { type: "string" },
                    hair: { type: "string" },
                    marks: { type: "string" },
                    palette: { type: "string" },
                  },
                  required: ["ageLook", "build", "faceAndEyes", "hair", "marks", "palette"],
                },
                knowledgeRules: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      secretOrFact: { type: "string" },
                      knownFromChapter: { type: "integer" },
                      forbiddenPhraseHint: { type: "string" },
                    },
                    required: ["secretOrFact"],
                  },
                },
              },
              required: [
                "canonicalName",
                "entityType",
                "role",
                "externalGoal",
                "internalNeed",
                "flaw",
                "voiceNotes",
                "visualFixed",
                "knowledgeRules",
              ],
            },
          },
          outfits: {
            type: "array",
            items: {
              type: "object",
              properties: {
                characterName: { type: "string" },
                label: { type: "string" },
                validFromChapter: { type: "integer" },
                frontDesc: { type: "string" },
                backDesc: { type: "string" },
                materialsAndColors: { type: "string" },
                conditionState: { type: "string" },
              },
              required: ["characterName", "label", "frontDesc", "materialsAndColors", "conditionState"],
            },
          },
          environments: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                compassLayout: { type: "string" },
                landmarks: { type: "string" },
                lightingDefault: { type: "string" },
                weatherAndTime: { type: "string" },
                materialsAndPalette: { type: "string" },
                stateChanges: { type: "string" },
                spatialZones: {
                  type: "object",
                  properties: {
                    foreground: { type: "string" },
                    midground: { type: "string" },
                    background: { type: "string" },
                  },
                  required: ["foreground", "midground", "background"],
                },
                movementPaths: { type: "string" },
                elevationAndScale: { type: "string" },
                defaultExtras: {
                  type: "string",
                  enum: [
                    "none",
                    "silhouetted-pedestrians",
                    "busy-street-market",
                    "patrolling-guards",
                    "tavern-guild-patrons",
                    "scholars-alchemists",
                    "distant-battle-troops",
                  ],
                },
                sheetMode: {
                  type: "string",
                  enum: ["single-establishing", "multi-angle-sheet"],
                },
                sheetModeReason: { type: "string" },
                angleDescriptions: {
                  type: "object",
                  properties: {
                    establishing: { type: "string" },
                    reverse: { type: "string" },
                    depth: { type: "string" },
                  },
                  required: ["establishing", "reverse", "depth"],
                },
                englishDesc: { type: "string" },
                englishLandmarks: { type: "string" },
              },
              required: [
                "name",
                "compassLayout",
                "landmarks",
                "spatialZones",
                "movementPaths",
                "elevationAndScale",
                "lightingDefault",
                "angleDescriptions",
                "englishDesc",
                "englishLandmarks",
              ],
            },
          },
          motionRules: {
            type: "array",
            items: {
              type: "object",
              properties: {
                shotName: { type: "string" },
                framingCode: { type: "string" },
                cameraAngle: { type: "string" },
                narrativeUse: { type: "string" },
                axisRule: { type: "string" },
                bodyMechanics: { type: "string" },
                lensAndDepth: { type: "string" },
                continuityRule: { type: "string" },
              },
              required: ["shotName", "framingCode", "cameraAngle", "narrativeUse", "axisRule"],
            },
          },
          worldFacts: {
            type: "array",
            items: {
              type: "object",
              properties: {
                category: { type: "string" },
                fact: { type: "string" },
                validFromChapter: { type: "integer" },
              },
              required: ["category", "fact", "validFromChapter"],
            },
          },
          propCards: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                canonicalDescAr: { type: "string" },
                canonicalDescEn: { type: "string" },
                defaultGrasp: {
                  type: "string",
                  enum: ["pinch", "palm-cradle", "power-grip", "flat-brace", "paper-edge", "rest"],
                },
              },
              required: ["name", "canonicalDescAr", "canonicalDescEn", "defaultGrasp"],
            },
          },
        },
        required: ["characters", "outfits", "environments", "propCards", "motionRules", "worldFacts"],
      };

      const styleDesc = styleProfile?.name
        ? `${styleProfile.name} (${styleProfile.lineworkAndTone || ""})`
        : "dark-fantasy anime digital art";

      const result = await runStructuredProvider(
        resolveProviderId(providerId),
        `أنت أمين موسوعة الاستمرارية (Story Bible Architect) لمانهوا وويب تون احترافية. حلّل فكرة المشروع، الملخص، المخطط، أقواس الموسم وفصوله (seasonArcs)، خطط الفصول، ونص الفصل لاستخراج كافة العناصر اللازمة تلقائيًا:
1) characters: كل شخصية حقيقية عاقلة أو كيان حي ظهر بالاسم أو شارك في الفكرة أو المخطط أو أقواس الموسم أو الحوار (بما في ذلك الشخصيات الثانوية والمهمّشة مثل الشهود والعمال وأمناء الأرشيف والحراس — واذكر في role إن كانت رئيسية أم ثانوية/مهمّشة). **حظر صارم:** ممنوع منعًا باتًا استخراج "الراوي" أو "مؤثر صوتي" أو كلمات زمنية/عددية (مثل: "دقائق"، "ست دقائق"، "ساعة"، "لحظة"، "منتصف الليل") أو أفعال (مثل: "ركض"، "مشي") أو جمادات/عوائق (مثل: "باب حديدي"، "فاصل زجاجي"، "تذكرة"، "سكة حديد") كشخصيات — ضع الجمادات والمقتنيات في propCards والمعالم في environments! **إلزامي:** صنّف entityType بدقة: "human" للبشر فقط، و"dragon" لأي تنين أو فرخ تنين، و"creature" لأي وحش/مخلوق غير بشري، و"spirit" لأي طيف أو همس مظلم أو كيان ظلي! **تحذير صارم:** إذا لم يكن الكيان "human"، ممنوع منعًا باتًا إعطاؤه عمرًا بشريًا ("young adult") أو شعرًا ("hair") أو وجه إنسان أو ملابس بشرية! اكتب له تشريح وحش/تنين/طيف حقيقي في visualFixed. **قاعدة بصرية صارمة لمنع تشابه الشخصيات (Unique Visual Fingerprints & Profession Matching):** يجب أن تختلف ملامح كل شخصية بشرية عن الأخرى جذرياً، ويجب **ربط المظهر بمهنة الشخصية ووظيفتها** (فالمحاسب يرتدي نظارات طبية دقيقة وملابس رسمية مرتبة، أمين الأرشيف مع نظارات وعدسات مكبرة وأصابع ملطخة، الحارس بملامح حادة وبنية قوية، المحقق بملامح متأهبة، إلخ). امنح كل شخصية وصفاً فريداً ومميزاً في حقول visualFixed (ملامح وجه، زاوية فك، تسريحة شعر، بنية جسدية، وندوب أو علامات بارزة خاصة بها وحدها). اكتب البيانات السردية بالعربية وحقول visualFixed بالإنجليزية الدقيقة المناسبة لبصمة الأسلوب البصري (${styleDesc}). في knowledgeRules: ضع knownFromChapter برقم الفصل أو 0 إذا كان ما يزال سرًا.
2) outfits: زيّ واضح ومميز لكل شخصية **بشرية** فقط (لا تصمّم ملابس أو معاطف للتنانين والوحوش والأطياف!) **قاعدة صارمة لملابس البيئة والمهنة (World Environment & Profession Outfits):** يجب أن تتناسب خامات وقصات وألوان الملابس تماماً مع **بيئة وعالم القصة** (سواء كانت فانتازيا داكنة، سايبربانك، غموض مديني، أو عالم بقاء) وتنعكس على مهنة الشخصية ودورها (محاسب بملابس رسمية وأدوات متوافقة مع جو البيئة، حارس بدرع يناسب بيئة العصر، محقق بمعطف ملائم لجو المدينة، إلخ). يجب أن تختلف تصاميم وقصات وخامات وألوان الملابس بين كل شخصية وأخرى كلياً بحيث يكون لكل شخصية زي فريد يعكس هويتها وبيئتها مع frontDesc بالإنجليزية المتسقة مع نوع المانهوا، وmaterialsAndColors وconditionState بالعربية.
3) environments: إلزامي — استخرج **جميع** المواقع والبيئات والأماكن والممرات بدقة مكانية ومعمارية عالية جداً. حدّد compassLayout (الجهات الأربعة والمداخل والمخارج)، وspatialZones (الطبقات البصرية الثلاث: foreground أرضية ومقدمة القرب، midground بؤرة المواجهة والأعمدة، background الأفق والمخارج البعيدة)، وmovementPaths، وelevationAndScale، وlandmarks بالعربية، وlightingDefault، وweatherAndTime، و**angleDescriptions** (وصف دقيق مستقل لكل زاوية من الزوايا الثلاث: establishing ماذا يظهر في اللقطة التأسيسية، reverse ماذا يظهر عند الدوران 180° نحو المدخل الخلفي، depth ما يظهر على امتداد الممر/العمق)، واكتب **englishDesc** و**englishLandmarks** بإنجليزية معمارية صافية 100% خالية تمامًا من أي كلمات عربية أو نصوص أو بشر (zero crowds/people). **لا تنشئ موقعاً مكرراً لنفس المكان المكتوب مسبقاً في existingEnvironments.**
4) propCards: استخرج أهم المقتنيات المحورية المتكررة في الخطة أو المسودة (مثل: هاتف ذكي، تذكرة صفراء مخرومة، ملف ورقي، ساعة جيب، فانوس) مع وصف ثابت بالعربية والإنجليزية وطريقة الإمساك الافتراضية defaultGrasp.
5) motionRules: استخرج 2–4 قواعد حركة وكاميرا مميزة مناسبة لإيقاع هذا العمل أو الفصل (shotName, framingCode مثل EWS/LOW-HERO/OTS/ECU/DUTCH, cameraAngle, narrativeUse, axisRule، مع bodyMechanics وlensAndDepth وcontinuityRule بالإنجليزية).
6) worldFacts: أهم قواعد العالم ونظام القوى والحقائق المستخلصة غير المكررة.
تجنّب تكرار أي اسم أو قاعدة موجودة مسبقًا في existingCharacters أو existingEnvironments أو existingMotionRules أو existingFacts إلا إذا كانت الشخصية تفتقر للوصف البصري أو ظهرت لها معرفة/أزياء جديدة أو زاوية موقع ناقصة.`,
        JSON.stringify(
          {
            projectTitle,
            styleProfile: { id: styleProfile?.id, name: styleProfile?.name, lineworkAndTone: styleProfile?.lineworkAndTone },
            discovery,
            synopsis,
            outline,
            seasonArcs,
            chapterNumber: chapterNumber || 1,
            chapterTitle: chapterTitle || "",
            chapterPlan,
            allChapterPlans,
            draftText: typeof draftText === "string" ? draftText.slice(0, 14000) : "",
            existingCharacters,
            existingEnvironments,
            existingMotionRules,
            existingFacts,
          },
          null,
          2,
        ),
        schema,
        "bible-extract-v2.0",
        runId ? String(runId) : undefined,
        "low",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      res.json(result);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/align-draft-landmarks", async (req: Request, res: Response) => {
    try {
      const {
        chapterNumber,
        chapterTitle,
        chapterPlan,
        draftText,
        structuredBeats,
        panels,
        environments,
        providerId,
        modelOverride,
        runId,
      } = req.body ?? {};

      const envList = Array.isArray(environments) ? environments : [];
      const panelList = Array.isArray(panels) ? panels : [];
      if (envList.length === 0) {
        return res.json({ mode: "empty", environmentUpdates: [], detailSubLandmarks: [] });
      }

      const schema = {
        type: "object",
        properties: {
          environmentUpdates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                environmentId: { type: "string" },
                matchedStateNoteAr: { type: "string" },
                lightingDefault: { type: "string" },
                weatherAndTime: { type: "string" },
                englishLandmarks: { type: "string" },
                englishDesc: { type: "string" },
              },
              required: ["environmentId", "matchedStateNoteAr", "englishLandmarks", "englishDesc"],
            },
          },
          detailSubLandmarks: {
            type: "array",
            items: {
              type: "object",
              properties: {
                environmentId: { type: "string" },
                nameAr: { type: "string" },
                descriptionAr: { type: "string" },
                englishDesc: { type: "string" },
                matchingPanelOrderIndices: { type: "array", items: { type: "integer" } },
              },
              required: ["environmentId", "nameAr", "descriptionAr", "englishDesc", "matchingPanelOrderIndices"],
            },
          },
        },
        required: ["environmentUpdates", "detailSubLandmarks"],
      };

      const result = await runStructuredProvider<{
        environmentUpdates?: Array<{
          environmentId: string;
          matchedStateNoteAr: string;
          lightingDefault?: string;
          weatherAndTime?: string;
          englishLandmarks: string;
          englishDesc: string;
        }>;
        detailSubLandmarks?: Array<{
          environmentId: string;
          nameAr: string;
          descriptionAr: string;
          englishDesc: string;
          matchingPanelOrderIndices?: number[];
        }>;
      }>(
        resolveProviderId(providerId),
        `أنت مشرف استمرارية معمارية وبصرية لمانهوا احترافية. قارن مسودة الفصل (${Number.isFinite(Number(chapterNumber)) ? Number(chapterNumber) : 1}: ${chapterTitle || ""}) ومشاهدها واللوحات مع بطاقات المواقع المسجلة:
1) environmentUpdates: طابِق كل موقع مستخدم في الفصل مع حالته الفعلية داخل المسودة (مثل: انقطاع كهرباء، إضاءة طوارئ كهرمانية، مطر على الزجاج، باب مغلق، أرشيف مبعثر). اكتب englishLandmarks وenglishDesc **بالإنجليزية المعمارية الصرفة 100%** (ممنوع أي كلمة عربية) ليقرأها نموذج الرسم مباشرة بدقة.
2) detailSubLandmarks: استخرج **كل تفصيل أو منطقة فرعية محددة** تحتاجها المسودة أو اللوحات كصورة مرجعية تفصيلية مستقلة غير كافية في اللقطة العامة (مثل: مكتب تحقيق وملفاته، باب حديدي بمفصلاته، فاصل زجاجي، لوحة تحكم ومراقبة، شباك تذاكر، درج ضيق، خزانة أرشيف، ساعة حائط متوقفة) بحيث لا تُترك أي تفصيلة مهمة للارتجال!
   - اكتب englishDesc لكل معلم فرعي **بالإنجليزية الصرفة 100%** بصيغة architectural/prop detail study on clean neutral backdrop, ZERO people, ZERO text, ZERO letters.
   - اربطه بأرقام اللوحات المطابقة في matchingPanelOrderIndices.`,
        JSON.stringify(
          {
            chapterNumber: Number.isFinite(Number(chapterNumber)) ? Number(chapterNumber) : 1,
            chapterPlan,
            structuredBeats: Array.isArray(structuredBeats) ? structuredBeats.slice(0, 24) : [],
            draftText: typeof draftText === "string" ? draftText.slice(0, 12000) : "",
            panels: panelList.map((p: Record<string, unknown>) => ({
              orderIndex: p.orderIndex,
              environmentId: p.environmentId,
              shotType: p.shotType,
              action: p.action,
              handAndPropAction: p.handAndPropAction,
            })),
            environments: envList.map((e: Record<string, unknown>) => ({
              id: e.id,
              name: e.name,
              landmarks: e.landmarks,
              lightingDefault: e.lightingDefault,
              weatherAndTime: e.weatherAndTime,
              existingSubLandmarks: Array.isArray(e.subLandmarks)
                ? e.subLandmarks.map((s: Record<string, unknown>) => s.name)
                : [],
            })),
          },
          null,
          2,
        ),
        schema,
        "draft-landmark-align-v1.0",
        runId ? String(runId) : undefined,
        "low",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );

      const envUpdates = (result.data?.environmentUpdates || []).map((u) => ({
        ...u,
        englishLandmarks: toPureEnglishVisualText(u.englishLandmarks, "architectural landmarks"),
        englishDesc: toPureEnglishVisualText(u.englishDesc, "dramatic dark-fantasy anime architectural interior"),
      }));
      const detailSubLandmarks = (result.data?.detailSubLandmarks || [])
        .filter((sl) => sl && sl.environmentId && sl.nameAr)
        .map((sl) => ({
          ...sl,
          englishDesc: toPureEnglishVisualText(
            sl.englishDesc,
            `Isolated architectural detail study of ${toPureEnglishVisualText(sl.descriptionAr || sl.nameAr, "scene fixture")}, clean ink lineart, 2-tone cel shading, ZERO people, ZERO text`,
          ),
          isDetailRef: true,
          chapterNumbers: [Number.isFinite(Number(chapterNumber)) && Number(chapterNumber) >= 0 ? Number(chapterNumber) : 1],
        }));

      return res.json({
        mode: "ai",
        environmentUpdates: envUpdates,
        detailSubLandmarks,
        provider: result.provider,
        model: result.model,
      });
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/environments/enrich", async (req: Request, res: Response) => {
    try {
      const {
        environments,
        projectTitle,
        discovery,
        styleProfile,
        chaptersContext,
        overwriteAll,
        providerId,
        modelOverride,
        runId,
      } = req.body ?? {};
      const shouldOverwrite = Boolean(overwriteAll);
      const list = Array.isArray(environments) ? (environments as EnvironmentEntry[]) : [];
      if (list.length === 0) {
        return res.status(400).json({ error: "أرسل موقعًا واحدًا على الأقل لإثراء تفاصيله المكانية." });
      }

      const allowedExtras = new Set<BackgroundExtras>([
        "none",
        "silhouetted-pedestrians",
        "busy-street-market",
        "patrolling-guards",
        "tavern-guild-patrons",
        "scholars-alchemists",
        "distant-battle-troops",
      ]);

      const schema = {
        type: "object",
        properties: {
          enrichedEnvironments: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                name: { type: "string" },
                compassLayout: { type: "string" },
                landmarks: { type: "string" },
                lightingDefault: { type: "string" },
                weatherAndTime: { type: "string" },
                materialsAndPalette: { type: "string" },
                stateChanges: { type: "string" },
                spatialZones: {
                  type: "object",
                  properties: {
                    foreground: { type: "string" },
                    midground: { type: "string" },
                    background: { type: "string" },
                  },
                  required: ["foreground", "midground", "background"],
                },
                movementPaths: { type: "string" },
                elevationAndScale: { type: "string" },
                defaultExtras: {
                  type: "string",
                  enum: [
                    "none",
                    "silhouetted-pedestrians",
                    "busy-street-market",
                    "patrolling-guards",
                    "tavern-guild-patrons",
                    "scholars-alchemists",
                    "distant-battle-troops",
                  ],
                },
                sheetMode: {
                  type: "string",
                  enum: ["single-establishing", "multi-angle-sheet"],
                },
                sheetModeReason: { type: "string" },
                angleDescriptions: {
                  type: "object",
                  properties: {
                    establishing: { type: "string" },
                    reverse: { type: "string" },
                    depth: { type: "string" },
                  },
                  required: ["establishing", "reverse", "depth"],
                },
                englishDesc: { type: "string" },
                englishLandmarks: { type: "string" },
              },
              required: [
                "id",
                "name",
                "compassLayout",
                "landmarks",
                "lightingDefault",
                "weatherAndTime",
                "materialsAndPalette",
                "stateChanges",
                "spatialZones",
                "movementPaths",
                "elevationAndScale",
                "defaultExtras",
                "sheetMode",
                "sheetModeReason",
                "angleDescriptions",
                "englishDesc",
                "englishLandmarks",
              ],
            },
          },
        },
        required: ["enrichedEnvironments"],
      };

      try {
        const aiRes = await runStructuredProvider<{
          enrichedEnvironments: Array<{
            id: string;
            name: string;
            compassLayout: string;
            landmarks: string;
            lightingDefault?: string;
            weatherAndTime?: string;
            materialsAndPalette?: string;
            stateChanges?: string;
            spatialZones: { foreground: string; midground: string; background: string };
            movementPaths: string;
            elevationAndScale: string;
            defaultExtras?: BackgroundExtras;
            sheetMode?: "single-establishing" | "multi-angle-sheet";
            sheetModeReason?: string;
            angleDescriptions?: { establishing: string; reverse: string; depth: string };
            englishDesc: string;
            englishLandmarks?: string;
          }>;
        }>(
          resolveProviderId(providerId),
          `أنت مهندس بيئات ومصمم مواقع لمانهوا وويب تون احترافية. تحكّم بذكاء في **جميع حقول بطاقة الموقع الـ 14** لتصبح مخططًا مكانيًا متكاملًا وموحّدًا دون تناقض:
- compassLayout: حدّد الجهات والمداخل والمخارج وتوزّع العناصر (شمال/جنوب/شرق/غرب).
- landmarks: المعالم الثابتة المميزة للموقع بالعربية.
- englishLandmarks: ترجمة إنجليزية معمارية صافية 100% لجميع المعالم الثابتة بدون أي كلمة عربية.
- spatialZones: قسّم الفضاء إلى foreground (أرضية وعناصر قريبة)، midground (بؤرة الصراع والكتل الوسطى)، background (المخارج والعمق البعيد).
- movementPaths: مسارات حركة الشخصيات، الممرات، السلالم، ونقاط الاختناق.
- elevationAndScale: ارتفاع السقف، الشرفات أو الانحدارات، والاتساع.
- lightingDefault و weatherAndTime و materialsAndPalette: وحّد **الزمن والطقس وحرارة الإضاءة** بدقة تامة بحيث لا يحدث أي تناقض بين الزوايا (ممنوع البرق الأصفر في زاوية مع ضباب هادئ في أخرى!).
- stateChanges: سجّل أثر الفصول التي رُصد فيها الموقع وتغيراته الزمنية.
- defaultExtras: اختر أنسب حشد/مارة من القائمة المحددة (اختر none للأماكن المهجورة/المغلقة/السرية).
- sheetMode و sheetModeReason: اختر تلقائيًا النمط الأنسب لكل موقع مع سبب عربي مختصر من سطر واحد:
  * "multi-angle-sheet" للمواقع الواسعة متعددة المداخل والمستويات (مثل محطة قطار، قصر، ساحة، جسر، نفق متصل، سوق، أرشيف ضخم).
  * "single-establishing" للمساحات الصغيرة أو المغلقة ذات زاوية تركيز واحدة (مثل حجرة صغيرة، مكتب، زنزانة، كشك).
- angleDescriptions: اكتب وصفاً بصرياً محدداً ومتسقاً **لكل زاوية من الزوايا الثلاث**:
  * establishing: ما يظهر في اللقطة التأسيسية العريضة (الأمام/الوسط/الخلفية/المدخل).
  * reverse: ما يظهر عند دوران الكاميرا 180° نحو الخلف/البوابة المقابلة (ثبات نفس المعالم دون انعكاس).
  * depth: ما يظهر على محور العمق/الممر أو الارتفاع بنفس الطقس وحرارة الإضاءة.
- englishDesc: وصف معماري إنجليزي غني بالطبقات الثلاث والخامات، **بطقس وإضاءة موحّدة تمامًا عبر كل الزوايا، بدون بشر، وبدون أي لافتات نصية أو حروف أو أرقام عشوائية**.
حافظ على هوية كل موقع واسمه.${shouldOverwrite ? " حدّث جميع الحقول لإزالة أي تناقض قديم." : " ابنِ على التفاصيل المخصّصة الموجودة ولا تحذفها دون سبب."}`,
          JSON.stringify(
            {
              projectTitle: projectTitle || "",
              worldTone: discovery?.tone || "",
              worldTwist: discovery?.worldTwist || "",
              stylePalette: styleProfile?.colorPaletteDesc || "",
              overwriteAll: shouldOverwrite,
              chaptersContext: Array.isArray(chaptersContext) ? chaptersContext.slice(0, 8) : [],
              environments: list.map((e) => ({
                id: e.id,
                name: e.name,
                compassLayout: e.compassLayout,
                landmarks: e.landmarks,
                lightingDefault: e.lightingDefault,
                weatherAndTime: e.weatherAndTime,
                materialsAndPalette: e.materialsAndPalette,
                stateChanges: e.stateChanges,
                defaultExtras: e.defaultExtras,
                sheetMode: e.sheetMode,
                englishDesc: e.englishDesc || "",
              })),
            },
            null,
            2,
          ),
          schema,
          "env-spatial-enrich-v2.0-full",
          runId ? String(runId) : undefined,
          "low",
          typeof modelOverride === "string" ? modelOverride : undefined,
        );

        const byId = new Map((aiRes.data?.enrichedEnvironments || []).map((x) => [x.id, x]));
        const merged = list.map((orig) => {
          const hit = byId.get(orig.id);
          const localBase = enrichEnvironmentDetailsLocally(orig, undefined, {
            overwriteAll: shouldOverwrite,
          });
          if (!hit) return localBase;
          const pickExtras: BackgroundExtras =
            hit.defaultExtras && allowedExtras.has(hit.defaultExtras)
              ? hit.defaultExtras
              : recommendEnvironmentExtras(orig.name, `${hit.landmarks || ""} ${hit.compassLayout || ""}`);
          const autoMode = recommendEnvironmentSheetMode(
            {
              name: orig.name,
              compassLayout: hit.compassLayout || orig.compassLayout,
              landmarks: hit.landmarks || orig.landmarks,
              movementPaths: hit.movementPaths || orig.movementPaths,
              elevationAndScale: hit.elevationAndScale || orig.elevationAndScale,
            },
            `${hit.weatherAndTime || ""} ${hit.lightingDefault || ""}`,
          );
          const pickedMode =
            hit.sheetMode === "single-establishing" || hit.sheetMode === "multi-angle-sheet"
              ? hit.sheetMode
              : autoMode.sheetMode;
          const preserveExisting = !shouldOverwrite;
          const isGeneric = (v: string | undefined, markers: string[]) =>
            !v?.trim() || markers.some((m) => v.trim().startsWith(m) || v.trim() === m);

          return {
            ...localBase,
            compassLayout:
              preserveExisting && !isGeneric(orig.compassLayout, ["مدخل رئيسي أمامي وعمق معماري متدرج"])
                ? orig.compassLayout
                : hit.compassLayout?.trim() || localBase.compassLayout,
            landmarks:
              preserveExisting && !isGeneric(orig.landmarks, ["معالم «", "معالم "])
                ? orig.landmarks
                : hit.landmarks?.trim() || localBase.landmarks,
            lightingDefault:
              preserveExisting && !isGeneric(orig.lightingDefault, ["إضاءة متوسطة متباينة"])
                ? orig.lightingDefault
                : hit.lightingDefault?.trim() || localBase.lightingDefault,
            weatherAndTime:
              preserveExisting && !isGeneric(orig.weatherAndTime, ["نهار معتدل", "وفق توقيت المشهد"])
                ? orig.weatherAndTime
                : hit.weatherAndTime?.trim() || localBase.weatherAndTime,
            materialsAndPalette:
              preserveExisting && !isGeneric(orig.materialsAndPalette, ["حدد الألوان والخامات"])
                ? orig.materialsAndPalette
                : hit.materialsAndPalette?.trim() || localBase.materialsAndPalette,
            stateChanges:
              preserveExisting && !isGeneric(orig.stateChanges, ["لا تغييرات بعد"])
                ? orig.stateChanges
                : hit.stateChanges?.trim() || localBase.stateChanges,
            spatialZones: {
              foreground:
                preserveExisting && orig.spatialZones?.foreground?.trim()
                  ? orig.spatialZones.foreground.trim()
                  : hit.spatialZones?.foreground?.trim() || localBase.spatialZones?.foreground || "",
              midground:
                preserveExisting && orig.spatialZones?.midground?.trim()
                  ? orig.spatialZones.midground.trim()
                  : hit.spatialZones?.midground?.trim() || localBase.spatialZones?.midground || "",
              background:
                preserveExisting && orig.spatialZones?.background?.trim()
                  ? orig.spatialZones.background.trim()
                  : hit.spatialZones?.background?.trim() || localBase.spatialZones?.background || "",
            },
            movementPaths:
              preserveExisting && orig.movementPaths?.trim()
                ? orig.movementPaths.trim()
                : hit.movementPaths?.trim() || localBase.movementPaths,
            elevationAndScale:
              preserveExisting && orig.elevationAndScale?.trim()
                ? orig.elevationAndScale.trim()
                : hit.elevationAndScale?.trim() || localBase.elevationAndScale,
            defaultExtras: shouldOverwrite || !orig.defaultExtras ? pickExtras : orig.defaultExtras,
            sheetMode: shouldOverwrite || !orig.sheetMode ? pickedMode : orig.sheetMode,
            sheetModeReason:
              shouldOverwrite || !orig.sheetModeReason?.trim()
                ? hit.sheetModeReason?.trim() || autoMode.reason
                : orig.sheetModeReason.trim(),
            angleDescriptions: {
              establishing:
                preserveExisting && orig.angleDescriptions?.establishing?.trim()
                  ? orig.angleDescriptions.establishing.trim()
                  : hit.angleDescriptions?.establishing?.trim() || localBase.angleDescriptions?.establishing || "",
              reverse:
                preserveExisting && orig.angleDescriptions?.reverse?.trim()
                  ? orig.angleDescriptions.reverse.trim()
                  : hit.angleDescriptions?.reverse?.trim() || localBase.angleDescriptions?.reverse || "",
              depth:
                preserveExisting && orig.angleDescriptions?.depth?.trim()
                  ? orig.angleDescriptions.depth.trim()
                  : hit.angleDescriptions?.depth?.trim() || localBase.angleDescriptions?.depth || "",
            },
            englishDesc:
              preserveExisting && orig.englishDesc?.trim()
                ? orig.englishDesc.trim()
                : hit.englishDesc?.trim() || localBase.englishDesc,
            englishLandmarks:
              preserveExisting && orig.englishLandmarks?.trim()
                ? orig.englishLandmarks.trim()
                : hit.englishLandmarks?.trim() || localBase.englishLandmarks,
          };
        });
        return res.json({ mode: "ai", environments: merged, provider: aiRes.provider, model: aiRes.model });
      } catch {
        const fallback = list.map((orig) =>
          enrichEnvironmentDetailsLocally(orig, undefined, { overwriteAll: shouldOverwrite }),
        );
        return res.json({ mode: "local", environments: fallback });
      }
    } catch (err) {
      sendProviderError(res, err);
    }
  });
}
