import {
  analyzeScrollFoldAndRhythm,
  applyAutoArtDirectionAndRhythmFix,
  mergeAiArtDirectionIntoProject,
  type AiArtDirectionPayload,
} from "../artDirectionEngine";
import { auditChapterBubbles } from "../bubblePlacementEngine";
import { resolveEnvironmentAngleForPanel } from "../chapterAutoBinder";
import { assignDynamicBubbleStylesForPanel } from "../manhwaBubbleLibrary";
import { compilePanelPrompt, prioritizePanelCharacters } from "../promptCompiler";
import { checkV2AssetGuard, recordV2GenerationOutcome } from "../v2GenerationGuard";
import {
  doneSteps,
  getActiveDraftText,
  postJson,
  replaceChapter,
  WorkflowHardStopError,
} from "../workflowNodeHelpers";
import type { ChapterEntry, PanelQualityAudit, StoryboardPanel } from "../../types/studio";
import type { NodeExecutionOutcome } from "./workflowDagExecutor";
import { ensureChapter } from "./workflowReferenceHelpers";
import type { WorkflowNodeContext } from "./runnerTypes";

export async function runVisionQcGateNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const rendered = ch.panels
    .filter((pan) => Boolean(pan.imageUrl))
    .slice(0, Math.min(15, Math.max(1, Number(p.maxPanelsToInspect) || 3)));
  if (rendered.length === 0) {
    return {
      output: {
        chapterNumber,
        inspectedCount: 0,
        reviewCount: 0,
        note: "لا توجد صور مولدة بعد للفحص البصري.",
      },
      updatedProject: project,
      activeOutputPort: "pass",
      status: "warning",
      subSteps: doneSteps(node.subSteps, {
        "inspect-vision": "0 صور مولدة",
        "surface-detect": "تم التجاوز",
        "gate-route": "تمرير مبدئي",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }
  const qcGuard = await checkV2AssetGuard({
    projectId: project.id,
    chapterId: ch.id,
    scope: "vision_qc_gate",
    kind: "text",
    estimatedTotalUsd: rendered.length * 0.005,
    signal,
  });
  if (!qcGuard.skipped && qcGuard.budgetBlocked) {
    throw new WorkflowHardStopError(
      qcGuard.budgetMessage || "توقف الفحص البصري لتجاوز سقف ميزانية المشروع.",
      project,
      422,
      true,
    );
  }
  let reviewCount = 0;
  let currentPanels = [...ch.panels];
  const reports: { panelId: string; orderIndex: number; verdict: string; summary?: string }[] = [];
  for (const pan of rendered) {
    if (signal?.aborted) break;
    const compiled = compilePanelPrompt(project, pan, ch);
    const charRefsPayload = prioritizePanelCharacters(project, pan)
      .slice(0, 3)
      .filter((c) => Boolean(c.portraitUrl))
      .map((c) => ({
        id: c.id,
        name: c.canonicalName,
        url: c.portraitUrl!,
        sheetLayout: c.sheetLayout || "turnaround-4",
        entityType: c.entityType || "human",
      }));
    const env = project.environments.find((e) => e.id === pan.environmentId);
    const chosenAngle = resolveEnvironmentAngleForPanel(
      pan.shotType,
      pan.cameraAngle,
      pan.blockingAxis,
      pan.action,
      pan.environmentAngle,
    );
    const angleUrl = env?.referenceAngles?.[chosenAngle];
    const envRefPayload = env?.referenceUrl
      ? {
          id: env.id,
          name: env.name,
          url: angleUrl || env.referenceUrl,
          sheetMode: env.sheetMode || "multi-angle-sheet",
          angleKey: chosenAngle,
          alreadySingleAngle: Boolean(angleUrl),
        }
      : null;
    const subLm = pan.subLandmarkId
      ? env?.subLandmarks?.find((sl) => sl.id === pan.subLandmarkId)
      : undefined;
    const subRefPayload = subLm?.referenceUrl
      ? { id: subLm.id, name: subLm.name, url: subLm.referenceUrl }
      : null;

    const qc = await postJson<{
      audit?: PanelQualityAudit;
      qualityAudit?: PanelQualityAudit;
    }>(
      "/api/studio/inspect-panel",
      {
        panelImageUrl: pan.imageUrl!,
        projectId: project.id,
        chapterId: ch.id,
        panelId: pan.id,
        characterReferences: charRefsPayload,
        environmentReference: envRefPayload,
        subLandmarkReference: subRefPayload,
        expectedOutfitSummary: compiled.outfitLockSummary || "",
        expectedLandmarks: compiled.mandatoryLandmarks || [],
        physicsMode: compiled.physicsMode || "grounded",
        actionText: pan.action || "",
        poseDirective: pan.poseDirective || "",
        handAndPropAction: pan.handAndPropAction || "",
        retryCount: pan.autoRetryCount || 0,
      },
      signal,
    );
    const auditResult = qc.audit || qc.qualityAudit;
    if (auditResult) {
      if (auditResult.verdict !== "pass") reviewCount += 1;
      currentPanels = currentPanels.map((item) =>
        item.id === pan.id
          ? {
              ...item,
              qualityAudit: auditResult,
              retryBoostHint: auditResult.retryBoostHint || item.retryBoostHint,
            }
          : item,
      );
      reports.push({
        panelId: pan.id,
        orderIndex: pan.orderIndex,
        verdict: auditResult.verdict,
        summary: auditResult.summaryAr,
      });
      void recordV2GenerationOutcome({
        projectId: project.id,
        chapterId: ch.id,
        panelId: pan.id,
        cacheKey: `vision-qc:${pan.id}:${pan.imageUrl}`,
        providerId: "gemini-vision",
        model: "vision-qc",
        kind: "text",
        outcome: "charged",
        costUsd: 0.005,
        note: `فحص بصري للوحة #${pan.orderIndex}: ${auditResult.verdict}`,
      });
    }
  }
  project = replaceChapter(project, { ...ch, panels: currentPanels });
  return {
    output: {
      chapterNumber,
      inspectedCount: reports.length,
      reviewCount,
      reports,
    },
    updatedProject: project,
    activeOutputPort: reviewCount > 0 ? "review" : "pass",
    status: reviewCount > 0 ? "warning" : "done",
    subSteps: doneSteps(node.subSteps, {
      "inspect-vision": `تم فحص ${reports.length} لوحة`,
      "surface-detect": p.detectSurfaces ? "كشف الشاشات مفعّل" : "متخطى",
      "gate-route": reviewCount > 0 ? `${reviewCount} تحتاج مراجعة` : "جميع اللوحات سليمة",
    }),
    itemCount: reports.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runBubblePlacementAuditNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, signal, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  if (ch.panels.length === 0) {
    return {
      output: {
        chapterNumber,
        totalPanelsChecked: 0,
        totalAdjustedBubbles: 0,
        multiCharacterPanels: 0,
        mode: String(p.auditMode || "local"),
        warnings: ["لا توجد لوحات في هذا الفصل لتدقيق الفقاعات."],
      },
      updatedProject: project,
      activeOutputPort: "main",
      status: "warning",
      subSteps: doneSteps(node.subSteps, {
        "scan-faces": "0 لوحات متاحة",
        "place-tails": "تم التجاوز",
        "optional-batch": "لم يُطلب",
      }),
      itemCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }

  const rawMode = String(p.auditMode || "local");
  const mode: "local" | "batch-ai" | "hybrid" =
    rawMode === "batch-ai" || rawMode === "hybrid" ? rawMode : "local";
  const respectUserMoved = p.respectUserMoved !== false;
  const charNamesById = new Map<string, string>(
    project.characters.map((c) => [c.id, c.canonicalName]),
  );
  const charProfiles = project.characters.map((c) => ({
    id: c.id,
    name: c.canonicalName,
    portraitUrl: c.portraitUrl || undefined,
    visualHint: `${c.visualFixed?.hair || ""} ${c.visualFixed?.palette || ""}`.trim(),
  }));

  const auditRes = await auditChapterBubbles({
    panels: ch.panels,
    mode,
    characterNamesById: charNamesById,
    characterProfiles: charProfiles,
    respectUserMoved,
    signal,
  });

  const byId = new Map(auditRes.panelResults.map((r) => [r.panelId, r]));
  const auditedAt = new Date().toISOString();
  const nextPanels: StoryboardPanel[] = ch.panels.map((pan) => {
    const res = byId.get(pan.id);
    if (!res) return pan;
    return {
      ...pan,
      bubbles: res.bubbles,
      screenOverlays: res.screenOverlays ?? pan.screenOverlays,
      bubbleAuditSummary: {
        mode: res.mode,
        checkedAt: auditedAt,
        adjustedCount: res.adjustedBubblesCount,
        characterCount: res.characterCountEstimate,
        warnings: res.warnings,
      },
    };
  });

  project = replaceChapter(project, { ...ch, panels: nextPanels });
  const usedBatchAi = auditRes.panelResults.some((r) => r.mode === "batch-ai");

  return {
    output: {
      chapterNumber,
      mode,
      usedBatchAi,
      totalPanelsChecked: auditRes.totalPanelsChecked,
      totalAdjustedBubbles: auditRes.totalAdjustedBubbles,
      multiCharacterPanels: auditRes.multiCharacterPanels,
      warnings: auditRes.warnings,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: auditRes.warnings.length > 0 ? "warning" : "done",
    subSteps: doneSteps(node.subSteps, {
      "scan-faces": `فحص ${auditRes.totalPanelsChecked} لوحة · ${auditRes.multiCharacterPanels} متعددة الشخصيات`,
      "place-tails": `ضبط ${auditRes.totalAdjustedBubbles} فقاعة/ذيل`,
      "optional-batch": usedBatchAi ? "تم تدقيق دُفعي واحد للفصل" : "مجاني 100% (0 استدعاءات LLM)",
    }),
    itemCount: auditRes.totalAdjustedBubbles || auditRes.totalPanelsChecked,
    durationMs: Date.now() - startedAt,
  };
}

export async function runLayerCompositorBubblesNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  let bubblesTotal = 0;
  const nextPanels = ch.panels.map((pan) => {
    const nextBubbles =
      p.applyMoodStyles !== false
        ? assignDynamicBubbleStylesForPanel({
            bubbles: pan.bubbles || [],
            action: pan.action,
            colorMood: pan.colorMood,
            lighting: pan.lighting,
            shotType: pan.shotType,
            timelineMode: pan.timelineMode,
            genre: project.discovery?.primaryGenre,
            forceReassign: true,
          })
        : pan.bubbles || [];
    bubblesTotal += nextBubbles.length;
    return { ...pan, bubbles: nextBubbles };
  });
  const grain = Math.min(1, Math.max(0, Number(p.paperGrainOpacity ?? 0.12)));
  project = {
    ...replaceChapter(project, { ...ch, panels: nextPanels }),
    paperGrainGlobal: grain,
  };
  return {
    output: {
      chapterNumber,
      panelsStyled: nextPanels.length,
      bubblesTotal,
      paperGrainOpacity: grain,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    subSteps: doneSteps(node.subSteps, {
      "mood-map": `${bubblesTotal} فقاعة مهيأة`,
      "layer-sync": `تخشين الورق ${Math.round(grain * 100)}%`,
    }),
    itemCount: nextPanels.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runArtDirectionQaNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  let ch = ensured.chapter;
  const phase = String(p.phase || "full") as "pre-render" | "post-render" | "full";
  const isPreRenderOnly = phase === "pre-render";
  const isPostRenderOnly = phase === "post-render";
  let usedAi = false;
  let aiScenesUpdated = 0;
  let aiWearAdded = 0;

  const allScenesAlreadyLocked =
    (ch.plan?.scenes?.length || 0) > 0 &&
    ch.plan.scenes.every((sc) => Boolean(sc.colorScript) && Boolean(sc.lightVector));

  const shouldRunAi =
    p.useAiDirector !== false &&
    (ch.plan?.scenes?.length || 0) > 0 &&
    (!isPostRenderOnly || !allScenesAlreadyLocked);

  if (shouldRunAi) {
    try {
      const resp = await fetch("/api/studio/art-direct-chapter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctx.signal,
        body: JSON.stringify({
          scenes: (ch.plan.scenes || []).map((sc, idx) => ({
            sceneIndex: idx + 1,
            title: sc.title,
            locationName: sc.locationName,
            timeOfDay: sc.timeOfDay,
            conflict: sc.conflict,
            sideLandmarkNotes: sc.sideLandmarkNotes || "",
          })),
          characters: (project.characters || []).map((c) => c.canonicalName),
          draftText: getActiveDraftText(ch).slice(0, 4000),
        }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as AiArtDirectionPayload;
        const merged = mergeAiArtDirectionIntoProject(project, ch, payload);
        project = merged.project;
        ch = merged.chapter;
        aiScenesUpdated = merged.aiScenesUpdated;
        aiWearAdded = merged.aiWearAdded;
        usedAi = true;
      }
    } catch {
      // Graceful fallback to local deterministic art-direction rules
    }
  }

  const applied = applyAutoArtDirectionAndRhythmFix(project, ch, {
    applySfx: isPreRenderOnly ? false : p.applySfx !== false,
    applyLayoutVariety: isPreRenderOnly ? false : p.applyLayoutVariety !== false,
    applyWearLedger: p.applyWearLedger !== false,
    applyVfx: isPreRenderOnly ? false : p.applyVfx !== false,
  });

  const finalChapter: ChapterEntry = {
    ...applied.chapter,
    colorScriptEnabled: p.enableColorScriptLut === true,
  };
  project = {
    ...applied.project,
    chapters: applied.project.chapters.map((c) => (c.id === finalChapter.id ? finalChapter : c)),
  };

  const report = analyzeScrollFoldAndRhythm(finalChapter);
  const totalWearAdded = aiWearAdded + applied.addedWearCount;
  const unresolvedWarns = isPreRenderOnly
    ? 0
    : report.issues.filter((i) => i.severity === "warn").length;

  return {
    output: {
      chapterNumber,
      phase,
      usedAiDirector: usedAi,
      score: report.score,
      estimatedFolds: report.estimatedFolds,
      issuesCount: report.issues.length,
      aiScenesUpdated,
      addedSfxCount: applied.addedSfxCount,
      addedVfxCount: applied.addedVfxCount,
      adjustedLayoutsCount: applied.adjustedLayoutsCount,
      addedWearCount: totalWearAdded,
      colorScriptEnabled: finalChapter.colorScriptEnabled,
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: unresolvedWarns > 3 ? "warning" : "done",
    subSteps: doneSteps(node.subSteps, {
      "color-light": usedAi
        ? `AI قفل ${aiScenesUpdated} مشهد (لون + اتجاه ضوء)`
        : allScenesAlreadyLocked && isPostRenderOnly
          ? `مقفول مسبقاً قبل الرسم (${finalChapter.plan?.scenes?.length || 0} مشهد)`
          : `تثبيت محلي لمخطط الألوان والضوء (${finalChapter.plan?.scenes?.length || 0} مشهد)`,
      "wear-ledger": `${totalWearAdded} حالة ملابس/جروح جديدة`,
      "scroll-qa": isPreRenderOnly
        ? `جاهز للرسم — سيُحقن قفل الضوء والملابس في البرومبت`
        : `النتيجة ${report.score}/100 · ${report.estimatedFolds} طيّة · +${applied.addedSfxCount} SFX · +${applied.addedVfxCount} VFX · ${applied.adjustedLayoutsCount} تخطيط`,
    }),
    itemCount: finalChapter.panels.length,
    durationMs: Date.now() - startedAt,
  };
}

export async function runReaderExportNode(ctx: WorkflowNodeContext): Promise<NodeExecutionOutcome> {
  const { node, p, startedAt, chapterNumber } = ctx;
  let project = ctx.project;

  const ensured = ensureChapter(project, chapterNumber);
  project = ensured.project;
  const ch = ensured.chapter;
  const renderedCount = ch.panels.filter((pan) => Boolean(pan.imageUrl)).length;
  return {
    output: {
      chapterNumber,
      chapterTitle: ch.title,
      totalPanels: ch.panels.length,
      renderedImages: renderedCount,
      exportFormat: String(p.exportFormat || "webtoon-strip"),
      panels: ch.panels.map((pan) => ({
        id: pan.id,
        orderIndex: pan.orderIndex,
        imageUrl: pan.imageUrl,
        bubblesCount: pan.bubbles?.length || 0,
      })),
    },
    updatedProject: project,
    activeOutputPort: "main",
    status: "done",
    openReader: p.openReaderOnComplete !== false,
    subSteps: doneSteps(node.subSteps, {
      "sync-reader": `${renderedCount}/${ch.panels.length} لوحة جاهزة بالقارئ`,
      "pack-ready": `صيغة: ${String(p.exportFormat || "webtoon-strip")}`,
    }),
    itemCount: ch.panels.length,
    durationMs: Date.now() - startedAt,
  };
}
