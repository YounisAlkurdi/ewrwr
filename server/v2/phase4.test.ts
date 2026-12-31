import assert from "node:assert/strict";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { ContentHashCache } from "./cache/contentHashCache";
import { InvariantViolationError, ValidationError } from "./domain/errors";
import { CostLedger } from "./providers/costLedger";
import { ProviderGateway } from "./providers/providerGateway";
import { type ImageProvider, ProviderError, type TextProvider } from "./providers/providerTypes";
import { StudioRepository } from "./repositories/studioRepository";
import { createCostRouter } from "./routes/createCostRouter";

function seedReadyProject(repo: StudioRepository) {
  const proj = repo.createProject({ id: "proj-p4", title: "اختبار الميزانية والمزودين" });
  const ch0 = repo.createChapter({ id: "ch-p4-0", projectId: proj.id, number: 0, title: "تمهيد" });
  const env = repo.createEnvironment({
    id: "env-port",
    projectId: proj.id,
    name: "الميناء",
    englishDesc: "old stone harbor under moonlight",
    referenceUrl: "https://res.cloudinary.com/demo/image/upload/port.png",
  });
  const panelOk = repo.createPanel({
    id: "pn-ok",
    projectId: proj.id,
    chapterId: ch0.id,
    orderIndex: 1,
    environmentId: env.id,
    englishVisualPrompt: "Detective stands under a glowing lantern",
  });
  const panelOk2 = repo.createPanel({
    id: "pn-ok-2",
    projectId: proj.id,
    chapterId: ch0.id,
    orderIndex: 2,
    environmentId: env.id,
    englishVisualPrompt: "Detective opens a rusted iron gate",
  });
  const panelBroken = repo.createPanel({
    id: "pn-broken",
    projectId: proj.id,
    chapterId: ch0.id,
    orderIndex: 3,
    environmentId: null,
    englishVisualPrompt: "",
    action: "",
  });
  return { proj, ch0, env, panelOk, panelOk2, panelBroken };
}

async function withHttpServer(ledger: CostLedger, fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use("/api/v2", createCostRouter(ledger));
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

describe("المرحلة 4 — الكاش أولاً، الحماية قبل الصرف، ودمج الطلبات المتزامنة", () => {
  it("يدير النص والصورة عبر الكاش (النداء الثاني بـ $0 وsavedUsd مسجّل بدقة) ويوقف اللوحة المكسورة بـ $0", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { proj, ch0, panelOk, panelBroken } = seedReadyProject(repo);
      const cache = new ContentHashCache(repo.db);
      const ledger = new CostLedger(repo.db);
      let textCalls = 0;
      let imgCalls = 0;

      const textProvider: TextProvider = {
        id: "primary-text",
        model: "t-fast",
        costPer1kInputUsd: 0.002,
        costPer1kOutputUsd: 0.004,
        async generateText() {
          textCalls += 1;
          return { text: "ملخص المشهد الأول", inputTokens: 500, outputTokens: 250 };
        },
      };

      const imageProvider: ImageProvider = {
        id: "primary-img",
        model: "i-std",
        costPerImageUsd: 0.04,
        async generateImage() {
          imgCalls += 1;
          await new Promise((r) => setTimeout(r, 20));
          return {
            imageUrl: "https://res.cloudinary.com/demo/image/upload/p1.png",
            naturalWidth: 800,
            naturalHeight: 1200,
          };
        },
      };

      const gw = new ProviderGateway({
        cache,
        ledger,
        textProviders: [textProvider],
        imageProviders: [imageProvider],
      });

      // Text: call 1 charged ($0.002), call 2 cached ($0, savedUsd=$0.002)
      const t1 = await gw.generateText({ projectId: proj.id, chapterId: ch0.id, prompt: "لخّص المشهد" });
      const t2 = await gw.generateText({ projectId: proj.id, chapterId: ch0.id, prompt: "لخّص المشهد" });
      assert.equal(textCalls, 1);
      assert.equal(t1.source, "computed");
      assert.equal(t1.costUsd, 0.002);
      assert.equal(t2.source, "cache");
      assert.equal(t2.costUsd, 0);
      assert.equal(t2.savedUsd, 0.002);

      // Broken panel blocked by Phase 3 gate BEFORE spending a penny!
      const snap = repo.getProjectSnapshot(proj.id);
      await assert.rejects(
        () => gw.generatePanelImage({ snapshot: snap, panel: panelBroken }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.equal(imgCalls, 0, "لا يجب استدعاء مزوّد الصور للوحة مكسورة");

      // 4 concurrent requests for the SAME uncached panel -> charged & called EXACTLY ONCE!
      const concurrent = await Promise.all(
        Array.from({ length: 4 }, () => gw.generatePanelImage({ snapshot: snap, panel: panelOk })),
      );
      assert.equal(imgCalls, 1);
      assert.equal(concurrent.filter((r) => r.source === "computed").length, 1);
      assert.equal(concurrent.filter((r) => r.source === "coalesced").length, 3);

      const summary = ledger.getProjectSpendSummary(proj.id);
      assert.equal(summary.chargedCalls, 2); // 1 text + 1 image
      assert.equal(summary.cachedCalls, 4); // 1 text cache + 3 coalesced image
      assert.equal(summary.blockedCalls, 1); // 1 broken panel
      assert.equal(summary.spentUsd, 0.042);
      assert.equal(summary.savedUsd, 0.122); // 0.002 + 3*0.04
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 4 — التحويل التلقائي (Fallback) والفشل السريع (Fail-Fast)", () => {
  it("يحوّل للمزوّد الاحتياطي عند خطأ مؤقت (429) ويحاسب بسعر الاحتياطي، ويتوقف فوراً عند CONTENT_POLICY", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { proj, panelOk, panelOk2 } = seedReadyProject(repo);
      const snap = repo.getProjectSnapshot(proj.id);
      const cache = new ContentHashCache(repo.db);
      const ledger = new CostLedger(repo.db);

      let backupCalls = 0;
      const primaryRateLimit: ImageProvider = {
        id: "img-primary",
        model: "m1",
        costPerImageUsd: 0.05,
        async generateImage() {
          throw new ProviderError("429 quota exceeded", {
            code: "RATE_LIMIT",
            providerId: "img-primary",
            retryable: true,
          });
        },
      };
      const backupOk: ImageProvider = {
        id: "img-backup",
        model: "m2",
        costPerImageUsd: 0.03,
        async generateImage() {
          backupCalls += 1;
          return { imageUrl: "https://res.cloudinary.com/demo/image/upload/backup.png" };
        },
      };

      const gwFallback = new ProviderGateway({
        cache,
        ledger,
        imageProviders: [primaryRateLimit, backupOk],
      });
      const res = await gwFallback.generatePanelImage({ snapshot: snap, panel: panelOk });
      assert.equal(backupCalls, 1);
      assert.equal(res.providerId, "img-backup");
      assert.equal(res.costUsd, 0.03);
      assert.equal(ledger.getProjectSpendSummary(proj.id).failedCalls, 1);

      // Permanent policy error MUST fail fast without touching backup!
      let backupShouldNotRun = 0;
      const gwPolicy = new ProviderGateway({
        cache,
        ledger,
        imageProviders: [
          {
            id: "img-policy",
            model: "m1",
            costPerImageUsd: 0.05,
            async generateImage() {
              throw new ProviderError("blocked by safety policy", {
                code: "CONTENT_POLICY",
                providerId: "img-policy",
                retryable: false,
              });
            },
          },
          {
            id: "img-backup-2",
            model: "m2",
            costPerImageUsd: 0.03,
            async generateImage() {
              backupShouldNotRun += 1;
              return { imageUrl: "https://res.cloudinary.com/demo/image/upload/never.png" };
            },
          },
        ],
      });

      await assert.rejects(
        () => gwPolicy.generatePanelImage({ snapshot: snap, panel: panelOk2 }),
        (err: unknown) => err instanceof ProviderError && err.code === "CONTENT_POLICY",
      );
      assert.equal(backupShouldNotRun, 0, "ممنوع استدعاء المزوّد الاحتياطي عند خطأ دائم/سياسة");
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 4 — سقف الميزانية الصارم وحماية المخرجات الخبيثة والثبات على القرص", () => {
  it("يوقف النداءات الجديدة عند نفاد الميزانية لكنه يسمح بخدمة الكاش بـ $0، ويرفض روابط javascript: دون شحن", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-v2-p4-"));
    const dbPath = path.join(dir, "studio-p4.sqlite");
    try {
      const repo1 = new StudioRepository(dbPath);
      const { proj, panelOk, panelOk2 } = seedReadyProject(repo1);
      const snap = repo1.getProjectSnapshot(proj.id);
      const cache1 = new ContentHashCache(repo1.db);
      const ledger1 = new CostLedger(repo1.db);

      ledger1.setBudget(proj.id, 0.05);
      let paidCalls = 0;
      const imgProvider: ImageProvider = {
        id: "budgeted-img",
        model: "i-budget",
        costPerImageUsd: 0.04,
        async generateImage(req) {
          paidCalls += 1;
          return {
            imageUrl: req.prompt.includes("gate")
              ? "javascript:alert(1)"
              : "https://res.cloudinary.com/demo/image/upload/ok1.png",
          };
        },
      };

      const gw1 = new ProviderGateway({ cache: cache1, ledger: ledger1, imageProviders: [imgProvider] });

      // Image 1 ($0.04 <= $0.05) succeeds
      const first = await gw1.generatePanelImage({ snapshot: snap, panel: panelOk });
      assert.equal(first.costUsd, 0.04);

      // Image 2 would push spend to $0.08 > $0.05 -> BLOCKED at $0 before calling provider!
      await assert.rejects(
        () => gw1.generatePanelImage({ snapshot: snap, panel: panelOk2 }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.equal(paidCalls, 1);

      // Cached image 1 STILL works even when budget cannot cover a new image!
      const cachedHit = await gw1.generatePanelImage({ snapshot: snap, panel: panelOk });
      assert.equal(cachedHit.source, "cache");
      assert.equal(cachedHit.costUsd, 0);

      // Raise budget, try panelOk2 which returns malicious javascript: URL -> rejected, NOT charged, NOT cached!
      ledger1.setBudget(proj.id, 0.5);
      await assert.rejects(
        () => gw1.generatePanelImage({ snapshot: snap, panel: panelOk2 }),
        (err: unknown) => err instanceof ValidationError,
      );
      assert.equal(ledger1.getProjectSpendSummary(proj.id).chargedCalls, 1);
      repo1.close();

      // Restart persistence check
      const repo2 = new StudioRepository(dbPath);
      const ledger2 = new CostLedger(repo2.db);
      const summaryAfterRestart = ledger2.getProjectSpendSummary(proj.id);
      assert.equal(summaryAfterRestart.maxUsd, 0.5);
      assert.equal(summaryAfterRestart.spentUsd, 0.04);
      assert.equal(summaryAfterRestart.savedUsd, 0.04);
      assert.equal(summaryAfterRestart.blockedCalls, 1);
      repo2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("المرحلة 4 — اختبارات HTTP حقيقية لموجّه الميزانية وسجل التكلفة", () => {
  it("يدير PUT budget → رفض ميزانية سالبة (400) → GET budget → GET ledger", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const ledger = new CostLedger(repo.db);
      ledger.record({
        projectId: "proj-http-cost",
        kind: "image",
        providerId: "img-1",
        model: "m1",
        status: "charged",
        costUsd: 0.04,
      });

      await withHttpServer(ledger, async (base) => {
        const badBudget = await fetch(`${base}/projects/proj-http-cost/budget`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ maxUsd: -5 }),
        });
        assert.equal(badBudget.status, 400);

        const setOk = await fetch(`${base}/projects/proj-http-cost/budget`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ maxUsd: 1.5 }),
        });
        assert.equal(setOk.status, 200);

        const getBudget = await fetch(`${base}/projects/proj-http-cost/budget`);
        assert.equal(getBudget.status, 200);
        const bj = (await getBudget.json()) as {
          budget: { maxUsd: number; spentUsd: number; remainingUsd: number };
        };
        assert.equal(bj.budget.maxUsd, 1.5);
        assert.equal(bj.budget.spentUsd, 0.04);
        assert.equal(bj.budget.remainingUsd, 1.46);

        const getLedger = await fetch(`${base}/projects/proj-http-cost/ledger?limit=10`);
        assert.equal(getLedger.status, 200);
        const lj = (await getLedger.json()) as { entries: Array<{ status: string; costUsd: number }> };
        assert.equal(lj.entries.length, 1);
        assert.equal(lj.entries[0].costUsd, 0.04);
      });
    } finally {
      repo.close();
    }
  });
});
