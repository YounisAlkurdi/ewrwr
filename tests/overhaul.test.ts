import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { buildGeminiBridgeExtensionZip } from "../server/chromeExtensionBuilder";
import { searchRagCollections } from "../server/ragEngine";
import { GeminiBridgeService } from "../server/geminiBridgeService";
import { createSeedProject } from "../src/data/seedProject";
import {
  detectSimilarCharacters,
  detectSimilarOutfits,
  purgeBogusCharactersFromProject,
  repairProjectCharactersAndOutfits,
} from "../src/lib/bibleContext";
import {
  retrieveApprovedContext,
  retrieveApprovedVisualContext,
} from "../src/lib/knowledgeRag";
import { resolveNarrativeDirection } from "../src/lib/narrativeDirector";
import { mergeProjectRecords, reconcileReloadProjects } from "../src/lib/projectMerge";
import { detectRequiredCollectionsForScene } from "../src/lib/ragCollections";
import {
  buildHybridFusionBlueprint,
  buildStarterFusionSections,
  inferFusionCollection,
  pickSurpriseFusionCombination,
} from "../src/lib/ragFusionEngine";
import { createWorkflowFromPreset, NODE_CATALOG, WORKFLOW_PRESETS } from "../src/lib/workflowCatalog";
import type { CharacterEntry, KnowledgeWork, OutfitVersion } from "../src/types/studio";

test("Narrative Director adapts to distinct story genres and honors explicit mode", () => {
  const detectiveDir = resolveNarrativeDirection({
    discovery: { primaryGenre: "تحقيق جنائي وغموض", tone: "بارد داكن" },
    synopsis: { premise: "محقق يطارد قاتل الساعة الصفرية" },
  });
  assert.equal(detectiveDir.resolvedMode, "noir-investigation");

  const fantasyDir = resolveNarrativeDirection({
    discovery: { primaryGenre: "فانتازيا داكنة وزنزانات", tone: "ملحمي" },
    synopsis: { premise: "سيوف وسحر وبوابات" },
  });
  assert.equal(fantasyDir.resolvedMode, "dark-fantasy");

  const overrideDir = resolveNarrativeDirection({
    narrativeToneMode: "human-drama",
    discovery: { primaryGenre: "تحقيق جنائي" },
  });
  assert.equal(overrideDir.resolvedMode, "human-drama");
});

test("RAG strictly excludes images, drawing, and color_light while allowing narrative prose", () => {
  const validSha = crypto.createHash("sha256").update("sifr-rag-verified-pd-bytes").digest("hex");
  const baseWork: Omit<KnowledgeWork, "id" | "title" | "assetType" | "collection" | "domain" | "excerptOrNotes"> = {
    creator: "كاتب تجريبي",
    yearAndOrigin: "1920 Public Domain",
    language: "ar",
    sourceUrl: "https://www.gutenberg.org/ebooks/1661",
    licenseName: "Public Domain (PDM 1.0)",
    licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/",
    originType: "external_source",
    verificationStatus: "verified",
    usPublicDomainStatus: "likely_pd",
    jordanPublicDomainStatus: "likely_pd",
    reviewedAt: "2026-01-01",
    reviewerName: "audit",
    revokedAt: null,
    rightsStatus: "approved",
    permissions: {
      storeFull: true,
      analyze: true,
      retrieveInGeneration: true,
      derivatives: true,
      republish: true,
    },
    attributionNotice: "Public domain reference",
    sha256: validSha,
    hasFullText: true,
    tags: ["mystery", "detective", "composition", "noir"],
  };

  const library = [
    {
      ...baseWork,
      id: "work-drawing",
      title: "Bridge Drawing Composition",
      assetType: "text",
      collection: "drawing" as unknown as KnowledgeWork["collection"],
      domain: "style_guide",
      excerptOrNotes: "composition detective framing dark noir anatomy",
    },
    {
      ...baseWork,
      id: "work-color",
      title: "Color Light Lighting Guide",
      assetType: "text",
      collection: "color_light" as unknown as KnowledgeWork["collection"],
      domain: "lighting",
      excerptOrNotes: "noir dark lighting shadows",
    },
    {
      ...baseWork,
      id: "work-image",
      title: "Visual Image Reference",
      assetType: "image",
      collection: "story",
      domain: "story",
      excerptOrNotes: "mystery detective image",
    },
    {
      ...baseWork,
      id: "work-narrative",
      title: "أساليب السرد البوليسي والتشويق",
      assetType: "text",
      collection: "story",
      domain: "literature",
      excerptOrNotes: "بناء اللغز في التحقيق الجنائي وتصاعد التوتر النفسي عبر الحوار الصامت.",
    },
  ] as KnowledgeWork[];

  assert.deepEqual(retrieveApprovedVisualContext(library, "noir detective composition", 5), []);
  assert.deepEqual(retrieveApprovedContext(library, "noir detective framing", 5, "visual"), []);

  const narrativeHits = retrieveApprovedContext(library, "التحقيق الجنائي التوتر mystery detective", 5, "text");
  assert.equal(narrativeHits.length, 1);
  assert.equal(narrativeHits[0].workId, "work-narrative");
});

test("Bible sanitizer purges bogus Arabic verb tokens, prevents resurrection, and repairs Same-Face/Outfits", () => {
  const seed = createSeedProject();
  const makeChar = (id: string, name: string): CharacterEntry => ({
    id,
    canonicalName: name,
    aliases: [],
    entityType: "human",
    gender: "male",
    primaryGarment: "معطف طويل/تحقيق",
    primaryColorHex: "#1c1f24",
    role: "شخصية ثانوية",
    externalGoal: "هدف",
    internalNeed: "حاجة",
    flaw: "عيب",
    voiceNotes: "",
    visualFixed: {
      ageLook: "28",
      build: "متوسط",
      faceAndEyes: "شعر بني، عيون زرقاء",
      hair: "شعر بني قصير",
      marks: "none yet",
      palette: "#1c1f24",
    },
    exclusions: [],
    portraitUrl: null,
    referenceApproved: false,
    referenceVersion: "v1",
    knowledgeMatrix: [],
    currentInjuries: "",
    currentItems: "",
    lockedFields: [],
  });

  const makeOutfit = (id: string, charId: string): OutfitVersion => ({
    id,
    characterId: charId,
    label: "الزي الافتتاحي",
    versionTag: "v1",
    validFromChapter: 1,
    validToChapter: null,
    frontDesc: "معطف تحقيق طويل أسود",
    backDesc: "ظهر المعطف الطويل",
    materialsAndColors: "صوف أسود فحمي",
    primaryColorHex: "#1c1f24",
    garmentCategory: "معطف طويل/تحقيق",
    conditionState: "clean",
  });

  const bogusTokens = ["يسعى", "للتخلي", "مباشرة", "متأخرا", "ويضعه", "وعلاقته بمن", "للأدلة", "زين التحقيق"];
  const realChars = [makeChar("c-ziyad", "زياد"), makeChar("c-yusuf", "يوسف")];
  const bogusChars = bogusTokens.map((tok, i) => makeChar(`c-bogus-${i}`, tok));
  const allChars = [...realChars, ...bogusChars];
  const allOutfits = allChars.map((c, i) => makeOutfit(`out-${i}`, c.id));

  const corrupted = {
    ...seed,
    characters: allChars,
    outfits: allOutfits,
  };

  const purged = purgeBogusCharactersFromProject(corrupted);
  assert.equal(purged.removedCount, bogusTokens.length);
  assert.deepEqual(
    purged.project.characters.map((c) => c.canonicalName),
    ["زياد", "يوسف"],
  );
  assert.ok((purged.project.deletedCharacterIds || []).length >= bogusTokens.length);

  // Verify tombstones block bogus characters from resurrecting during merge
  const resurrectedMerge = mergeProjectRecords(purged.project, corrupted, {
    includeMissingEntitiesFromOther: true,
  });
  assert.equal(resurrectedMerge.project.characters.length, 2);

  // Verify deleted project stays deleted across server reload reconciliation
  const reconciled = reconcileReloadProjects({
    localProjects: [purged.project],
    serverProjects: [],
    deletedProjectIds: [purged.project.id],
    localDirty: false,
    knownServerRevision: 1,
    serverRevision: 1,
  });
  assert.equal(reconciled.projects.length, 0);

  // Verify Same-Face & outfit collisions are auto-repaired to 0
  const repaired = repairProjectCharactersAndOutfits(purged.project);
  assert.equal(detectSimilarCharacters(repaired.project.characters).length, 0);
  assert.equal(detectSimilarOutfits(repaired.project.characters, repaired.project.outfits, 1).length, 0);
});

test("GeminiBridgeService handles job enqueue, claim, quota pause, authuser increment, resume, completion, and ZIP packaging", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sifr-bridge-test-"));
  try {
    const svc = new GeminiBridgeService(tmpDir);
    const token = svc.getPairingToken();
    assert.ok(token.startsWith("sifr_br_"));
    assert.equal(svc.verifyToken(token), true);
    assert.equal(svc.verifyToken("wrong-token"), false);

    const job = svc.enqueueJob({
      projectId: "proj-1",
      chapterId: "ch-1",
      panelId: "pan-1",
      panelOrder: 1,
      prompt: "Detetive standing under amber rain",
      aspectRatio: "2:3",
      references: [],
    });
    assert.equal(job.status, "pending");

    const claimed = svc.claimNextJob("حساب 1");
    assert.equal(claimed.paused, false);
    assert.equal(claimed.job?.id, job.id);

    svc.markQuotaHit(job.id, "Image quota reached");
    const statusPaused = svc.getStatusSummary("proj-1");
    assert.equal(statusPaused.quotaPaused, true);
    assert.equal(statusPaused.suggestedAuthUserIndex, 1);

    const blockedClaim = svc.claimNextJob("حساب 1");
    assert.equal(blockedClaim.paused, true);
    assert.equal(blockedClaim.job, null);

    svc.resumeQueue(1);
    const reclaimed = svc.claimNextJob("حساب 2");
    assert.equal(reclaimed.paused, false);
    assert.equal(reclaimed.job?.id, job.id);

    const completed = svc.completeJob(job.id, "/api/assets/panel-1.png");
    assert.equal(completed?.status, "completed");

    const zipBuf = await buildGeminiBridgeExtensionZip({
      studioOrigin: "https://example.run.app",
      pairingToken: token,
    });
    const parsedZip = await JSZip.loadAsync(zipBuf);
    assert.ok(parsedZip.file("manifest.json"));
    assert.ok(parsedZip.file("background.js"));
    assert.ok(parsedZip.file("content-gemini.js"));
    assert.ok(parsedZip.file("popup.html"));
    assert.ok(parsedZip.file("popup.js"));
    const popupJs = await parsedZip.file("popup.js")!.async("string");
    assert.ok(popupJs.includes(token));
    assert.ok(popupJs.includes("https://example.run.app"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Workflow catalog exposes gemini_web_bridge node, multi-chapter preset, and strictly narrative RAG defaults", () => {
  const bridgeNode = NODE_CATALOG.find((n) => n.type === "gemini_web_bridge");
  assert.ok(bridgeNode);

  const ragNode = NODE_CATALOG.find((n) => n.type === "rag_search");
  assert.ok(ragNode);
  const colsDefault = String(ragNode.defaultParameters?.collections || "");
  assert.ok(!colsDefault.includes("drawing"));
  assert.ok(!colsDefault.includes("color_light"));

  const multiChapterPreset = WORKFLOW_PRESETS.find((p) => p.id === "gemini-web-multi-chapter");
  assert.ok(multiChapterPreset);
  const builtGraph = createWorkflowFromPreset(multiChapterPreset.id);
  assert.ok(builtGraph.nodes.some((n) => n.type === "gemini_web_bridge"));
  assert.ok(builtGraph.nodes.some((n) => n.type === "batch_trigger"));
});

test("Server RAG search and Fusion Lab strictly block drawing, color_light, and images even in diagnostic mode", async () => {
  const detectedCols = detectRequiredCollectionsForScene({
    sceneText: "مشهد تحقيق ليلي بإضاءة رمبرانت وتشريح ومنظور ونسب الوجه وحوار متوتر",
    lighting: "chiaroscuro rim light",
    shotType: "close-up anatomy perspective",
  });
  assert.ok(!detectedCols.includes("drawing"));
  assert.ok(!detectedCols.includes("color_light"));
  assert.ok(detectedCols.includes("series"));

  const blockedSearch = await searchRagCollections([], {
    query: "anatomy perspective lighting notan",
    collections: ["drawing", "color_light"],
    includePendingForDiagnosticPreview: true,
  });
  assert.deepEqual(blockedSearch.collectionsQueried, []);
  assert.deepEqual(blockedSearch.flatResults, []);

  assert.equal(inferFusionCollection(["lighting", "style_guide", "page_templates"]), "story");
  assert.equal(inferFusionCollection(["combat", "economics"]), "action");

  const validSha = crypto.createHash("sha256").update("fusion-narrative-only").digest("hex");
  const sampleBase = {
    creator: "مؤلف",
    yearAndOrigin: "1920 PD",
    language: "ar",
    sourceUrl: "https://www.gutenberg.org/ebooks/1661",
    licenseName: "Public Domain (PDM 1.0)",
    licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/",
    originType: "external_source" as const,
    verificationStatus: "verified" as const,
    usPublicDomainStatus: "likely_pd" as const,
    jordanPublicDomainStatus: "likely_pd" as const,
    reviewedAt: "2026-01-01",
    reviewerName: "audit",
    revokedAt: null,
    rightsStatus: "approved" as const,
    permissions: {
      storeFull: true,
      analyze: true,
      retrieveInGeneration: true,
      derivatives: true,
      republish: true,
    },
    attributionNotice: "PD",
    sha256: validSha,
    hasFullText: true,
    tags: ["drama"],
  };

  const mixedLibrary: KnowledgeWork[] = [
    {
      ...sampleBase,
      id: "vis-1",
      title: "Hokusai Visual Artwork",
      assetType: "image",
      collection: "story",
      domain: "lighting",
      imageDataUrl: "data:image/png;base64,AAAA",
      excerptOrNotes: "visual lighting reference",
    },
    {
      ...sampleBase,
      id: "txt-1",
      title: "عقود الديون والصراع",
      assetType: "text",
      collection: "story",
      domain: "economics",
      imageDataUrl: null,
      excerptOrNotes: "صراع درامي حول الديون",
    },
    {
      ...sampleBase,
      id: "txt-2",
      title: "أدب التحقيق والشك",
      assetType: "text",
      collection: "literature",
      domain: "deception",
      imageDataUrl: null,
      excerptOrNotes: "حوار استدراجي ونص ضمني",
    },
  ];

  const surprise = pickSurpriseFusionCombination(mixedLibrary);
  assert.deepEqual(surprise.visualSources, []);
  assert.ok(surprise.textSources.every((s) => s.assetType !== "image"));

  const built = buildHybridFusionBlueprint({
    textSources: surprise.textSources,
    visualSources: [mixedLibrary[0]],
  });
  assert.equal(built.work.imageDataUrl, null);
  assert.ok(built.work.collection === "story" || built.work.collection === "action" || built.work.collection === "literature");

  const starters = buildStarterFusionSections(mixedLibrary);
  assert.ok(starters.every((w) => w.imageDataUrl === null && w.collection !== "drawing" && w.collection !== "color_light"));
});
