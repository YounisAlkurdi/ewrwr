import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import express from "express";
import { createV2App } from "./index";
import { getProjectDocument } from "./repositories/storeReadModel";
import { mirrorImageTargetToV2, syncProjectToV2Repo } from "./repositories/syncProjectSnapshotToV2";

function createTempV1Store(payload: Record<string, unknown>): { dir: string; filePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-stage3-"));
  const filePath = path.join(dir, "studio-store.json");
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return { dir, filePath };
}

async function withServer(
  v1StorePath: string,
  fn: (baseUrl: string, bundle: ReturnType<typeof createV2App>) => Promise<void>,
): Promise<void> {
  const bundle = createV2App({ dbPath: ":memory:", v1StorePath, autoSeedReadModel: true });
  const app = express();
  app.use("/api/v2", bundle.router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v2`;
  try {
    await fn(baseUrl, bundle);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    bundle.close();
  }
}

function makeSampleProject(updatedAt = "2026-12-30") {
  return {
    id: "proj-s3",
    title: "مشروع اختبار المرحلة الثالثة",
    genre: "أكشن",
    updatedAt,
    knowledgeLibrary: [{ id: "kw-1", title: "مرجع عالم", notes: "تفاصيل محفوظة" }],
    deletedKnowledgeWorkIds: ["kw-deleted-9"],
    characters: [
      { id: "char-1", name: "كريم", role: "بطل", portraitUrl: "" },
    ],
    environments: [
      {
        id: "env-1",
        name: "الساحة القديمة",
        description: "ساحة حجرية",
        referenceUrl: "https://res.cloudinary.com/demo/image/upload/env1.png",
        subLandmarks: [],
      },
    ],
    propCards: [
      { id: "prop-1", name: "سيف فضي", heroImageUrl: "" },
    ],
    chapters: [
      {
        id: "ch-1",
        number: 1,
        title: "البداية",
        status: "draft",
        panels: [
          {
            id: "pan-1",
            orderIndex: 1,
            sceneIndex: 1,
            environmentId: "env-1",
            visualDirection: "Wide establishing shot of an ancient stone plaza at dawn",
            dialogueBubbles: [],
          },
        ],
      },
    ],
  };
}

describe("Stage 3 cutover regressions", () => {
  test("cold boot seeds lossless SQLite v2 read-model and store_meta without modifying v1", async () => {
    const tmp = createTempV1Store({
      revision: 42,
      updatedAt: "2026-12-30T08:00:00.000Z",
      deletedProjectIds: ["proj-gone-1"],
      projects: [makeSampleProject()],
    });
    const originalV1 = fs.readFileSync(tmp.filePath, "utf8");
    try {
      await withServer(tmp.filePath, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/store/projects`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          ok: boolean;
          source: string;
          revision: number;
          deletedProjectIds: string[];
          projects: Array<Record<string, unknown>>;
        };
        assert.equal(body.ok, true);
        assert.equal(body.source, "v2-sqlite");
        assert.equal(body.revision, 42);
        assert.ok(body.deletedProjectIds.includes("proj-gone-1"));
        assert.equal(body.projects.length, 1);
        assert.deepEqual(body.projects[0].deletedKnowledgeWorkIds, ["kw-deleted-9"]);
        assert.equal(Array.isArray(body.projects[0].knowledgeLibrary), true);
        assert.equal((body.projects[0].knowledgeLibrary as unknown[]).length, 1);
      });
      assert.equal(fs.readFileSync(tmp.filePath, "utf8"), originalV1);
    } finally {
      fs.rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  test("volatile v1UpdatedAt differences never trigger spurious HTTP 409 version bumps", async () => {
    const tmp = createTempV1Store({
      revision: 1,
      projects: [makeSampleProject("2026-12-30")],
    });
    try {
      await withServer(tmp.filePath, async (baseUrl, bundle) => {
        const vRes = await fetch(`${baseUrl}/sync/versions`);
        const vBody = (await vRes.json()) as { versions: { projects: Record<string, number> } };
        const initialVersion = vBody.versions.projects["proj-s3"];
        assert.equal(typeof initialVersion, "number");

        // Re-sync with a different volatile updatedAt timestamp but identical semantic data
        syncProjectToV2Repo(bundle.repo, makeSampleProject("2026-12-30T12:34:56.789Z"));
        const afterSyncProj = bundle.repo.getProject("proj-s3");
        assert.equal(afterSyncProj.version, initialVersion);

        // Semantic no-op patch (untracked field) must NOT bump version
        const noop = await fetch(`${baseUrl}/sync/patch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ops: [
              {
                projectId: "proj-s3",
                kind: "project-meta",
                expectedVersion: initialVersion,
                patch: { genre: "خيال" },
              },
            ],
          }),
        });
        assert.equal(noop.status, 200);
        assert.equal(bundle.repo.getProject("proj-s3").version, initialVersion);

        // First real patch succeeds using initialVersion and returns authoritative new version
        const p1 = await fetch(`${baseUrl}/sync/patch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ops: [
              {
                projectId: "proj-s3",
                kind: "project-meta",
                expectedVersion: initialVersion,
                patch: { title: "عنوان معدل 1" },
              },
            ],
          }),
        });
        assert.equal(p1.status, 200);
        const p1Body = (await p1.json()) as { versions: Record<string, number> };
        const nextVersion = p1Body.versions["project:proj-s3"];
        assert.equal(nextVersion, initialVersion + 1);

        // Calling syncProjectToV2Repo right after with the original updatedAt must not bump again
        syncProjectToV2Repo(bundle.repo, { ...makeSampleProject("2026-12-30"), title: "عنوان معدل 1" });
        assert.equal(bundle.repo.getProject("proj-s3").version, nextVersion);

        // Second single-tab patch using nextVersion succeeds (200)
        const p2 = await fetch(`${baseUrl}/sync/patch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ops: [
              {
                projectId: "proj-s3",
                kind: "project-meta",
                expectedVersion: nextVersion,
                patch: { title: "عنوان معدل 2" },
              },
            ],
          }),
        });
        assert.equal(p2.status, 200);

        // A genuinely stale version from another tab still gets blocked with 409
        const stale = await fetch(`${baseUrl}/sync/patch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ops: [
              {
                projectId: "proj-s3",
                kind: "project-meta",
                expectedVersion: initialVersion,
                patch: { title: "تعارض متعمد" },
              },
            ],
          }),
        });
        assert.equal(stale.status, 409);

        // Document read model reflects the latest patch immediately
        const doc = getProjectDocument(bundle.repo.db, "proj-s3");
        assert.equal(doc?.title, "عنوان معدل 2");
      });
    } finally {
      fs.rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  test("chapter pipeline telemetry record endpoint persists live states and validates input", async () => {
    const tmp = createTempV1Store({
      revision: 1,
      projects: [makeSampleProject()],
    });
    try {
      await withServer(tmp.filePath, async (baseUrl) => {
        const r1 = await fetch(`${baseUrl}/projects/proj-s3/chapters/ch-1/pipeline/record`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage: "bible", status: "running" }),
        });
        assert.equal(r1.status, 200);
        const b1 = (await r1.json()) as {
          pipeline: { stages: Array<{ stage: string; status: string; attempts: number; errorMessage: string | null }> };
        };
        const bible1 = b1.pipeline.stages.find((s) => s.stage === "bible");
        assert.equal(bible1?.status, "running");
        assert.equal(bible1?.attempts, 1);

        const r2 = await fetch(`${baseUrl}/projects/proj-s3/chapters/ch-1/pipeline/record`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stage: "bible",
            status: "failed",
            errorCode: "RATE_LIMIT",
            errorMessage: "تم تجاوز الحد",
          }),
        });
        assert.equal(r2.status, 200);
        const b2 = (await r2.json()) as {
          pipeline: { stages: Array<{ stage: string; status: string; errorMessage: string | null }> };
        };
        assert.equal(b2.pipeline.stages.find((s) => s.stage === "bible")?.errorMessage, "تم تجاوز الحد");

        const r3 = await fetch(`${baseUrl}/projects/proj-s3/chapters/ch-1/pipeline/record`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage: "bible", status: "succeeded" }),
        });
        assert.equal(r3.status, 200);
        const b3 = (await r3.json()) as {
          pipeline: { stages: Array<{ stage: string; status: string; errorMessage: string | null }> };
        };
        const bible3 = b3.pipeline.stages.find((s) => s.stage === "bible");
        assert.equal(bible3?.status, "succeeded");
        assert.equal(bible3?.errorMessage, null);

        const bad = await fetch(`${baseUrl}/projects/proj-s3/chapters/ch-1/pipeline/record`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage: "bible", status: "bogus" }),
        });
        assert.equal(bad.status, 400);
      });
    } finally {
      fs.rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  test("mirrorImageTargetToV2 keeps project_documents in sync for all asset kinds", async () => {
    const tmp = createTempV1Store({
      revision: 1,
      projects: [makeSampleProject()],
    });
    try {
      await withServer(tmp.filePath, async (_baseUrl, bundle) => {
        const charUrl = "https://res.cloudinary.com/demo/image/upload/char1.png";
        const envUrl = "https://res.cloudinary.com/demo/image/upload/env1-new.png";
        const subUrl = "https://res.cloudinary.com/demo/image/upload/sub1.png";
        const propUrl = "https://res.cloudinary.com/demo/image/upload/prop1.png";
        const panUrl = "https://res.cloudinary.com/demo/image/upload/pan1.png";

        assert.equal(
          mirrorImageTargetToV2(bundle.repo, { projectId: "proj-s3", kind: "character-portrait", entityId: "char-1" }, charUrl),
          true,
        );
        assert.equal(
          mirrorImageTargetToV2(bundle.repo, { projectId: "proj-s3", kind: "environment-ref", entityId: "env-1" }, envUrl),
          true,
        );
        assert.equal(
          mirrorImageTargetToV2(
            bundle.repo,
            {
              projectId: "proj-s3",
              kind: "sub-landmark-ref",
              entityId: "env-1",
              subLandmarkId: "sub-1",
              subLandmarkMeta: { name: "البوابة", englishDesc: "Stone gate" },
            },
            subUrl,
          ),
          true,
        );
        assert.equal(
          mirrorImageTargetToV2(bundle.repo, { projectId: "proj-s3", kind: "prop-hero", entityId: "prop-1" }, propUrl),
          true,
        );
        assert.equal(
          mirrorImageTargetToV2(
            bundle.repo,
            { projectId: "proj-s3", kind: "panel-image", entityId: "pan-1", chapterId: "ch-1" },
            panUrl,
            { width: 800, height: 1200 },
          ),
          true,
        );

        const doc = getProjectDocument(bundle.repo.db, "proj-s3") as Record<string, Array<Record<string, unknown>>>;
        assert.equal(doc.characters[0].portraitUrl, charUrl);
        assert.equal(doc.environments[0].referenceUrl, envUrl);
        assert.equal((doc.environments[0].subLandmarks as Array<Record<string, unknown>>)[0].referenceUrl, subUrl);
        assert.equal(doc.propCards[0].heroImageUrl, propUrl);
        assert.equal((doc.chapters[0].panels as Array<Record<string, unknown>>)[0].imageUrl, panUrl);
      });
    } finally {
      fs.rmSync(tmp.dir, { recursive: true, force: true });
    }
  });
});
