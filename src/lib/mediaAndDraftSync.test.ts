import assert from "node:assert/strict";
import test from "node:test";
import {
  collectMediaUrlsFromProjects,
  externalizeAllProjectMedia,
  findOrphanMediaFiles,
  repairMissingMediaRefs,
} from "../../server/mediaStoreHygiene";
import { createSeedProject } from "../data/seedProject";
import { syncChapterLocationsAndPositionsFromDraft } from "./draftBeatNormalizer";
import type { StudioProject } from "../types/studio";

const BIG_PNG_DATA_URL = `data:image/png;base64,${"A".repeat(4200)}`;
const VALID_HASH_1 = "aaaaaaaaaaaaaaaaaaaaaaaa.png";
const VALID_HASH_2 = "bbbbbbbbbbbbbbbbbbbbbbbb.jpg";
const VALID_HASH_3 = "cccccccccccccccccccccccc.png";

test("externalizeAllProjectMedia externalizes all image fields including referenceAngles, subLandmarks, propCards, poseAssets, and vfxLibrary", () => {
  let seq = 0;
  const saveFn = () => `/api/media/${String(++seq).padStart(24, "0")}.png`;

  const sample = [
    {
      id: "p1",
      seriesCoverUrl: BIG_PNG_DATA_URL,
      characters: [{ id: "c1", portraitUrl: BIG_PNG_DATA_URL }],
      environments: [
        {
          id: "e1",
          referenceUrl: BIG_PNG_DATA_URL,
          referenceAngles: {
            establishing: BIG_PNG_DATA_URL,
            reverse: BIG_PNG_DATA_URL,
            depth: BIG_PNG_DATA_URL,
          },
          subLandmarks: [{ id: "sl1", referenceUrl: BIG_PNG_DATA_URL }],
        },
      ],
      propCards: [{ id: "pr1", heroImageUrl: BIG_PNG_DATA_URL }],
      vfxLibrary: [{ id: "vx1", imageUrl: BIG_PNG_DATA_URL }],
      chapters: [
        {
          id: "ch1",
          coverImageUrl: BIG_PNG_DATA_URL,
          panels: [{ id: "pan1", imageUrl: BIG_PNG_DATA_URL }],
          poseAssets: [
            {
              id: "pa1",
              sheetUrl: BIG_PNG_DATA_URL,
              poses: [{ id: "po1", imageUrl: BIG_PNG_DATA_URL }],
            },
          ],
        },
      ],
      knowledgeLibrary: [{ id: "kw1", imageDataUrl: BIG_PNG_DATA_URL }],
    },
  ];

  const res = externalizeAllProjectMedia(sample, saveFn, 4096);
  assert.equal(res.changed, true);
  assert.equal(res.externalizedCount, 14);
  const urls = collectMediaUrlsFromProjects(res.projects);
  assert.equal(urls.size, 14);
});

test("repairMissingMediaRefs clears missing /api/media links cleanly without touching existing ones", () => {
  const sample = [
    {
      id: "p1",
      seriesCoverUrl: `/api/media/${VALID_HASH_1}`,
      environments: [
        {
          id: "e1",
          referenceUrl: `/api/media/${VALID_HASH_2}`,
          referenceAngles: { establishing: `/api/media/${VALID_HASH_1}`, reverse: `/api/media/${VALID_HASH_2}` },
          subLandmarks: [{ id: "sl1", referenceUrl: `/api/media/${VALID_HASH_2}`, locked: true }],
        },
      ],
      chapters: [
        {
          id: "ch1",
          coverImageUrl: `/api/media/${VALID_HASH_2}`,
          panels: [
            { id: "pan1", imageUrl: `/api/media/${VALID_HASH_1}`, approvalStatus: "approved" },
            { id: "pan2", imageUrl: `/api/media/${VALID_HASH_2}`, approvalStatus: "approved" },
          ],
        },
      ],
    },
  ];

  const res = repairMissingMediaRefs(sample, (filename) => filename === VALID_HASH_1);
  assert.equal(res.changed, true);
  assert.equal(res.repairedCount, 5);
  assert.deepEqual(res.missingUrls, [`/api/media/${VALID_HASH_2}`]);
  const proj = res.projects[0] as {
    seriesCoverUrl: string | null;
    chapters: Array<{ coverImageUrl: string | null; panels: Array<{ imageUrl: string | null; approvalStatus: string }> }>;
  };
  assert.equal(proj.seriesCoverUrl, `/api/media/${VALID_HASH_1}`);
  assert.equal(proj.chapters[0].coverImageUrl, null);
  assert.equal(proj.chapters[0].panels[0].imageUrl, `/api/media/${VALID_HASH_1}`);
  assert.equal(proj.chapters[0].panels[1].imageUrl, null);
  assert.equal(proj.chapters[0].panels[1].approvalStatus, "pending");
});

test("findOrphanMediaFiles protects live and backup URLs and respects grace window", () => {
  const files = [VALID_HASH_1, VALID_HASH_2, VALID_HASH_3];
  const protectedUrls = new Set([`/api/media/${VALID_HASH_1}`]);
  const ages: Record<string, number> = {
    [VALID_HASH_1]: 60 * 60 * 1000,
    [VALID_HASH_2]: 60 * 60 * 1000,
    [VALID_HASH_3]: 2 * 60 * 1000, // too fresh, must not delete
  };
  const orphans = findOrphanMediaFiles(files, protectedUrls, (f) => ages[f] ?? 0, 10 * 60 * 1000);
  assert.deepEqual(orphans, [VALID_HASH_2]);
});

test("syncChapterLocationsAndPositionsFromDraft enriches spatialZones, links subLandmarks, fills environmentId, and chains blockingAxis", () => {
  const base = createSeedProject() as StudioProject;
  const env = base.environments[0];
  env.spatialZones = { foreground: "", midground: "", background: "" };
  env.subLandmarks = [
    {
      id: "sl-dome",
      name: "قبة المِرصاد",
      descriptionAr: "قبة زجاجية مكسورة",
      referenceUrl: null,
    },
  ];
  const ch = base.chapters[0];
  ch.revisions = [
    {
      id: "rev-sync-1",
      revisionNumber: 1,
      text: "مشهد عند قبة المِرصاد",
      recapAfter: "",
      createdAt: "2026-12-27",
      sourceLabel: "test",
      providerRunId: null,
      approvalStatus: "pending",
      note: "",
      structuredBeats: [
        {
          beatIndex: 1,
          sceneIndex: 1,
          locationName: env.name,
          environmentAngle: "establishing",
          shotType: "wide",
          cameraAngle: "low-angle",
          blockingAxis: "R->L",
          visibleCharacters: [],
          foreground: "سياج حديدي مبلل",
          midground: "قبة المِرصاد تضيء",
          background: "وادي الرماد",
          activeHandAndProp: "",
          lightingMood: "بارد",
          dialogueLines: [],
        },
      ],
    },
  ];
  ch.activeRevisionId = "rev-sync-1";
  ch.panels = ch.panels.slice(0, 2).map((p, idx) => ({
    ...p,
    sceneIndex: 1,
    orderIndex: idx + 1,
    environmentId: idx === 0 ? "" : p.environmentId,
    subLandmarkId: undefined,
    blockingAxis: idx === 0 ? "R->L" : "",
    action: idx === 0 ? "لقطة عند قبة المِرصاد" : "متابعة الحركة",
  }));

  const res = syncChapterLocationsAndPositionsFromDraft(base, ch.id);
  assert.equal(res.updatedEnvironmentsCount, 1);
  assert.equal(res.linkedSubLandmarksCount, 1);
  assert.ok(res.updatedPanelsCount >= 2);

  const nextEnv = res.project.environments.find((e) => e.id === env.id)!;
  assert.equal(nextEnv.spatialZones?.foreground, "سياج حديدي مبلل");
  assert.equal(nextEnv.spatialZones?.background, "وادي الرماد");

  const nextCh = res.project.chapters.find((c) => c.id === ch.id)!;
  assert.equal(nextCh.panels[0].environmentId, env.id);
  assert.equal(nextCh.panels[0].subLandmarkId, "sl-dome");
  assert.equal(nextCh.panels[0].blockingAxis, "right-to-left");
  assert.equal(nextCh.panels[1].blockingAxis, "right-to-left");
  assert.ok((nextCh.referenceLock?.usedEnvironmentIds || []).includes(env.id));
});
