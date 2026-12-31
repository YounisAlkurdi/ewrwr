import type {
  ChapterEntry,
  ChapterPlan,
  ChapterRevision,
  CharacterEntry,
  EnvironmentEntry,
  KnowledgeWork,
  StoryboardPanel,
  StudioProject,
} from "../types/studio";

export function parseTimeMs(raw?: string | null): number {
  if (!raw || typeof raw !== "string") return 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-") return 0;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function compareIsoTimes(a?: string | null, b?: string | null): number {
  const ta = parseTimeMs(a);
  const tb = parseTimeMs(b);
  if (ta === tb) return 0;
  return ta > tb ? 1 : -1;
}

function shouldTakeOtherAsset(
  baseUrl: string | null | undefined,
  baseTime: string | undefined,
  otherUrl: string | null | undefined,
  otherTime: string | undefined,
): boolean {
  const hasOther = Boolean(otherUrl && String(otherUrl).trim());
  const hasBase = Boolean(baseUrl && String(baseUrl).trim());
  if (!hasOther) return false;
  if (!hasBase) return true;
  if (baseUrl === otherUrl) return false;
  const cmp = compareIsoTimes(otherTime, baseTime);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  // Tie with different URLs: keep base unless base had no timestamp and other has one
  return Boolean(otherTime && !baseTime);
}

function mergeCharacter(base: CharacterEntry, other: CharacterEntry): { value: CharacterEntry; changed: boolean } {
  const takeOtherPortrait = shouldTakeOtherAsset(
    base.portraitUrl,
    base.portraitUpdatedAt,
    other.portraitUrl,
    other.portraitUpdatedAt,
  );
  if (!takeOtherPortrait) {
    // Still preserve sheetLayout or portraitUpdatedAt if base lacked them for identical URL
    if (base.portraitUrl && base.portraitUrl === other.portraitUrl) {
      const nextLayout = base.sheetLayout || other.sheetLayout;
      const nextTime = base.portraitUpdatedAt || other.portraitUpdatedAt;
      const nextApproved = base.referenceApproved || other.referenceApproved;
      if (
        nextLayout !== base.sheetLayout ||
        nextTime !== base.portraitUpdatedAt ||
        nextApproved !== base.referenceApproved
      ) {
        return {
          value: {
            ...base,
            sheetLayout: nextLayout,
            portraitUpdatedAt: nextTime,
            referenceApproved: nextApproved,
          },
          changed: true,
        };
      }
    }
    return { value: base, changed: false };
  }
  return {
    value: {
      ...base,
      portraitUrl: other.portraitUrl,
      portraitUpdatedAt: other.portraitUpdatedAt || base.portraitUpdatedAt,
      sheetLayout: other.sheetLayout || base.sheetLayout,
      referenceApproved: other.referenceApproved ?? base.referenceApproved,
    },
    changed: true,
  };
}

function mergeEnvironment(
  base: EnvironmentEntry,
  other: EnvironmentEntry,
): { value: EnvironmentEntry; changed: boolean } {
  let changed = false;
  let nextRefUrl = base.referenceUrl;
  let nextRefTime = base.referenceUpdatedAt;
  let nextAngles = base.referenceAngles;

  const takeOtherRef = shouldTakeOtherAsset(
    base.referenceUrl,
    base.referenceUpdatedAt,
    other.referenceUrl,
    other.referenceUpdatedAt,
  );
  if (takeOtherRef) {
    nextRefUrl = other.referenceUrl;
    nextRefTime = other.referenceUpdatedAt || base.referenceUpdatedAt;
    nextAngles = other.referenceAngles;
    changed = true;
  } else if (other.referenceAngles && (!base.referenceAngles || compareIsoTimes(other.referenceAngles.splitAt, base.referenceAngles.splitAt) > 0)) {
    // Only apply other's angles if they belong to the same referenceUrl (or base didn't just replace referenceUrl more recently)
    if (!nextRefUrl || !other.referenceUrl || nextRefUrl === other.referenceUrl || compareIsoTimes(other.referenceAngles.splitAt, nextRefTime) >= 0) {
      nextAngles = other.referenceAngles;
      changed = true;
    }
  }

  let nextAngleDesc = base.angleDescriptions;
  if (other.angleDescriptions) {
    const mergedDesc = {
      establishing: base.angleDescriptions?.establishing?.trim()
        ? base.angleDescriptions.establishing
        : other.angleDescriptions.establishing || "",
      reverse: base.angleDescriptions?.reverse?.trim()
        ? base.angleDescriptions.reverse
        : other.angleDescriptions.reverse || "",
      depth: base.angleDescriptions?.depth?.trim()
        ? base.angleDescriptions.depth
        : other.angleDescriptions.depth || "",
    };
    if (
      mergedDesc.establishing !== (base.angleDescriptions?.establishing || "") ||
      mergedDesc.reverse !== (base.angleDescriptions?.reverse || "") ||
      mergedDesc.depth !== (base.angleDescriptions?.depth || "")
    ) {
      nextAngleDesc = mergedDesc;
      changed = true;
    }
  }
  let nextLockedFields = base.lockedFields;
  if (other.lockedFields && other.lockedFields.length > 0) {
    const mergedLocks = Array.from(new Set([...(base.lockedFields || []), ...other.lockedFields]));
    if (mergedLocks.length !== (base.lockedFields?.length || 0)) {
      nextLockedFields = mergedLocks;
      changed = true;
    }
  }

  let nextSubLandmarks = base.subLandmarks;
  const baseSub = Array.isArray(base.subLandmarks) ? base.subLandmarks : [];
  const otherSub = Array.isArray(other.subLandmarks) ? other.subLandmarks : [];
  if (otherSub.length > 0) {
    const otherSubMap = new Map(otherSub.map((sl) => [sl.id, sl]));
    const seenSub = new Set<string>();
    let subChanged = false;
    const mergedSub = baseSub.map((sl) => {
      seenSub.add(sl.id);
      const osl = otherSubMap.get(sl.id);
      if (!osl) return sl;
      let slChanged = false;
      let nextSlRef = sl.referenceUrl;
      let nextSlRefAt = sl.referenceUpdatedAt;
      if (shouldTakeOtherAsset(sl.referenceUrl, sl.referenceUpdatedAt, osl.referenceUrl, osl.referenceUpdatedAt)) {
        nextSlRef = osl.referenceUrl;
        nextSlRefAt = osl.referenceUpdatedAt || sl.referenceUpdatedAt;
        slChanged = true;
      }
      const nextDescEn = sl.descriptionEn?.trim() ? sl.descriptionEn : osl.descriptionEn;
      if (nextDescEn !== sl.descriptionEn) slChanged = true;
      const nextEnglishDesc = sl.englishDesc?.trim() ? sl.englishDesc : osl.englishDesc;
      if (nextEnglishDesc !== sl.englishDesc) slChanged = true;
      const nextCat = sl.category || osl.category;
      if (nextCat !== sl.category) slChanged = true;
      if (!slChanged) return sl;
      subChanged = true;
      changed = true;
      return {
        ...sl,
        referenceUrl: nextSlRef,
        ...(nextSlRefAt ? { referenceUpdatedAt: nextSlRefAt } : {}),
        ...(nextDescEn ? { descriptionEn: nextDescEn } : {}),
        ...(nextEnglishDesc ? { englishDesc: nextEnglishDesc } : {}),
        ...(nextCat ? { category: nextCat } : {}),
      };
    });
    for (const osl of otherSub) {
      if (!seenSub.has(osl.id)) {
        mergedSub.push(osl);
        subChanged = true;
        changed = true;
      }
    }
    if (subChanged) nextSubLandmarks = mergedSub;
  }

  if (!changed) return { value: base, changed: false };
  return {
    value: {
      ...base,
      referenceUrl: nextRefUrl,
      referenceUpdatedAt: nextRefTime,
      referenceAngles: nextAngles,
      ...(nextAngleDesc ? { angleDescriptions: nextAngleDesc } : {}),
      ...(nextLockedFields ? { lockedFields: nextLockedFields } : {}),
      ...(nextSubLandmarks ? { subLandmarks: nextSubLandmarks } : {}),
    },
    changed: true,
  };
}

function shouldTakeOtherPlan(base: ChapterPlan | undefined, other: ChapterPlan | undefined): boolean {
  if (!other) return false;
  if (!base) return true;
  const baseVer = Number(base.version || 0);
  const otherVer = Number(other.version || 0);
  const baseScenes = base.scenes?.length || 0;
  const otherScenes = other.scenes?.length || 0;
  const timeCmp = compareIsoTimes(other.updatedAt, base.updatedAt);

  // Never let an empty-scenes stub clobber a populated plan unless it is strictly newer in wall-clock time
  if (otherScenes === 0 && baseScenes > 0) {
    return timeCmp > 0 && otherVer >= baseVer;
  }
  // If base has empty scenes and other has real scenes, prefer other unless base was updated strictly later
  if (baseScenes === 0 && otherScenes > 0 && timeCmp >= 0) {
    return true;
  }

  if (timeCmp > 0) return true;
  if (timeCmp < 0) return false;
  if (otherVer > baseVer) return true;
  if (otherVer < baseVer) return false;
  if (other.approvalStatus === "approved" && base.approvalStatus !== "approved") return true;
  if (otherScenes > baseScenes) return true;
  return false;
}

function mergeRevisions(
  baseRevs: ChapterRevision[],
  otherRevs: ChapterRevision[],
): { revisions: ChapterRevision[]; changed: boolean } {
  if (otherRevs.length === 0) return { revisions: baseRevs, changed: false };
  const byId = new Map(baseRevs.map((r) => [r.id, r]));
  let changed = false;
  const out = [...baseRevs];
  for (const or of otherRevs) {
    const existing = byId.get(or.id);
    if (!existing) {
      out.push(or);
      changed = true;
      continue;
    }
    const otherTime = or.updatedAt || or.createdAt;
    const baseTime = existing.updatedAt || existing.createdAt;
    const cmp = compareIsoTimes(otherTime, baseTime);
    const takeOtherText =
      cmp > 0 || (cmp === 0 && (or.text?.length || 0) > (existing.text?.length || 0));
    const mergedApproval =
      existing.approvalStatus === "approved" || or.approvalStatus === "approved"
        ? "approved"
        : existing.approvalStatus;
    if (takeOtherText || mergedApproval !== existing.approvalStatus) {
      const idx = out.findIndex((x) => x.id === or.id);
      if (idx >= 0) {
        out[idx] = {
          ...(takeOtherText ? or : existing),
          approvalStatus: mergedApproval,
        };
        changed = true;
      }
    }
  }
  if (changed) {
    out.sort((a, b) => (a.revisionNumber || 0) - (b.revisionNumber || 0));
  }
  return { revisions: out, changed };
}

function mergePanel(
  base: StoryboardPanel,
  other: StoryboardPanel,
): { value: StoryboardPanel; changed: boolean } {
  const takeOtherImg = shouldTakeOtherAsset(
    base.imageUrl,
    base.imageUpdatedAt,
    other.imageUrl,
    other.imageUpdatedAt,
  );
  const takeOtherAudit =
    Boolean(other.qualityAudit) &&
    (!base.qualityAudit ||
      compareIsoTimes(other.qualityAudit?.checkedAt, base.qualityAudit?.checkedAt) > 0);
  if (!takeOtherImg && !takeOtherAudit) {
    return { value: base, changed: false };
  }
  return {
    value: {
      ...base,
      ...(takeOtherImg
        ? {
            imageUrl: other.imageUrl,
            imageUpdatedAt: other.imageUpdatedAt || base.imageUpdatedAt,
            imageSha256: other.imageSha256 || base.imageSha256,
            ragCitations: other.ragCitations || base.ragCitations,
            modelUsed: other.modelUsed || base.modelUsed,
            referenceModeUsed: other.referenceModeUsed || base.referenceModeUsed,
            referenceCountUsed: other.referenceCountUsed ?? base.referenceCountUsed,
            identityLockKept: other.identityLockKept ?? base.identityLockKept,
            adapterUsed: other.adapterUsed || base.adapterUsed,
          }
        : {}),
      ...(takeOtherAudit ? { qualityAudit: other.qualityAudit } : {}),
    },
    changed: true,
  };
}

function mergeChapter(
  base: ChapterEntry,
  other: ChapterEntry,
): { value: ChapterEntry; changed: boolean } {
  let changed = false;

  let nextCover = base.coverImageUrl;
  let nextCoverTime = base.coverUpdatedAt;
  if (
    shouldTakeOtherAsset(
      base.coverImageUrl,
      base.coverUpdatedAt,
      other.coverImageUrl,
      other.coverUpdatedAt,
    )
  ) {
    nextCover = other.coverImageUrl;
    nextCoverTime = other.coverUpdatedAt || base.coverUpdatedAt;
    changed = true;
  }

  let nextPlan = base.plan;
  if (shouldTakeOtherPlan(base.plan, other.plan)) {
    nextPlan = other.plan;
    changed = true;
  }

  const revMerge = mergeRevisions(base.revisions || [], other.revisions || []);
  if (revMerge.changed) changed = true;

  let nextActiveRevId = base.activeRevisionId;
  if (!nextActiveRevId && other.activeRevisionId) {
    nextActiveRevId = other.activeRevisionId;
    changed = true;
  } else if (revMerge.changed && other.activeRevisionId) {
    const baseActive = revMerge.revisions.find((r) => r.id === base.activeRevisionId);
    const otherActive = revMerge.revisions.find((r) => r.id === other.activeRevisionId);
    if (otherActive && (!baseActive || (otherActive.revisionNumber || 0) > (baseActive.revisionNumber || 0))) {
      nextActiveRevId = other.activeRevisionId;
      changed = true;
    }
  }

  let nextPanels = base.panels || [];
  if (nextPanels.length === 0 && (other.panels?.length || 0) > 0) {
    nextPanels = other.panels;
    changed = true;
  } else if ((other.panels?.length || 0) > 0) {
    const otherPanMap = new Map(other.panels.map((p) => [p.id, p]));
    nextPanels = nextPanels.map((p) => {
      const op = otherPanMap.get(p.id);
      if (!op) return p;
      const merged = mergePanel(p, op);
      if (merged.changed) changed = true;
      return merged.value;
    });
  }

  if (!changed) return { value: base, changed: false };
  return {
    value: {
      ...base,
      coverImageUrl: nextCover,
      coverUpdatedAt: nextCoverTime,
      plan: nextPlan,
      revisions: revMerge.revisions,
      activeRevisionId: nextActiveRevId,
      panels: nextPanels,
    },
    changed: true,
  };
}

function mergeKnowledgeWork(
  base: KnowledgeWork,
  other: KnowledgeWork,
): { value: KnowledgeWork; changed: boolean } {
  // Revocation is sticky if newer or base didn't re-approve later
  if (
    other.rightsStatus === "revoked" &&
    base.rightsStatus !== "revoked" &&
    compareIsoTimes(other.revokedAt || other.reviewedAt, base.reviewedAt) >= 0
  ) {
    return { value: other, changed: true };
  }
  if (
    other.rightsStatus === "approved" &&
    base.rightsStatus === "pending" &&
    ((other.hasFullText && Boolean(other.sha256)) || other.originType === "internal_authored")
  ) {
    return { value: other, changed: true };
  }
  if (
    (other.hasFullText && Boolean(other.sha256)) &&
    (!base.hasFullText || !base.sha256)
  ) {
    return {
      value: {
        ...base,
        hasFullText: other.hasFullText,
        filePath: other.filePath || base.filePath,
        sha256: other.sha256,
        byteSize: other.byteSize ?? base.byteSize,
        chunksCount: other.chunksCount ?? base.chunksCount,
        indexedModel: other.indexedModel || base.indexedModel,
        indexedAt: other.indexedAt || base.indexedAt,
      },
      changed: true,
    };
  }
  return { value: base, changed: false };
}

export interface MergeProjectOptions {
  /**
   * When true, `other` is treated as containing potentially newer entities added on the server
   * (e.g., automation runs, RAG fusions, server-persisted portraits), so missing entities are preserved.
   */
  includeMissingEntitiesFromOther?: boolean;
}

export function mergeProjectRecords(
  baseProj: StudioProject,
  otherProj: StudioProject,
  opts: MergeProjectOptions = {},
): { project: StudioProject; changed: boolean } {
  let changed = false;
  const includeMissing = opts.includeMissingEntitiesFromOther !== false;

  // 1. Series Cover
  let nextSeriesCover = baseProj.seriesCoverUrl;
  let nextSeriesCoverTime = baseProj.seriesCoverUpdatedAt;
  if (
    shouldTakeOtherAsset(
      baseProj.seriesCoverUrl,
      baseProj.seriesCoverUpdatedAt,
      otherProj.seriesCoverUrl,
      otherProj.seriesCoverUpdatedAt,
    )
  ) {
    nextSeriesCover = otherProj.seriesCoverUrl;
    nextSeriesCoverTime = otherProj.seriesCoverUpdatedAt || baseProj.seriesCoverUpdatedAt;
    changed = true;
  }

  const deletedCharIds = new Set([
    ...(baseProj.deletedCharacterIds || []),
    ...(otherProj.deletedCharacterIds || []),
  ]);
  const deletedOutfitIds = new Set([
    ...(baseProj.deletedOutfitIds || []),
    ...(otherProj.deletedOutfitIds || []),
  ]);
  const deletedEnvIds = new Set([
    ...(baseProj.deletedEnvironmentIds || []),
    ...(otherProj.deletedEnvironmentIds || []),
  ]);
  const deletedKnowledgeWorkIds = new Set([
    ...(baseProj.deletedKnowledgeWorkIds || []),
    ...(otherProj.deletedKnowledgeWorkIds || []),
  ]);

  // 2. Characters
  const otherCharMap = new Map((otherProj.characters || []).map((c) => [c.id, c]));
  const seenCharIds = new Set<string>();
  const nextChars = (baseProj.characters || [])
    .filter((c) => !deletedCharIds.has(c.id))
    .map((c) => {
      seenCharIds.add(c.id);
      const oc = otherCharMap.get(c.id);
      if (!oc) return c;
      const merged = mergeCharacter(c, oc);
      if (merged.changed) changed = true;
      return merged.value;
    });
  if ((baseProj.characters || []).length !== nextChars.length) changed = true;
  if (includeMissing) {
    for (const oc of otherProj.characters || []) {
      if (!seenCharIds.has(oc.id) && !deletedCharIds.has(oc.id)) {
        nextChars.push(oc);
        changed = true;
      }
    }
  }

  // 3. Outfits
  const baseOutfitIds = new Set((baseProj.outfits || []).map((o) => o.id));
  const nextOutfits = [...(baseProj.outfits || [])].filter(
    (o) => !deletedOutfitIds.has(o.id) && !deletedCharIds.has(o.characterId),
  );
  if (nextOutfits.length !== (baseProj.outfits || []).length) changed = true;
  if (includeMissing) {
    for (const oo of otherProj.outfits || []) {
      if (!baseOutfitIds.has(oo.id) && !deletedOutfitIds.has(oo.id) && !deletedCharIds.has(oo.characterId)) {
        nextOutfits.push(oo);
        changed = true;
      }
    }
  }

  // 4. Environments
  const otherEnvMap = new Map((otherProj.environments || []).map((e) => [e.id, e]));
  const seenEnvIds = new Set<string>();
  const nextEnvs = (baseProj.environments || [])
    .filter((e) => !deletedEnvIds.has(e.id))
    .map((e) => {
      seenEnvIds.add(e.id);
      const oe = otherEnvMap.get(e.id);
      if (!oe) return e;
      const merged = mergeEnvironment(e, oe);
      if (merged.changed) changed = true;
      return merged.value;
    });
  if ((baseProj.environments || []).length !== nextEnvs.length) changed = true;
  if (includeMissing) {
    for (const oe of otherProj.environments || []) {
      if (!seenEnvIds.has(oe.id) && !deletedEnvIds.has(oe.id)) {
        nextEnvs.push(oe);
        changed = true;
      }
    }
  }

  // 5. Chapters
  const otherChMap = new Map((otherProj.chapters || []).map((ch) => [ch.id, ch]));
  const seenChIds = new Set<string>();
  const nextChapters = (baseProj.chapters || []).map((ch) => {
    seenChIds.add(ch.id);
    const och = otherChMap.get(ch.id);
    if (!och) return ch;
    const merged = mergeChapter(ch, och);
    if (merged.changed) changed = true;
    return merged.value;
  });
  if (includeMissing) {
    for (const och of otherProj.chapters || []) {
      if (!seenChIds.has(och.id)) {
        nextChapters.push(och);
        changed = true;
      }
    }
  }

  // 6. Knowledge library
  const otherLibMap = new Map((otherProj.knowledgeLibrary || []).map((k) => [k.id, k]));
  const seenLibIds = new Set<string>();
  const nextLib = (baseProj.knowledgeLibrary || [])
    .filter((k) => !deletedKnowledgeWorkIds.has(k.id))
    .map((k) => {
      seenLibIds.add(k.id);
      const ok = otherLibMap.get(k.id);
      if (!ok) return k;
      const merged = mergeKnowledgeWork(k, ok);
      if (merged.changed) changed = true;
      return merged.value;
    });
  if (nextLib.length !== (baseProj.knowledgeLibrary || []).length) changed = true;
  for (const ok of otherProj.knowledgeLibrary || []) {
    if (
      !seenLibIds.has(ok.id) &&
      !deletedKnowledgeWorkIds.has(ok.id) &&
      (ok.rightsStatus === "approved" || ok.id.startsWith("kw-fusion-") || Boolean(ok.hasFullText))
    ) {
      nextLib.unshift(ok);
      changed = true;
    }
  }

  let nextWorkflows = baseProj.workflows;
  let nextActiveWorkflowId = baseProj.activeWorkflowId;
  const baseWfs = baseProj.workflows || [];
  const otherWfs = otherProj.workflows || [];
  if (otherWfs.length > 0) {
    if (baseWfs.length === 0) {
      nextWorkflows = otherWfs;
      nextActiveWorkflowId = otherProj.activeWorkflowId || otherWfs[0]?.id;
      changed = true;
    } else {
      const wfById = new Map(baseWfs.map((w) => [w.id, w]));
      const wfScore = (w: (typeof baseWfs)[number]) => {
        const doneCount = (w.nodes || []).filter((n) => n.status === "done" || n.status === "skipped").length;
        const ts = Math.max(
          Date.parse(w.lastRunAt || "") || 0,
          Date.parse(w.updatedAt || "") || 0,
        );
        return { doneCount, ts };
      };
      let wfChanged = false;
      for (const ow of otherWfs) {
        const bw = wfById.get(ow.id);
        if (!bw) {
          wfById.set(ow.id, ow);
          wfChanged = true;
          continue;
        }
        const bs = wfScore(bw);
        const os = wfScore(ow);
        if (os.ts > bs.ts || (os.ts === bs.ts && os.doneCount > bs.doneCount)) {
          wfById.set(ow.id, ow);
          wfChanged = true;
        }
      }
      if (wfChanged) {
        nextWorkflows = Array.from(wfById.values());
        if (!nextActiveWorkflowId && otherProj.activeWorkflowId) {
          nextActiveWorkflowId = otherProj.activeWorkflowId;
        }
        changed = true;
      }
    }
  }

  // 7. Prop Cards (preserve heroImageUrl & descriptions on matching IDs + add missing when merging server/newer entities)
  const baseProps = baseProj.propCards || [];
  const otherProps = otherProj.propCards || [];
  const otherPropMap = new Map(otherProps.map((pc) => [pc.id, pc]));
  const basePropIds = new Set(baseProps.map((pc) => pc.id));
  const nextPropCards = baseProps.map((bp) => {
    const op = otherPropMap.get(bp.id);
    if (!op) return bp;
    let pChanged = false;
    let heroImageUrl = bp.heroImageUrl;
    if (!bp.heroImageUrl && op.heroImageUrl) {
      heroImageUrl = op.heroImageUrl;
      pChanged = true;
    }
    const canonicalDescEn = bp.canonicalDescEn?.trim() ? bp.canonicalDescEn : op.canonicalDescEn;
    if (canonicalDescEn !== bp.canonicalDescEn) pChanged = true;
    const canonicalDescAr = bp.canonicalDescAr?.trim() ? bp.canonicalDescAr : op.canonicalDescAr;
    if (canonicalDescAr !== bp.canonicalDescAr) pChanged = true;
    const category = bp.category || op.category;
    if (category !== bp.category) pChanged = true;
    if (!pChanged) return bp;
    changed = true;
    return {
      ...bp,
      heroImageUrl,
      canonicalDescEn,
      canonicalDescAr,
      ...(category ? { category } : {}),
    };
  });
  if (includeMissing && otherProps.length > 0) {
    for (const op of otherProps) {
      if (!basePropIds.has(op.id)) {
        nextPropCards.push(op);
        changed = true;
      }
    }
  }

  // 8. World Facts (add missing facts when includeMissing)
  const baseFacts = baseProj.worldFacts || [];
  const otherFacts = otherProj.worldFacts || [];
  const baseFactIds = new Set(baseFacts.map((f) => f.id));
  const nextWorldFacts = [...baseFacts];
  if (includeMissing && otherFacts.length > 0) {
    for (const ofact of otherFacts) {
      if (!baseFactIds.has(ofact.id)) {
        nextWorldFacts.push(ofact);
        changed = true;
      }
    }
  }

  // 9. Planner / Discovery / Synopsis / Outline / MarketPlan / StyleProfile
  // Never let an empty/older record overwrite richer populated content.
  const projTimeCmp = compareIsoTimes(otherProj.updatedAt, baseProj.updatedAt);
  let nextDiscovery = baseProj.discovery;
  if (otherProj.discovery) {
    const mergedDisc = { ...baseProj.discovery };
    let discChanged = false;
    for (const key of Object.keys(otherProj.discovery) as Array<keyof StudioProject["discovery"]>) {
      const bVal = typeof mergedDisc[key] === "string" ? mergedDisc[key].trim() : "";
      const oVal = typeof otherProj.discovery[key] === "string" ? otherProj.discovery[key].trim() : "";
      if (!bVal && oVal) {
        mergedDisc[key] = otherProj.discovery[key];
        discChanged = true;
      }
    }
    if (discChanged) {
      nextDiscovery = mergedDisc;
      changed = true;
    }
  }

  let nextSeasonArcs = baseProj.seasonArcs;
  const baseArcCount = baseProj.seasonArcs?.length || 0;
  const otherArcCount = otherProj.seasonArcs?.length || 0;
  if (
    otherArcCount > 0 &&
    (baseArcCount === 0 || (projTimeCmp > 0 && otherArcCount >= baseArcCount))
  ) {
    nextSeasonArcs = otherProj.seasonArcs;
    changed = true;
  }

  let nextOutline = baseProj.outline;
  const baseOutlineCount = baseProj.outline?.length || 0;
  const otherOutlineCount = otherProj.outline?.length || 0;
  if (otherOutlineCount > 0 && (baseOutlineCount === 0 || (projTimeCmp > 0 && otherOutlineCount >= baseOutlineCount))) {
    nextOutline = otherProj.outline;
    changed = true;
  }

  let nextSynopsis = baseProj.synopsis;
  const basePremiseLen = baseProj.synopsis?.premise?.trim().length || 0;
  const otherPremiseLen = otherProj.synopsis?.premise?.trim().length || 0;
  if (otherPremiseLen > 0 && (basePremiseLen === 0 || (projTimeCmp > 0 && otherPremiseLen > basePremiseLen))) {
    nextSynopsis = otherProj.synopsis;
    changed = true;
  }

  let nextMarketPlan = baseProj.marketPlan;
  if (!nextMarketPlan && otherProj.marketPlan) {
    nextMarketPlan = otherProj.marketPlan;
    changed = true;
  }

  let nextStyleProfile = baseProj.styleProfile;
  if (otherProj.styleProfile && (!baseProj.styleProfile || (projTimeCmp > 0 && !baseProj.styleProfile.locked))) {
    nextStyleProfile = otherProj.styleProfile;
    changed = true;
  }

  let nextPlannerPrompts = baseProj.plannerPrompts;
  if (otherProj.plannerPrompts) {
    const otherPromptTime = compareIsoTimes(otherProj.plannerPrompts.updatedAt, baseProj.plannerPrompts?.updatedAt);
    if (!baseProj.plannerPrompts || otherPromptTime > 0) {
      nextPlannerPrompts = otherProj.plannerPrompts;
      changed = true;
    }
  }

  const nextUpdatedAt = projTimeCmp > 0 ? otherProj.updatedAt : baseProj.updatedAt;

  if (!changed) return { project: baseProj, changed: false };
  return {
    project: {
      ...baseProj,
      updatedAt: nextUpdatedAt,
      seriesCoverUrl: nextSeriesCover,
      seriesCoverUpdatedAt: nextSeriesCoverTime,
      characters: nextChars,
      outfits: nextOutfits,
      environments: nextEnvs,
      propCards: nextPropCards,
      worldFacts: nextWorldFacts,
      discovery: nextDiscovery,
      synopsis: nextSynopsis,
      outline: nextOutline,
      seasonArcs: nextSeasonArcs,
      marketPlan: nextMarketPlan,
      plannerPrompts: nextPlannerPrompts,
      styleProfile: nextStyleProfile,
      chapters: nextChapters,
      knowledgeLibrary: nextLib,
      workflows: nextWorkflows,
      activeWorkflowId: nextActiveWorkflowId,
      ...(deletedCharIds.size > 0 ? { deletedCharacterIds: Array.from(deletedCharIds).slice(-120) } : {}),
      ...(deletedOutfitIds.size > 0 ? { deletedOutfitIds: Array.from(deletedOutfitIds).slice(-200) } : {}),
      ...(deletedEnvIds.size > 0 ? { deletedEnvironmentIds: Array.from(deletedEnvIds).slice(-80) } : {}),
      ...(deletedKnowledgeWorkIds.size > 0
        ? { deletedKnowledgeWorkIds: Array.from(deletedKnowledgeWorkIds).slice(-200) }
        : {}),
    },
    changed: true,
  };
}

function scoreProjectRichness(p: StudioProject): {
  assetTimestampMax: number;
  planVersionSum: number;
  scenesCount: number;
  revisionsCount: number;
  imagesCount: number;
  approvedRagCount: number;
} {
  let assetTimestampMax = parseTimeMs(p.seriesCoverUpdatedAt);
  let imagesCount = p.seriesCoverUrl ? 1 : 0;
  for (const c of p.characters || []) {
    if (c.portraitUrl) imagesCount += 1;
    assetTimestampMax = Math.max(assetTimestampMax, parseTimeMs(c.portraitUpdatedAt));
  }
  for (const e of p.environments || []) {
    if (e.referenceUrl) imagesCount += 1;
    if (e.referenceAngles?.establishing) imagesCount += 1;
    assetTimestampMax = Math.max(
      assetTimestampMax,
      parseTimeMs(e.referenceUpdatedAt),
      parseTimeMs(e.referenceAngles?.splitAt),
    );
  }
  let planVersionSum = 0;
  let scenesCount = 0;
  let revisionsCount = 0;
  for (const ch of p.chapters || []) {
    if (ch.coverImageUrl) imagesCount += 1;
    assetTimestampMax = Math.max(
      assetTimestampMax,
      parseTimeMs(ch.coverUpdatedAt),
      parseTimeMs(ch.plan?.updatedAt),
    );
    planVersionSum += Number(ch.plan?.version || 0);
    scenesCount += ch.plan?.scenes?.length || 0;
    revisionsCount += ch.revisions?.length || 0;
    for (const r of ch.revisions || []) {
      assetTimestampMax = Math.max(assetTimestampMax, parseTimeMs(r.updatedAt || r.createdAt));
    }
    for (const pan of ch.panels || []) {
      if (pan.imageUrl) imagesCount += 1;
      assetTimestampMax = Math.max(assetTimestampMax, parseTimeMs(pan.imageUpdatedAt));
    }
  }
  const approvedRagCount = (p.knowledgeLibrary || []).filter(
    (k) => k.rightsStatus === "approved",
  ).length;
  return {
    assetTimestampMax,
    planVersionSum,
    scenesCount,
    revisionsCount,
    imagesCount,
    approvedRagCount,
  };
}

export function isLocalAheadOfServer(
  localProjects: StudioProject[],
  serverProjects: StudioProject[],
): boolean {
  const serverById = new Map(serverProjects.map((p) => [p.id, p]));
  if (localProjects.some((lp) => !serverById.has(lp.id))) return true;
  for (const lp of localProjects) {
    const sp = serverById.get(lp.id);
    if (!sp) return true;
    const ls = scoreProjectRichness(lp);
    const ss = scoreProjectRichness(sp);
    if (ls.assetTimestampMax > ss.assetTimestampMax) return true;
    if (ls.planVersionSum > ss.planVersionSum) return true;
    if (ls.imagesCount > ss.imagesCount) return true;
    if (ls.revisionsCount > ss.revisionsCount) return true;
    if (ls.scenesCount > ss.scenesCount && ls.planVersionSum >= ss.planVersionSum) return true;
    if (ls.approvedRagCount > ss.approvedRagCount) return true;
    if ((lp.characters?.length || 0) > (sp.characters?.length || 0)) return true;
    if ((lp.environments?.length || 0) > (sp.environments?.length || 0)) return true;
    if ((lp.chapters?.length || 0) > (sp.chapters?.length || 0)) return true;
    if ((lp.propCards?.length || 0) > (sp.propCards?.length || 0)) return true;
    if ((lp.worldFacts?.length || 0) > (sp.worldFacts?.length || 0)) return true;
    if ((lp.seasonArcs?.length || 0) > (sp.seasonArcs?.length || 0)) return true;
    if ((lp.outline?.length || 0) > (sp.outline?.length || 0)) return true;
    if ((lp.discovery?.protagonistGoalAndFlaw?.trim().length || 0) > (sp.discovery?.protagonistGoalAndFlaw?.trim().length || 0)) return true;
    if ((lp.discovery?.worldTwist?.trim().length || 0) > (sp.discovery?.worldTwist?.trim().length || 0)) return true;
    if ((lp.synopsis?.premise?.trim().length || 0) > (sp.synopsis?.premise?.trim().length || 0)) return true;
    const wfRichness = (p: StudioProject) =>
      (p.workflows || []).reduce(
        (acc, w) => {
          const done = (w.nodes || []).filter((n) => n.status === "done" || n.status === "skipped").length;
          const ts = Math.max(Date.parse(w.lastRunAt || "") || 0, Date.parse(w.updatedAt || "") || 0);
          return { done: acc.done + done, ts: Math.max(acc.ts, ts), count: acc.count + 1 };
        },
        { done: 0, ts: 0, count: 0 },
      );
    const lwf = wfRichness(lp);
    const swf = wfRichness(sp);
    if (lwf.count > swf.count || lwf.done > swf.done || lwf.ts > swf.ts) return true;
    if (lp.updatedAt && sp.updatedAt && compareIsoTimes(lp.updatedAt, sp.updatedAt) > 0) return true;
  }
  return false;
}

export interface ReloadReconcileInput {
  localProjects: StudioProject[];
  serverProjects: StudioProject[] | null;
  deletedProjectIds?: string[];
  localDirty: boolean;
  knownServerRevision: number;
  serverRevision: number;
}

export interface ReloadReconcileResult {
  projects: StudioProject[];
  preferLocal: boolean;
  needsServerSync: boolean;
  reason: "server-empty" | "local-dirty" | "server-rollback" | "local-newer-assets" | "server-authoritative";
}

/**
 * Reconciles `localStorage` vs `GET /api/projects` on page load / F5 so neither
 * unsaved browser edits nor container/server rollbacks can silently wipe user work,
 * while honoring server deletion tombstones so deleted projects stay deleted.
 */
export function reconcileReloadProjects(input: ReloadReconcileInput): ReloadReconcileResult {
  const deletedSet = new Set(input.deletedProjectIds || []);
  const localProjects = input.localProjects.filter((lp) => !deletedSet.has(lp.id));
  const { serverProjects, localDirty, knownServerRevision, serverRevision } = input;
  if (!serverProjects || serverProjects.length === 0) {
    return {
      projects: localProjects,
      preferLocal: true,
      needsServerSync: localProjects.length > 0,
      reason: "server-empty",
    };
  }

  const serverRolledBack =
    knownServerRevision > 0 && serverRevision > 0 && serverRevision < knownServerRevision;
  const localAhead = isLocalAheadOfServer(localProjects, serverProjects);

  const preferLocal = localDirty || serverRolledBack || localAhead;
  if (!preferLocal) {
    const serverById = new Map(serverProjects.map((p) => [p.id, p]));
    const localById = new Map(localProjects.map((p) => [p.id, p]));
    let anyMergedFromLocal = false;
    const merged = serverProjects.map((sp) => {
      const lp = localById.get(sp.id);
      if (!lp) return sp;
      const res = mergeProjectRecords(sp, lp, { includeMissingEntitiesFromOther: false });
      if (res.changed) anyMergedFromLocal = true;
      return res.project;
    });
    for (const lp of localProjects) {
      if (!serverById.has(lp.id) && !deletedSet.has(lp.id)) {
        if (lp.chapters.some((c) => c.revisions.length > 0 || c.panels.some((p) => p.imageUrl))) {
          merged.push(lp);
          anyMergedFromLocal = true;
        }
      }
    }
    return {
      projects: merged,
      preferLocal: false,
      needsServerSync: anyMergedFromLocal,
      reason: "server-authoritative",
    };
  }

  const reason: ReloadReconcileResult["reason"] = localDirty
    ? "local-dirty"
    : serverRolledBack
      ? "server-rollback"
      : "local-newer-assets";

  const serverById = new Map(serverProjects.map((p) => [p.id, p]));
  const localById = new Map(localProjects.map((p) => [p.id, p]));
  const merged: StudioProject[] = localProjects.map((lp) => {
    const sp = serverById.get(lp.id);
    if (!sp) return lp;
    return mergeProjectRecords(lp, sp, { includeMissingEntitiesFromOther: true }).project;
  });
  for (const sp of serverProjects) {
    if (!localById.has(sp.id)) {
      merged.push(sp);
    }
  }

  return {
    projects: merged,
    preferLocal: true,
    needsServerSync: true,
    reason,
  };
}
