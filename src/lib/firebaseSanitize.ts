/**
 * Pure Firestore payload normalization & sanitization helpers (tested via node:test).
 * Ensures documents comply strictly with firestore.rules, firebase-blueprint.json,
 * and the 1 MiB document size boundary (never storing inline base64 blobs).
 */

export function toSafeFirestoreId(raw: string | undefined | null, fallback = "item"): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  return cleaned || fallback;
}

export function sanitizeUrlForFirestore(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // Never store inline base64 blobs in Firestore documents
  if (/^data:image\//i.test(trimmed)) return "";
  return trimmed.slice(0, 1024);
}

export function clampString(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.slice(0, maxLen);
}

/**
 * Recursively strips undefined values and inline base64 image data URIs so nested
 * Studio objects serialize cleanly to native Firestore Maps/Lists under 1 MiB.
 */
export function stripForFirestore<T>(value: T, depth = 0): T {
  if (depth > 14) return null as T;
  if (value === null || value === undefined) return null as T;
  if (typeof value === "string") {
    if (/^data:image\//i.test(value)) return "" as T;
    return value as T;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripForFirestore(item, depth + 1)) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (typeof v === "string" && /^data:image\//i.test(v)) {
        out[k] = null;
        continue;
      }
      out[k] = stripForFirestore(v, depth + 1);
    }
    return out as T;
  }
  return null as T;
}

export function estimateJsonBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export function clampMapTopKeys(obj: unknown, maxKeys = 70): Record<string, unknown> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const cleaned = stripForFirestore(obj as Record<string, unknown>);
  const keys = Object.keys(cleaned).slice(0, maxKeys);
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = cleaned[k];
  return out;
}

export interface CloudProjectRoot {
  id: string;
  title?: string;
  genre?: string;
  summary?: string;
  seriesCoverUrl?: string | null;
  activeChapterId?: string;
  selectedTextProviderId?: string;
  selectedImageProviderId?: string;
  selectedImageModel?: string;
  chapterCount?: number;
  updatedAtMs?: number;
}

export interface CloudBibleDoc {
  characters?: Array<Record<string, unknown>>;
  outfits?: Array<Record<string, unknown>>;
  environments?: Array<Record<string, unknown>>;
  propCards?: Array<Record<string, unknown>>;
  storyArcs?: Array<Record<string, unknown>>;
  worldFacts?: Array<Record<string, unknown>>;
  styleProfile?: Record<string, unknown>;
  contentGuardrails?: Record<string, unknown>;
}

export interface CloudChapterDoc {
  id: string;
  number?: number;
  title?: string;
  status?: string;
  arcName?: string;
  standardSize?: string;
  coverImageUrl?: string | null;
  rawScript?: string;
  draftProse?: string;
  plan?: Record<string, unknown>;
  panels?: Array<Record<string, unknown>>;
  panelCount?: number;
}

export interface CloudProjectRestorePayload {
  root: CloudProjectRoot;
  bible: CloudBibleDoc | null;
  chapters: CloudChapterDoc[];
}

export function preferNonEmptyUrl(cloudUrl: unknown, localUrl: unknown): string | null {
  if (typeof cloudUrl === "string" && cloudUrl.trim() && !/^data:image\//i.test(cloudUrl.trim())) {
    return cloudUrl.trim();
  }
  if (typeof localUrl === "string" && localUrl.trim() && !/^data:image\//i.test(localUrl.trim())) {
    return localUrl.trim();
  }
  return null;
}

function cleanRemoteOrLocalUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /^data:image\//i.test(trimmed)) return null;
  return trimmed;
}

function fastHashStr(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Computes a deterministic, same-day-safe fingerprint over every cloud-synced field
 * (titles, characters & portraits, outfits, environments + angles + sub-landmarks,
 * prop cards, covers, prose drafts, panels, and bilingual bubbles).
 * Fixes silent missed auto-saves when entity/image updates only write YYYY-MM-DD dates.
 */
export function computeCloudSyncFingerprint(project: Record<string, any>): string {
  const safeUrl = (v: unknown) => cleanRemoteOrLocalUrl(v) || "";
  const projection = {
    id: String(project?.id || ""),
    title: String(project?.title || ""),
    format: String(project?.format || ""),
    logline: String(project?.synopsis?.logline || ""),
    seriesCoverUrl: safeUrl(project?.seriesCoverUrl),
    artStyleReferenceUrl: safeUrl(project?.artStyleReferenceUrl),
    selectedTextProviderId: String(project?.selectedTextProviderId || ""),
    selectedImageProviderId: String(project?.selectedImageProviderId || ""),
    selectedImageModel: String(project?.selectedImageModel || ""),
    styleProfile: project?.styleProfile || null,
    contentGuardrails: project?.contentGuardrails || null,
    characters: Array.isArray(project?.characters)
      ? project.characters.map((c: any) => ({
          id: c?.id,
          name: c?.canonicalName,
          role: c?.role,
          desc: c?.visualDescription || c?.englishVisualDesc || "",
          portraitUrl: safeUrl(c?.portraitUrl),
          expressionsSheetUrl: safeUrl(c?.expressionsSheetUrl),
          approved: Boolean(c?.referenceApproved),
        }))
      : [],
    outfits: Array.isArray(project?.outfits)
      ? project.outfits.map((o: any) => ({
          id: o?.id,
          charId: o?.characterId,
          label: o?.label,
          ver: o?.versionTag,
          prompt: o?.promptDescription || "",
        }))
      : [],
    environments: Array.isArray(project?.environments)
      ? project.environments.map((e: any) => ({
          id: e?.id,
          name: e?.name,
          referenceUrl: safeUrl(e?.referenceUrl),
          angles: e?.referenceAngles
            ? {
                est: safeUrl(e.referenceAngles.establishing),
                rev: safeUrl(e.referenceAngles.reverse),
                dep: safeUrl(e.referenceAngles.depth),
              }
            : null,
          subLandmarks: Array.isArray(e?.subLandmarks)
            ? e.subLandmarks.map((sl: any) => ({
                id: sl?.id,
                name: sl?.name,
                desc: sl?.englishDesc || sl?.descriptionAr || "",
                referenceUrl: safeUrl(sl?.referenceUrl),
                locked: Boolean(sl?.locked),
              }))
            : [],
        }))
      : [],
    propCards: Array.isArray(project?.propCards)
      ? project.propCards.map((pr: any) => ({
          id: pr?.id,
          name: pr?.name,
          desc: pr?.visualDescription || pr?.descriptionAr || "",
          heroImageUrl: safeUrl(pr?.heroImageUrl),
          closeUp: Boolean(pr?.useRefInCloseUp),
        }))
      : [],
    seasonArcs: Array.isArray(project?.seasonArcs)
      ? project.seasonArcs.map((a: any) => `${a?.id}:${a?.title || ""}`)
      : [],
    worldFacts: Array.isArray(project?.worldFacts)
      ? project.worldFacts.map((w: any) => `${w?.id}:${w?.statement || ""}`)
      : [],
    chapters: Array.isArray(project?.chapters)
      ? project.chapters.map((ch: any) => {
          const activeRev = Array.isArray(ch?.revisions)
            ? ch.revisions.find((r: any) => r?.id === ch?.activeRevisionId)
            : null;
          const prose = typeof activeRev?.text === "string" ? activeRev.text : "";
          return {
            id: ch?.id,
            number: ch?.number,
            title: ch?.title,
            status: ch?.status,
            arcName: ch?.arcName || "",
            coverImageUrl: safeUrl(ch?.coverImageUrl),
            activeRevId: ch?.activeRevisionId || "",
            proseSig: `${prose.length}:${fastHashStr(prose)}`,
            planSig: fastHashStr(JSON.stringify(ch?.plan || {})),
            panels: Array.isArray(ch?.panels)
              ? ch.panels.map((pan: any) => ({
                  id: pan?.id,
                  imageUrl: safeUrl(pan?.imageUrl),
                  colorMood: pan?.colorMood || "",
                  lighting: pan?.lighting || "",
                  bubbles: Array.isArray(pan?.bubbles)
                    ? pan.bubbles.map((b: any) => `${b?.id}:${b?.text || ""}|${b?.textEn || ""}`)
                    : [],
                }))
              : [],
          };
        })
      : [],
  };
  const chCount = Array.isArray(project?.chapters) ? project.chapters.length : 0;
  const panCount = Array.isArray(project?.chapters)
    ? project.chapters.reduce((n: number, c: any) => n + (Array.isArray(c?.panels) ? c.panels.length : 0), 0)
    : 0;
  return `${String(project?.id || "")}:${chCount}:${panCount}:${fastHashStr(JSON.stringify(projection))}`;
}

function buildLookupById<T extends Record<string, any>>(items: unknown): Map<string, T> {
  const map = new Map<string, T>();
  if (!Array.isArray(items)) return map;
  for (const item of items) {
    if (item && typeof item === "object" && typeof (item as any).id === "string" && (item as any).id) {
      const id = (item as any).id;
      map.set(id, item as T);
      map.set(toSafeFirestoreId(id), item as T);
    }
  }
  return map;
}

function lookupById<T>(map: Map<string, T>, id: unknown): T | undefined {
  if (typeof id !== "string" || !id) return undefined;
  return map.get(id) || map.get(toSafeFirestoreId(id));
}

/**
 * Ensures writing a local bible snapshot to Firestore never erases an existing
 * permanent cloud image URL when a local slot happens to be null/empty.
 */
export function preserveCloudUrlsInBible<TBible extends Record<string, any>>(
  localBible: TBible,
  existingCloudBible: CloudBibleDoc | null | undefined,
): TBible {
  if (!existingCloudBible || typeof existingCloudBible !== "object") return localBible;

  const cloudChars = buildLookupById<Record<string, unknown>>(existingCloudBible.characters);
  const cloudEnvs = buildLookupById<Record<string, unknown>>(existingCloudBible.environments);
  const cloudProps = buildLookupById<Record<string, unknown>>(existingCloudBible.propCards);

  const nextCharacters = Array.isArray(localBible.characters)
    ? localBible.characters.map((c: any) => {
        const prev = lookupById(cloudChars, c?.id);
        if (!prev) return c;
        return {
          ...c,
          portraitUrl: preferNonEmptyUrl(c?.portraitUrl, prev.portraitUrl),
          expressionsSheetUrl: preferNonEmptyUrl(c?.expressionsSheetUrl, prev.expressionsSheetUrl),
        };
      })
    : localBible.characters;

  const nextEnvironments = Array.isArray(localBible.environments)
    ? localBible.environments.map((env: any) => {
        const prev = lookupById(cloudEnvs, env?.id);
        if (!prev) return env;
        const prevAngles =
          prev.referenceAngles && typeof prev.referenceAngles === "object"
            ? (prev.referenceAngles as Record<string, unknown>)
            : undefined;
        const localAngles =
          env?.referenceAngles && typeof env.referenceAngles === "object"
            ? (env.referenceAngles as Record<string, unknown>)
            : undefined;
        const mergedAngles =
          localAngles || prevAngles
            ? {
                ...(prevAngles || {}),
                ...(localAngles || {}),
                establishing: preferNonEmptyUrl(localAngles?.establishing, prevAngles?.establishing),
                reverse: preferNonEmptyUrl(localAngles?.reverse, prevAngles?.reverse),
                depth: preferNonEmptyUrl(localAngles?.depth, prevAngles?.depth),
              }
            : undefined;
        const prevSubMap = buildLookupById<Record<string, unknown>>(prev.subLandmarks);
        const nextSubLandmarks = Array.isArray(env?.subLandmarks)
          ? env.subLandmarks.map((sl: any) => {
              const prevSl = lookupById(prevSubMap, sl?.id);
              if (!prevSl) return sl;
              return {
                ...sl,
                referenceUrl: preferNonEmptyUrl(sl?.referenceUrl, prevSl.referenceUrl),
              };
            })
          : prev.subLandmarks;
        return {
          ...env,
          referenceUrl: preferNonEmptyUrl(env?.referenceUrl, prev.referenceUrl),
          ...(mergedAngles ? { referenceAngles: mergedAngles } : {}),
          ...(nextSubLandmarks !== undefined ? { subLandmarks: nextSubLandmarks } : {}),
        };
      })
    : localBible.environments;

  const nextPropCards = Array.isArray(localBible.propCards)
    ? localBible.propCards.map((pr: any) => {
        const prev = lookupById(cloudProps, pr?.id);
        if (!prev) return pr;
        return {
          ...pr,
          heroImageUrl: preferNonEmptyUrl(pr?.heroImageUrl, prev.heroImageUrl),
        };
      })
    : localBible.propCards;

  return {
    ...localBible,
    characters: nextCharacters,
    environments: nextEnvironments,
    propCards: nextPropCards,
  };
}

/**
 * Ensures writing a local chapter doc to Firestore never erases an existing cloud
 * cover/panel image URL or draft prose when local slots are empty.
 */
export function preserveCloudUrlsInChapter<TChapter extends Record<string, any>>(
  localChapter: TChapter,
  existingCloudChapter: CloudChapterDoc | null | undefined,
): TChapter {
  if (!existingCloudChapter || typeof existingCloudChapter !== "object") return localChapter;
  const prevPanels = buildLookupById<Record<string, unknown>>(existingCloudChapter.panels);
  const nextPanels = Array.isArray(localChapter.panels)
    ? localChapter.panels.map((pan: any) => {
        const prev = lookupById(prevPanels, pan?.id);
        if (!prev) return pan;
        return {
          ...pan,
          imageUrl: preferNonEmptyUrl(pan?.imageUrl, prev.imageUrl),
        };
      })
    : localChapter.panels;
  const localDraft = typeof localChapter.draftProse === "string" ? localChapter.draftProse : "";
  const prevDraft = typeof existingCloudChapter.draftProse === "string" ? existingCloudChapter.draftProse : "";
  return {
    ...localChapter,
    coverImageUrl: sanitizeUrlForFirestore(
      preferNonEmptyUrl(localChapter.coverImageUrl, existingCloudChapter.coverImageUrl) || "",
    ),
    draftProse: localDraft.trim() ? localDraft : prevDraft,
    panels: nextPanels,
  };
}

function mergeListByIdPreservingUrls(
  cloudList: unknown,
  localList: Array<Record<string, any>> | undefined,
  mergeItem: (
    cloudItem: Record<string, unknown>,
    localItem: Record<string, any> | undefined,
  ) => Record<string, any>,
): Array<Record<string, any>> {
  if (!Array.isArray(cloudList)) return localList || [];
  const localById = new Map<string, Record<string, any>>();
  for (const item of localList || []) {
    if (typeof item?.id === "string" && item.id) {
      localById.set(item.id, item);
      localById.set(toSafeFirestoreId(item.id), item);
    }
  }
  const seenIds = new Set<string>();
  const merged = cloudList
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((entry) => {
      const id = typeof entry.id === "string" ? entry.id : "";
      if (id) seenIds.add(toSafeFirestoreId(id));
      const match = (id && localById.get(id)) || (id && localById.get(toSafeFirestoreId(id))) || undefined;
      return mergeItem(entry, match);
    });
  // Preserve any unsynced local entries missing from the cloud backup
  for (const item of localList || []) {
    const id = typeof item?.id === "string" ? item.id : "";
    const safeId = id ? toSafeFirestoreId(id) : "";
    if (!safeId || !seenIds.has(safeId)) {
      if (safeId) seenIds.add(safeId);
      merged.push(item);
    }
  }
  return merged;
}

export interface AutoCloudHydrationResult<TProject> {
  project: TProject;
  changed: boolean;
  restoredMediaCount: number;
  restoredEntitiesCount: number;
  restoredChaptersCount: number;
  needsCloudPush: boolean;
}

/**
 * Safely auto-hydrates missing cloud data (Cloudinary URLs, characters, landmarks,
 * sub-landmarks, props, chapters, bilingual bubbles) into the local project on startup
 * without dropping unsynced local `/api/media/*` assets or newer local edits.
 */
export function reconcileAutoCloudHydration<TProject extends Record<string, any>>(
  localProject: TProject,
  payload: CloudProjectRestorePayload,
  nowIso: string = new Date().toISOString(),
): AutoCloudHydrationResult<TProject> {
  const { root, bible, chapters } = payload;
  let restoredMediaCount = 0;
  let restoredEntitiesCount = 0;
  let restoredChaptersCount = 0;
  let localHasExtras = false;

  const resolveSlot = (cloudVal: unknown, localVal: unknown): string | null => {
    const c = cleanRemoteOrLocalUrl(cloudVal);
    const l = cleanRemoteOrLocalUrl(localVal);
    if (!l && c) {
      restoredMediaCount += 1;
      return c;
    }
    if (l && !c) {
      localHasExtras = true;
      return l;
    }
    if (l && c && l !== c) {
      if (isLocalMediaUrl(l)) {
        localHasExtras = true;
        return l;
      }
      return l;
    }
    return l || c || null;
  };

  const unionMergeById = (
    cloudList: unknown,
    localList: Array<Record<string, any>> | undefined,
    mergeMatched: (cloudItem: Record<string, unknown>, localItem: Record<string, any>) => Record<string, any>,
    onAddedFromCloud?: () => void,
  ): Array<Record<string, any>> => {
    const locals = Array.isArray(localList) ? localList : [];
    const clouds = Array.isArray(cloudList)
      ? cloudList.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
      : [];
    if (clouds.length === 0) {
      if (locals.length > 0) localHasExtras = true;
      return locals;
    }
    const localMap = buildLookupById<Record<string, any>>(locals);
    const seenSafeIds = new Set<string>();
    const merged: Array<Record<string, any>> = [];

    for (const cloudItem of clouds) {
      const cId = typeof cloudItem.id === "string" ? cloudItem.id : "";
      const safeId = cId ? toSafeFirestoreId(cId) : "";
      if (safeId) seenSafeIds.add(safeId);
      const localMatch = lookupById(localMap, cId);
      if (localMatch) {
        merged.push(mergeMatched(cloudItem, localMatch));
      } else {
        if (onAddedFromCloud) onAddedFromCloud();
        else restoredEntitiesCount += 1;
        // Count any restored cloud URLs embedded in newly added entity
        const urlsFound = collectUrlsCountInObject(cloudItem);
        restoredMediaCount += urlsFound;
        merged.push(cloudItem as Record<string, any>);
      }
    }

    for (const localItem of locals) {
      const lId = typeof localItem?.id === "string" ? localItem.id : "";
      const safeId = lId ? toSafeFirestoreId(lId) : "";
      if (!safeId || !seenSafeIds.has(safeId)) {
        localHasExtras = true;
        merged.push(localItem);
      }
    }
    return merged;
  };

  const mergedCharacters = unionMergeById(
    bible?.characters,
    localProject.characters,
    (c, local) => ({
      ...c,
      ...local,
      canonicalName: (typeof local.canonicalName === "string" && local.canonicalName.trim())
        ? local.canonicalName
        : (c.canonicalName || local.canonicalName),
      portraitUrl: resolveSlot(c.portraitUrl, local.portraitUrl),
      expressionsSheetUrl: resolveSlot(c.expressionsSheetUrl, local.expressionsSheetUrl),
    }),
  );

  const mergedOutfits = unionMergeById(
    bible?.outfits,
    localProject.outfits,
    (o, local) => ({ ...o, ...local }),
  );

  const mergedEnvironments = unionMergeById(
    bible?.environments,
    localProject.environments,
    (env, local) => {
      const cloudAngles =
        env.referenceAngles && typeof env.referenceAngles === "object"
          ? (env.referenceAngles as Record<string, unknown>)
          : undefined;
      const localAngles =
        local.referenceAngles && typeof local.referenceAngles === "object"
          ? (local.referenceAngles as Record<string, unknown>)
          : undefined;
      const mergedAngles =
        cloudAngles || localAngles
          ? {
              ...(cloudAngles || {}),
              ...(localAngles || {}),
              establishing: resolveSlot(cloudAngles?.establishing, localAngles?.establishing),
              reverse: resolveSlot(cloudAngles?.reverse, localAngles?.reverse),
              depth: resolveSlot(cloudAngles?.depth, localAngles?.depth),
            }
          : undefined;
      const mergedSubs = unionMergeById(
        env.subLandmarks,
        Array.isArray(local.subLandmarks) ? local.subLandmarks : undefined,
        (sl, localSl) => ({
          ...sl,
          ...localSl,
          englishDesc: localSl.englishDesc || sl.englishDesc,
          referenceUrl: resolveSlot(sl.referenceUrl, localSl.referenceUrl),
        }),
      );
      return {
        ...env,
        ...local,
        referenceUrl: resolveSlot(env.referenceUrl, local.referenceUrl),
        ...(mergedAngles ? { referenceAngles: mergedAngles } : {}),
        ...(mergedSubs.length > 0 || Array.isArray(local.subLandmarks)
          ? { subLandmarks: mergedSubs }
          : {}),
      };
    },
  );

  const mergedProps = unionMergeById(
    bible?.propCards,
    localProject.propCards,
    (pr, local) => ({
      ...pr,
      ...local,
      heroImageUrl: resolveSlot(pr.heroImageUrl, local.heroImageUrl),
    }),
  );

  const localChapters: Array<Record<string, any>> = Array.isArray(localProject.chapters)
    ? localProject.chapters
    : [];
  const mergedChapters = unionMergeById(
    chapters,
    localChapters,
    (cc, localCh) => {
      const mergedPanels = unionMergeById(
        cc.panels,
        Array.isArray(localCh.panels) ? localCh.panels : [],
        (panel, localPanel) => {
          const cloudBubbles = Array.isArray(panel.bubbles) ? (panel.bubbles as Array<Record<string, any>>) : [];
          const localBubbles = Array.isArray(localPanel.bubbles) ? (localPanel.bubbles as Array<Record<string, any>>) : [];
          let nextBubbles = localBubbles;
          if (localBubbles.length === 0 && cloudBubbles.length > 0) {
            nextBubbles = cloudBubbles;
            restoredEntitiesCount += 1;
          } else if (localBubbles.length > 0 && cloudBubbles.length > 0) {
            const cBubbleMap = buildLookupById<Record<string, any>>(cloudBubbles);
            nextBubbles = localBubbles.map((lb) => {
              const cb = lookupById(cBubbleMap, lb?.id);
              if (!cb) return lb;
              return {
                ...lb,
                text: lb?.text || cb.text || "",
                textEn: lb?.textEn || cb.textEn || "",
              };
            });
          }
          return {
            ...panel,
            ...localPanel,
            imageUrl: resolveSlot(panel.imageUrl, localPanel.imageUrl),
            bubbles: nextBubbles,
          };
        },
      );

      const localRevs: Array<Record<string, any>> = Array.isArray(localCh.revisions) ? localCh.revisions : [];
      const currentActiveRev = localRevs.find((r) => r.id === localCh.activeRevisionId);
      const localDraftText = typeof currentActiveRev?.text === "string" ? currentActiveRev.text : "";
      const cloudDraft = typeof cc.draftProse === "string" ? cc.draftProse : "";
      let nextRevisions = localRevs;
      let nextActiveRevId = localCh.activeRevisionId ?? null;
      if (cloudDraft.trim() && !localDraftText.trim()) {
        const revId = `rev-cloud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const maxNum = localRevs.reduce((m, r) => Math.max(m, Number(r.revisionNumber) || 0), 0);
        nextRevisions = [
          ...localRevs,
          {
            id: revId,
            revisionNumber: maxNum + 1,
            text: cloudDraft,
            recapAfter: "",
            createdAt: nowIso,
            updatedAt: nowIso,
            sourceLabel: "استرجاع تلقائي من السحابة",
            providerRunId: null,
            approvalStatus: "draft",
            note: "تمت استعادة المسودة تلقائيًا من السحابة.",
          },
        ];
        nextActiveRevId = revId;
        restoredEntitiesCount += 1;
      }

      return {
        ...localCh,
        coverImageUrl: resolveSlot(cc.coverImageUrl, localCh.coverImageUrl),
        revisions: nextRevisions,
        activeRevisionId: nextActiveRevId,
        panels: mergedPanels,
      };
    },
    () => {
      restoredChaptersCount += 1;
    },
  )
    .map((ch) => {
      // Cloud chapter that wasn't present locally yet: normalize into full StudioChapter shape
      if (Array.isArray(ch.revisions)) return ch;
      const cloudDraft = typeof ch.draftProse === "string" ? ch.draftProse : "";
      const revId = cloudDraft.trim()
        ? `rev-cloud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        : null;
      return {
        id: ch.id,
        number: typeof ch.number === "number" ? ch.number : 1,
        title: ch.title || `الفصل ${ch.number ?? 1}`,
        arcName: typeof ch.arcName === "string" ? ch.arcName : "",
        status: (ch.status || "planning") as any,
        ...(ch.standardSize ? { standardSize: ch.standardSize } : {}),
        coverImageUrl: cleanRemoteOrLocalUrl(ch.coverImageUrl),
        plan:
          ch.plan && typeof ch.plan === "object" && Object.keys(ch.plan).length > 0
            ? ch.plan
            : { summary: "", objective: "", beats: [], cast: [], locations: [], cliffhanger: "" },
        revisions: revId
          ? [
              {
                id: revId,
                revisionNumber: 1,
                text: cloudDraft,
                recapAfter: "",
                createdAt: nowIso,
                updatedAt: nowIso,
                sourceLabel: "استرجاع تلقائي من السحابة",
                providerRunId: null,
                approvalStatus: "draft",
                note: "تم استرجاع الفصل تلقائيًا من السحابة.",
              },
            ]
          : [],
        activeRevisionId: revId,
        panels: Array.isArray(ch.panels) ? ch.panels : [],
        latestSnapshot: null,
        continuityIssues: [],
        editedAfterCanon: false,
      };
    })
    .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));

  const nextSeriesCoverUrl = resolveSlot(root.seriesCoverUrl, localProject.seriesCoverUrl);

  const candidate: TProject = {
    ...localProject,
    title: (typeof localProject.title === "string" && localProject.title.trim())
      ? localProject.title
      : (root.title || localProject.title),
    format: (typeof localProject.format === "string" && localProject.format.trim())
      ? localProject.format
      : (root.genre || localProject.format),
    seriesCoverUrl: nextSeriesCoverUrl,
    styleProfile:
      bible?.styleProfile && Object.keys(bible.styleProfile).length > 0 && !localProject.styleProfile?.palette
        ? { ...bible.styleProfile, ...(localProject.styleProfile || {}) }
        : localProject.styleProfile,
    characters: mergedCharacters,
    outfits: mergedOutfits,
    environments: mergedEnvironments,
    propCards: mergedProps,
    chapters: mergedChapters,
  };

  const beforeFp = computeCloudSyncFingerprint(localProject);
  const afterFp = computeCloudSyncFingerprint(candidate);
  const changed = beforeFp !== afterFp;
  const finalProject: TProject = changed ? { ...candidate, updatedAt: nowIso } : localProject;
  const hasLocalMedia = collectLocalMediaUrlsFromProject(finalProject).length > 0;

  return {
    project: finalProject,
    changed,
    restoredMediaCount,
    restoredEntitiesCount,
    restoredChaptersCount,
    needsCloudPush: hasLocalMedia || localHasExtras,
  };
}

function collectUrlsCountInObject(item: Record<string, unknown>): number {
  let count = 0;
  if (cleanRemoteOrLocalUrl(item.portraitUrl)) count += 1;
  if (cleanRemoteOrLocalUrl(item.expressionsSheetUrl)) count += 1;
  if (cleanRemoteOrLocalUrl(item.referenceUrl)) count += 1;
  if (cleanRemoteOrLocalUrl(item.heroImageUrl)) count += 1;
  if (cleanRemoteOrLocalUrl(item.coverImageUrl)) count += 1;
  if (cleanRemoteOrLocalUrl(item.imageUrl)) count += 1;
  if (item.referenceAngles && typeof item.referenceAngles === "object") {
    const a = item.referenceAngles as Record<string, unknown>;
    if (cleanRemoteOrLocalUrl(a.establishing)) count += 1;
    if (cleanRemoteOrLocalUrl(a.reverse)) count += 1;
    if (cleanRemoteOrLocalUrl(a.depth)) count += 1;
  }
  if (Array.isArray(item.subLandmarks)) {
    for (const sl of item.subLandmarks) {
      if (sl && typeof sl === "object" && cleanRemoteOrLocalUrl((sl as any).referenceUrl)) {
        count += 1;
      }
    }
  }
  if (Array.isArray(item.panels)) {
    for (const p of item.panels) {
      if (p && typeof p === "object" && cleanRemoteOrLocalUrl((p as any).imageUrl)) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Pure two-way merge for restoring a Firestore cloud backup into a StudioProject.
 * Never wipes existing local /api/media/...webp image URLs when the cloud doc
 * has empty/null URLs (since Firestore strips inline data URIs and stores metadata only).
 */
export function mergeRestoredCloudProject<TProject extends Record<string, any>>(
  localProject: TProject,
  payload: CloudProjectRestorePayload,
  nowIso: string = new Date().toISOString(),
): TProject {
  const { root, bible, chapters } = payload;

  const mergedCharacters = bible?.characters
    ? mergeListByIdPreservingUrls(
        bible.characters,
        localProject.characters,
        (c, local) => ({
          ...(local || {}),
          ...c,
          portraitUrl: preferNonEmptyUrl(c.portraitUrl, local?.portraitUrl),
          expressionsSheetUrl: preferNonEmptyUrl(c.expressionsSheetUrl, local?.expressionsSheetUrl),
        }),
      )
    : localProject.characters;

  const mergedOutfits = Array.isArray(bible?.outfits)
    ? mergeListByIdPreservingUrls(bible.outfits, localProject.outfits, (o, local) => ({
        ...(local || {}),
        ...o,
      }))
    : localProject.outfits;

  const mergedEnvironments = bible?.environments
    ? mergeListByIdPreservingUrls(
        bible.environments,
        localProject.environments,
        (env, local) => {
          const localAngles =
            local && typeof local.referenceAngles === "object" && local.referenceAngles
              ? (local.referenceAngles as Record<string, unknown>)
              : undefined;
          const cloudAngles =
            env.referenceAngles && typeof env.referenceAngles === "object"
              ? (env.referenceAngles as Record<string, unknown>)
              : undefined;
          const mergedAngles =
            cloudAngles || localAngles
              ? {
                  ...(localAngles || {}),
                  ...(cloudAngles || {}),
                  establishing: preferNonEmptyUrl(cloudAngles?.establishing, localAngles?.establishing),
                  reverse: preferNonEmptyUrl(cloudAngles?.reverse, localAngles?.reverse),
                  depth: preferNonEmptyUrl(cloudAngles?.depth, localAngles?.depth),
                }
              : undefined;

          const mergedSubLandmarks = Array.isArray(env.subLandmarks)
            ? mergeListByIdPreservingUrls(
                env.subLandmarks,
                Array.isArray(local?.subLandmarks) ? local.subLandmarks : undefined,
                (sl, localSl) => ({
                  ...(localSl || {}),
                  ...sl,
                  referenceUrl: preferNonEmptyUrl(sl.referenceUrl, localSl?.referenceUrl),
                }),
              )
            : local?.subLandmarks;

          return {
            ...(local || {}),
            ...env,
            referenceUrl: preferNonEmptyUrl(env.referenceUrl, local?.referenceUrl),
            ...(mergedAngles ? { referenceAngles: mergedAngles } : {}),
            ...(mergedSubLandmarks !== undefined ? { subLandmarks: mergedSubLandmarks } : {}),
          };
        },
      )
    : localProject.environments;

  const mergedProps = bible?.propCards
    ? mergeListByIdPreservingUrls(
        bible.propCards,
        localProject.propCards,
        (prop, local) => ({
          ...(local || {}),
          ...prop,
          heroImageUrl: preferNonEmptyUrl(prop.heroImageUrl, (local as any)?.heroImageUrl),
        }),
      )
    : localProject.propCards;

  const localChapters: Array<Record<string, any>> = Array.isArray(localProject.chapters)
    ? localProject.chapters
    : [];
  const localChapterById = new Map<string, Record<string, any>>();
  for (const lc of localChapters) {
    if (lc?.id) {
      localChapterById.set(lc.id, lc);
      localChapterById.set(toSafeFirestoreId(lc.id), lc);
    }
  }

  const restoredChapters =
    chapters.length > 0
      ? [...chapters]
          .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0))
          .map((cc) => {
            const localCh =
              localChapterById.get(cc.id) || localChapterById.get(toSafeFirestoreId(cc.id));

            const mergedPanels = mergeListByIdPreservingUrls(
              cc.panels,
              Array.isArray(localCh?.panels) ? localCh.panels : [],
              (panel, localPanel) => ({
                ...(localPanel || {}),
                ...panel,
                imageUrl: preferNonEmptyUrl(panel.imageUrl, (localPanel as any)?.imageUrl),
              }),
            );

            const localRevs: Array<Record<string, any>> = Array.isArray(localCh?.revisions)
              ? localCh.revisions
              : [];
            let nextRevisions = localRevs;
            let nextActiveRevId: string | null = localCh?.activeRevisionId ?? null;
            const cloudDraft = typeof cc.draftProse === "string" ? cc.draftProse : "";
            const currentActiveRev = localRevs.find((r) => r.id === nextActiveRevId);
            const localDraftText = typeof currentActiveRev?.text === "string" ? currentActiveRev.text : "";
            if (cloudDraft.trim() && cloudDraft !== localDraftText) {
              const revId = `rev-cloud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
              const maxNum = localRevs.reduce(
                (m, r) => Math.max(m, Number(r.revisionNumber) || 0),
                0,
              );
              const keepLocalActive = Boolean(localDraftText.trim());
              nextRevisions = [
                ...localRevs,
                {
                  id: revId,
                  revisionNumber: maxNum + 1,
                  text: cloudDraft,
                  recapAfter: "",
                  createdAt: nowIso,
                  updatedAt: nowIso,
                  sourceLabel: keepLocalActive ? "استرجاع من السحابة (نسخة مقارنة)" : "استرجاع من السحابة",
                  providerRunId: null,
                  approvalStatus: "draft",
                  note: keepLocalActive
                    ? "تم حفظ المسودة السحابية كنسخة إضافية مع إبقاء مسودتك المحلية النشطة دون مساس."
                    : "تم استرجاع المسودة من النسخة السحابية.",
                },
              ];
              if (!keepLocalActive) {
                nextActiveRevId = revId;
              }
            }

            return {
              ...(localCh || {}),
              id: localCh?.id || cc.id,
              number: typeof cc.number === "number" ? cc.number : (localCh?.number ?? 1),
              title: cc.title || localCh?.title || `الفصل ${cc.number ?? 1}`,
              arcName: typeof cc.arcName === "string" ? cc.arcName : (localCh?.arcName || ""),
              status: (cc.status || localCh?.status || "planning") as any,
              ...(cc.standardSize ? { standardSize: cc.standardSize } : {}),
              coverImageUrl: preferNonEmptyUrl(cc.coverImageUrl, localCh?.coverImageUrl),
              plan:
                cc.plan && typeof cc.plan === "object" && Object.keys(cc.plan).length > 0
                  ? { ...(localCh?.plan || {}), ...cc.plan }
                  : localCh?.plan || {
                      summary: "",
                      objective: "",
                      beats: [],
                      cast: [],
                      locations: [],
                      cliffhanger: "",
                    },
              revisions: nextRevisions,
              activeRevisionId: nextActiveRevId,
              panels: mergedPanels,
              latestSnapshot: localCh?.latestSnapshot ?? null,
              continuityIssues: Array.isArray(localCh?.continuityIssues) ? localCh.continuityIssues : [],
              editedAfterCanon: Boolean(localCh?.editedAfterCanon),
            };
          })
          .concat(
            localChapters.filter((lc) => {
              const safeId = lc?.id ? toSafeFirestoreId(lc.id) : "";
              return !safeId || !chapters.some((cc) => toSafeFirestoreId(cc.id) === safeId);
            }) as any[],
          )
          .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0))
      : localChapters;

  const nextStyleProfile =
    bible?.styleProfile && Object.keys(bible.styleProfile).length > 0
      ? { ...(localProject.styleProfile || {}), ...bible.styleProfile }
      : localProject.styleProfile;

  const nextGuardrails =
    bible?.contentGuardrails && Object.keys(bible.contentGuardrails).length > 0
      ? { ...(localProject.contentGuardrails || {}), ...bible.contentGuardrails }
      : localProject.contentGuardrails;

  return {
    ...localProject,
    title: root.title || localProject.title,
    format: typeof root.genre === "string" && root.genre.trim() ? root.genre : localProject.format,
    synopsis: {
      ...(localProject.synopsis || {}),
      ...(typeof root.summary === "string" && root.summary.trim() ? { logline: root.summary } : {}),
    },
    seriesCoverUrl: preferNonEmptyUrl(root.seriesCoverUrl, localProject.seriesCoverUrl),
    selectedTextProviderId: root.selectedTextProviderId || localProject.selectedTextProviderId,
    selectedImageProviderId: root.selectedImageProviderId || localProject.selectedImageProviderId,
    selectedImageModel: root.selectedImageModel || localProject.selectedImageModel,
    styleProfile: nextStyleProfile,
    ...(nextGuardrails ? { contentGuardrails: nextGuardrails } : {}),
    characters: mergedCharacters,
    outfits: mergedOutfits,
    environments: mergedEnvironments,
    propCards: mergedProps,
    ...(Array.isArray(bible?.storyArcs) ? { seasonArcs: bible.storyArcs } : {}),
    ...(Array.isArray(bible?.worldFacts) ? { worldFacts: bible.worldFacts } : {}),
    chapters: restoredChapters,
    updatedAt: nowIso,
  };
}

const LOCAL_MEDIA_URL_RE = /^\/api\/media\/[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i;

function isLocalMediaUrl(raw: unknown): raw is string {
  return typeof raw === "string" && LOCAL_MEDIA_URL_RE.test(raw.trim());
}

function mapUrlIfPresent(
  raw: unknown,
  visitor: (url: string) => string,
): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  return visitor(trimmed);
}

/**
 * Traverses every image slot across a StudioProject (covers, characters, expressions,
 * environments + angles + sub-landmarks, props, VFX, poses, and chapter panels) and
 * returns all unique local /api/media/* URLs ready for cloud upload.
 */
export function collectLocalMediaUrlsFromProject(project: Record<string, any>): string[] {
  const urls = new Set<string>();
  rewriteProjectMediaUrls(project, (url) => {
    if (isLocalMediaUrl(url)) urls.add(url);
    return url;
  });
  return Array.from(urls);
}

/**
 * Rewrites image URLs across every image-bearing slot in a StudioProject using `urlMap`
 * (or a mapper callback). Returns `{ project, replacedCount }`.
 */
export function rewriteProjectMediaUrls<TProject extends Record<string, any>>(
  project: TProject,
  urlMapOrFn: Record<string, string> | ((url: string) => string),
): { project: TProject; replacedCount: number } {
  const resolveUrl =
    typeof urlMapOrFn === "function"
      ? urlMapOrFn
      : (url: string) => (typeof urlMapOrFn[url] === "string" && urlMapOrFn[url] ? urlMapOrFn[url] : url);

  let replacedCount = 0;
  const visit = (raw: unknown): unknown => {
    const mapped = mapUrlIfPresent(raw, resolveUrl);
    if (typeof raw === "string" && typeof mapped === "string" && mapped !== raw.trim()) {
      replacedCount += 1;
    }
    return mapped;
  };

  const mapPoseAsset = (pa: Record<string, any>) => ({
    ...pa,
    ...(pa.sheetUrl !== undefined ? { sheetUrl: visit(pa.sheetUrl) } : {}),
    ...(Array.isArray(pa.poses)
      ? {
          poses: pa.poses.map((pose: Record<string, any>) =>
            pose && typeof pose === "object"
              ? { ...pose, ...(pose.imageUrl !== undefined ? { imageUrl: visit(pose.imageUrl) } : {}) }
              : pose,
          ),
        }
      : {}),
  });

  const next: Record<string, any> = {
    ...project,
    ...(project.seriesCoverUrl !== undefined ? { seriesCoverUrl: visit(project.seriesCoverUrl) } : {}),
    ...(project.artStyleReferenceUrl !== undefined
      ? { artStyleReferenceUrl: visit(project.artStyleReferenceUrl) }
      : {}),
    ...(Array.isArray(project.characters)
      ? {
          characters: project.characters.map((c: Record<string, any>) =>
            c && typeof c === "object"
              ? {
                  ...c,
                  ...(c.portraitUrl !== undefined ? { portraitUrl: visit(c.portraitUrl) } : {}),
                  ...(c.expressionsSheetUrl !== undefined
                    ? { expressionsSheetUrl: visit(c.expressionsSheetUrl) }
                    : {}),
                }
              : c,
          ),
        }
      : {}),
    ...(Array.isArray(project.environments)
      ? {
          environments: project.environments.map((env: Record<string, any>) => {
            if (!env || typeof env !== "object") return env;
            const angles =
              env.referenceAngles && typeof env.referenceAngles === "object"
                ? {
                    ...env.referenceAngles,
                    ...(env.referenceAngles.establishing !== undefined
                      ? { establishing: visit(env.referenceAngles.establishing) }
                      : {}),
                    ...(env.referenceAngles.reverse !== undefined
                      ? { reverse: visit(env.referenceAngles.reverse) }
                      : {}),
                    ...(env.referenceAngles.depth !== undefined
                      ? { depth: visit(env.referenceAngles.depth) }
                      : {}),
                  }
                : env.referenceAngles;
            const subLandmarks = Array.isArray(env.subLandmarks)
              ? env.subLandmarks.map((sl: Record<string, any>) =>
                  sl && typeof sl === "object"
                    ? { ...sl, ...(sl.referenceUrl !== undefined ? { referenceUrl: visit(sl.referenceUrl) } : {}) }
                    : sl,
                )
              : env.subLandmarks;
            return {
              ...env,
              ...(env.referenceUrl !== undefined ? { referenceUrl: visit(env.referenceUrl) } : {}),
              ...(angles !== undefined ? { referenceAngles: angles } : {}),
              ...(subLandmarks !== undefined ? { subLandmarks } : {}),
            };
          }),
        }
      : {}),
    ...(Array.isArray(project.propCards)
      ? {
          propCards: project.propCards.map((pr: Record<string, any>) =>
            pr && typeof pr === "object"
              ? { ...pr, ...(pr.heroImageUrl !== undefined ? { heroImageUrl: visit(pr.heroImageUrl) } : {}) }
              : pr,
          ),
        }
      : {}),
    ...(Array.isArray(project.vfxLibrary)
      ? {
          vfxLibrary: project.vfxLibrary.map((vx: Record<string, any>) =>
            vx && typeof vx === "object"
              ? { ...vx, ...(vx.imageUrl !== undefined ? { imageUrl: visit(vx.imageUrl) } : {}) }
              : vx,
          ),
        }
      : {}),
    ...(Array.isArray(project.poseAssets)
      ? { poseAssets: project.poseAssets.map((pa: Record<string, any>) => (pa && typeof pa === "object" ? mapPoseAsset(pa) : pa)) }
      : {}),
    ...(Array.isArray(project.chapters)
      ? {
          chapters: project.chapters.map((ch: Record<string, any>) =>
            ch && typeof ch === "object"
              ? {
                  ...ch,
                  ...(ch.coverImageUrl !== undefined ? { coverImageUrl: visit(ch.coverImageUrl) } : {}),
                  ...(Array.isArray(ch.panels)
                    ? {
                        panels: ch.panels.map((pan: Record<string, any>) =>
                          pan && typeof pan === "object"
                            ? { ...pan, ...(pan.imageUrl !== undefined ? { imageUrl: visit(pan.imageUrl) } : {}) }
                            : pan,
                        ),
                      }
                    : {}),
                  ...(Array.isArray(ch.poseAssets)
                    ? {
                        poseAssets: ch.poseAssets.map((pa: Record<string, any>) =>
                          pa && typeof pa === "object" ? mapPoseAsset(pa) : pa,
                        ),
                      }
                    : {}),
                }
              : ch,
          ),
        }
      : {}),
  };

  return { project: next as TProject, replacedCount };
}
