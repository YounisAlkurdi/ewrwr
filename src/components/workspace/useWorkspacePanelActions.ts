import type React from "react";
import { inferEntityType } from "../../lib/bibleExtractor";
import {
  auditChapterBubbles,
  autoPlacePanelBubblesLocally,
} from "../../lib/bubblePlacementEngine";
import {
  autoBindPanelsToChapterBible,
  compileCharacterSheetPrompt,
  compileEnvironmentSheetPrompt,
  resolveEnvironmentAngleForPanel,
  resolveImageAdapter,
} from "../../lib/chapterAutoBinder";
import { resolveGuardrails } from "../../lib/contentGuardrails";
import {
  buildContinuationBeatsDraft,
  pickSequenceCandidatePanels,
} from "../../lib/panelStripPrompt";
import { matchBestPoseReferenceForPanel } from "../../lib/poseLibrary";
import { shouldAttachPropImage } from "../../lib/precisionEngine";
import {
  compilePanelPrompt,
  prioritizePanelCharacters,
  resolveChapterSize,
  sha256Hex,
} from "../../lib/promptCompiler";
import { resolveProviderCapabilities } from "../../lib/providerCapabilities";
import { resolveChapterReactionStickers } from "../../lib/reactionStickers";
import {
  resolveHybridPanelRoute,
  splitMultiCharPanelPair,
} from "../../lib/smartAutomationRouter";
import { notifyServerRevision, patchProjectEntity } from "../../lib/storeSync";
import { buildHybridRenderPlan } from "../../lib/studioCraftUpgrade";
import {
  buildPanelBridgeBundle,
  resolvePanelAspectRatio,
} from "../../lib/workspaceBridgeBundle";
import type {
  ChapterEntry,
  CharacterEntry,
  DialogueBubble,
  EnvironmentEntry,
  PanelQualityAudit,
  ReactionStickerSpec,
  StoryboardPanel,
  StudioProject,
} from "../../types/studio";

export interface UseWorkspacePanelActionsParams {
  project: StudioProject;
  chapter: ChapterEntry | undefined;
  selectedPanel: StoryboardPanel | null;
  chapterHasDraft: boolean;
  chapterCharacters: CharacterEntry[];
  chapterEnvironments: EnvironmentEntry[];
  activeImageProviderId: string;
  activeImageModel: string;
  adapterTab: "text" | "comfy" | "openai";
  useHybridBatchRender: boolean;
  newBubbleText: string;
  newBubbleSpeaker: string;
  newBubbleKind: DialogueBubble["kind"];
  setBusyAction: (action: string | null) => void;
  setGeneratingPortraitCharId: (id: string | null) => void;
  setGeneratingEnvRefId: (id: string | null) => void;
  setBatchStatus: (status: { current: number; total: number } | null) => void;
  setInspectingPanelId: (id: string | null) => void;
  setDetectingSurfacesPanelId: (id: string | null) => void;
  setAuditingBubbles: (v: boolean) => void;
  setSelectedPanelId: (id: string) => void;
  setSelectedBubbleId: (id: string | null) => void;
  setNewBubbleText: (v: string) => void;
  setNewBubbleSpeaker: (v: string) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  updateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function resolveSelectedAdapter(
  activeImageProviderId: string,
  adapterTab: "text" | "comfy" | "openai",
): string {
  if (activeImageProviderId === "gemini-image") return "gemini-image";
  if (activeImageProviderId === "cloudflare-ai") return "cloudflare-ai";
  if (activeImageProviderId === "pollinations-free") return "pollinations-free";
  if (activeImageProviderId === "custom-image" || adapterTab === "openai") return "openai-compatible";
  return "comfyui";
}

export function useWorkspacePanelActions({
  project,
  chapter,
  selectedPanel,
  chapterHasDraft,
  chapterCharacters,
  chapterEnvironments,
  activeImageProviderId,
  activeImageModel,
  adapterTab,
  useHybridBatchRender,
  newBubbleText,
  newBubbleSpeaker,
  newBubbleKind,
  setBusyAction,
  setGeneratingPortraitCharId,
  setGeneratingEnvRefId,
  setBatchStatus,
  setInspectingPanelId,
  setDetectingSurfacesPanelId,
  setAuditingBubbles,
  setSelectedPanelId,
  setSelectedBubbleId,
  setNewBubbleText,
  setNewBubbleSpeaker,
  onUpdateProject,
  updateChapter,
  onNotify,
}: UseWorkspacePanelActionsParams) {
  const handleGenerateCharacterPortrait = async (charId: string): Promise<boolean> => {
    if (!chapter) return false;
    const targetChar = project.characters.find((c) => c.id === charId);
    if (!targetChar) return false;
    setGeneratingPortraitCharId(charId);
    try {
      const sheet = compileCharacterSheetPrompt(project, targetChar, chapter.number);
      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter: resolveSelectedAdapter(activeImageProviderId, adapterTab),
          modelOverride: activeImageModel || undefined,
          prompt: sheet.prompt,
          compactPrompt: sheet.compactPrompt,
          negativePrompt: sheet.negativePrompt,
          size: sheet.size,
          aspectRatio: sheet.aspectRatio,
          strictReferenceLock: false,
          guardrails: resolveGuardrails(project),
          persistTarget: {
            projectId: project.id,
            kind: "character-portrait",
            entityId: charId,
            preserveApproved: true,
            sheetLayout: sheet.layout,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "مزود الصور غير مهيأ لتوليد ورقة الشخصية المرجعية.", true);
        return false;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      const imageUrlStr = String(json.imageUrl);
      onUpdateProject((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === charId
            ? {
                ...c,
                portraitUrl: imageUrlStr,
                portraitUpdatedAt: nowIso,
                sheetLayout: sheet.layout,
                referenceApproved: true,
              }
            : c,
        ),
        updatedAt: nowIso.slice(0, 10),
      }));
      if (!json.persisted) {
        void patchProjectEntity({
          projectId: project.id,
          kind: "character",
          entityId: charId,
          upsert: true,
          patch: {
            ...targetChar,
            portraitUrl: imageUrlStr,
            portraitUpdatedAt: nowIso,
            sheetLayout: sheet.layout,
            referenceApproved: true,
          },
          keepalive: true,
        });
      }
      onNotify(
        sheet.layout === "portrait"
          ? `تم توليد واعتماد البورتريه المرجعي لـ «${targetChar.canonicalName}».`
          : `تم توليد واعتماد ورقة زوايا متعددة في صورة واحدة لـ «${targetChar.canonicalName}» بأسلوب المشروع.`,
      );
      return true;
    } catch {
      onNotify("تعذّر الاتصال بمزود الصور.", true);
      return false;
    } finally {
      setGeneratingPortraitCharId(null);
    }
  };

  const handleGenerateAllMissingPortraits = async () => {
    if (!chapterHasDraft) {
      onNotify(
        "أنشئ مسودة الفصل والاتساق أولًا لتحديد الشخصيات الحاضرة جسديًا قبل توليد صور المراجع.",
        true,
      );
      return;
    }
    const missing = chapterCharacters.filter((c) => !c.portraitUrl);
    if (missing.length === 0) {
      onNotify("كل الشخصيات الحاضرة في هذا الفصل تملك صورًا مرجعية بالفعل.");
      return;
    }
    setBusyAction("portraits-batch");
    let generated = 0;
    try {
      for (const ch of missing) {
        const ok = await handleGenerateCharacterPortrait(ch.id);
        if (!ok) break;
        generated += 1;
      }
      if (generated > 0) {
        onNotify(`تم تجهيز واعتماد ${generated} ورقة مرجعية للشخصيات الحاضرة فعليًا في الفصل.`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateEnvRef = async (envId: string): Promise<boolean> => {
    const targetEnv = project.environments.find((e) => e.id === envId);
    if (!targetEnv) return false;
    setGeneratingEnvRefId(envId);
    try {
      const sheet = compileEnvironmentSheetPrompt(project, targetEnv);
      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter: resolveSelectedAdapter(activeImageProviderId, adapterTab),
          modelOverride: activeImageModel || undefined,
          prompt: sheet.prompt,
          compactPrompt: sheet.compactPrompt,
          negativePrompt: sheet.negativePrompt,
          size: sheet.size,
          aspectRatio: sheet.aspectRatio,
          guardrails: resolveGuardrails(project),
          persistTarget: {
            projectId: project.id,
            kind: "environment-ref",
            entityId: envId,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "مزود الصور غير مهيأ لتوليد مرجع الموقع.", true);
        return false;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      const newImageUrl = String(json.imageUrl);
      const isMultiAngle = (targetEnv.sheetMode || "multi-angle-sheet") === "multi-angle-sheet";
      let splitAngles: EnvironmentEntry["referenceAngles"] | undefined;
      if (isMultiAngle) {
        try {
          const splitRes = await fetch("/api/environments/split-angles", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              referenceUrl: newImageUrl,
              projectId: project.id,
              environmentId: envId,
            }),
          });
          if (splitRes.ok) {
            const splitJson = await splitRes.json();
            notifyServerRevision(splitJson.storeRevision);
            if (splitJson.angles) splitAngles = splitJson.angles;
          }
        } catch {
          // Runtime safety net in image-preview will still split on demand
        }
      }
      onUpdateProject((prev) => ({
        ...prev,
        environments: prev.environments.map((e) =>
          e.id === envId
            ? {
                ...e,
                referenceUrl: newImageUrl,
                referenceUpdatedAt: nowIso,
                referenceAngles: splitAngles,
              }
            : e,
        ),
        updatedAt: nowIso.slice(0, 10),
      }));
      if (!json.persisted) {
        void patchProjectEntity({
          projectId: project.id,
          kind: "environment",
          entityId: envId,
          upsert: true,
          patch: {
            ...targetEnv,
            referenceUrl: newImageUrl,
            referenceUpdatedAt: nowIso,
            referenceAngles: splitAngles,
          },
          keepalive: true,
        });
      }
      onNotify(
        splitAngles
          ? `تم توليد مرجع الموقع «${targetEnv.name}» وتقسيمه تلقائيًا إلى 3 زوايا منفصلة.`
          : `تم توليد مرجع الموقع «${targetEnv.name}» بأسلوب المشروع (هذا الموقع فقط).`,
      );
      return true;
    } catch {
      onNotify("تعذّر الاتصال بمزود الصور.", true);
      return false;
    } finally {
      setGeneratingEnvRefId(null);
    }
  };

  const handleGenerateAllMissingEnvs = async () => {
    if (!chapterHasDraft) {
      onNotify(
        "أنشئ مسودة الفصل والاتساق أولًا لتأكيد المواقع المستخدمة وأوصاف زواياها قبل توليد الصور.",
        true,
      );
      return;
    }
    const missing = chapterEnvironments.filter((e) => !e.referenceUrl);
    if (missing.length === 0) {
      onNotify("كل المواقع المستخدمة في هذا الفصل تملك صورًا مرجعية بالفعل.");
      return;
    }
    setBusyAction("envs-batch");
    let generated = 0;
    try {
      for (const env of missing) {
        const ok = await handleGenerateEnvRef(env.id);
        if (!ok) break;
        generated += 1;
      }
      if (generated > 0) {
        onNotify(`تم توليد ${generated} صورة مرجعية لمواقع الفصل.`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const requestPanelImageFromServer = async (
    targetPanel: StoryboardPanel,
    projContext: StudioProject,
    chContext: ChapterEntry,
    adapterOverride?: string,
    modelOverride?: string,
  ): Promise<{
    ok: boolean;
    imageUrl?: string;
    model?: string;
    error?: string;
    refCount?: number;
    refMode?: StoryboardPanel["referenceModeUsed"];
    identityLockKept?: boolean;
    adapterUsed?: string;
    imageSha256?: string;
    ragCitations?: string[];
    persisted?: boolean;
  }> => {
    const compiled = compilePanelPrompt(projContext, targetPanel, chContext);
    const baseAdapter =
      adapterOverride || resolveSelectedAdapter(activeImageProviderId, adapterTab);
    const isManagedCloudAdapter =
      baseAdapter === "gemini-image" ||
      baseAdapter === "cloudflare-ai" ||
      baseAdapter === "pollinations-free";
    const routeDecision = isManagedCloudAdapter
      ? resolveHybridPanelRoute(targetPanel, chContext, baseAdapter, {
          enableHybridRouting: true,
          fallbackImageModel: modelOverride || activeImageModel || undefined,
        })
      : null;
    const effectiveAdapter = routeDecision ? routeDecision.adapter : baseAdapter;
    const effectiveModelOverride =
      modelOverride ||
      routeDecision?.modelOverride ||
      (effectiveAdapter === baseAdapter ? activeImageModel || undefined : undefined);

    const previewCaps = resolveProviderCapabilities(effectiveAdapter, effectiveModelOverride);
    const panelChars = prioritizePanelCharacters(
      projContext,
      targetPanel,
      Math.max(1, Math.min(3, previewCaps.maxImageRefs || 3)),
    );
    const panelEnv = projContext.environments.find((e) => e.id === targetPanel.environmentId);

    const characterReferences = panelChars
      .filter((c) => Boolean(c.portraitUrl))
      .map((c) => ({
        id: c.id,
        name: c.canonicalName,
        url: c.portraitUrl,
        approved: c.referenceApproved,
        sheetLayout: c.sheetLayout || "turnaround-4",
        entityType: inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook),
      }));
    const chosenEnvAngle = resolveEnvironmentAngleForPanel(
      targetPanel.shotType,
      targetPanel.cameraAngle,
      targetPanel.blockingAxis,
      targetPanel.action,
      targetPanel.environmentAngle,
    );
    const angleCropUrl = panelEnv?.referenceAngles?.[chosenEnvAngle];
    const environmentReference = panelEnv?.referenceUrl
      ? {
          id: panelEnv.id,
          name: panelEnv.name,
          url: angleCropUrl || panelEnv.referenceUrl,
          sheetMode: panelEnv.sheetMode || "multi-angle-sheet",
          angleKey: chosenEnvAngle,
          alreadySingleAngle: Boolean(angleCropUrl),
        }
      : null;

    const prevPanelWithImg = chContext.panels
      .filter(
        (p) =>
          p.orderIndex < targetPanel.orderIndex &&
          Boolean(p.imageUrl) &&
          p.environmentId === targetPanel.environmentId &&
          !/extreme[-_\s]?close|ecu|\bcu\b|مقربة|قريبة جد/i.test(p.shotType || ""),
      )
      .sort((a, b) => b.orderIndex - a.orderIndex)[0];
    const matchedProp =
      (targetPanel.activePropId &&
        (projContext.propCards || []).find((p) => p.id === targetPanel.activePropId)) ||
      (projContext.propCards || []).find((p) =>
        `${targetPanel.action} ${targetPanel.handAndPropAction || ""}`
          .toLowerCase()
          .includes(p.name.toLowerCase()),
      ) ||
      null;
    const attachHeroProp =
      shouldAttachPropImage(targetPanel, matchedProp) || Boolean(targetPanel.activePropId);
    const propReference =
      attachHeroProp && matchedProp?.heroImageUrl
        ? {
            id: matchedProp.id,
            name: matchedProp.name,
            url: matchedProp.heroImageUrl,
          }
        : null;
    const activeSubLandmark =
      panelEnv?.subLandmarks?.find((sl) => sl.id === targetPanel.subLandmarkId) ||
      (panelEnv?.subLandmarks || []).find((sl) =>
        `${targetPanel.action || ""} ${targetPanel.englishVisualPrompt || ""}`
          .toLowerCase()
          .includes(sl.name.toLowerCase()),
      );
    const subLandmarkReference = activeSubLandmark?.referenceUrl
      ? {
          id: activeSubLandmark.id,
          name: activeSubLandmark.name,
          url: activeSubLandmark.referenceUrl,
        }
      : null;
    const matchedPose = matchBestPoseReferenceForPanel(projContext, targetPanel, panelChars[0]?.id);
    const poseReference = matchedPose
      ? { id: matchedPose.id, name: matchedPose.name, url: matchedPose.url }
      : null;
    const usedSlots =
      characterReferences.length +
      (environmentReference ? 1 : 0) +
      (propReference ? 1 : 0) +
      (subLandmarkReference ? 1 : 0);
    const styleReference =
      previewCaps.allowPrevPanelChaining && usedSlots < 4 && prevPanelWithImg?.imageUrl
        ? {
            id: prevPanelWithImg.id,
            name: `اللوحة السابقة #${prevPanelWithImg.orderIndex} (ثبات الإضاءة والألوان)`,
            url: prevPanelWithImg.imageUrl,
          }
        : null;
    const previousPanelReference =
      routeDecision?.requiresPreviousPanelRef && prevPanelWithImg?.imageUrl
        ? { orderIndex: prevPanelWithImg.orderIndex, url: prevPanelWithImg.imageUrl }
        : null;
    const ragCitations: string[] = [];

    let parsedWorkflow: Record<string, unknown> | undefined;
    try {
      parsedWorkflow = JSON.parse(compiled.comfyWorkflowJson) as Record<string, unknown>;
    } catch {
      parsedWorkflow = undefined;
    }

    const panelAspectRatio = resolvePanelAspectRatio(targetPanel, chContext.standardSize);
    const usePrecision = (targetPanel.promptMode || "precision") !== "detailed";
    const res = await fetch("/api/providers/image-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adapter: effectiveAdapter,
        modelOverride: effectiveModelOverride,
        promptMode: usePrecision ? "precision" : "detailed",
        prompt:
          usePrecision && compiled.precisionPrompt
            ? compiled.precisionPrompt
            : compiled.structuredText,
        compactPrompt: usePrecision
          ? compiled.precisionPrompt || compiled.compactImagePrompt
          : compiled.compactImagePrompt,
        negativePrompt: usePrecision
          ? compiled.precisionNegative || compiled.negativePrompt
          : compiled.negativePrompt,
        size: resolveChapterSize(chContext.standardSize).openaiSize,
        aspectRatio: panelAspectRatio,
        shotType: targetPanel.shotType || "",
        cameraAngle: targetPanel.cameraAngle || "",
        seed: targetPanel.seed,
        strictReferenceLock: projContext.strictReferenceLock ?? true,
        characterReferences,
        environmentReference,
        subLandmarkReference,
        propReference,
        poseReference,
        previousPanelReference,
        styleReference,
        comfyWorkflow: parsedWorkflow,
        guardrails: resolveGuardrails(projContext),
        persistTarget: {
          projectId: projContext.id,
          kind: "panel-image",
          chapterId: chContext.id,
          entityId: targetPanel.id,
        },
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.imageUrl) {
      return { ok: false, error: json.error || "مزود الصور غير مهيأ على الخادم بعد." };
    }
    notifyServerRevision(json.storeRevision);
    const imgUrl = String(json.imageUrl);
    const imageSha256 = await sha256Hex(imgUrl);
    const refInfo = json.referencesUsed as
      | { count?: number; mode?: StoryboardPanel["referenceModeUsed"] }
      | undefined;
    return {
      ok: true,
      imageUrl: imgUrl,
      model: String(json.model || "مزود صور مخصص"),
      refCount: Number(refInfo?.count || 0),
      refMode: refInfo?.mode,
      identityLockKept: Boolean(json.identityLockKept),
      adapterUsed: typeof json.adapterUsed === "string" ? json.adapterUsed : undefined,
      imageSha256,
      ragCitations,
      persisted: Boolean(json.persisted),
    };
  };

  const handleRequestImagePreview = async (
    panelId: string,
    retryBoostHintOverride?: string,
    escalateToGemini?: boolean,
  ) => {
    if (!chapter) return;
    const targetPanel = chapter.panels.find((p) => p.id === panelId);
    if (!targetPanel) return;

    const effectivePanel: StoryboardPanel = retryBoostHintOverride
      ? {
          ...targetPanel,
          retryBoostHint: retryBoostHintOverride,
          seed: (targetPanel.seed || 100000) + 17,
        }
      : targetPanel;

    if (retryBoostHintOverride) {
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) =>
          p.id === panelId
            ? {
                ...p,
                retryBoostHint: effectivePanel.retryBoostHint,
                seed: effectivePanel.seed,
                qualityAudit: undefined,
              }
            : p,
        ),
      }));
      void patchProjectEntity({
        projectId: project.id,
        kind: "panel",
        chapterId: chapter.id,
        entityId: panelId,
        patch: {
          retryBoostHint: effectivePanel.retryBoostHint,
          seed: effectivePanel.seed,
        },
      });
    }

    setBusyAction("image-preview");
    try {
      const result = await requestPanelImageFromServer(
        effectivePanel,
        project,
        chapter,
        escalateToGemini ? "gemini-image" : undefined,
        escalateToGemini ? "gemini-3.1-flash-lite-image" : undefined,
      );
      if (!result.ok || !result.imageUrl) {
        onNotify(result.error || "مزود الصور غير مهيأ على الخادم بعد.", true);
        return;
      }
      const nowIso = new Date().toISOString();
      const updatedFields: Partial<StoryboardPanel> = {
        imageUrl: result.imageUrl!,
        imageUpdatedAt: nowIso,
        imageSha256: result.imageSha256,
        ragCitations: result.ragCitations,
        modelUsed: result.model || "مزود صور مخصص",
        referenceModeUsed: result.refMode,
        referenceCountUsed: result.refCount ?? 0,
        identityLockKept: result.identityLockKept,
        adapterUsed: result.adapterUsed,
        approvalStatus: "pending",
        qualityAudit: undefined,
      };
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) =>
          p.id === panelId ? { ...p, ...updatedFields } : p,
        ),
      }));
      if ((effectivePanel.bubbles?.length || 0) > 0 || (effectivePanel.screenOverlays?.length || 0) > 0) {
        const charNames = new Map(project.characters.map((c) => [c.id, c.canonicalName]));
        const charProfiles = project.characters.map((c) => ({
          id: c.id,
          name: c.canonicalName,
          portraitUrl: c.portraitUrl || undefined,
          visualHint: `${c.visualFixed?.hair || ""} ${c.visualFixed?.palette || ""}`.trim(),
        }));
        void autoPlacePanelBubblesLocally(
          { ...effectivePanel, ...updatedFields },
          { characterNamesById: charNames, characterProfiles: charProfiles, respectUserMoved: true },
        ).then((analysis) => {
          const auditSummary = {
            mode: "local" as const,
            checkedAt: new Date().toISOString(),
            adjustedCount: analysis.adjustedBubblesCount + analysis.adjustedOverlaysCount,
            characterCount: analysis.characterCountEstimate,
            warnings: analysis.warnings,
          };
          updateChapter((ch) => ({
            ...ch,
            panels: ch.panels.map((p) =>
              p.id === panelId
                ? {
                    ...p,
                    bubbles: analysis.bubbles,
                    screenOverlays: analysis.screenOverlays ?? p.screenOverlays,
                    bubbleAuditSummary: auditSummary,
                  }
                : p,
            ),
          }));
        });
      }
      void patchProjectEntity({
        projectId: project.id,
        kind: "panel",
        chapterId: chapter.id,
        entityId: panelId,
        upsert: !result.persisted,
        patch: result.persisted
          ? {
              imageUpdatedAt: nowIso,
              imageSha256: result.imageSha256,
              ragCitations: result.ragCitations,
              modelUsed: result.model || "مزود صور مخصص",
              referenceModeUsed: result.refMode,
              referenceCountUsed: result.refCount ?? 0,
              identityLockKept: result.identityLockKept,
              adapterUsed: result.adapterUsed,
              approvalStatus: "pending",
            }
          : { ...effectivePanel, ...updatedFields },
        keepalive: true,
      });
      if (result.refCount && result.refCount > 0) {
        onNotify(
          result.identityLockKept
            ? `تم توليد اللوحة مع ربط ${result.refCount} صورة مرجعية بصريًا (${result.refMode}).`
            : `تنبيه: تم توليد اللوحة نصياً فقط (${result.refMode || "prompt-fallback"}) دون حقن صور المراجع.`,
          !result.identityLockKept,
        );
      } else {
        onNotify("تم توليد معاينة اللوحة من الوصف النصي (ارفع أو ولّد بورتريه للشخصيات لتثبيت الملامح).");
      }

      if (
        !retryBoostHintOverride &&
        (effectivePanel.characterIds.length >= 2 ||
          Boolean(effectivePanel.activePropId) ||
          Boolean(effectivePanel.subLandmarkId))
      ) {
        void runPanelVisualQc(
          { ...effectivePanel, ...updatedFields },
          project,
          chapter,
          result.imageUrl,
          false,
        );
      }
    } catch {
      onNotify("تعذّر الاتصال بالخادم.", true);
    } finally {
      setBusyAction(null);
    }
  };

  const runPanelVisualQc = async (
    targetPanel: StoryboardPanel,
    projContext: StudioProject,
    chContext: ChapterEntry,
    imageUrl: string,
    manual = false,
  ) => {
    setInspectingPanelId(targetPanel.id);
    try {
      const compiled = compilePanelPrompt(projContext, targetPanel, chContext);
      const panelChars = prioritizePanelCharacters(projContext, targetPanel, 2);
      const panelEnv = projContext.environments.find((e) => e.id === targetPanel.environmentId);
      const characterReferences = panelChars
        .filter((c) => Boolean(c.portraitUrl))
        .map((c) => ({
          id: c.id,
          name: c.canonicalName,
          url: c.portraitUrl,
          sheetLayout: c.sheetLayout || "turnaround-4",
          entityType: inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook),
        }));
      const chosenEnvAngle = resolveEnvironmentAngleForPanel(
        targetPanel.shotType,
        targetPanel.cameraAngle,
        targetPanel.blockingAxis,
        targetPanel.action,
        targetPanel.environmentAngle,
      );
      const angleCropUrl = panelEnv?.referenceAngles?.[chosenEnvAngle];
      const environmentReference = panelEnv?.referenceUrl
        ? {
            id: panelEnv.id,
            name: panelEnv.name,
            url: angleCropUrl || panelEnv.referenceUrl,
            sheetMode: panelEnv.sheetMode || "multi-angle-sheet",
            angleKey: chosenEnvAngle,
            alreadySingleAngle: Boolean(angleCropUrl),
          }
        : null;
      const activeSubLandmark =
        panelEnv?.subLandmarks?.find((sl) => sl.id === targetPanel.subLandmarkId) ||
        (panelEnv?.subLandmarks || []).find((sl) =>
          `${targetPanel.action || ""} ${targetPanel.englishVisualPrompt || ""}`
            .toLowerCase()
            .includes(sl.name.toLowerCase()),
        );
      const subLandmarkReference = activeSubLandmark?.referenceUrl
        ? {
            id: activeSubLandmark.id,
            name: activeSubLandmark.name,
            url: activeSubLandmark.referenceUrl,
          }
        : null;

      const res = await fetch("/api/studio/inspect-panel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          panelImageUrl: imageUrl,
          projectId: projContext.id,
          chapterId: chContext.id,
          panelId: targetPanel.id,
          characterReferences,
          environmentReference,
          subLandmarkReference,
          expectedOutfitSummary: compiled.outfitLockSummary || "",
          expectedLandmarks: compiled.mandatoryLandmarks || [],
          physicsMode: compiled.physicsMode || "grounded",
          actionText: targetPanel.action || "",
          poseDirective: targetPanel.poseDirective || "",
          handAndPropAction: targetPanel.handAndPropAction || "",
          retryCount: targetPanel.autoRetryCount || 0,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.audit) {
        if (manual) {
          onNotify(json.error || "تعذّر إتمام الفحص البصري للوحة حاليًا.", true);
        }
        return;
      }
      notifyServerRevision(json.storeRevision);
      const audit = json.audit as PanelQualityAudit;
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) =>
          p.id === targetPanel.id
            ? { ...p, qualityAudit: audit, retryBoostHint: audit.retryBoostHint || p.retryBoostHint }
            : p,
        ),
      }));

      const prevRetries = targetPanel.autoRetryCount || 0;
      if (
        !manual &&
        (audit.verdict === "fail" || audit.score < 70 || audit.counts?.landmarksMatch === false) &&
        prevRetries < 1
      ) {
        updateChapter((ch) => ({
          ...ch,
          panels: ch.panels.map((p) =>
            p.id === targetPanel.id
              ? {
                  ...p,
                  autoRetryCount: prevRetries + 1,
                  retryBoostHint: audit.retryBoostHint || p.retryBoostHint,
                }
              : p,
          ),
        }));

        const wrongMultiCharCount =
          targetPanel.characterIds.length >= 2 &&
          (json.recommendedRecovery === "split-pass" ||
            (typeof audit.counts?.personsCount === "number" &&
              audit.counts.personsCount !== targetPanel.characterIds.length));

        if (wrongMultiCharCount) {
          onNotify(
            `رُصد خلل في تعدد الشخصيات (${audit.score}/100) — تفعيل Split-Pass Compositor لدمج الشخصيتين تلقائياً...`,
          );
          try {
            const splitRes = await fetch("/api/studio/panel-split-pass", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                projectId: projContext.id,
                chapterId: chContext.id,
                panelId: targetPanel.id,
              }),
            });
            const splitJson = await splitRes.json();
            if (splitRes.ok && splitJson.ok && splitJson.imageUrl) {
              const nowIso = new Date().toISOString();
              updateChapter((ch) => ({
                ...ch,
                panels: ch.panels.map((p) =>
                  p.id === targetPanel.id
                    ? {
                        ...p,
                        imageUrl: String(splitJson.imageUrl),
                        imageUpdatedAt: nowIso,
                        modelUsed: String(splitJson.model || "split-pass-compositor"),
                        adapterUsed: "split-pass-composite",
                        gateStatus: "retried",
                        autoRetryCount: prevRetries + 1,
                      }
                    : p,
                ),
              }));
              onNotify("تم إصلاح تعدد الشخصيات تلقائياً عبر Split-Pass بنجاح.");
              return;
            }
          } catch {
            // Fall through to Gemini escalation retry below
          }
        }

        onNotify(
          `رُصد خلل جودة (${audit.score}/100) — تنفيذ إعادة رسم تصحيحية على محرك جمناي تلقائياً...`,
        );
        void handleRequestImagePreview(
          targetPanel.id,
          audit.retryBoostHint ||
            "Enforce locked character count, hand-prop contact shadow, and fixed location landmarks strictly.",
          true,
        );
        return;
      }

      if (manual) {
        onNotify(
          audit.verdict === "pass"
            ? `اللوحة مقبولة (${audit.score}/100).`
            : `اللوحة للمراجعة (${audit.score}/100) — راجع المحاور الخمسة أسفل اللوحة.`,
          audit.verdict === "fail",
        );
      }
    } catch {
      if (manual) {
        onNotify("تعذّر الاتصال بخادم الفحص البصري.", true);
      }
    } finally {
      setInspectingPanelId(null);
    }
  };

  const handleDetectSurfaces = async (targetPanel: StoryboardPanel) => {
    if (!chapter) return;
    if (!targetPanel.imageUrl) {
      onNotify("ولّد صورة للوحة أولًا لاكتشاف الساعات والشاشات.", true);
      return;
    }
    setDetectingSurfacesPanelId(targetPanel.id);
    try {
      const matchedScene = chapter.plan.scenes[Math.max(0, (targetPanel.sceneIndex || 1) - 1)];
      const res = await fetch("/api/studio/detect-surfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          panelImageUrl: targetPanel.imageUrl,
          clockTime: matchedScene?.clockTime || "",
          projectId: project.id,
          chapterId: chapter.id,
          panelId: targetPanel.id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        onNotify(json.error || "تعذّر اكتشاف الأسطح في اللوحة.", true);
        return;
      }
      notifyServerRevision(json.storeRevision);
      const count = Array.isArray(json.surfaces) ? json.surfaces.length : 0;
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) =>
          p.id === targetPanel.id ? { ...p, detectedSurfaces: json.surfaces || [] } : p,
        ),
      }));
      onNotify(
        count > 0
          ? `تم اكتشاف ${count} سطح/أسطح ووضع طبقة فيكتور دقيقة عليها.`
          : "لم يُرصد أي ساعة أو شاشة بارزة داخل هذه اللوحة.",
      );
    } catch {
      onNotify("تعذّر الاتصال بخادم اكتشاف الأسطح.", true);
    } finally {
      setDetectingSurfacesPanelId(null);
    }
  };

  const handleSendPanelToGeminiBridge = async (targetPanel: StoryboardPanel) => {
    if (!chapter) return;
    setBusyAction("bridge-panel");
    try {
      const { compiled, references, panelAspectRatio, prompt, scriptSummary } =
        buildPanelBridgeBundle(project, chapter, targetPanel);
      const res = await fetch("/api/bridge/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          chapterId: chapter.id,
          panelId: targetPanel.id,
          panelOrder: targetPanel.orderIndex,
          prompt,
          compactPrompt: compiled.compactImagePrompt,
          negativePrompt: compiled.precisionNegative || compiled.negativePrompt,
          scriptSummary,
          aspectRatio: panelAspectRatio,
          references,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "تعذّر إرسال اللوحة إلى جسر المتصفح الشامل.", true);
        return;
      }
      onNotify(
        `أُرسلت اللوحة #${targetPanel.orderIndex} إلى جسر المتصفح الشامل مع ${references.length} صور مرجعية والسكربت.`,
      );
    } catch {
      onNotify("تعذّر الاتصال بخادم جسر المتصفح الشامل.", true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPanelKitZip = async (targetPanel: StoryboardPanel) => {
    if (!chapter) return;
    setBusyAction("panel-kit-zip");
    try {
      const { compiled, references, prompt, scriptSummary } = buildPanelBridgeBundle(
        project,
        chapter,
        targetPanel,
      );
      const res = await fetch("/api/studio/panel-kit.zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          chapterId: chapter.id,
          panelId: targetPanel.id,
          panelOrder: targetPanel.orderIndex,
          prompt,
          negativePrompt: compiled.precisionNegative || compiled.negativePrompt,
          scriptSummary,
          references,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onNotify(err.error || "تعذّر تجهيز حقيبة مراجع اللوحة.", true);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sifr-panel-${String(targetPanel.orderIndex).padStart(2, "0")}-kit.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(
        `تم تنزيل حقيبة مراجع اللوحة #${targetPanel.orderIndex} (${references.length} صور مرجعية + البرومبت والسكربت).`,
      );
    } catch {
      onNotify("تعذّر تنزيل حقيبة مراجع اللوحة.", true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegenerateWithQcFix = (panel: StoryboardPanel) => {
    const boostHint =
      panel.qualityAudit?.retryBoostHint?.trim() ||
      "Fix face distortion, preserve exact outfit colors with max 1 wristwatch on left wrist, ground every prop with dark contact shadow, and match fixed location landmarks strictly.";
    void handleRequestImagePreview(panel.id, boostHint);
  };

  const handleBatchGenerateChapterPanels = async () => {
    if (!chapter) return;
    const bound = autoBindPanelsToChapterBible(project, chapter.number, chapter.plan, chapter.panels);
    const pendingPanels = bound.panels.filter((p) => !p.imageUrl);
    if (pendingPanels.length === 0) {
      onNotify("كل لوحات هذا الفصل تملك صورًا بالفعل.");
      return;
    }
    updateChapter((ch) => ({ ...ch, panels: bound.panels }));
    setBusyAction("batch-images");
    const plan = buildHybridRenderPlan(pendingPanels, useHybridBatchRender ? "hybrid-2x" : "single");
    setBatchStatus({ current: 0, total: pendingPanels.length });
    let completed = 0;
    let savedCalls = 0;
    const singleQueue: StoryboardPanel[] = [];
    try {
      for (const job of plan.jobs) {
        if (job.kind === "single") {
          singleQueue.push(job.panel);
          continue;
        }
        const [leftPan, rightPan] = job.panels;
        setBatchStatus({
          current: Math.min(pendingPanels.length, completed + 1),
          total: pendingPanels.length,
        });
        try {
          const res = await fetch("/api/studio/generate-panel-strip", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: project.id,
              chapterId: chapter.id,
              panelIds: [leftPan.id, rightPan.id],
              adapterOverride: resolveImageAdapter(activeImageProviderId),
              modelOverride: activeImageModel || undefined,
            }),
          });
          const data = await res.json();
          if (
            res.ok &&
            data?.ok &&
            data.gutterSafetyPassed &&
            Array.isArray(data.updatedPanels) &&
            data.updatedPanels.length === 2
          ) {
            const byId = new Map<
              string,
              { imageUrl: string; imageUpdatedAt?: string; width?: number; height?: number }
            >(
              data.updatedPanels.map(
                (u: {
                  id: string;
                  imageUrl: string;
                  imageUpdatedAt?: string;
                  width?: number;
                  height?: number;
                }) => [u.id, u],
              ),
            );
            const nowIso = new Date().toISOString();
            bound.panels = bound.panels.map((p) => {
              const hit = byId.get(p.id);
              if (!hit) return p;
              return {
                ...p,
                imageUrl: hit.imageUrl,
                imageUpdatedAt: hit.imageUpdatedAt || nowIso,
                naturalWidth: hit.width ?? p.naturalWidth,
                naturalHeight: hit.height ?? p.naturalHeight,
                modelUsed: data.modelUsed || p.modelUsed,
                adapterUsed: "panel-strip-2x",
                approvalStatus: "pending" as const,
                savedImageCall: p.id === rightPan.id,
              };
            });
            updateChapter((ch) => ({
              ...ch,
              panels: ch.panels.map((p) => {
                const hit = byId.get(p.id);
                if (!hit) return p;
                return {
                  ...p,
                  imageUrl: hit.imageUrl,
                  imageUpdatedAt: hit.imageUpdatedAt || nowIso,
                  naturalWidth: hit.width ?? p.naturalWidth,
                  naturalHeight: hit.height ?? p.naturalHeight,
                  modelUsed: data.modelUsed || p.modelUsed,
                  adapterUsed: "panel-strip-2x",
                  approvalStatus: "pending" as const,
                  savedImageCall: p.id === rightPan.id,
                };
              }),
            }));
            completed += 2;
            savedCalls += 1;
            continue;
          }
        } catch {
          // Fall back safely to single panel rendering
        }
        singleQueue.push(leftPan, rightPan);
      }

      for (let i = 0; i < singleQueue.length; i += 1) {
        const target = singleQueue[i];
        setBatchStatus({
          current: Math.min(pendingPanels.length, completed + 1),
          total: pendingPanels.length,
        });
        const livePanels = [...bound.panels];
        const result = await requestPanelImageFromServer(target, project, {
          ...chapter,
          panels: livePanels,
        });
        if (!result.ok || !result.imageUrl) {
          onNotify(result.error || "توقف التوليد التلقائي لعدم توفر مزود الصور.", true);
          break;
        }
        completed += 1;
        const nowIso = new Date().toISOString();
        const panelPatch = {
          imageUrl: result.imageUrl!,
          imageUpdatedAt: nowIso,
          imageSha256: result.imageSha256,
          ragCitations: result.ragCitations,
          modelUsed: result.model || "مزود صور مخصص",
          referenceModeUsed: result.refMode,
          referenceCountUsed: result.refCount ?? 0,
          identityLockKept: result.identityLockKept,
          adapterUsed: result.adapterUsed,
          approvalStatus: "pending" as const,
        };
        bound.panels = bound.panels.map((p) =>
          p.id === target.id ? { ...p, ...panelPatch } : p,
        );
        updateChapter((ch) => ({
          ...ch,
          panels: ch.panels.map((p) =>
            p.id === target.id ? { ...p, ...panelPatch } : p,
          ),
        }));
        void patchProjectEntity({
          projectId: project.id,
          kind: "panel",
          chapterId: chapter.id,
          entityId: target.id,
          upsert: !result.persisted,
          patch: result.persisted ? panelPatch : { ...target, ...panelPatch },
          keepalive: true,
        });
      }
      if (completed > 0) {
        onNotify(
          savedCalls > 0
            ? `اكتمل رسم ${completed} لوحة بالتوليد الهجين (تم توفير ${savedCalls} طلب توليد مع تمرير المراجع تلقائيًا).`
            : `اكتمل رسم ${completed} لوحة مع تمرير مراجع الشخصيات وأزياء الفصل تلقائيًا.`,
        );
      }
    } catch {
      onNotify("انقطع الاتصال أثناء الرسم التلقائي للوحات.", true);
    } finally {
      setBatchStatus(null);
      setBusyAction(null);
    }
  };

  const handleGeneratePanelStrip = async (
    startPanelId?: string,
    expandAfterAnchor = false,
  ) => {
    if (!chapter) return;
    const bound = autoBindPanelsToChapterBible(project, chapter.number, chapter.plan, chapter.panels);
    let workingPanels = [...bound.panels];
    let targetIds: string[] = [];

    if (expandAfterAnchor && startPanelId) {
      const anchorIdx = workingPanels.findIndex((p) => p.id === startPanelId);
      if (anchorIdx < 0) return;
      const anchor = workingPanels[anchorIdx];
      const addedBeats = buildContinuationBeatsDraft(anchor, 2);
      const inserted = [
        ...workingPanels.slice(0, anchorIdx + 1),
        ...addedBeats,
        ...workingPanels.slice(anchorIdx + 1),
      ].map((p, idx) => ({ ...p, orderIndex: idx + 1 }));
      workingPanels = inserted;
      updateChapter((ch) => ({ ...ch, panels: workingPanels }));
      targetIds = anchor.imageUrl
        ? addedBeats.map((b) => b.id)
        : [anchor.id, ...addedBeats.map((b) => b.id)];
      setSelectedPanelId(addedBeats[0].id);
    } else {
      const picked = pickSequenceCandidatePanels({ ...chapter, panels: workingPanels }, startPanelId, 3);
      if (picked.length < 2) {
        onNotify(
          "يلزم وجود لوحتين أو 3 لوحات متتالية على الأقل، أو استخدم «توسيع لـ 3 لوحات» من أي لوحة.",
          true,
        );
        return;
      }
      targetIds = picked.map((p) => p.id);
    }

    setBusyAction("strip-3x");
    try {
      await patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: chapter.id,
        patch: { panels: workingPanels },
        keepalive: true,
      });

      const resolvedBaseAdapter = resolveImageAdapter(activeImageProviderId);
      const adapterForStrip = resolvedBaseAdapter === "cloudflare-ai" ? "gemini-image" : undefined;

      const res = await fetch("/api/studio/generate-panel-strip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          chapterId: chapter.id,
          panelIds: targetIds,
          adapterOverride: adapterForStrip,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        strategy?: string;
        panelCount?: number;
        modelUsed?: string;
        updatedPanels?: Array<{
          id: string;
          orderIndex: number;
          imageUrl: string;
          imageUpdatedAt: string;
        }>;
      } | null;

      if (!res.ok || !json?.ok || !Array.isArray(json.updatedPanels)) {
        onNotify(json?.error || "تعذّر توليد وتقطيع شريط اللوحات المتتالية.", true);
        return;
      }

      const byId = new Map(json.updatedPanels.map((u) => [u.id, u]));
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) => {
          const hit = byId.get(p.id);
          if (!hit) return p;
          return {
            ...p,
            imageUrl: hit.imageUrl,
            imageUpdatedAt: hit.imageUpdatedAt,
            modelUsed: json.modelUsed || p.modelUsed,
            adapterUsed: `panel-strip-${json.panelCount || targetIds.length}x`,
            referenceModeUsed: "multimodal-ref",
            approvalStatus: "pending" as const,
          };
        }),
      }));
      onNotify(
        `تم توليد وقص ${json.updatedPanels.length} لوحات متتالية بدقة 800px في طلب واحد (${json.strategy || "auto"}).`,
      );
    } catch {
      onNotify("تعذّر الاتصال بالخادم لتوليد الشريط المتتالي.", true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpscaleSelectedPanel = async (panelId: string) => {
    if (!chapter) return;
    setBusyAction("upscale-panel");
    try {
      const res = await fetch("/api/studio/upscale-panel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          chapterId: chapter.id,
          panelId,
          targetWidth: 800,
          inkFinish: "naver-cool",
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        imageUrl?: string;
        imageUpdatedAt?: string;
        width?: number;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.imageUrl) {
        onNotify(json?.error || "تعذّر رفع دقة وحدّة اللوحة.", true);
        return;
      }
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) =>
          p.id === panelId
            ? {
                ...p,
                imageUrl: json.imageUrl!,
                imageUpdatedAt: json.imageUpdatedAt || new Date().toISOString(),
              }
            : p,
        ),
      }));
      onNotify(`تم تحسين حدّة اللوحة ورفع عرضها إلى ${json.width || 800}px بنجاح.`);
    } catch {
      onNotify("تعذّر الاتصال بالخادم لرفع الدقة.", true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadPanelImage = (panelId: string, file: File) => {
    if (!chapter) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      void sha256Hex(dataUrl).then((hash) => {
        updateChapter((ch) => ({
          ...ch,
          panels: ch.panels.map((p) =>
            p.id === panelId
              ? {
                  ...p,
                  imageUrl: dataUrl,
                  imageSha256: hash,
                  modelUsed: "رفع يدوي من الكاتب",
                  approvalStatus: "pending",
                }
              : p,
          ),
        }));
        void patchProjectEntity({
          projectId: project.id,
          kind: "panel",
          chapterId: chapter.id,
          entityId: panelId,
          patch: {
            imageUrl: dataUrl,
            imageSha256: hash,
            modelUsed: "رفع يدوي من الكاتب",
            approvalStatus: "pending",
          },
        });
        onNotify(`تم رفع صورة اللوحة وحساب بصمة SHA-256 (${hash.slice(0, 10)}…).`);
      });
    };
    reader.readAsDataURL(file);
  };

  const handleAddBubble = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPanel || !newBubbleText.trim()) return;
    const bubble: DialogueBubble = {
      id: `bub-${Date.now()}`,
      kind: newBubbleKind,
      speaker: newBubbleSpeaker.trim(),
      text: newBubbleText.trim(),
      xPercent: 12,
      yPercent: 15,
      widthPercent: 44,
      tail: newBubbleKind === "speech" ? "right" : "none",
      fontSize: "md",
      showSpeaker: false,
    };
    updateChapter((ch) => ({
      ...ch,
      panels: ch.panels.map((p) =>
        p.id === selectedPanel.id ? { ...p, bubbles: [...p.bubbles, bubble] } : p,
      ),
    }));
    setNewBubbleText("");
    setNewBubbleSpeaker("");
  };

  const handleAddNameplateBubble = () => {
    if (!selectedPanel) return;
    const label =
      newBubbleText.trim() ||
      selectedPanel.characterIds
        .map((id) => project.characters.find((c) => c.id === id)?.canonicalName)
        .filter(Boolean)[0] ||
      "رئيس النادي — الاسم";
    const bubble: DialogueBubble = {
      id: `bub-np-${Date.now()}`,
      kind: "narration",
      speaker: "",
      text: label,
      xPercent: 8,
      yPercent: 62,
      widthPercent: 34,
      tail: "none",
      fontSize: "sm",
      showSpeaker: false,
      stylePresetId: "char-nameplate",
      styleLocked: true,
    };
    updateChapter((ch) => ({
      ...ch,
      panels: ch.panels.map((p) =>
        p.id === selectedPanel.id ? { ...p, bubbles: [...p.bubbles, bubble] } : p,
      ),
    }));
    setNewBubbleText("");
  };

  const updateBubble = (
    panelId: string,
    bubbleId: string,
    patch: Partial<DialogueBubble>,
  ) => {
    updateChapter((ch) => ({
      ...ch,
      panels: ch.panels.map((p) =>
        p.id === panelId
          ? {
              ...p,
              bubbles: p.bubbles.map((b) =>
                b.id === bubbleId ? { ...b, ...patch } : b,
              ),
            }
          : p,
      ),
    }));
  };

  const deleteBubble = (panelId: string, bubbleId: string) => {
    updateChapter((ch) => ({
      ...ch,
      panels: ch.panels.map((p) =>
        p.id === panelId
          ? {
              ...p,
              bubbles: p.bubbles.filter((x) => x.id !== bubbleId),
            }
          : p,
      ),
    }));
  };

  const handleQuickAddSfx = (panel: StoryboardPanel, sfxText: string) => {
    const existingSfxCount = (panel.bubbles || []).filter((b) => b.kind === "sfx").length;
    const offsetSlots: Array<[number, number, number]> = [
      [24, 18, -8],
      [44, 42, 7],
      [14, 58, -6],
      [38, 12, 9],
      [22, 72, -5],
    ];
    const [xPercent, yPercent, rotation] = offsetSlots[existingSfxCount % offsetSlots.length];
    const newSfx: DialogueBubble = {
      id: `sfx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: "sfx",
      speaker: "",
      text: sfxText,
      xPercent,
      yPercent,
      widthPercent: 40,
      tail: "none",
      fontSize: "lg",
      fontFamily: "sfx",
      rotation,
      zIndex: 10 + (existingSfxCount % 5),
      showSpeaker: false,
      userMoved: true,
      autoPlacedSource: "manual",
    };
    updateChapter((ch) => ({
      ...ch,
      panels: ch.panels.map((p) =>
        p.id === panel.id ? { ...p, bubbles: [...p.bubbles, newSfx] } : p,
      ),
    }));
    setSelectedBubbleId(newSfx.id);
    onNotify(
      `أُضيف مؤثر صوتي «${sfxText}» — انقر عليه فوق اللوحة لتحريكه أو حذفه، أو احذفه مباشرة من الشريط.`,
    );
  };

  const handleSplitSelectedPanel = (panel: StoryboardPanel) => {
    const [leftPanel, rightPanel] = splitMultiCharPanelPair(panel);
    updateChapter((ch) => {
      const expanded: StoryboardPanel[] = [];
      for (const item of ch.panels) {
        if (item.id === panel.id) {
          expanded.push(leftPanel, rightPanel);
        } else {
          expanded.push(item);
        }
      }
      return {
        ...ch,
        panels: expanded.map((item, idx) => ({ ...item, orderIndex: idx + 1 })),
      };
    });
    setSelectedPanelId(leftPanel.id);
    onNotify("تم تقسيم اللوحة إلى لوحتين متقابلتين (2-up Split) — شخصية واحدة لكل نصف.");
  };

  const updateScreenOverlay = (
    panelId: string,
    overlayId: string,
    patch: Partial<NonNullable<StoryboardPanel["screenOverlays"]>[number]>,
  ) => {
    updateChapter((ch) => ({
      ...ch,
      panels: ch.panels.map((p) =>
        p.id === panelId
          ? {
              ...p,
              screenOverlays: (p.screenOverlays || []).map((ov) =>
                ov.id === overlayId ? { ...ov, ...patch } : ov,
              ),
            }
          : p,
      ),
    }));
  };

  const updateReactionSticker = (
    panelId: string,
    reactionId: string,
    patch: Partial<ReactionStickerSpec>,
  ) => {
    updateChapter((ch) => {
      const resolvedAll = resolveChapterReactionStickers(ch.panels, project);
      return {
        ...ch,
        panels: ch.panels.map((p, idx) => {
          if (p.id !== panelId) return p;
          const baseList = Array.isArray(p.reactionStickers)
            ? p.reactionStickers
            : resolvedAll[idx] || [];
          return {
            ...p,
            reactionStickers: baseList.map((st) =>
              st.id === reactionId ? { ...st, ...patch, autoPlaced: false } : st,
            ),
          };
        }),
      };
    });
  };

  const deleteReactionSticker = (panelId: string, reactionId: string) => {
    updateChapter((ch) => {
      const resolvedAll = resolveChapterReactionStickers(ch.panels, project);
      return {
        ...ch,
        panels: ch.panels.map((p, idx) => {
          if (p.id !== panelId) return p;
          const baseList = Array.isArray(p.reactionStickers)
            ? p.reactionStickers
            : resolvedAll[idx] || [];
          return {
            ...p,
            reactionStickers: baseList.filter((st) => st.id !== reactionId),
          };
        }),
      };
    });
  };

  const handleSmartPlaceCurrentPanel = async (targetPanel: StoryboardPanel) => {
    setAuditingBubbles(true);
    try {
      const charNames = new Map(project.characters.map((c) => [c.id, c.canonicalName]));
      const charProfiles = project.characters.map((c) => ({
        id: c.id,
        name: c.canonicalName,
        portraitUrl: c.portraitUrl || undefined,
        visualHint: `${c.visualFixed?.hair || ""} ${c.visualFixed?.palette || ""}`.trim(),
      }));
      const analysis = await autoPlacePanelBubblesLocally(targetPanel, {
        characterNamesById: charNames,
        characterProfiles: charProfiles,
        respectUserMoved: false,
      });
      const auditSummary = {
        mode: "local" as const,
        checkedAt: new Date().toISOString(),
        adjustedCount: analysis.adjustedBubblesCount + analysis.adjustedOverlaysCount,
        characterCount: analysis.characterCountEstimate,
        warnings: analysis.warnings,
      };
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) =>
          p.id === targetPanel.id
            ? {
                ...p,
                bubbles: analysis.bubbles,
                screenOverlays: analysis.screenOverlays ?? p.screenOverlays,
                bubbleAuditSummary: auditSummary,
              }
            : p,
        ),
      }));
      onNotify(
        `تم توزيع الفقاعات محلياً مجاناً على اللوحة ${targetPanel.orderIndex} (ضبط ${auditSummary.adjustedCount} عنصر · رُصد ${analysis.characterCountEstimate} شخصية).`,
      );
    } finally {
      setAuditingBubbles(false);
    }
  };

  const handleBatchAuditChapterBubbles = async () => {
    if (!chapter) return;
    setAuditingBubbles(true);
    try {
      const charNames = new Map(project.characters.map((c) => [c.id, c.canonicalName]));
      const charProfiles = project.characters.map((c) => ({
        id: c.id,
        name: c.canonicalName,
        portraitUrl: c.portraitUrl || undefined,
        visualHint: `${c.visualFixed?.hair || ""} ${c.visualFixed?.palette || ""}`.trim(),
      }));
      const res = await auditChapterBubbles({
        panels: chapter.panels,
        mode: "batch-ai",
        characterNamesById: charNames,
        characterProfiles: charProfiles,
        respectUserMoved: true,
      });
      const byId = new Map(res.panelResults.map((r) => [r.panelId, r]));
      const nowIso = new Date().toISOString();
      updateChapter((ch) => ({
        ...ch,
        panels: ch.panels.map((p) => {
          const hit = byId.get(p.id);
          if (!hit) return p;
          return {
            ...p,
            bubbles: hit.bubbles,
            screenOverlays: hit.screenOverlays ?? p.screenOverlays,
            bubbleAuditSummary: {
              mode: hit.mode,
              checkedAt: nowIso,
              adjustedCount: hit.adjustedBubblesCount,
              characterCount: hit.characterCountEstimate,
              warnings: hit.warnings,
            },
          };
        }),
      }));
      onNotify(
        `تم تدقيق ${res.totalPanelsChecked} لوحة بورقة تجميع واحدة اقتصادية (ضُبطت ${res.totalAdjustedBubbles} فقاعة · ${res.multiCharacterPanels} لوحة متعددة الشخصيات).`,
      );
    } catch {
      onNotify("تعذّر إتمام التدقيق الدُفعي للفقاعات.", true);
    } finally {
      setAuditingBubbles(false);
    }
  };

  return {
    handleGenerateCharacterPortrait,
    handleGenerateAllMissingPortraits,
    handleGenerateEnvRef,
    handleGenerateAllMissingEnvs,
    runPanelVisualQc,
    handleDetectSurfaces,
    handleRequestImagePreview,
    handleRegenerateWithQcFix,
    handleBatchGenerateChapterPanels,
    handleGeneratePanelStrip,
    handleUpscaleSelectedPanel,
    handleSendPanelToGeminiBridge,
    handleDownloadPanelKitZip,
    handleUploadPanelImage,
    handleAddBubble,
    handleAddNameplateBubble,
    updateBubble,
    deleteBubble,
    handleQuickAddSfx,
    handleSplitSelectedPanel,
    updateScreenOverlay,
    updateReactionSticker,
    deleteReactionSticker,
    handleSmartPlaceCurrentPanel,
    handleBatchAuditChapterBubbles,
  };
}
