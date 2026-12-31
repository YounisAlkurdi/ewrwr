import assert from "node:assert/strict";
import test from "node:test";
import {
  clampString,
  collectLocalMediaUrlsFromProject,
  computeCloudSyncFingerprint,
  estimateJsonBytes,
  mergeRestoredCloudProject,
  preserveCloudUrlsInBible,
  preserveCloudUrlsInChapter,
  reconcileAutoCloudHydration,
  rewriteProjectMediaUrls,
  sanitizeUrlForFirestore,
  stripForFirestore,
  toSafeFirestoreId,
} from "./firebaseSanitize";

test("toSafeFirestoreId enforces safe Firestore ID charset and max length", () => {
  assert.equal(toSafeFirestoreId("proj/123 test!@#"), "proj-123-test");
  assert.equal(toSafeFirestoreId("   "), "item");
  assert.ok(toSafeFirestoreId("a".repeat(250)).length <= 128);
});

test("stripForFirestore removes undefined values and inline base64 data URIs while keeping media URLs", () => {
  const input = {
    title: "مشروع",
    unused: undefined,
    imageUrl: "/api/media/abc123.webp",
    inlinePng: "data:image/png;base64,AAAA",
    nested: {
      ok: true,
      bad: "data:image/jpeg;base64,BBBB",
      arr: [1, undefined, { pic: "data:image/webp;base64,CCCC", keep: "https://example.com/a.webp" }],
    },
  };
  const out = stripForFirestore(input) as Record<string, unknown>;
  assert.equal(out.title, "مشروع");
  assert.equal("unused" in out, false);
  assert.equal(out.imageUrl, "/api/media/abc123.webp");
  assert.equal(out.inlinePng, null);
  const nested = out.nested as Record<string, unknown>;
  assert.equal(nested.bad, null);
  assert.equal(sanitizeUrlForFirestore("data:image/png;base64,XXXX"), "");
  assert.equal(sanitizeUrlForFirestore("/api/media/abc.webp"), "/api/media/abc.webp");
  assert.equal(clampString("abcdef", 3), "abc");
  assert.ok(estimateJsonBytes(out) < 512);
});

test("mergeRestoredCloudProject restores bible, outfits, styleProfile, colorMood, and bilingual bubbles while preserving local WebP images", () => {
  const localProject: Record<string, any> = {
    id: "proj-1",
    title: "عنوان محلي قديم",
    format: "مانهوا",
    synopsis: { logline: "ملخص محلي" },
    seriesCoverUrl: "/api/media/cover.webp",
    styleProfile: { palette: "قديم", linework: "ناعم" },
    contentGuardrails: { tone: "واقعي" },
    characters: [
      {
        id: "char-1",
        canonicalName: "طارق",
        portraitUrl: "/api/media/tariq.webp",
        expressionsSheetUrl: "/api/media/tariq-expr.webp",
      },
    ],
    outfits: [],
    environments: [
      {
        id: "env-1",
        name: "الميناء",
        referenceUrl: "/api/media/port.webp",
        referenceAngles: { establishing: "/api/media/port-est.webp" },
        subLandmarks: [{ id: "sl-1", name: "البوابة", referenceUrl: "/api/media/gate.webp" }],
      },
    ],
    propCards: [{ id: "prop-1", name: "المفتاح", heroImageUrl: "/api/media/key.webp" }],
    chapters: [
      {
        id: "ch-1",
        number: 1,
        title: "الفصل القديم",
        arcName: "البداية",
        status: "drafting",
        colorScriptEnabled: true,
        coverImageUrl: "/api/media/ch1-cover.webp",
        plan: { summary: "قديم" },
        revisions: [
          {
            id: "rev-1",
            revisionNumber: 1,
            text: "نص قديم",
            recapAfter: "",
            createdAt: "2026-01-01",
            sourceLabel: "محلي",
            providerRunId: null,
            approvalStatus: "draft",
            note: "",
          },
        ],
        activeRevisionId: "rev-1",
        panels: [
          {
            id: "p-1",
            imageUrl: "/api/media/p1.webp",
            bubbles: [{ id: "b-1", text: "قديم" }],
          },
        ],
        latestSnapshot: null,
        continuityIssues: [],
        editedAfterCanon: false,
      },
    ],
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  const restored = mergeRestoredCloudProject(
    localProject,
    {
      root: {
        id: "proj-1",
        title: "ملف الظلال",
        genre: "غموض وتحقيق",
        summary: "ملخص سحابي محدث",
        seriesCoverUrl: "",
      },
      bible: {
        characters: [
          {
            id: "char-1",
            canonicalName: "طارق المنصور",
            portraitUrl: null,
            expressionsSheetUrl: "",
          },
        ],
        outfits: [{ id: "out-1", characterId: "char-1", label: "معطف المطر", versionTag: "v2" }],
        environments: [
          {
            id: "env-1",
            name: "الميناء الشمالي",
            referenceUrl: null,
            referenceAngles: { establishing: "" },
            subLandmarks: [{ id: "sl-1", name: "البوابة الحديدية", referenceUrl: null }],
          },
        ],
        propCards: [{ id: "prop-1", name: "المفتاح الصدئ", heroImageUrl: null }],
        styleProfile: { palette: "أزرق فولاذي وعنبري" },
        contentGuardrails: { tone: "تحقيق داكن" },
        storyArcs: [{ id: "arc-1", title: "قضية الرصيف" }],
        worldFacts: [{ id: "wf-1", statement: "الميناء يُغلق الساعة 22:00" }],
      },
      chapters: [
        {
          id: "ch-2",
          number: 2,
          title: "العودة",
          status: "planning",
          panels: [{ id: "p-2", imageUrl: null, colorMood: "crimson-noir" }],
        },
        {
          id: "ch-1",
          number: 1,
          title: "الليلة الأولى",
          status: "review",
          coverImageUrl: null,
          draftProse: "مشهد سحابي محدث عند الرصيف.",
          plan: { summary: "خطة محدثة" },
          panels: [
            {
              id: "p-1",
              imageUrl: null,
              colorMood: "rain-indigo",
              lighting: "ضوء شارع منخفض",
              panelFormatManual: true,
              bubbles: [{ id: "b-1", text: "هل أُغلق الباب؟", textEn: "Is the gate locked?" }],
            },
          ],
        },
      ],
    },
    "2026-12-28T16:00:00.000Z",
  );

  assert.equal(restored.title, "ملف الظلال");
  assert.equal(restored.format, "غموض وتحقيق");
  assert.equal(restored.synopsis.logline, "ملخص سحابي محدث");
  assert.equal(restored.seriesCoverUrl, "/api/media/cover.webp");
  assert.equal(restored.styleProfile.palette, "أزرق فولاذي وعنبري");
  assert.equal(restored.styleProfile.linework, "ناعم");
  assert.equal(restored.contentGuardrails?.tone, "تحقيق داكن");
  assert.equal(restored.outfits.length, 1);
  assert.equal(restored.outfits[0].label, "معطف المطر");
  assert.equal(restored.characters[0].canonicalName, "طارق المنصور");
  assert.equal(restored.characters[0].portraitUrl, "/api/media/tariq.webp");
  assert.equal(restored.characters[0].expressionsSheetUrl, "/api/media/tariq-expr.webp");
  assert.equal(restored.environments[0].referenceUrl, "/api/media/port.webp");
  assert.equal(restored.environments[0].referenceAngles?.establishing, "/api/media/port-est.webp");
  assert.equal(restored.environments[0].subLandmarks?.[0].referenceUrl, "/api/media/gate.webp");
  assert.equal(restored.propCards?.[0].heroImageUrl, "/api/media/key.webp");
  assert.equal(restored.seasonArcs?.length, 1);
  assert.equal(restored.worldFacts?.length, 1);

  assert.equal(restored.chapters.length, 2);
  assert.equal(restored.chapters[0].id, "ch-1");
  assert.equal(restored.chapters[0].title, "الليلة الأولى");
  assert.equal(restored.chapters[0].colorScriptEnabled, true);
  assert.equal(restored.chapters[0].coverImageUrl, "/api/media/ch1-cover.webp");
  assert.equal(restored.chapters[0].revisions.length, 2);
  assert.equal(restored.chapters[0].revisions[1].revisionNumber, 2);
  assert.equal(restored.chapters[0].revisions[1].text, "مشهد سحابي محدث عند الرصيف.");
  assert.equal(restored.chapters[0].panels[0].imageUrl, "/api/media/p1.webp");
  assert.equal(restored.chapters[0].panels[0].colorMood, "rain-indigo");
  assert.equal(restored.chapters[0].panels[0].panelFormatManual, true);
  assert.equal(restored.chapters[0].panels[0].bubbles[0].textEn, "Is the gate locked?");
  assert.equal(restored.chapters[1].id, "ch-2");
  assert.equal(restored.updatedAt, "2026-12-28T16:00:00.000Z");
});

test("collectLocalMediaUrlsFromProject & rewriteProjectMediaUrls upgrade all local image slots to Cloudinary URLs", () => {
  const h1 = `/api/media/${"a".repeat(24)}.webp`;
  const h2 = `/api/media/${"b".repeat(24)}.webp`;
  const h3 = `/api/media/${"c".repeat(24)}.png`;
  const h4 = `/api/media/${"d".repeat(24)}.webp`;
  const sample = {
    id: "p1",
    seriesCoverUrl: h1,
    artStyleReferenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/already.webp",
    characters: [{ id: "c1", portraitUrl: h2, expressionsSheetUrl: h3 }],
    environments: [
      {
        id: "e1",
        referenceUrl: h4,
        referenceAngles: { establishing: h1 },
        subLandmarks: [{ id: "s1", referenceUrl: h2 }],
      },
    ],
    propCards: [{ id: "pr1", heroImageUrl: h3 }],
    chapters: [{ id: "ch1", coverImageUrl: h1, panels: [{ id: "pan1", imageUrl: h4 }] }],
  };

  const localUrls = collectLocalMediaUrlsFromProject(sample);
  assert.deepEqual(localUrls.sort(), [h1, h2, h3, h4].sort());

  const rewritten = rewriteProjectMediaUrls(sample, {
    [h1]: "https://res.cloudinary.com/demo/image/upload/v1/h1.webp",
    [h4]: "https://res.cloudinary.com/demo/image/upload/v1/h4.webp",
  });
  assert.equal(rewritten.replacedCount, 5);
  assert.equal(rewritten.project.seriesCoverUrl, "https://res.cloudinary.com/demo/image/upload/v1/h1.webp");
  assert.equal(rewritten.project.environments[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/h4.webp");
  assert.equal(rewritten.project.environments[0].referenceAngles.establishing, "https://res.cloudinary.com/demo/image/upload/v1/h1.webp");
  assert.equal(rewritten.project.chapters[0].panels[0].imageUrl, "https://res.cloudinary.com/demo/image/upload/v1/h4.webp");
  assert.equal(rewritten.project.characters[0].portraitUrl, h2);
});

test("computeCloudSyncFingerprint detects same-day changes to portraits, landmarks, sub-landmarks, props, and panels", () => {
  const base: Record<string, any> = {
    id: "proj-same-day",
    title: "اختبار المزامنة",
    updatedAt: "2026-12-29",
    characters: [{ id: "c1", canonicalName: "طارق", portraitUrl: null, expressionsSheetUrl: null }],
    environments: [
      {
        id: "e1",
        name: "المرصد",
        referenceUrl: null,
        referenceAngles: { establishing: null },
        subLandmarks: [{ id: "s1", name: "القبة", referenceUrl: null }],
      },
    ],
    propCards: [{ id: "pr1", name: "البوصلة", heroImageUrl: null }],
    chapters: [
      {
        id: "ch1",
        number: 1,
        title: "الفصل 1",
        activeRevisionId: "r1",
        revisions: [{ id: "r1", text: "مشهد أول" }],
        panels: [{ id: "p1", imageUrl: null, bubbles: [{ id: "b1", text: "مرحبا", textEn: "Hello" }] }],
      },
    ],
  };

  const fpBase = computeCloudSyncFingerprint(base);
  assert.equal(computeCloudSyncFingerprint(structuredClone(base)), fpBase);

  const withEnvUrl = structuredClone(base);
  withEnvUrl.environments[0].referenceUrl = "https://res.cloudinary.com/demo/image/upload/v1/env.webp";
  assert.notEqual(computeCloudSyncFingerprint(withEnvUrl), fpBase);

  const withSubUrl = structuredClone(base);
  withSubUrl.environments[0].subLandmarks[0].referenceUrl = "https://res.cloudinary.com/demo/image/upload/v1/sub.webp";
  assert.notEqual(computeCloudSyncFingerprint(withSubUrl), fpBase);

  const withPropUrl = structuredClone(base);
  withPropUrl.propCards[0].heroImageUrl = "https://res.cloudinary.com/demo/image/upload/v1/prop.webp";
  assert.notEqual(computeCloudSyncFingerprint(withPropUrl), fpBase);

  const withPortraitUrl = structuredClone(base);
  withPortraitUrl.characters[0].portraitUrl = "https://res.cloudinary.com/demo/image/upload/v1/char.webp";
  assert.notEqual(computeCloudSyncFingerprint(withPortraitUrl), fpBase);

  const withPanelUrl = structuredClone(base);
  withPanelUrl.chapters[0].panels[0].imageUrl = "https://res.cloudinary.com/demo/image/upload/v1/panel.webp";
  assert.notEqual(computeCloudSyncFingerprint(withPanelUrl), fpBase);
});

test("preserveCloudUrlsInBible and preserveCloudUrlsInChapter never wipe existing Cloudinary URLs with empty local slots", () => {
  const existingBible = {
    characters: [
      {
        id: "c1",
        portraitUrl: "https://res.cloudinary.com/demo/image/upload/v1/c1.webp",
        expressionsSheetUrl: "https://res.cloudinary.com/demo/image/upload/v1/c1-expr.webp",
      },
    ],
    environments: [
      {
        id: "e1",
        referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/e1.webp",
        referenceAngles: {
          establishing: "https://res.cloudinary.com/demo/image/upload/v1/e1-est.webp",
          reverse: "https://res.cloudinary.com/demo/image/upload/v1/e1-rev.webp",
        },
        subLandmarks: [
          { id: "sl1", referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/sl1.webp" },
        ],
      },
    ],
    propCards: [
      { id: "pr1", heroImageUrl: "https://res.cloudinary.com/demo/image/upload/v1/pr1.webp" },
    ],
  };

  const incomingStaleBible: Record<string, any> = {
    characters: [{ id: "c1", portraitUrl: null, expressionsSheetUrl: "https://res.cloudinary.com/demo/image/upload/v2/c1-new.webp" }],
    environments: [
      {
        id: "e1",
        referenceUrl: null,
        referenceAngles: { establishing: "" },
        subLandmarks: [{ id: "sl1", referenceUrl: null }],
      },
    ],
    propCards: [{ id: "pr1", heroImageUrl: null }],
  };

  const protectedBible = preserveCloudUrlsInBible(incomingStaleBible, existingBible);
  assert.equal(protectedBible.characters[0].portraitUrl, "https://res.cloudinary.com/demo/image/upload/v1/c1.webp");
  assert.equal(protectedBible.characters[0].expressionsSheetUrl, "https://res.cloudinary.com/demo/image/upload/v2/c1-new.webp");
  assert.equal(protectedBible.environments[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/e1.webp");
  assert.equal(protectedBible.environments[0].referenceAngles?.establishing, "https://res.cloudinary.com/demo/image/upload/v1/e1-est.webp");
  assert.equal(protectedBible.environments[0].referenceAngles?.reverse, "https://res.cloudinary.com/demo/image/upload/v1/e1-rev.webp");
  assert.equal(protectedBible.environments[0].subLandmarks[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/sl1.webp");
  assert.equal(protectedBible.propCards[0].heroImageUrl, "https://res.cloudinary.com/demo/image/upload/v1/pr1.webp");

  const protectedChapter = preserveCloudUrlsInChapter(
    {
      id: "ch1",
      coverImageUrl: "",
      draftProse: "",
      panels: [{ id: "p1", imageUrl: null }],
    },
    {
      id: "ch1",
      coverImageUrl: "https://res.cloudinary.com/demo/image/upload/v1/cov.webp",
      draftProse: "مسودة محفوظة",
      panels: [{ id: "p1", imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/p1.webp" }],
    },
  );
  assert.equal(protectedChapter.coverImageUrl, "https://res.cloudinary.com/demo/image/upload/v1/cov.webp");
  assert.equal(protectedChapter.draftProse, "مسودة محفوظة");
  assert.equal(protectedChapter.panels[0].imageUrl, "https://res.cloudinary.com/demo/image/upload/v1/p1.webp");
});

test("reconcileAutoCloudHydration restores missing Cloudinary landmarks/sub-landmarks/props automatically without losing unsynced local media", () => {
  const localMediaUrl = `/api/media/${"f".repeat(24)}.webp`;
  const localProject: Record<string, any> = {
    id: "proj-auto",
    title: "مرصد الرماد",
    format: "مانهوا",
    characters: [
      { id: "c1", canonicalName: "خالد", portraitUrl: localMediaUrl, expressionsSheetUrl: null },
    ],
    outfits: [],
    environments: [
      { id: "e1", name: "الجسر المعلق", referenceUrl: null, subLandmarks: [] },
    ],
    propCards: [],
    chapters: [
      {
        id: "ch1",
        number: 1,
        title: "البداية",
        revisions: [{ id: "r1", revisionNumber: 1, text: "نص محلي" }],
        activeRevisionId: "r1",
        panels: [{ id: "p1", imageUrl: null, bubbles: [{ id: "b1", text: "أين المفتاح؟", textEn: "" }] }],
      },
    ],
    updatedAt: "2026-12-29",
  };

  const cloudPayload = {
    root: { id: "proj-auto", title: "مرصد الرماد", seriesCoverUrl: "https://res.cloudinary.com/demo/image/upload/v1/series.webp" },
    bible: {
      characters: [
        {
          id: "c1",
          canonicalName: "خالد",
          portraitUrl: "https://res.cloudinary.com/demo/image/upload/v1/old-c1.webp",
          expressionsSheetUrl: "https://res.cloudinary.com/demo/image/upload/v1/c1-expr.webp",
        },
      ],
      environments: [
        {
          id: "e1",
          name: "الجسر المعلق",
          referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/bridge.webp",
          subLandmarks: [
            { id: "sl1", name: "قفل البوابة", referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/lock.webp" },
          ],
        },
        {
          id: "e2",
          name: "الورشة السفلية",
          referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/workshop.webp",
        },
      ],
      propCards: [
        { id: "pr1", name: "ساعة الرماد", heroImageUrl: "https://res.cloudinary.com/demo/image/upload/v1/watch.webp" },
      ],
    },
    chapters: [
      {
        id: "ch1",
        number: 1,
        title: "البداية",
        coverImageUrl: "https://res.cloudinary.com/demo/image/upload/v1/ch1-cover.webp",
        panels: [
          {
            id: "p1",
            imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/p1.webp",
            bubbles: [{ id: "b1", text: "أين المفتاح؟", textEn: "Where is the key?" }],
          },
        ],
      },
    ],
  };

  const hydrated = reconcileAutoCloudHydration(localProject, cloudPayload, "2026-12-29T12:00:00.000Z");
  assert.equal(hydrated.changed, true);
  assert.ok(hydrated.restoredMediaCount >= 7);
  assert.equal(hydrated.needsCloudPush, true); // localProject still has unsynced localMediaUrl
  // Keep unsynced local /api/media/* portrait so auto-save uploads it to Cloudinary next
  assert.equal(hydrated.project.characters[0].portraitUrl, localMediaUrl);
  // Restore missing expressions sheet, landmark, sub-landmark, second landmark, prop card, chapter cover, panel, and English bubble
  assert.equal(hydrated.project.characters[0].expressionsSheetUrl, "https://res.cloudinary.com/demo/image/upload/v1/c1-expr.webp");
  assert.equal(hydrated.project.environments[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/bridge.webp");
  assert.equal(hydrated.project.environments[0].subLandmarks[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/lock.webp");
  assert.equal(hydrated.project.environments.length, 2);
  assert.equal(hydrated.project.environments[1].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/workshop.webp");
  assert.equal(hydrated.project.propCards[0].heroImageUrl, "https://res.cloudinary.com/demo/image/upload/v1/watch.webp");
  assert.equal(hydrated.project.chapters[0].coverImageUrl, "https://res.cloudinary.com/demo/image/upload/v1/ch1-cover.webp");
  assert.equal(hydrated.project.chapters[0].panels[0].imageUrl, "https://res.cloudinary.com/demo/image/upload/v1/p1.webp");
  assert.equal(hydrated.project.chapters[0].panels[0].bubbles[0].textEn, "Where is the key?");
  // Ensure existing local prose wasn't replaced
  assert.equal(hydrated.project.chapters[0].revisions[0].text, "نص محلي");

  // Second pass with identical state should report no change
  const cleanCloud = {
    ...cloudPayload,
    bible: {
      ...cloudPayload.bible,
      characters: [
        {
          ...cloudPayload.bible.characters[0],
          portraitUrl: localMediaUrl,
        },
      ],
    },
  };
  const pass2 = reconcileAutoCloudHydration(hydrated.project, cleanCloud, "2026-12-29T12:01:00.000Z");
  assert.equal(pass2.changed, false);
  assert.equal(pass2.restoredMediaCount, 0);
});

test("mergeRestoredCloudProject preserves unsynced local outfits, entities, chapters, panels, and active draft prose", () => {
  const localProject = {
    id: "proj-safe",
    title: "مشروع محلي",
    format: "مانهوا",
    characters: [
      { id: "c1", canonicalName: "خالد", portraitUrl: "/api/media/aaaaaaaaaaaaaaaa.webp" },
      { id: "c-local-only", canonicalName: "سارة المحلية", portraitUrl: null },
    ],
    outfits: [
      { id: "o1", name: "معطف قديم" },
      { id: "o-local-only", name: "سترة جديدة لم ترفع" },
    ],
    environments: [{ id: "e1", name: "المحطة", referenceUrl: null }],
    propCards: [{ id: "pr-local-only", name: "مصباح محلي", heroImageUrl: null }],
    chapters: [
      {
        id: "ch-1",
        number: 1,
        title: "الفصل الأول",
        revisions: [{ id: "rev-local", revisionNumber: 1, text: "مسودة محلية أحدث" }],
        activeRevisionId: "rev-local",
        panels: [
          { id: "p1", orderIndex: 1, imageUrl: "/api/media/bbbbbbbbbbbbbbbb.webp" },
          { id: "p-local-only", orderIndex: 2, imageUrl: null },
        ],
      },
      {
        id: "ch-local-only",
        number: 2,
        title: "فصل محلي لم يُرفع",
        revisions: [],
        activeRevisionId: null,
        panels: [],
      },
    ],
  };

  const cloudPayload = {
    root: { id: "proj-safe", ownerId: "u1", title: "مشروع محلي" },
    bible: {
      projectId: "proj-safe",
      ownerId: "u1",
      characters: [{ id: "c1", canonicalName: "خالد", portraitUrl: "" }],
      outfits: [{ id: "o1", name: "معطف قديم" }],
      environments: [{ id: "e1", name: "المحطة", referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/e1.webp" }],
      propCards: [],
    },
    chapters: [
      {
        id: "ch-1",
        projectId: "proj-safe",
        ownerId: "u1",
        number: 1,
        title: "الفصل الأول",
        status: "planning",
        draftProse: "مسودة سحابية أقدم",
        panels: [{ id: "p1", orderIndex: 1, imageUrl: "" }],
        panelCount: 1,
      },
    ],
  };

  const merged = mergeRestoredCloudProject(localProject, cloudPayload, "2026-12-29T13:00:00.000Z");
  assert.equal(merged.characters.length, 2, "Must preserve local-only character");
  assert.equal(merged.outfits.length, 2, "Must preserve local-only outfit");
  assert.equal(merged.propCards.length, 1, "Must preserve local-only prop card");
  assert.equal(merged.environments[0].referenceUrl, "https://res.cloudinary.com/demo/image/upload/v1/e1.webp");
  assert.equal(merged.chapters.length, 2, "Must preserve local-only chapter");
  assert.equal(merged.chapters[0].panels.length, 2, "Must preserve local-only panel");
  assert.equal(merged.chapters[0].activeRevisionId, "rev-local", "Must keep newer non-empty local active draft");
  assert.equal(merged.chapters[0].revisions.length, 2, "Must append differing cloud draft as comparison revision");
});


