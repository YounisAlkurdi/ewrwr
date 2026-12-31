import assert from "node:assert/strict";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { ContentHashCache } from "./cache/contentHashCache";
import { migrateV1StoreToV2 } from "./migration/migrateV1ToV2";
import { compilePanelPrompt } from "./prompt/promptCompiler";
import { auditChapterContinuity, evaluatePanelGate } from "./qa/continuityGate";
import { StudioRepository } from "./repositories/studioRepository";
import { createPreflightRouter } from "./routes/createPreflightRouter";

function seedRichProject(repo: StudioRepository) {
  const proj = repo.createProject({
    id: "proj-p3",
    title: "تحقيق الساعة الصفرية",
    metadata: { styleProfile: "noir korean manhwa, sharp ink, moody rain lighting" },
  });
  const ch0 = repo.createChapter({
    id: "ch-p3-0",
    projectId: proj.id,
    number: 0,
    title: "الفصل الصفري",
  });
  const envA = repo.createEnvironment({
    id: "env-port",
    projectId: proj.id,
    name: "محطة الميناء القديم",
    englishDesc: "abandoned stone harbor station under cold night rain",
    lightingDefault: "cold blue moonlit shadows with warm lantern pools",
    referenceUrl: "https://res.cloudinary.com/demo/image/upload/port.png",
  });
  const envB = repo.createEnvironment({
    id: "env-garage",
    projectId: proj.id,
    name: "حجرة قرب المرآب",
    englishDesc: "cramped concrete room near a garage",
    referenceUrl: "https://res.cloudinary.com/demo/image/upload/garage.png",
  });
  repo.createEnvironment({
    id: "env-unused",
    projectId: proj.id,
    name: "قصر السراب البعيد",
    englishDesc: "SECRET_UNUSED_CASTLE_SHOULD_NOT_LEAK",
    referenceUrl: "https://res.cloudinary.com/demo/image/upload/castle.png",
  });
  const subGate = repo.createSubLandmark({
    id: "sub-gate",
    projectId: proj.id,
    environmentId: envA.id,
    name: "البوابة الحديدية",
    descriptionEn: "rusted wrought iron harbor gate",
    referenceUrl: "https://res.cloudinary.com/demo/image/upload/gate.png",
  });
  const hero = repo.upsertCharacter({
    id: "char-tariq",
    projectId: proj.id,
    canonicalName: "طارق المنصور",
    portraitUrl: "https://res.cloudinary.com/demo/image/upload/tariq.png",
    extra: { visualFixed: "lean detective, sharp dark eyes, short messy black hair", primaryGarment: "long camel coat" },
  });
  repo.upsertCharacter({
    id: "char-unused",
    projectId: proj.id,
    canonicalName: "شخصية غير حاضرة",
    portraitUrl: "https://res.cloudinary.com/demo/image/upload/unused.png",
    extra: { visualFixed: "SECRET_UNUSED_CHARACTER" },
  });
  const watch = repo.createPropCard({
    id: "prop-watch",
    projectId: proj.id,
    name: "ساعة الجيب",
    canonicalDescEn: "cracked brass pocket watch stopped at midnight",
    defaultGrasp: "palm-cradle",
    heroImageUrl: "https://res.cloudinary.com/demo/image/upload/watch.png",
  });
  const panel1 = repo.createPanel({
    id: "pn-1",
    projectId: proj.id,
    chapterId: ch0.id,
    orderIndex: 1,
    sceneIndex: 1,
    environmentId: envA.id,
    subLandmarkId: subGate.id,
    shotType: "close-up",
    englishVisualPrompt: "Tariq lifts the cracked brass watch beneath the lantern glow",
    activePropName: "سَاعَةُ  الجيب\u200B",
    graspType: "palm-cradle",
    imageUrl: null,
    bubbles: [{ id: "b1", kind: "speech", speaker: "طارق", text: "توقفت عند منتصف الليل..." }],
    extra: { characterIds: [hero.id], cameraAngle: "low-angle" },
  });
  return { proj, ch0, envA, envB, subGate, hero, watch, panel1 };
}

async function withHttpServer(repo: StudioRepository, fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use("/api/v2", createPreflightRouter(repo));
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

describe("المرحلة 3 — مترجم البرومبت المصغّر والحتمي (Minimal Prompt Compiler)", () => {
  it("يضم فقط الكيانات المرتبطة فعلياً باللوحة، يمنع تسرّب الدليل الكامل، ويحافظ على ثبات cacheKey مع الكاش", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { proj, panel1 } = seedRichProject(repo);
      const snapshot = repo.getProjectSnapshot(proj.id);

      const c1 = compilePanelPrompt(snapshot, panel1, { maxChars: 900, maxRefs: 4 });
      const c2 = compilePanelPrompt(snapshot, panel1, { maxChars: 900, maxRefs: 4 });

      assert.equal(c1.prompt, c2.prompt);
      assert.equal(c1.cacheKey, c2.cacheKey);
      assert.ok(c1.prompt.includes("cracked brass pocket watch"));
      assert.ok(c1.prompt.includes("grasp=palm-cradle"));
      assert.ok(c1.prompt.includes("abandoned stone harbor station"));
      assert.ok(c1.prompt.includes("rusted wrought iron harbor gate"));
      assert.ok(c1.prompt.includes("long camel coat"));

      // Must NOT bloat prompt with unrelated entities from bible!
      assert.ok(!c1.prompt.includes("SECRET_UNUSED_CASTLE_SHOULD_NOT_LEAK"));
      assert.ok(!c1.prompt.includes("SECRET_UNUSED_CHARACTER"));

      // Priority-ordered permanent https:// refs capped at 4
      assert.equal(c1.referenceUrls.length, 4);
      assert.deepEqual(c1.referenceUrls, [
        "https://res.cloudinary.com/demo/image/upload/port.png",
        "https://res.cloudinary.com/demo/image/upload/gate.png",
        "https://res.cloudinary.com/demo/image/upload/watch.png",
        "https://res.cloudinary.com/demo/image/upload/tariq.png",
      ]);

      // Changing non-visual bubble text does NOT change image cacheKey (0 wasted image regen!)
      const bubbleEdited = repo.updatePanel(panel1.id, {
        version: panel1.version,
        bubbles: [{ id: "b1", kind: "speech", speaker: "طارق", text: "حوار مختلف تماماً!" }],
      });
      const c3 = compilePanelPrompt(repo.getProjectSnapshot(proj.id), bubbleEdited, { maxChars: 900, maxRefs: 4 });
      assert.equal(c3.cacheKey, c1.cacheKey);

      // Integrates seamlessly with Phase 2 ContentHashCache
      const cache = new ContentHashCache(repo.db);
      let genCalls = 0;
      await cache.getOrCompute(c1.cacheKey, "panel-image", async () => {
        genCalls += 1;
        return { payload: { ok: true }, mediaUrl: "https://res.cloudinary.com/demo/image/upload/out.png" };
      });
      const hit = await cache.getOrCompute(c3.cacheKey, "panel-image", async () => {
        genCalls += 1;
        return { payload: {} };
      });
      assert.equal(genCalls, 1);
      assert.equal(hit.source, "cache");
    } finally {
      repo.close();
    }
  });

  it("يقصّ الوصف المتضخم بذكاء للالتزام بسقف التوكنز مع الحفاظ على الأداة والقبضة والحدث", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { proj, ch0 } = seedRichProject(repo);
      const bloatedEnv = repo.createEnvironment({
        id: "env-bloat",
        projectId: proj.id,
        name: "بيئة متضخمة",
        englishDesc: "massive gothic harbor hall with ancient pillars ".repeat(35),
      });
      const bloatedPanel = repo.createPanel({
        id: "pn-bloat",
        projectId: proj.id,
        chapterId: ch0.id,
        orderIndex: 2,
        environmentId: bloatedEnv.id,
        activePropName: "ساعة الجيب",
        graspType: "palm-cradle",
        englishVisualPrompt: "Hero inspects the watch while rain falls steadily across the dark wet stones ".repeat(15),
      });

      const res = compilePanelPrompt(repo.getProjectSnapshot(proj.id), bloatedPanel, { maxChars: 520 });
      assert.ok(res.prompt.length <= 520, `تجاوز السقف: ${res.prompt.length}`);
      assert.ok(res.trimmedFields.length > 0);
      assert.ok(res.prompt.includes("grasp=palm-cradle"));
      assert.ok(res.warnings.length > 0);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 3 — بوابة الاستمرارية والجودة قبل التوليد (Pre-Generation Continuity Gate)", () => {
  it("يلتقط كل أخطاء الاستوديو الحقيقية قبل حرق رصيد الصور: مكان مفقود، وصف فارغ، تسرّب عربي، تعارض قبضة، قفز مشهد، وأبعاد صورة تالفة", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { proj, ch0, envA, envB, panel1 } = seedRichProject(repo);

      // Clean panel passes with high score
      const okSnap = repo.getProjectSnapshot(proj.id);
      const okGate = evaluatePanelGate(okSnap, panel1);
      assert.equal(okGate.canGenerate, true);
      assert.equal(okGate.score, 100);

      // Panel 2: same sceneIndex=1 but JUMPS to envB, wrong grasp (rest instead of palm-cradle), Arabic leak, empty bubble
      const p2 = repo.createPanel({
        id: "pn-2",
        projectId: proj.id,
        chapterId: ch0.id,
        orderIndex: 2,
        sceneIndex: 1,
        environmentId: envB.id,
        englishVisualPrompt: "Tariq drops الساعة على الطاولة",
        activePropName: "ساعة الجيب",
        graspType: "rest",
        bubbles: [{ id: "b-empty", kind: "speech", speaker: "طارق", text: "   " }],
      });

      // Panel 3: no environment + empty visual direction + bad dimensions -> BLOCKED!
      const p3 = repo.createPanel({
        id: "pn-3",
        projectId: proj.id,
        chapterId: ch0.id,
        orderIndex: 3,
        sceneIndex: 2,
        environmentId: null,
        englishVisualPrompt: "",
        action: "",
        naturalWidth: 1600,
        naturalHeight: 300,
      });

      // Panel 4: unknown prop + missing env ref warning
      const envNoRef = repo.createEnvironment({
        id: "env-noref",
        projectId: proj.id,
        name: "زقاق بلا صورة",
      });
      const p4 = repo.createPanel({
        id: "pn-4",
        projectId: proj.id,
        chapterId: ch0.id,
        orderIndex: 4,
        sceneIndex: 2,
        environmentId: envNoRef.id,
        englishVisualPrompt: "Empty alley at midnight",
        activePropName: "مصباح غير مسجل",
      });

      const snap = repo.getProjectSnapshot(proj.id);
      const gate2 = evaluatePanelGate(snap, p2, { prevPanelInSameScene: panel1 });
      assert.equal(gate2.canGenerate, true);
      assert.ok(gate2.warnings.some((w) => w.code === "SCENE_ENV_JUMP"));
      assert.ok(gate2.warnings.some((w) => w.code === "PROP_GRASP_CONFLICT"));
      assert.ok(gate2.warnings.some((w) => w.code === "ARABIC_LEAK_IN_ENGLISH_PROMPT"));
      assert.ok(gate2.warnings.some((w) => w.code === "EMPTY_BUBBLE_TEXT"));

      const gate3 = evaluatePanelGate(snap, p3, { expectedPortrait: true });
      assert.equal(gate3.canGenerate, false);
      assert.ok(gate3.errors.some((e) => e.code === "MISSING_ENVIRONMENT"));
      assert.ok(gate3.errors.some((e) => e.code === "EMPTY_VISUAL_DIRECTION"));
      assert.ok(gate3.errors.some((e) => e.code === "BAD_IMAGE_DIMENSIONS"));

      const gate4 = evaluatePanelGate(snap, p4);
      assert.ok(gate4.warnings.some((w) => w.code === "ENV_REF_MISSING"));
      assert.ok(gate4.warnings.some((w) => w.code === "PROP_CARD_MISSING"));

      // Full chapter preflight summary
      const chapterAudit = auditChapterContinuity(snap, ch0.id);
      assert.equal(chapterAudit.totalPanels, 4);
      assert.equal(chapterAudit.readyPanels, 3);
      assert.equal(chapterAudit.blockedPanels, 1);
      assert.equal(chapterAudit.issueCountsByCode.SCENE_ENV_JUMP, 1);
      assert.ok(chapterAudit.totalEstimatedTokens > 0);
      assert.ok(envA.id);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 3 — تدقيق بيانات الإنتاج الحقيقية (تحقيق الساعة الصفرية — قراءة فقط)", () => {
  it("يدقق الفصل الصفري (17 لوحة) والفصل الأول (13 لوحة) من data/studio-store.json ويُبقي كل البرومبتات ضمن السقف", () => {
    const storePath = path.resolve("data/studio-store.json");
    if (!fs.existsSync(storePath)) return;
    const v1Store = JSON.parse(fs.readFileSync(storePath, "utf8")) as unknown;
    const repo = new StudioRepository(":memory:");
    try {
      migrateV1StoreToV2(v1Store, repo);
      const snap = repo.getProjectSnapshot("proj-1797959706546");
      const ch0 = snap.chapters.find((c) => c.number === 0);
      const ch1 = snap.chapters.find((c) => c.number === 1);
      assert.ok(ch0 && ch1);

      const audit0 = auditChapterContinuity(snap, ch0.id, { maxChars: 900 });
      const audit1 = auditChapterContinuity(snap, ch1.id, { maxChars: 900 });

      assert.equal(audit0.totalPanels, 17);
      assert.equal(audit1.totalPanels, 13);
      assert.ok(audit0.panels.every((p) => p.compiled.prompt.length <= 900));
      assert.ok(audit1.panels.every((p) => p.compiled.prompt.length <= 900));
      assert.ok(audit0.panels.every((p) => p.compiled.cacheKey.startsWith("panel-image:v1:")));
      assert.equal(audit0.issueCountsByCode.MISSING_BUBBLE_ID ?? 0, 0);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 3 — اختبارات HTTP حقيقية لموجّه الفحص المسبق والبرومبت", () => {
  it("يخدم GET preflight وGET compile-prompt ويعيد 404 عند طلب فصل أو لوحة غير موجودة", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      const { proj, ch0, panel1 } = seedRichProject(repo);
      await withHttpServer(repo, async (base) => {
        const rPreflight = await fetch(`${base}/projects/${proj.id}/chapters/${ch0.id}/preflight?maxChars=700`);
        assert.equal(rPreflight.status, 200);
        const pf = (await rPreflight.json()) as {
          preflight: { totalPanels: number; readyPanels: number; blockedPanels: number };
        };
        assert.equal(pf.preflight.totalPanels, 1);
        assert.equal(pf.preflight.readyPanels, 1);
        assert.equal(pf.preflight.blockedPanels, 0);

        const rCompile = await fetch(`${base}/projects/${proj.id}/panels/${panel1.id}/compile-prompt`);
        assert.equal(rCompile.status, 200);
        const cg = (await rCompile.json()) as {
          gate: { canGenerate: boolean; compiled: { cacheKey: string; referenceUrls: string[] } };
        };
        assert.equal(cg.gate.canGenerate, true);
        assert.ok(cg.gate.compiled.cacheKey.startsWith("panel-image:v1:"));
        assert.equal(cg.gate.compiled.referenceUrls.length, 4);

        const r404Ch = await fetch(`${base}/projects/${proj.id}/chapters/nope/preflight`);
        assert.equal(r404Ch.status, 404);

        const r404Panel = await fetch(`${base}/projects/${proj.id}/panels/nope/compile-prompt`);
        assert.equal(r404Panel.status, 404);
      });
    } finally {
      repo.close();
    }
  });
});
