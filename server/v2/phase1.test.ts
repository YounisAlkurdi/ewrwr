import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { normalizeEntityKey } from "./domain/entities";
import {
  ConflictError,
  InvariantViolationError,
  NotFoundError,
  ValidationError,
} from "./domain/errors";
import { migrateV1StoreToV2 } from "./migration/migrateV1ToV2";
import { StudioRepository } from "./repositories/studioRepository";
import { createV2Router } from "./routes/createV2Router";

function createTempDbPath(prefix: string): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  return { dir, dbPath: path.join(dir, "studio-v2.sqlite") };
}

function cleanupTempDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

async function withHttpServer(
  repo: StudioRepository,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use("/api/v2", createV2Router(repo));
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

describe("المرحلة 1 — تدفق الاستوديو الكامل (End-to-End Studio Flow)", () => {
  it("ينشئ مشروعاً كاملاً (فصل صفري → مراجعة ببصمة نص → شخصية وزي → مكان ومعلم فرعي → أداة → لوحة بفقاعات) ويحفظ سجل التدقيق واللقطة بدقة", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const proj = repo.createProject({
        id: "proj-e2e",
        title: "تحقيق الساعة الصفرية",
        logline: "لغز زمني في ميناء قديم",
      });
      assert.equal(proj.version, 1);

      const ch0 = repo.createChapter({
        projectId: proj.id,
        number: 0,
        title: "الفصل الصفري — التمهيد",
        status: "drafting",
      });
      assert.equal(ch0.number, 0);

      const rev = repo.addRevision({
        projectId: proj.id,
        chapterId: ch0.id,
        label: "المسودة الأولى",
        text: "وقف المحقق أمام محطة الميناء القديم والمطر ينهمر.",
        setActive: true,
      });
      assert.match(rev.contentHash, /^[0-9a-f]{24}$/);

      const hero = repo.upsertCharacter({
        id: "char-hero",
        projectId: proj.id,
        canonicalName: "طارق المنصور",
        role: "protagonist",
        portraitUrl: "https://res.cloudinary.com/demo/image/upload/hero.png",
      });
      const outfit = repo.upsertOutfit({
        id: "outfit-coat",
        projectId: proj.id,
        characterId: hero.id,
        name: "المعطف الرمادي",
        description: "معطف صوفي طويل مقاوم للمطر",
      });
      assert.equal(outfit.characterId, hero.id);

      const env = repo.createEnvironment({
        id: "env-port",
        projectId: proj.id,
        name: "محطة الميناء القديم",
        landmarks: "ساعة حجرية وبوابة حديدية",
        referenceUrl: "https://res.cloudinary.com/demo/image/upload/port.png",
      });
      const sub = repo.createSubLandmark({
        id: "sub-gate",
        projectId: proj.id,
        environmentId: env.id,
        name: "البوابة الحديدية الشرقية",
        category: "physical-barrier",
      });
      const prop = repo.createPropCard({
        id: "prop-watch",
        projectId: proj.id,
        name: "ساعة الجيب النحاسية",
        heroImageUrl: "https://res.cloudinary.com/demo/image/upload/watch.png",
      });
      const panel = repo.createPanel({
        id: "panel-1",
        projectId: proj.id,
        chapterId: ch0.id,
        orderIndex: 1,
        sceneIndex: 1,
        environmentId: env.id,
        subLandmarkId: sub.id,
        action: "يرفع ساعة الجيب أمام ضوء الفانوس",
        activePropName: prop.name,
        imageUrl: "https://res.cloudinary.com/demo/image/upload/panel1.png",
        bubbles: [
          { id: "b1", kind: "speech", speaker: "طارق", text: "توقفت عند منتصف الليل..." },
          { kind: "sfx", speaker: "", text: "تِك.. تِك" },
        ],
      });

      assert.equal(panel.bubbles.length, 2);
      assert.ok(panel.bubbles[1].id, "يجب توليد معرّف تلقائي للفقاعة الناقصة");

      const snap = repo.getProjectSnapshot(proj.id);
      assert.equal(snap.chapters.length, 1);
      assert.equal(snap.chapters[0].activeRevisionId, rev.id);
      assert.equal(snap.chapters[0].panels.length, 1);
      assert.equal(snap.characters.length, 1);
      assert.equal(snap.outfits.length, 1);
      assert.equal(snap.environments.length, 1);
      assert.equal(snap.environments[0].subLandmarks.length, 1);
      assert.equal(snap.propCards.length, 1);

      const audit = repo.getAuditLog(proj.id, 20);
      assert.ok(audit.length >= 8, `متوقع 8+ سجلات تدقيق، وجد ${audit.length}`);
      assert.equal(audit[0].entityType, "panel");
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — منع التعارض المتزامن (Optimistic Locking / Tab A vs Tab B)", () => {
  it("يرفض حفظ التبويب B بإصدار قديم (409) ويحمي تعديل التبويب A من الضياع", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const proj = repo.createProject({ title: "المشروع الأصلي", logline: "v1" });
      const ch = repo.createChapter({ projectId: proj.id, number: 0, title: "التمهيد" });
      const panel = repo.createPanel({
        projectId: proj.id,
        chapterId: ch.id,
        orderIndex: 0,
        action: "حالة البداية",
      });

      // Tab A & Tab B both read panel.version === 1
      const tabASaved = repo.updatePanel(panel.id, {
        version: 1,
        action: "تعديل التبويب A المهم",
      });
      assert.equal(tabASaved.version, 2);

      // Tab B tries to overwrite using stale version 1
      assert.throws(
        () => repo.updatePanel(panel.id, { version: 1, action: "كتابة التبويب B فوق A" }),
        (err: unknown) => err instanceof ConflictError && err.status === 409,
      );

      // Tab B tries to soft-delete using stale version 1
      assert.throws(
        () => repo.softDeletePanel(panel.id, 1),
        (err: unknown) => err instanceof ConflictError && err.status === 409,
      );

      const current = repo.getPanel(panel.id);
      assert.equal(current.version, 2);
      assert.equal(current.action, "تعديل التبويب A المهم");
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — الحذف الناعم وعدم الإحياء (Soft Delete Tombstones & Restore)", () => {
  it("يخفي العناصر المحذوفة، يمنع تعديلها، يمنع إحياءها بالترحيل، ويسمح باستعادتها صراحةً أو إعادة إنشاء رقم الفصل", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const proj = repo.createProject({ id: "proj-del", title: "اختبار الحذف" });
      const ch0 = repo.createChapter({ id: "ch-0", projectId: proj.id, number: 0, title: "فصل صفري أول" });
      const env = repo.createEnvironment({ id: "env-1", projectId: proj.id, name: "حجرة المرآب" });
      const sub = repo.createSubLandmark({
        id: "sub-1",
        projectId: proj.id,
        environmentId: env.id,
        name: "طاولة الفحص",
      });
      const prop = repo.createPropCard({ id: "prop-1", projectId: proj.id, name: "عدسة مكبرة" });
      const panel = repo.createPanel({
        id: "pn-1",
        projectId: proj.id,
        chapterId: ch0.id,
        orderIndex: 0,
        environmentId: env.id,
        subLandmarkId: sub.id,
      });

      const delEnv = repo.softDeleteEnvironment(env.id, env.version);
      repo.softDeleteSubLandmark(sub.id, sub.version);
      repo.softDeletePropCard(prop.id, prop.version);
      const delPanel = repo.softDeletePanel(panel.id, panel.version);
      repo.softDeleteChapter(ch0.id, ch0.version);

      // Snapshot hides all soft-deleted entities
      const snap = repo.getProjectSnapshot(proj.id);
      assert.equal(snap.environments.length, 0);
      assert.equal(snap.propCards.length, 0);
      assert.equal(snap.chapters.length, 0);

      // Editing a soft-deleted row fails even with latest version
      assert.throws(
        () => repo.updateEnvironment(env.id, { version: delEnv.version, name: "محاولة تعديل محذوف" }),
        (err: unknown) => err instanceof ConflictError && err.status === 409,
      );

      // Re-running v1 migration MUST NOT resurrect soft-deleted entities
      const fakeV1 = {
        projects: [
          {
            id: proj.id,
            title: proj.title,
            environments: [{ id: env.id, name: "حجرة المرآب", subLandmarks: [{ id: sub.id, name: "طاولة الفحص" }] }],
            propCards: [{ id: prop.id, name: "عدسة مكبرة" }],
            chapters: [{ id: ch0.id, number: 0, title: "فصل صفري أول", panels: [{ id: panel.id, orderIndex: 0 }] }],
          },
        ],
      };
      const reRunReport = migrateV1StoreToV2(fakeV1, repo);
      assert.equal(reRunReport.skippedDeleted, 3, "يجب تخطي env و prop و chapter المحذوفة دون النزول لأبنائها");
      assert.equal(repo.getRowState("sub_landmarks", sub.id), "deleted");
      assert.equal(repo.getRowState("panels", panel.id), "deleted");
      const snapAfterMigrate = repo.getProjectSnapshot(proj.id);
      assert.equal(snapAfterMigrate.environments.length, 0);
      assert.equal(snapAfterMigrate.propCards.length, 0);
      assert.equal(snapAfterMigrate.chapters.length, 0);

      // Partial unique index allows creating a NEW chapter #0 after soft-deleting old chapter #0
      const newCh0 = repo.createChapter({ id: "ch-0-new", projectId: proj.id, number: 0, title: "فصل صفري بديل" });
      assert.equal(newCh0.number, 0);

      // Explicit restore brings back env & panel with bumped version
      const restoredEnv = repo.restoreEnvironment(env.id, delEnv.version);
      assert.equal(restoredEnv.deletedAt, null);
      assert.equal(restoredEnv.version, delEnv.version + 1);
      const restoredPanel = repo.restorePanel(panel.id, delPanel.version);
      assert.equal(restoredPanel.deletedAt, null);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — حماية الصور السحابية من المسح الصامت (Media-Wipe Guard)", () => {
  it("يمنع مسح رابط https:// دائم على اللوحة/الأداة/المكان/المعلم/الشخصية إلا بتأكيد allowClearMedia: true", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const cloudUrl = "https://res.cloudinary.com/demo/image/upload/v1/important.png";
      const proj = repo.createProject({ title: "حماية الوسائط" });
      const ch = repo.createChapter({ projectId: proj.id, number: 1, title: "الأول" });
      const char = repo.upsertCharacter({
        projectId: proj.id,
        canonicalName: "سالم",
        portraitUrl: cloudUrl,
      });
      const env = repo.createEnvironment({
        projectId: proj.id,
        name: "المرصد",
        referenceUrl: cloudUrl,
      });
      const sub = repo.createSubLandmark({
        projectId: proj.id,
        environmentId: env.id,
        name: "التلسكوب",
        referenceUrl: cloudUrl,
      });
      const prop = repo.createPropCard({
        projectId: proj.id,
        name: "الخريطة",
        heroImageUrl: cloudUrl,
      });
      const panel = repo.createPanel({
        projectId: proj.id,
        chapterId: ch.id,
        orderIndex: 0,
        imageUrl: cloudUrl,
      });

      // Attempt silent wipe -> ALL must throw 422 InvariantViolationError
      assert.throws(
        () => repo.updatePanel(panel.id, { version: panel.version, imageUrl: null }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.throws(
        () => repo.updatePanel(panel.id, { version: panel.version, imageUrl: "/api/media/temp.png" }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.throws(
        () => repo.updatePropCard(prop.id, { version: prop.version, heroImageUrl: "" }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.throws(
        () => repo.updateEnvironment(env.id, { version: env.version, referenceUrl: null }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.throws(
        () => repo.updateSubLandmark(sub.id, { version: sub.version, referenceUrl: null }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );
      assert.throws(
        () =>
          repo.upsertCharacter({
            id: char.id,
            projectId: proj.id,
            canonicalName: char.canonicalName,
            portraitUrl: null,
          }),
        (err: unknown) => err instanceof InvariantViolationError && err.status === 422,
      );

      // URLs remain intact
      assert.equal(repo.getPanel(panel.id).imageUrl, cloudUrl);
      assert.equal(repo.getEnvironment(env.id).referenceUrl, cloudUrl);

      // Explicit allowClearMedia: true succeeds
      const cleared = repo.updatePanel(panel.id, {
        version: panel.version,
        imageUrl: null,
        allowClearMedia: true,
      });
      assert.equal(cleared.imageUrl, null);
      assert.equal(cleared.version, 2);
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — سلامة الروابط المرجعية (Cross-Reference Integrity)", () => {
  it("يرفض ربط لوحة بمكان مفقود أو محذوف أو معلم فرعي يتبع مكاناً أو مشروعاً آخر", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const p1 = repo.createProject({ title: "مشروع 1" });
      const p2 = repo.createProject({ title: "مشروع 2" });
      const ch1 = repo.createChapter({ projectId: p1.id, number: 0, title: "فصل 0" });
      const envA = repo.createEnvironment({ projectId: p1.id, name: "مكان أ" });
      const envB = repo.createEnvironment({ projectId: p1.id, name: "مكان ب" });
      const envOtherProj = repo.createEnvironment({ projectId: p2.id, name: "مكان مشروع آخر" });
      const subB = repo.createSubLandmark({ projectId: p1.id, environmentId: envB.id, name: "معلم في ب" });
      const envDeleted = repo.createEnvironment({ projectId: p1.id, name: "مكان سيُحذف" });
      repo.softDeleteEnvironment(envDeleted.id, envDeleted.version);

      // Missing env
      assert.throws(
        () => repo.createPanel({ projectId: p1.id, chapterId: ch1.id, orderIndex: 0, environmentId: "env-missing" }),
        (err: unknown) => err instanceof InvariantViolationError,
      );
      // Deleted env
      assert.throws(
        () => repo.createPanel({ projectId: p1.id, chapterId: ch1.id, orderIndex: 0, environmentId: envDeleted.id }),
        (err: unknown) => err instanceof InvariantViolationError,
      );
      // Cross-project env
      assert.throws(
        () => repo.createPanel({ projectId: p1.id, chapterId: ch1.id, orderIndex: 0, environmentId: envOtherProj.id }),
        (err: unknown) => err instanceof InvariantViolationError,
      );
      // Mismatched subLandmark (subB belongs to envB, not envA)
      assert.throws(
        () =>
          repo.createPanel({
            projectId: p1.id,
            chapterId: ch1.id,
            orderIndex: 0,
            environmentId: envA.id,
            subLandmarkId: subB.id,
          }),
        (err: unknown) => err instanceof InvariantViolationError,
      );
      // Adding subLandmark under deleted env
      assert.throws(
        () => repo.createSubLandmark({ projectId: p1.id, environmentId: envDeleted.id, name: "معلم يتيم" }),
        (err: unknown) => err instanceof InvariantViolationError,
      );
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — الحالات الغريبة والمدخلات المعادية (Edge Cases & Hostile Inputs)", () => {
  it("يرفض العناوين الفارغة وأرقام الفصول السالبة/المكررة والروابط الخبيثة ويحصّن ضد SQL Injection", () => {
    const repo = new StudioRepository(":memory:");
    try {
      assert.throws(() => repo.createProject({ title: "   " }), (err: unknown) => err instanceof ValidationError);
      assert.throws(
        () => repo.createProject({ id: "bad\0id", title: "اختبار" }),
        (err: unknown) => err instanceof ValidationError,
      );

      // SQL injection payload stored safely as literal text
      const sqliTitle = "مشروع'; DROP TABLE projects; --";
      const proj = repo.createProject({ title: sqliTitle });
      assert.equal(repo.getProject(proj.id).title, sqliTitle);
      assert.equal(repo.listProjects().length, 1);

      // Chapter validation
      assert.throws(
        () => repo.createChapter({ projectId: proj.id, number: -1, title: "سالب" }),
        (err: unknown) => err instanceof ValidationError,
      );
      repo.createChapter({ projectId: proj.id, number: 0, title: "صفري" });
      assert.throws(
        () => repo.createChapter({ projectId: proj.id, number: 0, title: "صفري مكرر" }),
        (err: unknown) => err instanceof ConflictError,
      );

      // Unsafe URL schemes
      for (const badUrl of ["javascript:alert(1)", "data:text/html,<script>x</script>", "vbscript:msgbox(1)"]) {
        assert.throws(
          () => repo.createEnvironment({ projectId: proj.id, name: "اختبار رابط", referenceUrl: badUrl }),
          (err: unknown) => err instanceof ValidationError,
        );
      }

      // Arabic Unicode normalization dedup
      const key1 = normalizeEntityKey("ساعة الجيب");
      const key2 = normalizeEntityKey("سَاعَةُ  الجيب\u200B");
      const key3 = normalizeEntityKey("ساعه الجيب");
      assert.equal(key1, key2);
      assert.equal(key2, key3);

      repo.createPropCard({ projectId: proj.id, name: "ساعة الجيب" });
      assert.throws(
        () => repo.createPropCard({ projectId: proj.id, name: "سَاعَةُ  الجيب\u200B" }),
        (err: unknown) => err instanceof ConflictError && err.status === 409,
      );
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — ذرية المعاملات والتراجع الكامل (Transaction Rollback Atomicity)", () => {
  it("يتراجع عن كل الكتابات عند الفشل في منتصف المعاملة ويدعم Savepoints المتداخلة بأمان", () => {
    const repo = new StudioRepository(":memory:");
    try {
      // Full root rollback
      assert.throws(() => {
        repo.withTransaction(() => {
          const p = repo.createProject({ id: "proj-rollback", title: "سيُلغى" });
          repo.createEnvironment({ id: "env-rollback", projectId: p.id, name: "مكان مؤقت" });
          throw new Error("boom mid-transaction");
        });
      }, /boom mid-transaction/);
      assert.equal(repo.getRowState("projects", "proj-rollback"), "missing");
      assert.equal(repo.getRowState("environments", "env-rollback"), "missing");

      // Nested savepoint rollback preserves outer work
      repo.withTransaction(() => {
        const p = repo.createProject({ id: "proj-outer", title: "يبقى سليماً" });
        try {
          repo.withTransaction(() => {
            repo.createEnvironment({ id: "env-inner-fail", projectId: p.id, name: "يفشل داخلياً" });
            throw new Error("inner failure");
          });
        } catch (err) {
          assert.match((err as Error).message, /inner failure/);
        }
        repo.createEnvironment({ id: "env-outer-ok", projectId: p.id, name: "ينجح خارجياً" });
      });

      assert.equal(repo.getRowState("projects", "proj-outer"), "live");
      assert.equal(repo.getRowState("environments", "env-inner-fail"), "missing");
      assert.equal(repo.getRowState("environments", "env-outer-ok"), "live");
    } finally {
      repo.close();
    }
  });
});

describe("المرحلة 1 — الثبات عبر إعادة التشغيل (Disk Persistence Across Restart)", () => {
  it("يحافظ على كامل البيانات والإصدارات والصور السحابية وشواهد الحذف بعد إغلاق القاعدة وإعادة فتحها", () => {
    const { dir, dbPath } = createTempDbPath("sifr-v2-restart");
    try {
      const repo1 = new StudioRepository(dbPath);
      const p = repo1.createProject({ id: "proj-disk", title: "اختبار القرص" });
      const ch = repo1.createChapter({ projectId: p.id, number: 0, title: "التمهيد" });
      const env = repo1.createEnvironment({
        id: "env-keep",
        projectId: p.id,
        name: "الميناء",
        referenceUrl: "https://res.cloudinary.com/demo/image/upload/keep.png",
      });
      const envDel = repo1.createEnvironment({ id: "env-gone", projectId: p.id, name: "محذوف" });
      repo1.softDeleteEnvironment(envDel.id, envDel.version);
      repo1.createPanel({
        id: "pn-disk",
        projectId: p.id,
        chapterId: ch.id,
        orderIndex: 0,
        environmentId: env.id,
        imageUrl: "https://res.cloudinary.com/demo/image/upload/p0.png",
      });
      repo1.close();

      // Reopen fresh instance simulating server restart
      const repo2 = new StudioRepository(dbPath);
      const snap = repo2.getProjectSnapshot("proj-disk");
      assert.equal(snap.environments.length, 1);
      assert.equal(snap.environments[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/keep.png");
      assert.equal(snap.chapters[0].panels[0].imageUrl, "https://res.cloudinary.com/demo/image/upload/p0.png");
      assert.equal(repo2.getRowState("environments", "env-gone"), "deleted");
      assert.ok(repo2.getAuditLog("proj-disk", 10).length >= 5);
      repo2.close();
    } finally {
      cleanupTempDir(dir);
    }
  });
});

describe("المرحلة 1 — ترحيل بيانات v1 الفوضوية + بيانات الإنتاج الحقيقية (Migration & Idempotency)", () => {
  it("ينظّف بيانات v1 فوضوية: يزيل التكرار العربي مع تفضيل الرابط السحابي، يصلح الفقاعات، يفك الروابط المكسورة، ويحترم شواهد الحذف", () => {
    const repo = new StudioRepository(":memory:");
    try {
      const messyV1 = {
        projects: [
          {
            id: "proj-messy",
            title: "مشروع اختبار التنظيف",
            deletedEnvironmentIds: ["env-dead"],
            deletedCharacterIds: ["char-dead"],
            deletedOutfitIds: ["outfit-dead"],
            characters: [
              { id: "char-dead", canonicalName: "شخصية محذوفة" },
              { id: "char-live", canonicalName: "بطل" },
            ],
            outfits: [{ id: "outfit-dead", label: "زي محذوف", characterId: "char-dead" }],
            environments: [
              { id: "env-dead", name: "مكان محذوف", subLandmarks: [{ id: "sub-orphan", name: "معلم يتيم" }] },
              {
                id: "env-live",
                name: "المرآب",
                referenceUrl: "data:image/png;base64,iVBORw0KGgo=",
                subLandmarks: [
                  { id: "sub-dup-1", name: "الباب الحديدي", referenceUrl: "" },
                  {
                    id: "sub-dup-2",
                    name: "البَابُ  الحديدى\u200B",
                    referenceUrl: "https://res.cloudinary.com/demo/image/upload/door.png",
                  },
                ],
              },
            ],
            propCards: [
              { id: "prop-a", name: "ساعة الجيب", heroImageUrl: "" },
              {
                id: "prop-b",
                name: "ساعه   الجيب",
                heroImageUrl: "https://res.cloudinary.com/demo/image/upload/watch.png",
              },
            ],
            chapters: [
              {
                id: "ch-0",
                number: 0,
                title: "تمهيد",
                panels: [
                  {
                    id: "pn-bad-env",
                    orderIndex: 0,
                    environmentId: "env-dead",
                    subLandmarkId: "sub-orphan",
                    bubbles: [{ kind: "speech", speaker: "بطل", text: "فقاعة بلا id" }],
                  },
                ],
              },
            ],
          },
        ],
      };

      const report = migrateV1StoreToV2(messyV1, repo);
      assert.equal(report.dedupedProps, 1);
      assert.equal(report.dedupedSubLandmarks, 1);
      assert.equal(report.repairedBubbles, 1);
      assert.equal(report.fixedEnvBindings, 2);
      assert.ok(report.skippedDeleted >= 3);
      assert.ok(report.warnings.some((w) => w.includes("data:image")));

      const snap = repo.getProjectSnapshot("proj-messy");
      assert.equal(snap.characters.length, 1);
      assert.equal(snap.outfits.length, 0);
      assert.equal(snap.environments.length, 1);
      assert.equal(snap.environments[0].subLandmarks.length, 1);
      assert.equal(
        snap.environments[0].subLandmarks[0].referenceUrl,
        "https://res.cloudinary.com/demo/image/upload/door.png",
      );
      assert.equal(snap.propCards.length, 1);
      assert.equal(
        snap.propCards[0].heroImageUrl,
        "https://res.cloudinary.com/demo/image/upload/watch.png",
      );
      assert.equal(snap.chapters[0].panels[0].environmentId, null);
      assert.equal(snap.chapters[0].panels[0].subLandmarkId, null);
      assert.ok(snap.chapters[0].panels[0].bubbles[0].id.startsWith("b-pn-bad-env-0-"));
    } finally {
      repo.close();
    }
  });

  it("يرحّل ملف الإنتاج الحقيقي data/studio-store.json للقراءة فقط إلى SQLite مؤقت دون مسّه ويكون idempotent 100%", () => {
    const storePath = path.resolve("data/studio-store.json");
    if (!fs.existsSync(storePath)) {
      return;
    }
    const rawBytes = fs.readFileSync(storePath);
    const hashBefore = crypto.createHash("sha256").update(rawBytes).digest("hex");
    const v1Store = JSON.parse(rawBytes.toString("utf8")) as {
      projects: Array<{ id: string }>;
    };

    const { dir, dbPath } = createTempDbPath("sifr-v2-real-migrate");
    try {
      const repo = new StudioRepository(dbPath);
      const report1 = migrateV1StoreToV2(v1Store, repo);
      assert.equal(report1.projectsMigrated, v1Store.projects.length);

      const snap1 = repo.getProjectSnapshot("proj-1797959706546");
      assert.equal(snap1.project.title, "تحقيق الساعة الصفرية");
      assert.equal(snap1.chapters.length, 3);
      assert.equal(snap1.characters.length, 7);
      assert.equal(snap1.environments.length, 13);
      assert.equal(snap1.propCards.length, 8);

      const allBubbles1 = snap1.chapters.flatMap((c) => c.panels.flatMap((pn) => pn.bubbles));
      assert.ok(allBubbles1.every((b) => typeof b.id === "string" && b.id.length > 0));

      const countCloudUrls = (s: typeof snap1): string[] => {
        const urls: string[] = [];
        for (const e of s.environments) {
          if (e.referenceUrl?.startsWith("https://")) urls.push(e.referenceUrl);
          for (const sl of e.subLandmarks) {
            if (sl.referenceUrl?.startsWith("https://")) urls.push(sl.referenceUrl);
          }
        }
        for (const pc of s.propCards) {
          if (pc.heroImageUrl?.startsWith("https://")) urls.push(pc.heroImageUrl);
        }
        for (const ch of s.characters) {
          if (ch.portraitUrl?.startsWith("https://")) urls.push(ch.portraitUrl);
          if (ch.expressionsSheetUrl?.startsWith("https://")) urls.push(ch.expressionsSheetUrl);
        }
        for (const c of s.chapters) {
          for (const pn of c.panels) {
            if (pn.imageUrl?.startsWith("https://")) urls.push(pn.imageUrl);
          }
        }
        return urls.sort();
      };

      const cloudUrls1 = countCloudUrls(snap1);
      assert.ok(cloudUrls1.length >= 30, `متوقع >= 30 رابط سحابي محفوظ، وجد ${cloudUrls1.length}`);

      // Second migration run MUST be 100% idempotent
      const report2 = migrateV1StoreToV2(v1Store, repo);
      assert.equal(report2.projectsMigrated, report1.projectsMigrated);
      const snap2 = repo.getProjectSnapshot("proj-1797959706546");
      assert.equal(snap2.chapters.length, snap1.chapters.length);
      assert.equal(snap2.environments.length, snap1.environments.length);
      assert.equal(snap2.propCards.length, snap1.propCards.length);
      assert.deepEqual(countCloudUrls(snap2), cloudUrls1);
      repo.close();

      // Verify live v1 store file was NOT touched
      const hashAfter = crypto.createHash("sha256").update(fs.readFileSync(storePath)).digest("hex");
      assert.equal(hashAfter, hashBefore);
    } finally {
      cleanupTempDir(dir);
    }
  });
});

describe("المرحلة 1 — اختبارات HTTP حقيقية على موجه Express v2", () => {
  it("يدير دورة HTTP كاملة: 201 إنشاء → 200 قراءة → 200 تعديل → 409 تعارض → 422 ربط بمحذوف → استعادة → 422 حماية صورة → 404 → 400", async () => {
    const repo = new StudioRepository(":memory:");
    try {
      await withHttpServer(repo, async (base) => {
        // 404 on missing project
        const missingRes = await fetch(`${base}/projects/does-not-exist`);
        assert.equal(missingRes.status, 404);

        // 400 on invalid body
        const badRes = await fetch(`${base}/projects`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "   " }),
        });
        assert.equal(badRes.status, 400);

        // 201 create project
        const createRes = await fetch(`${base}/projects`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: "proj-http", title: "مشروع HTTP" }),
        });
        assert.equal(createRes.status, 201);
        const createdProj = (await createRes.json()) as { project: { id: string; version: number } };
        assert.equal(createdProj.project.version, 1);

        // 200 update project -> v2
        const patchOk = await fetch(`${base}/projects/proj-http`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1, title: "مشروع HTTP محدّث" }),
        });
        assert.equal(patchOk.status, 200);

        // 409 stale update using v1
        const patchStale = await fetch(`${base}/projects/proj-http`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1, title: "تعارض" }),
        });
        assert.equal(patchStale.status, 409);

        // Create chapter 0 & environment
        const chRes = await fetch(`${base}/projects/proj-http/chapters`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: "ch-http-0", number: 0, title: "تمهيد" }),
        });
        assert.equal(chRes.status, 201);

        const envRes = await fetch(`${base}/projects/proj-http/environments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: "env-http", name: "محطة" }),
        });
        assert.equal(envRes.status, 201);

        // Soft-delete env -> v2
        const delEnvRes = await fetch(`${base}/environments/env-http?version=1`, { method: "DELETE" });
        assert.equal(delEnvRes.status, 200);

        // 422 linking panel to deleted env
        const badPanelRes = await fetch(`${base}/chapters/ch-http-0/panels`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderIndex: 0, environmentId: "env-http" }),
        });
        assert.equal(badPanelRes.status, 422);

        // Restore env -> v3
        const restoreRes = await fetch(`${base}/environments/env-http/restore?version=2`, { method: "POST" });
        assert.equal(restoreRes.status, 200);

        // 201 create panel with Cloudinary URL linked to restored env
        const panelRes = await fetch(`${base}/chapters/ch-http-0/panels`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: "pn-http-1",
            orderIndex: 0,
            environmentId: "env-http",
            imageUrl: "https://res.cloudinary.com/demo/image/upload/http.png",
          }),
        });
        assert.equal(panelRes.status, 201);

        // 422 silent media wipe blocked
        const wipeRes = await fetch(`${base}/panels/pn-http-1`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1, imageUrl: null }),
        });
        assert.equal(wipeRes.status, 422);

        // 200 explicit wipe allowed
        const wipeOkRes = await fetch(`${base}/panels/pn-http-1`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1, imageUrl: null, allowClearMedia: true }),
        });
        assert.equal(wipeOkRes.status, 200);

        // Snapshot & audit
        const snapRes = await fetch(`${base}/projects/proj-http/snapshot`);
        assert.equal(snapRes.status, 200);
        const snapData = (await snapRes.json()) as {
          snapshot: { chapters: Array<{ panels: Array<{ imageUrl: string | null }> }> };
        };
        assert.equal(snapData.snapshot.chapters[0].panels[0].imageUrl, null);

        const auditRes = await fetch(`${base}/projects/proj-http/audit`);
        assert.equal(auditRes.status, 200);
        const auditData = (await auditRes.json()) as { entries: Array<{ action: string }> };
        assert.ok(auditData.entries.length >= 6);
      });
    } finally {
      repo.close();
    }
  });
});

// Sanity assertion to ensure NotFoundError import stays used for direct lookup checks
describe("المرحلة 1 — أخطاء الاستعلام المباشر", () => {
  it("يرمي NotFoundError (404) عند طلب مشروع أو مكان أو لوحة غير موجودة", () => {
    const repo = new StudioRepository(":memory:");
    try {
      assert.throws(() => repo.getProject("nope"), (e: unknown) => e instanceof NotFoundError && e.status === 404);
      assert.throws(() => repo.getEnvironment("nope"), (e: unknown) => e instanceof NotFoundError && e.status === 404);
      assert.throws(() => repo.getPanel("nope"), (e: unknown) => e instanceof NotFoundError && e.status === 404);
    } finally {
      repo.close();
    }
  });
});
