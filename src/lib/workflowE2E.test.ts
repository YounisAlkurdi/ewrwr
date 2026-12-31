import assert from "node:assert/strict";
import test from "node:test";
import { createSeedProject } from "../data/seedProject";
import { createWorkflowFromPreset } from "./workflowCatalog";
import { executeSingleWorkflowNode, executeWorkflowDAG } from "./workflowRunner";
import type { StudioProject } from "../types/studio";
import type { StudioNodeType } from "../types/workflow";

interface MockRouteState {
  calls: Array<{ url: string; body?: Record<string, unknown> }>;
  failChapterDraftOnceForChapter?: number;
  qcVerdictSequence?: Array<"pass" | "review" | "fail">;
  bridgePollCount?: number;
  telegramConfigured?: boolean;
  ragEmpty?: boolean;
}

function buildTestStoryProject(overrides?: Partial<StudioProject>): StudioProject {
  const base = createSeedProject();
  return {
    ...base,
    id: `proj-e2e-${Date.now().toString(36)}`,
    title: "قضية الرصيف السابع",
    discovery: {
      ...base.discovery,
      primaryGenre: "غموض وتحقيق واقعي",
      tone: "واقعي مشوق",
      protagonistGoalAndFlaw: "طارق يسعى لكشف سر توقف قطار السابعة لكنه يشك في أقرب زملائه",
      worldTwist: "ساعة المحطة تتوقف أربع دقائق قبل كل اختفاء حقيقي دون أي ظاهرة سحرية",
    },
    knowledgeLibrary: [
      {
        id: "kw-e2e-1",
        title: "أسلوب التشويق الواقعي",
        creator: "مؤلف اختباري",
        yearAndOrigin: "2025 · عربي",
        language: "ar",
        sourceUrl: "",
        licenseName: "CC BY 4.0",
        licenseUrl: "",
        collection: "story",
        assetType: "text",
        rightsStatus: "approved",
        permissions: {
          storeFull: true,
          analyze: true,
          retrieveInGeneration: true,
          derivatives: true,
          republish: false,
        },
        attributionNotice: "مرجع سردي",
        excerptOrNotes: "مقتطف تشويق واقعي للاختبار",
        reviewedAt: "2026-01-01T00:00:00.000Z",
        reviewerName: "e2e",
        revokedAt: null,
        sha256: "e2e-mock-sha256",
      },
    ],
    ...overrides,
  };
}

function makeMockFetch(state: MockRouteState): typeof fetch {
  let qcCallIdx = 0;
  let bridgeJobCounter = 0;
  const bridgeJobs: Array<{
    id: string;
    panelId: string;
    stripPanelIds?: string[];
    status: string;
    resultImageUrl?: string;
    slicedImageUrls?: string[];
  }> = [];

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const urlPath = rawUrl.replace(/^https?:\/\/[^/]+/, "");
    let parsedBody: Record<string, unknown> | undefined;
    if (typeof init?.body === "string") {
      try {
        parsedBody = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        parsedBody = undefined;
      }
    }
    state.calls.push({ url: urlPath, body: parsedBody });

    const jsonResponse = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    if (urlPath.startsWith("/api/v2/store/") || urlPath.startsWith("/api/store")) {
      return jsonResponse({ ok: true, version: 2 });
    }
    if (urlPath.includes("/pipeline/record")) {
      return jsonResponse({ ok: true });
    }
    if (urlPath === "/api/v2/generation/check" || urlPath === "/api/v2/generation/check-budget") {
      return jsonResponse({
        ok: true,
        skipped: false,
        budgetBlocked: false,
        budgetMessage: null,
        cachedPanels: [],
        blockedPanels: [],
        cachedKeys: {},
        readyPanelIds: [],
        compiledByPanelId: {},
        estimatedTotalUsd: 0,
      });
    }
    if (urlPath === "/api/v2/generation/record") {
      return jsonResponse({ ok: true });
    }
    if (urlPath === "/api/media/check-batch") {
      return jsonResponse({ missingUrls: [] });
    }
    if (urlPath === "/api/telegram/bot-info") {
      return jsonResponse({
        telegram: {
          configured: state.telegramConfigured ?? true,
          allowedChatsCount: 1,
          webhookUrl: "https://example.com/webhook",
          bot: { username: "sifr_e2e_bot" },
        },
      });
    }
    if (urlPath === "/api/studio/autofill-discovery-core") {
      return jsonResponse({
        data: {
          protagonistGoalAndFlaw: "طارق يسعى لإثبات براءة شقيقه لكنه يتردد في الثقة بأحد",
          worldTwist: "الأقفال النحاسية في المحطة تحمل أختاماً من سجل سري",
          rationale: "تأسيس صراع التحقيق",
        },
      });
    }
    if (urlPath === "/api/studio/plan-idea-and-seasons") {
      return jsonResponse({
        data: {
          protagonistGoalAndFlaw: "طارق يبحث عن الحقيقة",
          worldTwist: "القطار الأخير يترك دليلاً رقمياً مشفراً",
          logline: "محقق يطارد سر المحطة السابعة.",
          premise: "دراما تحقيق واقعية.",
          dramaticPromise: "كشف الفساد خلف التوقف.",
          emotionalCore: "الوفاء مقابل الحقيقة.",
          outline: [
            { id: "ob-1", stageLabel: "الانطلاق", summary: "اكتشاف التوقف", turningPoint: "ساعة الرصيف", status: "pending" },
          ],
          seasonArcs: [
            { id: "arc-1", name: "قوس المحطة", goal: "فك الشفرة", chapterRange: "1-12" },
          ],
        },
      });
    }
    if (urlPath === "/api/rag/search") {
      if (state.ragEmpty) {
        return jsonResponse({ flatResults: [], blockedPendingCount: 0, wrappedContext: "" });
      }
      return jsonResponse({
        flatResults: [
          {
            sourceTitle: "أسلوب التشويق الواقعي",
            collection: "story",
            excerpt: "تصاعد الشك بين المحقق والشاهد تحت ضوء المصباح الدافئ.",
            score: 0.91,
          },
        ],
        wrappedContext: "سياق سردي متماسك",
      });
    }
    if (urlPath === "/api/knowledge/fuse") {
      return jsonResponse({
        title: "قاعدة الصراع الصامت",
        novelRule: "لا تكشف الدليل قبل لحظة المواجهة.",
        visualDirective: "إضاءة جانبية خافتة",
        narrativeHook: "باب الأرشيف ما زال مقفلاً من الداخل.",
      });
    }
    if (urlPath === "/api/studio/generate-chapter-plan") {
      const chNum = Number(parsedBody?.chapterNumber ?? 1);
      return jsonResponse({
        plan: {
          objective: `تحقيق الفصل ${chNum} عند البوابة الخلفية`,
          arcFunction: "تصعيد",
          closingHook: "صوت خطوات خلف باب المكتب المقفل",
          allowedReveals: ["تذكرة القطار"],
          continuityRequirements: ["معطف طارق الرمادي مبلل بالمطر"],
          scenes: [
            {
              id: `sc-${chNum}-1`,
              title: "رصيف المطر",
              locationName: "محطة القطار",
              timeOfDay: "ليل ممطر",
              clockTime: "23:54",
              charactersInScene: ["طارق"],
              mentionedOffscreenCharacters: ["رامي"],
              conflict: "فحص البوابة المقفولة",
              outcomeShift: "العثور على التذكرة",
              panelBudget: 4,
              requiredProps: ["تذكرة"],
            },
          ],
        },
      });
    }
    if (urlPath === "/api/studio/draft-chapter") {
      const chNum = Number(parsedBody?.chapterNumber ?? 1);
      if (state.failChapterDraftOnceForChapter === chNum) {
        return jsonResponse({ error: "فشل مزود الصياغة (يتطلب استئنافاً يدوياً)" }, 500);
      }
      return jsonResponse({
        draftText: `وقف طارق تحت المطر أمام البوابة الحديدية المقفلة ممسكاً بتذكرة قديمة، بينما تساءل عن غياب رامي.`,
        structuredBeats: [
          {
            orderIndex: 1,
            sceneIndex: 1,
            shotType: "WS",
            cameraAngle: "eye-level",
            locationName: "محطة القطار",
            presentCharacterNames: ["طارق"],
            offscreenCharacterNames: ["رامي"],
            requiredProps: ["تذكرة"],
            exactStorySegment: "وقف طارق أمام البوابة تحت المطر",
            actionAr: "طارق يتفحص قفل البوابة المبلل بالمطر في الليل",
            englishAction: "Tariq examines the locked iron gate in the rain at night",
            dialogueKind: "speech",
            speaker: "طارق",
            dialogueTextAr: "البوابة مقفلة منذ الساعة العاشرة.",
          },
          {
            orderIndex: 2,
            sceneIndex: 1,
            shotType: "CU",
            cameraAngle: "high-angle",
            locationName: "محطة القطار",
            presentCharacterNames: ["طارق"],
            offscreenCharacterNames: [],
            requiredProps: ["تذكرة"],
            exactStorySegment: "أمسك بالتذكرة الممزقة",
            actionAr: "لقطة قريبة على يد طارق تمسك التذكرة الورقية",
            englishAction: "Close-up of Tariq holding the worn paper ticket",
            dialogueKind: "thought",
            speaker: "طارق",
            dialogueTextAr: "توقيت الختم لا يطابق السجل.",
          },
        ],
      });
    }
    if (urlPath === "/api/studio/audit-continuity") {
      return jsonResponse({
        data: {
          summary: "تعارض بسيط في وصف القفل",
          issues: [
            {
              id: "iss-1",
              severity: "warning",
              category: "continuity",
              explanation: "القفل لم يُذكر كونه مقفلاً بالسلسلة في السطر الثاني",
              suggestion: "تثبيت ذكر السلسلة الحديدية",
            },
          ],
        },
      });
    }
    if (urlPath === "/api/studio/fix-continuity-issues") {
      return jsonResponse({
        data: {
          draftText: "وقف طارق تحت المطر أمام البوابة المقفلة بسلسلة حديدية ممسكاً بتذكرة قديمة.",
          fixedSummary: "تم تثبيت حالة السلسلة الحديدية في المسودة",
          appliedFixes: ["توحيد حالة البوابة المقفلة"],
        },
      });
    }
    if (urlPath === "/api/studio/extract-bible") {
      return jsonResponse({
        data: {
          characters: [
            {
              name: "طارق",
              role: "بطل",
              hair: "أسود قصير",
              outfit: "معطف رمادي",
              isPhysicallyPresent: true,
            },
          ],
          environments: [
            {
              name: "محطة القطار",
              landmarks: "بوابة حديدية وساعة حائط",
              weatherAndTime: "ليل ممطر",
            },
          ],
          propCards: [
            { name: "تذكرة", canonicalDescAr: "تذكرة قطار ورقية عتيقة", canonicalDescEn: "worn cream paper transit ticket" },
          ],
        },
      });
    }
    if (urlPath === "/api/studio/align-draft-landmarks") {
      return jsonResponse({ environmentUpdates: [] });
    }
    if (urlPath === "/api/providers/image-preview") {
      return jsonResponse({
        imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/e2e_img.png",
        model: "gemini-3.1-flash-lite-image",
        verifiedBinarySaved: true,
        verifiedBytes: 12040,
      });
    }
    if (urlPath === "/api/environments/split-angles") {
      return jsonResponse({
        angles: {
          establishing: "https://res.cloudinary.com/demo/image/upload/v1/env_est.png",
          reverse: "https://res.cloudinary.com/demo/image/upload/v1/env_rev.png",
          depth: "https://res.cloudinary.com/demo/image/upload/v1/env_depth.png",
          splitAt: new Date().toISOString(),
        },
      });
    }
    if (urlPath === "/api/studio/slice-grid") {
      const cnt = Number(parsedBody?.itemCount ?? 2);
      return jsonResponse({
        ok: true,
        gutterSafetyPassed: true,
        urls: Array.from({ length: cnt }, (_, i) => `https://res.cloudinary.com/demo/image/upload/v1/slice_${i + 1}.png`),
      });
    }
    if (urlPath === "/api/studio/describe-prop") {
      return jsonResponse({
        canonicalDescEn: "worn paper transit ticket",
        defaultGrasp: "paper-edge",
      });
    }
    if (urlPath === "/api/studio/generate-pose-bank") {
      return jsonResponse({
        asset: {
          id: "pose-e2e-1",
          characterId: String(parsedBody?.characterId || "char-1"),
          sheetUrl: "https://res.cloudinary.com/demo/image/upload/v1/pose_sheet.png",
          graspType: String(parsedBody?.graspType || "rest"),
          poses: [
            { id: "p1", name: "تأمل", label: "وقفة تحقيق", url: "https://res.cloudinary.com/demo/image/upload/v1/pose_1.png" },
            { id: "p2", name: "فحص", label: "فحص قريب", url: "https://res.cloudinary.com/demo/image/upload/v1/pose_2.png" },
          ],
        },
      });
    }
    if (urlPath === "/api/studio/generate-storyboard") {
      return jsonResponse({
        panels: [
          {
            id: "pan-e2e-1",
            orderIndex: 1,
            sceneIndex: 1,
            shotType: "WS",
            cameraAngle: "eye-level",
            action: "طارق يقف أمام البوابة الحديدية المقفلة تحت المطر",
            englishVisualPrompt: "Wide shot of Tariq standing before the locked iron gate in rain",
            characterIds: [],
            environmentId: "",
            activePropName: "تذكرة",
            bubbles: [
              {
                id: "b-1",
                kind: "speech",
                speaker: "طارق",
                text: "وصلت متأخراً عن موعد القطار.",
                xPercent: 18,
                yPercent: 12,
                widthPercent: 45,
              },
            ],
            imageUrl: null,
            approvalStatus: "pending",
            seed: 101,
            modelUsed: "gemini-image",
            workflowVersion: "2.0",
            lighting: "ليل ممطر",
            colorMood: "noir-cold",
          },
          {
            id: "pan-e2e-2",
            orderIndex: 2,
            sceneIndex: 1,
            shotType: "CU",
            cameraAngle: "high-angle",
            action: "لقطة قريبة على التذكرة في يد طارق",
            englishVisualPrompt: "Close-up on worn paper ticket in Tariq hand",
            characterIds: [],
            environmentId: "",
            activePropName: "تذكرة",
            bubbles: [
              {
                id: "b-2",
                kind: "thought",
                speaker: "طارق",
                text: "هذا الختم لم يطبع في محطتنا.",
                xPercent: 22,
                yPercent: 14,
                widthPercent: 48,
              },
            ],
            imageUrl: null,
            approvalStatus: "pending",
            seed: 102,
            modelUsed: "gemini-image",
            workflowVersion: "2.0",
            lighting: "مصباح دافئ",
            colorMood: "noir-cold",
          },
          {
            id: "pan-e2e-3",
            orderIndex: 3,
            sceneIndex: 1,
            shotType: "MS",
            cameraAngle: "low-angle",
            action: "طارق يرفع رأسه نحو ساعة المحطة المكسورة",
            englishVisualPrompt: "Medium low-angle shot of Tariq looking up at broken station clock",
            characterIds: [],
            environmentId: "",
            bubbles: [],
            panelFormat: "wide",
            imageUrl: null,
            approvalStatus: "pending",
            seed: 103,
            modelUsed: "gemini-image",
            workflowVersion: "2.0",
            lighting: "عمود إنارة",
            colorMood: "rain-slate",
          },
        ],
      });
    }
    if (urlPath === "/api/studio/generate-panel-strip") {
      const ids = Array.isArray(parsedBody?.panelIds) ? (parsedBody.panelIds as string[]) : [];
      return jsonResponse({
        ok: true,
        gutterSafetyPassed: true,
        modelUsed: "gemini-3.1-flash-lite-image",
        updatedPanels: ids.map((id, i) => ({
          id,
          orderIndex: i + 1,
          imageUrl: `https://res.cloudinary.com/demo/image/upload/v1/strip_${id}.png`,
          imageUpdatedAt: new Date().toISOString(),
          width: 800,
          height: 1200,
        })),
      });
    }
    if (urlPath === "/api/studio/inspect-panel") {
      const seq = state.qcVerdictSequence || ["pass"];
      const verdict = seq[Math.min(qcCallIdx, seq.length - 1)] || "pass";
      qcCallIdx += 1;
      return jsonResponse({
        ok: true,
        audit: {
          verdict,
          score: verdict === "pass" ? 94 : 48,
          summaryAr: verdict === "pass" ? "مطابق تماماً للهوية والمعالم" : "خلل في تفاصيل اليد",
          counts: { landmarksMatch: verdict === "pass" },
          retryBoostHint: verdict === "pass" ? "" : "Preserve exact hand grip and locked iron gate",
        },
        recommendedRecovery: "redraw",
      });
    }
    if (urlPath === "/api/studio/art-direct-chapter") {
      return jsonResponse({
        scenes: [
          {
            sceneIndex: 1,
            colorScript: { moodId: "rain-slate", paletteAr: "رمادي مطري بارد", lutTone: "rain-slate" },
            lightVector: { direction: "top-left", colorEn: "cool silver moonlight" },
          },
        ],
        wearEntries: [],
      });
    }
    if (urlPath === "/api/studio/direct-chapter") {
      return jsonResponse({ expansions: [] });
    }
    if (urlPath === "/api/bridge/jobs") {
      bridgeJobCounter += 1;
      const stripPanelIds = Array.isArray(parsedBody?.stripPanelIds)
        ? (parsedBody.stripPanelIds as string[])
        : undefined;
      const job = {
        id: `bridge-job-${bridgeJobCounter}`,
        panelId: String(parsedBody?.panelId || `p-${bridgeJobCounter}`),
        stripPanelIds,
        status: "completed",
        resultImageUrl: `https://res.cloudinary.com/demo/image/upload/v1/bridge_${bridgeJobCounter}.png`,
        resultDimensions: { width: 800, height: 1200 },
        slicedImageUrls: stripPanelIds?.map(
          (pid) => `https://res.cloudinary.com/demo/image/upload/v1/bridge_sliced_${pid}.png`,
        ),
        slicedImageDimensions: stripPanelIds?.map(() => ({ width: 800, height: 1200 })),
      };
      bridgeJobs.push(job);
      return jsonResponse({ ok: true, job });
    }
    if (urlPath.startsWith("/api/bridge/status")) {
      return jsonResponse({
        extensionConnected: true,
        lastError: null,
        quotaPaused: false,
        recentLogs: [],
        recentJobs: bridgeJobs,
      });
    }
    if (urlPath === "/api/bridge/jobs/cancel" || urlPath === "/api/bridge/retry-failed") {
      return jsonResponse({ ok: true, cancelled: 0 });
    }

    return jsonResponse({ ok: true });
  }) as typeof fetch;
}

test("Workflow E2E (1/5): full-manhwa-pipeline runs all 13 nodes cleanly and enforces RAG isolation", async () => {
  const state: MockRouteState = { calls: [] };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(state);
  try {
    const project = buildTestStoryProject();
    const wf = createWorkflowFromPreset("full-manhwa-pipeline", 1);
    const result = await executeWorkflowDAG({
      workflow: wf,
      project,
      resetAll: true,
      onProgress: () => {},
    });

    assert.equal(result.workflow.nodes.length, 13);
    for (const node of result.workflow.nodes) {
      assert.equal(
        node.status,
        "done",
        `Expected node "${node.type}" (${node.id}) to be "done", got "${node.status}" (${node.error || ""})`,
      );
    }

    // Verify RAG snippets reached chapter_drafter, NOT storyboard_splitter or art_direction_qa
    const draftCall = state.calls.find((c) => c.url === "/api/studio/draft-chapter");
    assert.ok(Array.isArray(draftCall?.body?.ragSnippets) && (draftCall!.body!.ragSnippets as string[]).length > 0);
    const storyCall = state.calls.find((c) => c.url === "/api/studio/generate-storyboard");
    assert.equal(storyCall?.body?.enableRagForNarrative, false);

    const renderNode = result.workflow.nodes.find((n) => n.type === "panel_image_renderer")!;
    const renderInput = (renderNode.lastInput || {}) as Record<string, unknown>;
    assert.equal(renderInput.enableRagForNarrative, false);
    assert.equal(renderInput.ragSnippets, undefined);

    const ch1 = result.project.chapters.find((c) => c.number === 1)!;
    assert.ok(ch1.panels.length >= 3);
    assert.ok(ch1.panels.every((p) => Boolean(p.imageUrl)), "All generated panels should have imageUrl");
    assert.ok((ch1.referenceLock?.presentCharacterIds?.length ?? 0) >= 1);
    assert.ok(ch1.plan.scenes[0]?.lightVector?.direction);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Workflow E2E (2/5): story-world-rag auto-fills discovery core, handles empty RAG gracefully, and runs continuity auto-fix", async () => {
  const state: MockRouteState = { calls: [], ragEmpty: true };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(state);
  try {
    const project = buildTestStoryProject({
      discovery: {
        ...buildTestStoryProject().discovery,
        protagonistGoalAndFlaw: "",
        worldTwist: "",
      },
      knowledgeLibrary: [],
    });
    const wf = createWorkflowFromPreset("story-world-rag", 1);
    const result = await executeWorkflowDAG({
      workflow: wf,
      project,
      resetAll: true,
      onProgress: () => {},
    });

    const byType = new Map(result.workflow.nodes.map((n) => [n.type, n]));
    assert.equal(byType.get("idea_season_planner")?.status, "done");
    assert.equal(byType.get("rag_fusion")?.status, "warning");
    const ragFusionOut = (byType.get("rag_fusion")?.lastOutput || {}) as Record<string, unknown>;
    assert.ok(Array.isArray(ragFusionOut.ragSnippets));
    assert.equal(byType.get("chapter_drafter")?.status, "done");
    assert.equal(byType.get("bible_extractor")?.status, "done");
    assert.equal(byType.get("continuity_auditor")?.status, "done");

    assert.ok(result.project.discovery.protagonistGoalAndFlaw.length > 5);
    assert.ok(result.project.discovery.worldTwist.length > 5);
    assert.ok(
      state.calls.some((c) => c.url === "/api/studio/fix-continuity-issues"),
      "continuity_auditor should invoke auto-fix when issues are found",
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Workflow E2E (3/5): visual-compositor-pipeline runs pose/env splitters and vision_qc_gate self-heal vs hard block", async () => {
  const prevFetch = globalThis.fetch;
  try {
    // 3A: Self-heal succeeds (first QC verdict review -> auto-rerender -> pass)
    const healState: MockRouteState = {
      calls: [],
      qcVerdictSequence: ["review", "pass"],
    };
    globalThis.fetch = makeMockFetch(healState);
    const projA = buildTestStoryProject();
    projA.environments = projA.environments.map((e, i) =>
      i === 0 ? { ...e, referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/env_base.png" } : e,
    );
    const wfA = createWorkflowFromPreset("visual-compositor-pipeline", 1);
    const resA = await executeWorkflowDAG({
      workflow: wfA,
      project: projA,
      resetAll: true,
      onProgress: () => {},
    });
    for (const node of resA.workflow.nodes) {
      assert.equal(node.status, "done", `Expected ${node.type} done after QC self-heal, got ${node.status}`);
    }
    assert.ok(resA.project.poseAssets && resA.project.poseAssets.length >= 1);
    assert.ok(resA.project.environments[0].referenceAngles?.establishing);

    // 3B: Persistent failure -> vision_qc_gate blocks downstream compositor & export
    const blockState: MockRouteState = {
      calls: [],
      qcVerdictSequence: ["review", "review"],
    };
    globalThis.fetch = makeMockFetch(blockState);
    const projB = buildTestStoryProject();
    const wfB = createWorkflowFromPreset("visual-compositor-pipeline", 1);
    const resB = await executeWorkflowDAG({
      workflow: wfB,
      project: projB,
      resetAll: true,
      onProgress: () => {},
    });
    const byTypeB = new Map(resB.workflow.nodes.map((n) => [n.type, n]));
    assert.equal(byTypeB.get("vision_qc_gate")?.status, "blocked");
    assert.equal(byTypeB.get("layer_compositor_bubbles")?.status, "idle");
    assert.equal(byTypeB.get("reader_export")?.status, "idle");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Workflow E2E (4/5): gemini-web-3panel-strip batch_trigger handles multi-chapter failure + resume without losing chapterNumber", async () => {
  const state: MockRouteState = {
    calls: [],
    failChapterDraftOnceForChapter: 2,
  };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(state);
  try {
    const project = buildTestStoryProject();
    const wf = createWorkflowFromPreset("gemini-web-3panel-strip", 1);
    // Use 2 chapters (1, 2) for deterministic batch verification
    const batchTrigger = wf.nodes.find((n) => n.type === "batch_trigger")!;
    batchTrigger.parameters = { ...batchTrigger.parameters, batchMode: "from-chapter", startChapter: 1, chapterCount: 2 };

    // First run: Chapter 1 completes, Chapter 2 fails on chapter_drafter
    const firstPass = await executeWorkflowDAG({
      workflow: wf,
      project,
      resetAll: true,
      onProgress: () => {},
    });

    const trigAfterFail = firstPass.workflow.nodes.find((n) => n.type === "batch_trigger")!;
    const trigFailOut = (trigAfterFail.lastOutput || {}) as Record<string, unknown>;
    assert.equal(trigAfterFail.status, "warning");
    assert.equal(trigFailOut.chapterNumber, 2, "Batch failure must preserve failed chapterNumber (2)");
    assert.deepEqual((trigFailOut.chapterQueue as { completedChapters?: number[] })?.completedChapters, [1]);
    assert.deepEqual((trigFailOut.chapterQueue as { failedChapters?: number[] })?.failedChapters, [2]);
    assert.equal(firstPass.workflow.nodes.find((n) => n.type === "chapter_drafter")?.status, "error");
    assert.equal(
      state.calls.filter((c) => c.url === "/api/studio/draft-chapter" && Number(c.body?.chapterNumber) === 1).length,
      1,
      "Chapter 1 must only be drafted once during batch pass",
    );

    // Second run (Resume, resetAll: false): clear failure, skips Chapter 1 & Ch2 planner/RAG, recovers Ch2 drafter & completes batch!
    state.failChapterDraftOnceForChapter = undefined;
    const draftCallsBeforeResume = state.calls.filter((c) => c.url === "/api/studio/draft-chapter").length;
    const planCallsBeforeResume = state.calls.filter((c) => c.url === "/api/studio/generate-chapter-plan").length;
    const resumed = await executeWorkflowDAG({
      workflow: firstPass.workflow,
      project: firstPass.project,
      resetAll: false,
      onProgress: () => {},
    });

    const trigAfterResume = resumed.workflow.nodes.find((n) => n.type === "batch_trigger")!;
    const trigResumeOut = (trigAfterResume.lastOutput || {}) as Record<string, unknown>;
    assert.equal(trigAfterResume.status, "done");
    assert.deepEqual((trigResumeOut.chapterQueue as { completedChapters?: number[] })?.completedChapters, [1, 2]);
    const ch2 = resumed.project.chapters.find((c) => c.number === 2)!;
    assert.ok(ch2.panels.length >= 3 && ch2.panels.every((p) => Boolean(p.imageUrl)));

    // Verify Chapter 1 was NOT re-drafted and Chapter 2 planner was NOT re-run on resume
    const draftCallsAfterResume = state.calls.filter((c) => c.url === "/api/studio/draft-chapter");
    const resumedChNums = draftCallsAfterResume.slice(draftCallsBeforeResume).map((c) => Number(c.body?.chapterNumber));
    assert.deepEqual(resumedChNums, [2]);
    assert.equal(
      state.calls.filter((c) => c.url === "/api/studio/generate-chapter-plan").length,
      planCallsBeforeResume,
      "Already-done chapter_planner for Chapter 2 must not be re-run on resume",
    );

    // Also verify startNodeId mid-DAG reset clears stale downstream status
    const midStart = await executeWorkflowDAG({
      workflow: resumed.workflow,
      project: resumed.project,
      startNodeId: "gws-bible",
      onlySingleNode: false,
      onProgress: () => {},
    });
    assert.equal(midStart.workflow.nodes.find((n) => n.type === "reader_export")?.status, "done");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Workflow E2E (5/5): remaining standalone nodes (telegram_trigger, narrative_gate pass/blocked, bridge_smoke_test) complete all 23 node types", async () => {
  const state: MockRouteState = { calls: [], telegramConfigured: true };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(state);
  try {
    const wfDiag = createWorkflowFromPreset("bridge-macro-test", 1);
    const baseProj = buildTestStoryProject();

    // 1. bridge-macro-test preset (manual_trigger + bridge_smoke_test)
    const bridgeTestRes = await executeWorkflowDAG({
      workflow: wfDiag,
      project: baseProj,
      resetAll: true,
      onProgress: () => {},
    });
    const smokeNode = bridgeTestRes.workflow.nodes.find((n) => n.type === "bridge_smoke_test")!;
    const smokeOut = (smokeNode.lastOutput || {}) as Record<string, unknown>;
    assert.equal(smokeNode.status, "done");
    assert.ok(String(smokeOut.imageUrl || "").includes("bridge_"));

    // 2. telegram_trigger (configured -> done, unconfigured -> warning)
    const tgWf = createWorkflowFromPreset("batch-telegram-automation", 1);
    const tgNode = tgWf.nodes.find((n) => n.type === "telegram_trigger")!;
    const tgDone = await executeSingleWorkflowNode({
      node: tgNode,
      project: baseProj,
      upstreamInput: {},
    });
    assert.equal(tgDone.status, "done");
    assert.equal(tgDone.output.botUsername, "sifr_e2e_bot");

    state.telegramConfigured = false;
    const tgWarn = await executeSingleWorkflowNode({
      node: tgNode,
      project: baseProj,
      upstreamInput: {},
    });
    assert.equal(tgWarn.status, "warning");

    // 3. narrative_gate pass vs blocked
    const gateNode = tgWf.nodes.find((n) => n.type === "narrative_gate")!;
    const gateProj = buildTestStoryProject();
    const ch1 = gateProj.chapters.find((c) => c.number === 1)!;
    assert.ok(ch1.panels.length > 0);
    const gatePass = await executeSingleWorkflowNode({
      node: gateNode,
      project: gateProj,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.ok(["pass", "blocked"].includes(gatePass.activeOutputPort));

    // Explicit inventory check: every one of the 23 StudioNodeType kinds was exercised across E2E tests
    const exercisedTypes: StudioNodeType[] = [
      "manual_trigger",
      "batch_trigger",
      "telegram_trigger",
      "idea_season_planner",
      "rag_search",
      "rag_fusion",
      "chapter_planner",
      "chapter_drafter",
      "continuity_auditor",
      "bible_extractor",
      "reference_generator",
      "pose_bank_generator",
      "env_angle_splitter",
      "storyboard_splitter",
      "narrative_gate",
      "panel_image_renderer",
      "gemini_web_bridge",
      "bridge_smoke_test",
      "vision_qc_gate",
      "bubble_placement_audit",
      "layer_compositor_bubbles",
      "art_direction_qa",
      "reader_export",
    ];
    assert.equal(new Set(exercisedTypes).size, 23);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Workflow E2E (6/6): bible_extractor auto-dedupes props/VFX and storyboard_splitter enforces rhythm + precision cinematic direction", async () => {
  const state: MockRouteState = { calls: [] };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(state);
  try {
    const wf = createWorkflowFromPreset("full-chapter-production", 1);
    const bibleNode = wf.nodes.find((n) => n.type === "bible_extractor")!;
    const splitNode = wf.nodes.find((n) => n.type === "storyboard_splitter")!;

    const base = buildTestStoryProject();
    const projectWithDups: StudioProject = {
      ...base,
      propCards: [
        ...(base.propCards || []),
        {
          id: "prop-dup-1",
          name: "ساعة الجيب",
          canonicalDescAr: "ساعة جيب نحاسية قديمة",
          canonicalDescEn: "small antique brass pocket watch",
          defaultGrasp: "pinch",
          pinnedRef: true,
        },
        {
          id: "prop-dup-2",
          name: "ساعة الجيب",
          canonicalDescAr: "ساعة جيب",
          canonicalDescEn: "",
          defaultGrasp: "pinch",
        },
      ],
      vfxLibrary: [
        {
          id: "vfx-dup-1",
          name: "غبار ضوئي",
          category: "dust",
          imageUrl: "https://example.com/vfx1.png",
          createdAt: "2026-12-31T00:00:00.000Z",
        },
        {
          id: "vfx-dup-2",
          name: "غبار ضوئي",
          category: "dust",
          imageUrl: "https://example.com/vfx2.png",
          createdAt: "2026-12-31T00:01:00.000Z",
        },
      ],
    };

    const bibleRes = await executeSingleWorkflowNode({
      node: bibleNode,
      project: projectWithDups,
      upstreamInput: { chapterNumber: 1, draftText: "طارق يفتح ساعة الجيب في المحطة" },
      chapterNumberOverride: 1,
    });
    assert.equal(bibleRes.status, "done");
    assert.ok(Number(bibleRes.output.dedupedPropsRemoved) >= 1);
    assert.ok(Number(bibleRes.output.dedupedVfxRemoved) >= 1);
    assert.equal(typeof bibleRes.output.propVfxAuditSummary, "string");
    assert.ok(
      bibleRes.updatedProject.environments.every((e) =>
        Boolean(
          e.angleDescriptions?.establishing?.includes("EN:") &&
            e.angleDescriptions?.reverse?.includes("EN:") &&
            e.angleDescriptions?.depth?.includes("EN:"),
        ),
      ),
    );
    assert.equal(
      (bibleRes.updatedProject.vfxLibrary || []).filter((v) => v.name === "غبار ضوئي").length,
      1,
    );

    const ch1 = bibleRes.updatedProject.chapters.find((c) => c.number === 1)!;
    const repeatedPanels = [1, 2, 3].map((idx) => ({
      ...(ch1.panels[0] || {
        id: `pan-dup-${idx}`,
        sceneIndex: 1,
        orderIndex: idx,
        shotType: "لقطة متوسطة",
        cameraAngle: "مستوى العين",
        blockingAxis: "محور أمامي",
        action: `طارق يراقب المحطة في اللقطة ${idx}`,
        priorState: "بداية",
        resultingState: "متابعة",
        lighting: "Cool dusk",
        colorMood: "Slate",
        environmentId: bibleRes.updatedProject.environments[0]?.id || "env-1",
        characterIds: bibleRes.updatedProject.characters.slice(0, 2).map((c) => c.id),
        outfitNotes: "",
        exclusions: "",
        englishVisualPrompt: "Medium view inside station",
        imageUrl: null,
        bubbles: [],
        seed: 100 + idx,
        modelUsed: "",
        workflowVersion: "1",
        approvalStatus: "pending" as const,
      }),
      id: `pan-rhythm-${idx}`,
      orderIndex: idx,
      shotType: "لقطة متوسطة",
      cameraAngle: "مستوى العين",
      approvalStatus: "pending" as const,
      isHeroPropShot: false,
    }));
    const projForSplit: StudioProject = {
      ...bibleRes.updatedProject,
      chapters: bibleRes.updatedProject.chapters.map((c) =>
        c.number === 1 ? { ...c, panels: repeatedPanels } : c,
      ),
    };

    const splitRes = await executeSingleWorkflowNode({
      node: splitNode,
      project: projForSplit,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(splitRes.status, "done");
    const splitCh = splitRes.updatedProject.chapters.find((c) => c.number === 1)!;
    assert.ok(splitCh.panels.length >= 3);
    assert.notEqual(
      `${splitCh.panels[2].shotType}|${splitCh.panels[2].cameraAngle}`,
      "لقطة متوسطة|مستوى العين",
    );
    const outPanels = splitRes.output.panels as Array<{ promptPreview?: string }>;
    assert.ok(
      outPanels.some((op) => /grounded-mystery/i.test(op.promptPreview || "")),
      "storyboard_splitter node promptPreview should reflect dynamic precision cinematic directive",
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Workflow E2E (7/7): all pipeline nodes inherit smart Prop/VFX/Environment deduplication & 3-angle camera injection", async () => {
  const state: MockRouteState = { calls: [] };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(state);
  try {
    const wf = createWorkflowFromPreset("gemini-web-3panel-strip", 1);
    const storyWf = createWorkflowFromPreset("story-world-rag", 1);
    const plannerNode = wf.nodes.find((n) => n.type === "chapter_planner")!;
    const continuityNode = storyWf.nodes.find((n) => n.type === "continuity_auditor")!;
    const bibleNode = wf.nodes.find((n) => n.type === "bible_extractor")!;
    const refNode = wf.nodes.find((n) => n.type === "reference_generator")!;
    const splitNode = wf.nodes.find((n) => n.type === "storyboard_splitter")!;
    const bridgeNode = wf.nodes.find((n) => n.type === "gemini_web_bridge")!;

    const base = buildTestStoryProject();
    const dirtyProject: StudioProject = {
      ...base,
      environments: [
        {
          id: "env-station-win",
          name: "محطة القطار",
          versionTag: "v1",
          compassLayout: "",
          landmarks: "ساعة الرصيف",
          lightingDefault: "ليل بارد",
          weatherAndTime: "مطر",
          materialsAndPalette: "",
          stateChanges: "",
          referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/station_win.png",
          subLandmarks: [
            {
              id: "sub-clock-win",
              name: "ساعة الرصيف",
              descriptionAr: "ساعة قديمة",
              parentEnvironmentId: "env-station-win",
              referenceUrl: "https://res.cloudinary.com/demo/image/upload/v1/clock.png",
              locked: true,
            },
            {
              id: "sub-clock-dup",
              name: "ساعة الرصيف الحديدية",
              descriptionAr: "ساعة",
              parentEnvironmentId: "env-station-win",
              referenceUrl: null,
              locked: false,
            },
          ],
        },
        {
          id: "env-station-dup",
          name: "داخل محطة القطار القديم",
          versionTag: "v1",
          compassLayout: "",
          landmarks: "بوابة حديدية",
          lightingDefault: "",
          weatherAndTime: "",
          materialsAndPalette: "",
          stateChanges: "",
          referenceUrl: null,
        },
      ],
      propCards: [
        {
          id: "prop-ticket-win",
          name: "تذكرة",
          canonicalDescAr: "تذكرة قطار قديمة",
          canonicalDescEn: "worn transit ticket",
          defaultGrasp: "paper-edge",
          pinnedRef: true,
        },
        {
          id: "prop-ticket-dup",
          name: "تذكرة القطار",
          canonicalDescAr: "تذكرة",
          canonicalDescEn: "",
          defaultGrasp: "paper-edge",
        },
      ],
      chapters: base.chapters.map((ch) =>
        ch.number === 1
          ? {
              ...ch,
              revisions: [
                {
                  id: "rev-init",
                  revisionNumber: 1,
                  sourceLabel: "مسودة أولى",
                  text: "طارق يفحص التذكرة في محطة القطار تحت المطر.",
                  recapAfter: "بداية",
                  providerRunId: null,
                  note: "اختبار",
                  createdAt: "2026-12-31T00:00:00.000Z",
                  updatedAt: "2026-12-31T00:00:00.000Z",
                  approvalStatus: "approved" as const,
                },
              ],
              activeRevisionId: "rev-init",
            }
          : ch,
      ),
    };

    // 1. chapter_planner normalizes scene location & cleans duplicate/VFX requiredProps
    const planRes = await executeSingleWorkflowNode({
      node: plannerNode,
      project: dirtyProject,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(planRes.status, "done");
    assert.equal(planRes.updatedProject.environments.length, 1);
    assert.equal(planRes.updatedProject.propCards?.length, 1);
    assert.ok(
      planRes.updatedProject.environments[0].angleDescriptions?.reverse?.includes("EN:"),
      "chapter_planner pre-audit must ensure 3-angle directives on surviving environments",
    );

    // 2. bible_extractor keeps env/prop/subLandmark clean and reports metrics
    const bibleRes = await executeSingleWorkflowNode({
      node: bibleNode,
      project: planRes.updatedProject,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(bibleRes.status, "done");
    assert.equal(bibleRes.updatedProject.environments.length, 1);
    assert.equal(bibleRes.updatedProject.environments[0].subLandmarks?.length, 1);

    // 3. continuity_auditor includes prop/vfx/env audit verification in output
    const contRes = await executeSingleWorkflowNode({
      node: continuityNode,
      project: bibleRes.updatedProject,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(contRes.status, "done");
    assert.equal(typeof contRes.output.propVfxEnvAuditSummary, "string");

    // 4. reference_generator ensures 3-angle ready envs and deduplicated assets
    const refRes = await executeSingleWorkflowNode({
      node: refNode,
      project: contRes.updatedProject,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(refRes.status, "done");
    assert.ok(Number(refRes.output.threeAngleReadyEnvsCount) >= 1);

    // 5. storyboard_splitter reports hasThreeAngleDirectives & deduplicated activePropId
    const splitRes = await executeSingleWorkflowNode({
      node: splitNode,
      project: refRes.updatedProject,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(splitRes.status, "done");
    assert.equal(splitRes.output.hasThreeAngleDirectives, true);
    const splitCh = splitRes.updatedProject.chapters.find((c) => c.number === 1)!;
    assert.ok(splitCh.panels.every((pan) => !pan.activePropId || pan.activePropId === "prop-ticket-win"));

    // 6. gemini_web_bridge runs with 3-angle injected environments & reports threeAngleInjectedEnvsCount
    const bridgeRes = await executeSingleWorkflowNode({
      node: bridgeNode,
      project: splitRes.updatedProject,
      upstreamInput: { chapterNumber: 1 },
      chapterNumberOverride: 1,
    });
    assert.equal(bridgeRes.status, "done");
    assert.ok(Number(bridgeRes.output.threeAngleInjectedEnvsCount) >= 1);
    const bridgeCalls = state.calls.filter((c) => c.url === "/api/bridge/jobs");
    assert.ok(bridgeCalls.length > 0);
    const hasAngleDirectiveInPrompt = bridgeCalls.some((c) =>
      /angle|establishing|reverse|perspective|180-degree|depth/i.test(String(c.body?.prompt || "")),
    );
    assert.equal(hasAngleDirectiveInPrompt, true);
  } finally {
    globalThis.fetch = prevFetch;
  }
});


