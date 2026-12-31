import {
  arePropsSemanticallyDuplicate,
  auditAndCleanStoryPropsAndVfx,
  classifyPropVsVfxCandidate,
} from "../bibleExtractor";
import {
  autoBindPanelsToChapterBible,
  resolveEnvironmentAngleForPanel,
  resolveImageAdapter,
} from "../chapterAutoBinder";
import { resolveGuardrails } from "../contentGuardrails";
import { assignDynamicBubbleStylesForPanel } from "../manhwaBubbleLibrary";
import { collectMissingMediaSetForPanels, isPanelMediaMissingOrBroken } from "../mediaHealth";
import { matchMotionRuleForPanel } from "../motionLibrary";
import { matchBestPoseReferenceForPanel } from "../poseLibrary";
import { inferGraspForText, shouldAttachPropImage } from "../precisionEngine";
import {
  compilePanelPrompt,
  prioritizePanelCharacters,
  resolveChapterSize,
} from "../promptCompiler";
import { toPureEnglishVisualText } from "../promptHygiene";
import { resolveProviderCapabilities } from "../providerCapabilities";
import { applyAutoReactionStickersToPanels } from "../reactionStickers";
import {
  derivePanelDirectionDefaults,
  enforceEditorialCutBudget,
  enforceWebtoonShotRhythm,
} from "../smartChapterDirector";
import {
  buildSceneAnchorsForChapter,
  classifyPanelLane,
  detectMissingSubLandmarksForChapter,
  resolveHybridPanelRoute,
  runNarrativeGateCheck,
} from "../smartAutomationRouter";
import { commitProjectToServer } from "../storeSync";
import { buildHybridRenderPlan } from "../studioCraftUpgrade";
import {
  checkV2AssetGuard,
  checkV2GenerationGuard,
  recordV2GenerationOutcome,
} from "../v2GenerationGuard";
import { inferDynamicPanelBackgroundExtras } from "../workflowAutoHeal";
import {
  doneSteps,
  getActiveDraftText,
  getFallbackReferenceDataUrl,
  postJson,
  replaceChapter,
  WorkflowApiError,
  WorkflowHardStopError,
} from "../workflowNodeHelpers";
import type {
  ChapterEntry,
  PanelQualityAudit,
  ScreenOverlaySpec,
  ScreenOverlayTemplate,
  StoryboardPanel,
  StructuredDraftBeat,
  TimelineMode,
} from "../../types/studio";
import type { NodeExecutionOutcome } from "./workflowDagExecutor";
import {
  alignDraftLandmarksWithProject,
  collectAndBindChapterPropCards,
  ensureChapter,
  generateAndVerifyCharacterRef,
  generateAndVerifyEnvironmentRef,
  generateAndVerifyPropHeroRef,
  generateAndVerifySubLandmarkRef,
} from "./workflowReferenceHelpers";
import type { WorkflowNodeContext } from "./runnerTypes";

export async function runStoryboardSplitterNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, upstreamInput, signal, startedAt, chapterNumber, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const preSplitAudit = auditAndCleanStoryPropsAndVfx(project);
  if (preSplitAudit.changed) {
    project = preSplitAudit.project;
  }

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const activeRev =
    ch.revisions.find((r) => r.id === ch.activeRevisionId) ||
    ch.revisions[ch.revisions.length - 1];
  const structuredBeats =
    Array.isArray(upstreamInput.structuredBeats) && upstreamInput.structuredBeats.length > 0
      ? (upstreamInput.structuredBeats as StructuredDraftBeat[])
      : activeRev?.structuredBeats;
  const draftText = String(upstreamInput.draftText || getActiveDraftText(ch) || "");
  if (!draftText.trim() && (!structuredBeats || structuredBeats.length === 0)) {
    throw new Error("يلزم وجود مسودة نصية أو نبضات مهيكلة للفصل قبل تقسيم اللوحات.");
  }
  const rawTargetPanelCount = Math.min(30, Math.max(4, Number(p.targetPanelCount ?? upstreamInput.targetPanelCount ?? 13)));
  const targetPanelCount = chapterNumber === 0 ? Math.min(12, Math.max(8, rawTargetPanelCount)) : rawTargetPanelCount;
  const data = await postJson<{
    panels?: Array<
      StoryboardPanel & {
        handsOnlyCharacterNames?: string[];
        activePropName?: string;
        screenOverlays?: ScreenOverlaySpec[];
      }
    >;
    data?: {
      panels?: Array<
        StoryboardPanel & {
          handsOnlyCharacterNames?: string[];
          activePropName?: string;
          screenOverlays?: ScreenOverlaySpec[];
        }
      >;
    };
  }>(
    "/api/studio/generate-storyboard",
    {
      chapterNumber,
      chapterPlan: ch.plan,
      structuredBeats,
      draftText,
      propCards: project.propCards || [],
      characters: project.characters,
      outfits: project.outfits,
      environments: project.environments,
      motionRules: project.motionRules,
      styleProfile: project.styleProfile,
      providerId: textProviderId,
      modelOverride: textModel,
      targetPanelCount,
      enableRagForNarrative: false,
    },
    signal,
  );
  const ALLOWED_OV = new Set<ScreenOverlayTemplate>([
    "chat",
    "call",
    "notification",
    "document",
    "map",
    "clock",
    "cctv",
    "news-feed",
    "comments-thread",
  ]);
  const rawReturned = data.panels || data.data?.panels || [];
  const rawPanels: StoryboardPanel[] = (Array.isArray(rawReturned) ? rawReturned : []).map((pan, idx) => {
    const handsIds = Array.isArray(pan.handsOnlyCharacterNames)
      ? pan.handsOnlyCharacterNames
          .map((nm) =>
            project.characters.find(
              (c) =>
                c.canonicalName.toLowerCase() === nm.trim().toLowerCase() ||
                c.canonicalName.toLowerCase().includes(nm.trim().toLowerCase()),
            )?.id,
          )
          .filter((id): id is string => Boolean(id))
      : pan.handsOnlyCharacterIds;
    const propNameClean = (pan.activePropName || "").trim();
    const isGenuineProp = propNameClean && classifyPropVsVfxCandidate(propNameClean).kind === "prop";
    const matchedProp = isGenuineProp
      ? (project.propCards || []).find(
          (pr) =>
            arePropsSemanticallyDuplicate(pr, { name: propNameClean }) ||
            pr.name.toLowerCase().includes(propNameClean.toLowerCase()),
        )
      : undefined;
    const timelineMode: TimelineMode =
      pan.timelineMode === "flashback" || pan.timelineMode === "future" || pan.timelineMode === "parallel"
        ? pan.timelineMode
        : "present";
    const overlays: ScreenOverlaySpec[] | undefined =
      Array.isArray(pan.screenOverlays) && pan.screenOverlays.length > 0
        ? pan.screenOverlays.slice(0, 2).map((ov, oIdx) => ({
            id: ov.id || `ov-wf-${Date.now()}-${idx}-${oIdx}`,
            template: ov.template && ALLOWED_OV.has(ov.template) ? ov.template : "chat",
            title: ov.title || undefined,
            bodyAr: ov.bodyAr || "",
            timestampText: ov.timestampText || undefined,
            xPercent: ov.xPercent ?? 56,
            yPercent: ov.yPercent ?? 12 + oIdx * 28,
            widthPercent: ov.widthPercent ?? 34,
            theme: ov.theme || "dark",
          }))
        : undefined;
    return {
      ...pan,
      id: pan.id || `pan-wf-${Date.now()}-${idx}`,
      orderIndex: pan.orderIndex || idx + 1,
      handsOnlyCharacterIds: handsIds && handsIds.length > 0 ? handsIds : undefined,
      offscreenCharacterNames: Array.isArray(pan.offscreenCharacterNames)
        ? pan.offscreenCharacterNames.filter(Boolean)
        : undefined,
      activePropId: pan.activePropId || matchedProp?.id,
      graspType: pan.graspType || (matchedProp ? inferGraspForText(pan.action || "") : undefined),
      timelineMode,
      screenOverlays: overlays,
    };
  });
  const bound = autoBindPanelsToChapterBible(project, chapterNumber, ch.plan, rawPanels);
  const styledPanels: StoryboardPanel[] = bound.panels.map((pan) => {
    const nextBubbles =
      p.autoAssignBubbles !== false
        ? assignDynamicBubbleStylesForPanel({
            bubbles: pan.bubbles || [],
            action: pan.action,
            colorMood: pan.colorMood,
            lighting: pan.lighting,
            shotType: pan.shotType,
            timelineMode: pan.timelineMode,
            genre: project.discovery?.primaryGenre,
          })
        : pan.bubbles;
    const matchedMotion = !pan.motionRuleId
      ? matchMotionRuleForPanel(project, pan)
      : undefined;
    const persistedMotionId =
      pan.motionRuleId ||
      (matchedMotion?.id &&
      (project.motionRules || []).some((r) => r.id === matchedMotion.id)
        ? matchedMotion.id
        : undefined);
    const matchedEnv = project.environments.find((e) => e.id === pan.environmentId);
    const matchedScene =
      ch.plan?.scenes && ch.plan.scenes.length > 0
        ? ch.plan.scenes[Math.min(ch.plan.scenes.length - 1, Math.max(0, (pan.sceneIndex || 1) - 1))]
        : undefined;
    const resolvedExtras =
      pan.backgroundExtras !== undefined
        ? pan.backgroundExtras
        : inferDynamicPanelBackgroundExtras(pan, matchedEnv, matchedScene);
    return {
      ...pan,
      bubbles: nextBubbles,
      motionRuleId: persistedMotionId,
      backgroundExtras: resolvedExtras,
    };
  });
  const directedPanels = applyAutoReactionStickersToPanels(
    enforceWebtoonShotRhythm(
      enforceEditorialCutBudget(
        styledPanels.map((pan, idx) => {
          const dirs = derivePanelDirectionDefaults(
            pan,
            idx > 0 ? styledPanels[idx - 1] : null,
          );
          return {
            ...pan,
            frameShape: pan.frameShape || dirs.frameShape,
            gutterTheme: pan.gutterTheme || dirs.gutterTheme,
            panelMoodMode: pan.panelMoodMode || dirs.panelMoodMode,
            transitionType: pan.transitionType || dirs.transitionType,
          };
        }),
      ),
    ),
    project,
  );
  const promptMap = new Map<string, string>();
  for (const pan of directedPanels) {
    const compiled = compilePanelPrompt(project, pan, { ...ch, panels: directedPanels });
    promptMap.set(pan.id, compiled.precisionPrompt || compiled.compactImagePrompt);
  }
  const nextCh: ChapterEntry = { ...ch, panels: directedPanels };
  project = replaceChapter(project, nextCh);
  return {
    output: {
      chapterNumber,
      panelsCount: directedPanels.length,
      boundCharactersCount: bound.boundCharactersCount,
      strippedGhostCount: bound.strippedGhostCount,
      auditIssuesCleaned: preSplitAudit.report.totalIssuesFixed,
      hasThreeAngleDirectives: project.environments.every((e) =>
        Boolean(e.angleDescriptions?.establishing && e.angleDescriptions?.reverse && e.angleDescriptions?.depth),
      ),
      panels: directedPanels.map((pan) => ({
        id: pan.id,
        orderIndex: pan.orderIndex,
        shotType: pan.shotType,
        action: pan.action,
        offscreenCharacterNames: pan.offscreenCharacterNames || [],
        bubblesCount: pan.bubbles?.length || 0,
        promptPreview: (promptMap.get(pan.id) || "").slice(0, 240),
      })),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "split-beats": `${styledPanels.length} لوحة`,
      "bind-refs": `ربط ${bound.boundCharactersCount} شخصية · استُبعد ${bound.strippedGhostCount} شبح`,
      "compile-prompts": "تم تجميع البرومبت والفقاعات والشاشات",
    }),
    itemCount: styledPanels.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runNarrativeGateNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  if (ch.panels.length === 0) {
    throw new Error("لا توجد لوحات في الفصل لفحص بوابة السرد.");
  }
  const anchors = buildSceneAnchorsForChapter(project, ch);
  const report = runNarrativeGateCheck(project, ch);
  if (report.status === "blocked" && p.overrideNarrativeGate) {
    report.status = "override";
    report.summaryAr = "تم تجاوز بوابة السرد يدوياً من إعدادات العقدة.";
  }
  const laneCounts = { reuse: 0, guided: 0, hero: 0 };
  const nextPanels = ch.panels.map((pan, idx) => {
    const lane = classifyPanelLane(pan, ch, idx);
    laneCounts[lane.lane] += 1;
    return {
      ...pan,
      renderLane: lane.lane,
      laneReasonAr: lane.reasonAr,
    };
  });
  const nextCh: ChapterEntry = {
    ...ch,
    sceneAnchors: anchors,
    narrativeGate: report,
    panels: nextPanels,
  };
  project = replaceChapter(project, nextCh);
  const blocked = p.enableNarrativeGate !== false && report.status === "blocked";
  return {
    output: {
      chapterNumber,
      gateStatus: report.status,
      summaryAr: report.summaryAr,
      anchorsCount: anchors.length,
      laneCounts,
      issues: report.issues,
    },
    updatedProject: project,
    activeOutputPort: blocked ? "blocked" : "pass",
    status: blocked ? "blocked" : "done",
    subSteps: doneSteps(node.subSteps, {
      "scene-anchors": `${anchors.length} مرساة مشهد`,
      "lane-classify": `Reuse:${laneCounts.reuse} · Guided:${laneCounts.guided} · Hero:${laneCounts.hero}`,
      "gate-verdict": blocked ? "محجوب: يحتاج مراجعة" : "تم التمرير بنجاح",
    }),
    itemCount: nextPanels.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runPanelImageRendererNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, chapterNumber, textProviderId, textModel } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  let ch = ensured.chapter;
  if (ch.panels.length === 0) {
    throw new Error("قسم الفصل إلى لوحات أولاً قبل توليد الصور.");
  }

  const imageProviderId = String(p.imageProviderId || project.selectedImageProviderId || "gemini-image");
  const resolvedAdapter = resolveImageAdapter(imageProviderId);
  const imageModel = String(p.imageModel || project.selectedImageModel || "");
  const guardrails = resolveGuardrails(project);

  // Step A: Align draft landmarks & detail sub-landmarks if any panel lacks subLandmark bindings
  const hasDraftForPanels = Boolean(getActiveDraftText(ch).trim());
  if (hasDraftForPanels && ch.panels.some((pan) => !pan.subLandmarkId)) {
    const aligned = await alignDraftLandmarksWithProject({
      project,
      chapter: ch,
      draftText: getActiveDraftText(ch),
      textProviderId,
      textModel,
      signal,
    });
    project = aligned.project;
    ch = project.chapters.find((c) => c.id === ch.id) || ch;
  }

  const preRenderAudit = auditAndCleanStoryPropsAndVfx(project);
  if (preRenderAudit.changed) {
    project = preRenderAudit.project;
    ch = project.chapters.find((c) => c.id === ch.id) || ch;
  }

  const rawMaxRender = Math.min(60, Math.max(1, Number(p.maxPanelsToRender) || 13));
  const maxRender = chapterNumber === 0 ? Math.min(rawMaxRender, 12) : rawMaxRender;
  const renderMode = String(p.renderMode || "hybrid-2x");
  const filterMode = String(p.panelFilter || "missing-only");
  const missingMediaDirect =
    filterMode === "missing-only"
      ? await collectMissingMediaSetForPanels(ch.panels, signal)
      : new Set<string>();
  let targets = ch.panels
    .filter((pan) => {
      if (filterMode === "missing-only") return isPanelMediaMissingOrBroken(pan, missingMediaDirect);
      if (filterMode === "hero-only") return pan.renderLane === "hero" || pan.panelFormat === "splash";
      return true;
    })
    .slice(0, maxRender);

  // Step B: Hard Reference Gate — never draw a panel blind without required character/env/detail refs!
  if (imageProviderId !== "gemini-web-bridge" && p.enforceReferenceGate !== false) {
    const reqCharIds = new Set<string>();
    const reqEnvIds = new Set<string>();
    for (const pan of targets) {
      for (const c of prioritizePanelCharacters(project, pan)) reqCharIds.add(c.id);
      if (pan.environmentId) reqEnvIds.add(pan.environmentId);
    }
    const missingCharRefs = Array.from(reqCharIds).filter(
      (cid) => !project.characters.find((c) => c.id === cid)?.portraitUrl,
    ).length;
    const missingEnvRefs = Array.from(reqEnvIds).filter(
      (eid) => !project.environments.find((e) => e.id === eid)?.referenceUrl,
    ).length;
    if (missingCharRefs + missingEnvRefs > 0) {
      const refGateBudget = await checkV2AssetGuard({
        projectId: project.id,
        chapterId: ch.id,
        scope: "panel_ref_gate",
        estimatedTotalUsd: (missingCharRefs + missingEnvRefs) * 0.04,
        signal,
      });
      if (!refGateBudget.skipped && refGateBudget.budgetBlocked) {
        throw new WorkflowHardStopError(
          refGateBudget.budgetMessage || "توقف توليد المراجع الوقائي لتجاوز سقف ميزانية المشروع.",
          project,
          422,
          true,
        );
      }
    }
    for (const cid of reqCharIds) {
      if (signal?.aborted) break;
      const char = project.characters.find((c) => c.id === cid);
      if (char && !char.portraitUrl) {
        project = await generateAndVerifyCharacterRef({
          project,
          char,
          chapterNumber,
          resolvedAdapter,
          imageModel,
          guardrails,
          signal,
        });
      }
    }
    for (const eid of reqEnvIds) {
      if (signal?.aborted) break;
      const env = project.environments.find((e) => e.id === eid);
      if (env && !env.referenceUrl) {
        const envGenRes = await generateAndVerifyEnvironmentRef({
          project,
          env,
          resolvedAdapter,
          imageModel,
          guardrails,
          signal,
        });
        project = envGenRes.project;
      }
    }
    ch = project.chapters.find((c) => c.id === ch.id) || ch;
    const missingSubsGate = detectMissingSubLandmarksForChapter(project, ch);
    for (const item of missingSubsGate) {
      if (signal?.aborted) break;
      const env = project.environments.find((e) => e.id === item.envId);
      if (!env) continue;
      const existingSub = (env.subLandmarks || []).find(
        (s) => s.id === item.subLandmark.id || s.name === item.subLandmark.name,
      );
      if (existingSub?.referenceUrl) continue;
      project = await generateAndVerifySubLandmarkRef({
        project,
        env,
        subLandmark: existingSub || item.subLandmark,
        resolvedAdapter,
        imageModel,
        guardrails,
        signal,
      });
    }
    ch = project.chapters.find((c) => c.id === ch.id) || ch;
    const propGateState = collectAndBindChapterPropCards(project, ch);
    project = propGateState.project;
    ch = propGateState.chapter;
    for (const propId of propGateState.usedPropIds.slice(0, 6)) {
      if (signal?.aborted) break;
      const propObj = (project.propCards || []).find((pr) => pr.id === propId);
      if (!propObj || propObj.heroImageUrl) continue;
      project = await generateAndVerifyPropHeroRef({
        project,
        prop: propObj,
        resolvedAdapter,
        imageModel,
        guardrails,
        signal,
      });
    }
    ch = project.chapters.find((c) => c.id === ch.id) || ch;
    targets = targets.map((t) => ch.panels.find((item) => item.id === t.id) || t);
  }

  // Pre-register chapter, panels, environments, propCards, and subLandmarks on server disk BEFORE image-preview writes
  await commitProjectToServer(project, "pre-panel-render");

  let currentPanels = [...ch.panels];
  let renderedCount = 0;
  let qcPassedCount = 0;
  let qcRescuedCount = 0;
  let failedCount = 0;
  let v2CacheHits = 0;
  let v2BlockedCount = 0;
  const estimatedCostPerPanelUsd = imageProviderId === "gemini-web-bridge" ? 0 : 0.04;
  const v2Guard = await checkV2GenerationGuard({
    projectId: project.id,
    chapterId: ch.id,
    panelIds: targets.map((t) => t.id),
    estimatedCostPerPanelUsd,
    maxChars: 900,
    signal,
  });

  const renderedPanels: Array<{ id: string; orderIndex: number; imageUrl?: string; qcScore?: number; error?: string }> = [];

  if (!v2Guard.skipped) {
    // 1. Serve $0 cached panels immediately (works even if budget is exhausted!)
    if (v2Guard.cachedPanels.length > 0) {
      const cachedById = new Map(v2Guard.cachedPanels.map((c) => [c.panelId, c]));
      currentPanels = currentPanels.map((item) => {
        const hit = cachedById.get(item.id);
        if (!hit) return item;
        v2CacheHits += 1;
        renderedCount += 1;
        renderedPanels.push({ id: item.id, orderIndex: item.orderIndex, imageUrl: hit.mediaUrl });
        return {
          ...item,
          imageUrl: hit.mediaUrl,
          imageUpdatedAt: new Date().toISOString(),
          adapterUsed: "v2-cache",
          gateStatus: "generated",
          verifiedBinarySaved: true,
          savedImageCall: true,
        };
      });
      project = replaceChapter(project, { ...ch, panels: currentPanels });
      ch = project.chapters.find((c) => c.id === ch.id) || ch;
      for (const hit of v2Guard.cachedPanels) {
        void recordV2GenerationOutcome({
          projectId: project.id,
          chapterId: ch.id,
          panelId: hit.panelId,
          cacheKey: hit.cacheKey,
          providerId: "v2-cache",
          model: "sqlite-content-hash",
          outcome: "cached",
          mediaUrl: hit.mediaUrl,
          costUsd: 0,
          savedUsd: estimatedCostPerPanelUsd,
          note: "إعادة استخدام مجانية ($0) من كاش النواة v2",
        });
      }
      targets = targets.filter((t) => !cachedById.has(t.id));
    }

    // 2. Hard continuity gate: skip broken panels at $0 before spending
    if (p.enforceV2PreflightGate !== false && v2Guard.blockedPanels.length > 0) {
      const blockedIds = new Set(v2Guard.blockedPanels.map((b) => b.panelId));
      v2BlockedCount = blockedIds.size;
      targets = targets.filter((t) => !blockedIds.has(t.id));
    }

    // 3. Hard project budget cap: halt uncached paid calls immediately
    if (v2Guard.budgetBlocked && targets.length > 0 && estimatedCostPerPanelUsd > 0) {
      const partialProject = replaceChapter(project, { ...ch, panels: currentPanels });
      throw new WorkflowHardStopError(
        v2Guard.budgetMessage || "تم إيقاف التوليد لتجاوز سقف ميزانية المشروع.",
        partialProject,
        422,
        true,
      );
    }
  }

  if (imageProviderId === "gemini-web-bridge") {
    for (const pan of targets) {
      if (signal?.aborted) break;
      const compiled = compilePanelPrompt(project, pan, ch);
      const prioritizedChars = prioritizePanelCharacters(project, pan).slice(0, 3);
      const references: Array<{
        name: string;
        kind: "character" | "environment" | "prop" | "subLandmark" | "pose";
        url: string;
      }> = prioritizedChars.map((c) => ({
        name: c.canonicalName,
        kind: "character" as const,
        url: c.portraitUrl || getFallbackReferenceDataUrl(c.canonicalName, "character"),
      }));
      const env = project.environments.find((e) => e.id === pan.environmentId);
      const chosenAngle = resolveEnvironmentAngleForPanel(
        pan.shotType,
        pan.cameraAngle,
        pan.blockingAxis,
        pan.action,
        pan.environmentAngle,
      );
      if (env) {
        references.push({
          name: `${env.name}-${chosenAngle}`,
          kind: "environment",
          url: env.referenceAngles?.[chosenAngle] || env.referenceUrl || getFallbackReferenceDataUrl(env.name, "environment"),
        });
        const subLm = pan.subLandmarkId
          ? env.subLandmarks?.find((sl) => sl.id === pan.subLandmarkId)
          : undefined;
        if (subLm?.referenceUrl) {
          references.push({
            name: subLm.name,
            kind: "subLandmark",
            url: subLm.referenceUrl,
          });
        }
      }
      if (pan.activePropId) {
        const prop = (project.propCards || []).find((pr) => pr.id === pan.activePropId);
        if (prop) {
          references.push({
            name: prop.name,
            kind: "prop",
            url: prop.heroImageUrl || getFallbackReferenceDataUrl(prop.name, "prop"),
          });
        }
      }
      const matchedPose = matchBestPoseReferenceForPanel(project, pan, prioritizedChars[0]?.id);
      if (matchedPose?.url) {
        references.push({
          name: matchedPose.label || matchedPose.name,
          kind: "pose",
          url: matchedPose.url,
        });
      }
      const dialogueSummary = (pan.bubbles || [])
        .map((b) => `${b.speaker}: ${b.text}`)
        .join("\n");
      const scriptSummary = [
        `Panel #${pan.orderIndex} (${pan.shotType} · ${pan.cameraAngle})`,
        pan.action,
        pan.poseDirective ? `Pose: ${pan.poseDirective}` : "",
        dialogueSummary ? `Dialogues:\n${dialogueSummary}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      await postJson(
        "/api/bridge/jobs",
        {
          projectId: project.id,
          chapterId: ch.id,
          panelId: pan.id,
          panelOrder: pan.orderIndex,
          prompt: compiled.precisionPrompt || compiled.structuredText,
          compactPrompt: compiled.compactImagePrompt,
          negativePrompt: compiled.precisionNegative || compiled.negativePrompt,
          scriptSummary,
          aspectRatio: pan.panelFormat === "wide" ? "16:9" : pan.panelFormat === "square" ? "1:1" : "2:3",
          references,
        },
        signal,
      );
      renderedCount += 1;
    }
    return {
      output: {
        chapterNumber,
        renderedCount,
        mode: "gemini-web-bridge",
        note: `أُرسلت ${renderedCount} لوحة إلى طابور جسر المتصفح الشامل بنجاح.`,
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "done",
      subSteps: doneSteps(node.subSteps, {
        "prep-batches": `${renderedCount} لوحة مستهدفة`,
        "render-pass": `أُرسلت ${renderedCount} لوحة إلى جسر المتصفح الشامل`,
        "check-quality": "جاهزة للتنفيذ التلقائي عبر الإضافة",
      }),
      itemCount: renderedCount,
      durationMs: Date.now() - startedAt,
    };
  }

  const inspectRenderedPanel = async (
    panState: StoryboardPanel,
    imgUrl: string,
    charRefsPayload: Array<{ id: string; name: string; url: string; sheetLayout?: string; entityType?: string }>,
    envRefPayload: { id: string; name: string; url: string; sheetMode?: string; angleKey?: string; alreadySingleAngle?: boolean } | null,
    subRefPayload: { id: string; name: string; url: string } | null,
    compiledBundle: ReturnType<typeof compilePanelPrompt>,
    retryCountValue: number,
  ): Promise<{ audit: PanelQualityAudit; recommendedRecovery: string } | null> => {
    try {
      const qcRes = await postJson<{
        ok?: boolean;
        audit?: PanelQualityAudit;
        recommendedRecovery?: string;
      }>(
        "/api/studio/inspect-panel",
        {
          panelImageUrl: imgUrl,
          projectId: project.id,
          chapterId: ch.id,
          panelId: panState.id,
          characterReferences: charRefsPayload,
          environmentReference: envRefPayload,
          subLandmarkReference: subRefPayload,
          expectedOutfitSummary: compiledBundle.outfitLockSummary || "",
          expectedLandmarks: compiledBundle.mandatoryLandmarks || [],
          physicsMode: compiledBundle.physicsMode || "grounded",
          actionText: panState.action || "",
          poseDirective: panState.poseDirective || "",
          handAndPropAction: panState.handAndPropAction || "",
          retryCount: retryCountValue,
        },
        signal,
      );
      if (qcRes.audit) {
        return {
          audit: qcRes.audit,
          recommendedRecovery: qcRes.recommendedRecovery || "none",
        };
      }
      return null;
    } catch (qcErr) {
      if (qcErr instanceof WorkflowApiError && qcErr.creditExhausted) {
        throw new WorkflowHardStopError(
          `توقف الفحص البصري فوراً عند اللوحة ${panState.orderIndex} بسبب نفاد الرصيد أو الحصة (${qcErr.status}): ${qcErr.message}`,
          replaceChapter(project, { ...ch, panels: currentPanels }),
          qcErr.status,
          true,
        );
      }
      return null;
    }
  };

  let pairedSavedCount = 0;
  const hybridPlan =
    renderMode === "hybrid-2x"
      ? buildHybridRenderPlan(targets, "hybrid-2x")
      : buildHybridRenderPlan(targets, "single");
  const singleTargets: StoryboardPanel[] = [];

  for (const job of hybridPlan.jobs) {
    if (signal?.aborted) break;
    if (job.kind === "single") {
      singleTargets.push(job.panel);
      continue;
    }
    const [leftPan, rightPan] = job.panels;
    try {
      const stripRes = await postJson<{
        ok?: boolean;
        gutterSafetyPassed?: boolean;
        modelUsed?: string;
        updatedPanels?: Array<{
          id: string;
          orderIndex: number;
          imageUrl: string;
          imageUpdatedAt: string;
          width: number;
          height: number;
        }>;
      }>(
        "/api/studio/generate-panel-strip",
        {
          projectId: project.id,
          chapterId: ch.id,
          panelIds: [leftPan.id, rightPan.id],
          adapterOverride: resolvedAdapter,
          modelOverride: imageModel || undefined,
        },
        signal,
      );
      if (
        stripRes.ok &&
        stripRes.gutterSafetyPassed &&
        Array.isArray(stripRes.updatedPanels) &&
        stripRes.updatedPanels.length === 2
      ) {
        const byId = new Map(stripRes.updatedPanels.map((u) => [u.id, u]));
        currentPanels = currentPanels.map((item) => {
          const hit = byId.get(item.id);
          if (!hit) return item;
          return {
            ...item,
            imageUrl: hit.imageUrl,
            imageUpdatedAt: hit.imageUpdatedAt || new Date().toISOString(),
            naturalWidth: hit.width,
            naturalHeight: hit.height,
            modelUsed: stripRes.modelUsed || item.modelUsed,
            adapterUsed: "panel-strip-2x",
            gateStatus: "generated",
            verifiedBinarySaved: true,
            savedImageCall: item.id === rightPan.id,
          };
        });
        renderedCount += 2;
        pairedSavedCount += 1;
        project = replaceChapter(project, { ...ch, panels: currentPanels });
        await commitProjectToServer(project, `panel-strip:${leftPan.orderIndex}-${rightPan.orderIndex}`);
        for (const hit of stripRes.updatedPanels) {
          renderedPanels.push({
            id: hit.id,
            orderIndex: hit.orderIndex,
            imageUrl: hit.imageUrl,
          });
          const compiledMeta = v2Guard.compiledByPanelId[hit.id];
          if (compiledMeta?.cacheKey) {
            void recordV2GenerationOutcome({
              projectId: project.id,
              chapterId: ch.id,
              panelId: hit.id,
              cacheKey: compiledMeta.cacheKey,
              providerId: resolvedAdapter,
              model: stripRes.modelUsed || imageModel || "panel-strip-2x",
              outcome: "charged",
              mediaUrl: hit.imageUrl,
              inputTokens: compiledMeta.estimatedTokens,
              costUsd: hit.id === leftPan.id ? estimatedCostPerPanelUsd : 0,
              savedUsd: hit.id === rightPan.id ? estimatedCostPerPanelUsd : 0,
              note: "توليد شريط ثنائي 2x",
            });
          }
        }
        continue;
      }
    } catch (stripErr) {
      if (stripErr instanceof WorkflowApiError && stripErr.creditExhausted) {
        const partialProject = replaceChapter(project, { ...ch, panels: currentPanels });
        throw new WorkflowHardStopError(
          `توقف التوليد الهجين فوراً عند اللوحتين ${leftPan.orderIndex}-${rightPan.orderIndex} بسبب نفاد الرصيد (${stripErr.status}): ${stripErr.message}`,
          partialProject,
          stripErr.status,
          true,
        );
      }
    }
    singleTargets.push(leftPan, rightPan);
  }

  for (const pan of singleTargets) {
    if (signal?.aborted) break;
    const routeDecision = resolveHybridPanelRoute(pan, ch, imageProviderId, {
      enableHybridRouting: p.enableHybridRouting !== false,
      economicalSplitOnly: Boolean(p.hybridEconomicalSplit),
      fallbackImageModel: imageModel,
    });
    const activeAdapter = routeDecision.adapter;
    const activeModel = routeDecision.modelOverride ?? (activeAdapter === resolvedAdapter ? imageModel : undefined);
    const activeCaps = resolveProviderCapabilities(activeAdapter, activeModel);

    const compiled = compilePanelPrompt(project, pan, ch);
    const prioritizedChars = prioritizePanelCharacters(project, pan).slice(0, Math.max(1, activeCaps.maxImageRefs));
    const characterReferences = prioritizedChars
      .filter((c) => Boolean(c.portraitUrl))
      .map((c) => ({
        id: c.id,
        name: c.canonicalName,
        url: c.portraitUrl!,
        sheetLayout: c.sheetLayout || "turnaround-4",
        entityType: c.entityType || "human",
      }));
    const env = project.environments.find((e) => e.id === pan.environmentId);
    const chosenEnvAngle = resolveEnvironmentAngleForPanel(
      pan.shotType,
      pan.cameraAngle,
      pan.blockingAxis,
      pan.action,
      pan.environmentAngle,
    );
    const angleCropUrl = env?.referenceAngles?.[chosenEnvAngle];
    const environmentReference = env?.referenceUrl
      ? {
          id: env.id,
          name: env.name,
          url: angleCropUrl || env.referenceUrl,
          sheetMode: env.sheetMode || "multi-angle-sheet",
          angleKey: chosenEnvAngle,
          alreadySingleAngle: Boolean(angleCropUrl),
        }
      : null;
    const matchedSceneForSub =
      ch.plan?.scenes && ch.plan.scenes.length > 0
        ? ch.plan.scenes[Math.min(ch.plan.scenes.length - 1, Math.max(0, (pan.sceneIndex || 1) - 1))]
        : undefined;
    const scopedSubLms = env?.subLandmarks || [];
    const sceneBoundIds = matchedSceneForSub?.sideLandmarkIds || [];
    const activeSubLandmark =
      (pan.subLandmarkId ? scopedSubLms.find((sl) => sl.id === pan.subLandmarkId) : undefined) ||
      scopedSubLms.find((sl) =>
        `${pan.action || ""} ${pan.englishVisualPrompt || ""}`.toLowerCase().includes(sl.name.toLowerCase()),
      ) ||
      (sceneBoundIds.length > 0 ? scopedSubLms.find((sl) => sceneBoundIds.includes(sl.id)) : undefined);
    const subLandmarkReference =
      activeSubLandmark?.referenceUrl
        ? { id: activeSubLandmark.id, name: activeSubLandmark.name, url: activeSubLandmark.referenceUrl }
        : null;
    const matchedPropCard =
      (pan.activePropId &&
        (project.propCards || []).find((pr) => pr.id === pan.activePropId)) ||
      (project.propCards || []).find((pr) =>
        `${pan.action} ${pan.handAndPropAction || ""}`
          .toLowerCase()
          .includes(pr.name.toLowerCase()),
      ) ||
      null;
    const propReference =
      matchedPropCard?.heroImageUrl && (shouldAttachPropImage(pan, matchedPropCard) || Boolean(pan.activePropId))
        ? {
            id: matchedPropCard.id,
            name: matchedPropCard.name,
            url: matchedPropCard.heroImageUrl,
          }
        : null;
    const matchedPose = matchBestPoseReferenceForPanel(project, pan, prioritizedChars[0]?.id);
    const poseReference = matchedPose
      ? { id: matchedPose.id, name: matchedPose.name, url: matchedPose.url }
      : null;
    const panCastSet = new Set((pan.characterIds || []).filter(Boolean));
    const hasCastOverlap = (candidate: StoryboardPanel): boolean => {
      const candCast = (candidate.characterIds || []).filter(Boolean);
      if (panCastSet.size === 0 && candCast.length === 0) return true;
      if (panCastSet.size === 0 || candCast.length === 0) return false;
      return candCast.some((cid) => panCastSet.has(cid));
    };
    const prevSameScenePanel = routeDecision.requiresPreviousPanelRef
      ? currentPanels
          .filter(
            (item) =>
              item.sceneIndex === pan.sceneIndex &&
              item.orderIndex < pan.orderIndex &&
              Boolean(item.imageUrl) &&
              hasCastOverlap(item),
          )
          .sort((a, b) => b.orderIndex - a.orderIndex)[0]
      : undefined;
    const previousPanelReference = prevSameScenePanel?.imageUrl
      ? { orderIndex: prevSameScenePanel.orderIndex, url: prevSameScenePanel.imageUrl }
      : null;

    const aspectRatio =
      pan.panelFormat === "wide"
        ? "16:9"
        : pan.panelFormat === "square"
          ? "1:1"
          : pan.panelFormat === "tall" || pan.panelFormat === "splash"
            ? "9:16"
            : "2:3";
    try {
      const imgRes = await postJson<{
        imageUrl?: string;
        model?: string;
        verifiedBinarySaved?: boolean;
        verifiedBytes?: number;
      }>(
        "/api/providers/image-preview",
        {
          adapter: activeAdapter,
          modelOverride: activeModel,
          promptMode: "precision",
          prompt: compiled.precisionPrompt || compiled.structuredText,
          compactPrompt: compiled.precisionPrompt || compiled.compactImagePrompt,
          negativePrompt: compiled.precisionNegative || compiled.negativePrompt,
          size: resolveChapterSize(ch.standardSize).openaiSize,
          aspectRatio,
          shotType: pan.shotType || "",
          cameraAngle: pan.cameraAngle || "",
          seed: pan.seed,
          strictReferenceLock: project.strictReferenceLock ?? true,
          characterReferences,
          environmentReference,
          subLandmarkReference,
          propReference,
          poseReference,
          previousPanelReference,
          styleReference: project.artStyleReferenceUrl
            ? { name: "Art Style Reference", url: project.artStyleReferenceUrl }
            : null,
          guardrails,
          persistTarget: {
            projectId: project.id,
            kind: "panel-image",
            chapterId: ch.id,
            entityId: pan.id,
          },
        },
        signal,
      );
      const binaryVerified =
        Boolean(imgRes.imageUrl) &&
        imgRes.verifiedBinarySaved !== false &&
        (imgRes.verifiedBytes == null || imgRes.verifiedBytes > 0);
      if (!binaryVerified) {
        throw new WorkflowHardStopError(
          `توقف مسار العمل: اللوحة ${pan.orderIndex} لم تُحفظ كملف صورة صالح على القرص.`,
          replaceChapter(project, {
            ...ch,
            panels: currentPanels.map((item) =>
              item.id === pan.id
                ? { ...item, verifiedBinarySaved: false, lastRenderError: "لم تُرجع صورة صالحة على القرص" }
                : item,
            ),
          }),
          502,
          false,
        );
      }
      renderedCount += 1;
      const now = new Date().toISOString();
      let updatedPanelState: StoryboardPanel = {
        ...pan,
        imageUrl: imgRes.imageUrl!,
        imageUpdatedAt: now,
        modelUsed: imgRes.model || activeModel || pan.modelUsed,
        gateStatus: "generated",
        verifiedBinarySaved: true,
        verifiedBytes: imgRes.verifiedBytes,
        lastRenderError: undefined,
        lastProviderStatus: 200,
        hybridProviderUsed:
          activeAdapter === "gemini-image"
            ? "gemini-image"
            : activeAdapter === "cloudflare-ai"
              ? "cloudflare-ai"
              : "other",
      };
      currentPanels = currentPanels.map((item) => (item.id === pan.id ? updatedPanelState : item));

      // Automated Visual QC + Corrective Auto-Redraw & Escalation
      if (p.enableVisualQc !== false) {
        const qc1 = await inspectRenderedPanel(
          updatedPanelState,
          updatedPanelState.imageUrl!,
          characterReferences,
          environmentReference,
          subLandmarkReference,
          compiled,
          updatedPanelState.autoRetryCount || 0,
        );
        if (qc1?.audit) {
          updatedPanelState = {
            ...updatedPanelState,
            qualityAudit: qc1.audit,
            retryBoostHint: qc1.audit.retryBoostHint || updatedPanelState.retryBoostHint,
          };
          currentPanels = currentPanels.map((item) => (item.id === pan.id ? updatedPanelState : item));

          const needsRescue =
            (qc1.audit.verdict === "fail" ||
              qc1.audit.score < 70 ||
              qc1.audit.counts?.landmarksMatch === false) &&
            (updatedPanelState.autoRetryCount || 0) < 1;

          if (needsRescue) {
            const rescueHint = toPureEnglishVisualText(
              qc1.audit.retryBoostHint ||
                "Enforce exact locked landmarks, clear hand-prop contact, zero extra fingers or coat swaps",
              "Enforce exact locked landmarks and clean single character anatomy",
            );
            const rescueInputPanel: StoryboardPanel = {
              ...updatedPanelState,
              autoRetryCount: 1,
              retryBoostHint: rescueHint,
            };
            let rescuedUrl: string | undefined;
            let rescuedModel: string | undefined;
            let rescuedBytes: number | undefined;
            let rescuedAdapter = activeAdapter;

            if (
              qc1.recommendedRecovery === "split-pass" &&
              pan.characterIds.length >= 2
            ) {
              try {
                const splitRes = await postJson<{ ok?: boolean; imageUrl?: string }>(
                  "/api/studio/panel-split-pass",
                  { projectId: project.id, chapterId: ch.id, panelId: pan.id },
                  signal,
                );
                if (splitRes.ok && splitRes.imageUrl) {
                  rescuedUrl = splitRes.imageUrl;
                  rescuedModel = "split-pass-compositor";
                }
              } catch (splitErr) {
                if (splitErr instanceof WorkflowApiError && splitErr.creditExhausted) {
                  throw new WorkflowHardStopError(
                    `توقف التصحيح التلقائي فوراً عند اللوحة ${pan.orderIndex} بسبب نفاد الرصيد (${splitErr.status}): ${splitErr.message}`,
                    replaceChapter(project, { ...ch, panels: currentPanels }),
                    splitErr.status,
                    true,
                  );
                }
              }
            }

            if (!rescuedUrl) {
              rescuedAdapter =
                activeAdapter === "cloudflare-ai" ? "gemini-image" : activeAdapter;
              const rescueModelOverride =
                rescuedAdapter === "gemini-image" ? "gemini-3.1-flash-lite-image" : activeModel;
              const rescueCompiled = compilePanelPrompt(project, rescueInputPanel, ch);
              const rescueRes = await postJson<{
                imageUrl?: string;
                model?: string;
                verifiedBinarySaved?: boolean;
                verifiedBytes?: number;
              }>(
                "/api/providers/image-preview",
                {
                  adapter: rescuedAdapter,
                  modelOverride: rescueModelOverride,
                  promptMode: "precision",
                  prompt: rescueCompiled.precisionPrompt || rescueCompiled.structuredText,
                  compactPrompt: rescueCompiled.precisionPrompt || rescueCompiled.compactImagePrompt,
                  negativePrompt: rescueCompiled.precisionNegative || rescueCompiled.negativePrompt,
                  size: resolveChapterSize(ch.standardSize).openaiSize,
                  aspectRatio,
                  shotType: pan.shotType || "",
                  cameraAngle: pan.cameraAngle || "",
                  seed: (pan.seed || 42) + 17,
                  strictReferenceLock: project.strictReferenceLock ?? true,
                  characterReferences,
                  environmentReference,
                  subLandmarkReference,
                  propReference,
                  poseReference,
                  previousPanelReference: null,
                  guardrails,
                  persistTarget: {
                    projectId: project.id,
                    kind: "panel-image",
                    chapterId: ch.id,
                    entityId: pan.id,
                  },
                },
                signal,
              );
              if (
                !rescueRes.imageUrl ||
                rescueRes.verifiedBinarySaved === false ||
                (rescueRes.verifiedBytes != null && rescueRes.verifiedBytes <= 0)
              ) {
                throw new WorkflowHardStopError(
                  `فشل التصحيح التلقائي للوحة ${pan.orderIndex} في حفظ صورة صالحة على القرص.`,
                  replaceChapter(project, { ...ch, panels: currentPanels }),
                  502,
                  false,
                );
              }
              rescuedUrl = rescueRes.imageUrl;
              rescuedModel = rescueRes.model || rescueModelOverride;
              rescuedBytes = rescueRes.verifiedBytes;
            }

            if (rescuedUrl) {
              qcRescuedCount += 1;
              updatedPanelState = {
                ...rescueInputPanel,
                imageUrl: rescuedUrl,
                imageUpdatedAt: new Date().toISOString(),
                modelUsed: rescuedModel || updatedPanelState.modelUsed,
                verifiedBinarySaved: true,
                verifiedBytes: rescuedBytes ?? updatedPanelState.verifiedBytes,
                hybridProviderUsed:
                  rescuedAdapter === "gemini-image"
                    ? "gemini-image"
                    : rescuedAdapter === "cloudflare-ai"
                      ? "cloudflare-ai"
                      : "other",
              };
              const qc2 = await inspectRenderedPanel(
                updatedPanelState,
                rescuedUrl,
                characterReferences,
                environmentReference,
                subLandmarkReference,
                compilePanelPrompt(project, updatedPanelState, ch),
                1,
              );
              if (qc2?.audit) {
                updatedPanelState = {
                  ...updatedPanelState,
                  qualityAudit: qc2.audit,
                  gateStatus: qc2.audit.verdict === "pass" ? "accepted" : "retried",
                };
              } else {
                updatedPanelState = { ...updatedPanelState, gateStatus: "retried" };
              }
              currentPanels = currentPanels.map((item) => (item.id === pan.id ? updatedPanelState : item));
            }
          } else if (qc1.audit.verdict === "pass") {
            qcPassedCount += 1;
            updatedPanelState = { ...updatedPanelState, gateStatus: "accepted" };
            currentPanels = currentPanels.map((item) => (item.id === pan.id ? updatedPanelState : item));
          }
        }
      }

      project = replaceChapter(project, { ...ch, panels: currentPanels });
      await commitProjectToServer(project, `panel:${pan.orderIndex}`);
      renderedPanels.push({
        id: pan.id,
        orderIndex: pan.orderIndex,
        imageUrl: updatedPanelState.imageUrl || undefined,
        qcScore: updatedPanelState.qualityAudit?.score,
      });
      const compiledMeta = v2Guard.compiledByPanelId[pan.id];
      if (compiledMeta?.cacheKey && updatedPanelState.imageUrl) {
        void recordV2GenerationOutcome({
          projectId: project.id,
          chapterId: ch.id,
          panelId: pan.id,
          cacheKey: compiledMeta.cacheKey,
          providerId: activeAdapter,
          model: updatedPanelState.modelUsed || activeModel || "image",
          outcome: "charged",
          mediaUrl: updatedPanelState.imageUrl,
          inputTokens: compiledMeta.estimatedTokens,
          costUsd: estimatedCostPerPanelUsd,
          savedUsd: 0,
          note: `توليد اللوحة #${pan.orderIndex}`,
        });
      }
    } catch (err) {
      if (err instanceof WorkflowHardStopError) throw err;
      failedCount += 1;
      const apiErr = err instanceof WorkflowApiError ? err : null;
      const msg = err instanceof Error ? err.message : "فشل التوليد";
      const savedPartialPanels = currentPanels.map((item) =>
        item.id === pan.id
          ? {
              ...item,
              verifiedBinarySaved: false,
              lastRenderError: msg,
              lastProviderStatus: apiErr?.status,
            }
          : item,
      );
      const partialProject = replaceChapter(project, { ...ch, panels: savedPartialPanels });
      throw new WorkflowHardStopError(
        apiErr?.creditExhausted
          ? `توقف التوليد فوراً عند اللوحة ${pan.orderIndex} بسبب نفاد الرصيد أو الحصة (${apiErr.status}): ${msg}`
          : `توقف التوليد فوراً عند اللوحة ${pan.orderIndex}: ${msg}`,
        partialProject,
        apiErr?.status,
        apiErr?.creditExhausted,
      );
    }
  }

  const nextCh: ChapterEntry = { ...ch, panels: currentPanels };
  project = replaceChapter(project, nextCh);
  return {
    output: {
      chapterNumber,
      targetsCount: targets.length,
      renderedCount,
      pairedSavedCount,
      renderMode,
      qcPassedCount,
      qcRescuedCount,
      failedCount,
      v2CacheHits,
      v2BlockedCount,
      renderedPanels,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "select-panels": `${targets.length} لوحة (كاش $0: ${v2CacheHits} · محجوبة قبل الصرف: ${v2BlockedCount})`,
      "alloc-refs":
        pairedSavedCount > 0
          ? `توجيه هجين: وُفّر ${pairedSavedCount} طلب عبر أشرطة ثنائية`
          : `توجيه هجين: ${resolvedAdapter}`,
      "render-exec": `تم توليد ${renderedCount} صورة · تصحيح تلقائي: ${qcRescuedCount}`,
    }),
    itemCount: renderedCount,
    durationMs: Date.now() - startedAt,
  };
}
