import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createV2App } from "./index";
import { migrateV1StoreToV2 } from "./migration/migrateV1ToV2";
import { compilePanelPrompt, findMatchingProp, isEmptyPropName } from "./prompt/promptCompiler";
import { auditChapterContinuity } from "./qa/continuityGate";
import { StudioRepository } from "./repositories/studioRepository";

describe("Stages D/E/F: prompt compiler fixes, continuity gate, and cutover status", () => {
  it("filters empty Arabic/English prop placeholders and matches Arabic definite prop names", () => {
    assert.equal(isEmptyPropName("بدون"), true);
    assert.equal(isEmptyPropName("لا يوجد"), true);
    assert.equal(isEmptyPropName("none"), true);
    assert.equal(isEmptyPropName("-"), true);
    assert.equal(isEmptyPropName("ساعة جيب معدنية"), false);

    const cards = [
      {
        id: "prop-1",
        projectId: "p1",
        name: "ملف قضية أصفر مغلق",
        normalizedKey: "ملف قضيه اصفر مغلق",
        category: "prop" as const,
        canonicalDescAr: "",
        canonicalDescEn: "worn manila folder",
        defaultGrasp: "paper-edge",
        heroImageUrl: "https://example.com/folder.webp",
        extra: {},
        version: 1,
        createdAt: "",
        updatedAt: "",
        deletedAt: null,
      },
      {
        id: "prop-2",
        projectId: "p1",
        name: "شاشة عرض رقمية تبث خبراً عاجلاً",
        normalizedKey: "شاشه عرض رقميه تبث خبرا عاجلا",
        category: "prop" as const,
        canonicalDescAr: "",
        canonicalDescEn: "digital display screen",
        defaultGrasp: "rest",
        heroImageUrl: "https://example.com/screen.webp",
        extra: {},
        version: 1,
        createdAt: "",
        updatedAt: "",
        deletedAt: null,
      },
    ];

    assert.equal(findMatchingProp(cards, "ملف القضية الأصفر")?.id, "prop-1");
    assert.equal(findMatchingProp(cards, "شاشة العرض الرقمية")?.id, "prop-2");
    assert.equal(findMatchingProp(cards, "بدون"), null);
  });

  it("serializes structured visualFixed & styleProfile cleanly and collapses duplicate adjacent words", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const p = repo.createProject({
        id: "p-test",
        title: "تجربة",
        metadata: {
          styleProfile: {
            lineworkAndTone: "Crisp Korean manhwa cel shading",
            negativeGlobal: "blurry smudges",
          },
        },
      });
      const ch = repo.createChapter({ id: "ch-1", projectId: p.id, number: 0, title: "تمهيد" });
      const env = repo.createEnvironment({
        id: "env-1",
        projectId: p.id,
        name: "محطة",
        englishDesc: "Architectural architectural study of a dark train station",
        referenceUrl: "https://example.com/env.webp",
      });
      const char = repo.upsertCharacter({
        id: "char-1",
        projectId: p.id,
        canonicalName: "طارق",
        portraitUrl: "https://example.com/char.webp",
        extra: {
          visualFixed: {
            hair: "slate-gray hair",
            faceAndEyes: "golden-olive eyes",
            palette: "warm camel ochre",
          },
          primaryGarment: "bomber-jacket",
        },
      });
      repo.createPanel({
        id: "pan-1",
        projectId: p.id,
        chapterId: ch.id,
        orderIndex: 1,
        sceneIndex: 1,
        environmentId: env.id,
        shotType: "MS",
        action: "طارق ينظر للساعة",
        englishVisualPrompt: "Medium shot of Tariq standing calmly",
        activePropName: "بدون",
        graspType: "rest",
        extra: { characterIds: [char.id] },
      });

      const snap = repo.getProjectSnapshot(p.id);
      const compiled = compilePanelPrompt(snap, snap.chapters[0].panels[0]);
      assert.equal(compiled.prompt.includes("[object Object]"), false);
      assert.match(compiled.prompt, /Crisp Korean manhwa cel shading/);
      assert.match(compiled.prompt, /slate-gray hair/);
      assert.match(compiled.prompt, /golden-olive eyes/);
      assert.equal(/Architectural architectural/i.test(compiled.prompt), false);
      assert.match(compiled.negativePrompt, /blurry smudges/);
    } finally {
      repo.close();
    }
  });

  it("raises real Ch0 preflight quality on data/studio-store.json to 100/100 with zero [object Object] leaks", () => {
    const storePath = path.join(process.cwd(), "data", "studio-store.json");
    if (!fs.existsSync(storePath)) return;
    const raw = JSON.parse(fs.readFileSync(storePath, "utf8")) as Record<string, unknown>;
    const repo = new StudioRepository(":memory:");
    try {
      migrateV1StoreToV2(raw, repo);
      const snap = repo.getProjectSnapshot("proj-1797959706546");
      const ch0 = snap.chapters[0];
      assert.ok(ch0, "ch0 should exist");
      const report = auditChapterContinuity(snap, ch0.id);
      assert.equal(report.blockedPanels, 0);
      assert.equal(
        report.panels.some((p) => p.compiled.prompt.includes("[object Object]")),
        false,
        "No compiled prompt may contain [object Object]",
      );
      assert.equal(
        report.issueCountsByCode.PROP_CARD_MISSING ?? 0,
        0,
        "All real props should match canonical cards and 'بدون' must be ignored",
      );
      assert.equal(
        report.issueCountsByCode.PROP_GRASP_CONFLICT ?? 0,
        0,
        "Resting pocket watch on desk must not raise grasp conflict",
      );
      assert.equal(report.averageScore, 100);
    } finally {
      repo.close();
    }
  });

  it("exposes GET /api/v2/cutover/status reporting readyForReadOnlyV1Archive cleanly", async () => {
    const bundle = createV2App({ dbPath: ":memory:" });
    try {
      const storePath = path.join(process.cwd(), "data", "studio-store.json");
      if (fs.existsSync(storePath)) {
        const raw = JSON.parse(fs.readFileSync(storePath, "utf8")) as Record<string, unknown>;
        migrateV1StoreToV2(raw, bundle.repo);
      }
      const express = (await import("express")).default;
      const app = express();
      app.use("/api/v2", bundle.router);
      const server = app.listen(0);
      try {
        const addr = server.address() as { port: number };
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/v2/cutover/status`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          ok: boolean;
          allInSync: boolean;
          readyForReadOnlyV1Archive: boolean;
          samplePreflight: { averageScore: number; hasObjectObjectLeak: boolean } | null;
          checks: Array<{ id: string; passed: boolean }>;
        };
        assert.equal(body.ok, true);
        assert.equal(body.allInSync, true);
        assert.equal(body.readyForReadOnlyV1Archive, true);
        assert.equal(body.samplePreflight?.hasObjectObjectLeak, false);
        assert.equal(body.samplePreflight?.averageScore, 100);
        assert.ok(body.checks.length >= 4);
      } finally {
        server.close();
      }
    } finally {
      bundle.close();
    }
  });
});
