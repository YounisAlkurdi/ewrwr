import crypto from "node:crypto";
import { nowIso } from "../domain/entities";
import {
  ConflictError,
  DomainError,
  InvariantViolationError,
  NotFoundError,
  ValidationError,
} from "../domain/errors";
import type { StudioRepository } from "../repositories/studioRepository";
import {
  PIPELINE_STAGES,
  type JobStatus,
  type PipelineStage,
  assertPipelineStage,
  assertStagePrerequisitesSatisfied,
  assertValidJobTransition,
  canSkipStage,
  computeStageInputHash,
  getDownstreamStages,
} from "./stateMachine";

export interface JobRecord {
  id: string;
  projectId: string;
  chapterId: string;
  stage: PipelineStage;
  status: JobStatus;
  inputHash: string;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  updatedAt: string;
}

export class PipelineStepError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, code: string, retryable: boolean) {
    super(message);
    this.name = "PipelineStepError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type StageHandler = (ctx: {
  projectId: string;
  chapterId: string;
  stage: PipelineStage;
  inputHash: string;
  attempt: number;
  signal?: AbortSignal;
}) => Promise<Record<string, unknown> | void>;

export interface RunPipelineOptions {
  projectId: string;
  chapterId: string;
  /** Local inputs per stage (changes to a stage hash cascade only downstream). */
  stageInputs?: Partial<Record<PipelineStage, Record<string, unknown>>>;
  /** Optional subset of stages to run; defaults to all 7 in strict topological order. */
  targetStage?: PipelineStage;
  forceStages?: PipelineStage[];
  maxAttempts?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  handlers: Partial<Record<PipelineStage, StageHandler>>;
}

export interface RunPipelineReport {
  projectId: string;
  chapterId: string;
  executedStages: PipelineStage[];
  skippedStages: PipelineStage[];
  failedStage: PipelineStage | null;
  cancelled: boolean;
  jobs: JobRecord[];
}

interface JobRow {
  id: string;
  project_id: string;
  chapter_id: string;
  stage: string;
  status: string;
  input_hash: string;
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  updated_at: string;
}

function mapJob(row: JobRow): JobRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    chapterId: row.chapter_id,
    stage: row.stage as PipelineStage,
    status: row.status as JobStatus,
    inputHash: row.input_hash,
    attempts: row.attempts,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    updatedAt: row.updated_at,
  };
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyError(err: unknown): { code: string; message: string; retryable: boolean } {
  if (err instanceof PipelineStepError) {
    return { code: err.code, message: err.message, retryable: err.retryable };
  }
  if (err instanceof DomainError) {
    return { code: err.code, message: err.message, retryable: false };
  }
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  const isTransient =
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("econnreset") ||
    lower.includes("503") ||
    lower.includes("502") ||
    lower.includes("temporarily");
  return {
    code: isTransient ? "TRANSIENT_ERROR" : "NON_RETRYABLE_ERROR",
    message,
    retryable: isTransient,
  };
}

/**
 * Crash-safe, idempotent SQLite Job Runner enforcing the Phase 2 state machine.
 * - Single-flight per chapter prevents accidental double-click double-spending.
 * - Skips succeeded stages with identical input_hash (zero wasted LLM/image calls).
 * - Retries transient failures with backoff; fails fast on permanent errors.
 * - Recovers stuck `running` jobs after server restarts cleanly.
 */
export class JobRunner {
  private readonly repo: StudioRepository;
  private readonly activeChapters = new Set<string>();

  constructor(repo: StudioRepository) {
    this.repo = repo;
  }

  private assertLiveChapter(projectId: string, chapterId: string): void {
    const row = this.repo.db
      .prepare(`SELECT id, project_id, deleted_at FROM chapters WHERE id = ?`)
      .get(chapterId) as { id?: string; project_id?: string; deleted_at?: string | null } | undefined;
    if (!row?.id) {
      throw new NotFoundError("الفصل غير موجود.", { chapterId });
    }
    if (row.deleted_at) {
      throw new InvariantViolationError("لا يمكن تشغيل الأتمتة على فصل محذوف.", { chapterId });
    }
    if (row.project_id !== projectId) {
      throw new InvariantViolationError("الفصل لا ينتمي للمشروع المحدد.", { projectId, chapterId });
    }
  }

  listChapterJobs(projectId: string, chapterId: string): JobRecord[] {
    this.assertLiveChapter(projectId, chapterId);
    const rows = this.repo.db
      .prepare(
        `SELECT id, project_id, chapter_id, stage, status, input_hash, attempts, error_code, error_message, updated_at
         FROM jobs WHERE project_id = ? AND chapter_id = ?`,
      )
      .all(projectId, chapterId) as unknown as JobRow[];
    const byStage = new Map<PipelineStage, JobRecord>();
    for (const r of rows) {
      const mapped = mapJob(r);
      byStage.set(mapped.stage, mapped);
    }
    return PIPELINE_STAGES.filter((s) => byStage.has(s)).map((s) => byStage.get(s) as JobRecord);
  }

  getChapterPipelineStatus(projectId: string, chapterId: string): {
    projectId: string;
    chapterId: string;
    stages: Array<{
      stage: PipelineStage;
      status: JobStatus;
      inputHash: string;
      attempts: number;
      errorCode: string | null;
      errorMessage: string | null;
      updatedAt: string | null;
    }>;
  } {
    const jobs = this.listChapterJobs(projectId, chapterId);
    const byStage = new Map(jobs.map((j) => [j.stage, j]));
    return {
      projectId,
      chapterId,
      stages: PIPELINE_STAGES.map((stage) => {
        const j = byStage.get(stage);
        return {
          stage,
          status: j?.status ?? "pending",
          inputHash: j?.inputHash ?? "",
          attempts: j?.attempts ?? 0,
          errorCode: j?.errorCode ?? null,
          errorMessage: j?.errorMessage ?? null,
          updatedAt: j?.updatedAt ?? null,
        };
      }),
    };
  }

  private getOrCreateJob(projectId: string, chapterId: string, stage: PipelineStage): JobRecord {
    const existing = this.repo.db
      .prepare(
        `SELECT id, project_id, chapter_id, stage, status, input_hash, attempts, error_code, error_message, updated_at
         FROM jobs WHERE project_id = ? AND chapter_id = ? AND stage = ?`,
      )
      .get(projectId, chapterId, stage) as unknown as JobRow | undefined;
    if (existing) return mapJob(existing);

    const id = `job-${crypto.randomUUID().slice(0, 12)}`;
    const now = nowIso();
    this.repo.db
      .prepare(
        `INSERT INTO jobs (id, project_id, chapter_id, stage, status, input_hash, attempts, error_code, error_message, updated_at)
         VALUES (?, ?, ?, ?, 'pending', '', 0, NULL, NULL, ?)`,
      )
      .run(id, projectId, chapterId, stage, now);
    return {
      id,
      projectId,
      chapterId,
      stage,
      status: "pending",
      inputHash: "",
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      updatedAt: now,
    };
  }

  private transitionJob(
    job: JobRecord,
    nextStatus: JobStatus,
    patch: {
      inputHash?: string;
      attempts?: number;
      errorCode?: string | null;
      errorMessage?: string | null;
    } = {},
  ): JobRecord {
    assertValidJobTransition(job.status, nextStatus, job.stage);
    const updatedAt = nowIso();
    const inputHash = patch.inputHash ?? job.inputHash;
    const attempts = patch.attempts ?? job.attempts;
    const errorCode = patch.errorCode !== undefined ? patch.errorCode : job.errorCode;
    const errorMessage = patch.errorMessage !== undefined ? patch.errorMessage : job.errorMessage;
    this.repo.db
      .prepare(
        `UPDATE jobs
         SET status = ?, input_hash = ?, attempts = ?, error_code = ?, error_message = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nextStatus, inputHash, attempts, errorCode, errorMessage, updatedAt, job.id);
    return {
      ...job,
      status: nextStatus,
      inputHash,
      attempts,
      errorCode,
      errorMessage,
      updatedAt,
    };
  }

  /**
   * Invalidates a stage and all downstream dependent stages while leaving upstream stages intact.
   */
  invalidateStage(projectId: string, chapterId: string, stageRaw: PipelineStage): PipelineStage[] {
    this.assertLiveChapter(projectId, chapterId);
    const stage = assertPipelineStage(stageRaw);
    const affected = getDownstreamStages(stage);
    const now = nowIso();

    this.repo.withTransaction(() => {
      for (const s of affected) {
        this.repo.db
          .prepare(
            `UPDATE jobs
             SET status = 'pending', error_code = NULL, error_message = NULL, updated_at = ?
             WHERE project_id = ? AND chapter_id = ? AND stage = ?`,
          )
          .run(now, projectId, chapterId, s);
      }
      this.repo.logAudit(
        projectId,
        "pipeline",
        chapterId,
        "update",
        null,
        `invalidate=${affected.join(",")}`,
      );
    });
    return affected;
  }

  /**
   * Records live telemetry emitted by the studio workflow DAG runner directly
   * into the chapter's SQLite `jobs` row without enforcing batch prerequisites.
   */
  recordExternalStageStatus(params: {
    projectId: string;
    chapterId: string;
    stage: PipelineStage;
    status: JobStatus;
    inputHash?: string;
    errorCode?: string | null;
    errorMessage?: string | null;
  }): JobRecord {
    this.assertLiveChapter(params.projectId, params.chapterId);
    const stage = assertPipelineStage(params.stage);
    const allowedStatuses = new Set<JobStatus>([
      "pending",
      "running",
      "succeeded",
      "failed",
      "skipped",
      "cancelled",
    ]);
    if (!allowedStatuses.has(params.status)) {
      throw new ValidationError(`حالة مرحلة غير صالحة: "${String(params.status)}".`);
    }
    const existing = this.getOrCreateJob(params.projectId, params.chapterId, stage);
    const nextAttempts =
      params.status === "running" ? existing.attempts + 1 : existing.attempts;
    const updatedAt = nowIso();
    const inputHash =
      typeof params.inputHash === "string" ? params.inputHash : existing.inputHash;
    const errorCode =
      params.status === "succeeded" || params.status === "skipped" || params.status === "running"
        ? null
        : params.errorCode !== undefined
          ? params.errorCode
          : existing.errorCode;
    const errorMessage =
      params.status === "succeeded" || params.status === "skipped" || params.status === "running"
        ? null
        : params.errorMessage !== undefined
          ? params.errorMessage
          : existing.errorMessage;
    this.repo.db
      .prepare(
        `UPDATE jobs
         SET status = ?, input_hash = ?, attempts = ?, error_code = ?, error_message = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(params.status, inputHash, nextAttempts, errorCode, errorMessage, updatedAt, existing.id);
    return {
      ...existing,
      status: params.status,
      inputHash,
      attempts: nextAttempts,
      errorCode,
      errorMessage,
      updatedAt,
    };
  }

  /**
   * Marks any stuck `running` jobs (e.g. after a crash or server restart) as `failed`
   * with `CRASH_RECOVERED` so the user can resume from the exact interrupted stage.
   */
  recoverStuckJobs(projectId?: string, maxAgeMs = 0): JobRecord[] {
    const cutoffMs = Date.now() - Math.max(0, maxAgeMs);
    const rows = (
      projectId
        ? this.repo.db
            .prepare(
              `SELECT id, project_id, chapter_id, stage, status, input_hash, attempts, error_code, error_message, updated_at
               FROM jobs WHERE status = 'running' AND project_id = ?`,
            )
            .all(projectId)
        : this.repo.db
            .prepare(
              `SELECT id, project_id, chapter_id, stage, status, input_hash, attempts, error_code, error_message, updated_at
               FROM jobs WHERE status = 'running'`,
            )
            .all()
    ) as unknown as JobRow[];

    const recovered: JobRecord[] = [];
    this.repo.withTransaction(() => {
      for (const r of rows) {
        const job = mapJob(r);
        const updatedMs = Date.parse(job.updatedAt);
        if (maxAgeMs > 0 && Number.isFinite(updatedMs) && updatedMs > cutoffMs) {
          continue;
        }
        const next = this.transitionJob(job, "failed", {
          errorCode: "CRASH_RECOVERED",
          errorMessage: "توقفت المهمة أثناء إعادة تشغيل الخادم؛ يمكنك الاستئناف من هذه المرحلة مباشرةً.",
        });
        recovered.push(next);
      }
    });
    return recovered;
  }

  /**
   * Runs a single stage directly — enforces state machine prerequisite guards!
   */
  async runSingleStage(options: {
    projectId: string;
    chapterId: string;
    stage: PipelineStage;
    localInput?: Record<string, unknown>;
    force?: boolean;
    maxAttempts?: number;
    backoffMs?: number;
    sleep?: (ms: number) => Promise<void>;
    signal?: AbortSignal;
    handler: StageHandler;
  }): Promise<JobRecord> {
    this.assertLiveChapter(options.projectId, options.chapterId);
    const stage = assertPipelineStage(options.stage);
    const lockKey = `${options.projectId}:${options.chapterId}`;
    if (this.activeChapters.has(lockKey)) {
      throw new ConflictError("خط الأتمتة يعمل حالياً على هذا الفصل. انتظر حتى ينتهي.", {
        projectId: options.projectId,
        chapterId: options.chapterId,
      });
    }

    this.activeChapters.add(lockKey);
    try {
      const existingList = this.listChapterJobs(options.projectId, options.chapterId);
      const stateMap: Partial<Record<PipelineStage, { stage: PipelineStage; status: JobStatus; inputHash: string }>> = {};
      const hashMap: Partial<Record<PipelineStage, string>> = {};
      for (const j of existingList) {
        stateMap[j.stage] = { stage: j.stage, status: j.status, inputHash: j.inputHash };
        hashMap[j.stage] = j.inputHash;
      }
      assertStagePrerequisitesSatisfied(stage, stateMap);

      const inputHash = computeStageInputHash(stage, options.localInput ?? {}, hashMap);
      return await this.executeOneStage({
        projectId: options.projectId,
        chapterId: options.chapterId,
        stage,
        inputHash,
        force: Boolean(options.force),
        maxAttempts: options.maxAttempts ?? 3,
        backoffMs: options.backoffMs ?? 0,
        sleep: options.sleep ?? defaultSleep,
        signal: options.signal,
        handler: options.handler,
      });
    } finally {
      this.activeChapters.delete(lockKey);
    }
  }

  /**
   * Executes the deterministic pipeline from `draft` up to `targetStage` (default: `approved`).
   * - Idempotent: unchanged stages are skipped without invoking handlers (0 cost).
   * - Partial rerun: changing an upstream stage invalidates & reruns ONLY downstream stages.
   * - Failure stops downstream stages cleanly while preserving all succeeded earlier stages.
   */
  async runPipeline(options: RunPipelineOptions): Promise<RunPipelineReport> {
    this.assertLiveChapter(options.projectId, options.chapterId);
    const lockKey = `${options.projectId}:${options.chapterId}`;
    if (this.activeChapters.has(lockKey)) {
      throw new ConflictError("خط الأتمتة يعمل حالياً على هذا الفصل. انتظر حتى ينتهي.", {
        projectId: options.projectId,
        chapterId: options.chapterId,
      });
    }

    const target = options.targetStage ? assertPipelineStage(options.targetStage) : "approved";
    const targetIdx = PIPELINE_STAGES.indexOf(target);
    const stagesToProcess = PIPELINE_STAGES.slice(0, targetIdx + 1);
    const forceSet = new Set<PipelineStage>(options.forceStages ?? []);
    const maxAttempts = Math.max(1, Math.min(6, options.maxAttempts ?? 3));
    const backoffMs = Math.max(0, options.backoffMs ?? 0);
    const sleep = options.sleep ?? defaultSleep;

    this.activeChapters.add(lockKey);
    try {
      const executedStages: PipelineStage[] = [];
      const skippedStages: PipelineStage[] = [];
      const hashMap: Partial<Record<PipelineStage, string>> = {};
      let failedStage: PipelineStage | null = null;
      let cancelled = false;

      for (const stage of stagesToProcess) {
        if (options.signal?.aborted) {
          const job = this.getOrCreateJob(options.projectId, options.chapterId, stage);
          if (job.status === "pending" || job.status === "failed" || job.status === "skipped") {
            this.transitionJob(job, "cancelled", {
              errorCode: "CANCELLED",
              errorMessage: "تم إلغاء خط الأتمتة من المستخدم.",
            });
          }
          cancelled = true;
          break;
        }

        const handler = options.handlers[stage];
        if (!handler) {
          throw new InvariantViolationError(`لا يوجد معالج (handler) معرّف للمرحلة "${stage}".`, { stage });
        }

        const localInput = options.stageInputs?.[stage] ?? {};
        const nextInputHash = computeStageInputHash(stage, localInput, hashMap);
        const existingJob = this.getOrCreateJob(options.projectId, options.chapterId, stage);

        const isFresh = canSkipStage(existingJob, nextInputHash, forceSet.has(stage));
        if (isFresh) {
          if (existingJob.status === "succeeded") {
            this.transitionJob(existingJob, "skipped", { inputHash: nextInputHash });
          }
          skippedStages.push(stage);
          hashMap[stage] = nextInputHash;
          continue;
        }

        // Hash changed or forced: mark downstream jobs pending before executing so stale approvals never linger!
        if (existingJob.inputHash && existingJob.inputHash !== nextInputHash) {
          for (const ds of getDownstreamStages(stage).slice(1)) {
            const dsJob = this.getOrCreateJob(options.projectId, options.chapterId, ds);
            if (dsJob.status !== "pending") {
              this.transitionJob(dsJob, "pending", { errorCode: null, errorMessage: null });
            }
          }
        }

        const resultJob = await this.executeOneStage({
          projectId: options.projectId,
          chapterId: options.chapterId,
          stage,
          inputHash: nextInputHash,
          force: true,
          maxAttempts,
          backoffMs,
          sleep,
          signal: options.signal,
          handler,
        });

        if (resultJob.status === "cancelled") {
          cancelled = true;
          break;
        }
        if (resultJob.status === "failed") {
          failedStage = stage;
          break;
        }
        executedStages.push(stage);
        hashMap[stage] = nextInputHash;
      }

      return {
        projectId: options.projectId,
        chapterId: options.chapterId,
        executedStages,
        skippedStages,
        failedStage,
        cancelled,
        jobs: this.listChapterJobs(options.projectId, options.chapterId),
      };
    } finally {
      this.activeChapters.delete(lockKey);
    }
  }

  private async executeOneStage(params: {
    projectId: string;
    chapterId: string;
    stage: PipelineStage;
    inputHash: string;
    force: boolean;
    maxAttempts: number;
    backoffMs: number;
    sleep: (ms: number) => Promise<void>;
    signal?: AbortSignal;
    handler: StageHandler;
  }): Promise<JobRecord> {
    let job = this.getOrCreateJob(params.projectId, params.chapterId, params.stage);
    if (canSkipStage(job, params.inputHash, params.force)) {
      if (job.status === "succeeded") {
        job = this.transitionJob(job, "skipped", { inputHash: params.inputHash });
      }
      return job;
    }

    // Reset attempt counter when running a fresh inputHash or retrying from non-running state
    let attempts = 0;
    for (let i = 1; i <= params.maxAttempts; i += 1) {
      if (params.signal?.aborted) {
        return this.transitionJob(job, "cancelled", {
          inputHash: params.inputHash,
          attempts,
          errorCode: "CANCELLED",
          errorMessage: "تم الإلغاء قبل تنفيذ المحاولة.",
        });
      }

      attempts = i;
      job = this.transitionJob(job, "running", {
        inputHash: params.inputHash,
        attempts,
        errorCode: null,
        errorMessage: null,
      });

      try {
        await params.handler({
          projectId: params.projectId,
          chapterId: params.chapterId,
          stage: params.stage,
          inputHash: params.inputHash,
          attempt: i,
          signal: params.signal,
        });

        if (params.signal?.aborted) {
          return this.transitionJob(job, "cancelled", {
            inputHash: params.inputHash,
            attempts,
            errorCode: "CANCELLED",
            errorMessage: "تم الإلغاء أثناء تنفيذ المرحلة.",
          });
        }

        const done = this.transitionJob(job, "succeeded", {
          inputHash: params.inputHash,
          attempts,
          errorCode: null,
          errorMessage: null,
        });
        this.repo.logAudit(
          params.projectId,
          "pipeline",
          params.chapterId,
          "update",
          attempts,
          `stage=${params.stage} status=succeeded hash=${params.inputHash}`,
        );
        return done;
      } catch (err) {
        const info = classifyError(err);
        if (params.signal?.aborted) {
          return this.transitionJob(job, "cancelled", {
            inputHash: params.inputHash,
            attempts,
            errorCode: "CANCELLED",
            errorMessage: "تم الإلغاء أثناء المحاولة.",
          });
        }

        job = this.transitionJob(job, "failed", {
          inputHash: params.inputHash,
          attempts,
          errorCode: info.code,
          errorMessage: info.message,
        });

        const shouldRetry = info.retryable && i < params.maxAttempts;
        if (!shouldRetry) {
          return job;
        }
        await params.sleep(params.backoffMs * i);
      }
    }

    return job;
  }
}
