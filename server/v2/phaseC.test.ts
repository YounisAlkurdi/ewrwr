import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { createV2App } from "./index";
import { migrateV1StoreToV2 } from "./migration/migrateV1ToV2";

function startServer(): Promise<{
  baseUrl: string;
  bundle: ReturnType<typeof createV2App>;
  close: () => Promise<void>;
}> {
  const bundle = createV2App({ dbPath: ":memory:" });
  const app = express();
  app.use("/api/v2", bundle.router);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        bundle,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => {
              bundle.close();
              res();
            });
          }),
      });
    });
  });
}

describe("المرحلة ج — بوابة ما قبل التوليد، الكاش بـ $0، وسقف الميزانية الصارم", () => {
  it("يحجب اللوحة المكسورة بـ $0، ويحفظ الكاش عند النجاح، ويوقف الصرف عند نفاد الميزانية مع استمرار خدمة الكاش", async () => {
    const srv = await startServer();
    try {
      // Seed project + env + chapter + 1 good panel + 1 broken panel (empty visual direction)
      await fetch(`${srv.baseUrl}/api/v2/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "proj-guard", title: "اختبار البوابة" }),
      });
      await fetch(`${srv.baseUrl}/api/v2/projects/proj-guard/environments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "env-1",
          name: "مكتب المحقق",
          englishDesc: "Dimly lit detective office with wooden desk",
          referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/office.png",
        }),
      });
      await fetch(`${srv.baseUrl}/api/v2/projects/proj-guard/chapters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "ch-guard", number: 0, title: "الفصل 0" }),
      });
      await fetch(`${srv.baseUrl}/api/v2/chapters/ch-guard/panels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "pn-good",
          orderIndex: 1,
          sceneIndex: 0,
          environmentId: "env-1",
          action: "Tariq examines the stopped pocket watch under the desk lamp.",
        }),
      });
      await fetch(`${srv.baseUrl}/api/v2/chapters/ch-guard/panels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "pn-broken",
          orderIndex: 2,
          sceneIndex: 0,
          environmentId: "env-1",
          action: "",
        }),
      });
      await fetch(`${srv.baseUrl}/api/v2/chapters/ch-guard/panels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "pn-good-2",
          orderIndex: 3,
          sceneIndex: 0,
          environmentId: "env-1",
          action: "Tariq stands up and picks up the heavy flashlight from the desk.",
        }),
      });

      // Set hard budget cap to $0.05 (allows 1 panel at $0.04, blocks 2 panels at $0.08!)
      const bRes = await fetch(`${srv.baseUrl}/api/v2/projects/proj-guard/budget`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxUsd: 0.05 }),
      });
      assert.equal(bRes.status, 200);

      // 1. Check all 3 panels: pn-broken blocked at $0, budget blocks 2 uncached ready panels
      const check1 = (await (
        await fetch(`${srv.baseUrl}/api/v2/generation/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: "proj-guard",
            chapterId: "ch-guard",
            panelIds: ["pn-good", "pn-broken", "pn-good-2"],
            estimatedCostPerPanelUsd: 0.04,
          }),
        })
      ).json()) as {
        blockedPanels: Array<{ panelId: string }>;
        budgetBlocked: boolean;
        cachedPanels: Array<{ panelId: string }>;
        compiledByPanelId: Record<string, { cacheKey: string }>;
      };

      assert.equal(check1.blockedPanels.length, 1);
      assert.equal(check1.blockedPanels[0].panelId, "pn-broken");
      assert.equal(check1.budgetBlocked, true);
      assert.equal(check1.cachedPanels.length, 0);

      const goodCacheKey = check1.compiledByPanelId["pn-good"].cacheKey;
      assert.ok(goodCacheKey);

      // 2. Reject javascript: URL on /generation/record (HTTP 422) without poisoning cache
      const unsafeRec = await fetch(`${srv.baseUrl}/api/v2/generation/record`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: "proj-guard",
          chapterId: "ch-guard",
          panelId: "pn-good",
          cacheKey: goodCacheKey,
          providerId: "gemini-image",
          model: "test",
          outcome: "charged",
          mediaUrl: "javascript:alert(1)",
          costUsd: 0.04,
        }),
      });
      assert.equal(unsafeRec.status, 400);

      // 3. Record failed outcome — must NEVER cache failure!
      await fetch(`${srv.baseUrl}/api/v2/generation/record`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: "proj-guard",
          chapterId: "ch-guard",
          panelId: "pn-good",
          cacheKey: goodCacheKey,
          providerId: "gemini-image",
          model: "test",
          outcome: "failed",
          mediaUrl: "https://res.cloudinary.com/demo/image/upload/v1/bad.png",
          costUsd: 0,
        }),
      });
      assert.equal(srv.bundle.cache.get(goodCacheKey), null);

      // 4. Record successful generation for pn-good ($0.04 spent, remaining $0.01)
      const okRec = (await (
        await fetch(`${srv.baseUrl}/api/v2/generation/record`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: "proj-guard",
            chapterId: "ch-guard",
            panelId: "pn-good",
            cacheKey: goodCacheKey,
            providerId: "gemini-image",
            model: "gemini-3.1-flash-lite-image",
            outcome: "charged",
            mediaUrl: "https://res.cloudinary.com/demo/image/upload/v1/pn-good.png",
            costUsd: 0.04,
          }),
        })
      ).json()) as { cachedStored: boolean; budget: { spentUsd: number; remainingUsd: number } };
      assert.equal(okRec.cachedStored, true);
      assert.equal(okRec.budget.spentUsd, 0.04);
      assert.equal(okRec.budget.remainingUsd, 0.01);

      // 5. Re-check pn-good AND pn-good-2: pn-good MUST serve from $0 cache EVEN though budget blocks pn-good-2!
      const check2 = (await (
        await fetch(`${srv.baseUrl}/api/v2/generation/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: "proj-guard",
            chapterId: "ch-guard",
            panelIds: ["pn-good", "pn-good-2"],
            estimatedCostPerPanelUsd: 0.04,
          }),
        })
      ).json()) as {
        cachedPanels: Array<{ panelId: string; mediaUrl: string }>;
        budgetBlocked: boolean;
      };
      assert.equal(check2.cachedPanels.length, 1);
      assert.equal(check2.cachedPanels[0].panelId, "pn-good");
      assert.equal(
        check2.cachedPanels[0].mediaUrl,
        "https://res.cloudinary.com/demo/image/upload/v1/pn-good.png",
      );
      assert.equal(check2.budgetBlocked, true);
    } finally {
      await srv.close();
    }
  });

  it("يدعم بيانات «تحقيق الساعة الصفرية» الحقيقية (17 لوحة) دون أي تعديل على v1", async () => {
    const srv = await startServer();
    try {
      const storePath = path.join(process.cwd(), "data", "studio-store.json");
      const v1Store = JSON.parse(fs.readFileSync(storePath, "utf8")) as Record<string, unknown>;
      migrateV1StoreToV2(v1Store, srv.bundle.repo);
      const snap = srv.bundle.repo.getProjectSnapshot("proj-1797959706546");
      const ch0 = snap.chapters.find((c) => c.number === 0);
      assert.ok(ch0);

      const res = (await (
        await fetch(`${srv.baseUrl}/api/v2/generation/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: "proj-1797959706546",
            chapterId: ch0.id,
            estimatedCostPerPanelUsd: 0.04,
          }),
        })
      ).json()) as {
        skipped: boolean;
        readyPanelIds: string[];
        blockedPanels: unknown[];
        estimatedTotalUsd: number;
      };

      assert.equal(res.skipped, false);
      assert.equal(res.readyPanelIds.length, 17);
      assert.equal(res.blockedPanels.length, 0);
      assert.equal(res.estimatedTotalUsd, 0.68);
    } finally {
      await srv.close();
    }
  });
});
