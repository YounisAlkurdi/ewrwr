export interface V2CompiledPromptInfo {
  prompt: string;
  referenceUrls: string[];
  cacheKey: string;
  estimatedTokens: number;
}

export interface V2GenerationCheckResult {
  ok: boolean;
  skipped: boolean;
  reason?: string;
  budgetBlocked: boolean;
  budgetMessage: string | null;
  cachedPanels: Array<{ panelId: string; cacheKey: string; mediaUrl: string }>;
  blockedPanels: Array<{ panelId: string; orderIndex: number; score: number; errors: string[] }>;
  readyPanelIds: string[];
  compiledByPanelId: Record<string, V2CompiledPromptInfo>;
  estimatedTotalUsd: number;
}

export interface V2RecordOutcomeInput {
  projectId: string;
  chapterId?: string | null;
  panelId?: string;
  cacheKey: string;
  providerId: string;
  model: string;
  kind?: "text" | "image";
  outcome: "charged" | "cached" | "failed" | "blocked";
  mediaUrl?: string | null;
  costUsd?: number;
  savedUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  note?: string;
}

/**
 * Runs the zero-cost v2 pre-generation guard (preflight gate + content-hash cache + budget cap).
 * Degrades cleanly to `skipped: true` if v2 is unreachable or the project has not been migrated yet.
 */
export async function checkV2GenerationGuard(params: {
  projectId: string;
  chapterId: string;
  panelIds: string[];
  estimatedCostPerPanelUsd?: number;
  maxChars?: number;
  signal?: AbortSignal;
}): Promise<V2GenerationCheckResult> {
  const fallback: V2GenerationCheckResult = {
    ok: true,
    skipped: true,
    budgetBlocked: false,
    budgetMessage: null,
    cachedPanels: [],
    blockedPanels: [],
    readyPanelIds: params.panelIds,
    compiledByPanelId: {},
    estimatedTotalUsd: 0,
  };
  if (params.panelIds.length === 0) return fallback;
  try {
    const res = await fetch("/api/v2/generation/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: params.projectId,
        chapterId: params.chapterId,
        panelIds: params.panelIds,
        estimatedCostPerPanelUsd: params.estimatedCostPerPanelUsd ?? 0.04,
        maxChars: params.maxChars ?? 900,
      }),
      signal: params.signal,
    });
    if (!res.ok) return fallback;
    const raw = (await res.json()) as Partial<V2GenerationCheckResult>;
    return {
      ok: raw.ok ?? true,
      skipped: Boolean(raw.skipped),
      reason: raw.reason,
      budgetBlocked: Boolean(raw.budgetBlocked),
      budgetMessage: raw.budgetMessage ?? null,
      cachedPanels: Array.isArray(raw.cachedPanels) ? raw.cachedPanels : [],
      blockedPanels: Array.isArray(raw.blockedPanels) ? raw.blockedPanels : [],
      readyPanelIds: Array.isArray(raw.readyPanelIds) ? raw.readyPanelIds : params.panelIds,
      compiledByPanelId:
        raw.compiledByPanelId && typeof raw.compiledByPanelId === "object"
          ? raw.compiledByPanelId
          : {},
      estimatedTotalUsd: Number(raw.estimatedTotalUsd ?? 0),
    };
  } catch {
    return fallback;
  }
}

export interface V2AssetGuardResult {
  ok: boolean;
  skipped: boolean;
  budgetBlocked: boolean;
  budgetMessage: string | null;
  cachedKeys: Record<string, string>;
  estimatedTotalUsd: number;
}

/**
 * Checks v2 project budget cap and optional ContentHashCache keys before
 * generating character/environment/prop references, pose sheets, or Vision QC calls.
 */
export async function checkV2AssetGuard(params: {
  projectId: string;
  chapterId?: string | null;
  scope: "reference_generator" | "pose_bank_generator" | "vision_qc_gate" | "panel_ref_gate";
  kind?: "text" | "image";
  estimatedTotalUsd: number;
  cacheKeys?: string[];
  signal?: AbortSignal;
}): Promise<V2AssetGuardResult> {
  const fallback: V2AssetGuardResult = {
    ok: true,
    skipped: true,
    budgetBlocked: false,
    budgetMessage: null,
    cachedKeys: {},
    estimatedTotalUsd: params.estimatedTotalUsd,
  };
  if (!params.projectId) return fallback;
  try {
    const res = await fetch("/api/v2/generation/check-budget", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: params.projectId,
        chapterId: params.chapterId ?? null,
        scope: params.scope,
        kind: params.kind ?? "image",
        estimatedTotalUsd: params.estimatedTotalUsd,
        cacheKeys: params.cacheKeys ?? [],
      }),
      signal: params.signal,
    });
    if (!res.ok) return fallback;
    const raw = (await res.json()) as Partial<V2AssetGuardResult>;
    return {
      ok: raw.ok ?? true,
      skipped: Boolean(raw.skipped),
      budgetBlocked: Boolean(raw.budgetBlocked),
      budgetMessage: raw.budgetMessage ?? null,
      cachedKeys: raw.cachedKeys && typeof raw.cachedKeys === "object" ? raw.cachedKeys : {},
      estimatedTotalUsd: Number(raw.estimatedTotalUsd ?? params.estimatedTotalUsd),
    };
  } catch {
    return fallback;
  }
}

/**
 * Best-effort persistence of a generation outcome into v2 SQLite ContentHashCache
 * and CostLedger so repeat runs serve at $0 and spend/savings stay visible in UI.
 */
export async function recordV2GenerationOutcome(input: V2RecordOutcomeInput): Promise<void> {
  if (!input.projectId || !input.cacheKey) return;
  try {
    await fetch("/api/v2/generation/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    // Non-fatal telemetry/cache write
  }
}
