import { auditAndCleanStoryPropsAndVfx, enrichEnvironmentDetailsLocally } from "../bibleExtractor";
import { packAssetsIntoDynamicSheets, packPropsIntoDynamicSheets } from "../assetSheetPacker";
import {
  compileCharacterSheetPrompt,
  compileEnvironmentSheetPrompt,
  resolveImageAdapter,
} from "../chapterAutoBinder";
import { resolveGuardrails } from "../contentGuardrails";
import { computeChapterPresenceSummary } from "../draftBeatNormalizer";
import { evaluateCharacterExpressionsNeed } from "../expressionsDecision";
import { toPureEnglishVisualText } from "../promptHygiene";
import { detectMissingSubLandmarksForChapter } from "../smartAutomationRouter";
import { commitProjectToServer } from "../storeSync";
import { checkV2AssetGuard, recordV2GenerationOutcome } from "../v2GenerationGuard";
import { resolvePropEnglishCue } from "../workflowAutoHeal";
import {
  doneSteps,
  getActiveDraftText,
  postJson,
  replaceChapter,
  WorkflowApiError,
  WorkflowHardStopError,
} from "../workflowNodeHelpers";
import type { StudioProject, SubLandmarkRef } from "../../types/studio";
import type { NodeExecutionOutcome } from "./workflowDagExecutor";
import {
  alignDraftLandmarksWithProject,
  collectAndBindChapterPropCards,
  ensureChapter,
  generateAndVerifyCharacterExpressionsRef,
  generateAndVerifyCharacterRef,
  generateAndVerifyEnvironmentRef,
  generateAndVerifyPropHeroRef,
  generateAndVerifySubLandmarkRef,
} from "./workflowReferenceHelpers";
import type { WorkflowNodeContext } from "./runnerTypes";

export async function runReferenceGeneratorNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, chapterNumber, textProviderId, textModel, imageProviderId, imageModel } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const hasDraft = ch.revisions.length > 0 && Boolean(getActiveDraftText(ch).trim());
  if (p.requireDraftLock !== false && !hasDraft) {
    return {
      output: {
        chapterNumber,
        skipped: true,
        reason: "يجب إنشاء مسودة الفصل والاتساق أولاً لتحديد الشخصيات الحاضرة والمواقع المستخدمة قبل توليد صور المراجع.",
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "warning",
      subSteps: doneSteps(node.subSteps, {
        "check-lock": "لا توجد مسودة بعد — تم الحجب الوقائي",
        "gen-char-refs": "تم التجاوز",
        "gen-env-refs": "تم التجاوز",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }

  // Align draft events & extract dynamic detail sub-landmarks BEFORE generating reference assets
  const activeDraftForAlign = getActiveDraftText(ch);
  const alignedBeforeRefs = await alignDraftLandmarksWithProject({
    project,
    chapter: ch,
    draftText: activeDraftForAlign,
    textProviderId,
    textModel,
    signal,
  });
  project = alignedBeforeRefs.project;

  // Smart audit & filter before committing or spending image API calls (dedupes props/VFX/envs/sub-landmarks + backfills 3-angles)
  const preRefAudit = auditAndCleanStoryPropsAndVfx(project);
  if (preRefAudit.changed) {
    project = preRefAudit.project;
  }
  const alignedCh = project.chapters.find((c) => c.id === ch.id) || ch;

  // Commit project immediately so any new subLandmarks/environments exist on server before persistImageTargetToStore runs
  await commitProjectToServer(project, "pre-ref-gen");

  const presence = computeChapterPresenceSummary(project, alignedCh);
  const targetCharIds =
    p.onlyPresentCast !== false
      ? presence.presentCharacterIds
      : project.characters.map((c) => c.id);
  const targetEnvIds = presence.usedEnvironmentIds.length > 0
    ? presence.usedEnvironmentIds
    : project.environments.slice(0, 2).map((e) => e.id);

  const alreadyReadyChars = targetCharIds.filter((cid) => Boolean(project.characters.find((c) => c.id === cid)?.portraitUrl)).length;
  const alreadyReadyEnvs = targetEnvIds.filter((eid) => Boolean(project.environments.find((e) => e.id === eid)?.referenceUrl)).length;

  const resolvedAdapter = resolveImageAdapter(imageProviderId);
  const guardrails = resolveGuardrails(project);
  if (imageProviderId !== "gemini-web-bridge") {
    const missingCharCount =
      p.generateCharacters !== false
        ? targetCharIds.filter((cid) => !project.characters.find((c) => c.id === cid)?.portraitUrl).length
        : 0;
    const missingEnvCount =
      p.generateEnvironments !== false
        ? targetEnvIds.filter((eid) => !project.environments.find((e) => e.id === eid)?.referenceUrl).length
        : 0;
    const estAssetCalls = Math.max(0, missingCharCount + missingEnvCount);
    if (estAssetCalls > 0) {
      const refBudgetGuard = await checkV2AssetGuard({
        projectId: project.id,
        chapterId: alignedCh.id,
        scope: "reference_generator",
        estimatedTotalUsd: estAssetCalls * 0.04,
        signal,
      });
      if (!refBudgetGuard.skipped && refBudgetGuard.budgetBlocked) {
        throw new WorkflowHardStopError(
          refBudgetGuard.budgetMessage || "توقف توليد المراجع لتجاوز سقف ميزانية المشروع.",
          project,
          422,
          true,
        );
      }
    }
  }
  let charRefsGen = 0;
  let expressionsRefsGen = 0;
  const expressionsDecisions: Array<{ name: string; needed: boolean; reasonAr: string }> = [];
  let envRefsGen = 0;
  let splitCount = 0;

  if (p.generateCharacters !== false) {
    for (const cid of targetCharIds) {
      if (signal?.aborted) break;
      const char = project.characters.find((c) => c.id === cid);
      if (!char) continue;
      if (!char.portraitUrl) {
        if (imageProviderId === "gemini-web-bridge") {
          const sheet = compileCharacterSheetPrompt(project, char, chapterNumber);
          await postJson(
            "/api/bridge/jobs",
            {
              projectId: project.id,
              chapterId: alignedCh.id,
              panelId: `char-${char.id}`,
              panelOrder: 0,
              prompt: sheet.prompt,
              compactPrompt: sheet.compactPrompt,
              negativePrompt: sheet.negativePrompt,
              aspectRatio: sheet.aspectRatio || "1:1",
              references: [],
            },
            signal,
          );
          charRefsGen += 1;
        } else {
          project = await generateAndVerifyCharacterRef({
            project,
            char,
            chapterNumber,
            resolvedAdapter,
            imageModel,
            guardrails,
            signal,
          });
          charRefsGen += 1;
        }
      }

      // Smart post-draft check: generate a dedicated 6-expression sheet ONLY for lead / emotional characters
      if (p.autoGenerateExpressionsSheet !== false && !signal?.aborted) {
        const latestChar = project.characters.find((c) => c.id === cid);
        if (latestChar) {
          const decision = evaluateCharacterExpressionsNeed(alignedCh, latestChar);
          expressionsDecisions.push({
            name: latestChar.canonicalName,
            needed: decision.needed,
            reasonAr: decision.reasonAr,
          });
          if (decision.needed) {
            if (imageProviderId === "gemini-web-bridge") {
              const exprSheet = compileCharacterSheetPrompt(
                project,
                latestChar,
                chapterNumber,
                "expressions-sheet",
              );
              await postJson(
                "/api/bridge/jobs",
                {
                  projectId: project.id,
                  chapterId: alignedCh.id,
                  panelId: `char-expr-${latestChar.id}`,
                  panelOrder: 0,
                  prompt: exprSheet.prompt,
                  compactPrompt: exprSheet.compactPrompt,
                  negativePrompt: exprSheet.negativePrompt,
                  aspectRatio: exprSheet.aspectRatio || "16:9",
                  references: [],
                },
                signal,
              );
              expressionsRefsGen += 1;
            } else {
              const exprRes = await generateAndVerifyCharacterExpressionsRef({
                project,
                char: latestChar,
                chapterNumber,
                resolvedAdapter,
                imageModel,
                guardrails,
                signal,
              });
              project = exprRes.project;
              if (exprRes.generated) expressionsRefsGen += 1;
            }
          }
        }
      }
    }
  }

  if (p.generateEnvironments !== false) {
    // Ensure target environments always persist complete 3-angle (establishing/reverse/depth) specs before ref compilation
    let envAnglesUpdated = false;
    const enrichedEnvs = project.environments.map((e) => {
      if (!targetEnvIds.includes(e.id)) return e;
      const ad = e.angleDescriptions;
      const complete =
        ad?.establishing?.includes("EN:") &&
        ad?.reverse?.includes("EN:") &&
        ad?.depth?.includes("EN:");
      if (complete) return e;
      envAnglesUpdated = true;
      return enrichEnvironmentDetailsLocally(e, project);
    });
    if (envAnglesUpdated) {
      project = { ...project, environments: enrichedEnvs };
    }

    for (const eid of targetEnvIds) {
      if (signal?.aborted) break;
      const env = project.environments.find((e) => e.id === eid);
      if (!env || env.referenceUrl) continue;
      if (imageProviderId === "gemini-web-bridge") {
        const envSheet = compileEnvironmentSheetPrompt(project, env);
        await postJson(
          "/api/bridge/jobs",
          {
            projectId: project.id,
            chapterId: alignedCh.id,
            panelId: `env-${env.id}`,
            panelOrder: 0,
            prompt: envSheet.prompt,
            compactPrompt: envSheet.compactPrompt,
            negativePrompt: envSheet.negativePrompt,
            aspectRatio: envSheet.aspectRatio || "16:9",
            references: [],
          },
          signal,
        );
        envRefsGen += 1;
        continue;
      }
      const envGenRes = await generateAndVerifyEnvironmentRef({
        project,
        env,
        resolvedAdapter,
        imageModel,
        guardrails,
        signal,
      });
      project = envGenRes.project;
      splitCount += envGenRes.splitAdded;
      envRefsGen += 1;
    }
  }

  // Auto-extract & generate ALL missing scene/draft Sub-Landmarks
  let subLandmarksGen = 0;
  if (p.generateEnvironments !== false && imageProviderId !== "gemini-web-bridge") {
    const missingSubLandmarks = detectMissingSubLandmarksForChapter(project, alignedCh);
    const packedPlans = packAssetsIntoDynamicSheets(
      missingSubLandmarks,
      toPureEnglishVisualText(
        project.styleProfile?.lineworkAndTone || "",
        "Clean modern Korean manhwa / webtoon cel-shaded ink art style",
      ),
    );

    for (const plan of packedPlans) {
      if (signal?.aborted) break;
      if (plan.itemCount === 1) {
        const single = missingSubLandmarks.find((m) => m.subLandmark.id === plan.items[0].id);
        const parentEnv = single ? project.environments.find((e) => e.id === single.envId) : undefined;
        if (!single || !parentEnv) continue;
        project = await generateAndVerifySubLandmarkRef({
          project,
          env: parentEnv,
          subLandmark: single.subLandmark,
          resolvedAdapter,
          imageModel,
          guardrails,
          signal,
        });
        subLandmarksGen += 1;
        continue;
      }

      let slicedApplied = false;
      try {
        const sheetSize = plan.recommendedSize;
        const imgRes = await postJson<{
          imageUrl?: string;
          verifiedBinarySaved?: boolean;
        }>(
          "/api/providers/image-preview",
          {
            adapter: resolvedAdapter,
            modelOverride: imageModel,
            prompt: plan.promptEn,
            compactPrompt: plan.promptEn,
            negativePrompt:
              "people, person, character, readable text, letters, labels, numbers, watermark, speech bubbles",
            size: sheetSize,
            aspectRatio: plan.aspectRatio,
            guardrails,
          },
          signal,
        );
        if (imgRes.imageUrl && imgRes.verifiedBinarySaved !== false) {
          const sliceRes = await postJson<{
            ok?: boolean;
            gutterSafetyPassed?: boolean;
            urls?: string[];
          }>(
            "/api/studio/slice-grid",
            {
              imageDataUrl: imgRes.imageUrl,
              itemCount: plan.itemCount,
              targetWidth: 800,
            },
            signal,
          );
          if (
            sliceRes.ok &&
            sliceRes.gutterSafetyPassed !== false &&
            Array.isArray(sliceRes.urls) &&
            sliceRes.urls.length >= plan.itemCount
          ) {
            for (let si = 0; si < plan.items.length; si++) {
              const packedItem = plan.items[si];
              const orig = missingSubLandmarks.find((m) => m.subLandmark.id === packedItem.id);
              if (!orig) continue;
              const frameUrl = sliceRes.urls[si];
              const lockedSub: SubLandmarkRef = {
                ...orig.subLandmark,
                englishDesc: packedItem.englishDesc,
                descriptionEn: packedItem.englishDesc,
                referenceUrl: frameUrl,
                locked: true,
                isDetailRef: true,
                sheetGroupId: plan.sheetGroupId,
                sheetSlotIndex: si,
              };
              project = {
                ...project,
                environments: project.environments.map((e) => {
                  if (e.id !== orig.envId) return e;
                  const prevSubs = e.subLandmarks || [];
                  const exists = prevSubs.some((s) => s.id === lockedSub.id || s.name === lockedSub.name);
                  return {
                    ...e,
                    subLandmarks: exists
                      ? prevSubs.map((s) =>
                          s.id === lockedSub.id || s.name === lockedSub.name ? lockedSub : s,
                        )
                      : [...prevSubs, lockedSub],
                  };
                }),
              };
              subLandmarksGen += 1;
            }
            slicedApplied = true;
            await commitProjectToServer(project).catch((commitErr) => {
              console.warn("[reference_generator] failed to commit sliced sub-landmarks:", commitErr);
            });
          }
        }
      } catch (err) {
        if (err instanceof WorkflowHardStopError) throw err;
        if (err instanceof WorkflowApiError && err.creditExhausted) {
          throw new WorkflowHardStopError(
            `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${err.status}) أثناء توليد ورقة المعالم الفرعية: ${err.message}`,
            project,
            err.status,
            true,
          );
        }
        console.warn("[reference_generator] packed sub-landmark sheet failed, falling back:", err);
      }

      if (!slicedApplied) {
        for (const packedItem of plan.items) {
          if (signal?.aborted) break;
          const orig = missingSubLandmarks.find((m) => m.subLandmark.id === packedItem.id);
          const parentEnv = orig ? project.environments.find((e) => e.id === orig.envId) : undefined;
          if (!orig || !parentEnv) continue;
          project = await generateAndVerifySubLandmarkRef({
            project,
            env: parentEnv,
            subLandmark: orig.subLandmark,
            resolvedAdapter,
            imageModel,
            guardrails,
            signal,
          });
          subLandmarksGen += 1;
        }
      }
    }
  }

  // Auto-extract & generate ALL missing scene/draft Props (dynamic 1x1–2x2 studio packing)
  let propRefsGen = 0;
  const boundPropsState = collectAndBindChapterPropCards(
    project,
    project.chapters.find((c) => c.id === alignedCh.id) || alignedCh,
  );
  project = boundPropsState.project;
  if (imageProviderId !== "gemini-web-bridge") {
    const missingProps: Array<{
      id: string;
      name: string;
      englishDesc: string;
    }> = [];
    for (const propId of boundPropsState.usedPropIds.slice(0, 12)) {
      if (signal?.aborted) break;
      let propObj = (project.propCards || []).find((pr) => pr.id === propId);
      if (!propObj || propObj.heroImageUrl) continue;

      const semanticCue = resolvePropEnglishCue({
        name: propObj.name,
        canonicalDescAr: propObj.canonicalDescAr,
        canonicalDescEn: propObj.canonicalDescEn,
      });
      let resolvedDescEn = semanticCue.cueEn;
      let resolvedGrasp = propObj.defaultGrasp || semanticCue.inferredGrasp;
      if (semanticCue.needsAiTranslation) {
        try {
          const aiDesc = await postJson<{ canonicalDescEn?: string; defaultGrasp?: string }>(
            "/api/studio/describe-prop",
            { name: propObj.name, canonicalDescAr: propObj.canonicalDescAr },
            signal,
          );
          if (aiDesc.canonicalDescEn?.trim()) {
            resolvedDescEn = aiDesc.canonicalDescEn.trim();
            const validGrasp = aiDesc.defaultGrasp as NonNullable<StudioProject["propCards"]>[number]["defaultGrasp"] | undefined;
            if (validGrasp) resolvedGrasp = validGrasp;
          }
        } catch {
          // Keep local cue fallback
        }
      }
      if (
        (resolvedDescEn && resolvedDescEn !== propObj.canonicalDescEn) ||
        (resolvedGrasp && resolvedGrasp !== propObj.defaultGrasp)
      ) {
        propObj = {
          ...propObj,
          ...(resolvedDescEn ? { canonicalDescEn: resolvedDescEn } : {}),
          ...(resolvedGrasp ? { defaultGrasp: resolvedGrasp } : {}),
        };
        project = {
          ...project,
          propCards: (project.propCards || []).map((pr) => (pr.id === propObj!.id ? propObj! : pr)),
        };
      }

      missingProps.push({
        id: propObj.id,
        name: propObj.name,
        englishDesc: toPureEnglishVisualText(
          resolvedDescEn || propObj.canonicalDescEn || "",
          "distinctive single story prop object",
        ),
      });
    }

    const propPlans = packPropsIntoDynamicSheets(
      missingProps,
      toPureEnglishVisualText(
        project.styleProfile?.lineworkAndTone || "",
        "Clean modern Korean manhwa / webtoon cel-shaded ink art style",
      ),
    );

    for (const plan of propPlans) {
      if (signal?.aborted) break;
      if (plan.itemCount === 1) {
        const propObj = (project.propCards || []).find((pr) => pr.id === plan.items[0].id);
        if (!propObj) continue;
        project = await generateAndVerifyPropHeroRef({
          project,
          prop: propObj,
          resolvedAdapter,
          imageModel,
          guardrails,
          signal,
        });
        propRefsGen += 1;
        continue;
      }

      let slicedPropsApplied = false;
      try {
        const imgRes = await postJson<{
          imageUrl?: string;
          verifiedBinarySaved?: boolean;
        }>(
          "/api/providers/image-preview",
          {
            adapter: resolvedAdapter,
            modelOverride: imageModel,
            prompt: plan.promptEn,
            compactPrompt: plan.promptEn,
            negativePrompt:
              "hands, fingers, person, character, text, labels, numbers, watermark, cluttered background, overlapping objects",
            size: plan.recommendedSize,
            aspectRatio: plan.aspectRatio,
            strictReferenceLock: false,
            guardrails,
          },
          signal,
        );
        if (imgRes.imageUrl && imgRes.verifiedBinarySaved !== false) {
          const sliceRes = await postJson<{
            ok?: boolean;
            gutterSafetyPassed?: boolean;
            urls?: string[];
          }>(
            "/api/studio/slice-grid",
            {
              imageDataUrl: imgRes.imageUrl,
              itemCount: plan.itemCount,
              targetWidth: 768,
            },
            signal,
          );
          if (
            sliceRes.ok &&
            sliceRes.gutterSafetyPassed !== false &&
            Array.isArray(sliceRes.urls) &&
            sliceRes.urls.length >= plan.itemCount
          ) {
            for (let si = 0; si < plan.items.length; si++) {
              const packedItem = plan.items[si];
              const frameUrl = sliceRes.urls[si];
              project = {
                ...project,
                propCards: (project.propCards || []).map((pr) =>
                  pr.id === packedItem.id
                    ? { ...pr, heroImageUrl: frameUrl, useRefInCloseUp: true }
                    : pr,
                ),
              };
              propRefsGen += 1;
            }
            slicedPropsApplied = true;
            await commitProjectToServer(project).catch((commitErr) => {
              console.warn("[reference_generator] failed to commit sliced props:", commitErr);
            });
          }
        }
      } catch (err) {
        if (err instanceof WorkflowHardStopError) throw err;
        if (err instanceof WorkflowApiError && err.creditExhausted) {
          throw new WorkflowHardStopError(
            `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${err.status}) أثناء توليد ورقة الأدوات: ${err.message}`,
            project,
            err.status,
            true,
          );
        }
        console.warn("[reference_generator] packed prop sheet failed, falling back:", err);
      }

      if (!slicedPropsApplied) {
        for (const packedItem of plan.items) {
          if (signal?.aborted) break;
          const propObj = (project.propCards || []).find((pr) => pr.id === packedItem.id);
          if (!propObj) continue;
          project = await generateAndVerifyPropHeroRef({
            project,
            prop: propObj,
            resolvedAdapter,
            imageModel,
            guardrails,
            signal,
          });
          propRefsGen += 1;
        }
      }
    }
  }

  const freshCh = project.chapters.find((c) => c.id === alignedCh.id) || alignedCh;
  project = replaceChapter(project, {
    ...freshCh,
    referenceLock: {
      lockedAt: new Date().toISOString(),
      draftRevisionId: freshCh.activeRevisionId,
      presentCharacterIds: presence.presentCharacterIds,
      offscreenCharacterNames: presence.offscreenCharacterNames,
      usedEnvironmentIds: presence.usedEnvironmentIds,
      extractedPropsCount: Math.max(presence.requiredPropNames.length, boundPropsState.usedPropIds.length),
    },
  });

  const totalPaidRefs = charRefsGen + expressionsRefsGen + envRefsGen + subLandmarksGen + propRefsGen;
  if (totalPaidRefs > 0) {
    const isBridge = imageProviderId === "gemini-web-bridge";
    void recordV2GenerationOutcome({
      projectId: project.id,
      chapterId: alignedCh.id,
      cacheKey: `refs:${alignedCh.id}:${Date.now()}`,
      providerId: isBridge ? "universal-web-bridge" : resolvedAdapter,
      model: imageModel || resolvedAdapter,
      outcome: "charged",
      costUsd: isBridge ? 0 : totalPaidRefs * 0.04,
      savedUsd: isBridge ? totalPaidRefs * 0.04 : 0,
      note: `توليد مراجع الفصل ${chapterNumber} (${totalPaidRefs} أصل)`,
    });
  }

  return {
    output: {
      chapterNumber,
      source: presence.source,
      presentCharacterCount: presence.presentCharacterIds.length,
      offscreenExcluded: presence.offscreenCharacterNames,
      usedEnvironmentCount: targetEnvIds.length,
      generatedCharacterRefs: charRefsGen,
      generatedExpressionsSheets: expressionsRefsGen,
      expressionsDecisions,
      generatedEnvironmentRefs: envRefsGen,
      generatedSubLandmarks: subLandmarksGen,
      generatedPropRefs: propRefsGen,
      splitAngleSheets: splitCount,
      auditIssuesCleaned: preRefAudit.report.totalIssuesFixed,
      threeAngleReadyEnvsCount: targetEnvIds.filter((eid) => {
        const env = project.environments.find((e) => e.id === eid);
        const ad = env?.angleDescriptions;
        return Boolean(ad?.establishing && ad?.reverse && ad?.depth);
      }).length,
      note: charRefsGen === 0 && expressionsRefsGen === 0 && envRefsGen === 0 && subLandmarksGen === 0 && propRefsGen === 0
        ? "جميع صور الشخصيات والمواقع والمعالم والمقتنيات جاهزة ومتحققة — تم التمرير للوحات."
        : imageProviderId === "gemini-web-bridge"
          ? "تم إرسال أوراق الشخصيات وتعابير الوجه المطلوبة والبيئات الناقصة إلى طابور جسر المتصفح بنجاح."
          : "تم توليد والتحقق الفعلي من حفظ مراجع الشخصيات وتعابير الوجه المطلوبة والمواقع والمعالم والمقتنيات بنجاح.",
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "check-lock": `حاضرون: ${presence.presentCharacterIds.length} · مستبعدون: ${presence.offscreenCharacterNames.length}`,
      "gen-char-refs": charRefsGen > 0 || expressionsRefsGen > 0
        ? (imageProviderId === "gemini-web-bridge"
            ? `أُرسلت ${charRefsGen} شخصية + ${expressionsRefsGen} تعابير للجسر`
            : `تم توليد ${charRefsGen} شخصية + ${expressionsRefsGen} ورقة تعابير`)
        : `كل أوراق الشخصيات الحاضرة جاهزة (${alreadyReadyChars})`,
      "gen-env-refs": envRefsGen > 0
        ? (imageProviderId === "gemini-web-bridge" ? `أُرسلت ${envRefsGen} ورقة بيئة لجسر المتصفح` : `تم توليد ${envRefsGen} ورقة بيئة`)
        : `كل أوراق المواقع جاهزة (${alreadyReadyEnvs})`,
    }),
    itemCount: charRefsGen + expressionsRefsGen + envRefsGen + propRefsGen,
    durationMs: Date.now() - startedAt,
  };
}

export async function runPoseBankGeneratorNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, chapterNumber, imageModel } = ctx;
  let project = ctx.project;

  const char =
    project.characters.find((c) => c.id === String(p.characterId || "").trim()) ||
    project.characters.find((c) => Boolean(c.portraitUrl)) ||
    project.characters[0];
  if (!char) {
    throw new Error("أضف أو استخرج شخصية واحدة على الأقل قبل توليد بنك الوضعيات.");
  }
  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const poseGuard = await checkV2AssetGuard({
    projectId: project.id,
    chapterId: ensured.chapter.id,
    scope: "pose_bank_generator",
    estimatedTotalUsd: 0.04,
    signal,
  });
  if (!poseGuard.skipped && poseGuard.budgetBlocked) {
    throw new WorkflowHardStopError(
      poseGuard.budgetMessage || "توقف توليد بنك الوضعيات لتجاوز سقف ميزانية المشروع.",
      project,
      422,
      true,
    );
  }
  const chapterContextText = [
    ensured.chapter.plan?.objective,
    ...(ensured.chapter.plan?.scenes || []).map((s) => `${s.title} ${s.conflict} ${s.locationName}`),
    ...(ensured.chapter.panels || []).map((pan) => `${pan.action} ${pan.handAndPropAction || ""}`),
  ]
    .filter(Boolean)
    .join(" ");
  const data = await postJson<{
    asset?: NonNullable<StudioProject["poseAssets"]>[number];
  }>(
    "/api/studio/generate-pose-bank",
    {
      projectId: project.id,
      characterId: char.id,
      chapterId: ensured.chapter.id,
      category: String(p.category || "auto"),
      sceneContextText: chapterContextText,
      graspType: String(p.graspType || "rest"),
      poseCount: Math.min(6, Math.max(4, Number(p.poseCount) || 4)),
      modelOverride: imageModel,
    },
    signal,
  );
  if (data.asset) {
    project = {
      ...project,
      poseAssets: [data.asset, ...(project.poseAssets || []).filter((a) => a.id !== data.asset!.id)],
      updatedAt: new Date().toISOString(),
    };
    void recordV2GenerationOutcome({
      projectId: project.id,
      chapterId: ensured.chapter.id,
      cacheKey: `pose-bank:${char.id}:${ensured.chapter.id}:${data.asset.id}`,
      providerId: "gemini-image",
      model: imageModel || "gemini-3.1-flash-lite-image",
      outcome: "charged",
      mediaUrl: data.asset.sheetUrl,
      costUsd: 0.04,
      note: `بنك وضعيات: ${char.canonicalName} (${data.asset.poses?.length || 0})`,
    });
  }
  return {
    output: {
      characterName: char.canonicalName,
      assetId: data.asset?.id,
      sheetUrl: data.asset?.sheetUrl,
      itemsCount: data.asset?.poses?.length || 0,
      items: data.asset?.poses || [],
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "select-char": char.canonicalName,
      "gen-sheet": "تم توليد شبكة الوضعيات",
      cutouts: `${data.asset?.poses?.length || 0} شرائح مقصوصة`,
    }),
    itemCount: data.asset?.poses?.length || 0,
    durationMs: Date.now() - startedAt,
  };
}

export async function runEnvAngleSplitterNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt } = ctx;
  let project = ctx.project;

  const env =
    project.environments.find((e) => e.id === String(p.environmentId || "").trim()) ||
    project.environments.find((e) => Boolean(e.referenceUrl)) ||
    project.environments[0];
  if (!env || !env.referenceUrl) {
    return {
      output: {
        skipped: true,
        reason: "لا توجد بيئة تحتوي على صورة مرجعية لتقسيم زواياها بعد.",
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "warning",
      subSteps: doneSteps(node.subSteps, {
        "pick-env": env?.name || "بدون صورة مرجعية",
        "split-3": "تم التجاوز",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }
  const data = await postJson<{
    angles?: { establishing: string; reverse: string; depth: string; splitAt: string };
  }>(
    "/api/environments/split-angles",
    {
      referenceUrl: env.referenceUrl,
      projectId: project.id,
      environmentId: env.id,
    },
    signal,
  );
  const enrichedEnv = enrichEnvironmentDetailsLocally(env, project);
  if (data.angles || enrichedEnv !== env) {
    project = {
      ...project,
      environments: project.environments.map((e) =>
        e.id === env.id
          ? {
              ...enrichedEnv,
              ...(data.angles ? { referenceAngles: data.angles } : {}),
            }
          : e,
      ),
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    output: {
      environmentName: env.name,
      angles: data.angles,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "pick-env": env.name,
      "split-3": "Establishing · Reverse · Depth",
    }),
    itemCount: 3,
    durationMs: Date.now() - startedAt,
  };
}
