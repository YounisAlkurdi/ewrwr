import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { createV2App } from "./index";
import { StudioRepository } from "./repositories/studioRepository";
import {
  mirrorEnvironmentAnglesToV2,
  mirrorImageTargetToV2,
  syncProjectToV2Repo,
} from "./repositories/syncProjectSnapshotToV2";
import {
  PRODUCTION_WORKFLOW_PRESETS,
  getSelectableWorkflowPresets,
} from "../../src/lib/workflowCatalog";

function makeSampleProject() {
  return {
    id: "proj-sync-1",
    title: "مشروع مزامنة أولي",
    updatedAt: "2026-12-30",
    synopsis: { logline: "محقق يطارد خيطاً في الميناء" },
    characters: [
      {
        id: "char-1",
        canonicalName: "طارق",
        role: "protagonist",
        portraitUrl: "https://res.cloudinary.com/demo/image/upload/v1/tariq.webp",
      },
    ],
    outfits: [
      {
        id: "out-1",
        characterId: "char-1",
        label: "معطف رمادي",
        frontDesc: "Long slate coat",
      },
    ],
    environments: [
      {
        id: "env-1",
        name: "مكتب التحقيق",
        landmarks: "مكتب خشبي وخريطة",
        englishDesc: "Dimly lit detective office with wooden desk and wall map",
        lightingDefault: "cool tungsten",
        referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/office.webp",
        subLandmarks: [
          {
            id: "sub-1",
            name: "طاولة الملفات",
            category: "side-landmark",
            descriptionAr: "طاولة خشبية عليها ملف أصفر",
            englishDesc: "Wooden file table with yellow case folder",
            referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/table.webp",
          },
        ],
      },
    ],
    propCards: [
      {
        id: "prop-1",
        name: "ملف القضية الأصفر",
        category: "prop",
        canonicalDescAr: "ملف ورقي أصفر",
        canonicalDescEn: "Yellow manila case file",
        defaultGrasp: "palm-cradle",
        heroImageUrl: "https://res.cloudinary.com/demo/image/upload/v1/file.webp",
      },
    ],
    chapters: [
      {
        id: "ch-1",
        number: 1,
        title: "البداية",
        arcName: "الأول",
        status: "review",
        plan: { objective: "اكتشاف الدليل الأول" },
        panels: [
          {
            id: "pan-1",
            orderIndex: 1,
            sceneIndex: 1,
            environmentId: "env-1",
            subLandmarkId: "sub-1",
            shotType: "متوسطة",
            action: "طارق يفتح الملف الأصفر فوق الطاولة",
            englishVisualPrompt: "Tariq opens yellow file on desk",
            graspType: "palm-cradle",
            activePropName: "ملف القضية الأصفر",
            imageUrl: null as string | null,
            bubbles: [{ speaker: "طارق", kind: "speech", text: "هنا شيء غريب" }],
          },
        ],
      },
    ],
  };
}

test("Stage 1: syncProjectToV2Repo inserts, updates, preserves media, and respects tombstones", () => {
  const repo = new StudioRepository(":memory:");
  try {
    const initial = makeSampleProject();
    const res1 = syncProjectToV2Repo(repo, initial);
    assert.equal(res1.synced, true);
    assert.ok(res1.createdEntities >= 6);

    const snap1 = repo.getProjectSnapshot("proj-sync-1");
    assert.equal(snap1.chapters[0]?.panels.length, 1);
    assert.equal(snap1.chapters[0]?.panels[0]?.action, "طارق يفتح الملف الأصفر فوق الطاولة");
    assert.ok(snap1.chapters[0]?.panels[0]?.bubbles[0]?.id, "Missing bubble ID must be generated");

    // Second run with no changes must be a no-op update count
    const resNoop = syncProjectToV2Repo(repo, initial);
    assert.equal(resNoop.synced, true);
    assert.equal(resNoop.createdEntities, 0);
    assert.equal(resNoop.updatedEntities, 0);

    // Update chapter, panel image, and add a second panel
    const updated = makeSampleProject();
    updated.chapters[0].title = "البداية المعدّلة";
    updated.chapters[0].panels[0].imageUrl = "https://res.cloudinary.com/demo/image/upload/v2/p1.webp";
    updated.chapters[0].panels.push({
      id: "pan-2",
      orderIndex: 2,
      sceneIndex: 1,
      environmentId: "env-1",
      subLandmarkId: "sub-1",
      shotType: "قريبة",
      action: "صورة الدليل الممزق",
      englishVisualPrompt: "Close up of torn evidence photo",
      graspType: "rest",
      activePropName: "",
      imageUrl: null,
      bubbles: [],
    });

    const res2 = syncProjectToV2Repo(repo, updated);
    assert.equal(res2.synced, true);
    assert.equal(res2.createdEntities, 1);
    assert.ok(res2.updatedEntities >= 2);

    const snap2 = repo.getProjectSnapshot("proj-sync-1");
    assert.equal(snap2.chapters[0]?.title, "البداية المعدّلة");
    assert.equal(
      snap2.chapters[0]?.panels[0]?.imageUrl,
      "https://res.cloudinary.com/demo/image/upload/v2/p1.webp",
    );
    assert.equal(snap2.chapters[0]?.panels.length, 2);

    // Anti-media-wipe: sending null imageUrl later must NOT erase existing permanent URL
    const stalePayload = makeSampleProject();
    stalePayload.characters[0].portraitUrl = "";
    const resGuard = syncProjectToV2Repo(repo, stalePayload);
    assert.equal(resGuard.synced, true);
    const snapGuarded = repo.getProjectSnapshot("proj-sync-1");
    assert.equal(
      snapGuarded.characters[0]?.portraitUrl,
      "https://res.cloudinary.com/demo/image/upload/v1/tariq.webp",
    );
    assert.equal(
      snapGuarded.chapters[0]?.panels[0]?.imageUrl,
      "https://res.cloudinary.com/demo/image/upload/v2/p1.webp",
    );

    // Soft-deleted panel in v2 must NOT be resurrected by commit sync
    const p2 = snapGuarded.chapters[0].panels.find((p) => p.id === "pan-2")!;
    repo.softDeletePanel(p2.id, p2.version);
    syncProjectToV2Repo(repo, updated);
    assert.equal(repo.getRowState("panels", "pan-2"), "deleted");
  } finally {
    repo.close();
  }
});

test("Stage 1: mirrorImageTargetToV2 and mirrorEnvironmentAnglesToV2 persist media directly", () => {
  const repo = new StudioRepository(":memory:");
  try {
    syncProjectToV2Repo(repo, makeSampleProject());

    const okPanel = mirrorImageTargetToV2(
      repo,
      {
        projectId: "proj-sync-1",
        kind: "panel-image",
        chapterId: "ch-1",
        entityId: "pan-1",
      },
      "/api/media/bridge-panel-1.webp",
      { width: 1080, height: 1440 },
    );
    assert.equal(okPanel, true);
    const panel = repo.getPanel("pan-1");
    assert.equal(panel.imageUrl, "/api/media/bridge-panel-1.webp");
    assert.equal(panel.naturalWidth, 1080);
    assert.equal(panel.naturalHeight, 1440);

    const badUrl = mirrorImageTargetToV2(
      repo,
      {
        projectId: "proj-sync-1",
        kind: "panel-image",
        chapterId: "ch-1",
        entityId: "pan-1",
      },
      "javascript:alert(1)",
    );
    assert.equal(badUrl, false);

    const okAngles = mirrorEnvironmentAnglesToV2(repo, "proj-sync-1", "env-1", {
      establishing: "/api/media/ang-1.jpg",
      reverse: "/api/media/ang-2.jpg",
      depth: "/api/media/ang-3.jpg",
      splitAt: "2026-12-30T10:00:00.000Z",
    });
    assert.equal(okAngles, true);
    const env = repo.getEnvironment("env-1");
    assert.deepEqual(env.extra.referenceAngles, {
      establishing: "/api/media/ang-1.jpg",
      reverse: "/api/media/ang-2.jpg",
      depth: "/api/media/ang-3.jpg",
      splitAt: "2026-12-30T10:00:00.000Z",
    });
  } finally {
    repo.close();
  }
});

test("Stage 1: PRODUCTION_WORKFLOW_PRESETS hides merged, diagnostic, and disabled presets cleanly", () => {
  const prodIds = PRODUCTION_WORKFLOW_PRESETS.map((p) => p.id);
  assert.deepEqual(prodIds, [
    "full-manhwa-pipeline",
    "gemini-web-3panel-strip",
    "story-world-rag",
    "visual-compositor-pipeline",
  ]);
  assert.equal(prodIds.includes("gemini-web-multi-chapter"), false);
  assert.equal(prodIds.includes("bridge-macro-test"), false);
  assert.equal(prodIds.includes("batch-telegram-automation"), false);

  const selectableWithArchived = getSelectableWorkflowPresets("batch-telegram-automation");
  assert.equal(selectableWithArchived.some((p) => p.id === "batch-telegram-automation"), true);
});

test("Stage 1: POST /api/v2/migration/apply repairs drifted live-row imageUrl from v1 into v2", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-stage1-parity-"));
  const v1Path = path.join(tmpDir, "studio-store.json");
  const initialProject = makeSampleProject();
  fs.writeFileSync(v1Path, JSON.stringify({ projects: [initialProject] }), "utf8");

  const bundle = createV2App({ dbPath: ":memory:", v1StorePath: v1Path });
  const app = express();
  app.use("/api/v2", bundle.router);
  const server = app.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/v2`;

    const apply1 = await fetch(`${base}/migration/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(apply1.status, 200);

    // Simulate a pre-Stage-1 panel image arriving in v1 only while the row already exists in v2
    const driftedProject = makeSampleProject();
    driftedProject.chapters[0].panels[0].imageUrl =
      "https://res.cloudinary.com/demo/image/upload/v99/repaired-live-row.webp";
    fs.writeFileSync(v1Path, JSON.stringify({ projects: [driftedProject] }), "utf8");

    const cmpBefore = (await (await fetch(`${base}/migration/compare`)).json()) as { allInSync: boolean };
    assert.equal(cmpBefore.allInSync, false);

    const apply2 = await fetch(`${base}/migration/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(apply2.status, 200);

    const cmpAfter = (await (await fetch(`${base}/migration/compare`)).json()) as { allInSync: boolean };
    assert.equal(cmpAfter.allInSync, true);
    assert.equal(
      bundle.repo.getPanel("pan-1").imageUrl,
      "https://res.cloudinary.com/demo/image/upload/v99/repaired-live-row.webp",
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    bundle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
