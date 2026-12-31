import {
  computeContentHash,
  isPermanentCloudUrl,
  normalizeEntityKey,
  nowIso,
  sanitizeAssetCategory,
  sanitizeBubbleKind,
  sanitizeChapterStatus,
} from "../domain/entities";
import {
  getProjectDocument,
  saveProjectDocument,
  semanticJsonEqual,
  stripVolatileMetaKeys,
} from "./storeReadModel";
import type { StudioRepository } from "./studioRepository";

export interface V2ProjectSyncResult {
  synced: boolean;
  projectId: string;
  skippedReason?: "deleted" | "invalid";
  createdEntities: number;
  updatedEntities: number;
  fixedRefs: number;
}

export interface ServerImagePersistTarget {
  projectId: string;
  kind:
    | "series-cover"
    | "character-portrait"
    | "character-expressions"
    | "environment-ref"
    | "sub-landmark-ref"
    | "prop-hero"
    | "chapter-cover"
    | "panel-image";
  entityId: string;
  chapterId?: string;
  subLandmarkId?: string;
  sheetLayout?: string;
  preserveApproved?: boolean;
  subLandmarkMeta?: {
    name?: string;
    descriptionAr?: string;
    englishDesc?: string;
    isDetailRef?: boolean;
  };
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function safeMediaUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  if (
    t.startsWith("https://") ||
    t.startsWith("http://") ||
    t.startsWith("/api/media/")
  ) {
    return t;
  }
  return null;
}

function toStringSet(v: unknown): Set<string> {
  const out = new Set<string>();
  for (const item of asArr(v)) {
    if (typeof item === "string" && item.trim()) out.add(item.trim());
  }
  return out;
}

function dedupeByNormalizedKey<T extends Record<string, unknown>>(
  items: T[],
  urlField: string,
): T[] {
  const chosen = new Map<string, T>();
  for (const item of items) {
    const rawName = asStr(item.name).trim();
    const key = normalizeEntityKey(rawName);
    if (!key) continue;
    const existing = chosen.get(key);
    if (!existing) {
      chosen.set(key, item);
      continue;
    }
    const existingHasCloud = isPermanentCloudUrl(asStr(existing[urlField]));
    const nextHasCloud = isPermanentCloudUrl(asStr(item[urlField]));
    if (!existingHasCloud && nextHasCloud) {
      chosen.set(key, item);
    }
  }
  return Array.from(chosen.values());
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return semanticJsonEqual(a, b);
}

/**
 * Transactionally synchronizes a full StudioProject object from v1/runner/automation
 * into v2 SQLite (`StudioRepository`) without dropping cloud media URLs or resurrecting
 * soft-deleted tombstones.
 */
export function syncProjectToV2Repo(
  repo: StudioRepository,
  rawProject: unknown,
  options?: { allowClearMedia?: boolean },
): V2ProjectSyncResult {
  const p = asObj(rawProject);
  const projectId = asStr(p.id).trim();
  if (!projectId) {
    return {
      synced: false,
      projectId: "",
      skippedReason: "invalid",
      createdEntities: 0,
      updatedEntities: 0,
      fixedRefs: 0,
    };
  }

  let createdEntities = 0;
  let updatedEntities = 0;
  let fixedRefs = 0;

  return repo.withTransaction(() => {
    const projState = repo.getRowState("projects", projectId);
    if (projState === "deleted") {
      return {
        synced: false,
        projectId,
        skippedReason: "deleted" as const,
        createdEntities: 0,
        updatedEntities: 0,
        fixedRefs: 0,
      };
    }

    const deletedEnvIds = toStringSet(p.deletedEnvironmentIds);
    const deletedCharIds = toStringSet(p.deletedCharacterIds);
    const deletedOutfitIds = toStringSet(p.deletedOutfitIds);

    const title = asStr(p.title).trim() || projectId;
    const logline = asStr(p.synopsis && typeof p.synopsis === "object" ? (p.synopsis as Record<string, unknown>).logline : p.logline);
    const nextMetadata: Record<string, unknown> = {
      language: p.language,
      format: p.format,
      styleProfile: p.styleProfile,
      discovery: p.discovery,
      outline: p.outline,
      seasonArcs: p.seasonArcs,
      workflows: p.workflows,
      activeWorkflowId: p.activeWorkflowId,
      seriesCoverUrl: p.seriesCoverUrl,
      artStyleReferenceUrl: p.artStyleReferenceUrl ?? null,
      marketPlan: p.marketPlan,
      plannerPrompts: p.plannerPrompts,
      v1UpdatedAt: p.updatedAt,
    };

    if (projState === "missing") {
      repo.createProject({ id: projectId, title, logline, metadata: nextMetadata });
      createdEntities += 1;
    } else {
      const current = repo.getProject(projectId);
      const mergedMeta = {
        ...current.metadata,
        ...nextMetadata,
        ...(p.updatedAt === undefined && current.metadata.v1UpdatedAt !== undefined
          ? { v1UpdatedAt: current.metadata.v1UpdatedAt }
          : {}),
      };
      if (
        current.title !== title ||
        current.logline !== logline ||
        !semanticJsonEqual(
          stripVolatileMetaKeys(current.metadata),
          stripVolatileMetaKeys(mergedMeta),
        )
      ) {
        repo.updateProject(projectId, {
          version: current.version,
          title,
          logline,
          metadata: mergedMeta,
        });
        updatedEntities += 1;
      }
    }

    const existingSnap = repo.getProjectSnapshot(projectId);
    const existingCharById = new Map(existingSnap.characters.map((c) => [c.id, c]));
    const existingOutfitById = new Map(existingSnap.outfits.map((o) => [o.id, o]));
    const existingEnvById = new Map(existingSnap.environments.map((e) => [e.id, e]));
    const existingPropById = new Map(existingSnap.propCards.map((pc) => [pc.id, pc]));
    const existingChapterById = new Map(existingSnap.chapters.map((c) => [c.id, c]));
    const existingFactById = new Map(existingSnap.worldFacts.map((f) => [f.id, f]));
    const existingMotionById = new Map(existingSnap.motionRules.map((m) => [m.id, m]));

    // 1. Characters
    const liveCharIds = new Set<string>();
    for (const cRaw of asArr(p.characters)) {
      const c = asObj(cRaw);
      const charId = asStr(c.id).trim();
      const canonicalName = asStr(c.canonicalName || c.name).trim();
      if (!charId || !canonicalName) continue;

      const rowState = repo.getRowState("characters", charId);
      if (rowState === "deleted") continue;
      if (deletedCharIds.has(charId)) {
        if (rowState === "missing") {
          repo.upsertCharacter({
            id: charId,
            projectId,
            canonicalName,
            role: asStr(c.role, "supporting"),
            portraitUrl: null,
            expressionsSheetUrl: null,
            extra: { migratedTombstone: true },
            deletedAt: nowIso(),
          });
        }
        continue;
      }

      const prev = existingCharById.get(charId);
      const incomingPortrait = safeMediaUrl(c.portraitUrl);
      const incomingExpr = safeMediaUrl(c.expressionsSheetUrl);
      const finalPortrait =
        incomingPortrait ?? (options?.allowClearMedia ? null : prev?.portraitUrl ?? null);
      const finalExpr =
        incomingExpr ?? (options?.allowClearMedia ? null : prev?.expressionsSheetUrl ?? null);
      const role = asStr(c.role, "supporting");
      const extra: Record<string, unknown> = {
        aliases: c.aliases,
        entityType: c.entityType,
        gender: c.gender,
        visualFixed: c.visualFixed,
        exclusions: c.exclusions,
        primaryGarment: c.primaryGarment,
        primaryColorHex: c.primaryColorHex,
        referenceApproved: c.referenceApproved,
        sheetLayout: c.sheetLayout,
      };

      if (!prev) {
        repo.upsertCharacter({
          id: charId,
          projectId,
          canonicalName,
          role,
          portraitUrl: finalPortrait,
          expressionsSheetUrl: finalExpr,
          extra,
        });
        createdEntities += 1;
      } else if (
        prev.canonicalName !== canonicalName ||
        prev.role !== role ||
        prev.portraitUrl !== finalPortrait ||
        prev.expressionsSheetUrl !== finalExpr ||
        !jsonEqual(prev.extra, extra)
      ) {
        repo.upsertCharacter({
          id: charId,
          projectId,
          canonicalName,
          role,
          portraitUrl: finalPortrait,
          expressionsSheetUrl: finalExpr,
          extra,
          allowClearMedia: options?.allowClearMedia,
        });
        updatedEntities += 1;
      }
      liveCharIds.add(charId);
    }

    // 2. Outfits
    for (const oRaw of asArr(p.outfits)) {
      const o = asObj(oRaw);
      const outfitId = asStr(o.id).trim();
      const name = asStr(o.label || o.name).trim();
      if (!outfitId || !name) continue;

      const rowState = repo.getRowState("outfits", outfitId);
      if (rowState === "deleted") continue;
      if (deletedOutfitIds.has(outfitId)) {
        if (rowState === "missing") {
          repo.upsertOutfit({
            id: outfitId,
            projectId,
            characterId: null,
            name,
            description: "",
            deletedAt: nowIso(),
          });
        }
        continue;
      }

      const prev = existingOutfitById.get(outfitId);
      const charIdRaw = asStr(o.characterId).trim();
      const validCharId = charIdRaw && liveCharIds.has(charIdRaw) ? charIdRaw : null;
      const incomingRef = safeMediaUrl(o.referenceUrl);
      const finalRef = incomingRef ?? (options?.allowClearMedia ? null : prev?.referenceUrl ?? null);
      const desc = asStr(o.frontDesc || o.description);
      const extra: Record<string, unknown> = {
        backDesc: o.backDesc,
        materialsAndColors: o.materialsAndColors,
        conditionState: o.conditionState,
        garmentCategory: o.garmentCategory,
        primaryColorHex: o.primaryColorHex,
        validFromChapter: o.validFromChapter,
        validToChapter: o.validToChapter,
      };

      if (!prev) {
        repo.upsertOutfit({
          id: outfitId,
          projectId,
          characterId: validCharId,
          name,
          description: desc,
          referenceUrl: finalRef,
          extra,
        });
        createdEntities += 1;
      } else if (
        prev.name !== name ||
        prev.characterId !== validCharId ||
        prev.description !== desc ||
        prev.referenceUrl !== finalRef ||
        !jsonEqual(prev.extra, extra)
      ) {
        repo.upsertOutfit({
          id: outfitId,
          projectId,
          characterId: validCharId,
          name,
          description: desc,
          referenceUrl: finalRef,
          extra,
          allowClearMedia: options?.allowClearMedia,
        });
        updatedEntities += 1;
      }
    }

    // 3. Environments & Sub-Landmarks
    const liveEnvIds = new Set<string>();
    const liveSubIds = new Set<string>();
    const subParentMap = new Map<string, string>();
    const tombstonedEnvIds = new Set<string>();

    for (const eRaw of asArr(p.environments)) {
      const e = asObj(eRaw);
      const envId = asStr(e.id).trim();
      const name = asStr(e.name).trim();
      if (!envId || !name) continue;

      const envState = repo.getRowState("environments", envId);
      if (envState === "deleted") {
        tombstonedEnvIds.add(envId);
        continue;
      }
      if (deletedEnvIds.has(envId)) {
        tombstonedEnvIds.add(envId);
        if (envState === "missing") {
          repo.createEnvironment({
            id: envId,
            projectId,
            name,
            deletedAt: nowIso(),
            extra: { migratedTombstone: true },
          });
        }
        continue;
      }

      const prevEnv = existingEnvById.get(envId);
      const incomingRef = safeMediaUrl(e.referenceUrl);
      const finalRef = incomingRef ?? (options?.allowClearMedia ? null : prevEnv?.referenceUrl ?? null);
      const landmarks = asStr(e.landmarks);
      const englishDesc = asStr(e.englishDesc);
      const lightingDefault = asStr(e.lightingDefault);
      const extra: Record<string, unknown> = {
        compassLayout: e.compassLayout,
        englishLandmarks: e.englishLandmarks,
        weatherAndTime: e.weatherAndTime,
        materialsAndPalette: e.materialsAndPalette,
        sheetMode: e.sheetMode,
        referenceAngles: e.referenceAngles,
      };

      if (!prevEnv) {
        repo.createEnvironment({
          id: envId,
          projectId,
          name,
          landmarks,
          englishDesc,
          lightingDefault,
          referenceUrl: finalRef,
          referenceUpdatedAt: asStr(e.referenceUpdatedAt) || null,
          extra,
        });
        createdEntities += 1;
      } else if (
        prevEnv.name !== name ||
        prevEnv.landmarks !== landmarks ||
        prevEnv.englishDesc !== englishDesc ||
        prevEnv.lightingDefault !== lightingDefault ||
        prevEnv.referenceUrl !== finalRef ||
        !jsonEqual(prevEnv.extra, extra)
      ) {
        repo.updateEnvironment(envId, {
          version: prevEnv.version,
          name,
          landmarks,
          englishDesc,
          lightingDefault,
          referenceUrl: finalRef,
          extra,
          allowClearMedia: options?.allowClearMedia,
        });
        updatedEntities += 1;
      }
      liveEnvIds.add(envId);

      const prevSubById = new Map((prevEnv?.subLandmarks ?? []).map((s) => [s.id, s]));
      const rawSubs = asArr(e.subLandmarks).map((s) => asObj(s));
      const keptSubs = dedupeByNormalizedKey(rawSubs, "referenceUrl");

      for (const s of keptSubs) {
        const subId = asStr(s.id).trim();
        const subName = asStr(s.name).trim();
        if (!subId || !subName) continue;
        const subState = repo.getRowState("sub_landmarks", subId);
        if (subState === "deleted") continue;

        const prevSub = prevSubById.get(subId);
        const category = sanitizeAssetCategory(s.category ?? "side-landmark");
        const descAr = asStr(s.descriptionAr);
        const descEn = asStr(s.descriptionEn || s.englishDesc);
        const incomingSubUrl = safeMediaUrl(s.referenceUrl);
        const finalSubUrl =
          incomingSubUrl ?? (options?.allowClearMedia ? null : prevSub?.referenceUrl ?? null);
        const subExtra: Record<string, unknown> = {
          chapterNumbers: s.chapterNumbers,
          locked: s.locked,
          isDetailRef: s.isDetailRef,
        };

        if (subState === "missing") {
          repo.createSubLandmark({
            id: subId,
            projectId,
            environmentId: envId,
            name: subName,
            category,
            descriptionAr: descAr,
            descriptionEn: descEn,
            referenceUrl: finalSubUrl,
            extra: subExtra,
          });
          createdEntities += 1;
        } else if (
          prevSub &&
          (prevSub.name !== subName ||
            prevSub.category !== category ||
            prevSub.descriptionAr !== descAr ||
            prevSub.descriptionEn !== descEn ||
            prevSub.referenceUrl !== finalSubUrl ||
            !jsonEqual(prevSub.extra, subExtra))
        ) {
          repo.updateSubLandmark(subId, {
            version: prevSub.version,
            name: subName,
            category,
            descriptionAr: descAr,
            descriptionEn: descEn,
            referenceUrl: finalSubUrl,
            extra: subExtra,
            allowClearMedia: options?.allowClearMedia,
          });
          updatedEntities += 1;
        }

        liveSubIds.add(subId);
        subParentMap.set(subId, envId);
      }
    }

    // 4. Prop Cards
    const keptProps = dedupeByNormalizedKey(
      asArr(p.propCards).map((pc) => asObj(pc)),
      "heroImageUrl",
    );
    for (const pc of keptProps) {
      const propId = asStr(pc.id).trim();
      const name = asStr(pc.name).trim();
      if (!propId || !name) continue;
      const propState = repo.getRowState("prop_cards", propId);
      if (propState === "deleted") continue;

      const prevProp = existingPropById.get(propId);
      const category = sanitizeAssetCategory(pc.category ?? "prop");
      const descAr = asStr(pc.canonicalDescAr);
      const descEn = asStr(pc.canonicalDescEn);
      const defaultGrasp = asStr(pc.defaultGrasp, "palm-cradle") || "palm-cradle";
      const incomingHero = safeMediaUrl(pc.heroImageUrl);
      const finalHero =
        incomingHero ?? (options?.allowClearMedia ? null : prevProp?.heroImageUrl ?? null);
      const propExtra: Record<string, unknown> = { useRefInCloseUp: pc.useRefInCloseUp };

      if (propState === "missing") {
        repo.createPropCard({
          id: propId,
          projectId,
          name,
          category,
          canonicalDescAr: descAr,
          canonicalDescEn: descEn,
          defaultGrasp,
          heroImageUrl: finalHero,
          extra: propExtra,
        });
        createdEntities += 1;
      } else if (
        prevProp &&
        (prevProp.name !== name ||
          prevProp.category !== category ||
          prevProp.canonicalDescAr !== descAr ||
          prevProp.canonicalDescEn !== descEn ||
          prevProp.defaultGrasp !== defaultGrasp ||
          prevProp.heroImageUrl !== finalHero ||
          !jsonEqual(prevProp.extra, propExtra))
      ) {
        repo.updatePropCard(propId, {
          version: prevProp.version,
          name,
          category,
          canonicalDescAr: descAr,
          canonicalDescEn: descEn,
          defaultGrasp,
          heroImageUrl: finalHero,
          extra: propExtra,
          allowClearMedia: options?.allowClearMedia,
        });
        updatedEntities += 1;
      }
    }

    // 5. World Facts & Motion Rules
    for (const wfRaw of asArr(p.worldFacts)) {
      const wf = asObj(wfRaw);
      const id = asStr(wf.id).trim();
      const fact = asStr(wf.fact).trim();
      if (!id || !fact) continue;
      const category = asStr(wf.category, "world");
      const wfExtra = {
        validFromChapter: wf.validFromChapter,
        validToChapter: wf.validToChapter,
        status: wf.status,
        sourceNote: wf.sourceNote,
      };
      const prev = existingFactById.get(id);
      if (!prev) {
        repo.upsertWorldFact({ id, projectId, fact, category, extra: wfExtra });
        createdEntities += 1;
      } else if (prev.fact !== fact || prev.category !== category || !jsonEqual(prev.extra, wfExtra)) {
        repo.upsertWorldFact({ id, projectId, fact, category, extra: wfExtra });
        updatedEntities += 1;
      }
    }

    for (const mrRaw of asArr(p.motionRules)) {
      const mr = asObj(mrRaw);
      const id = asStr(mr.id).trim();
      const shotName = asStr(mr.shotName).trim();
      if (!id || !shotName) continue;
      const description = asStr(mr.narrativeUse || mr.description);
      const mrExtra = {
        framingCode: mr.framingCode,
        cameraAngle: mr.cameraAngle,
        axisRule: mr.axisRule,
      };
      const prev = existingMotionById.get(id);
      if (!prev) {
        repo.upsertMotionRule({ id, projectId, shotName, description, extra: mrExtra });
        createdEntities += 1;
      } else if (
        prev.shotName !== shotName ||
        prev.description !== description ||
        !jsonEqual(prev.extra, mrExtra)
      ) {
        repo.upsertMotionRule({ id, projectId, shotName, description, extra: mrExtra });
        updatedEntities += 1;
      }
    }

    // 6. Chapters, Revisions, Panels
    for (const chRaw of asArr(p.chapters)) {
      const ch = asObj(chRaw);
      const chId = asStr(ch.id).trim();
      if (!chId) continue;

      const chState = repo.getRowState("chapters", chId);
      if (chState === "deleted") continue;

      const chNum =
        typeof ch.number === "number" && Number.isInteger(ch.number) && ch.number >= 0 ? ch.number : 0;
      const chTitle = asStr(ch.title).trim() || `الفصل ${chNum}`;
      const arcName = asStr(ch.arcName);
      const chStatus = sanitizeChapterStatus(ch.status);
      const planJson = asObj(ch.plan);
      const activeRevId = asStr(ch.activeRevisionId).trim() || null;

      const prevCh = existingChapterById.get(chId);
      if (chState === "missing") {
        repo.createChapter({
          id: chId,
          projectId,
          number: chNum,
          title: chTitle,
          arcName,
          status: chStatus,
          planJson,
        });
        createdEntities += 1;
      } else if (
        prevCh &&
        (prevCh.number !== chNum ||
          prevCh.title !== chTitle ||
          prevCh.arcName !== arcName ||
          prevCh.status !== chStatus ||
          (activeRevId !== null && prevCh.activeRevisionId !== activeRevId) ||
          !jsonEqual(prevCh.planJson, planJson))
      ) {
        repo.updateChapter(chId, {
          version: prevCh.version,
          number: chNum,
          title: chTitle,
          arcName,
          status: chStatus,
          activeRevisionId: activeRevId ?? prevCh.activeRevisionId,
          planJson,
        });
        updatedEntities += 1;
      }

      for (const rRaw of asArr(ch.revisions)) {
        const r = asObj(rRaw);
        const revId = asStr(r.id).trim();
        if (!revId) continue;
        if (repo.getRowState("revisions", revId) !== "missing") continue;
        repo.addRevision({
          id: revId,
          projectId,
          chapterId: chId,
          label: asStr(r.sourceLabel || r.label || `مراجعة #${asStr(String(r.revisionNumber ?? ""))}`),
          text: asStr(r.text),
          setActive: activeRevId === revId,
        });
        createdEntities += 1;
      }

      const prevPanelById = new Map((prevCh?.panels ?? []).map((pn) => [pn.id, pn]));
      const rawPanels = asArr(ch.panels);
      for (let idx = 0; idx < rawPanels.length; idx += 1) {
        const pn = asObj(rawPanels[idx]);
        const panelId = asStr(pn.id).trim();
        if (!panelId) continue;
        const pnState = repo.getRowState("panels", panelId);
        if (pnState === "deleted") continue;

        const prevPn = prevPanelById.get(panelId);
        const orderIndex =
          typeof pn.orderIndex === "number" && Number.isInteger(pn.orderIndex) && pn.orderIndex >= 0
            ? pn.orderIndex
            : idx;
        const sceneIndex =
          typeof pn.sceneIndex === "number" && Number.isInteger(pn.sceneIndex) && pn.sceneIndex >= 0
            ? pn.sceneIndex
            : 0;

        let envId = asStr(pn.environmentId).trim() || null;
        let subId = asStr(pn.subLandmarkId).trim() || null;

        if (envId && (tombstonedEnvIds.has(envId) || !liveEnvIds.has(envId))) {
          envId = null;
          fixedRefs += 1;
        }
        if (subId && !liveSubIds.has(subId)) {
          subId = null;
          fixedRefs += 1;
        }
        if (envId && subId && subParentMap.get(subId) !== envId) {
          subId = null;
          fixedRefs += 1;
        }

        const incomingImgUrl = safeMediaUrl(pn.imageUrl);
        const finalImgUrl =
          incomingImgUrl ?? (options?.allowClearMedia ? null : prevPn?.imageUrl ?? null);
        const naturalWidth =
          typeof pn.naturalWidth === "number" ? pn.naturalWidth : prevPn?.naturalWidth ?? null;
        const naturalHeight =
          typeof pn.naturalHeight === "number" ? pn.naturalHeight : prevPn?.naturalHeight ?? null;

        const bubbles = asArr(pn.bubbles).map((bRaw, bIdx) => {
          const b = asObj(bRaw);
          const existingId = asStr(b.id).trim();
          const bubbleId =
            existingId ||
            `b-${panelId}-${bIdx}-${computeContentHash(`${asStr(b.speaker)}:${asStr(b.text)}`).slice(0, 6)}`;
          return {
            id: bubbleId,
            kind: sanitizeBubbleKind(b.kind),
            speaker: asStr(b.speaker),
            text: asStr(b.text),
            extra: {
              register: b.register,
              stylePresetId: b.stylePresetId,
              xPercent: b.xPercent,
              yPercent: b.yPercent,
              widthPercent: b.widthPercent,
              tail: b.tail,
            },
          };
        });

        const shotType = asStr(pn.shotType);
        const action = asStr(pn.action);
        const englishVisualPrompt = asStr(pn.englishVisualPrompt);
        const graspType = asStr(pn.graspType, "rest") || "rest";
        const activePropName = asStr(pn.activePropName);
        const gateStatus = asStr(pn.gateStatus, "pending") || "pending";
        const panelExtra: Record<string, unknown> = {
          cameraAngle: pn.cameraAngle,
          characterIds: pn.characterIds,
          lighting: pn.lighting,
          colorMood: pn.colorMood,
          frameShape: pn.frameShape,
          beatRole: pn.beatRole,
        };

        if (pnState === "missing") {
          repo.createPanel({
            id: panelId,
            projectId,
            chapterId: chId,
            orderIndex,
            sceneIndex,
            environmentId: envId,
            subLandmarkId: subId,
            shotType,
            action,
            englishVisualPrompt,
            graspType,
            activePropName,
            imageUrl: finalImgUrl,
            naturalWidth,
            naturalHeight,
            gateStatus,
            bubbles,
            extra: panelExtra,
          });
          createdEntities += 1;
        } else if (
          prevPn &&
          (prevPn.orderIndex !== orderIndex ||
            prevPn.sceneIndex !== sceneIndex ||
            prevPn.environmentId !== envId ||
            prevPn.subLandmarkId !== subId ||
            prevPn.shotType !== shotType ||
            prevPn.action !== action ||
            prevPn.englishVisualPrompt !== englishVisualPrompt ||
            prevPn.graspType !== graspType ||
            prevPn.activePropName !== activePropName ||
            prevPn.imageUrl !== finalImgUrl ||
            prevPn.naturalWidth !== naturalWidth ||
            prevPn.naturalHeight !== naturalHeight ||
            prevPn.gateStatus !== gateStatus ||
            !jsonEqual(prevPn.bubbles, bubbles) ||
            !jsonEqual(prevPn.extra, panelExtra))
        ) {
          repo.updatePanel(panelId, {
            version: prevPn.version,
            orderIndex,
            sceneIndex,
            environmentId: envId,
            subLandmarkId: subId,
            shotType,
            action,
            englishVisualPrompt,
            graspType,
            activePropName,
            imageUrl: finalImgUrl,
            naturalWidth,
            naturalHeight,
            gateStatus,
            bubbles,
            extra: panelExtra,
            allowClearMedia: options?.allowClearMedia,
          });
          updatedEntities += 1;
        }
      }
    }

    // Persist lossless full StudioProject read-model document inside SQLite v2
    saveProjectDocument(repo.db, projectId, { ...p, id: projectId });

    return {
      synced: true,
      projectId,
      createdEntities,
      updatedEntities,
      fixedRefs,
    };
  });
}

/**
 * Lightweight targeted mirror into v2 SQLite for server-side media completion hooks
 * (Chrome Bridge strip slicing, single bridge completion, direct image preview).
 */
export function mirrorImageTargetToV2(
  repo: StudioRepository,
  target: ServerImagePersistTarget,
  imageUrl: string,
  dimensions?: { width: number; height: number },
): boolean {
  const safeUrl = safeMediaUrl(imageUrl);
  if (!safeUrl) return false;
  if (repo.getRowState("projects", target.projectId) !== "live") return false;

  return repo.withTransaction(() => {
    if (target.kind === "series-cover") {
      const proj = repo.getProject(target.projectId);
      const updatedAt = nowIso();
      repo.updateProject(target.projectId, {
        version: proj.version,
        metadata: {
          ...proj.metadata,
          seriesCoverUrl: safeUrl,
          seriesCoverUpdatedAt: updatedAt,
        },
      });
      const doc = getProjectDocument(repo.db, target.projectId);
      if (doc) {
        doc.seriesCoverUrl = safeUrl;
        doc.seriesCoverUpdatedAt = updatedAt;
        saveProjectDocument(repo.db, target.projectId, doc);
      }
      return true;
    }

    if (target.kind === "character-portrait" || target.kind === "character-expressions") {
      if (repo.getRowState("characters", target.entityId) !== "live") return false;
      const snap = repo.getProjectSnapshot(target.projectId);
      const ch = snap.characters.find((c) => c.id === target.entityId);
      if (!ch) return false;
      repo.upsertCharacter({
        id: ch.id,
        projectId: target.projectId,
        canonicalName: ch.canonicalName,
        role: ch.role,
        portraitUrl: target.kind === "character-portrait" ? safeUrl : ch.portraitUrl,
        expressionsSheetUrl:
          target.kind === "character-expressions" ? safeUrl : ch.expressionsSheetUrl,
        extra: {
          ...ch.extra,
          ...(target.kind === "character-portrait" && target.sheetLayout
            ? { sheetLayout: target.sheetLayout }
            : {}),
          ...(target.kind === "character-portrait" && !target.preserveApproved
            ? { referenceApproved: false }
            : {}),
        },
      });
      const doc = getProjectDocument(repo.db, target.projectId);
      if (doc && Array.isArray(doc.characters)) {
        const docChar = (doc.characters as Array<Record<string, unknown>>).find(
          (c) => c.id === target.entityId,
        );
        if (docChar) {
          if (target.kind === "character-portrait") {
            docChar.portraitUrl = safeUrl;
            docChar.referenceSheetUrl = safeUrl;
            if (target.sheetLayout) docChar.sheetLayout = target.sheetLayout;
            if (!target.preserveApproved) docChar.referenceApproved = false;
          } else {
            docChar.expressionsSheetUrl = safeUrl;
          }
          saveProjectDocument(repo.db, target.projectId, doc);
        }
      }
      return true;
    }

    if (target.kind === "environment-ref") {
      if (repo.getRowState("environments", target.entityId) !== "live") return false;
      const env = repo.getEnvironment(target.entityId);
      const nextExtra = { ...env.extra };
      delete nextExtra.referenceAngles;
      repo.updateEnvironment(env.id, {
        version: env.version,
        referenceUrl: safeUrl,
        extra: nextExtra,
      });
      const doc = getProjectDocument(repo.db, target.projectId);
      if (doc && Array.isArray(doc.environments)) {
        const docEnv = (doc.environments as Array<Record<string, unknown>>).find(
          (e) => e.id === target.entityId,
        );
        if (docEnv) {
          docEnv.referenceUrl = safeUrl;
          delete docEnv.referenceAngles;
          saveProjectDocument(repo.db, target.projectId, doc);
        }
      }
      return true;
    }

    if (target.kind === "sub-landmark-ref" && target.subLandmarkId) {
      if (repo.getRowState("environments", target.entityId) !== "live") return false;
      const snap = repo.getProjectSnapshot(target.projectId);
      const env = snap.environments.find((e) => e.id === target.entityId);
      const existing = env?.subLandmarks.find((s) => s.id === target.subLandmarkId);
      if (existing) {
        repo.updateSubLandmark(existing.id, {
          version: existing.version,
          name: target.subLandmarkMeta?.name && !existing.name ? target.subLandmarkMeta.name : undefined,
          descriptionEn:
            target.subLandmarkMeta?.englishDesc && !existing.descriptionEn
              ? target.subLandmarkMeta.englishDesc
              : undefined,
          referenceUrl: safeUrl,
          extra: { ...existing.extra, locked: true },
        });
      } else {
        repo.createSubLandmark({
          id: target.subLandmarkId,
          projectId: target.projectId,
          environmentId: target.entityId,
          name: target.subLandmarkMeta?.name || target.subLandmarkId,
          descriptionAr:
            target.subLandmarkMeta?.descriptionAr || "معلم فرعي تفصيلي مستخرج من المسودة",
          descriptionEn:
            target.subLandmarkMeta?.englishDesc ||
            "Locked scene sub-landmark architectural detail reference",
          referenceUrl: safeUrl,
          extra: {
            locked: true,
            isDetailRef: target.subLandmarkMeta?.isDetailRef ?? true,
          },
        });
      }
      const doc = getProjectDocument(repo.db, target.projectId);
      if (doc && Array.isArray(doc.environments)) {
        const docEnv = (doc.environments as Array<Record<string, unknown>>).find(
          (e) => e.id === target.entityId,
        );
        if (docEnv) {
          const subs = Array.isArray(docEnv.subLandmarks)
            ? (docEnv.subLandmarks as Array<Record<string, unknown>>)
            : [];
          const docSub = subs.find((s) => s.id === target.subLandmarkId);
          if (docSub) {
            docSub.referenceUrl = safeUrl;
            docSub.locked = true;
            if (target.subLandmarkMeta?.name && !docSub.name) docSub.name = target.subLandmarkMeta.name;
            if (target.subLandmarkMeta?.englishDesc && !docSub.englishDesc) {
              docSub.englishDesc = target.subLandmarkMeta.englishDesc;
            }
          } else {
            subs.push({
              id: target.subLandmarkId,
              name: target.subLandmarkMeta?.name || target.subLandmarkId,
              descriptionAr:
                target.subLandmarkMeta?.descriptionAr || "معلم فرعي تفصيلي مستخرج من المسودة",
              englishDesc:
                target.subLandmarkMeta?.englishDesc ||
                "Locked scene sub-landmark architectural detail reference",
              referenceUrl: safeUrl,
              locked: true,
              isDetailRef: target.subLandmarkMeta?.isDetailRef ?? true,
            });
          }
          docEnv.subLandmarks = subs;
          saveProjectDocument(repo.db, target.projectId, doc);
        }
      }
      return true;
    }

    if (target.kind === "prop-hero") {
      if (repo.getRowState("prop_cards", target.entityId) !== "live") return false;
      const snap = repo.getProjectSnapshot(target.projectId);
      const prop = snap.propCards.find((pr) => pr.id === target.entityId);
      if (!prop) return false;
      repo.updatePropCard(prop.id, {
        version: prop.version,
        heroImageUrl: safeUrl,
        extra: { ...prop.extra, useRefInCloseUp: true },
      });
      const doc = getProjectDocument(repo.db, target.projectId);
      if (doc && Array.isArray(doc.propCards)) {
        const docProp = (doc.propCards as Array<Record<string, unknown>>).find(
          (pr) => pr.id === target.entityId,
        );
        if (docProp) {
          docProp.heroImageUrl = safeUrl;
          docProp.useRefInCloseUp = true;
          saveProjectDocument(repo.db, target.projectId, doc);
        }
      }
      return true;
    }

    if (target.kind === "panel-image") {
      if (repo.getRowState("panels", target.entityId) !== "live") return false;
      const panel = repo.getPanel(target.entityId);
      repo.updatePanel(panel.id, {
        version: panel.version,
        imageUrl: safeUrl,
        naturalWidth:
          dimensions?.width && dimensions.width > 0 ? dimensions.width : panel.naturalWidth,
        naturalHeight:
          dimensions?.height && dimensions.height > 0 ? dimensions.height : panel.naturalHeight,
        gateStatus: "pending",
      });
      const doc = getProjectDocument(repo.db, target.projectId);
      if (doc && Array.isArray(doc.chapters)) {
        for (const ch of doc.chapters as Array<Record<string, unknown>>) {
          if (target.chapterId && ch.id !== target.chapterId) continue;
          if (!Array.isArray(ch.panels)) continue;
          const pan = (ch.panels as Array<Record<string, unknown>>).find(
            (pn) => pn.id === target.entityId,
          );
          if (pan) {
            pan.imageUrl = safeUrl;
            pan.imageUpdatedAt = nowIso();
            if (dimensions?.width && dimensions.width > 0) pan.naturalWidth = dimensions.width;
            if (dimensions?.height && dimensions.height > 0) pan.naturalHeight = dimensions.height;
            pan.gateStatus = "pending";
            saveProjectDocument(repo.db, target.projectId, doc);
            break;
          }
        }
      }
      return true;
    }

    return false;
  });
}

export function mirrorEnvironmentAnglesToV2(
  repo: StudioRepository,
  projectId: string,
  environmentId: string,
  angles: { establishing: string; reverse: string; depth: string; splitAt: string },
): boolean {
  if (repo.getRowState("projects", projectId) !== "live") return false;
  if (repo.getRowState("environments", environmentId) !== "live") return false;
  return repo.withTransaction(() => {
    const env = repo.getEnvironment(environmentId);
    repo.updateEnvironment(env.id, {
      version: env.version,
      extra: { ...env.extra, referenceAngles: angles },
    });
    const doc = getProjectDocument(repo.db, projectId);
    if (doc && Array.isArray(doc.environments)) {
      const targetEnv = (doc.environments as Array<Record<string, unknown>>).find(
        (e) => e.id === environmentId,
      );
      if (targetEnv) {
        targetEnv.referenceAngles = angles;
        saveProjectDocument(repo.db, projectId, doc);
      }
    }
    return true;
  });
}
