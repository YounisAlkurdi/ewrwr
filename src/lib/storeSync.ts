import type { StudioProject } from "../types/studio";
import {
  applyV2VersionManifest,
  syncV2Versions,
  type V2VersionManifest,
} from "./studioStorageAdapter";

/**
 * Lightweight targeted persistence helpers so single characters, environments,
 * drafts, storyboards, covers, project metadata, RAG statuses, and panel updates
 * persist immediately to /api/projects/patch-entity (<64KB, safe even on pagehide/F5).
 */
export type EntityPatchKind =
  | "character"
  | "environment"
  | "outfit"
  | "chapter"
  | "panel"
  | "project-meta"
  | "knowledge-work";

export interface PersistEntityPatchInput {
  projectId: string;
  kind: EntityPatchKind;
  entityId?: string;
  chapterId?: string;
  patch: Record<string, unknown>;
  upsert?: boolean;
  action?: "upsert" | "status" | "delete";
  keepalive?: boolean;
}

let latestKnownServerRevision = 0;
const revisionListeners = new Set<(rev: number) => void>();

export function notifyServerRevision(rev?: number | null): void {
  if (typeof rev !== "number" || !Number.isFinite(rev) || rev <= 0) return;
  if (rev > latestKnownServerRevision) {
    latestKnownServerRevision = rev;
  }
  for (const listener of revisionListeners) {
    try {
      listener(rev);
    } catch {
      // ignore listener errors
    }
  }
}

export function getLatestKnownRevision(): number {
  return latestKnownServerRevision;
}

export function subscribeServerRevision(listener: (rev: number) => void): () => void {
  revisionListeners.add(listener);
  return () => {
    revisionListeners.delete(listener);
  };
}

let persistQueueTail: Promise<unknown> = Promise.resolve();

export function withPersistLock<T>(task: () => Promise<T>): Promise<T> {
  const run = persistQueueTail.then(task, task);
  persistQueueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function patchProjectEntity(
  input: PersistEntityPatchInput,
): Promise<{ ok: boolean; revision?: number }> {
  return withPersistLock(async () => {
    try {
    const body = JSON.stringify({
      projectId: input.projectId,
      kind: input.kind,
      entityId: input.entityId,
      chapterId: input.chapterId,
      patch: input.patch,
      upsert: Boolean(input.upsert),
      action: input.action,
    });
    const canKeepAlive = Boolean(input.keepalive) && body.length < 58_000;
    const res = await fetch("/api/projects/patch-entity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: canKeepAlive,
    });
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as {
      ok?: boolean;
      revision?: number;
      v2Synced?: boolean;
      v2Versions?: V2VersionManifest;
    };
    const rev = typeof json?.revision === "number" ? json.revision : undefined;
    if (rev !== undefined) notifyServerRevision(rev);
    if (json?.v2Versions) {
      applyV2VersionManifest(json.v2Versions);
    } else if (json?.ok && json?.v2Synced) {
      await syncV2Versions();
    }
    return {
      ok: Boolean(json?.ok),
      revision: rev,
    };
    } catch {
      return { ok: false };
    }
  });
}

export async function commitProjectToServer(
  project: StudioProject,
  reason = "node-commit",
): Promise<{ ok: boolean; revision?: number; updatedAt?: string }> {
  return withPersistLock(async () => {
    try {
      const res = await fetch("/api/projects/commit-project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          project,
          reason,
        }),
      });
      if (!res.ok) return { ok: false };
      const json = (await res.json()) as {
        ok?: boolean;
        revision?: number;
        updatedAt?: string;
        v2Synced?: boolean;
        v2Versions?: V2VersionManifest;
      };
      const rev = typeof json?.revision === "number" ? json.revision : undefined;
      if (rev !== undefined) notifyServerRevision(rev);
      if (json?.v2Versions) {
        applyV2VersionManifest(json.v2Versions);
      } else if (json?.ok && json?.v2Synced) {
        await syncV2Versions();
      }
      return {
        ok: Boolean(json?.ok),
        revision: rev,
        updatedAt: json?.updatedAt,
      };
    } catch {
      return { ok: false };
    }
  });
}

export function flushKeepalivePatchesWithBeacon(patches: PersistEntityPatchInput[]): number {
  let sentCount = 0;
  for (const patchInput of patches) {
    const patchBody = JSON.stringify({
      projectId: patchInput.projectId,
      kind: patchInput.kind,
      entityId: patchInput.entityId,
      chapterId: patchInput.chapterId,
      patch: patchInput.patch,
      upsert: Boolean(patchInput.upsert),
      action: patchInput.action,
    });
    if (patchBody.length >= 60_000) continue;
    let queuedViaBeacon = false;
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      try {
        queuedViaBeacon = navigator.sendBeacon(
          "/api/projects/patch-entity",
          new Blob([patchBody], { type: "application/json" }),
        );
      } catch {
        queuedViaBeacon = false;
      }
    }
    if (!queuedViaBeacon) {
      void fetch("/api/projects/patch-entity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: patchBody,
        keepalive: true,
      }).catch(() => {});
    }
    sentCount += 1;
  }
  return sentCount;
}

/**
 * Builds compact (<55KB) targeted patch payloads for changes between the last
 * confirmed server snapshot and the current client state, so F5 / pagehide
 * can reliably flush edits using `keepalive: true` despite a 1.3MB+ full store.
 */
export function buildKeepaliveEntityPatches(
  lastSynced: StudioProject[],
  current: StudioProject[],
): PersistEntityPatchInput[] {
  const patches: PersistEntityPatchInput[] = [];
  const prevById = new Map(lastSynced.map((p) => [p.id, p]));

  for (const proj of current) {
    const prev = prevById.get(proj.id);
    if (!prev) continue;

    // 1. Project-level metadata (covers, synopsis, outline, facts, provider choices, arcs)
    const metaPatch: Record<string, unknown> = {};
    if (proj.title !== prev.title) metaPatch.title = proj.title;
    if (proj.seriesCoverUrl !== prev.seriesCoverUrl) {
      metaPatch.seriesCoverUrl = proj.seriesCoverUrl;
      metaPatch.seriesCoverUpdatedAt = proj.seriesCoverUpdatedAt || new Date().toISOString();
    }
    if (proj.artStyleReferenceUrl !== prev.artStyleReferenceUrl) {
      metaPatch.artStyleReferenceUrl = proj.artStyleReferenceUrl ?? null;
    }
    if (JSON.stringify(proj.synopsis) !== JSON.stringify(prev.synopsis)) metaPatch.synopsis = proj.synopsis;
    if (JSON.stringify(proj.discovery) !== JSON.stringify(prev.discovery)) metaPatch.discovery = proj.discovery;
    if (JSON.stringify(proj.outline) !== JSON.stringify(prev.outline)) metaPatch.outline = proj.outline;
    if (JSON.stringify(proj.worldFacts) !== JSON.stringify(prev.worldFacts)) metaPatch.worldFacts = proj.worldFacts;
    if (JSON.stringify(proj.seasonArcs) !== JSON.stringify(prev.seasonArcs)) metaPatch.seasonArcs = proj.seasonArcs;
    if (JSON.stringify(proj.propCards) !== JSON.stringify(prev.propCards)) metaPatch.propCards = proj.propCards;
    if (JSON.stringify(proj.marketPlan) !== JSON.stringify(prev.marketPlan)) metaPatch.marketPlan = proj.marketPlan;
    if (JSON.stringify(proj.plannerPrompts) !== JSON.stringify(prev.plannerPrompts)) metaPatch.plannerPrompts = proj.plannerPrompts;
    if (JSON.stringify(proj.outfits) !== JSON.stringify(prev.outfits)) metaPatch.outfits = proj.outfits;
    if (JSON.stringify(proj.styleProfile) !== JSON.stringify(prev.styleProfile)) metaPatch.styleProfile = proj.styleProfile;
    if (JSON.stringify(proj.workflows) !== JSON.stringify(prev.workflows)) {
      metaPatch.workflows = proj.workflows;
      metaPatch.activeWorkflowId = proj.activeWorkflowId;
    }
    if (
      proj.selectedTextProviderId !== prev.selectedTextProviderId ||
      proj.selectedTextModel !== prev.selectedTextModel ||
      proj.selectedImageProviderId !== prev.selectedImageProviderId ||
      proj.selectedImageModel !== prev.selectedImageModel
    ) {
      metaPatch.selectedTextProviderId = proj.selectedTextProviderId;
      metaPatch.selectedTextModel = proj.selectedTextModel;
      metaPatch.selectedImageProviderId = proj.selectedImageProviderId;
      metaPatch.selectedImageModel = proj.selectedImageModel;
    }
    if (Object.keys(metaPatch).length > 0) {
      const combined = {
        projectId: proj.id,
        kind: "project-meta" as const,
        patch: metaPatch,
        keepalive: true,
      };
      if (JSON.stringify(combined).length < 55_000) {
        patches.push(combined);
      } else {
        for (const [k, v] of Object.entries(metaPatch)) {
          const single = {
            projectId: proj.id,
            kind: "project-meta" as const,
            patch: { [k]: v },
            keepalive: true,
          };
          if (JSON.stringify(single).length < 55_000) {
            patches.push(single);
          }
        }
      }
    }

    // 2. Characters
    const prevChars = new Map((prev.characters || []).map((c) => [c.id, c]));
    for (const c of proj.characters || []) {
      const pc = prevChars.get(c.id);
      if (!pc || JSON.stringify(c) !== JSON.stringify(pc)) {
        patches.push({
          projectId: proj.id,
          kind: "character",
          entityId: c.id,
          patch: c as unknown as Record<string, unknown>,
          upsert: !pc,
          keepalive: true,
        });
      }
    }

    // 3. Environments
    const prevEnvs = new Map((prev.environments || []).map((e) => [e.id, e]));
    for (const e of proj.environments || []) {
      const pe = prevEnvs.get(e.id);
      if (!pe || JSON.stringify(e) !== JSON.stringify(pe)) {
        patches.push({
          projectId: proj.id,
          kind: "environment",
          entityId: e.id,
          patch: e as unknown as Record<string, unknown>,
          upsert: !pe,
          keepalive: true,
        });
      }
    }

    // 4. Chapters (plan, cover, activeRevision, changed panels)
    const prevChs = new Map((prev.chapters || []).map((ch) => [ch.id, ch]));
    for (const ch of proj.chapters || []) {
      const pch = prevChs.get(ch.id);
      if (!pch) {
        patches.push({
          projectId: proj.id,
          kind: "chapter",
          chapterId: ch.id,
          patch: ch as unknown as Record<string, unknown>,
          upsert: true,
          keepalive: true,
        });
        continue;
      }
      const chPatch: Record<string, unknown> = {};
      if (ch.coverImageUrl !== pch.coverImageUrl) {
        chPatch.coverImageUrl = ch.coverImageUrl;
        chPatch.coverUpdatedAt = ch.coverUpdatedAt || new Date().toISOString();
      }
      if (JSON.stringify(ch.plan) !== JSON.stringify(pch.plan)) {
        chPatch.plan = ch.plan;
      }
      if (
        ch.activeRevisionId !== pch.activeRevisionId ||
        JSON.stringify(ch.revisions) !== JSON.stringify(pch.revisions)
      ) {
        chPatch.activeRevisionId = ch.activeRevisionId;
        chPatch.revisions = ch.revisions;
        chPatch.status = ch.status;
        chPatch.editedAfterCanon = ch.editedAfterCanon;
      }
      if (Object.keys(chPatch).length > 0) {
        const candidate = {
          projectId: proj.id,
          kind: "chapter" as const,
          chapterId: ch.id,
          patch: chPatch,
          keepalive: true,
        };
        if (JSON.stringify(candidate).length < 55_000) {
          patches.push(candidate);
        } else {
          if (chPatch.plan) {
            patches.push({
              projectId: proj.id,
              kind: "chapter",
              chapterId: ch.id,
              patch: { plan: ch.plan },
              keepalive: true,
            });
          }
          if (chPatch.revisions) {
            const trimmedRevs = (ch.revisions || []).slice(-2);
            const revCandidate = {
              projectId: proj.id,
              kind: "chapter" as const,
              chapterId: ch.id,
              patch: {
                activeRevisionId: ch.activeRevisionId,
                revisions: trimmedRevs,
                status: ch.status,
              },
              keepalive: true,
            };
            if (JSON.stringify(revCandidate).length < 55_000) {
              patches.push(revCandidate);
            } else if (trimmedRevs.length > 0) {
              const latestRev = trimmedRevs[trimmedRevs.length - 1];
              patches.push({
                projectId: proj.id,
                kind: "chapter",
                chapterId: ch.id,
                patch: {
                  activeRevisionId: ch.activeRevisionId,
                  revisions: [latestRev],
                  status: ch.status,
                },
                keepalive: true,
              });
            }
          }
        }
      }
      if (JSON.stringify(ch.panels) !== JSON.stringify(pch.panels)) {
        const fullPanelsCandidate = {
          projectId: proj.id,
          kind: "chapter" as const,
          chapterId: ch.id,
          patch: { panels: ch.panels },
          keepalive: true,
        };
        if (JSON.stringify(fullPanelsCandidate).length < 55_000) {
          patches.push(fullPanelsCandidate);
        } else {
          const prevPans = new Map((pch.panels || []).map((p) => [p.id, p]));
          for (const pan of ch.panels || []) {
            const ppan = prevPans.get(pan.id);
            if (!ppan || JSON.stringify(pan) !== JSON.stringify(ppan)) {
              patches.push({
                projectId: proj.id,
                kind: "panel",
                chapterId: ch.id,
                entityId: pan.id,
                patch: pan as unknown as Record<string, unknown>,
                upsert: !ppan,
                keepalive: true,
              });
            }
          }
        }
      }
    }

    // 5. Changed Knowledge Works (RAG approvals, fusions, revocations)
    const prevLibs = new Map((prev.knowledgeLibrary || []).map((k) => [k.id, k]));
    for (const k of proj.knowledgeLibrary || []) {
      const pk = prevLibs.get(k.id);
      if (
        !pk ||
        pk.rightsStatus !== k.rightsStatus ||
        pk.chunksCount !== k.chunksCount ||
        pk.sha256 !== k.sha256
      ) {
        if (k.rightsStatus === "approved" || k.rightsStatus === "rejected" || k.rightsStatus === "revoked" || k.id.startsWith("kw-fusion-")) {
          patches.push({
            projectId: proj.id,
            kind: "knowledge-work",
            entityId: k.id,
            action: "upsert",
            patch: k as unknown as Record<string, unknown>,
            upsert: true,
            keepalive: true,
          });
        }
      }
    }
  }

  return patches.slice(0, 12);
}

/**
 * Computes a fast fingerprint of high-value assets (covers, images, drafts, storyboards,
 * angles, Bible counts, RAG approvals) so App.tsx flushes immediately (0ms debounce)
 * whenever any of them change instead of waiting for a typing debounce.
 */
export function computeCriticalAssetsSignature(
  projects: Array<{
    id: string;
    seriesCoverUrl?: string | null;
    artStyleReferenceUrl?: string | null;
    worldFacts?: Array<{ id: string; status?: string }>;
    outfits?: unknown[];
    outline?: unknown[];
    propCards?: unknown[];
    seasonArcs?: Array<{ id: string; name?: string; chapters?: unknown[] }>;
    discovery?: { protagonistGoalAndFlaw?: string; worldTwist?: string; centralQuestion?: string };
    synopsis?: { premise?: string; logline?: string; status?: string };
    marketPlan?: { season1Chapters?: number; recommendedSeasons?: number };
    plannerPrompts?: { updatedAt?: string; foundationPrompt?: string; arcsPrompt?: string; arcChaptersPrompt?: string };
    styleProfile?: { id?: string; version?: string };
    workflows?: Array<{
      id: string;
      updatedAt?: string;
      lastRunAt?: string;
      nodes?: Array<{ id: string; status?: string; lastRunAt?: string }>;
    }>;
    characters?: Array<{ id: string; portraitUrl?: string | null; expressionsSheetUrl?: string | null; referenceApproved?: boolean; sheetLayout?: string }>;
    environments?: Array<{
      id: string;
      referenceUrl?: string | null;
      referenceAngles?: { splitAt?: string };
      angleDescriptions?: { establishing?: string; reverse?: string; depth?: string };
      sheetMode?: string;
    }>;
    chapters?: Array<{
      id: string;
      coverImageUrl?: string | null;
      activeRevisionId?: string | null;
      revisions?: Array<{ id: string; text?: string; approvalStatus?: string }>;
      plan?: { approvalStatus?: string; version?: number; scenes?: unknown[] };
      panels?: Array<{ id: string; imageUrl?: string | null; approvalStatus?: string }>;
    }>;
    knowledgeLibrary?: Array<{
      id: string;
      rightsStatus?: string;
      chunksCount?: number;
      sha256?: string | null;
    }>;
  }>,
): string {
  const parts: string[] = [];
  for (const p of projects) {
    const arcChapters = (p.seasonArcs || []).reduce((s, a) => s + (a.chapters?.length || 0), 0);
    const arcNames = (p.seasonArcs || []).map((a) => a.name || a.id).join(",");
    const wfSig = (p.workflows || [])
      .map((w) => {
        const nodeSig = (w.nodes || []).map((n) => `${n.id}:${n.status || "idle"}`).join(",");
        return `${w.id}@${w.lastRunAt || w.updatedAt || ""}[${nodeSig}]`;
      })
      .join(";");
    parts.push(
      `P:${p.id}:${p.seriesCoverUrl || ""}:${p.artStyleReferenceUrl ? p.artStyleReferenceUrl.length : 0}:ch${p.characters?.length || 0}:en${p.environments?.length || 0}:ou${p.outfits?.length || 0}:pr${p.propCards?.length || 0}:wf${p.worldFacts?.length || 0}:ol${p.outline?.length || 0}:ar${p.seasonArcs?.length || 0}/${arcChapters}:${arcNames.length}:dg${p.discovery?.protagonistGoalAndFlaw?.length || 0}:dw${p.discovery?.worldTwist?.length || 0}:sp${p.synopsis?.premise?.length || 0}:st${p.styleProfile?.id || ""}:wfl${p.workflows?.length || 0}:${wfSig}:mp${p.marketPlan?.season1Chapters || 0}:pp${p.plannerPrompts?.updatedAt || ""}`,
    );
    for (const c of p.characters || []) {
      parts.push(`C:${c.id}:${c.portraitUrl || ""}:${c.expressionsSheetUrl || ""}:${c.referenceApproved ? 1 : 0}:${c.sheetLayout || ""}`);
    }
    for (const e of p.environments || []) {
      const adLen =
        (e.angleDescriptions?.establishing?.length || 0) +
        (e.angleDescriptions?.reverse?.length || 0) +
        (e.angleDescriptions?.depth?.length || 0);
      parts.push(
        `E:${e.id}:${e.referenceUrl || ""}:${e.referenceAngles?.splitAt || ""}:${e.sheetMode || ""}:ad${adLen}`,
      );
    }
    for (const ch of p.chapters || []) {
      const activeRev = ch.revisions?.find((r) => r.id === ch.activeRevisionId);
      const revLen = activeRev?.text?.length || 0;
      parts.push(
        `H:${ch.id}:${ch.coverImageUrl || ""}:${ch.activeRevisionId || ""}:${ch.revisions?.length || 0}:${revLen}:${activeRev?.approvalStatus || ""}:${ch.plan?.approvalStatus || ""}:v${ch.plan?.version || 0}:s${ch.plan?.scenes?.length || 0}:${ch.panels?.length || 0}`,
      );
      for (const pan of ch.panels || []) {
        if (pan.imageUrl) {
          parts.push(`N:${pan.id}:${pan.imageUrl}:${pan.approvalStatus || ""}`);
        }
      }
    }
    for (const k of p.knowledgeLibrary || []) {
      if (k.rightsStatus === "approved" || k.id.startsWith("kw-fusion-") || k.chunksCount) {
        parts.push(`K:${k.id}:${k.rightsStatus || ""}:${k.chunksCount || 0}:${k.sha256 || ""}`);
      }
    }
  }
  return parts.join("|");
}
