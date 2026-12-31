const DATA_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
export const MEDIA_URL_RE = /^\/api\/media\/([a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif))$/i;

export type SaveMediaBufferFn = (buffer: Buffer, mimeType: string) => string;

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function extractMediaFilename(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  const m = trimmed.match(MEDIA_URL_RE);
  return m ? m[1] : null;
}

function externalizeSingleUrl(
  raw: unknown,
  saveBuffer: SaveMediaBufferFn,
  minInlineLength = 4096,
): { value: unknown; changed: boolean } {
  if (typeof raw !== "string") return { value: raw, changed: false };
  const trimmed = raw.trim();
  const match = trimmed.match(DATA_IMAGE_RE);
  if (!match || trimmed.length < minInlineLength) {
    return { value: raw, changed: false };
  }
  try {
    const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (buf.byteLength === 0) return { value: raw, changed: false };
    return { value: saveBuffer(buf, mimeType), changed: true };
  } catch {
    return { value: raw, changed: false };
  }
}

/**
 * Walks every image-bearing field across projects (including environment referenceAngles,
 * subLandmarks, propCards, poseAssets, and vfxLibrary) and externalizes substantial inline
 * base64 data URLs to disk via saveBuffer.
 */
export function externalizeAllProjectMedia(
  projects: unknown[],
  saveBuffer: SaveMediaBufferFn,
  minInlineLength = 4096,
): { projects: unknown[]; changed: boolean; externalizedCount: number } {
  let changed = false;
  let externalizedCount = 0;

  const visitUrl = (raw: unknown): unknown => {
    const res = externalizeSingleUrl(raw, saveBuffer, minInlineLength);
    if (res.changed) {
      changed = true;
      externalizedCount += 1;
    }
    return res.value;
  };

  const out = projects.map((rawProj) => {
    const src = asRecord(rawProj);
    if (!src) return rawProj;
    const p: Record<string, unknown> = { ...src };

    p.seriesCoverUrl = visitUrl(p.seriesCoverUrl);

    if (Array.isArray(p.characters)) {
      p.characters = p.characters.map((rawChar) => {
        const c = asRecord(rawChar);
        if (!c) return rawChar;
        return { ...c, portraitUrl: visitUrl(c.portraitUrl) };
      });
    }

    if (Array.isArray(p.environments)) {
      p.environments = p.environments.map((rawEnv) => {
        const e = asRecord(rawEnv);
        if (!e) return rawEnv;
        const nextEnv: Record<string, unknown> = {
          ...e,
          referenceUrl: visitUrl(e.referenceUrl),
        };
        const angles = asRecord(e.referenceAngles);
        if (angles) {
          nextEnv.referenceAngles = {
            ...angles,
            establishing: visitUrl(angles.establishing),
            reverse: visitUrl(angles.reverse),
            depth: visitUrl(angles.depth),
          };
        }
        if (Array.isArray(e.subLandmarks)) {
          nextEnv.subLandmarks = e.subLandmarks.map((rawSl) => {
            const sl = asRecord(rawSl);
            if (!sl) return rawSl;
            return { ...sl, referenceUrl: visitUrl(sl.referenceUrl) };
          });
        }
        return nextEnv;
      });
    }

    if (Array.isArray(p.propCards)) {
      p.propCards = p.propCards.map((rawProp) => {
        const pr = asRecord(rawProp);
        if (!pr) return rawProp;
        return { ...pr, heroImageUrl: visitUrl(pr.heroImageUrl) };
      });
    }

    if (Array.isArray(p.vfxLibrary)) {
      p.vfxLibrary = p.vfxLibrary.map((rawVfx) => {
        const vx = asRecord(rawVfx);
        if (!vx) return rawVfx;
        return { ...vx, imageUrl: visitUrl(vx.imageUrl) };
      });
    }

    if (Array.isArray(p.chapters)) {
      p.chapters = p.chapters.map((rawCh) => {
        const ch = asRecord(rawCh);
        if (!ch) return rawCh;
        const nextCh: Record<string, unknown> = {
          ...ch,
          coverImageUrl: visitUrl(ch.coverImageUrl),
        };
        if (Array.isArray(ch.panels)) {
          nextCh.panels = ch.panels.map((rawPan) => {
            const pan = asRecord(rawPan);
            if (!pan) return rawPan;
            return { ...pan, imageUrl: visitUrl(pan.imageUrl) };
          });
        }
        if (Array.isArray(ch.poseAssets)) {
          nextCh.poseAssets = ch.poseAssets.map((rawPa) => {
            const pa = asRecord(rawPa);
            if (!pa) return rawPa;
            const nextPa: Record<string, unknown> = {
              ...pa,
              sheetUrl: visitUrl(pa.sheetUrl),
            };
            if (Array.isArray(pa.poses)) {
              nextPa.poses = pa.poses.map((rawPose) => {
                const pose = asRecord(rawPose);
                if (!pose) return rawPose;
                return { ...pose, imageUrl: visitUrl(pose.imageUrl) };
              });
            }
            return nextPa;
          });
        }
        return nextCh;
      });
    }

    if (Array.isArray(p.knowledgeLibrary)) {
      p.knowledgeLibrary = p.knowledgeLibrary.map((rawWork) => {
        const w = asRecord(rawWork);
        if (!w) return rawWork;
        return { ...w, imageDataUrl: visitUrl(w.imageDataUrl) };
      });
    }

    return p;
  });

  return { projects: out, changed, externalizedCount };
}

/**
 * Collects every valid /api/media/<hash>.<ext> URL referenced anywhere in a project list.
 */
export function collectMediaUrlsFromProjects(projects: unknown[]): Set<string> {
  const urls = new Set<string>();
  const addIfMedia = (val: unknown) => {
    const filename = extractMediaFilename(val);
    if (filename) urls.add(`/api/media/${filename}`);
  };

  for (const rawProj of projects) {
    const p = asRecord(rawProj);
    if (!p) continue;
    addIfMedia(p.seriesCoverUrl);
    if (Array.isArray(p.characters)) {
      for (const rawChar of p.characters) addIfMedia(asRecord(rawChar)?.portraitUrl);
    }
    if (Array.isArray(p.environments)) {
      for (const rawEnv of p.environments) {
        const e = asRecord(rawEnv);
        if (!e) continue;
        addIfMedia(e.referenceUrl);
        const angles = asRecord(e.referenceAngles);
        if (angles) {
          addIfMedia(angles.establishing);
          addIfMedia(angles.reverse);
          addIfMedia(angles.depth);
        }
        if (Array.isArray(e.subLandmarks)) {
          for (const rawSl of e.subLandmarks) addIfMedia(asRecord(rawSl)?.referenceUrl);
        }
      }
    }
    if (Array.isArray(p.propCards)) {
      for (const rawProp of p.propCards) addIfMedia(asRecord(rawProp)?.heroImageUrl);
    }
    if (Array.isArray(p.vfxLibrary)) {
      for (const rawVfx of p.vfxLibrary) addIfMedia(asRecord(rawVfx)?.imageUrl);
    }
    if (Array.isArray(p.chapters)) {
      for (const rawCh of p.chapters) {
        const ch = asRecord(rawCh);
        if (!ch) continue;
        addIfMedia(ch.coverImageUrl);
        if (Array.isArray(ch.panels)) {
          for (const rawPan of ch.panels) addIfMedia(asRecord(rawPan)?.imageUrl);
        }
        if (Array.isArray(ch.poseAssets)) {
          for (const rawPa of ch.poseAssets) {
            const pa = asRecord(rawPa);
            if (!pa) continue;
            addIfMedia(pa.sheetUrl);
            if (Array.isArray(pa.poses)) {
              for (const rawPose of pa.poses) addIfMedia(asRecord(rawPose)?.imageUrl);
            }
          }
        }
      }
    }
    if (Array.isArray(p.knowledgeLibrary)) {
      for (const rawWork of p.knowledgeLibrary) addIfMedia(asRecord(rawWork)?.imageDataUrl);
    }
  }
  return urls;
}

/**
 * Replaces missing /api/media/<hash>.<ext> references with null so broken <img> elements
 * revert cleanly to regenerable pending slots.
 */
export function repairMissingMediaRefs(
  projects: unknown[],
  mediaExists: (filename: string) => boolean,
): { projects: unknown[]; changed: boolean; repairedCount: number; missingUrls: string[] } {
  let changed = false;
  let repairedCount = 0;
  const missingSet = new Set<string>();

  const checkUrl = (val: unknown): { value: unknown; cleared: boolean } => {
    const filename = extractMediaFilename(val);
    if (!filename) return { value: val, cleared: false };
    if (mediaExists(filename)) return { value: val, cleared: false };
    missingSet.add(`/api/media/${filename}`);
    changed = true;
    repairedCount += 1;
    return { value: null, cleared: true };
  };

  const out = projects.map((rawProj) => {
    const src = asRecord(rawProj);
    if (!src) return rawProj;
    const p: Record<string, unknown> = { ...src };

    const sc = checkUrl(p.seriesCoverUrl);
    if (sc.cleared) p.seriesCoverUrl = null;

    if (Array.isArray(p.characters)) {
      p.characters = p.characters.map((rawChar) => {
        const c = asRecord(rawChar);
        if (!c) return rawChar;
        const r = checkUrl(c.portraitUrl);
        if (!r.cleared) return rawChar;
        return { ...c, portraitUrl: null, referenceApproved: false };
      });
    }

    if (Array.isArray(p.environments)) {
      p.environments = p.environments.map((rawEnv) => {
        const e = asRecord(rawEnv);
        if (!e) return rawEnv;
        let touched = false;
        const nextEnv: Record<string, unknown> = { ...e };
        const ref = checkUrl(e.referenceUrl);
        if (ref.cleared) {
          nextEnv.referenceUrl = null;
          touched = true;
        }
        const angles = asRecord(e.referenceAngles);
        if (angles) {
          const est = checkUrl(angles.establishing);
          const rev = checkUrl(angles.reverse);
          const dep = checkUrl(angles.depth);
          if (est.cleared || rev.cleared || dep.cleared) {
            nextEnv.referenceAngles = {
              ...angles,
              establishing: est.cleared ? null : angles.establishing,
              reverse: rev.cleared ? null : angles.reverse,
              depth: dep.cleared ? null : angles.depth,
            };
            touched = true;
          }
        }
        if (Array.isArray(e.subLandmarks)) {
          nextEnv.subLandmarks = e.subLandmarks.map((rawSl) => {
            const sl = asRecord(rawSl);
            if (!sl) return rawSl;
            const r = checkUrl(sl.referenceUrl);
            if (!r.cleared) return rawSl;
            touched = true;
            return { ...sl, referenceUrl: null, locked: false };
          });
        }
        return touched ? nextEnv : rawEnv;
      });
    }

    if (Array.isArray(p.propCards)) {
      p.propCards = p.propCards.map((rawProp) => {
        const pr = asRecord(rawProp);
        if (!pr) return rawProp;
        const r = checkUrl(pr.heroImageUrl);
        if (!r.cleared) return rawProp;
        return { ...pr, heroImageUrl: null };
      });
    }

    if (Array.isArray(p.vfxLibrary)) {
      p.vfxLibrary = p.vfxLibrary.map((rawVfx) => {
        const vx = asRecord(rawVfx);
        if (!vx) return rawVfx;
        const r = checkUrl(vx.imageUrl);
        if (!r.cleared) return rawVfx;
        return { ...vx, imageUrl: "" };
      });
    }

    if (Array.isArray(p.chapters)) {
      p.chapters = p.chapters.map((rawCh) => {
        const ch = asRecord(rawCh);
        if (!ch) return rawCh;
        let chTouched = false;
        const nextCh: Record<string, unknown> = { ...ch };
        const cov = checkUrl(ch.coverImageUrl);
        if (cov.cleared) {
          nextCh.coverImageUrl = null;
          chTouched = true;
        }
        if (Array.isArray(ch.panels)) {
          nextCh.panels = ch.panels.map((rawPan) => {
            const pan = asRecord(rawPan);
            if (!pan) return rawPan;
            const r = checkUrl(pan.imageUrl);
            if (!r.cleared) return rawPan;
            chTouched = true;
            return { ...pan, imageUrl: null, approvalStatus: "pending" };
          });
        }
        if (Array.isArray(ch.poseAssets)) {
          nextCh.poseAssets = ch.poseAssets.map((rawPa) => {
            const pa = asRecord(rawPa);
            if (!pa) return rawPa;
            let paTouched = false;
            const nextPa: Record<string, unknown> = { ...pa };
            const s = checkUrl(pa.sheetUrl);
            if (s.cleared) {
              nextPa.sheetUrl = null;
              paTouched = true;
            }
            if (Array.isArray(pa.poses)) {
              nextPa.poses = pa.poses.map((rawPose) => {
                const pose = asRecord(rawPose);
                if (!pose) return rawPose;
                const r = checkUrl(pose.imageUrl);
                if (!r.cleared) return rawPose;
                paTouched = true;
                return { ...pose, imageUrl: "", status: "broken" };
              });
            }
            if (paTouched) chTouched = true;
            return paTouched ? nextPa : rawPa;
          });
        }
        return chTouched ? nextCh : rawCh;
      });
    }

    if (Array.isArray(p.knowledgeLibrary)) {
      p.knowledgeLibrary = p.knowledgeLibrary.map((rawWork) => {
        const w = asRecord(rawWork);
        if (!w) return rawWork;
        const r = checkUrl(w.imageDataUrl);
        if (!r.cleared) return rawWork;
        return { ...w, imageDataUrl: undefined };
      });
    }

    return p;
  });

  return {
    projects: out,
    changed,
    repairedCount,
    missingUrls: Array.from(missingSet),
  };
}

/**
 * Returns orphan media filenames safe to delete: unreferenced by live projects AND rolling backups,
 * and older than the safety grace window.
 */
export function findOrphanMediaFiles(
  filesOnDisk: string[],
  protectedUrls: Set<string>,
  fileAgeMs: (filename: string) => number,
  minAgeMs = 10 * 60 * 1000,
): string[] {
  const safeProtected = new Set<string>();
  for (const url of protectedUrls) {
    const f = extractMediaFilename(url);
    if (f) safeProtected.add(f);
  }
  return filesOnDisk.filter((filename) => {
    if (!/^[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i.test(filename)) return false;
    if (safeProtected.has(filename)) return false;
    return fileAgeMs(filename) >= minAgeMs;
  });
}

export type MediaAssetKind =
  | "series-cover"
  | "character-portrait"
  | "character-expressions"
  | "environment-ref"
  | "environment-angle"
  | "sublandmark-ref"
  | "prop-card"
  | "vfx-asset"
  | "chapter-cover"
  | "panel-image"
  | "pose-sheet"
  | "pose-frame"
  | "knowledge-ref"
  | "bridge-output";

export interface MediaManifestEntry {
  /** Deterministic ID derived from the media filename hash (e.g. img_<hash>) */
  id: string;
  filename: string;
  url: string;
  projectId: string;
  kind: MediaAssetKind;
  entityId?: string;
  chapterId?: string;
  panelId?: string;
  label?: string;
  updatedAt: string;
}

export function buildMediaIdFromFilename(filename: string): string {
  const dot = filename.indexOf(".");
  const stem = (dot > 0 ? filename.slice(0, dot) : filename).toLowerCase();
  return `img_${stem}`;
}

/**
 * Extracts a lightweight, deterministic reverse index linking every /api/media/* file
 * to its project, kind, entity/character/environment/landmark, chapter, and panel.
 */
export function buildMediaManifestFromProjects(
  projects: unknown[],
  nowIso = new Date().toISOString(),
): MediaManifestEntry[] {
  const byKey = new Map<string, MediaManifestEntry>();

  const register = (
    rawUrl: unknown,
    meta: Omit<MediaManifestEntry, "id" | "filename" | "url" | "updatedAt">,
  ) => {
    const filename = extractMediaFilename(rawUrl);
    if (!filename) return;
    const url = `/api/media/${filename}`;
    const id = buildMediaIdFromFilename(filename);
    const key = `${filename}::${meta.projectId}::${meta.kind}::${meta.entityId || ""}::${meta.chapterId || ""}::${meta.panelId || ""}`;
    byKey.set(key, {
      id,
      filename,
      url,
      projectId: meta.projectId,
      kind: meta.kind,
      ...(meta.entityId ? { entityId: meta.entityId } : {}),
      ...(meta.chapterId ? { chapterId: meta.chapterId } : {}),
      ...(meta.panelId ? { panelId: meta.panelId } : {}),
      ...(meta.label ? { label: meta.label.slice(0, 120) } : {}),
      updatedAt: nowIso,
    });
  };

  for (const rawProj of projects) {
    const p = asRecord(rawProj);
    if (!p || typeof p.id !== "string" || !p.id) continue;
    const projectId = p.id;
    const projTitle = typeof p.title === "string" ? p.title : "";

    register(p.seriesCoverUrl, {
      projectId,
      kind: "series-cover",
      entityId: projectId,
      label: projTitle ? `غلاف: ${projTitle}` : "غلاف العمل",
    });

    if (Array.isArray(p.characters)) {
      for (const rawChar of p.characters) {
        const c = asRecord(rawChar);
        if (!c || typeof c.id !== "string") continue;
        register(c.portraitUrl, {
          projectId,
          kind: "character-portrait",
          entityId: c.id,
          label: typeof c.canonicalName === "string" ? c.canonicalName : undefined,
        });
        register(c.expressionsSheetUrl, {
          projectId,
          kind: "character-expressions",
          entityId: c.id,
          label:
            typeof c.canonicalName === "string"
              ? `تعابير: ${c.canonicalName}`
              : "ورقة تعابير الوجه",
        });
      }
    }

    if (Array.isArray(p.environments)) {
      for (const rawEnv of p.environments) {
        const e = asRecord(rawEnv);
        if (!e || typeof e.id !== "string") continue;
        const envName = typeof e.name === "string" ? e.name : "";
        register(e.referenceUrl, {
          projectId,
          kind: "environment-ref",
          entityId: e.id,
          label: envName || undefined,
        });
        const angles = asRecord(e.referenceAngles);
        if (angles) {
          for (const angleKey of ["establishing", "reverse", "depth"] as const) {
            register(angles[angleKey], {
              projectId,
              kind: "environment-angle",
              entityId: `${e.id}:${angleKey}`,
              label: envName ? `${envName} (${angleKey})` : angleKey,
            });
          }
        }
        if (Array.isArray(e.subLandmarks)) {
          for (const rawSl of e.subLandmarks) {
            const sl = asRecord(rawSl);
            if (!sl || typeof sl.id !== "string") continue;
            register(sl.referenceUrl, {
              projectId,
              kind: "sublandmark-ref",
              entityId: sl.id,
              label: typeof sl.name === "string" ? sl.name : undefined,
            });
          }
        }
      }
    }

    if (Array.isArray(p.propCards)) {
      for (const rawProp of p.propCards) {
        const pr = asRecord(rawProp);
        if (!pr || typeof pr.id !== "string") continue;
        register(pr.heroImageUrl, {
          projectId,
          kind: "prop-card",
          entityId: pr.id,
          label: typeof pr.name === "string" ? pr.name : undefined,
        });
      }
    }

    if (Array.isArray(p.vfxLibrary)) {
      for (const rawVfx of p.vfxLibrary) {
        const vx = asRecord(rawVfx);
        if (!vx || typeof vx.id !== "string") continue;
        register(vx.imageUrl, {
          projectId,
          kind: "vfx-asset",
          entityId: vx.id,
          label: typeof vx.label === "string" ? vx.label : undefined,
        });
      }
    }

    if (Array.isArray(p.chapters)) {
      for (const rawCh of p.chapters) {
        const ch = asRecord(rawCh);
        if (!ch || typeof ch.id !== "string") continue;
        const chId = ch.id;
        const chTitle = typeof ch.title === "string" ? ch.title : `فصل ${String(ch.number ?? "")}`;
        register(ch.coverImageUrl, {
          projectId,
          kind: "chapter-cover",
          chapterId: chId,
          entityId: chId,
          label: `غلاف ${chTitle}`,
        });
        if (Array.isArray(ch.panels)) {
          for (const rawPan of ch.panels) {
            const pan = asRecord(rawPan);
            if (!pan || typeof pan.id !== "string") continue;
            register(pan.imageUrl, {
              projectId,
              kind: "panel-image",
              chapterId: chId,
              panelId: pan.id,
              label: `لوحة ${String(pan.order ?? "")} — ${chTitle}`,
            });
          }
        }
        if (Array.isArray(ch.poseAssets)) {
          for (const rawPa of ch.poseAssets) {
            const pa = asRecord(rawPa);
            if (!pa || typeof pa.id !== "string") continue;
            register(pa.sheetUrl, {
              projectId,
              kind: "pose-sheet",
              chapterId: chId,
              entityId: pa.id,
              label: typeof pa.characterName === "string" ? pa.characterName : undefined,
            });
            if (Array.isArray(pa.poses)) {
              for (const rawPose of pa.poses) {
                const pose = asRecord(rawPose);
                if (!pose || typeof pose.id !== "string") continue;
                register(pose.imageUrl, {
                  projectId,
                  kind: "pose-frame",
                  chapterId: chId,
                  entityId: pose.id,
                  label: typeof pose.label === "string" ? pose.label : undefined,
                });
              }
            }
          }
        }
      }
    }

    if (Array.isArray(p.knowledgeLibrary)) {
      for (const rawWork of p.knowledgeLibrary) {
        const w = asRecord(rawWork);
        if (!w || typeof w.id !== "string") continue;
        register(w.imageDataUrl, {
          projectId,
          kind: "knowledge-ref",
          entityId: w.id,
          label: typeof w.title === "string" ? w.title : undefined,
        });
      }
    }
  }

  return Array.from(byKey.values());
}

export function mergeMediaManifestEntries(
  existing: MediaManifestEntry[],
  incoming: MediaManifestEntry[],
): MediaManifestEntry[] {
  const byKey = new Map<string, MediaManifestEntry>();
  const entryKey = (e: MediaManifestEntry) =>
    `${e.filename}::${e.projectId}::${e.kind}::${e.entityId || ""}::${e.chapterId || ""}::${e.panelId || ""}`;
  for (const e of existing) {
    if (e && e.filename && e.projectId) byKey.set(entryKey(e), e);
  }
  for (const e of incoming) {
    if (e && e.filename && e.projectId) byKey.set(entryKey(e), e);
  }
  return Array.from(byKey.values());
}

export function queryMediaManifestEntries(
  entries: MediaManifestEntry[],
  filters: {
    id?: string;
    projectId?: string;
    entityId?: string;
    chapterId?: string;
    panelId?: string;
    kind?: string;
  },
): MediaManifestEntry[] {
  return entries.filter((e) => {
    if (filters.id && e.id !== filters.id) return false;
    if (filters.projectId && e.projectId !== filters.projectId) return false;
    if (filters.entityId && e.entityId !== filters.entityId) return false;
    if (filters.chapterId && e.chapterId !== filters.chapterId) return false;
    if (filters.panelId && e.panelId !== filters.panelId) return false;
    if (filters.kind && e.kind !== filters.kind) return false;
    return true;
  });
}

