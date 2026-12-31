import { applyAutoArtDirectionAndRhythmFix } from "../artDirectionEngine";
import { auditAndCleanStoryPropsAndVfx } from "../bibleExtractor";
import { resolveBridgeStripBudgetPlan, selectBridgeTargetPanels } from "../bridgeStripHelpers";
import { resolveEnvironmentAngleForPanel } from "../chapterAutoBinder";
import { collectMissingMediaSetForPanels, isPanelMediaMissingOrBroken } from "../mediaHealth";
import { buildThreePanelSequencePrompt } from "../panelStripPrompt";
import { matchBestPoseReferenceForPanel } from "../poseLibrary";
import { shouldAttachPropImage } from "../precisionEngine";
import { compilePanelPrompt, prioritizePanelCharacters } from "../promptCompiler";
import { allocateSmartBeatBudget, derivePanelDirectionDefaults } from "../smartChapterDirector";
import { commitProjectToServer } from "../storeSync";
import { checkV2GenerationGuard, recordV2GenerationOutcome } from "../v2GenerationGuard";
import {
  cancelOrphanBridgeJobs,
  doneSteps,
  postJson,
  replaceChapter,
} from "../workflowNodeHelpers";
import type { NodeExecutionOutcome } from "./workflowDagExecutor";
import { ensureChapter } from "./workflowReferenceHelpers";
import type { WorkflowNodeContext } from "./runnerTypes";

export async function runGeminiWebBridgeNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const preBridgeAudit = auditAndCleanStoryPropsAndVfx(project);
  if (preBridgeAudit.changed) {
    project = preBridgeAudit.project;
  }

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  if (ch.panels.length === 0) {
    throw new Error("قسم الفصل إلى لوحات أولاً قبل إرسالها لجسر المتصفح الشامل.");
  }
  const expandSinglePanelsTo3x = Boolean(p.expandSinglePanelsTo3x);
  const smartAdaptiveHeroRouting =
    typeof p.smartAdaptiveHeroRouting === "boolean"
      ? p.smartAdaptiveHeroRouting
      : true;
  const alreadyExpanded = ch.panels.some((x) => x.id.startsWith("pan-ext-"));
  const stripPlan = resolveBridgeStripBudgetPlan({
    chapterNumber,
    stripModeRaw: p.stripMode,
    expandSinglePanelsTo3x,
    stripTargetPanelsRaw: p.stripTargetPanels,
    maxPanelsToQueueRaw: p.maxPanelsToQueue,
    currentPanelsCount: ch.panels.length,
    alreadyExpanded,
  });
  const stripMode = stripPlan.stripMode;
  const isStripMode = stripPlan.isStripMode;
  const stripTargetPanels = stripPlan.effectiveStripTargetPanels;
  const maxTargetPanels = stripPlan.maxQueuedPanels;

  const filterMode = String(p.panelFilter || "missing-only");
  const missingMediaBridge =
    filterMode === "missing-only"
      ? await collectMissingMediaSetForPanels(ch.panels, signal)
      : new Set<string>();
  const targets = selectBridgeTargetPanels(
    ch.panels,
    filterMode,
    missingMediaBridge,
    isPanelMediaMissingOrBroken,
    maxTargetPanels,
  );

  if (targets.length === 0 && !stripPlan.shouldExpandChapter) {
    return {
      output: {
        chapterNumber,
        queuedCount: 0,
        completedCount: 0,
        note: "جميع اللوحات المستهدفة في هذا الفصل تحتوي على صور بالفعل.",
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "done",
      subSteps: doneSteps(node.subSteps, {
        "pack-refs": "0 لوحات ناقصة",
        "push-queue": "تم التخطي",
        "wait-bridge": "مكتمل مسبقًا",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }

  const targetUrl =
    typeof p.targetUrl === "string" && /^https?:\/\//i.test(p.targetUrl.trim())
      ? p.targetUrl.trim()
      : undefined;
  const captureMode =
    p.captureMode === "downloads-watch" || p.captureMode === "dom-image" || p.captureMode === "auto"
      ? p.captureMode
      : undefined;
  const autoDownloadPanelKit =
    typeof p.autoDownloadPanelKit === "boolean" ? p.autoDownloadPanelKit : undefined;
  let targetHostLabel = "الموقع المستهدف";
  if (targetUrl) {
    try {
      targetHostLabel = new URL(targetUrl).hostname;
    } catch (err) {
      console.warn(
        "[bridge-runner] Invalid targetUrl hostname:",
        targetUrl,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  let activeCh = ch;
  let workingTargets = targets;
  if (stripPlan.shouldExpandChapter) {
    let aiMap = new Map<
      string,
      {
        anchorTransitionType?: string;
        anchorGutterTheme?: string;
        anchorMoodMode?: string;
        anchorFrameShape?: string;
        barrierType?: string;
        barrierContinuityEn?: string;
        followUpBeats?: Array<{
          shotType: string;
          cameraAngle: string;
          actionAr: string;
          englishVisualPrompt: string;
          transitionType: string;
          gutterTheme: string;
          gutterAfter: string;
          frameShape: string;
          panelMoodMode: string;
          beatRole: string;
          narrationAnchor: string;
          dialogueKind?: "none" | "speech" | "thought" | "narration";
          dialogueSpeaker?: string;
          dialogueTextAr?: string;
        }>;
      }
    >();
    try {
      const dirRes = await fetch("/api/studio/direct-chapter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          beatsPerAnchor: stripTargetPanels === 39 ? 2 : 1,
          genre: project.discovery?.primaryGenre || "مانهوا درامية",
          worldContext: project.synopsis?.logline || project.synopsis?.premise || "",
          anchors: activeCh.panels.map((pan, idx) => ({
            anchorId: pan.id,
            orderIndex: pan.orderIndex,
            shotType: pan.shotType,
            cameraAngle: pan.cameraAngle,
            action: pan.action,
            nextAction: activeCh.panels[idx + 1]?.action || "",
            dialogues: (pan.bubbles || []).map((b) => `${b.speaker}: ${b.text}`).join(" | "),
            lighting: pan.lighting,
            colorMood: pan.colorMood,
            environment:
              project.environments.find((e) => e.id === pan.environmentId)?.name || "",
          })),
        }),
      });
      if (dirRes.ok) {
        const dirJson = (await dirRes.json()) as {
          expansions?: Array<{ anchorId?: string } & Record<string, unknown>>;
        };
        for (const ex of dirJson.expansions || []) {
          if (ex?.anchorId) aiMap.set(String(ex.anchorId), ex as never);
        }
      }
    } catch {
      // Preserve original story intact without injecting robotic filler
    }

    const beatExtras = allocateSmartBeatBudget(activeCh.panels, stripTargetPanels);
    const expandedPanels: typeof activeCh.panels = [];
    for (let ai = 0; ai < activeCh.panels.length; ai++) {
      const anchor = activeCh.panels[ai];
      const extraCount = beatExtras[ai] ?? 0;
      const prev = expandedPanels[expandedPanels.length - 1] || null;
      const localDir = derivePanelDirectionDefaults(anchor, prev);
      const aiEntry = aiMap.get(anchor.id);

      const directedAnchor = {
        ...anchor,
        transitionType: (aiEntry?.anchorTransitionType || localDir.transitionType) as typeof anchor.transitionType,
        gutterTheme: (aiEntry?.anchorGutterTheme || localDir.gutterTheme) as typeof anchor.gutterTheme,
        panelMoodMode: (aiEntry?.anchorMoodMode || localDir.panelMoodMode) as typeof anchor.panelMoodMode,
        frameShape: (aiEntry?.anchorFrameShape || localDir.frameShape) as typeof anchor.frameShape,
        physicalBarrier:
          aiEntry?.barrierType && aiEntry.barrierType !== "none"
            ? {
                type: aiEntry.barrierType as NonNullable<typeof anchor.physicalBarrier>["type"],
                labelAr: localDir.physicalBarrier.labelAr || aiEntry.barrierType,
                continuityRuleEn: aiEntry.barrierContinuityEn || localDir.physicalBarrier.continuityRuleEn,
                reflective: aiEntry.barrierType === "glass-partition" || aiEntry.barrierType === "window-rain",
              }
            : localDir.physicalBarrier,
        foregroundBreak: anchor.foregroundBreak || localDir.foregroundBreak,
        narrationAnchor: anchor.narrationAnchor || localDir.narrationAnchor,
        beatRole: anchor.beatRole || localDir.beatRole,
      };
      expandedPanels.push(directedAnchor);

      if (extraCount > 0 && Array.isArray(aiEntry?.followUpBeats) && aiEntry!.followUpBeats!.length > 0) {
        const validAiBeats = aiEntry!.followUpBeats!.filter(
          (b) =>
            Boolean(b.actionAr?.trim()) &&
            Boolean(b.englishVisualPrompt?.trim()) &&
            b.actionAr.trim() !== directedAnchor.action.trim(),
        );
        const makeExtId = (idx: number) =>
          `pan-ext-${Date.now().toString(36)}-ai${idx}-${Math.random().toString(36).slice(2, 6)}`;
        const aiBeats = validAiBeats.slice(0, extraCount).map((b, bi) => {
          const hasDialogue =
            b.dialogueKind &&
            b.dialogueKind !== "none" &&
            Boolean(b.dialogueTextAr?.trim());
          const firstCharId = directedAnchor.characterIds[0];
          const defaultSpeaker =
            b.dialogueSpeaker?.trim() ||
            project.characters.find((c) => c.id === firstCharId)?.canonicalName ||
            "البطل";
          const beatBubbles = hasDialogue
            ? [
                {
                  id: `bub-ai-${Date.now().toString(36)}-${bi}-${Math.random().toString(36).slice(2, 5)}`,
                  kind: (b.dialogueKind || "speech") as "speech" | "thought" | "narration",
                  speaker: b.dialogueKind === "narration" ? "الراوي" : defaultSpeaker,
                  text: b.dialogueTextAr!.trim(),
                  xPercent: b.dialogueKind === "narration" ? 12 : 18,
                  yPercent: 10,
                  widthPercent: 52,
                  tail: (b.dialogueKind === "narration" ? "none" : "center") as "none" | "center",
                },
              ]
            : [];
          return {
            ...directedAnchor,
            id: makeExtId(bi + 1),
            orderIndex: directedAnchor.orderIndex + bi + 1,
            shotType: b.shotType || directedAnchor.shotType,
            cameraAngle: b.cameraAngle || directedAnchor.cameraAngle,
            action: b.actionAr.trim().slice(0, 240),
            priorState: bi === 0 ? directedAnchor.resultingState || directedAnchor.action : "",
            resultingState: "",
            englishVisualPrompt: b.englishVisualPrompt.trim(),
            transitionType: b.transitionType as typeof anchor.transitionType,
            gutterTheme: b.gutterTheme as typeof anchor.gutterTheme,
            gutterAfter: b.gutterAfter as typeof anchor.gutterAfter,
            frameShape: b.frameShape as typeof anchor.frameShape,
            panelMoodMode: b.panelMoodMode as typeof anchor.panelMoodMode,
            beatRole: b.beatRole as typeof anchor.beatRole,
            narrationAnchor: b.narrationAnchor as typeof anchor.narrationAnchor,
            imageUrl: null,
            imageUpdatedAt: undefined,
            panelFormat: (directedAnchor.panelFormat === "splash" ? "vertical" : directedAnchor.panelFormat) as typeof anchor.panelFormat,
            approvalStatus: "pending" as const,
            seed: (directedAnchor.seed || 420000) + (bi + 1) * 23,
            bubbles: beatBubbles,
            qualityAudit: undefined,
            gateStatus: undefined,
            recoveryStrategy: undefined,
            autoRetryCount: 0,
          };
        });
        expandedPanels.push(...aiBeats);
      }
    }
    const reindexed = expandedPanels.map((pan, idx) => ({
      ...pan,
      orderIndex: idx + 1,
    }));
    const preLockedAfterExpand = applyAutoArtDirectionAndRhythmFix(
      replaceChapter(project, { ...activeCh, panels: reindexed }),
      { ...activeCh, panels: reindexed },
      {
        applySfx: false,
        applyLayoutVariety: false,
        applyWearLedger: true,
        applyVfx: false,
      },
    );
    activeCh = preLockedAfterExpand.chapter;
    project = replaceChapter(preLockedAfterExpand.project, activeCh);
    const postExpandMissing =
      filterMode === "missing-only"
        ? await collectMissingMediaSetForPanels(activeCh.panels, signal)
        : new Set<string>();
    workingTargets = selectBridgeTargetPanels(
      activeCh.panels,
      filterMode,
      postExpandMissing,
      isPanelMediaMissingOrBroken,
      maxTargetPanels,
    );
  }

  await commitProjectToServer(project, "bridge-pre-guard").catch((commitErr) => {
    console.warn("[gemini_web_bridge] failed to commit pre-guard snapshot:", commitErr);
  });

  const bridgeV2Guard = await checkV2GenerationGuard({
    projectId: project.id,
    chapterId: activeCh.id,
    panelIds: workingTargets.map((t) => t.id),
    estimatedCostPerPanelUsd: 0,
    maxChars: 900,
    signal,
  });

  let bridgeV2CacheHits = 0;
  let bridgeV2BlockedCount = 0;
  if (!bridgeV2Guard.skipped) {
    if (filterMode === "missing-only" && bridgeV2Guard.cachedPanels.length > 0) {
      const cachedMap = new Map(bridgeV2Guard.cachedPanels.map((c) => [c.panelId, c]));
      const nowIso = new Date().toISOString();
      activeCh = {
        ...activeCh,
        panels: activeCh.panels.map((item) => {
          const hit = cachedMap.get(item.id);
          if (!hit) return item;
          bridgeV2CacheHits += 1;
          return {
            ...item,
            imageUrl: hit.mediaUrl,
            imageUpdatedAt: nowIso,
            modelUsed: "v2-cache",
            gateStatus: "generated" as const,
          };
        }),
      };
      project = replaceChapter(project, activeCh);
      for (const hit of bridgeV2Guard.cachedPanels) {
        void recordV2GenerationOutcome({
          projectId: project.id,
          chapterId: activeCh.id,
          panelId: hit.panelId,
          cacheKey: hit.cacheKey,
          providerId: "v2-cache",
          model: "sqlite-content-hash",
          outcome: "cached",
          mediaUrl: hit.mediaUrl,
          costUsd: 0,
          savedUsd: 0.04,
          note: "إعادة استخدام مجانية ($0) قبل إرسال الجسر",
        });
      }
      workingTargets = workingTargets.filter((t) => !cachedMap.has(t.id));
    }

    if (p.enforceV2PreflightGate === true && bridgeV2Guard.blockedPanels.length > 0) {
      const blockedIds = new Set(bridgeV2Guard.blockedPanels.map((b) => b.panelId));
      bridgeV2BlockedCount = blockedIds.size;
      workingTargets = workingTargets.filter((t) => !blockedIds.has(t.id));
    }
  }

  if (workingTargets.length === 0) {
    await commitProjectToServer(project, "bridge-v2-cache-only").catch(() => {});
    return {
      output: {
        chapterNumber,
        queuedCount: 0,
        completedCount: bridgeV2CacheHits,
        v2CacheHits: bridgeV2CacheHits,
        v2BlockedCount: bridgeV2BlockedCount,
        totalPanelsInChapter: activeCh.panels.length,
        note:
          bridgeV2CacheHits > 0
            ? `تمت استعادة ${bridgeV2CacheHits} لوحة مباشرة من كاش النواة v2 دون انتظار الجسر.`
            : "لا توجد لوحات مؤهلة للإرسال إلى جسر المتصفح.",
      },
      updatedProject: project,
      activeOutputPort: bridgeV2BlockedCount > 0 && bridgeV2CacheHits === 0 ? "blocked" : "main",
      status: bridgeV2BlockedCount > 0 && bridgeV2CacheHits === 0 ? "warning" : "done",
      subSteps: doneSteps(node.subSteps, {
        "pack-refs": `كاش v2: ${bridgeV2CacheHits} · محجوبة: ${bridgeV2BlockedCount}`,
        "push-queue": "تم التخطي",
        "wait-bridge": bridgeV2CacheHits > 0 ? "مكتمل فورياً من الكاش" : "0 لوحات",
      }),
      itemCount: bridgeV2CacheHits,
      durationMs: Date.now() - startedAt,
    };
  }

  const queuedJobs: {
    jobId: string;
    panelId: string;
    panelIds: string[];
    orderIndex: number;
  }[] = [];

  const isHeroStandaloneBeat = (pan: (typeof workingTargets)[number], idx: number, total: number): boolean => {
    if (!smartAdaptiveHeroRouting) return false;
    if (pan.panelFormat === "splash" || pan.renderLane === "hero") return true;
    if (idx === total - 1 && total >= 6) return true;
    if (Array.isArray(pan.screenOverlays) && pan.screenOverlays.length > 0) return true;
    return /ذروة|انفجار|صدمة\s*كبرى|إشعار\s*هاتف|شاشة\s*الهاتف|climax|splash|explosion/i.test(
      `${pan.action || ""} ${pan.shotType || ""}`,
    );
  };

  if (isStripMode && workingTargets.length >= 2) {
    const chunkCap = stripMode === "strip-2x" ? 2 : 3;
    const rawMaxStripJobs = stripPlan.rawMaxStripJobs;
    const standaloneHeroCount = smartAdaptiveHeroRouting
      ? workingTargets.filter((pan, idx) => isHeroStandaloneBeat(pan, idx, workingTargets.length)).length
      : 0;
    const maxStripJobs = Math.min(24, rawMaxStripJobs + standaloneHeroCount);
    const groups: Array<typeof workingTargets> = [];
    for (let i = 0; i < workingTargets.length && groups.length < maxStripJobs; ) {
      const curPan = workingTargets[i];
      if (isHeroStandaloneBeat(curPan, i, workingTargets.length)) {
        groups.push([curPan]);
        i += 1;
        continue;
      }
      const remaining = workingTargets.length - i;
      let desiredStep = chunkCap;
      if (chunkCap === 3) {
        desiredStep = remaining === 4 ? 2 : remaining === 2 ? 2 : 3;
      } else {
        desiredStep = remaining === 1 ? 1 : 2;
      }
      const chunk: typeof workingTargets = [];
      for (let k = 0; k < desiredStep && i + k < workingTargets.length; k++) {
        const cand = workingTargets[i + k];
        if (k > 0 && isHeroStandaloneBeat(cand, i + k, workingTargets.length)) break;
        chunk.push(cand);
      }
      if (chunk.length > 0) {
        groups.push(chunk);
        i += chunk.length;
      } else {
        i += 1;
      }
    }

    let prevQueuedStripScene: number | undefined;
    for (const group of groups) {
      if (signal?.aborted) break;
      const anchor = group[0];
      const isMulti = group.length >= 2;
      const resetStripSession =
        prevQueuedStripScene !== undefined && anchor.sceneIndex !== prevQueuedStripScene;
      prevQueuedStripScene = anchor.sceneIndex;
      const seq = isMulti ? buildThreePanelSequencePrompt(project, activeCh, group) : null;
      const compiledSingle = !seq ? compilePanelPrompt(project, anchor, activeCh) : null;

      const charIdPool = seq
        ? seq.leadCharacterIds.slice(0, 2)
        : prioritizePanelCharacters(project, anchor).slice(0, 2).map((c) => c.id);
      const references: Array<{
        name: string;
        kind: "character" | "environment" | "prop" | "subLandmark" | "pose" | "style" | "expression" | "previousPanel";
        url: string;
      }> = [];
      if (project.artStyleReferenceUrl) {
        references.push({
          name: "Art Style Reference",
          kind: "style",
          url: project.artStyleReferenceUrl,
        });
      }
      const isTightEmotionGroup = group.some((gp) =>
        /ecu|mcu|\bcu\b|close|قريب|تعبير|صدم|غضب|خوف|ذهول|دمع|توتر/i.test(
          `${gp.shotType || ""} ${gp.cameraAngle || ""} ${gp.action || ""}`,
        ),
      );
      for (const cid of charIdPool) {
        const c = project.characters.find((x) => x.id === cid);
        if (!c) continue;
        if (c.portraitUrl) {
          references.push({
            name: c.canonicalName,
            kind: "character",
            url: c.portraitUrl,
          });
        }
        if (isTightEmotionGroup && c.expressionsSheetUrl) {
          references.push({
            name: `${c.canonicalName}-expressions`,
            kind: "expression",
            url: c.expressionsSheetUrl,
          });
        }
      }
      const envId = seq?.environmentId || anchor.environmentId;
      const env = project.environments.find((e) => e.id === envId);
      const chosenAngle =
        seq?.environmentAngle ||
        resolveEnvironmentAngleForPanel(
          anchor.shotType,
          anchor.cameraAngle,
          anchor.blockingAxis,
          anchor.action,
          anchor.environmentAngle,
        );
      if (env) {
        const realEnvUrl = env.referenceAngles?.[chosenAngle] || env.referenceUrl;
        if (realEnvUrl) {
          references.push({
            name: `${env.name}-${chosenAngle}`,
            kind: "environment",
            url: realEnvUrl,
          });
        }
        const stripSubLmId = group.find((gp) => gp.subLandmarkId)?.subLandmarkId;
        const subLm = stripSubLmId
          ? env.subLandmarks?.find((sl) => sl.id === stripSubLmId)
          : undefined;
        if (subLm?.referenceUrl) {
          references.push({ name: subLm.name, kind: "subLandmark", url: subLm.referenceUrl });
        }
      }
      const stripPropPanel = group.find((gp) => {
        if (!gp.activePropId) return false;
        const candidate = (project.propCards || []).find((pr) => pr.id === gp.activePropId);
        return Boolean(candidate?.heroImageUrl && (shouldAttachPropImage(gp, candidate) || Boolean(gp.activePropId)));
      });
      if (stripPropPanel?.activePropId) {
        const prop = (project.propCards || []).find((pr) => pr.id === stripPropPanel.activePropId);
        if (prop?.heroImageUrl) {
          references.push({ name: prop.name, kind: "prop", url: prop.heroImageUrl });
        }
      }
      const anchorCharSet = new Set(anchor.characterIds || []);
      const prevSameSceneAnchor = activeCh.panels
        .filter((item) => {
          if (
            item.sceneIndex !== anchor.sceneIndex ||
            item.environmentId !== anchor.environmentId ||
            item.orderIndex >= anchor.orderIndex ||
            !item.imageUrl
          ) {
            return false;
          }
          const prevChars = item.characterIds || [];
          if (anchorCharSet.size === 0 && prevChars.length === 0) return true;
          if (anchorCharSet.size === 0 || prevChars.length === 0) return false;
          return prevChars.every((id) => anchorCharSet.has(id)) && prevChars.length === anchorCharSet.size;
        })
        .sort((a, b) => b.orderIndex - a.orderIndex)[0];
      if (prevSameSceneAnchor?.imageUrl) {
        references.push({
          name: `continuity-panel-${prevSameSceneAnchor.orderIndex}`,
          kind: "previousPanel",
          url: prevSameSceneAnchor.imageUrl,
        });
      }
      const scriptSummary = group
        .map((gp) => {
          const dl = (gp.bubbles || []).map((b) => `${b.speaker}: ${b.text}`).join(" / ");
          return `Frame #${gp.orderIndex}: ${gp.action}${dl ? ` | ${dl}` : ""}`;
        })
        .join("\n");

      const enq = await postJson<{ ok?: boolean; job?: { id: string } }>(
        "/api/bridge/jobs",
        {
          projectId: project.id,
          chapterId: activeCh.id,
          panelId: anchor.id,
          panelOrder: anchor.orderIndex,
          prompt: seq ? seq.fullPrompt : compiledSingle?.precisionPrompt || compiledSingle?.structuredText || "",
          compactPrompt: seq ? seq.compactPrompt : compiledSingle?.compactImagePrompt,
          negativePrompt: seq ? seq.negativePrompt : compiledSingle?.precisionNegative || compiledSingle?.negativePrompt,
          scriptSummary,
          aspectRatio: isMulti ? "9:16" : "2:3",
          targetUrl,
          captureMode,
          autoDownloadPanelKit,
          stripPanelIds: isMulti ? group.map((g) => g.id) : undefined,
          stripCount: isMulti ? (group.length <= 2 ? 2 : 3) : undefined,
          sceneIndex: anchor.sceneIndex,
          resetSessionBeforeSend: resetStripSession,
          references,
        },
        signal,
      );
      if (enq.job?.id) {
        queuedJobs.push({
          jobId: enq.job.id,
          panelId: anchor.id,
          panelIds: group.map((g) => g.id),
          orderIndex: anchor.orderIndex,
        });
      }
    }
  } else {
    for (const pan of workingTargets) {
      if (signal?.aborted) break;
      const compiled = compilePanelPrompt(project, pan, activeCh);
      const prioritizedChars = prioritizePanelCharacters(project, pan).slice(0, 3);
      const references: Array<{
        name: string;
        kind: "character" | "environment" | "prop" | "subLandmark" | "pose" | "style" | "expression" | "previousPanel";
        url: string;
      }> = [];
      if (project.artStyleReferenceUrl) {
        references.push({
          name: "Art Style Reference",
          kind: "style",
          url: project.artStyleReferenceUrl,
        });
      }
      const isTightEmotion = /ecu|mcu|\bcu\b|close|قريب|تعبير|صدم|غضب|خوف|ذهول|دمع|توتر/i.test(
        `${pan.shotType || ""} ${pan.cameraAngle || ""} ${pan.action || ""}`,
      );
      for (const c of prioritizedChars) {
        if (c.portraitUrl) {
          references.push({
            name: c.canonicalName,
            kind: "character",
            url: c.portraitUrl,
          });
        }
        if (isTightEmotion && c.expressionsSheetUrl) {
          references.push({
            name: `${c.canonicalName}-expressions`,
            kind: "expression",
            url: c.expressionsSheetUrl,
          });
        }
      }
      const env = project.environments.find((e) => e.id === pan.environmentId);
      const chosenAngle = resolveEnvironmentAngleForPanel(
        pan.shotType,
        pan.cameraAngle,
        pan.blockingAxis,
        pan.action,
        pan.environmentAngle,
      );
      if (env) {
        const realEnvUrl = env.referenceAngles?.[chosenAngle] || env.referenceUrl;
        if (realEnvUrl) {
          references.push({
            name: `${env.name}-${chosenAngle}`,
            kind: "environment",
            url: realEnvUrl,
          });
        }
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
        if (prop?.heroImageUrl) {
          references.push({
            name: prop.name,
            kind: "prop",
            url: prop.heroImageUrl,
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
      const panCharSet = new Set(pan.characterIds || []);
      const prevSameScenePan = activeCh.panels
        .filter((item) => {
          if (
            item.sceneIndex !== pan.sceneIndex ||
            item.environmentId !== pan.environmentId ||
            item.orderIndex >= pan.orderIndex ||
            !item.imageUrl
          ) {
            return false;
          }
          const prevChars = item.characterIds || [];
          if (panCharSet.size === 0 && prevChars.length === 0) return true;
          if (panCharSet.size === 0 || prevChars.length === 0) return false;
          return prevChars.every((id) => panCharSet.has(id)) && prevChars.length === panCharSet.size;
        })
        .sort((a, b) => b.orderIndex - a.orderIndex)[0];
      if (prevSameScenePan?.imageUrl) {
        references.push({
          name: `continuity-panel-${prevSameScenePan.orderIndex}`,
          kind: "previousPanel",
          url: prevSameScenePan.imageUrl,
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
      const aspectRatio =
        pan.panelFormat === "wide"
          ? "16:9"
          : pan.panelFormat === "square"
            ? "1:1"
            : pan.panelFormat === "tall" || pan.panelFormat === "splash"
              ? "9:16"
              : "2:3";
      const enq = await postJson<{ ok?: boolean; job?: { id: string } }>(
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
          aspectRatio,
          targetUrl,
          captureMode,
          autoDownloadPanelKit,
          sceneIndex: pan.sceneIndex,
          resetSessionBeforeSend: !prevSameScenePan,
          references,
        },
        signal,
      );
      if (enq.job?.id) {
        queuedJobs.push({
          jobId: enq.job.id,
          panelId: pan.id,
          panelIds: [pan.id],
          orderIndex: pan.orderIndex,
        });
      }
    }
  }

  const waitForCompletion = p.waitForCompletion !== false;
  if (!waitForCompletion) {
    return {
      output: {
        chapterNumber,
        targetUrl: targetUrl || "default",
        captureMode: captureMode || "auto",
        queuedCount: queuedJobs.length,
        completedCount: 0,
        queuedJobIds: queuedJobs.map((q) => q.jobId),
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "done",
      subSteps: doneSteps(node.subSteps, {
        "pack-refs": `${queuedJobs.length} لوحة بالمراجع والسكربت`,
        "push-queue": `أُرسلت ${queuedJobs.length} مهمة إلى ${targetHostLabel}`,
        "wait-bridge": "التوليد والالتقاط مستمران عبر الإضافة",
      }),
      itemCount: queuedJobs.length,
      durationMs: Date.now() - startedAt,
    };
  }

  const timeoutMs = Math.min(900, Math.max(30, Number(p.pollTimeoutSec) || 240)) * 1000;
  const pollStartedAt = Date.now();
  const pollDeadline = pollStartedAt + timeoutMs;
  const queuedIdSet = new Set(queuedJobs.map((q) => q.jobId));
  let quotaPaused = false;
  let quotaReason = "";
  let suggestedAuthUserIndex = 0;
  let extensionConnected: boolean | undefined;
  let lastError: string | null = null;
  let recentLogs: Array<{ at: string; level: "info" | "warn" | "error"; message: string; jobId?: string }> = [];
  let disconnectedBail = false;
  let latestJobs: Array<{
    id: string;
    panelId: string;
    stripPanelIds?: string[];
    status: string;
    resultImageUrl?: string;
    resultDimensions?: { width: number; height: number };
    slicedImageUrls?: string[];
    slicedImageDimensions?: Array<{ width: number; height: number }>;
    error?: string;
  }> = [];

  while (Date.now() < pollDeadline && !signal?.aborted) {
    const res = await fetch(`/api/bridge/status?projectId=${encodeURIComponent(project.id)}`, { signal });
    if (res.ok) {
      const st = (await res.json()) as {
        extensionConnected?: boolean;
        lastError?: string | null;
        recentLogs?: Array<{ at: string; level: "info" | "warn" | "error"; message: string; jobId?: string }>;
        quotaPaused?: boolean;
        quotaReason?: string;
        suggestedAuthUserIndex?: number;
        recentJobs?: Array<{
          id: string;
          panelId: string;
          stripPanelIds?: string[];
          status: string;
          resultImageUrl?: string;
          resultDimensions?: { width: number; height: number };
          slicedImageUrls?: string[];
          slicedImageDimensions?: Array<{ width: number; height: number }>;
          error?: string;
        }>;
      };
      extensionConnected = st.extensionConnected;
      lastError = st.lastError || lastError;
      if (Array.isArray(st.recentLogs)) recentLogs = st.recentLogs;
      latestJobs = Array.isArray(st.recentJobs) ? st.recentJobs : [];
      if (st.quotaPaused) {
        quotaPaused = true;
        quotaReason = st.quotaReason || "نفدت حصة الحساب الحالي في الموقع.";
        suggestedAuthUserIndex = Number(st.suggestedAuthUserIndex || 0);
        break;
      }
      const tracked = latestJobs.filter((j) => queuedIdSet.has(j.id));
      const anyProgressed = tracked.some((j) => j.status === "claimed" || j.status === "completed" || j.status === "failed");
      const allFinished =
        tracked.length >= queuedJobs.length &&
        tracked.every((j) => j.status !== "pending" && j.status !== "claimed");
      if (allFinished) break;
      if (
        extensionConnected === false &&
        !anyProgressed &&
        Date.now() - pollStartedAt > 75_000
      ) {
        disconnectedBail = true;
        lastError =
          lastError ||
          `لم ترسل إضافة Chrome (v2.3.0) أي نبضة اتصال خلال 75 ثانية. تأكد من فتح الإضافة وتفعيل الاستماع وتبويب ${targetHostLabel} (أو أعد تحميل الإضافة إذا تغيّر رابط الاستوديو).`;
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  if (!quotaPaused && (signal?.aborted || disconnectedBail || Date.now() >= pollDeadline)) {
    const unfinishedIds = queuedJobs
      .filter((q) => {
        const stJob = latestJobs.find((j) => j.id === q.jobId);
        return !stJob || stJob.status === "pending" || stJob.status === "claimed";
      })
      .map((q) => q.jobId);
    if (unfinishedIds.length > 0) {
      await cancelOrphanBridgeJobs(
        project.id,
        unfinishedIds,
        signal?.aborted
          ? "أوقف المستخدم تشغيل المسار"
          : disconnectedBail
            ? "انقطاع اتصال إضافة Chrome"
            : "انتهاء مهلة انتظار جسر المتصفح",
      );
    }
  }

  const completedByPanel = new Map<string, string>();
  const completedDimsByPanel = new Map<string, { width: number; height: number }>();
  let failedCount = 0;
  const renderedPanels: { id: string; orderIndex: number; imageUrl?: string; error?: string }[] = [];
  for (const q of queuedJobs) {
    const job = latestJobs.find((j) => j.id === q.jobId);
    if (job?.status === "completed") {
      const slicedUrls = Array.isArray(job.slicedImageUrls) ? job.slicedImageUrls : [];
      const slicedDims = Array.isArray(job.slicedImageDimensions) ? job.slicedImageDimensions : [];
      const stripIds =
        Array.isArray(job.stripPanelIds) && job.stripPanelIds.length >= 2
          ? job.stripPanelIds
          : q.panelIds;
      if (slicedUrls.length >= 2 && stripIds.length >= 2) {
        for (let i = 0; i < stripIds.length && i < slicedUrls.length; i++) {
          const pid = stripIds[i];
          const purl = slicedUrls[i];
          if (!pid || !purl) continue;
          completedByPanel.set(pid, purl);
          if (slicedDims[i]?.width && slicedDims[i]?.height) {
            completedDimsByPanel.set(pid, slicedDims[i]);
          }
          const matchedPan = activeCh.panels.find((item) => item.id === pid);
          renderedPanels.push({
            id: pid,
            orderIndex: matchedPan?.orderIndex ?? q.orderIndex + i,
            imageUrl: purl,
          });
        }
      } else if (job.resultImageUrl) {
        completedByPanel.set(q.panelId, job.resultImageUrl);
        if (job.resultDimensions?.width && job.resultDimensions?.height) {
          completedDimsByPanel.set(q.panelId, job.resultDimensions);
        }
        renderedPanels.push({ id: q.panelId, orderIndex: q.orderIndex, imageUrl: job.resultImageUrl });
      }
    } else if (job?.status === "failed") {
      failedCount += 1;
      lastError = lastError || job.error || "فشل توليد إحدى اللوحات عبر إضافة Chrome.";
      renderedPanels.push({ id: q.panelId, orderIndex: q.orderIndex, error: job.error || "فشل التوليد" });
    }
  }

  if (completedByPanel.size > 0) {
    const nowIso = new Date().toISOString();
    const nextPanels = activeCh.panels.map((pan) => {
      const url = completedByPanel.get(pan.id);
      if (!url) return pan;
      const dims = completedDimsByPanel.get(pan.id);
      let nextFormat = pan.panelFormat;
      if (dims?.width && dims?.height) {
        const ratio = dims.width / Math.max(1, dims.height);
        if (ratio >= 1.25 && (!nextFormat || nextFormat === "vertical" || nextFormat === "tall" || nextFormat === "splash")) {
          nextFormat = "wide";
        } else if (ratio >= 0.88 && ratio <= 1.15 && (!nextFormat || nextFormat === "vertical" || nextFormat === "tall" || nextFormat === "splash")) {
          nextFormat = "square";
        }
      }
      return {
        ...pan,
        imageUrl: url,
        imageUpdatedAt: nowIso,
        ...(dims ? { naturalWidth: dims.width, naturalHeight: dims.height } : {}),
        ...(nextFormat ? { panelFormat: nextFormat } : {}),
        modelUsed: isStripMode ? `universal-web-bridge-${stripMode}` : "universal-web-bridge",
        gateStatus: "generated" as const,
      };
    });
    project = replaceChapter(project, { ...activeCh, panels: nextPanels });
    await commitProjectToServer(project, "bridge-completed-checkpoint").catch((commitErr) => {
      console.warn("[gemini_web_bridge] failed to commit completed checkpoint:", commitErr);
    });
    for (const [panelId, mediaUrl] of completedByPanel.entries()) {
      const compiledMeta = bridgeV2Guard.compiledByPanelId[panelId];
      if (compiledMeta?.cacheKey) {
        void recordV2GenerationOutcome({
          projectId: project.id,
          chapterId: activeCh.id,
          panelId,
          cacheKey: compiledMeta.cacheKey,
          providerId: "universal-web-bridge",
          model: isStripMode ? `universal-web-bridge-${stripMode}` : "universal-web-bridge",
          outcome: "charged",
          mediaUrl,
          inputTokens: compiledMeta.estimatedTokens,
          costUsd: 0,
          savedUsd: 0.04,
          note: "توليد عبر جسر المتصفح الشامل ($0 API)",
        });
      }
    }
  }

  if (quotaPaused) {
    return {
      output: {
        chapterNumber,
        quotaPaused: true,
        quotaReason,
        suggestedAuthUserIndex,
        extensionConnected,
        lastError,
        recentLogs: recentLogs.slice(0, 10),
        queuedCount: queuedJobs.length,
        completedCount: completedByPanel.size,
        failedCount,
        renderedPanels,
      },
      updatedProject: project,
      activeOutputPort: "blocked",
      status: "blocked",
      subSteps: doneSteps(node.subSteps, {
        "pack-refs": `${queuedJobs.length} لوحة بالمراجع والسكربت`,
        "push-queue": `مُرسل إلى ${targetHostLabel}`,
        "wait-bridge": `توقف: انتهت الحصة (${completedByPanel.size}/${queuedJobs.length})`,
      }),
      itemCount: completedByPanel.size,
      durationMs: Date.now() - startedAt,
    };
  }

  return {
    output: {
      chapterNumber,
      stripMode,
      targetUrl: targetUrl || "default",
      captureMode: captureMode || "auto",
      queuedCount: queuedJobs.length,
      completedCount: completedByPanel.size,
      totalPanelsInChapter: activeCh.panels.length,
      failedCount,
      extensionConnected,
      lastError,
      auditIssuesCleaned: preBridgeAudit.report.totalIssuesFixed,
      threeAngleInjectedEnvsCount: (project.environments || []).filter((e) =>
        Boolean(e.angleDescriptions?.establishing && e.angleDescriptions?.reverse && e.angleDescriptions?.depth),
      ).length,
      recentLogs: recentLogs.slice(0, 10),
      renderedPanels,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: completedByPanel.size === 0 || failedCount > 0 || disconnectedBail ? "warning" : "done",
    subSteps: doneSteps(node.subSteps, {
      "pack-refs":
        stripMode === "strip-3x"
          ? `${queuedJobs.length} شريط (×3 لوحات = ${activeCh.panels.length} لوحة)`
          : `${queuedJobs.length} لوحة بالمراجع والسكربت`,
      "push-queue": disconnectedBail ? "بانتظار اتصال الإضافة" : `تم التنفيذ عبر ${targetHostLabel}`,
      "wait-bridge": disconnectedBail
        ? "الإضافة غير متصلة — راجع السجل"
        : stripMode === "strip-3x"
          ? `قُصّت واستُلمت ${completedByPanel.size} لوحة من ${queuedJobs.length} شريط${failedCount > 0 ? ` · فشل ${failedCount}` : ""}`
          : `استُلمت ${completedByPanel.size}/${queuedJobs.length} صورة${failedCount > 0 ? ` · فشل ${failedCount}` : ""}`,
    }),
    itemCount: completedByPanel.size,
    durationMs: Date.now() - startedAt,
  };
}

export async function runBridgeSmokeTestNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, project, signal, startedAt } = ctx;

  const targetUrl =
    typeof p.targetUrl === "string" && /^https?:\/\//i.test(p.targetUrl.trim())
      ? p.targetUrl.trim()
      : "https://gemini.google.com/image";
  const testPrompt =
    typeof p.testPrompt === "string" && p.testPrompt.trim()
      ? p.testPrompt.trim()
      : "Place the attached anime traveler character (short dark navy hair, dark teal jacket with gold trim) standing on a vibrant sunset rooftop overlooking a calm coastal city, crisp manhwa lineart, NO text, NO speech bubbles";
  const includeDefaultTestRef = p.includeDefaultTestRef !== false;
  const defaultTestRefUrl = "/assets/bridge-test-ref.jpg";
  const testReferences = includeDefaultTestRef
    ? [{ name: "Default Test Character", kind: "character" as const, url: defaultTestRefUrl }]
    : [];
  const aspectRatio = typeof p.aspectRatio === "string" ? p.aspectRatio : "2:3";
  const captureMode =
    p.captureMode === "downloads-watch" || p.captureMode === "dom-image" || p.captureMode === "auto"
      ? p.captureMode
      : "auto";
  let targetHostLabel = targetUrl;
  try {
    targetHostLabel = new URL(targetUrl).hostname;
  } catch (err) {
    console.warn(
      "[bridge-smoke] Invalid targetUrl hostname:",
      targetUrl,
      err instanceof Error ? err.message : String(err),
    );
  }

  const testPanelId = `test-${Date.now().toString(36)}`;
  const enq = await postJson<{ ok?: boolean; job?: { id: string } }>(
    "/api/bridge/jobs",
    {
      projectId: project.id,
      chapterId: project.chapters[0]?.id || "test-chapter",
      panelId: testPanelId,
      panelOrder: 1,
      prompt: testPrompt,
      compactPrompt: testPrompt,
      scriptSummary: includeDefaultTestRef
        ? "Bridge Macro Smoke Test (Default character reference attached)"
        : "Bridge Macro Smoke Test (No folder / No refs)",
      aspectRatio,
      targetUrl,
      captureMode,
      autoDownloadPanelKit: false,
      references: testReferences,
    },
    signal,
  );
  const jobId = enq.job?.id;
  if (!jobId) {
    throw new Error("تعذّر إنشاء مهمة اختبار في طابور جسر المتصفح.");
  }

  const timeoutMs = Math.min(300, Math.max(30, Number(p.pollTimeoutSec) || 120)) * 1000;
  const pollStartedAt = Date.now();
  const pollDeadline = pollStartedAt + timeoutMs;
  let extensionConnected: boolean | undefined;
  let lastError: string | null = null;
  let quotaPaused = false;
  let quotaReason = "";
  let suggestedAuthUserIndex = 0;
  let recentLogs: Array<{ at: string; level: "info" | "warn" | "error"; message: string; jobId?: string }> = [];
  let finalJob: { id: string; status: string; resultImageUrl?: string; error?: string } | undefined;
  let disconnectedBail = false;

  while (Date.now() < pollDeadline && !signal?.aborted) {
    const res = await fetch(`/api/bridge/status?projectId=${encodeURIComponent(project.id)}`, { signal });
    if (res.ok) {
      const st = (await res.json()) as {
        extensionConnected?: boolean;
        lastError?: string | null;
        quotaPaused?: boolean;
        quotaReason?: string;
        suggestedAuthUserIndex?: number;
        recentLogs?: Array<{ at: string; level: "info" | "warn" | "error"; message: string; jobId?: string }>;
        recentJobs?: Array<{ id: string; status: string; resultImageUrl?: string; error?: string }>;
      };
      extensionConnected = st.extensionConnected;
      lastError = st.lastError || lastError;
      if (Array.isArray(st.recentLogs)) recentLogs = st.recentLogs;
      if (st.quotaPaused) {
        quotaPaused = true;
        quotaReason = st.quotaReason || "نفدت حصة الحساب الحالي في الموقع.";
        suggestedAuthUserIndex = Number(st.suggestedAuthUserIndex || 0);
        break;
      }
      finalJob = (st.recentJobs || []).find((j) => j.id === jobId);
      if (finalJob && finalJob.status !== "pending" && finalJob.status !== "claimed") {
        break;
      }
      const progressed = finalJob && finalJob.status === "claimed";
      if (extensionConnected === false && !progressed && Date.now() - pollStartedAt > 75_000) {
        disconnectedBail = true;
        lastError =
          lastError ||
          `لم تتصل إضافة Chrome خلال 75 ثانية. تأكد من تفعيل الاستماع داخل الإضافة وفتح تبويب ${targetHostLabel} (وإذا تغيّر رابط الاستوديو أعد تنزيل الإضافة أو حدّث رابط الاستوديو بداخلها).`;
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  if (!quotaPaused && (!finalJob || finalJob.status === "pending" || finalJob.status === "claimed")) {
    await cancelOrphanBridgeJobs(
      project.id,
      [jobId],
      signal?.aborted
        ? "أوقف المستخدم اختبار الجسر"
        : disconnectedBail
          ? "انقطاع اتصال إضافة Chrome"
          : "انتهاء مهلة اختبار الجسر",
    );
  }

  if (quotaPaused) {
    return {
      output: {
        targetUrl,
        testPrompt,
        quotaPaused: true,
        quotaReason,
        suggestedAuthUserIndex,
        extensionConnected,
        lastError,
        recentLogs: recentLogs.slice(0, 10),
      },
      updatedProject: project,
      activeOutputPort: "blocked",
      status: "blocked",
      subSteps: doneSteps(node.subSteps, {
        "send-test": `أُرسلت إلى ${targetHostLabel}`,
        "wait-result": "توقفت: نفدت حصة الحساب",
        "verify-image": "لم تصل صورة",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }

  const okImage = finalJob?.status === "completed" && Boolean(finalJob.resultImageUrl);
  const errText =
    finalJob?.status === "failed"
      ? finalJob.error || "فشل تنفيذ مهمة الاختبار داخل المتصفح."
      : lastError;

  return {
    output: {
      targetUrl,
      testPrompt,
      captureMode,
      jobId,
      extensionConnected,
      lastError: okImage ? null : errText,
      recentLogs: recentLogs.slice(0, 10),
      imageUrl: okImage ? finalJob?.resultImageUrl : undefined,
      renderedPanels: [
        {
          id: testPanelId,
          orderIndex: 1,
          imageUrl: okImage ? finalJob?.resultImageUrl : undefined,
          error: okImage ? undefined : errText || "انتهت المهلة دون استلام صورة.",
        },
      ],
      note: okImage
        ? `نجح الاختبار! فُتح ${targetHostLabel}، أُرسل النص، وعادت الصورة بنجاح.`
        : errText || `انتهت المهلة دون استلام صورة من ${targetHostLabel}.`,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: okImage ? "done" : disconnectedBail || !okImage ? "warning" : "done",
    subSteps: doneSteps(node.subSteps, {
      "send-test": `أُرسلت إلى ${targetHostLabel}`,
      "wait-result": okImage
        ? "تم استلام النتيجة بنجاح"
        : disconnectedBail
          ? "الإضافة غير متصلة"
          : "انتهت المهلة أو فشل الالتقاط",
      "verify-image": okImage ? "صورة الاختبار جاهزة بالأسفل" : "راجع السجل للتفاصيل",
    }),
    itemCount: okImage ? 1 : 0,
    durationMs: Date.now() - startedAt,
  };
}
