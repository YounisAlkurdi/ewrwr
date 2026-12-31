import assert from "node:assert/strict";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { ContentHashCache, buildCacheKey } from "./cache/contentHashCache";
import { ConflictError, InvariantViolationError, NotFoundError, ValidationError } from "./domain/errors";
import { JobRunner, PipelineStepError } from "./pipeline/jobRunner";
import {
  PIPELINE_STAGES,
  type PipelineStage,
  assertValidJobTransition,
  getDownstreamStages,
} from "./pipeline/stateMachine";
import { StudioRepository } from "./repositories/studioRepository";
import { createPipelineRouter } from "./routes/createPipelineRouter";

function createTempDbPath(prefix: string): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  return { dir, dbPath: path.join(dir, "studio-v2-p2.sqlite") };
}

function seedProjectAndChapter(repo: StudioRepository): { projectId: string; chapterId: string } {
  const project = repo.createProject({ id: "proj-p2", title: "تحقيق الساعة الصفرية" });
  const chapter = repo.createChapter({
    id: "ch-p2-0",
    projectId: project.id,
    number: 0,
    title: "الفصل الصفري — التمهيد",
  });
  return { projectId: project.id, chapterId: chapter.id };
}

function makeRecordingHandlers(calls: PipelineStage[], overrides: Partial<Record<PipelineStage, () => Promise<void>>> = {}) {
  const handlers: Partial<Record<PipelineStage, () => Promise<void>>> = {};
  for (const stage of PIPELINE_STAGES) {
    handlers[stage] = async () => {
      calls.push(stage);
      if (overrides[stage]) {
        await overrides[stage]!();
      }
    };
  }
  return handlers;
}

async function withHttpServer(
  runner: JobRunner,
  cache: ContentHashCache,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use("/api/v2", createPipelineRouter(runner, cache));
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const addr = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${addr.port}/api/v2`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe("المرحلة 2 — تدفق الأتمتة الكامل وتوفير التكلفة (E2E Flow & Zero-Cost Idempotency)", () => {
  it("ينفذ المراحل الـ7 بالترتيب الصارم، وعند إعادة التشغيل بنفس المدخلات يصرف 0 نداءات (skipped 100%)", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);
      const callsRun1: PipelineStage[] = [];
      const stageInputs = {
        draft: { text: "نص الفصل الصفري" },
        bible: { extractorVersion: 2 },
        refs: { style: "manhwa-noir" },
        storyboard: { panelCount: 17 },
        panels: { model: "img-v2" },
        qa: { rulesVersion: 1 },
        approved: { reviewer: "manual" },
      };

      const run1 = await runner.runPipeline({
        projectId,
        chapterId,
        stageInputs,
        handlers: makeRecordingHandlers(callsRun1),
      });

      assert.deepEqual(callsRun1, [...PIPELINE_STAGES]);
      assert.deepEqual(run1.executedStages, [...PIPELINE_STAGES]);
      assert.deepEqual(run1.skippedStages, []);
      assert.equal(run1.failedStage, null);
      assert.equal(run1.cancelled, false);

      // Re-run with identical inputs -> 0 handler invocations!
      const callsRun2: PipelineStage[] = [];
      const run2 = await runner.runPipeline({
        projectId,
        chapterId,
        stageInputs,
        handlers: makeRecordingHandlers(callsRun2),
      });

      assert.deepEqual(callsRun2, [], "لا يجب تنفيذ أي مرحلة مدفوعة عند ثبات البصمة");
      assert.deepEqual(run2.executedStages, []);
      assert.deepEqual(run2.skippedStages, [...PIPELINE_STAGES]);
    } finally {
      repo.close();
    }
  });

  it("التحديث الجراحي: تعديل مدخل storyboard يعيد تشغيل storyboard→panels→qa→approved فقط ولا يمس draft/bible/refs", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);
      const baseInputs = {
        draft: { text: "النص الأصلي" },
        bible: { v: 1 },
        refs: { palette: "noir" },
        storyboard: { panelCount: 17 },
        panels: { quality: "high" },
        qa: { strict: true },
        approved: { mode: "auto" },
      };

      await runner.runPipeline({
        projectId,
        chapterId,
        stageInputs: baseInputs,
        handlers: makeRecordingHandlers([]),
      });

      // Change ONLY storyboard input
      const rerunCalls: PipelineStage[] = [];
      const rerun = await runner.runPipeline({
        projectId,
        chapterId,
        stageInputs: { ...baseInputs, storyboard: { panelCount: 18 } },
        handlers: makeRecordingHandlers(rerunCalls),
      });

      assert.deepEqual(rerun.skippedStages, ["draft", "bible", "refs"]);
      assert.deepEqual(rerun.executedStages, ["storyboard", "panels", "qa", "approved"]);
      assert.deepEqual(rerunCalls, ["storyboard", "panels", "qa", "approved"]);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 2 — كاش البصمة ودمج الطلبات المتزامنة (Content-Hash Cache & Single-Flight)", () => {
  it("ينتج نفس المفتاح مع اختلاف ترتيب الحقول والتشكيل العربي ويدمج 5 طلبات متزامنة في نداء واحد فقط", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const cache = new ContentHashCache(repo.db);

      const keyA = buildCacheKey({
        kind: "Panel",
        model: "IMG-V2",
        version: 1,
        prompt: "ساعة الجيب على الطاولة",
        refs: ["env-2", "env-1", "env-1"],
        params: { width: 800, height: 1200, seed: 42 },
      });
      const keyB = buildCacheKey({
        kind: "panel",
        model: "img-v2",
        version: 1,
        prompt: "سَاعَةُ   الجيب\u200B علي الطاوله",
        refs: ["env-1", "env-2"],
        params: { seed: 42, height: 1200, width: 800 },
      });
      assert.equal(keyA, keyB, "يجب تطابق البصمة رغم اختلاف الترتيب والتشكيل والمسافات");

      let expensiveComputeCalls = 0;
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          cache.getOrCompute(keyA, "panel", async () => {
            expensiveComputeCalls += 1;
            await new Promise((r) => setTimeout(r, 25));
            return {
              payload: { seed: 42, tokens: 120 },
              mediaUrl: "https://res.cloudinary.com/demo/image/upload/panel-cached.png",
            };
          }),
        ),
      );

      assert.equal(expensiveComputeCalls, 1, "يجب تنفيذ النداء المكلف مرة واحدة فقط");
      assert.equal(results.filter((r) => r.source === "computed").length, 1);
      assert.equal(results.filter((r) => r.source === "coalesced").length, 4);
      assert.equal(cache.stats().savedCalls, 4);

      // Next call hits SQLite cache directly
      const cached = await cache.getOrCompute(keyB, "panel", async () => {
        expensiveComputeCalls += 1;
        return { payload: {} };
      });
      assert.equal(cached.source, "cache");
      assert.equal(expensiveComputeCalls, 1);
      assert.equal(cache.stats().hits, 1);
      assert.equal(cache.stats().savedCalls, 5);
    } finally {
      repo.close();
    }
  });

  it("لا يسمّم الكاش عند فشل الحساب ويحرر القفل للمحاولة التالية + يرفض روابط javascript: الخبيثة", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const cache = new ContentHashCache(repo.db);
      const key = buildCacheKey({ kind: "prompt", prompt: "محاولة تفشل أولاً" });

      await assert.rejects(
        () =>
          cache.getOrCompute(key, "prompt", async () => {
            throw new Error("provider 503");
          }),
        /provider 503/,
      );
      assert.equal(cache.get(key), null, "لا يجب حفظ نتيجة فاشلة في الكاش");

      const retry = await cache.getOrCompute(key, "prompt", async () => ({
        payload: { ok: true },
      }));
      assert.equal(retry.source, "computed");
      assert.deepEqual(retry.entry.payload, { ok: true });

      assert.throws(
        () =>
          cache.set({
            cacheKey: "bad-url-key",
            kind: "panel",
            payload: {},
            mediaUrl: "javascript:alert(1)",
          }),
        (err: unknown) => err instanceof ValidationError,
      );
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 2 — إعادة المحاولة، الفشل السريع، والاستئناف (Retry, Fail-Fast & Resume)", () => {
  it("يعيد المحاولة عند خطأ مؤقت (429/503) وينجح في المحاولة 3 مع تسجيل Backoff، ويفشل فوراً عند خطأ دائم (محاولة 1 فقط)", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);
      const sleepDelays: number[] = [];
      let panelsAttempt = 0;

      const report = await runner.runPipeline({
        projectId,
        chapterId,
        backoffMs: 100,
        sleep: async (ms) => {
          sleepDelays.push(ms);
        },
        maxAttempts: 3,
        handlers: makeRecordingHandlers([], {
          panels: async () => {
            panelsAttempt += 1;
            if (panelsAttempt < 3) {
              throw new PipelineStepError("429 rate limit", "RATE_LIMIT", true);
            }
          },
        }),
      });

      assert.equal(report.failedStage, null);
      assert.equal(panelsAttempt, 3);
      assert.deepEqual(sleepDelays, [100, 200]);
      const panelsJob = report.jobs.find((j) => j.stage === "panels");
      assert.equal(panelsJob?.status, "succeeded");
      assert.equal(panelsJob?.attempts, 3);

      // Now test permanent non-retryable error (CONTENT_POLICY) -> MUST fail fast on attempt 1!
      const p2 = repo.createProject({ id: "proj-perm", title: "اختبار الفشل السريع" });
      const ch2 = repo.createChapter({ id: "ch-perm", projectId: p2.id, number: 0, title: "تمهيد" });
      let permCalls = 0;
      const permReport = await runner.runPipeline({
        projectId: p2.id,
        chapterId: ch2.id,
        maxAttempts: 4,
        handlers: makeRecordingHandlers([], {
          refs: async () => {
            permCalls += 1;
            throw new PipelineStepError("محتوى مخالف للسياسة", "CONTENT_POLICY", false);
          },
        }),
      });

      assert.equal(permCalls, 1, "ممنوع إعادة المحاولة على خطأ دائم (توفير التكلفة)");
      assert.equal(permReport.failedStage, "refs");
      assert.deepEqual(permReport.executedStages, ["draft", "bible"]);
      assert.equal(permReport.jobs.find((j) => j.stage === "refs")?.attempts, 1);
      assert.equal(permReport.jobs.find((j) => j.stage === "storyboard"), undefined);
    } finally {
      repo.close();
    }
  });

  it("يستأنف مباشرةً من المرحلة الفاشلة دون إعادة تشغيل أو دفع تكلفة المراحل الناجحة السابقة", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);
      const stageInputs = { draft: { text: "نص ثابت" } };
      let shouldFailPanels = true;

      const run1 = await runner.runPipeline({
        projectId,
        chapterId,
        stageInputs,
        maxAttempts: 2,
        handlers: makeRecordingHandlers([], {
          panels: async () => {
            if (shouldFailPanels) {
              throw new PipelineStepError("timeout مؤقت", "TIMEOUT", true);
            }
          },
        }),
      });

      assert.equal(run1.failedStage, "panels");
      assert.deepEqual(run1.executedStages, ["draft", "bible", "refs", "storyboard"]);

      // Fix the transient issue and resume
      shouldFailPanels = false;
      const resumeCalls: PipelineStage[] = [];
      const run2 = await runner.runPipeline({
        projectId,
        chapterId,
        stageInputs,
        handlers: makeRecordingHandlers(resumeCalls),
      });

      assert.equal(run2.failedStage, null);
      assert.deepEqual(run2.skippedStages, ["draft", "bible", "refs", "storyboard"]);
      assert.deepEqual(run2.executedStages, ["panels", "qa", "approved"]);
      assert.deepEqual(resumeCalls, ["panels", "qa", "approved"]);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 2 — حواجز آلة الحالة، القفل المتزامن، الإلغاء، واستعادة الأعطال", () => {
  it("يرفض القفز غير القانوني بين المراحل أو تشغيل فصل محذوف أو النقر المزدوج المتزامن (409)", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);

      // Invalid transition inside FSM itself
      assert.throws(
        () => assertValidJobTransition("pending", "succeeded", "draft"),
        (err: unknown) => err instanceof InvariantViolationError,
      );
      assert.deepEqual(getDownstreamStages("refs"), ["refs", "storyboard", "panels", "qa", "approved"]);

      // Cannot run `panels` directly before `draft`/`bible`/`refs`/`storyboard`
      await assert.rejects(
        () =>
          runner.runSingleStage({
            projectId,
            chapterId,
            stage: "panels",
            handler: async () => {},
          }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );

      // Double-click concurrency lock -> second simultaneous run returns 409 ConflictError
      let releaseFirst!: () => void;
      const firstPromise = runner.runPipeline({
        projectId,
        chapterId,
        targetStage: "draft",
        handlers: {
          draft: async () => {
            await new Promise<void>((resolve) => {
              releaseFirst = resolve;
            });
          },
        },
      });

      await assert.rejects(
        () =>
          runner.runPipeline({
            projectId,
            chapterId,
            targetStage: "draft",
            handlers: { draft: async () => {} },
          }),
        (err: unknown) => err instanceof ConflictError && err.status === 409,
      );
      releaseFirst();
      await firstPromise;

      // Soft-deleted chapter cannot run pipeline
      const ch = repo.createChapter({ id: "ch-del", projectId, number: 1, title: "سيُحذف" });
      repo.softDeleteChapter(ch.id, ch.version);
      await assert.rejects(
        () => runner.runPipeline({ projectId, chapterId: ch.id, handlers: makeRecordingHandlers([]) }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );

      // Missing chapter throws 404 NotFoundError
      assert.throws(
        () => runner.getChapterPipelineStatus(projectId, "ch-missing"),
        (err: unknown) => err instanceof NotFoundError && err.status === 404,
      );
    } finally {
      repo.close();
    }
  });

  it("يوقف المراحل اللاحقة فوراً عند الإلغاء (AbortController) ويسجل status=cancelled", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);
      const controller = new AbortController();
      const ran: PipelineStage[] = [];

      const report = await runner.runPipeline({
        projectId,
        chapterId,
        signal: controller.signal,
        handlers: makeRecordingHandlers(ran, {
          bible: async () => {
            controller.abort();
          },
        }),
      });

      assert.equal(report.cancelled, true);
      assert.deepEqual(ran, ["draft", "bible"]);
      assert.equal(report.jobs.find((j) => j.stage === "bible")?.status, "cancelled");
      assert.equal(report.jobs.find((j) => j.stage === "refs"), undefined);
    } finally {
      repo.close();
    }
  });

  it("يستعيد المهام العالقة في حالة running بعد تعطل/إعادة تشغيل الخادم مع ثبات الكاش على القرص", async () => {
    const { dir, dbPath } = createTempDbPath("sifr-v2-p2-crash");
    try {
      const repo1 = new StudioRepository(dbPath);
      const { projectId, chapterId } = seedProjectAndChapter(repo1);
      const cache1 = new ContentHashCache(repo1.db);
      const key = buildCacheKey({ kind: "bible", prompt: "تحليل الفصل الصفري" });
      cache1.set({ cacheKey: key, kind: "bible", payload: { characters: 7 } });

      // Simulate server crashing mid-stage: job stuck in `running`
      repo1.db
        .prepare(
          `INSERT INTO jobs (id, project_id, chapter_id, stage, status, input_hash, attempts, error_code, error_message, updated_at)
           VALUES ('job-stuck', ?, ?, 'storyboard', 'running', 'hash-abc', 1, NULL, NULL, '2026-01-01T00:00:00.000Z')`,
        )
        .run(projectId, chapterId);
      repo1.close();

      // Reopen simulating restart
      const repo2 = new StudioRepository(dbPath);
      const cache2 = new ContentHashCache(repo2.db);
      const runner2 = new JobRunner(repo2);

      // Cache survived restart!
      assert.deepEqual(cache2.get(key)?.payload, { characters: 7 });

      // Crash recovery flips stuck `running` job -> `failed` (CRASH_RECOVERED)
      const recovered = runner2.recoverStuckJobs(projectId, 0);
      assert.equal(recovered.length, 1);
      assert.equal(recovered[0].stage, "storyboard");
      assert.equal(recovered[0].status, "failed");
      assert.equal(recovered[0].errorCode, "CRASH_RECOVERED");
      repo2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("المرحلة 2 — اختبارات HTTP حقيقية لموجّه الأتمتة والكاش", () => {
  it("يدير GET pipeline → POST invalidate cascade → POST recover → GET cache/stats → 400 مرحلة خاطئة → 404 فصل مفقود", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { projectId, chapterId } = seedProjectAndChapter(repo);
      const runner = new JobRunner(repo);
      const cache = new ContentHashCache(repo.db);

      cache.set({ cacheKey: buildCacheKey({ kind: "ref", prompt: "ميناء" }), kind: "ref", payload: { ok: true } });
      await runner.runPipeline({ projectId, chapterId, handlers: makeRecordingHandlers([]) });

      // Insert one stuck running job to test HTTP recover endpoint
      repo.db
        .prepare(`UPDATE jobs SET status = 'running' WHERE project_id = ? AND chapter_id = ? AND stage = 'panels'`)
        .run(projectId, chapterId);

      await withHttpServer(runner, cache, async (base) => {
        // 404 missing chapter
        const r404 = await fetch(`${base}/projects/${projectId}/chapters/nope/pipeline`);
        assert.equal(r404.status, 404);

        // 200 GET pipeline
        const rGet = await fetch(`${base}/projects/${projectId}/chapters/${chapterId}/pipeline`);
        assert.equal(rGet.status, 200);
        const getJson = (await rGet.json()) as { pipeline: { stages: Array<{ stage: string; status: string }> } };
        assert.equal(getJson.pipeline.stages.length, 7);
        assert.equal(getJson.pipeline.stages.find((s) => s.stage === "panels")?.status, "running");

        // 200 POST recover
        const rRec = await fetch(`${base}/projects/${projectId}/chapters/${chapterId}/pipeline/recover`, {
          method: "POST",
        });
        assert.equal(rRec.status, 200);
        const recJson = (await rRec.json()) as { recoveredCount: number };
        assert.equal(recJson.recoveredCount, 1);

        // 400 invalid stage name
        const rBad = await fetch(`${base}/projects/${projectId}/chapters/${chapterId}/pipeline/invalidate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage: "magic-stage" }),
        });
        assert.equal(rBad.status, 400);

        // 200 POST invalidate `refs` -> cascades to refs, storyboard, panels, qa, approved only
        const rInv = await fetch(`${base}/projects/${projectId}/chapters/${chapterId}/pipeline/invalidate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage: "refs" }),
        });
        assert.equal(rInv.status, 200);
        const invJson = (await rInv.json()) as {
          invalidatedStages: string[];
          pipeline: { stages: Array<{ stage: string; status: string }> };
        };
        assert.deepEqual(invJson.invalidatedStages, ["refs", "storyboard", "panels", "qa", "approved"]);
        assert.equal(invJson.pipeline.stages.find((s) => s.stage === "draft")?.status, "succeeded");
        assert.equal(invJson.pipeline.stages.find((s) => s.stage === "bible")?.status, "succeeded");
        assert.equal(invJson.pipeline.stages.find((s) => s.stage === "refs")?.status, "pending");

        // 200 GET cache/stats
        const rStats = await fetch(`${base}/cache/stats`);
        assert.equal(rStats.status, 200);
        const statsJson = (await rStats.json()) as { stats: { totalEntries: number } };
        assert.equal(statsJson.stats.totalEntries, 1);
      });
    } finally {
      repo.close();
    }
  });
});
