import assert from "node:assert/strict";
import test from "node:test";
import { createSeedProject } from "../data/seedProject";
import {
  compileCharacterSheetPrompt,
  compileCoverPrompt,
  compileEnvironmentSheetPrompt,
} from "./chapterAutoBinder";
import { compilePanelPrompt } from "./promptCompiler";
import {
  containsArabicScript,
  sanitizePositivePromptToPureEnglish,
  toPureEnglishVisualText,
} from "./promptHygiene";
import { compileProviderPrompt } from "./providerCapabilities";
import {
  MANHWA_POSE_PRESETS,
  matchBestPoseReferenceForPanel,
  selectPosesForContext,
} from "./poseLibrary";
import {
  detectMissingSubLandmarksForChapter,
  resolveHybridPanelRoute,
} from "./smartAutomationRouter";
import { buildKeepaliveEntityPatches } from "./storeSync";
import type { ChapterEntry, StoryboardPanel } from "../types/studio";

test("promptHygiene translates Arabic architectural & atmospheric cues into pure English", () => {
  const translated = toPureEnglishVisualText(
    "برج الساعة الحجري، باب حديدي ثقيل، فاصل زجاجي، مكتب تحقيق، مطر غزير، إضاءة نيون زرقاء",
    "fallback room",
  );
  assert.equal(containsArabicScript(translated), false, `Expected zero Arabic in: ${translated}`);
  assert.match(translated, /clock tower|iron door|glass partition|interrogation desk|rain/i);

  const sanitized = sanitizePositivePromptToPureEnglish(
    "Blocking: خالد on screen left standing beside طاولة التحقيق inside غرفة التحقيق",
  );
  assert.equal(containsArabicScript(sanitized), false, `Expected zero Arabic in: ${sanitized}`);
  assert.match(sanitized, /Khaled/i);
  assert.match(sanitized, /interrogation/i);
});

test("compiled prompts for panels, sheets, covers, and provider adapters contain zero Arabic script", () => {
  const base = createSeedProject();
  const project = {
    ...base,
    characters: [
      {
        ...base.characters[0],
        id: "c-ar-1",
        canonicalName: "خالد المنصور",
        role: "محقق جنائي",
        portraitUrl: "/api/media/khaled.jpg",
        visualFixed: {
          ageLook: "شاب في أواخر العشرينات",
          build: "بنية رشيقة طويلة",
          faceAndEyes: "نظرة حادة باردة",
          hair: "شعر أسود قصير فوضوي",
          marks: "ندبة خفيفة فوق الحاجب الأيمن",
          palette: "كحلي ورمادي",
        },
      },
    ],
    environments: [
      {
        ...base.environments[0],
        id: "env-ar-1",
        name: "غرفة التحقيق المظلمة",
        englishDesc: "",
        landmarks: "مكتب تحقيق خشبي داكن، فاصل زجاجي، باب حديدي ثقيل، لوحة تحكم",
        lightingDefault: "مصباح مكتب موجه وإضاءة نيون زرقاء",
        weatherAndTime: "منتصف الليل والمطر الغزير",
        referenceUrl: "/api/media/env-1.jpg",
        subLandmarks: [
          {
            id: "sub-ar-1",
            name: "مكتب التحقيق",
            descriptionAr: "مكتب تحقيق معدني عليه ملفات ورقية ومصباح موجه",
            englishDesc: "Dark steel interrogation desk with stacked case files and directional lamp",
            parentEnvironmentId: "env-ar-1",
            referenceUrl: "/api/media/sub-1.jpg",
            locked: true,
            isDetailRef: true,
            chapterNumbers: [1],
          },
        ],
      },
    ],
  };

  const panel: StoryboardPanel = {
    id: "pan-ar-1",
    sceneIndex: 1,
    orderIndex: 1,
    shotType: "لقطة متوسطة",
    cameraAngle: "مستوى العين",
    blockingAxis: "خالد يقف بجانب مكتب التحقيق",
    action: "خالد يضع ملف التحقيق فوق مكتب التحقيق أمام الفاصل الزجاجي",
    priorState: "دخول الغرفة",
    resultingState: "فتح الملف",
    lighting: "مصباح طوارئ وإضاءة باردة",
    colorMood: "كحلي ورمادي",
    environmentId: "env-ar-1",
    subLandmarkId: "sub-ar-1",
    characterIds: ["c-ar-1"],
    outfitNotes: "معطف كحلي طويل",
    exclusions: "",
    englishVisualPrompt: "",
    imageUrl: null,
    seed: 101,
    modelUsed: "",
    workflowVersion: "v1",
    approvalStatus: "pending",
    bubbles: [],
  };

  const chapter: ChapterEntry = {
    ...base.chapters[0],
    number: 1,
    panels: [panel],
  };

  const compiledPanel = compilePanelPrompt(project, panel, chapter);
  assert.equal(
    containsArabicScript(compiledPanel.compactImagePrompt),
    false,
    `compactImagePrompt contained Arabic: ${compiledPanel.compactImagePrompt}`,
  );
  if (compiledPanel.precisionPrompt) {
    assert.equal(
      containsArabicScript(compiledPanel.precisionPrompt),
      false,
      `precisionPrompt contained Arabic: ${compiledPanel.precisionPrompt}`,
    );
  }

  for (const [adapter, model] of [
    ["cloudflare-ai", "@cf/black-forest-labs/flux-2-klein-4b"],
    ["gemini-image", "gemini-3.1-flash-lite-image"],
  ]) {
    const adapterOut = compileProviderPrompt({
      adapter,
      modelOverride: model,
      rawPrompt: compiledPanel.precisionPrompt || compiledPanel.compactImagePrompt,
      compactPrompt: compiledPanel.compactImagePrompt,
      negativePrompt: compiledPanel.precisionNegative || compiledPanel.negativePrompt,
      refs: [
        { kind: "character", name: "خالد المنصور", viewLabel: "FULL FIGURE", screenSide: "left" },
        { kind: "environment", name: "غرفة التحقيق المظلمة" },
        { kind: "prop", name: "مكتب التحقيق" },
      ],
      isReferenceSheet: false,
      slotPrefix: "image",
    });
    assert.equal(
      containsArabicScript(adapterOut.prompt),
      false,
      `Provider ${adapter} prompt contained Arabic: ${adapterOut.prompt}`,
    );
  }

  const charSheet = compileCharacterSheetPrompt(project, project.characters[0], 1);
  assert.equal(
    containsArabicScript(charSheet.compactPrompt),
    false,
    `Character compactPrompt contained Arabic: ${charSheet.compactPrompt}`,
  );

  const envSheet = compileEnvironmentSheetPrompt(project, project.environments[0]);
  assert.equal(
    containsArabicScript(envSheet.compactPrompt),
    false,
    `Environment compactPrompt contained Arabic: ${envSheet.compactPrompt}`,
  );

  const cover = compileCoverPrompt(project, chapter);
  assert.equal(
    containsArabicScript(cover.prompt),
    false,
    `Cover prompt contained Arabic: ${cover.prompt}`,
  );
});

test("detectMissingSubLandmarksForChapter detects draft-aligned and dynamic detail sub-landmarks", () => {
  const base = createSeedProject();
  const project = {
    ...base,
    environments: [
      {
        ...base.environments[0],
        id: "env-hub",
        name: "غرفة التحقيق",
        subLandmarks: [
          {
            id: "sub-pre-1",
            name: "الفاصل الزجاجي المقوى",
            descriptionAr: "فاصل زجاجي مقوى يفصل غرفة المراقبة",
            englishDesc: "Reinforced clear glass partition in dark iron frame, ZERO people",
            parentEnvironmentId: "env-hub",
            referenceUrl: null,
            locked: true,
            isDetailRef: true,
            chapterNumbers: [2],
          },
        ],
      },
    ],
  };

  const chapter: ChapterEntry = {
    ...base.chapters[0],
    id: "ch-2-test",
    number: 2,
    panels: [
      {
        id: "p-sub-1",
        sceneIndex: 1,
        orderIndex: 1,
        shotType: "medium",
        cameraAngle: "eye-level",
        blockingAxis: "",
        action: "يقف المحقق أمام مكتب التحقيق ويلتقط ملفاً بجانب لوحة تحكم المراقبة",
        priorState: "",
        resultingState: "",
        lighting: "cold fluorescent",
        colorMood: "slate blue",
        environmentId: "env-hub",
        characterIds: [base.characters[0].id],
        outfitNotes: "",
        exclusions: "",
        englishVisualPrompt: "investigator standing by interrogation desk and security control console",
        imageUrl: null,
        seed: 7,
        modelUsed: "",
        workflowVersion: "v1",
        approvalStatus: "pending",
        bubbles: [],
      },
    ],
  };

  const missing = detectMissingSubLandmarksForChapter(project, chapter);
  const names = missing.map((m) => m.subLandmark.name);
  assert.ok(names.includes("الفاصل الزجاجي المقوى"), "Should preserve draft-aligned pre-registered detail ref");
  assert.ok(names.includes("طاولة ومكتب التحقيق"), "Should detect interrogation desk detail ref");
  assert.ok(names.includes("لوحة التحكم والمراقبة"), "Should detect control console detail ref");
});

test("buildKeepaliveEntityPatches splits oversized chapter plan and revisions below 58KB beacon cap", () => {
  const base = createSeedProject();
  const largeDraftText = "تفاصيل المشهد الكاملة والوصف الدقيق. ".repeat(2400); // ~84KB
  const updated = {
    ...base,
    chapters: base.chapters.map((ch, idx) =>
      idx === 0
        ? {
            ...ch,
            plan: {
              ...ch.plan,
              objective: "هدف محدث للفصل مع الخطة الكاملة",
            },
            revisions: [
              ...ch.revisions,
              {
                ...(ch.revisions[0] || {
                  revisionNumber: 9,
                  recapAfter: "",
                  sourceLabel: "workflow",
                  providerRunId: "test-run",
                  note: "",
                }),
                id: "rev-oversized-1",
                version: 9,
                revisionNumber: 9,
                label: "مسودة كبيرة",
                text: largeDraftText,
                approvalStatus: "approved" as const,
                createdAt: "2026-12-26T00:00:00.000Z",
              },
            ],
            activeRevisionId: "rev-oversized-1",
          }
        : ch,
    ),
  };

  const patches = buildKeepaliveEntityPatches([base], [updated]);
  assert.ok(patches.some((p) => p.kind === "chapter" && "plan" in p.patch), "Should include plan patch");
  assert.ok(
    patches.some((p) => p.kind === "chapter" && "revisions" in p.patch),
    "Should include latest revision patch when oversized",
  );
  for (const p of patches) {
    assert.ok(JSON.stringify(p).length < 60_000 || p.kind === "chapter", "Patches stay bounded");
  }
});

test("poseLibrary selects contextual manhwa poses, matches poseAssets onto panels, and compiles pure-English pose bindings", () => {
  assert.ok(MANHWA_POSE_PRESETS.length >= 24, "Should include at least 24 manhwa pose presets");

  const deskPoses = selectPosesForContext({
    category: "auto",
    contextText: "جلس المحقق على مكتب التحقيق يفتح ملف الأوراق ثم يقف خلف الفاصل الزجاجي ويمسك مقبض الباب الحديدي",
    poseCount: 4,
  });
  assert.equal(deskPoses.length, 4);
  assert.ok(
    deskPoses.some((p) => p.category === "investigation" || p.category === "barriers"),
    "Auto pose selection should prioritize investigation & barrier poses matching scene context",
  );

  const base = createSeedProject();
  const leadId = base.characters[0].id;
  const projectWithPoses = {
    ...base,
    poseAssets: [
      {
        id: "pa-1",
        characterId: leadId,
        chapterId: base.chapters[0].id,
        graspType: "power-grip" as const,
        sheetUrl: "/api/media/pose-sheet.jpg",
        createdAt: "2026-12-26T00:00:00.000Z",
        poses: [
          {
            id: "p-door-1",
            label: "سحب مقبض الباب الحديدي الثقيل",
            posePresetId: "pose-bar-iron-door",
            actionCueEn: "leaning weight back pulling heavy iron door lever handle firmly",
            graspType: "power-grip" as const,
            imageUrl: "/api/media/pose-door.png",
            status: "ready" as const,
          },
          {
            id: "p-calm-2",
            label: "وقفة هادئة واليدان في الجيوب",
            posePresetId: "pose-dlg-pockets-calm",
            actionCueEn: "relaxed upright silhouette hands in pockets",
            graspType: "rest" as const,
            imageUrl: "/api/media/pose-calm.png",
            status: "ready" as const,
          },
        ],
      },
    ],
  };

  const doorPanel: StoryboardPanel = {
    ...base.chapters[0].panels[0],
    shotType: "medium 3/4 shot",
    graspType: "power-grip",
    action: "خالد يسحب مقبض الباب الحديدي الثقيل ليفتح الممر",
  };
  const matched = matchBestPoseReferenceForPanel(projectWithPoses, doorPanel, leadId);
  assert.equal(matched?.id, "p-door-1");

  const ecuPanel: StoryboardPanel = {
    ...doorPanel,
    shotType: "extreme close-up eyes",
  };
  assert.equal(matchBestPoseReferenceForPanel(projectWithPoses, ecuPanel, leadId), null);

  const compiledWithPose = compileProviderPrompt({
    adapter: "cloudflare-ai",
    modelOverride: "@cf/black-forest-labs/flux-2-klein-4b",
    rawPrompt: "character pulling iron door handle inside corridor",
    refs: [
      { kind: "character", name: "خالد", viewLabel: "FULL FIGURE" },
      { kind: "environment", name: "الممر" },
      { kind: "pose", name: matched!.name },
    ],
    slotPrefix: "image",
  });
  assert.equal(containsArabicScript(compiledWithPose.prompt), false);
  assert.match(compiledWithPose.prompt, /POSE GUIDE/i);

  const multiCharPanel: StoryboardPanel = {
    ...doorPanel,
    characterIds: ["c1", "c2"],
  };
  const manualRoute = resolveHybridPanelRoute(multiCharPanel, base.chapters[0], "cloudflare-ai");
  assert.equal(manualRoute.adapter, "gemini-image");
  assert.equal(manualRoute.splitShotRecommended, true);
});

