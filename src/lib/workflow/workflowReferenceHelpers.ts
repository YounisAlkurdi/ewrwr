import {
  compileCharacterSheetPrompt,
  compileEnvironmentSheetPrompt,
  resolveImageAdapter,
} from "../chapterAutoBinder";
import { toPureEnglishVisualText } from "../promptHygiene";
import {
  resolveProjectStyleContract,
  shouldPromoteSubLandmarkToLocation,
} from "../styleContract";
import {
  arePropsSemanticallyDuplicate,
  classifyPropVsVfxCandidate,
  enrichEnvironmentDetailsLocally,
} from "../bibleExtractor";
import { inferGraspForText, STARTER_PROP_CARDS } from "../precisionEngine";
import { detectMissingSubLandmarksForChapter } from "../smartAutomationRouter";
import { findReusablePropCard, resolvePropEnglishCue } from "../workflowAutoHeal";
import { resolveGuardrails } from "../contentGuardrails";
import { buildPrologueChapterEntry } from "../prologueEngine";
import {
  postJson,
  replaceChapter,
  WorkflowApiError,
  WorkflowHardStopError,
} from "../workflowNodeHelpers";
import type {
  ChapterEntry,
  EnvironmentEntry,
  StudioProject,
  SubLandmarkRef,
} from "../../types/studio";

export function makeChapterShell(project: StudioProject, chapterNumber: number): ChapterEntry {
  if (chapterNumber === 0) {
    return buildPrologueChapterEntry(project);
  }
  const firstEnv = project.environments[0]?.name || "الموقع الرئيسي";
  const firstChars = project.characters.slice(0, 2).map((c) => c.canonicalName);
  return {
    id: `ch-${chapterNumber}-${Date.now().toString(36)}`,
    number: chapterNumber,
    title: `الفصل ${chapterNumber}`,
    arcName: project.seasonArcs?.[0]?.name || "القوس الأول",
    status: "planning",
    standardSize: project.chapters[0]?.standardSize || "webtoon-800x1280",
    plan: {
      version: 1,
      objective: `تصعيد أحداث الفصل ${chapterNumber} وربطه بالخط الدرامي العام.`,
      arcFunction: `تمهيد وتطوير الفصل ${chapterNumber}`,
      closingHook: "نهاية مفتوحة مشوقة للفصل التالي.",
      allowedReveals: [],
      continuityRequirements: [],
      approvalStatus: "pending",
      updatedAt: new Date().toISOString(),
      scenes: [
        {
          id: `sc-${chapterNumber}-1`,
          title: "المشهد الافتتاحي",
          locationName: firstEnv,
          timeOfDay: "نهار",
          charactersInScene: firstChars,
          conflict: "تأسيس الموقف والتوتر الدرامي.",
          outcomeShift: "تحول الموقف نحو الذروة.",
        },
      ],
    },
    revisions: [],
    activeRevisionId: "",
    panels: [],
    latestSnapshot: null,
    continuityIssues: [],
    editedAfterCanon: false,
  };
}

export function ensureChapter(
  project: StudioProject,
  chapterNumber: number,
): { project: StudioProject; chapter: ChapterEntry } {
  const existing = project.chapters.find((c) => c.number === chapterNumber);
  if (existing) return { project, chapter: existing };
  const created = makeChapterShell(project, chapterNumber);
  const nextChapters = [...project.chapters, created].sort((a, b) => a.number - b.number);
  return {
    project: {
      ...project,
      chapters: nextChapters,
      updatedAt: new Date().toISOString(),
    },
    chapter: created,
  };
}

export async function alignDraftLandmarksWithProject(params: {
  project: StudioProject;
  chapter: ChapterEntry;
  draftText: string;
  textProviderId: string;
  textModel?: string;
  signal?: AbortSignal;
}): Promise<{ project: StudioProject; alignedSubsCount: number }> {
  let { project, chapter } = params;
  const activeRev =
    chapter.revisions.find((r) => r.id === chapter.activeRevisionId) ||
    chapter.revisions[chapter.revisions.length - 1];
  const draftText = params.draftText || activeRev?.text || "";
  if (!draftText.trim() && chapter.panels.length === 0) {
    return { project, alignedSubsCount: 0 };
  }
  if (project.environments.length === 0) {
    return { project, alignedSubsCount: 0 };
  }

  let addedOrUpdatedSubs = 0;
  try {
    const res = await postJson<{
      environmentUpdates?: Array<{
        environmentId: string;
        matchedStateNoteAr?: string;
        lightingDefault?: string;
        weatherAndTime?: string;
        englishLandmarks?: string;
        englishDesc?: string;
      }>;
      detailSubLandmarks?: Array<{
        environmentId: string;
        nameAr: string;
        descriptionAr: string;
        englishDesc: string;
        matchingPanelOrderIndices?: number[];
      }>;
    }>(
      "/api/studio/align-draft-landmarks",
      {
        chapterNumber: chapter.number,
        chapterTitle: chapter.title,
        chapterPlan: chapter.plan,
        draftText,
        structuredBeats: activeRev?.structuredBeats,
        panels: chapter.panels,
        environments: project.environments,
        providerId: params.textProviderId,
        modelOverride: params.textModel,
      },
      params.signal,
    );

    const envUpdateMap = new Map(
      (res.environmentUpdates || []).map((u) => [u.environmentId, u]),
    );
    const panelToSubId = new Map<number, string>();
    const panelToPromotedEnvId = new Map<number, string>();
    const newSubsByEnv = new Map<string, SubLandmarkRef[]>();
    const promotedEnvs: EnvironmentEntry[] = [];

    for (const sl of res.detailSubLandmarks || []) {
      if (!sl.environmentId || !sl.nameAr?.trim()) continue;
      const cleanName = sl.nameAr.trim();
      const parentEnv = project.environments.find((e) => e.id === sl.environmentId);
      const cleanEng = toPureEnglishVisualText(
        sl.englishDesc,
        `Isolated architectural detail study of ${toPureEnglishVisualText(sl.descriptionAr || cleanName, "scene fixture")}, ZERO people, ZERO text`,
      );
      const promoCheck = parentEnv
        ? shouldPromoteSubLandmarkToLocation(parentEnv.name, cleanName, sl.descriptionAr)
        : { shouldPromote: false, reasonAr: "" };

      if (parentEnv && promoCheck.shouldPromote) {
        const normClean = cleanName.toLowerCase();
        const existingEnv =
          project.environments.find((e) => e.name.trim().toLowerCase() === normClean) ||
          promotedEnvs.find((e) => e.name.trim().toLowerCase() === normClean);
        let targetEnvId = existingEnv?.id;
        if (!targetEnvId) {
          targetEnvId = `env-auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const newEnv = enrichEnvironmentDetailsLocally(
            {
              id: targetEnvId,
              name: cleanName,
              versionTag: "v1.0",
              compassLayout: "",
              landmarks: sl.descriptionAr?.trim() || cleanName,
              englishLandmarks: cleanEng,
              englishDesc: cleanEng,
              lightingDefault: parentEnv.lightingDefault || "",
              weatherAndTime: parentEnv.weatherAndTime || "",
              materialsAndPalette: parentEnv.materialsAndPalette || "",
              stateChanges: `تمت ترقيته تلقائياً كموقع مستقل (${promoCheck.reasonAr}) من ${parentEnv.name}`,
              referenceUrl: null,
              subLandmarks: [],
            },
            project,
          );
          promotedEnvs.push(newEnv);
        }
        addedOrUpdatedSubs += 1;
        for (const orderIdx of sl.matchingPanelOrderIndices || []) {
          const idxNum = Number(orderIdx);
          if (!panelToPromotedEnvId.has(idxNum)) {
            panelToPromotedEnvId.set(idxNum, targetEnvId);
          }
        }
        continue;
      }

      const subId = `sublm-${sl.environmentId}-${cleanName.replace(/\s+/g, "-").slice(0, 26)}`;
      const item: SubLandmarkRef = {
        id: subId,
        name: cleanName,
        descriptionAr: sl.descriptionAr?.trim() || cleanName,
        descriptionEn: cleanEng,
        englishDesc: cleanEng,
        parentEnvironmentId: sl.environmentId,
        referenceUrl: null,
        locked: true,
        isDetailRef: true,
        chapterNumbers: [chapter.number],
      };
      const arr = newSubsByEnv.get(sl.environmentId) || [];
      arr.push(item);
      newSubsByEnv.set(sl.environmentId, arr);
      addedOrUpdatedSubs += 1;
      for (const orderIdx of sl.matchingPanelOrderIndices || []) {
        if (!panelToSubId.has(Number(orderIdx))) {
          panelToSubId.set(Number(orderIdx), subId);
        }
      }
    }

    if (envUpdateMap.size > 0 || newSubsByEnv.size > 0 || promotedEnvs.length > 0) {
      project = {
        ...project,
        environments: [
          ...project.environments.map((env) => {
            const upd = envUpdateMap.get(env.id);
            const incomingSubs = newSubsByEnv.get(env.id) || [];
            let nextSubs = [...(env.subLandmarks || [])];
            for (const inc of incomingSubs) {
              const idx = nextSubs.findIndex(
                (s) => s.id === inc.id || s.name.trim() === inc.name.trim(),
              );
              if (idx >= 0) {
                const existing = nextSubs[idx];
                nextSubs[idx] = {
                  ...existing,
                  englishDesc: inc.englishDesc || existing.englishDesc,
                  descriptionEn: inc.englishDesc || existing.descriptionEn,
                  descriptionAr: inc.descriptionAr || existing.descriptionAr,
                  isDetailRef: true,
                  chapterNumbers: Array.from(
                    new Set([...(existing.chapterNumbers || []), chapter.number]),
                  ),
                };
              } else {
                nextSubs.push(inc);
              }
            }
            return {
              ...env,
              lightingDefault: upd?.lightingDefault?.trim() || env.lightingDefault,
              weatherAndTime: upd?.weatherAndTime?.trim() || env.weatherAndTime,
              englishLandmarks: upd?.englishLandmarks
                ? toPureEnglishVisualText(upd.englishLandmarks, env.englishLandmarks || "")
                : env.englishLandmarks,
              englishDesc: upd?.englishDesc
                ? toPureEnglishVisualText(upd.englishDesc, env.englishDesc || "")
                : env.englishDesc,
              stateChanges: upd?.matchedStateNoteAr?.trim()
                ? `${env.stateChanges ? `${env.stateChanges} | ` : ""}ف${chapter.number}: ${upd.matchedStateNoteAr.trim()}`
                : env.stateChanges,
              subLandmarks: nextSubs,
            };
          }),
          ...promotedEnvs,
        ],
      };
    }

    if ((panelToSubId.size > 0 || panelToPromotedEnvId.size > 0) && chapter.panels.length > 0) {
      const nextPanels = chapter.panels.map((pan) => {
        const promotedEnvId = panelToPromotedEnvId.get(pan.orderIndex);
        if (promotedEnvId) {
          return { ...pan, environmentId: promotedEnvId, subLandmarkId: undefined };
        }
        if (pan.subLandmarkId) return pan;
        const matchedSubId = panelToSubId.get(pan.orderIndex);
        return matchedSubId ? { ...pan, subLandmarkId: matchedSubId } : pan;
      });
      chapter = { ...chapter, panels: nextPanels };
      project = replaceChapter(project, chapter);
    }
  } catch (err) {
    if (err instanceof WorkflowApiError && err.creditExhausted) {
      throw new WorkflowHardStopError(
        `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${err.status}) أثناء مطابقة معالم المسودة: ${err.message}`,
        project,
        err.status,
        true,
      );
    }
    // Non-quota errors safely fall back to local pattern extraction below
  }

  const localMissing = detectMissingSubLandmarksForChapter(project, chapter);
  if (localMissing.length > 0) {
    project = {
      ...project,
      environments: project.environments.map((env) => {
        const forEnv = localMissing.filter((m) => m.envId === env.id);
        if (forEnv.length === 0) return env;
        const nextSubs = [...(env.subLandmarks || [])];
        for (const m of forEnv) {
          if (!nextSubs.some((s) => s.id === m.subLandmark.id || s.name === m.subLandmark.name)) {
            nextSubs.push(m.subLandmark);
            addedOrUpdatedSubs += 1;
          }
        }
        return { ...env, subLandmarks: nextSubs };
      }),
    };
  }

  return { project, alignedSubsCount: addedOrUpdatedSubs };
}

export async function generateAndVerifyCharacterRef(params: {
  project: StudioProject;
  char: StudioProject["characters"][number];
  chapterNumber: number;
  resolvedAdapter: ReturnType<typeof resolveImageAdapter>;
  imageModel?: string;
  guardrails: ReturnType<typeof resolveGuardrails>;
  signal?: AbortSignal;
}): Promise<StudioProject> {
  const { project, char, chapterNumber, resolvedAdapter, imageModel, guardrails, signal } = params;
  const sheet = compileCharacterSheetPrompt(project, char, chapterNumber);
  try {
    const imgRes = await postJson<{
      imageUrl?: string;
      verifiedBinarySaved?: boolean;
      verifiedBytes?: number;
    }>(
      "/api/providers/image-preview",
      {
        adapter: resolvedAdapter,
        modelOverride: imageModel,
        prompt: sheet.prompt,
        compactPrompt: sheet.compactPrompt,
        negativePrompt: sheet.negativePrompt,
        size: sheet.size,
        aspectRatio: sheet.aspectRatio,
        guardrails,
        persistTarget: {
          projectId: project.id,
          kind: "character-portrait",
          entityId: char.id,
          sheetLayout: sheet.layout,
        },
      },
      signal,
    );
    const binaryValid =
      Boolean(imgRes.imageUrl) &&
      imgRes.verifiedBinarySaved !== false &&
      (imgRes.verifiedBytes == null || imgRes.verifiedBytes > 0);
    if (!binaryValid) {
      throw new WorkflowHardStopError(
        `فشل التحقق الفعلي من حفظ مرجع الشخصية «${char.canonicalName}» — توقف مسار العمل لحماية الجودة.`,
        project,
        502,
        false,
      );
    }
    return {
      ...project,
      characters: project.characters.map((c) =>
        c.id === char.id ? { ...c, portraitUrl: imgRes.imageUrl!, sheetLayout: sheet.layout } : c,
      ),
    };
  } catch (err) {
    if (err instanceof WorkflowHardStopError) throw err;
    const apiErr = err instanceof WorkflowApiError ? err : null;
    const msg = err instanceof Error ? err.message : "فشل توليد مرجع الشخصية.";
    throw new WorkflowHardStopError(
      apiErr?.creditExhausted
        ? `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${apiErr.status}) أثناء توليد مرجع «${char.canonicalName}»: ${msg}`
        : `توقف مسار العمل عند فشل مرجع «${char.canonicalName}»: ${msg}`,
      project,
      apiErr?.status,
      apiErr?.creditExhausted,
    );
  }
}

export async function generateAndVerifyCharacterExpressionsRef(params: {
  project: StudioProject;
  char: StudioProject["characters"][number];
  chapterNumber: number;
  resolvedAdapter: ReturnType<typeof resolveImageAdapter>;
  imageModel?: string;
  guardrails: ReturnType<typeof resolveGuardrails>;
  signal?: AbortSignal;
}): Promise<{ project: StudioProject; generated: boolean }> {
  const { project, char, chapterNumber, resolvedAdapter, imageModel, guardrails, signal } = params;
  const sheet = compileCharacterSheetPrompt(project, char, chapterNumber, "expressions-sheet");
  try {
    const imgRes = await postJson<{
      imageUrl?: string;
      verifiedBinarySaved?: boolean;
      verifiedBytes?: number;
    }>(
      "/api/providers/image-preview",
      {
        adapter: resolvedAdapter,
        modelOverride: imageModel,
        prompt: sheet.prompt,
        compactPrompt: sheet.compactPrompt,
        negativePrompt: sheet.negativePrompt,
        size: sheet.size,
        aspectRatio: sheet.aspectRatio,
        guardrails,
        persistTarget: {
          projectId: project.id,
          kind: "character-expressions",
          entityId: char.id,
          preserveApproved: true,
          sheetLayout: "expressions-sheet",
        },
      },
      signal,
    );
    const binaryValid =
      Boolean(imgRes.imageUrl) &&
      imgRes.verifiedBinarySaved !== false &&
      (imgRes.verifiedBytes == null || imgRes.verifiedBytes > 0);
    if (!binaryValid || !imgRes.imageUrl) {
      return { project, generated: false };
    }
    const nowIso = new Date().toISOString();
    return {
      generated: true,
      project: {
        ...project,
        characters: project.characters.map((c) =>
          c.id === char.id
            ? {
                ...c,
                expressionsSheetUrl: imgRes.imageUrl!,
                expressionsSheetUpdatedAt: nowIso,
              }
            : c,
        ),
      },
    };
  } catch (err) {
    if (err instanceof WorkflowHardStopError) throw err;
    if (err instanceof WorkflowApiError && err.creditExhausted) {
      throw new WorkflowHardStopError(
        `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${err.status}) أثناء توليد لوحة تعابير «${char.canonicalName}»: ${err.message}`,
        project,
        err.status,
        true,
      );
    }
    console.warn(`[expressions-sheet] skipped for ${char.canonicalName}:`, err);
    return { project, generated: false };
  }
}

export async function generateAndVerifyEnvironmentRef(params: {
  project: StudioProject;
  env: StudioProject["environments"][number];
  resolvedAdapter: ReturnType<typeof resolveImageAdapter>;
  imageModel?: string;
  guardrails: ReturnType<typeof resolveGuardrails>;
  signal?: AbortSignal;
}): Promise<{ project: StudioProject; splitAdded: number }> {
  const { project, env, resolvedAdapter, imageModel, guardrails, signal } = params;
  const envSheet = compileEnvironmentSheetPrompt(project, env);
  try {
    const imgRes = await postJson<{
      imageUrl?: string;
      verifiedBinarySaved?: boolean;
      verifiedBytes?: number;
    }>(
      "/api/providers/image-preview",
      {
        adapter: resolvedAdapter,
        modelOverride: imageModel,
        prompt: envSheet.prompt,
        compactPrompt: envSheet.compactPrompt,
        negativePrompt: envSheet.negativePrompt,
        size: envSheet.size,
        aspectRatio: envSheet.aspectRatio,
        guardrails,
        persistTarget: {
          projectId: project.id,
          kind: "environment-ref",
          entityId: env.id,
        },
      },
      signal,
    );
    const binaryValid =
      Boolean(imgRes.imageUrl) &&
      imgRes.verifiedBinarySaved !== false &&
      (imgRes.verifiedBytes == null || imgRes.verifiedBytes > 0);
    if (!binaryValid) {
      throw new WorkflowHardStopError(
        `فشل التحقق الفعلي من حفظ مرجع الموقع «${env.name}» — توقف مسار العمل.`,
        project,
        502,
        false,
      );
    }
    let nextAngles = env.referenceAngles;
    let splitAdded = 0;
    if (env.sheetMode === "multi-angle-sheet") {
      try {
        const splitRes = await postJson<{
          angles?: { establishing: string; reverse: string; depth: string; splitAt: string };
        }>(
          "/api/environments/split-angles",
          {
            referenceUrl: imgRes.imageUrl,
            projectId: project.id,
            environmentId: env.id,
          },
          signal,
        );
        if (splitRes.angles) {
          nextAngles = splitRes.angles;
          splitAdded = 1;
        }
      } catch {
        // Non-fatal split crop
      }
    }
    return {
      project: {
        ...project,
        environments: project.environments.map((e) =>
          e.id === env.id
            ? { ...e, referenceUrl: imgRes.imageUrl!, referenceAngles: nextAngles }
            : e,
        ),
      },
      splitAdded,
    };
  } catch (err) {
    if (err instanceof WorkflowHardStopError) throw err;
    const apiErr = err instanceof WorkflowApiError ? err : null;
    const msg = err instanceof Error ? err.message : "فشل توليد مرجع الموقع.";
    throw new WorkflowHardStopError(
      apiErr?.creditExhausted
        ? `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${apiErr.status}) أثناء توليد مرجع «${env.name}»: ${msg}`
        : `توقف مسار العمل عند فشل مرجع الموقع «${env.name}»: ${msg}`,
      project,
      apiErr?.status,
      apiErr?.creditExhausted,
    );
  }
}

export async function generateAndVerifySubLandmarkRef(params: {
  project: StudioProject;
  env: StudioProject["environments"][number];
  subLandmark: SubLandmarkRef;
  resolvedAdapter: ReturnType<typeof resolveImageAdapter>;
  imageModel?: string;
  guardrails: ReturnType<typeof resolveGuardrails>;
  signal?: AbortSignal;
}): Promise<StudioProject> {
  const { project, env, subLandmark, resolvedAdapter, imageModel, guardrails, signal } = params;
  const cleanSubDesc = toPureEnglishVisualText(
    subLandmark.englishDesc || subLandmark.descriptionAr || subLandmark.name,
    "Architectural detail study of key scene fixture",
  );
  const styleContract = resolveProjectStyleContract(project);
  const cleanParentDesc = toPureEnglishVisualText(
    env.englishDesc || env.englishLandmarks || env.name,
    styleContract.positiveArtCueEn,
  );
  const subPrompt = `${cleanSubDesc}. Architectural detail study matching ${cleanParentDesc}, crisp manhwa cel-shaded ink linework, 2-tone cel shading, clean empty architecture, ZERO people, ZERO text, ZERO letters or signs.`;

  try {
    const imgRes = await postJson<{
      imageUrl?: string;
      verifiedBinarySaved?: boolean;
      verifiedBytes?: number;
    }>(
      "/api/providers/image-preview",
      {
        adapter: resolvedAdapter,
        modelOverride: imageModel,
        prompt: subPrompt,
        compactPrompt: subPrompt,
        negativePrompt:
          "people, person, character, silhouette of person, readable text, letters, gibberish, watermark, speech bubbles",
        size: "1536x1024",
        aspectRatio: "16:9",
        environmentReference: env.referenceUrl
          ? { id: env.id, name: env.name, url: env.referenceAngles?.establishing || env.referenceUrl }
          : null,
        guardrails,
        persistTarget: {
          projectId: project.id,
          kind: "sub-landmark-ref",
          entityId: env.id,
          subLandmarkId: subLandmark.id,
          subLandmarkMeta: {
            name: subLandmark.name,
            descriptionAr: subLandmark.descriptionAr,
            englishDesc: cleanSubDesc,
            isDetailRef: true,
          },
        },
      },
      signal,
    );
    if (
      !imgRes.imageUrl ||
      imgRes.verifiedBinarySaved === false ||
      (imgRes.verifiedBytes != null && imgRes.verifiedBytes <= 0)
    ) {
      throw new WorkflowHardStopError(
        `فشل التحقق الفعلي من حفظ المعلم الفرعي «${subLandmark.name}» — توقف مسار العمل.`,
        project,
        502,
        false,
      );
    }
    const lockedSub: SubLandmarkRef = {
      ...subLandmark,
      englishDesc: cleanSubDesc,
      descriptionEn: cleanSubDesc,
      referenceUrl: imgRes.imageUrl,
      locked: true,
      isDetailRef: true,
    };
    return {
      ...project,
      environments: project.environments.map((e) => {
        if (e.id !== env.id) return e;
        const prevSubs = e.subLandmarks || [];
        const exists = prevSubs.some((s) => s.id === lockedSub.id || s.name === lockedSub.name);
        return {
          ...e,
          subLandmarks: exists
            ? prevSubs.map((s) => (s.id === lockedSub.id || s.name === lockedSub.name ? lockedSub : s))
            : [...prevSubs, lockedSub],
        };
      }),
    };
  } catch (err) {
    if (err instanceof WorkflowHardStopError) throw err;
    const apiErr = err instanceof WorkflowApiError ? err : null;
    const msg = err instanceof Error ? err.message : "فشل توليد المعلم الفرعي.";
    throw new WorkflowHardStopError(
      apiErr?.creditExhausted
        ? `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${apiErr.status}) أثناء توليد المعلم الفرعي «${subLandmark.name}»: ${msg}`
        : `توقف مسار العمل عند فشل المعلم الفرعي «${subLandmark.name}»: ${msg}`,
      project,
      apiErr?.status,
      apiErr?.creditExhausted,
    );
  }
}

export function collectAndBindChapterPropCards(
  projectInput: StudioProject,
  chapterInput: ChapterEntry,
): { project: StudioProject; chapter: ChapterEntry; usedPropIds: string[] } {
  let cards = [...(projectInput.propCards || [])];
  const existingByName = new Map(cards.map((c) => [c.name.trim().toLowerCase(), c]));
  const starterByName = new Map(STARTER_PROP_CARDS.map((c) => [c.name.trim().toLowerCase(), c]));
  const usedIds = new Set<string>();

  const registerPropByName = (rawName: string): string | null => {
    const cleanName = rawName.trim();
    if (!cleanName || cleanName.length < 2) return null;
    if (classifyPropVsVfxCandidate(cleanName).kind !== "prop") return null;
    const key = cleanName.toLowerCase();
    const existing =
      existingByName.get(key) ||
      cards.find((c) => arePropsSemanticallyDuplicate(c, { name: cleanName })) ||
      cards.find((c) => cleanName.includes(c.name) || c.name.includes(cleanName)) ||
      findReusablePropCard(cleanName, cards, 0.7)?.match;
    if (existing) {
      usedIds.add(existing.id);
      return existing.id;
    }
    const starter =
      starterByName.get(key) ||
      STARTER_PROP_CARDS.find((s) => cleanName.includes(s.name) || s.name.includes(cleanName));
    if (starter) {
      const card = { ...starter, useRefInCloseUp: true };
      cards = [card, ...cards];
      existingByName.set(card.name.trim().toLowerCase(), card);
      usedIds.add(card.id);
      return card.id;
    }
    const propSemantic = resolvePropEnglishCue({
      name: cleanName,
      canonicalDescAr: cleanName,
    });
    const enCue = propSemantic.cueEn || toPureEnglishVisualText(cleanName, "");
    const created = {
      id: `prop-auto-${cleanName.replace(/[^a-zA-Z0-9\u0600-\u06FF]+/g, "-").slice(0, 28)}-${cards.length + 1}`,
      name: cleanName,
      canonicalDescAr: cleanName,
      canonicalDescEn: enCue,
      defaultGrasp: propSemantic.inferredGrasp || inferGraspForText(cleanName),
      useRefInCloseUp: true,
    };
    cards = [created, ...cards];
    existingByName.set(key, created);
    usedIds.add(created.id);
    return created.id;
  };

  for (const sc of chapterInput.plan?.scenes || []) {
    for (const reqProp of sc.requiredProps || []) {
      registerPropByName(String(reqProp || ""));
    }
  }

  const nextPanels = (chapterInput.panels || []).map((pan) => {
    const textBlob = `${pan.action || ""} ${pan.handAndPropAction || ""} ${pan.englishVisualPrompt || ""}`.toLowerCase();
    if (pan.activePropId) {
      const byId = cards.find((c) => c.id === pan.activePropId);
      if (byId) {
        usedIds.add(byId.id);
        return pan;
      }
    }
    for (const card of cards) {
      if (textBlob.includes(card.name.toLowerCase())) {
        usedIds.add(card.id);
        return { ...pan, activePropId: card.id };
      }
    }
    for (const starter of STARTER_PROP_CARDS) {
      if (textBlob.includes(starter.name.toLowerCase())) {
        const regId = registerPropByName(starter.name);
        if (regId) return { ...pan, activePropId: regId };
      }
    }
    return pan;
  });

  const updatedChapter = { ...chapterInput, panels: nextPanels };
  const updatedProject = replaceChapter(
    { ...projectInput, propCards: cards },
    updatedChapter,
  );
  return {
    project: updatedProject,
    chapter: updatedChapter,
    usedPropIds: Array.from(usedIds),
  };
}

export async function generateAndVerifyPropHeroRef(params: {
  project: StudioProject;
  prop: NonNullable<StudioProject["propCards"]>[number];
  resolvedAdapter: ReturnType<typeof resolveImageAdapter>;
  imageModel?: string;
  guardrails: ReturnType<typeof resolveGuardrails>;
  signal?: AbortSignal;
}): Promise<StudioProject> {
  const { resolvedAdapter, imageModel, guardrails, signal } = params;
  let { project, prop } = params;
  const semanticCue = resolvePropEnglishCue({
    name: prop.name,
    canonicalDescAr: prop.canonicalDescAr,
    canonicalDescEn: prop.canonicalDescEn,
  });
  let resolvedDescEn = semanticCue.cueEn;
  let resolvedGrasp = prop.defaultGrasp || semanticCue.inferredGrasp;

  if (semanticCue.needsAiTranslation) {
    try {
      const aiDesc = await postJson<{ canonicalDescEn?: string; defaultGrasp?: string }>(
        "/api/studio/describe-prop",
        { name: prop.name, canonicalDescAr: prop.canonicalDescAr },
        signal,
      );
      if (aiDesc.canonicalDescEn?.trim()) {
        resolvedDescEn = aiDesc.canonicalDescEn.trim();
        const validGrasp = aiDesc.defaultGrasp as
          | NonNullable<StudioProject["propCards"]>[number]["defaultGrasp"]
          | undefined;
        if (validGrasp) resolvedGrasp = validGrasp;
        prop = {
          ...prop,
          canonicalDescEn: resolvedDescEn,
          ...(resolvedGrasp ? { defaultGrasp: resolvedGrasp } : {}),
        };
        project = {
          ...project,
          propCards: (project.propCards || []).map((pr) => (pr.id === prop.id ? prop : pr)),
        };
      }
    } catch {
      // Safe fallback to local cue if AI translator is offline
    }
  } else if (!prop.canonicalDescEn && resolvedDescEn) {
    prop = {
      ...prop,
      canonicalDescEn: resolvedDescEn,
      ...(resolvedGrasp ? { defaultGrasp: resolvedGrasp } : {}),
    };
    project = {
      ...project,
      propCards: (project.propCards || []).map((pr) => (pr.id === prop.id ? prop : pr)),
    };
  }

  const cueEn = toPureEnglishVisualText(
    resolvedDescEn || prop.canonicalDescEn || prop.canonicalDescAr || prop.name,
    "distinctive single story prop object",
  );
  const propPrompt = `clean isolated object prop reference sheet on plain pure solid #FFFFFF white background, manhwa crisp tapered ink lineweight and 2-step cel shading, ${cueEn}, centered single item, clear material texture, zero hands, zero people, zero text`;

  try {
    const imgRes = await postJson<{
      imageUrl?: string;
      verifiedBinarySaved?: boolean;
      verifiedBytes?: number;
    }>(
      "/api/providers/image-preview",
      {
        adapter: resolvedAdapter,
        modelOverride: imageModel,
        prompt: propPrompt,
        compactPrompt: propPrompt,
        negativePrompt:
          "hands, fingers, person, character, text, watermark, cluttered background, multiple duplicate objects",
        size: "1024x1024",
        aspectRatio: "1:1",
        strictReferenceLock: false,
        guardrails,
        persistTarget: {
          projectId: project.id,
          kind: "prop-hero",
          entityId: prop.id,
        },
      },
      signal,
    );
    const binaryValid =
      Boolean(imgRes.imageUrl) &&
      imgRes.verifiedBinarySaved !== false &&
      (imgRes.verifiedBytes == null || imgRes.verifiedBytes > 0);
    if (!binaryValid) {
      throw new WorkflowHardStopError(
        `فشل التحقق الفعلي من حفظ مرجع المقتنى «${prop.name}» — توقف مسار العمل.`,
        project,
        502,
        false,
      );
    }
    return {
      ...project,
      propCards: (project.propCards || []).map((pr) =>
        pr.id === prop.id ? { ...pr, heroImageUrl: imgRes.imageUrl!, useRefInCloseUp: true } : pr,
      ),
    };
  } catch (err) {
    if (err instanceof WorkflowHardStopError) throw err;
    const apiErr = err instanceof WorkflowApiError ? err : null;
    const msg = err instanceof Error ? err.message : "فشل توليد مرجع المقتنى.";
    throw new WorkflowHardStopError(
      apiErr?.creditExhausted
        ? `توقف مسار العمل فوراً (نفاد الرصيد/الحصة ${apiErr.status}) أثناء توليد مقتنى «${prop.name}»: ${msg}`
        : `توقف مسار العمل عند فشل مقتنى «${prop.name}»: ${msg}`,
      project,
      apiErr?.status,
      apiErr?.creditExhausted,
    );
  }
}
