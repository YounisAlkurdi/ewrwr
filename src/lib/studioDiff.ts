import type { StudioProject } from "../types/studio";

export type DiffOpKind =
  | "project-meta"
  | "chapter"
  | "panel"
  | "environment"
  | "subLandmark"
  | "propCard"
  | "character"
  | "outfit";

export interface DiffSyncOp {
  projectId: string;
  kind: DiffOpKind;
  entityId?: string;
  chapterId?: string;
  environmentId?: string;
  upsert?: boolean;
  patch: Record<string, unknown>;
}

export interface ProjectDiffResult {
  ops: DiffSyncOp[];
  hasStructuralProjectChange: boolean;
  payloadBytes: number;
  fullSnapshotBytes: number;
  savingsPct: number;
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Computes the minimal list of entity-level differential patches between two
 * StudioProject lists so UI edits send ~1–5 KB instead of the full ~2 MB store.
 */
export function computeProjectDiff(
  prevProjects: StudioProject[],
  nextProjects: StudioProject[],
): ProjectDiffResult {
  const ops: DiffSyncOp[] = [];
  const prevById = new Map(prevProjects.map((p) => [p.id, p]));
  const nextIds = new Set(nextProjects.map((p) => p.id));

  let hasStructuralProjectChange = false;
  for (const prevP of prevProjects) {
    if (!nextIds.has(prevP.id)) {
      hasStructuralProjectChange = true;
      break;
    }
  }

  for (const proj of nextProjects) {
    const prev = prevById.get(proj.id);
    if (!prev) {
      hasStructuralProjectChange = true;
      continue;
    }

    // 1. Project metadata (only changed keys)
    const metaPatch: Record<string, unknown> = {};
    if (proj.title !== prev.title) metaPatch.title = proj.title;
    if (proj.seriesCoverUrl !== prev.seriesCoverUrl) metaPatch.seriesCoverUrl = proj.seriesCoverUrl;
    if (proj.artStyleReferenceUrl !== prev.artStyleReferenceUrl) {
      metaPatch.artStyleReferenceUrl = proj.artStyleReferenceUrl ?? null;
    }
    if (!stableEqual(proj.synopsis, prev.synopsis)) metaPatch.synopsis = proj.synopsis;
    if (!stableEqual(proj.discovery, prev.discovery)) metaPatch.discovery = proj.discovery;
    if (!stableEqual(proj.outline, prev.outline)) metaPatch.outline = proj.outline;
    if (!stableEqual(proj.seasonArcs, prev.seasonArcs)) metaPatch.seasonArcs = proj.seasonArcs;
    if (!stableEqual(proj.styleProfile, prev.styleProfile)) metaPatch.styleProfile = proj.styleProfile;
    if (!stableEqual(proj.marketPlan, prev.marketPlan)) metaPatch.marketPlan = proj.marketPlan;
    if (!stableEqual(proj.plannerPrompts, prev.plannerPrompts)) metaPatch.plannerPrompts = proj.plannerPrompts;
    if (!stableEqual(proj.workflows, prev.workflows) || proj.activeWorkflowId !== prev.activeWorkflowId) {
      metaPatch.workflows = proj.workflows;
      metaPatch.activeWorkflowId = proj.activeWorkflowId;
    }
    if (Object.keys(metaPatch).length > 0) {
      ops.push({ projectId: proj.id, kind: "project-meta", patch: metaPatch });
    }

    // 2. Characters
    const prevChars = new Map((prev.characters ?? []).map((c) => [c.id, c]));
    for (const c of proj.characters ?? []) {
      const pc = prevChars.get(c.id);
      if (!pc || !stableEqual(c, pc)) {
        ops.push({
          projectId: proj.id,
          kind: "character",
          entityId: c.id,
          upsert: !pc,
          patch: c as unknown as Record<string, unknown>,
        });
      }
    }

    // 3. Outfits
    const prevOutfits = new Map((prev.outfits ?? []).map((o) => [o.id, o]));
    for (const o of proj.outfits ?? []) {
      const po = prevOutfits.get(o.id);
      if (!po || !stableEqual(o, po)) {
        ops.push({
          projectId: proj.id,
          kind: "outfit",
          entityId: o.id,
          upsert: !po,
          patch: o as unknown as Record<string, unknown>,
        });
      }
    }

    // 4. Environments & Sub-landmarks
    const prevEnvs = new Map((prev.environments ?? []).map((e) => [e.id, e]));
    for (const e of proj.environments ?? []) {
      const pe = prevEnvs.get(e.id);
      if (!pe) {
        ops.push({
          projectId: proj.id,
          kind: "environment",
          entityId: e.id,
          upsert: true,
          patch: e as unknown as Record<string, unknown>,
        });
      } else {
        const envPatch: Record<string, unknown> = {};
        if (e.name !== pe.name) envPatch.name = e.name;
        if (e.landmarks !== pe.landmarks) envPatch.landmarks = e.landmarks;
        if (e.englishDesc !== pe.englishDesc) envPatch.englishDesc = e.englishDesc;
        if (e.lightingDefault !== pe.lightingDefault) envPatch.lightingDefault = e.lightingDefault;
        if (e.referenceUrl !== pe.referenceUrl) envPatch.referenceUrl = e.referenceUrl;
        if (Object.keys(envPatch).length > 0) {
          ops.push({ projectId: proj.id, kind: "environment", entityId: e.id, patch: envPatch });
        }
      }
      const prevSubs = new Map((pe?.subLandmarks ?? []).map((s) => [s.id, s]));
      for (const s of e.subLandmarks ?? []) {
        const ps = prevSubs.get(s.id);
        if (!ps || !stableEqual(s, ps)) {
          ops.push({
            projectId: proj.id,
            kind: "subLandmark",
            entityId: s.id,
            environmentId: e.id,
            upsert: !ps,
            patch: s as unknown as Record<string, unknown>,
          });
        }
      }
    }

    // 5. Prop cards
    const prevProps = new Map((prev.propCards ?? []).map((pc) => [pc.id, pc]));
    for (const pc of proj.propCards ?? []) {
      const ppc = prevProps.get(pc.id);
      if (!ppc || !stableEqual(pc, ppc)) {
        ops.push({
          projectId: proj.id,
          kind: "propCard",
          entityId: pc.id,
          upsert: !ppc,
          patch: pc as unknown as Record<string, unknown>,
        });
      }
    }

    // 6. Chapters & individual changed panels
    const prevChs = new Map((prev.chapters ?? []).map((ch) => [ch.id, ch]));
    for (const ch of proj.chapters ?? []) {
      const pch = prevChs.get(ch.id);
      if (!pch) {
        ops.push({
          projectId: proj.id,
          kind: "chapter",
          chapterId: ch.id,
          upsert: true,
          patch: {
            id: ch.id,
            number: ch.number,
            title: ch.title,
            arcName: ch.arcName,
            status: ch.status,
            plan: ch.plan,
          },
        });
      } else {
        const chPatch: Record<string, unknown> = {};
        if (ch.number !== pch.number) chPatch.number = ch.number;
        if (ch.title !== pch.title) chPatch.title = ch.title;
        if (ch.arcName !== pch.arcName) chPatch.arcName = ch.arcName;
        if (ch.status !== pch.status) chPatch.status = ch.status;
        if (ch.activeRevisionId !== pch.activeRevisionId) chPatch.activeRevisionId = ch.activeRevisionId;
        if (!stableEqual(ch.plan, pch.plan)) chPatch.plan = ch.plan;
        if (Object.keys(chPatch).length > 0) {
          ops.push({ projectId: proj.id, kind: "chapter", chapterId: ch.id, patch: chPatch });
        }
      }

      const prevPans = new Map((pch?.panels ?? []).map((pn) => [pn.id, pn]));
      for (const pn of ch.panels ?? []) {
        const ppn = prevPans.get(pn.id);
        if (!ppn) {
          ops.push({
            projectId: proj.id,
            kind: "panel",
            chapterId: ch.id,
            entityId: pn.id,
            upsert: true,
            patch: pn as unknown as Record<string, unknown>,
          });
        } else if (!stableEqual(pn, ppn)) {
          const panelPatch: Record<string, unknown> = {};
          const keys = new Set([...Object.keys(pn), ...Object.keys(ppn)]);
          const recPn = pn as unknown as Record<string, unknown>;
          const recPpn = ppn as unknown as Record<string, unknown>;
          for (const k of keys) {
            if (!stableEqual(recPn[k], recPpn[k])) {
              panelPatch[k] = recPn[k];
            }
          }
          if (Object.keys(panelPatch).length > 0) {
            ops.push({
              projectId: proj.id,
              kind: "panel",
              chapterId: ch.id,
              entityId: pn.id,
              patch: panelPatch,
            });
          }
        }
      }
    }
  }

  const payloadBytes = JSON.stringify(ops).length;
  const fullSnapshotBytes = JSON.stringify(nextProjects).length;
  const savingsPct =
    fullSnapshotBytes > 0 && payloadBytes < fullSnapshotBytes
      ? Math.round((1 - payloadBytes / fullSnapshotBytes) * 1000) / 10
      : 0;

  return {
    ops,
    hasStructuralProjectChange,
    payloadBytes,
    fullSnapshotBytes,
    savingsPct,
  };
}
