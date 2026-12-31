import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import sharp from "sharp";
import { computeImageSha256, validateBridgeImage } from "./bridgeImageGuard";
import { GeminiBridgeService } from "./geminiBridgeService";
import { compilePanelPrompt } from "./v2/prompt/promptCompiler";
import { StudioRepository } from "./v2/repositories/studioRepository";

async function makeSolidPng(width: number, height: number, r = 40, g = 80, b = 120): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

describe("Stage 2: Chrome Bridge hardening & barrier state lock", () => {
  test("rejects corrupt buffers, tiny DOM icons, wrong aspect ratios, and duplicate SHA-256 images", async () => {
    const corrupt = await validateBridgeImage({ buffer: Buffer.from("not-an-image") });
    assert.equal(corrupt.ok, false);
    assert.equal(corrupt.code, "INVALID_IMAGE_BUFFER");

    const tinyIcon = await makeSolidPng(96, 96);
    const tinyRes = await validateBridgeImage({ buffer: tinyIcon, expectedAspectRatio: "1:1" });
    assert.equal(tinyRes.ok, false);
    assert.equal(tinyRes.code, "IMAGE_TOO_SMALL");

    const landscape = await makeSolidPng(1280, 720);
    const wrongStrip = await validateBridgeImage({
      buffer: landscape,
      expectedAspectRatio: "9:16",
      isStripJob: true,
    });
    assert.equal(wrongStrip.ok, false);
    assert.equal(wrongStrip.code, "BAD_ASPECT_RATIO");

    const portrait = await makeSolidPng(800, 1200);
    const wrongWide = await validateBridgeImage({
      buffer: portrait,
      expectedAspectRatio: "16:9",
    });
    assert.equal(wrongWide.ok, false);
    assert.equal(wrongWide.code, "BAD_ASPECT_RATIO");

    const dup = await validateBridgeImage({
      buffer: portrait,
      expectedAspectRatio: "2:3",
      duplicateMatchPanelOrder: 1,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.code, "DUPLICATE_IMAGE_HASH");

    const valid = await validateBridgeImage({
      buffer: portrait,
      expectedAspectRatio: "2:3",
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.width, 800);
    assert.equal(valid.height, 1200);
    assert.equal(valid.sha256, computeImageSha256(portrait));
  });

  test("rejectJobWithRetryOnce retries exactly once with session reset, then marks failed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-s2-"));
    try {
      const svc = new GeminiBridgeService(dir);
      const job = svc.enqueueJob({
        projectId: "proj-1",
        chapterId: "ch-1",
        panelId: "pan-1",
        panelOrder: 1,
        prompt: "Test portrait",
        sceneIndex: 2,
      });

      const r1 = svc.rejectJobWithRetryOnce(job.id, "DUPLICATE_IMAGE_HASH", "صورة مكررة");
      assert.equal(r1.retried, true);
      assert.equal(r1.job?.status, "pending");
      assert.equal(r1.job?.resetSessionBeforeSend, true);
      assert.equal(r1.job?.validationRetries, 1);

      const r2 = svc.rejectJobWithRetryOnce(job.id, "DUPLICATE_IMAGE_HASH", "صورة مكررة");
      assert.equal(r2.retried, false);
      assert.equal(r2.job?.status, "failed");
      assert.equal(r2.job?.rejectionCode, "DUPLICATE_IMAGE_HASH");

      // Completed SHA-256 lookup catches duplicate captures cleanly
      const job2 = svc.enqueueJob({
        projectId: "proj-1",
        chapterId: "ch-1",
        panelId: "pan-2",
        panelOrder: 2,
        prompt: "Test portrait 2",
      });
      svc.completeJob(job2.id, "/api/media/abc.webp", undefined, undefined, { width: 800, height: 1200 }, "deadbeef1234");
      const dupMatch = svc.findCompletedJobBySha256("proj-1", "deadbeef1234", job.id);
      assert.equal(dupMatch?.panelOrder, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("compilePanelPrompt emits deterministic barrier state lock for locked/closed vs open doors", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const proj = repo.createProject({ id: "p-bar", title: "اختبار الحواجز" });
      const ch = repo.createChapter({ id: "c-bar", projectId: proj.id, number: 1, title: "فصل" });
      const env = repo.createEnvironment({ id: "e-bar", projectId: proj.id, name: "مدخل", englishDesc: "Stone entrance" });

      const lockedPanel = repo.createPanel({
        id: "pan-lock",
        projectId: proj.id,
        chapterId: ch.id,
        orderIndex: 1,
        sceneIndex: 1,
        environmentId: env.id,
        action: "بوابة حديدية مغلقة ومقفولة بسلسلة ثقيلة",
        englishVisualPrompt: "Heavy iron gate locked with a chain and padlock",
      });
      const openPanel = repo.createPanel({
        id: "pan-open",
        projectId: proj.id,
        chapterId: ch.id,
        orderIndex: 2,
        sceneIndex: 2,
        environmentId: env.id,
        action: "الباب الخشبي مفتوح على مصراعيه",
        englishVisualPrompt: "Wooden door swung open wide into a dark hallway",
      });

      const snap = repo.getProjectSnapshot(proj.id);
      const lockedCompiled = compilePanelPrompt(snap, lockedPanel);
      const openCompiled = compilePanelPrompt(snap, openPanel);

      assert.match(lockedCompiled.prompt, /barrier: both leaves tightly closed flush together/i);
      assert.match(openCompiled.prompt, /barrier: barrier swung open clearly/i);
    } finally {
      repo.close();
    }
  });
});
