import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { computeProjectDiff } from "../../src/lib/studioDiff";
import type { StudioProject } from "../../src/types/studio";
import { createV2App } from "./index";

function startServer(dbPath = ":memory:"): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const bundle = createV2App({ dbPath });
  const app = express();
  app.use("/api/v2", bundle.router);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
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

describe("المرحلة ب — محرك الفروقات التفاضلي (computeProjectDiff)", () => {
  it("ينتج عملية واحدة فقط بحجم توفير >95% عند تعديل لوحة واحدة من بيانات الإنتاج الحقيقية", () => {
    const storePath = path.join(process.cwd(), "data", "studio-store.json");
    const raw = JSON.parse(fs.readFileSync(storePath, "utf8")) as { projects: StudioProject[] };
    const prev = raw.projects;
    const next = structuredClone(prev);
    const targetProj = next.find((p) => p.id === "proj-1797959706546");
    assert.ok(targetProj && targetProj.chapters[0]?.panels[0]);

    targetProj.chapters[0].panels[0].action = "طارق ينظر إلى الساعة المتوقفة بدهشة — اختبار تفاضلي";
    const diff = computeProjectDiff(prev, next);

    assert.equal(diff.hasStructuralProjectChange, false);
    assert.equal(diff.ops.length, 1);
    assert.equal(diff.ops[0].kind, "panel");
    assert.ok(diff.savingsPct > 95, `expected >95% savings, got ${diff.savingsPct}%`);
    assert.ok(diff.payloadBytes < 1024, `expected <1KB payload, got ${diff.payloadBytes}B`);

    // No-op check
    const noop = computeProjectDiff(prev, prev);
    assert.equal(noop.ops.length, 0);
    assert.equal(noop.hasStructuralProjectChange, false);

    // Structural deletion check
    const removed = computeProjectDiff(prev, prev.slice(1));
    assert.equal(removed.hasStructuralProjectChange, true);
  });
});

describe("المرحلة ب — المزامنة التفاضلية وقفل التفاؤل (HTTP 409) وحماية الوسائط", () => {
  it("يدير versions → patch ناجح (200) → رفض نسخة قديمة (409) → حماية حذف صورة https (422) → ذرّية الدفعة", async () => {
    const srv = await startServer(":memory:");
    try {
      // 1. Seed a project + chapter + panel with permanent https URL via v2 REST
      const projRes = await fetch(`${srv.baseUrl}/api/v2/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "proj-sync", title: "اختبار المزامنة" }),
      });
      assert.equal(projRes.status, 201);

      const chRes = await fetch(`${srv.baseUrl}/api/v2/projects/proj-sync/chapters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "ch-sync", number: 0, title: "الفصل الصفري" }),
      });
      assert.equal(chRes.status, 201);

      const panelRes = await fetch(`${srv.baseUrl}/api/v2/chapters/ch-sync/panels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "pn-sync-1",
          orderIndex: 0,
          sceneIndex: 0,
          action: "الوصف الأول",
          imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/test.png",
        }),
      });
      assert.equal(panelRes.status, 201);

      // 2. Fetch lightweight version manifest
      const verJson = (await (await fetch(`${srv.baseUrl}/api/v2/sync/versions?projectId=proj-sync`)).json()) as {
        ok: boolean;
        versions: { projects: Record<string, number>; panels: Record<string, number> };
      };
      assert.equal(verJson.ok, true);
      assert.equal(verJson.versions.projects["proj-sync"], 1);
      assert.equal(verJson.versions.panels["pn-sync-1"], 1);

      // 3. Apply valid differential panel patch with expectedVersion: 1
      const okPatch = await fetch(`${srv.baseUrl}/api/v2/sync/patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ops: [
            {
              projectId: "proj-sync",
              kind: "panel",
              chapterId: "ch-sync",
              entityId: "pn-sync-1",
              expectedVersion: 1,
              patch: { action: "تعديل الجلسة أ" },
            },
          ],
        }),
      });
      assert.equal(okPatch.status, 200);
      const okJson = (await okPatch.json()) as { appliedCount: number; versions: Record<string, number> };
      assert.equal(okJson.appliedCount, 1);
      assert.equal(okJson.versions["panel:pn-sync-1"], 2);

      // 4. Stale expectedVersion: 1 MUST return HTTP 409 CONFLICT without overwriting
      const conflictRes = await fetch(`${srv.baseUrl}/api/v2/sync/patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ops: [
            {
              projectId: "proj-sync",
              kind: "panel",
              chapterId: "ch-sync",
              entityId: "pn-sync-1",
              expectedVersion: 1,
              patch: { action: "تعديل قديم يجب رفضه" },
            },
          ],
        }),
      });
      assert.equal(conflictRes.status, 409);

      // Verify SQLite still holds Session A's edit
      const snapAfterConflict = (await (await fetch(`${srv.baseUrl}/api/v2/projects/proj-sync/snapshot`)).json()) as {
        snapshot: { project: { title: string }; chapters: Array<{ panels: Array<{ action: string; imageUrl: string | null }> }> };
      };
      assert.equal(snapAfterConflict.snapshot.chapters[0].panels[0].action, "تعديل الجلسة أ");

      // 5. Media-wipe guard: clearing https:// URL without allowClearMedia MUST return 422
      const wipeRes = await fetch(`${srv.baseUrl}/api/v2/sync/patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ops: [
            {
              projectId: "proj-sync",
              kind: "panel",
              chapterId: "ch-sync",
              entityId: "pn-sync-1",
              expectedVersion: 2,
              patch: { imageUrl: null },
            },
          ],
        }),
      });
      assert.equal(wipeRes.status, 422);

      // 6. Transaction atomicity: valid op #1 + conflicting op #2 MUST roll back op #1 completely
      const atomicRes = await fetch(`${srv.baseUrl}/api/v2/sync/patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ops: [
            {
              projectId: "proj-sync",
              kind: "project-meta",
              expectedVersion: 1,
              patch: { title: "عنوان يجب التراجع عنه" },
            },
            {
              projectId: "proj-sync",
              kind: "panel",
              chapterId: "ch-sync",
              entityId: "pn-sync-1",
              expectedVersion: 1, // stale!
              patch: { action: "سيفشل" },
            },
          ],
        }),
      });
      assert.equal(atomicRes.status, 409);

      const snapAfterRollback = (await (await fetch(`${srv.baseUrl}/api/v2/projects/proj-sync/snapshot`)).json()) as {
        snapshot: { project: { title: string }; chapters: Array<{ panels: Array<{ imageUrl: string | null; version: number }> }> };
      };
      assert.equal(snapAfterRollback.snapshot.project.title, "اختبار المزامنة");
      assert.equal(
        snapAfterRollback.snapshot.chapters[0].panels[0].imageUrl,
        "https://res.cloudinary.com/demo/image/upload/v1/test.png",
      );

      // 7. Unmigrated project skips cleanly without crashing
      const skipRes = await fetch(`${srv.baseUrl}/api/v2/sync/patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ops: [{ projectId: "proj-not-migrated", kind: "project-meta", patch: { title: "x" } }],
        }),
      });
      assert.equal(skipRes.status, 200);
      const skipJson = (await skipRes.json()) as { skippedCount: number; appliedCount: number };
      assert.equal(skipJson.skippedCount, 1);
      assert.equal(skipJson.appliedCount, 0);
    } finally {
      await srv.close();
    }
  });
});
