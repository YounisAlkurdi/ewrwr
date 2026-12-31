import type { StudioProject } from "../types/studio";
import { withPersistLock } from "./storeSync";
import { computeProjectDiff, type DiffSyncOp } from "./studioDiff";

export interface SyncConflictInfo {
  message: string;
  code: string;
  details: Record<string, unknown> | null;
}

export interface AdapterSaveResult {
  ok: boolean;
  status: number;
  revision?: number;
  mergedFromServer?: boolean;
  mode: "v2-diff" | "v1-full" | "noop";
  bytesSent: number;
  savingsPct: number;
  conflict?: SyncConflictInfo;
  error?: string;
}

export interface V2VersionManifest {
  projects: Record<string, number>;
  chapters: Record<string, number>;
  panels: Record<string, number>;
  environments: Record<string, number>;
  subLandmarks: Record<string, number>;
  propCards: Record<string, number>;
  characters: Record<string, number>;
  outfits: Record<string, number>;
}

const versionMap = new Map<string, number>();

function makeVersionKey(op: DiffSyncOp): string | null {
  switch (op.kind) {
    case "project-meta":
      return `project:${op.projectId}`;
    case "chapter":
      return op.chapterId ? `chapter:${op.chapterId}` : null;
    case "panel":
      return op.entityId ? `panel:${op.entityId}` : null;
    case "environment":
      return op.entityId ? `environment:${op.entityId}` : null;
    case "subLandmark":
      return op.entityId ? `subLandmark:${op.entityId}` : null;
    case "propCard":
      return op.entityId ? `propCard:${op.entityId}` : null;
    case "character":
      return op.entityId ? `character:${op.entityId}` : null;
    case "outfit":
      return op.entityId ? `outfit:${op.entityId}` : null;
    default:
      return null;
  }
}

export function applyV2VersionManifest(manifest: V2VersionManifest | null | undefined): void {
  if (!manifest || typeof manifest !== "object") return;
  const entries: Array<[string, Record<string, number>]> = [
    ["project", manifest.projects],
    ["chapter", manifest.chapters],
    ["panel", manifest.panels],
    ["environment", manifest.environments],
    ["subLandmark", manifest.subLandmarks],
    ["propCard", manifest.propCards],
    ["character", manifest.characters],
    ["outfit", manifest.outfits],
  ];
  for (const [prefix, rec] of entries) {
    for (const [id, ver] of Object.entries(rec ?? {})) {
      if (typeof ver === "number" && Number.isInteger(ver) && ver >= 1) {
        versionMap.set(`${prefix}:${id}`, ver);
      }
    }
  }
}

export async function syncV2Versions(): Promise<V2VersionManifest | null> {
  try {
    const res = await fetch("/api/v2/sync/versions");
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean; versions?: V2VersionManifest };
    if (!json.ok || !json.versions) return null;
    applyV2VersionManifest(json.versions);
    return json.versions;
  } catch {
    return null;
  }
}

export function getCachedEntityVersion(entityKey: string): number | undefined {
  return versionMap.get(entityKey);
}

export function setCachedEntityVersion(entityKey: string, version: number): void {
  if (typeof version === "number" && Number.isInteger(version) && version >= 1) {
    versionMap.set(entityKey, version);
  }
}

/**
 * Loads project list via the current read source and refreshes v2 optimistic-lock
 * version numbers in parallel without writing anything to disk or localStorage.
 */
export async function loadProjectsFromAdapter(): Promise<{
  projects: StudioProject[];
  deletedProjectIds?: string[];
  revision?: number;
  source?: string;
  v2Versions?: V2VersionManifest;
} | null> {
  const projJson = await fetch("/api/projects")
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!projJson || typeof projJson !== "object") {
    await syncV2Versions();
    return null;
  }
  const typed = projJson as {
    projects: StudioProject[];
    deletedProjectIds?: string[];
    revision?: number;
    source?: string;
    v2Versions?: V2VersionManifest;
  };
  if (typed.v2Versions) {
    applyV2VersionManifest(typed.v2Versions);
  } else {
    await syncV2Versions();
  }
  return typed;
}

/**
 * Posts targeted differential operations to /api/v2/sync/patch with optimistic
 * locking. Returns HTTP 409 conflict details cleanly without overwriting.
 */
export async function pushOpsToV2(
  ops: DiffSyncOp[],
  options?: { skipExpectedVersion?: boolean },
): Promise<{
  ok: boolean;
  status: number;
  bytesSent: number;
  conflict?: SyncConflictInfo;
  error?: string;
}> {
  if (ops.length === 0) {
    return { ok: true, status: 200, bytesSent: 0 };
  }
  const enrichedOps = ops.map((op) => {
    const key = makeVersionKey(op);
    const expectedVersion =
      !options?.skipExpectedVersion && key ? versionMap.get(key) : undefined;
    return expectedVersion ? { ...op, expectedVersion } : op;
  });

  const body = JSON.stringify({ ops: enrichedOps });
  const bytesSent = body.length;
  try {
    const res = await fetch("/api/v2/sync/patch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = {};
      }
    }
    if (res.status === 409) {
      return {
        ok: false,
        status: 409,
        bytesSent,
        conflict: {
          message:
            typeof json.error === "string" && json.error.trim()
              ? json.error
              : "تعارض إصدار: تم تعديل هذا العنصر في نافذة أو جلسة أخرى.",
          code: typeof json.code === "string" ? json.code : "CONFLICT",
          details:
            json.details && typeof json.details === "object"
              ? (json.details as Record<string, unknown>)
              : null,
        },
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        bytesSent,
        error:
          typeof json.error === "string" && json.error.trim()
            ? json.error
            : `تعذّرت مزامنة التعديلات مع النواة v2 (${res.status}).`,
      };
    }
    if (json.versions && typeof json.versions === "object") {
      for (const [key, ver] of Object.entries(json.versions as Record<string, unknown>)) {
        if (typeof ver === "number" && Number.isInteger(ver) && ver >= 1) {
          versionMap.set(key, ver);
        }
      }
    }
    return { ok: true, status: 200, bytesSent };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      bytesSent,
      error: err instanceof Error ? err.message : "انقطع الاتصال بالنواة v2.",
    };
  }
}

/**
 * Primary differential save facade used by App.tsx.
 * 1. Computes minimal diff (KB-scale instead of 2 MB full array).
 * 2. Applies atomically to v2 SQLite with optimistic-lock `409` protection.
 *    If a `409` occurs, aborts immediately without overwriting v1 or v2!
 * 3. Mirrors the confirmed change to v1 store so reloads / ExportModal / SSE
 *    stay 100% consistent during the phased transition.
 */
export async function saveProjectsDifferential(params: {
  prevProjects: StudioProject[];
  nextProjects: StudioProject[];
  baseRevision: number;
  deletedProjectIds: string[];
  forceOverwrite?: boolean;
}): Promise<AdapterSaveResult> {
  return withPersistLock(async () => {
    const { prevProjects, nextProjects, baseRevision, deletedProjectIds, forceOverwrite } = params;
    const diff = computeProjectDiff(prevProjects, nextProjects);

  if (!diff.hasStructuralProjectChange && diff.ops.length === 0) {
    return {
      ok: true,
      status: 200,
      mode: "noop",
      bytesSent: 0,
      savingsPct: 100,
    };
  }

  // Step 1: Write differential patch to v2 SQLite first with optimistic lock
  if (diff.ops.length > 0) {
    if (forceOverwrite) {
      await syncV2Versions();
    }
    const v2Res = await pushOpsToV2(diff.ops, { skipExpectedVersion: false });
    if (v2Res.status === 409 && v2Res.conflict) {
      return {
        ok: false,
        status: 409,
        mode: "v2-diff",
        bytesSent: v2Res.bytesSent,
        savingsPct: diff.savingsPct,
        conflict: v2Res.conflict,
      };
    }
  }

  // Step 2: Keep v1 mirror consistent for reload/SSE/ExportModal until Phase W
  const fullBody = JSON.stringify({
    projects: nextProjects,
    baseRevision,
    deletedProjectIds,
  });

  // Use tiny v1 patch-entity when only a few entities changed and no structural project change
  if (!diff.hasStructuralProjectChange && diff.ops.length > 0 && diff.ops.length <= 12) {
    let allPatched = true;
    let lastRev: number | undefined;
    let sentBytes = 0;

    for (const op of diff.ops) {
      const v1Kind =
        op.kind === "propCard" || op.kind === "subLandmark"
          ? null
          : op.kind;
      if (!v1Kind) {
        allPatched = false;
        break;
      }
      const patchBody = JSON.stringify({
        projectId: op.projectId,
        kind: v1Kind,
        entityId: op.entityId,
        chapterId: op.chapterId,
        patch: op.patch,
        upsert: Boolean(op.upsert),
      });
      if (patchBody.length > 180_000) {
        allPatched = false;
        break;
      }
      sentBytes += patchBody.length;
      const res = await fetch("/api/projects/patch-entity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: patchBody,
      });
      if (!res.ok) {
        allPatched = false;
        break;
      }
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        revision?: number;
        v2Synced?: boolean;
        v2Versions?: V2VersionManifest;
      } | null;
      if (!json?.ok) {
        allPatched = false;
        break;
      }
      if (json.v2Versions) {
        applyV2VersionManifest(json.v2Versions);
      }
      if (typeof json.revision === "number") lastRev = json.revision;
    }

    if (allPatched) {
      return {
        ok: true,
        status: 200,
        revision: lastRev,
        mode: "v2-diff",
        bytesSent: diff.payloadBytes + sentBytes,
        savingsPct: diff.savingsPct,
      };
    }
  }

  // Structural fallback (new/deleted project or large batch >12 ops)
  const res = await fetch("/api/projects", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: fullBody,
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      mode: "v1-full",
      bytesSent: fullBody.length,
      savingsPct: 0,
      error: `تعذّر حفظ التغييرات على الخادم (رمز ${res.status}).`,
    };
  }
  const json = (await res.json().catch(() => null)) as {
    revision?: number;
    mergedFromServer?: boolean;
    v2Versions?: V2VersionManifest;
  } | null;
  if (json?.v2Versions) {
    applyV2VersionManifest(json.v2Versions);
  } else {
    await syncV2Versions();
  }
    return {
      ok: true,
      status: 200,
      revision: typeof json?.revision === "number" ? json.revision : undefined,
      mergedFromServer: Boolean(json?.mergedFromServer),
      mode: "v1-full",
      bytesSent: fullBody.length,
      savingsPct: 0,
    };
  });
}
