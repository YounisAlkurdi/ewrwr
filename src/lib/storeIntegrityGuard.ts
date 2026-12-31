import type { StudioProject } from "../types/studio";

export interface ProjectDataScore {
  chapters: number;
  revisions: number;
  panels: number;
  panelImages: number;
  charImages: number;
  envImages: number;
  subLandmarks: number;
  propCards: number;
  propImages: number;
  totalMediaUrls: number;
}

export interface DestructiveDowngradeCheck {
  isDestructive: boolean;
  reasons: string[];
  before: ProjectDataScore;
  after: ProjectDataScore;
}

export interface StoreSnapshotCandidate {
  source: string;
  revision: number;
  updatedAt?: string;
  projects: StudioProject[];
  deletedProjectIds?: string[];
}

function isNonEmptyMediaUrl(val: unknown): boolean {
  if (typeof val !== "string") return false;
  const t = val.trim();
  return t.length > 8 && (t.startsWith("https://") || t.startsWith("/api/media/") || t.startsWith("data:image/"));
}

/**
 * Counts concrete user assets (prose revisions, storyboard panels, and saved image URLs)
 * so both server guards and startup recovery can objectively detect accidental wipes.
 */
export function computeProjectDataScore(project: Partial<StudioProject> | null | undefined): ProjectDataScore {
  const score: ProjectDataScore = {
    chapters: 0,
    revisions: 0,
    panels: 0,
    panelImages: 0,
    charImages: 0,
    envImages: 0,
    subLandmarks: 0,
    propCards: 0,
    propImages: 0,
    totalMediaUrls: 0,
  };
  if (!project || typeof project !== "object") return score;

  if (isNonEmptyMediaUrl(project.seriesCoverUrl)) score.totalMediaUrls += 1;

  for (const c of Array.isArray(project.characters) ? project.characters : []) {
    if (isNonEmptyMediaUrl(c?.portraitUrl)) {
      score.charImages += 1;
      score.totalMediaUrls += 1;
    }
    if (isNonEmptyMediaUrl(c?.expressionsSheetUrl)) {
      score.charImages += 1;
      score.totalMediaUrls += 1;
    }
  }

  for (const e of Array.isArray(project.environments) ? project.environments : []) {
    if (isNonEmptyMediaUrl(e?.referenceUrl)) {
      score.envImages += 1;
      score.totalMediaUrls += 1;
    }
    const ang = e?.referenceAngles;
    if (ang && typeof ang === "object") {
      if (isNonEmptyMediaUrl(ang.establishing)) {
        score.envImages += 1;
        score.totalMediaUrls += 1;
      }
      if (isNonEmptyMediaUrl(ang.reverse)) {
        score.envImages += 1;
        score.totalMediaUrls += 1;
      }
      if (isNonEmptyMediaUrl(ang.depth)) {
        score.envImages += 1;
        score.totalMediaUrls += 1;
      }
    }
    for (const sl of Array.isArray(e?.subLandmarks) ? e.subLandmarks : []) {
      score.subLandmarks += 1;
      if (isNonEmptyMediaUrl(sl?.referenceUrl)) {
        score.envImages += 1;
        score.totalMediaUrls += 1;
      }
    }
  }

  for (const p of Array.isArray(project.propCards) ? project.propCards : []) {
    score.propCards += 1;
    if (isNonEmptyMediaUrl(p?.heroImageUrl)) {
      score.propImages += 1;
      score.totalMediaUrls += 1;
    }
  }

  for (const ch of Array.isArray(project.chapters) ? project.chapters : []) {
    score.chapters += 1;
    if (isNonEmptyMediaUrl(ch?.coverImageUrl)) score.totalMediaUrls += 1;
    const revs = Array.isArray(ch?.revisions) ? ch.revisions : [];
    score.revisions += revs.filter((r) => typeof r?.text === "string" && r.text.trim().length > 0).length;
    const panels = Array.isArray(ch?.panels) ? ch.panels : [];
    score.panels += panels.length;
    for (const pan of panels) {
      if (isNonEmptyMediaUrl(pan?.imageUrl)) {
        score.panelImages += 1;
        score.totalMediaUrls += 1;
      }
    }
  }

  return score;
}

export function computeStoreWeight(projects: StudioProject[]): number {
  let weight = 0;
  for (const p of projects) {
    const s = computeProjectDataScore(p);
    weight += s.totalMediaUrls * 10 + s.panels * 5 + s.revisions * 8 + s.propCards * 2 + s.subLandmarks * 2;
  }
  return weight;
}

/**
 * Detects whether an incoming PUT /api/projects payload would silently wipe
 * populated chapters, prose revisions, prop cards, sub-landmarks, or saved image URLs
 * — even when clientBaseRevision >= serverRevision (e.g., after a failed boot fetch or rollback).
 */
export function detectDestructiveProjectDowngrade(
  existing: StudioProject | null | undefined,
  incoming: StudioProject | null | undefined,
): DestructiveDowngradeCheck {
  const before = computeProjectDataScore(existing);
  const after = computeProjectDataScore(incoming);
  const reasons: string[] = [];

  if (!existing || !incoming) {
    return { isDestructive: false, reasons, before, after };
  }

  // Per-chapter wipe checks (catches Chapter 0 resetting to 0 panels or 0 revisions)
  const incomingChById = new Map((incoming.chapters || []).map((c) => [c.id, c]));
  for (const exCh of existing.chapters || []) {
    const incCh = incomingChById.get(exCh.id);
    if (!incCh) {
      const exPanels = Array.isArray(exCh.panels) ? exCh.panels.length : 0;
      const exRevs = Array.isArray(exCh.revisions) ? exCh.revisions.length : 0;
      if (exPanels > 0 || exRevs > 0) {
        reasons.push(`chapter-dropped:${exCh.number}`);
      }
      continue;
    }
    const exPanels = Array.isArray(exCh.panels) ? exCh.panels.length : 0;
    const incPanels = Array.isArray(incCh.panels) ? incCh.panels.length : 0;
    if (exPanels >= 3 && incPanels === 0) {
      reasons.push(`chapter-panels-wiped:${exCh.number}`);
    }
    const exRevs = Array.isArray(exCh.revisions)
      ? exCh.revisions.filter((r) => typeof r?.text === "string" && r.text.trim().length > 0).length
      : 0;
    const incRevs = Array.isArray(incCh.revisions)
      ? incCh.revisions.filter((r) => typeof r?.text === "string" && r.text.trim().length > 0).length
      : 0;
    if (exRevs > 0 && incRevs === 0) {
      reasons.push(`chapter-revisions-wiped:${exCh.number}`);
    }
    const exImgs = (exCh.panels || []).filter((p) => isNonEmptyMediaUrl(p?.imageUrl)).length;
    const incImgs = (incCh.panels || []).filter((p) => isNonEmptyMediaUrl(p?.imageUrl)).length;
    if (exImgs >= 2 && incImgs === 0) {
      reasons.push(`chapter-images-wiped:${exCh.number}`);
    }
  }

  // Whole-project media loss check (>50% drop when project had >=4 saved URLs)
  if (before.totalMediaUrls >= 4 && after.totalMediaUrls < Math.ceil(before.totalMediaUrls * 0.5)) {
    reasons.push(`media-collapse:${before.totalMediaUrls}->${after.totalMediaUrls}`);
  }

  // Whole-project propCards / subLandmarks wipe check
  if (before.propCards >= 2 && after.propCards === 0) {
    reasons.push(`props-wiped:${before.propCards}->0`);
  }
  if (before.subLandmarks >= 2 && after.subLandmarks === 0) {
    reasons.push(`sublandmarks-wiped:${before.subLandmarks}->0`);
  }

  return {
    isDestructive: reasons.length > 0,
    reasons,
    before,
    after,
  };
}

/**
 * Compares the live studio-store.json against rolling backups and returns a richer,
 * strictly higher-revision backup whenever a container snapshot reset rolled the live file backward.
 */
export function selectBestStoreCandidate(
  live: StoreSnapshotCandidate | null,
  backups: StoreSnapshotCandidate[],
): { recoverFrom: StoreSnapshotCandidate | null; liveWeight: number; bestWeight: number } {
  const liveWeight = live ? computeStoreWeight(live.projects) : 0;
  const liveRev = live?.revision || 0;

  let best: StoreSnapshotCandidate | null = null;
  let bestWeight = liveWeight;

  for (const cand of backups) {
    if (!cand || !Array.isArray(cand.projects) || cand.projects.length === 0) continue;
    const w = computeStoreWeight(cand.projects);
    const revAheadOfLive = cand.revision > liveRev;
    if (!revAheadOfLive && liveWeight > 0) continue;
    const beatsLive = w > liveWeight || (w === liveWeight && revAheadOfLive);
    if (!beatsLive) continue;
    const beatsBest =
      !best ||
      w > bestWeight ||
      (w === bestWeight && cand.revision > best.revision);
    if (beatsBest) {
      best = cand;
      bestWeight = w;
    }
  }

  return { recoverFrom: best, liveWeight, bestWeight };
}
