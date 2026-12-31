export interface V2Health {
  ok: boolean;
  engine: string;
  schemaVersion: number;
  dbMode: "memory" | "file";
  projectsCount: number;
  cacheEntries: number;
  recoveredJobsOnBoot: number;
}

export interface V2MigrationReport {
  projectsMigrated: number;
  chaptersMigrated: number;
  revisionsMigrated: number;
  charactersMigrated: number;
  outfitsMigrated: number;
  environmentsMigrated: number;
  subLandmarksMigrated: number;
  propCardsMigrated: number;
  panelsMigrated: number;
  worldFactsMigrated: number;
  motionRulesMigrated: number;
  skippedDeleted: number;
  repairedBubbles: number;
  dedupedSubLandmarks: number;
  dedupedProps: number;
  fixedEnvBindings: number;
  preservedCloudUrls: number;
  warnings: string[];
}

export interface V2ParityStats {
  id: string;
  title: string;
  chapters: number;
  panels: number;
  environments: number;
  propCards: number;
  cloudUrls: number;
}

export interface V2CompareResponse {
  ok: boolean;
  allInSync: boolean;
  v1ProjectsCount: number;
  v2ProjectsCount: number;
  projects: Array<{
    id: string;
    title: string;
    v1: V2ParityStats;
    v2: V2ParityStats | null;
    inSync: boolean;
  }>;
}

export interface V2CacheStats {
  totalEntries: number;
  hits: number;
  misses: number;
  coalesced: number;
  savedCalls: number;
}

export interface V2BudgetSummary {
  projectId: string;
  maxUsd: number | null;
  spentUsd: number;
  savedUsd: number;
  remainingUsd: number | null;
  chargedCalls: number;
  cachedCalls: number;
  failedCalls: number;
  blockedCalls: number;
}

export interface V2GateIssue {
  code: string;
  severity: "error" | "warning";
  message: string;
  fixHint: string;
}

export interface V2PreflightReport {
  projectId: string;
  chapterId: string;
  chapterNumber: number;
  totalPanels: number;
  readyPanels: number;
  blockedPanels: number;
  averageScore: number;
  totalEstimatedTokens: number;
  issueCountsByCode: Record<string, number>;
  panels: Array<{
    panelId: string;
    orderIndex: number;
    sceneIndex: number;
    canGenerate: boolean;
    score: number;
    errors: V2GateIssue[];
    warnings: V2GateIssue[];
    compiled: {
      prompt: string;
      referenceUrls: string[];
      cacheKey: string;
      estimatedTokens: number;
    };
  }>;
}

export interface V2ApiError extends Error {
  status?: number;
  code?: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`استجابة غير صالحة من الخادم (${res.status}).`);
    }
  }
  if (!res.ok) {
    const err = new Error(
      typeof data.error === "string" && data.error.trim()
        ? data.error
        : `فشل الطلب (${res.status}).`,
    ) as V2ApiError;
    err.status = res.status;
    err.code = typeof data.code === "string" ? data.code : undefined;
    throw err;
  }
  return data as T;
}

export function fetchV2Health(): Promise<V2Health> {
  return requestJson<V2Health>("/api/v2/health");
}

export function fetchV2MigrationCompare(): Promise<V2CompareResponse> {
  return requestJson<V2CompareResponse>("/api/v2/migration/compare");
}

export interface V2BenchmarkResponse {
  ok: boolean;
  v1: { readMs: number; bytes: number; projectsCount: number };
  v2: {
    listMs: number;
    listBytes: number;
    snapshotMs: number;
    snapshotBytes: number;
    singlePanelMs: number;
    singlePanelBytes: number;
    sampleProjectId: string | null;
  };
  payloadReductionPct: number | null;
}

export function fetchV2Benchmark(): Promise<V2BenchmarkResponse> {
  return requestJson<V2BenchmarkResponse>("/api/v2/migration/benchmark");
}

export function runV2MigrationDryRun(): Promise<{
  ok: boolean;
  dryRun: boolean;
  report: V2MigrationReport;
}> {
  return requestJson("/api/v2/migration/dry-run", { method: "POST" });
}

export function applyV2Migration(): Promise<{
  ok: boolean;
  applied: boolean;
  report: V2MigrationReport;
}> {
  return requestJson("/api/v2/migration/apply", {
    method: "POST",
    body: JSON.stringify({ confirm: true }),
  });
}

export async function fetchV2CacheStats(): Promise<V2CacheStats> {
  const res = await requestJson<{ stats: V2CacheStats }>("/api/v2/cache/stats");
  return res.stats;
}

export async function fetchV2Budget(projectId: string): Promise<V2BudgetSummary> {
  const res = await requestJson<{ budget: V2BudgetSummary }>(
    `/api/v2/projects/${encodeURIComponent(projectId)}/budget`,
  );
  return res.budget;
}

export async function updateV2Budget(projectId: string, maxUsd: number): Promise<V2BudgetSummary> {
  const res = await requestJson<{ budget: V2BudgetSummary }>(
    `/api/v2/projects/${encodeURIComponent(projectId)}/budget`,
    {
      method: "PUT",
      body: JSON.stringify({ maxUsd }),
    },
  );
  return res.budget;
}

export interface V2CutoverStatus {
  ok: boolean;
  readyForReadOnlyV1Archive: boolean;
  allInSync: boolean;
  v1Bytes: number;
  v2DbBytes: number;
  cacheEntries: number;
  ledgerSpentUsd: number;
  samplePreflight: {
    projectId: string;
    chapterId: string;
    averageScore: number;
    readyPanels: number;
    blockedPanels: number;
    hasObjectObjectLeak: boolean;
  } | null;
  remainingV1Dependencies: string[];
  checks: Array<{
    id: string;
    label: string;
    passed: boolean;
    detail: string;
  }>;
}

export function fetchV2CutoverStatus(): Promise<V2CutoverStatus> {
  return requestJson<V2CutoverStatus>("/api/v2/cutover/status");
}

export async function fetchV2Preflight(
  projectId: string,
  chapterId: string,
  maxChars = 1350,
): Promise<V2PreflightReport> {
  const res = await requestJson<{ preflight: V2PreflightReport }>(
    `/api/v2/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/preflight?maxChars=${maxChars}`,
  );
  return res.preflight;
}

export type V2PipelineStage =
  | "draft"
  | "bible"
  | "refs"
  | "storyboard"
  | "panels"
  | "qa"
  | "approved";

export type V2JobStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped"
  | "cancelled";

export interface V2PipelineStageState {
  stage: V2PipelineStage;
  status: V2JobStatus;
  inputHash: string;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  updatedAt: string | null;
}

export interface V2ChapterPipelineStatus {
  projectId: string;
  chapterId: string;
  stages: V2PipelineStageState[];
}

export async function fetchV2ChapterPipeline(
  projectId: string,
  chapterId: string,
): Promise<V2ChapterPipelineStatus> {
  const res = await requestJson<{ pipeline: V2ChapterPipelineStatus }>(
    `/api/v2/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pipeline`,
  );
  return res.pipeline;
}

export async function recordV2PipelineStage(
  projectId: string,
  chapterId: string,
  payload: {
    stage: V2PipelineStage;
    status: V2JobStatus;
    inputHash?: string;
    errorCode?: string | null;
    errorMessage?: string | null;
  },
): Promise<V2ChapterPipelineStatus> {
  const res = await requestJson<{ ok: boolean; pipeline: V2ChapterPipelineStatus }>(
    `/api/v2/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pipeline/record`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return res.pipeline;
}

