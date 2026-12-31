import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { createV2App } from "./index";

async function withServer(
  opts: { dbPath: string; v1StorePath: string },
  fn: (baseUrl: string, bundle: ReturnType<typeof createV2App>) => Promise<void>,
): Promise<void> {
  const bundle = createV2App(opts);
  const app = express();
  app.use("/api/v2", bundle.router);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const addr = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${addr.port}/api/v2`, bundle);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    bundle.close();
  }
}

describe("المرحلة 5 — تكامل المحرك الموحّد /api/v2 جنباً إلى جنب مع v1", () => {
  it("يدير health → dry-run بدون تعديل → رفض apply بلا تأكيد (400) → apply مؤكّد → compare متطابق 100% دون المساس بـ data/studio-store.json", async () => {
    const v1StorePath = path.resolve("data/studio-store.json");
    if (!fs.existsSync(v1StorePath)) return;

    const hashBefore = crypto.createHash("sha256").update(fs.readFileSync(v1StorePath)).digest("hex");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-v2-p5-"));
    const dbPath = path.join(tmpDir, "studio-v2.sqlite");

    try {
      await withServer({ dbPath, v1StorePath }, async (base) => {
        // 1. Health check starts empty and clean
        const h1 = await fetch(`${base}/health`);
        assert.equal(h1.status, 200);
        const h1Json = (await h1.json()) as {
          ok: boolean;
          engine: string;
          projectsCount: number;
          dbMode: string;
        };
        assert.equal(h1Json.ok, true);
        assert.equal(h1Json.engine, "sifr-v2-sqlite");
        assert.equal(h1Json.dbMode, "file");
        assert.equal(h1Json.projectsCount, 0);

        // 2. Dry-run MUST report full migration WITHOUT writing to studio-v2.sqlite
        const dry = await fetch(`${base}/migration/dry-run`, { method: "POST" });
        assert.equal(dry.status, 200);
        const dryJson = (await dry.json()) as {
          dryRun: boolean;
          report: { projectsMigrated: number; preservedCloudUrls: number; warnings: string[] };
        };
        assert.equal(dryJson.dryRun, true);
        assert.equal(dryJson.report.projectsMigrated, 3);
        assert.ok(dryJson.report.preservedCloudUrls >= 30);

        // Still 0 projects in live v2 SQLite after dry-run!
        const hAfterDry = (await (await fetch(`${base}/health`)).json()) as { projectsCount: number };
        assert.equal(hAfterDry.projectsCount, 0);

        // 3. Apply WITHOUT confirm:true MUST fail with 400
        const applyNoConfirm = await fetch(`${base}/migration/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(applyNoConfirm.status, 400);

        // 4. Compare before apply shows allInSync: false
        const cmpBefore = (await (await fetch(`${base}/migration/compare`)).json()) as {
          allInSync: boolean;
          v2ProjectsCount: number;
        };
        assert.equal(cmpBefore.allInSync, false);
        assert.equal(cmpBefore.v2ProjectsCount, 0);

        // 5. Apply WITH confirm:true populates live v2 SQLite cleanly
        const applyOk = await fetch(`${base}/migration/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true }),
        });
        assert.equal(applyOk.status, 200);

        // 6. Compare AFTER apply shows allInSync: true across all 3 projects & cloud URLs!
        const cmpAfter = (await (await fetch(`${base}/migration/compare`)).json()) as {
          allInSync: boolean;
          v1ProjectsCount: number;
          v2ProjectsCount: number;
          projects: Array<{ id: string; inSync: boolean }>;
        };
        assert.equal(cmpAfter.v1ProjectsCount, 3);
        assert.equal(cmpAfter.v2ProjectsCount, 3);
        assert.equal(cmpAfter.allInSync, true, `تعارض في المقارنة: ${JSON.stringify(cmpAfter.projects)}`);

        // 7. Re-running apply is 100% idempotent
        const applyAgain = await fetch(`${base}/migration/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true }),
        });
        assert.equal(applyAgain.status, 200);
        const cmpAfter2 = (await (await fetch(`${base}/migration/compare`)).json()) as { allInSync: boolean };
        assert.equal(cmpAfter2.allInSync, true);

        // 8. All Phase 1–4 routes work seamlessly together on the migrated live DB!
        const pfRes = await fetch(`${base}/projects/proj-1797959706546/chapters/ch-0-prologue-my73pplk/preflight`);
        assert.equal(pfRes.status, 200);
        const pfJson = (await pfRes.json()) as { preflight: { totalPanels: number; readyPanels: number } };
        assert.equal(pfJson.preflight.totalPanels, 17);
        assert.equal(pfJson.preflight.readyPanels, 17);

        const pipeRes = await fetch(`${base}/projects/proj-1797959706546/chapters/ch-0-prologue-my73pplk/pipeline`);
        assert.equal(pipeRes.status, 200);

        const budgetRes = await fetch(`${base}/projects/proj-1797959706546/budget`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ maxUsd: 2.5 }),
        });
        assert.equal(budgetRes.status, 200);

        const cacheRes = await fetch(`${base}/cache/stats`);
        assert.equal(cacheRes.status, 200);
      });

      // Verify v1 store file was NEVER mutated by a single byte!
      const hashAfter = crypto.createHash("sha256").update(fs.readFileSync(v1StorePath)).digest("hex");
      assert.equal(hashAfter, hashBefore);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("يستعيد تلقائياً المهام العالقة في حالة running عند إعادة تشغيل التطبيق الموحّد", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-v2-p5-boot-"));
    const dbPath = path.join(tmpDir, "boot.sqlite");
    const v1Missing = path.join(tmpDir, "missing.json");
    try {
      const b1 = createV2App({ dbPath, v1StorePath: v1Missing });
      const p = b1.repo.createProject({ id: "proj-boot", title: "اختبار الإقلاع" });
      const ch = b1.repo.createChapter({ id: "ch-boot", projectId: p.id, number: 0, title: "تمهيد" });
      b1.repo.db
        .prepare(
          `INSERT INTO jobs (id, project_id, chapter_id, stage, status, input_hash, attempts, updated_at)
           VALUES ('stuck-1', ?, ?, 'panels', 'running', 'h1', 1, '2026-01-01T00:00:00.000Z')`,
        )
        .run(p.id, ch.id);
      b1.close();

      // Restart -> auto-recovery MUST run during createV2App()!
      const b2 = createV2App({ dbPath, v1StorePath: v1Missing });
      assert.equal(b2.recoveredJobsOnBoot, 1);
      const status = b2.runner.getChapterPipelineStatus(p.id, ch.id);
      assert.equal(status.stages.find((s) => s.stage === "panels")?.status, "failed");
      assert.equal(status.stages.find((s) => s.stage === "panels")?.errorCode, "CRASH_RECOVERED");
      b2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("يتعافى بأمان عند حذف studio-v2.sqlite ويعيد قياسات benchmark حقيقية بين v1 JSON وv2 SQLite", async () => {
    const v1StorePath = path.resolve("data/studio-store.json");
    if (!fs.existsSync(v1StorePath)) return;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-v2-p5-bench-"));
    const dbPath = path.join(tmpDir, "ephemeral.sqlite");
    try {
      // Missing DB file -> creates clean DB automatically with 0 crash
      await withServer({ dbPath, v1StorePath }, async (base) => {
        const h = (await (await fetch(`${base}/health`)).json()) as {
          ok: boolean;
          projectsCount: number;
        };
        assert.equal(h.ok, true);
        assert.equal(h.projectsCount, 0);

        await fetch(`${base}/migration/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true }),
        });

        const benchRes = await fetch(`${base}/migration/benchmark`);
        assert.equal(benchRes.status, 200);
        const bench = (await benchRes.json()) as {
          v1: { readMs: number; bytes: number };
          v2: { listMs: number; snapshotMs: number; singlePanelMs: number; singlePanelBytes: number };
          payloadReductionPct: number | null;
        };
        assert.ok(bench.v1.bytes > 1_000_000);
        assert.ok(bench.v2.singlePanelBytes > 0);
        assert.ok(bench.v2.singlePanelBytes < bench.v1.bytes);
        assert.ok((bench.payloadReductionPct ?? 0) > 95);
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
