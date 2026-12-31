import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  computeProjectDataScore,
  detectDestructiveProjectDowngrade,
  selectBestStoreCandidate,
  type StoreSnapshotCandidate,
} from "./storeIntegrityGuard";
import { mergeProjectRecords } from "./projectMerge";
import { splitDynamicReferenceGrid } from "../../server/panelPostProcessor";
import type { StudioProject } from "../types/studio";

function makePopulatedProject(): StudioProject {
  const panels = Array.from({ length: 17 }, (_, i) => ({
    id: `pan-${i + 1}`,
    number: i + 1,
    sceneId: "sc1",
    prompt: `panel ${i + 1}`,
    imageUrl: i < 10 ? `https://res.cloudinary.com/demo/image/upload/v1/panel_${i + 1}.png` : undefined,
    bubbles: [],
  }));

  return {
    id: "proj-test",
    title: "تحقيق الساعة الصفرية",
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-29T13:07:23.000Z",
    characters: [
      {
        id: "char-1",
        name: "زياد",
        role: "protagonist",
        portraitUrl: "https://res.cloudinary.com/demo/image/upload/v1/char1.png",
        expressionsSheetUrl: "https://res.cloudinary.com/demo/image/upload/v1/char1_expr.png",
      },
    ],
    outfits: [],
    environments: [
      {
        id: "env-1",
        name: "محطة مهجورة",
        referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/env1.png",
        referenceUpdatedAt: "2026-12-29T13:00:00.000Z",
        subLandmarks: Array.from({ length: 7 }, (_, i) => ({
          id: `sl-${i + 1}`,
          name: `معلم ${i + 1}`,
          descriptionAr: `وصف ${i + 1}`,
          descriptionEn: `landmark ${i + 1}`,
          referenceUrl: `https://res.cloudinary.com/demo/image/upload/v1/sl_${i + 1}.png`,
          referenceUpdatedAt: "2026-12-29T13:05:00.000Z",
        })),
      },
    ],
    propCards: Array.from({ length: 8 }, (_, i) => ({
      id: `prop-${i + 1}`,
      name: `مقتنى ${i + 1}`,
      canonicalDescAr: `وصف عربي ${i + 1}`,
      canonicalDescEn: `canonical prop ${i + 1}`,
      defaultGrasp: "palm-cradle",
      heroImageUrl: `https://res.cloudinary.com/demo/image/upload/v1/prop_${i + 1}.png`,
    })),
    chapters: [
      {
        id: "ch-0",
        number: 0,
        title: "تمهيد",
        status: "draft",
        activeRevisionId: "rev-3",
        revisions: [
          { id: "rev-1", label: "مسودة 1", text: "نص الفصل الأول", createdAt: "2026-12-29T10:00:00.000Z" },
          { id: "rev-2", label: "مسودة 2", text: "نص الفصل الثاني", createdAt: "2026-12-29T11:00:00.000Z" },
          { id: "rev-3", label: "مسودة 3", text: "نص الفصل الثالث", createdAt: "2026-12-29T12:00:00.000Z" },
        ],
        panels,
      },
    ],
  } as unknown as StudioProject;
}

function makeEmptyWipedProject(): StudioProject {
  const base = makePopulatedProject();
  return {
    ...base,
    updatedAt: "2026-12-29T13:16:14.000Z",
    environments: [
      {
        ...base.environments[0],
        referenceUrl: null,
        subLandmarks: [],
      },
    ],
    propCards: [],
    chapters: [
      {
        ...base.chapters[0],
        activeRevisionId: undefined,
        revisions: [],
        panels: [],
      },
    ],
  } as unknown as StudioProject;
}

test("detectDestructiveProjectDowngrade catches full Ch0 wipe even with newer timestamp", () => {
  const existing = makePopulatedProject();
  const wiped = makeEmptyWipedProject();
  const res = detectDestructiveProjectDowngrade(existing, wiped);

  assert.equal(res.isDestructive, true);
  assert.ok(res.reasons.includes("chapter-panels-wiped:0"));
  assert.ok(res.reasons.includes("chapter-revisions-wiped:0"));
  assert.ok(res.reasons.includes("chapter-images-wiped:0"));
  assert.ok(res.reasons.some((r) => r.startsWith("props-wiped:8->0")));
  assert.ok(res.reasons.some((r) => r.startsWith("sublandmarks-wiped:7->0")));
  assert.ok(res.reasons.some((r) => r.startsWith("media-collapse:")));
});

test("detectDestructiveProjectDowngrade catches dropped populated chapter and >50% media collapse", () => {
  const existing = makePopulatedProject();
  const dropped = { ...existing, chapters: [] } as unknown as StudioProject;
  const rDrop = detectDestructiveProjectDowngrade(existing, dropped);
  assert.equal(rDrop.isDestructive, true);
  assert.ok(rDrop.reasons.includes("chapter-dropped:0"));

  // Strip >50% of media URLs across panels/props/landmarks without emptying arrays
  const halfLost = makePopulatedProject();
  halfLost.chapters[0].panels = halfLost.chapters[0].panels.map((p) => ({ ...p, imageUrl: null }));
  halfLost.propCards = (halfLost.propCards || []).map((p) => ({ ...p, heroImageUrl: null }));
  const rCollapse = detectDestructiveProjectDowngrade(existing, halfLost);
  assert.equal(rCollapse.isDestructive, true);
  assert.ok(rCollapse.reasons.some((r) => r.startsWith("media-collapse:")));
});

test("detectDestructiveProjectDowngrade allows normal edits without false positives", () => {
  const existing = makePopulatedProject();
  const edited = makePopulatedProject();
  // User edits one panel prompt and clears one single panel image to regenerate it
  edited.chapters[0].panels[0] = {
    ...edited.chapters[0].panels[0],
    imageUrl: null,
  };
  edited.chapters[0].revisions[2].text += " سطر إضافي";

  const res = detectDestructiveProjectDowngrade(existing, edited);
  assert.equal(res.isDestructive, false);
  assert.deepEqual(res.reasons, []);

  // Empty brand-new project gaining content is also safe
  const brandNew = makeEmptyWipedProject();
  assert.equal(detectDestructiveProjectDowngrade(brandNew, existing).isDestructive, false);
});

test("mergeProjectRecords restores wiped panels, revisions, subLandmarks, and propCard URLs", () => {
  const serverIntact = makePopulatedProject();
  const wipedClient = makeEmptyWipedProject();

  // Also test matching IDs whose image URLs were nulled on the client
  wipedClient.propCards = [
    {
      id: "prop-1",
      name: "مقتنى 1",
      canonicalDescAr: "",
      canonicalDescEn: "",
      defaultGrasp: "palm-cradle",
      heroImageUrl: null,
    },
  ];
  wipedClient.environments[0].subLandmarks = [
    {
      id: "sl-1",
      name: "معلم 1",
      descriptionAr: "وصف 1",
      referenceUrl: null,
    },
  ];

  const merged = mergeProjectRecords(wipedClient, serverIntact, {
    includeMissingEntitiesFromOther: true,
  });
  assert.equal(merged.changed, true);

  const scoreAfter = computeProjectDataScore(merged.project);
  const scoreServer = computeProjectDataScore(serverIntact);
  assert.equal(scoreAfter.panels, scoreServer.panels);
  assert.equal(scoreAfter.panelImages, scoreServer.panelImages);
  assert.equal(scoreAfter.revisions, scoreServer.revisions);
  assert.equal(scoreAfter.propCards, scoreServer.propCards);
  assert.equal(scoreAfter.propImages, scoreServer.propImages);
  assert.equal(scoreAfter.subLandmarks, scoreServer.subLandmarks);
  assert.equal(scoreAfter.totalMediaUrls, scoreServer.totalMediaUrls);

  const prop1 = merged.project.propCards?.find((p) => p.id === "prop-1");
  assert.equal(prop1?.heroImageUrl, "https://res.cloudinary.com/demo/image/upload/v1/prop_1.png");
  assert.equal(prop1?.canonicalDescEn, "canonical prop 1");

  const sl1 = merged.project.environments[0].subLandmarks?.find((s) => s.id === "sl-1");
  assert.equal(sl1?.referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/sl_1.png");
});

test("selectBestStoreCandidate picks higher-revision intact backup over rolled-back live store", () => {
  const intact = makePopulatedProject();
  const wiped = makeEmptyWipedProject();

  const liveRolledBack: StoreSnapshotCandidate = {
    source: "studio-store.json",
    revision: 126,
    projects: [wiped],
  };
  const backups: StoreSnapshotCandidate[] = [
    { source: "store-r285.json", revision: 285, projects: [intact] },
    { source: "store-r261.json", revision: 261, projects: [intact] },
    { source: "store-r94.json", revision: 94, projects: [wiped] },
  ];

  const res = selectBestStoreCandidate(liveRolledBack, backups);
  assert.equal(res.recoverFrom?.source, "store-r285.json");
  assert.ok(res.bestWeight > res.liveWeight);

  // When live is already missing/corrupt, pick highest-revision intact backup
  const fromNull = selectBestStoreCandidate(null, backups);
  assert.equal(fromNull.recoverFrom?.source, "store-r285.json");

  // When live is genuinely ahead and intact, NEVER roll back to an older backup
  const liveAhead: StoreSnapshotCandidate = {
    source: "studio-store.json",
    revision: 290,
    projects: [intact],
  };
  assert.equal(selectBestStoreCandidate(liveAhead, backups).recoverFrom, null);
});

test("splitDynamicReferenceGrid strips double white gutter + charcoal RGB(28,28,28) ink frame on 2x2 sheet", async () => {
  const W = 1000;
  const H = 1000;
  const raw = Buffer.alloc(W * H * 3, 255); // White canvas + outer white gutters

  const fillRect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(W, x0 + w); x++) {
        const i = (y * W + x) * 3;
        raw[i] = r;
        raw[i + 1] = g;
        raw[i + 2] = b;
      }
    }
  };

  // Four quadrants with white gap (24px) + dark charcoal ink border (12px, RGB 28,28,28) + inner gap (8px) + colored art
  const quads = [
    { x: 24, y: 24, w: 460, h: 460, color: [220, 40, 40] as const },
    { x: 516, y: 24, w: 460, h: 460, color: [40, 190, 60] as const },
    { x: 24, y: 516, w: 460, h: 460, color: [40, 90, 220] as const },
    { x: 516, y: 516, w: 460, h: 460, color: [230, 190, 30] as const },
  ];
  for (const q of quads) {
    // Outer charcoal ink frame
    fillRect(q.x, q.y, q.w, q.h, 28, 28, 28);
    // Thin white double-border gap
    fillRect(q.x + 12, q.y + 12, q.w - 24, q.h - 24, 250, 250, 250);
    // Inner dark ink frame
    fillRect(q.x + 20, q.y + 20, q.w - 40, q.h - 40, 36, 36, 36);
    // Solid colored interior representing the prop artwork
    fillRect(q.x + 28, q.y + 28, q.w - 56, q.h - 56, q.color[0], q.color[1], q.color[2]);
  }

  const sheetPng = await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
  const sliced = await splitDynamicReferenceGrid(sheetPng, 4, 512);

  assert.equal(sliced.layout, "2x2");
  assert.equal(sliced.gutterSafetyPassed, true);
  assert.equal(sliced.frames.length, 4);

  for (let idx = 0; idx < 4; idx++) {
    const { data, info } = await sharp(sliced.frames[idx]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const [er, eg, eb] = quads[idx].color;
    // Check mid-edge pixels on all 4 sides: must be inside the colored artwork, NOT white (>=230) or charcoal (<=58)
    const sampleCoords = [
      [Math.floor(info.width / 2), 2],
      [Math.floor(info.width / 2), info.height - 3],
      [2, Math.floor(info.height / 2)],
      [info.width - 3, Math.floor(info.height / 2)],
    ];
    for (const [sx, sy] of sampleCoords) {
      const i = (sy * info.width + sx) * info.channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxC = Math.max(r, g, b);
      const isWhite = r >= 230 && g >= 230 && b >= 230;
      const isDarkBorder = maxC <= 58;
      assert.equal(isWhite, false, `frame ${idx} edge (${sx},${sy}) leaked white border rgb(${r},${g},${b})`);
      assert.equal(isDarkBorder, false, `frame ${idx} edge (${sx},${sy}) leaked charcoal border rgb(${r},${g},${b})`);
      assert.ok(
        Math.abs(r - er) < 40 && Math.abs(g - eg) < 40 && Math.abs(b - eb) < 40,
        `frame ${idx} edge (${sx},${sy}) expected rgb(${er},${eg},${eb}) got rgb(${r},${g},${b})`,
      );
    }
  }
});
