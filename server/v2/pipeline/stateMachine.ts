import { computeContentHash } from "../domain/entities";
import { InvariantViolationError, ValidationError } from "../domain/errors";

export const PIPELINE_STAGES = [
  "draft",
  "bible",
  "refs",
  "storyboard",
  "panels",
  "qa",
  "approved",
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export type JobStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped"
  | "cancelled";

export const STAGE_DEPENDENCIES: Record<PipelineStage, readonly PipelineStage[]> = {
  draft: [],
  bible: ["draft"],
  refs: ["bible"],
  storyboard: ["bible", "refs"],
  panels: ["storyboard", "refs"],
  qa: ["panels"],
  approved: ["qa"],
};

const ALLOWED_JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  pending: ["running", "skipped", "cancelled"],
  running: ["succeeded", "failed", "cancelled"],
  succeeded: ["pending", "skipped", "running"],
  failed: ["pending", "running", "cancelled"],
  skipped: ["pending", "running", "cancelled"],
  cancelled: ["pending", "running"],
};

export function assertPipelineStage(raw: unknown): PipelineStage {
  if (typeof raw === "string" && (PIPELINE_STAGES as readonly string[]).includes(raw)) {
    return raw as PipelineStage;
  }
  throw new ValidationError(`مرحلة الأتمتة غير صالحة: "${String(raw)}".`, {
    allowedStages: PIPELINE_STAGES,
  });
}

export function assertValidJobTransition(from: JobStatus, to: JobStatus, stage: PipelineStage): void {
  const allowed = ALLOWED_JOB_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new InvariantViolationError(
      `انتقال حالة غير مسموح في المرحلة "${stage}": من "${from}" إلى "${to}".`,
      { stage, from, to },
    );
  }
}

export function getStageIndex(stage: PipelineStage): number {
  return PIPELINE_STAGES.indexOf(stage);
}

/**
 * Returns the exact stage plus all downstream stages that transitively depend on it.
 * Used for surgical invalidation so editing a panel doesn't blow away the bible or refs.
 */
export function getDownstreamStages(rootStage: PipelineStage): PipelineStage[] {
  const visited = new Set<PipelineStage>([rootStage]);
  const queue: PipelineStage[] = [rootStage];
  while (queue.length > 0) {
    const current = queue.shift() as PipelineStage;
    for (const candidate of PIPELINE_STAGES) {
      if (visited.has(candidate)) continue;
      if (STAGE_DEPENDENCIES[candidate].includes(current)) {
        visited.add(candidate);
        queue.push(candidate);
      }
    }
  }
  return PIPELINE_STAGES.filter((s) => visited.has(s));
}

export interface StageStateSummary {
  stage: PipelineStage;
  status: JobStatus;
  inputHash: string;
}

/**
 * Enforces strict prerequisite completion and freshness before allowing a stage to execute.
 */
export function assertStagePrerequisitesSatisfied(
  stage: PipelineStage,
  stageStates: Partial<Record<PipelineStage, StageStateSummary>>,
): void {
  const deps = STAGE_DEPENDENCIES[stage];
  for (const dep of deps) {
    const depState = stageStates[dep];
    if (!depState || (depState.status !== "succeeded" && depState.status !== "skipped")) {
      throw new InvariantViolationError(
        `لا يمكن تشغيل المرحلة "${stage}" قبل اكتمال المرحلة السابقة "${dep}".`,
        { stage, missingDependency: dep, dependencyStatus: depState?.status ?? "pending" },
      );
    }
  }
}

/**
 * Canonical input hash for a stage based purely on its upstream dependency hashes
 * plus its own normalized local input payload.
 */
export function computeStageInputHash(
  stage: PipelineStage,
  localInput: Record<string, unknown>,
  upstreamHashes: Partial<Record<PipelineStage, string>>,
): string {
  const depsPayload: Record<string, string> = {};
  for (const dep of STAGE_DEPENDENCIES[stage]) {
    depsPayload[dep] = upstreamHashes[dep] ?? "";
  }
  const stableLocal: Record<string, unknown> = {};
  for (const k of Object.keys(localInput).sort()) {
    if (localInput[k] !== undefined) {
      stableLocal[k] = localInput[k];
    }
  }
  return computeContentHash(
    JSON.stringify({
      stage,
      deps: depsPayload,
      input: stableLocal,
    }),
  );
}

/**
 * Determines whether a persisted stage job is completely fresh and can be skipped (0 cost).
 */
export function canSkipStage(
  existing: { status: JobStatus; inputHash: string } | undefined,
  nextInputHash: string,
  forceRerun = false,
): boolean {
  if (forceRerun || !existing) return false;
  return (
    (existing.status === "succeeded" || existing.status === "skipped") &&
    existing.inputHash === nextInputHash
  );
}
