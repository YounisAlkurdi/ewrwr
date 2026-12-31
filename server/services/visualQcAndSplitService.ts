import type { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
import { inferEntityType } from "../../src/lib/bibleExtractor";
import { resolveImageAdapter } from "../../src/lib/chapterAutoBinder";
import { prioritizePanelCharacters, resolveChapterSize } from "../../src/lib/promptCompiler";
import { evaluateGate3Decision } from "../../src/lib/smartAutomationRouter";
import type { StudioProject } from "../../src/types/studio";
import type { DirectImageResult } from "../automationService";
import { compositeMultiCharacterPanel, removeSolidBgToPngBuffer } from "../poseAndMaskService";
import {
  cropCharacterTurnaroundToSingleView,
  extractCharacterFaceCrop,
  type LoadedRefImage,
  type RefImageInput,
} from "./imageGenerationPipeline";

export interface VisionQcInspectParams {
  panelImageUrl: string;
  characterReferences?: RefImageInput[];
  environmentReference?: RefImageInput | null;
  subLandmarkReference?: RefImageInput | null;
  expectedOutfitSummary?: string;
  expectedLandmarks?: string[];
  actionText?: string;
  poseDirective?: string;
  handAndPropAction?: string;
  physicsMode?: string;
  retryCount?: number;
  projectId?: string;
  chapterId?: string;
  panelId?: string;
}

export interface VisualQcServiceDeps {
  getAiClient: () => GoogleGenAI;
  loadSafeReferenceImage: (
    rawUrl: unknown,
    kind: "character" | "environment" | "style" | "pose",
    label: string,
    index: number,
  ) => LoadedRefImage | null;
  readProjectsFromStoreSync: () => StudioProject[];
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    prevRevisionOverride?: number,
    deletedProjectIdsOverride?: string[],
    backupReason?: string,
  ) => { revision: number; updatedAt: string; backupFilename?: string | null };
  syncV2ProjectSafe: (proj: StudioProject, context: string) => boolean;
  saveMediaBuffer: (buffer: Buffer, mimeType: string) => string;
  generateImageDirectForAutomation: (body: Record<string, unknown>) => Promise<DirectImageResult>;
}

export function createVisualQcAndSplitService(deps: VisualQcServiceDeps) {
  const {
    getAiClient,
    loadSafeReferenceImage,
    readProjectsFromStoreSync,
    writeProjectsToStoreSync,
    syncV2ProjectSafe,
    saveMediaBuffer,
    generateImageDirectForAutomation,
  } = deps;

  async function runPanelVisionQcDirect(params: VisionQcInspectParams) {
    const panelImageUrl = typeof params.panelImageUrl === "string" ? params.panelImageUrl.trim() : "";
    if (!panelImageUrl) {
      throw new Error("صورة اللوحة مطلوبة للفحص البصري.");
    }
    const panelLoaded = loadSafeReferenceImage(panelImageUrl, "style", "panel", 0);
    if (!panelLoaded) {
      throw new Error("تعذّر العثور على صورة اللوحة محليًا على الخادم.");
    }

    const charRefsRaw = Array.isArray(params.characterReferences)
      ? params.characterReferences
      : [];
    const envRefRaw =
      params.environmentReference && typeof params.environmentReference === "object"
        ? params.environmentReference
        : null;
    const subRefRaw =
      params.subLandmarkReference && typeof params.subLandmarkReference === "object"
        ? params.subLandmarkReference
        : null;

    const comparisonImages: Array<{ label: string; ref: LoadedRefImage }> = [];
    for (let i = 0; i < Math.min(2, charRefsRaw.length); i++) {
      const c = charRefsRaw[i];
      if (!c?.url) continue;
      const loaded = loadSafeReferenceImage(c.url, "character", String(c.name || `شخصية ${i + 1}`), i);
      if (!loaded) continue;
      const faceCrop = await extractCharacterFaceCrop(loaded, c.sheetLayout, c.entityType);
      if (faceCrop) {
        comparisonImages.push({ label: `Reference FACE CROP of ${loaded.name}`, ref: faceCrop });
      }
      const angleCrop = await cropCharacterTurnaroundToSingleView(
        loaded,
        c.sheetLayout,
        undefined,
        undefined,
        c.entityType,
      );
      comparisonImages.push({ label: `Reference OUTFIT/ANGLE of ${loaded.name}`, ref: angleCrop });
    }
    if (envRefRaw?.url) {
      const loadedEnv = loadSafeReferenceImage(
        envRefRaw.url,
        "environment",
        String(envRefRaw.name || "الموقع"),
        0,
      );
      if (loadedEnv) {
        comparisonImages.push({ label: `Reference ENVIRONMENT ANGLE of ${loadedEnv.name}`, ref: loadedEnv });
      }
    }
    if (subRefRaw?.url) {
      const loadedSub = loadSafeReferenceImage(
        subRefRaw.url,
        "environment",
        String(subRefRaw.name || "المعلم التفصيلي"),
        1,
      );
      if (loadedSub) {
        comparisonImages.push({ label: `Reference DETAIL SUB-LANDMARK of ${loadedSub.name}`, ref: loadedSub });
      }
    }

    const expectedOutfitSummary =
      typeof params.expectedOutfitSummary === "string" ? params.expectedOutfitSummary : "";
    const expectedLandmarks = Array.isArray(params.expectedLandmarks)
      ? params.expectedLandmarks.slice(0, 8)
      : [];
    const actionText = typeof params.actionText === "string" ? params.actionText : "";
    const poseDirective = typeof params.poseDirective === "string" ? params.poseDirective : "";
    const handAndPropAction =
      typeof params.handAndPropAction === "string" ? params.handAndPropAction : "";
    const physicsMode =
      params.physicsMode === "scene-intentional-float" ||
      params.physicsMode === "world-allows-float"
        ? (params.physicsMode as "scene-intentional-float" | "world-allows-float")
        : "grounded";

    const ai = getAiClient();
    const auditSchema = {
      type: "object",
      properties: {
        verdict: { type: "string", enum: ["pass", "warn", "fail"] },
        score: { type: "integer" },
        summaryAr: { type: "string" },
        recommendedRecovery: {
          type: "string",
          enum: ["none", "simplify", "split-pass", "inpaint-detail"],
        },
        counts: {
          type: "object",
          properties: {
            personsCount: { type: "integer" },
            armsPerPerson: { type: "integer" },
            handsVisible: { type: "integer" },
            propsCount: { type: "integer" },
            leftRightMatch: { type: "boolean" },
            landmarksMatch: { type: "boolean" },
            bakedForeignTextOrBubble: { type: "boolean" },
          },
          required: [
            "personsCount",
            "armsPerPerson",
            "handsVisible",
            "propsCount",
            "leftRightMatch",
            "landmarksMatch",
            "bakedForeignTextOrBubble",
          ],
        },
        axes: {
          type: "object",
          properties: {
            hands: {
              type: "object",
              properties: { score: { type: "integer" }, noteAr: { type: "string" } },
              required: ["score", "noteAr"],
            },
            grasp: {
              type: "object",
              properties: { score: { type: "integer" }, noteAr: { type: "string" } },
              required: ["score", "noteAr"],
            },
            identity: {
              type: "object",
              properties: { score: { type: "integer" }, noteAr: { type: "string" } },
              required: ["score", "noteAr"],
            },
            landmarks: {
              type: "object",
              properties: { score: { type: "integer" }, noteAr: { type: "string" } },
              required: ["score", "noteAr"],
            },
            target: {
              type: "object",
              properties: { score: { type: "integer" }, noteAr: { type: "string" } },
              required: ["score", "noteAr"],
            },
          },
          required: ["hands", "grasp", "identity", "landmarks", "target"],
        },
        issues: {
          type: "array",
          items: {
            type: "object",
            properties: {
              category: {
                type: "string",
                enum: ["face", "outfit", "physics", "landmarks", "hands", "grasp", "identity", "target"],
              },
              severity: { type: "string", enum: ["high", "medium", "low"] },
              messageAr: { type: "string" },
            },
            required: ["category", "severity", "messageAr"],
          },
        },
        retryBoostHint: { type: "string" },
      },
      required: ["verdict", "score", "summaryAr", "counts", "recommendedRecovery", "axes", "issues", "retryBoostHint"],
    };

    const inspectionText = [
      "You are a strict, economical manhwa QA supervisor inspecting IMAGE #1 (GENERATED COMIC PANEL) against the attached reference crops.",
      "Inspect counts carefully:",
      "- personsCount: how many distinct people appear in IMAGE #1.",
      "- propsCount: count hero props shown (e.g. phones/watches/weapons; flag > 1 if duplicated or floating).",
      "- leftRightMatch: true if characters sit on expected screen left/right sides without swapped/blended coats.",
      "- bakedForeignTextOrBubble: true if gibberish letters, speech bubbles, or watermarks are baked into the art.",
      "Score ALL 5 axes from 0 to 100 accurately:",
      "1. hands (الأيدي والأصابع): anatomically valid fingers, zero extra/fused/broken fingers, natural wrist angle.",
      "2. grasp (واقعية الإمساك): real physical contact between hand and prop, contact shadow, zero floating object or melted grip.",
      "3. identity (ثبات الوجه والملابس): hair color, eye color, scars, and outfit color/silhouette match attached FACE & OUTFIT crops 1:1; max 1 wristwatch/accessory per slot.",
      "4. landmarks (معالم المكان): architecture, pillars, windows, sub-landmark detail geometry, and lighting temperature match attached ENVIRONMENT ANGLE & DETAIL SUB-LANDMARK references.",
      physicsMode === "scene-intentional-float"
        ? "5. target (تطابق الهدف الزمني): action matches scene goal; intentional magic float is ALLOWED."
        : "5. target (تطابق الهدف الزمني): action/framing/mood matches expected action; zero baked gibberish text/letters or floating resting props.",
      expectedOutfitSummary ? `Expected outfit: ${expectedOutfitSummary}` : "",
      expectedLandmarks.length > 0 ? `Mandatory landmarks: ${expectedLandmarks.join(" · ")}` : "",
      actionText ? `Expected action: ${actionText}` : "",
      poseDirective ? `Expected pose: ${poseDirective}` : "",
      handAndPropAction ? `Expected hand/prop: ${handAndPropAction}` : "",
      "Reference images attached after IMAGE #1:",
      ...comparisonImages.map((item, idx) => `- IMAGE #${idx + 2}: ${item.label}`),
      "Verdict rules: pass = 80-100 (accepted, no retry needed), warn = 60-79 (manual review only), fail = 0-59 (high-severity defect requiring 1 rescue attempt). Choose recommendedRecovery='split-pass' if multiple characters merged/swapped garments or wrong count, 'simplify' if grasp/pose is mangled, or 'none' if pass.",
      "Write summaryAr, axes.*.noteAr, and issues.*.messageAr in crisp concise Arabic. Write retryBoostHint in short actionable English (max 180 chars) suggesting a simpler grasp/camera angle if needed.",
    ]
      .filter(Boolean)
      .join("\n");

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: [
        {
          type: "image" as const,
          data: panelLoaded.buffer.toString("base64"),
          mime_type: panelLoaded.mimeType,
        },
        ...comparisonImages.map((item) => ({
          type: "image" as const,
          data: item.ref.buffer.toString("base64"),
          mime_type: item.ref.mimeType,
        })),
        { type: "text" as const, text: inspectionText },
      ],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: auditSchema,
      },
      store: false,
    });

    const rawText = interaction.output_text?.trim() || "{}";
    const parsed = JSON.parse(rawText) as {
      verdict?: string;
      score?: number;
      summaryAr?: string;
      recommendedRecovery?: "none" | "simplify" | "split-pass" | "inpaint-detail";
      counts?: {
        personsCount?: number;
        armsPerPerson?: number;
        handsVisible?: number;
        propsCount?: number;
        leftRightMatch?: boolean;
        landmarksMatch?: boolean;
        bakedForeignTextOrBubble?: boolean;
      };
      axes?: Record<string, { score?: number; noteAr?: string }>;
      issues?: Array<{ category?: string; severity?: string; messageAr?: string }>;
      retryBoostHint?: string;
    };

    const allowedCats = new Set(["face", "outfit", "physics", "landmarks", "hands", "grasp", "identity", "target"]);
    const allowedSev = new Set(["high", "medium", "low"]);
    const cleanIssues = Array.isArray(parsed.issues)
      ? parsed.issues
          .filter((i) => i && typeof i.messageAr === "string" && i.messageAr.trim())
          .map((i) => ({
            category: (allowedCats.has(String(i.category)) ? i.category : "identity") as
              | "face"
              | "outfit"
              | "physics"
              | "landmarks"
              | "hands"
              | "grasp"
              | "identity"
              | "target",
            severity: (allowedSev.has(String(i.severity)) ? i.severity : "medium") as
              | "high"
              | "medium"
              | "low",
            messageAr: String(i.messageAr).trim(),
          }))
      : [];

    const clampScore = (v: unknown, fallback = 80) =>
      Math.max(0, Math.min(100, Math.round(Number(v) || fallback)));

    const makeAxis = (rawAxis: { score?: number; noteAr?: string } | undefined, fallbackNote: string) => {
      const s = clampScore(rawAxis?.score, 80);
      return {
        score: s,
        ok: s >= 70,
        noteAr: String(rawAxis?.noteAr || fallbackNote),
      };
    };

    const cleanAxes = {
      hands: makeAxis(parsed.axes?.hands, "متوازنة"),
      grasp: makeAxis(parsed.axes?.grasp, "تلامس واضح"),
      identity: makeAxis(parsed.axes?.identity, "مطابقة للهوية"),
      landmarks: makeAxis(parsed.axes?.landmarks, "متوافقة مع المكان"),
      target: makeAxis(parsed.axes?.target, "تخدم الحدث"),
    };

    const avgAxes = Math.round(
      (cleanAxes.hands.score +
        cleanAxes.grasp.score +
        cleanAxes.identity.score +
        cleanAxes.landmarks.score +
        cleanAxes.target.score) /
        5,
    );
    const score = clampScore(parsed.score, avgAxes);
    const hasHighIssue =
      cleanIssues.some((i) => i.severity === "high") ||
      Boolean(parsed.counts?.bakedForeignTextOrBubble);
    const incomingRetryCount = Math.max(0, Math.min(1, Number(params.retryCount) || 0));
    const gateDecision = evaluateGate3Decision(score, hasHighIssue, incomingRetryCount);
    const verdict = gateDecision.verdict;
    const status: "accepted" | "review" | "retried" =
      gateDecision.gateStatus === "accepted"
        ? "accepted"
        : gateDecision.gateStatus === "retried"
          ? "retried"
          : "review";

    const audit = {
      verdict,
      score,
      checkedAt: new Date().toISOString(),
      summaryAr:
        typeof parsed.summaryAr === "string" && parsed.summaryAr.trim()
          ? parsed.summaryAr.trim()
          : gateDecision.reasonAr,
      axes: cleanAxes,
      counts: parsed.counts
        ? {
            personsCount: Number(parsed.counts.personsCount ?? charRefsRaw.length) || 0,
            armsPerPerson: Number(parsed.counts.armsPerPerson ?? 2) || 2,
            handsVisible: Number(parsed.counts.handsVisible ?? 0) || 0,
            propsCount: Number(parsed.counts.propsCount ?? 0) || 0,
            leftRightMatch: parsed.counts.leftRightMatch !== false,
            landmarksMatch: parsed.counts.landmarksMatch !== false,
            bakedForeignTextOrBubble: Boolean(parsed.counts.bakedForeignTextOrBubble),
          }
        : undefined,
      issues: cleanIssues,
      retryBoostHint:
        typeof parsed.retryBoostHint === "string" ? parsed.retryBoostHint.trim().slice(0, 220) : "",
      retryCount: incomingRetryCount,
      status,
    };

    const projectId = typeof params.projectId === "string" ? params.projectId.trim() : "";
    const chapterId = typeof params.chapterId === "string" ? params.chapterId.trim() : "";
    const panelId = typeof params.panelId === "string" ? params.panelId.trim() : "";
    let persisted = false;
    let storeRevision: number | undefined;
    if (projectId && chapterId && panelId) {
      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters.find((c) => c.id === chapterId);
      const pan = ch?.panels.find((p) => p.id === panelId);
      if (proj && ch && pan) {
        pan.qualityAudit = audit;
        pan.retryBoostHint = audit.retryBoostHint;
        pan.gateStatus = gateDecision.gateStatus;
        pan.autoRetryCount = incomingRetryCount;
        proj.updatedAt = new Date().toISOString().slice(0, 10);
        const written = writeProjectsToStoreSync(projects);
        syncV2ProjectSafe(proj, "inspect-panel");
        persisted = true;
        storeRevision = written.revision;
      }
    }

    return {
      audit,
      gateDecision,
      recommendedRecovery: parsed.recommendedRecovery || "none",
      persisted,
      storeRevision,
    };
  }

  async function renderSplitPassPanelDirect(params: {
    projectId: string;
    chapterId: string;
    panelId: string;
  }): Promise<{ imageUrl: string; model: string; referenceCountUsed: number }> {
    const projects = readProjectsFromStoreSync();
    const proj = projects.find((p) => p.id === params.projectId);
    const ch = proj?.chapters.find((c) => c.id === params.chapterId);
    const pan = ch?.panels.find((p) => p.id === params.panelId);
    if (!proj || !ch || !pan) {
      throw new Error("المشروع أو الفصل أو اللوحة غير موجودة.");
    }

    const adapter = resolveImageAdapter(proj.selectedImageProviderId);
    const imageModel = proj.selectedImageModel || undefined;
    const chSizeSpec = resolveChapterSize(ch.standardSize);
    const anchor = (ch.sceneAnchors || []).find((a) => a.sceneIndex === pan.sceneIndex);
    const envObj = proj.environments.find((e) => e.id === pan.environmentId);

    let bgUrl = anchor?.backgroundUrl || envObj?.referenceUrl || "";
    if (!bgUrl) {
      const bgOut = await generateImageDirectForAutomation({
        adapter,
        modelOverride: imageModel,
        prompt: `Clean empty architectural background only, zero people, zero characters, ${envObj?.englishDesc || envObj?.name || pan.lighting}. ${proj.styleProfile.lineworkAndTone || "crisp anime manhwa cel shading"}.`,
        compactPrompt: `Empty architectural background only, zero people, ${envObj?.englishDesc || pan.lighting}, borderless`,
        negativePrompt: "people, person, character, crowd, text, speech bubbles, watermark",
        size: chSizeSpec.openaiSize,
        seed: (pan.seed || 420000) + 1,
        strictReferenceLock: false,
      });
      bgUrl = bgOut.imageUrl;
    }

    const bgLoaded = loadSafeReferenceImage(bgUrl, "environment", envObj?.name || "scene-bg", 0);
    if (!bgLoaded) {
      throw new Error("تعذّر تحميل خلفية المشهد لتركيب الطبقات.");
    }

    const panelChars = prioritizePanelCharacters(proj, pan, 3);
    const defaultSides: Array<"left" | "center" | "right"> =
      panelChars.length <= 1 ? ["center"] : panelChars.length === 2 ? ["right", "left"] : ["right", "left", "center"];

    const placements: Array<{ cutoutBuffer: Buffer; side: "left" | "center" | "right"; flipX?: boolean }> = [];
    let refCount = 1;

    for (let i = 0; i < panelChars.length; i++) {
      const chEntry = panelChars[i];
      const side = pan.screenSides?.[chEntry.id] || anchor?.characterSides?.[chEntry.id] || defaultSides[i] || "center";
      const entityType = inferEntityType(
        chEntry.canonicalName,
        chEntry.role,
        chEntry.entityType,
        chEntry.visualFixed.ageLook,
      );
      const charPrompt = [
        `Single isolated ${entityType} character "${chEntry.canonicalName}" centered on a solid flat pure #FFFFFF white studio background, full upper/three-quarter figure, clean sharp outer edges,`,
        chEntry.visualFixed.hair ? `hair: ${chEntry.visualFixed.hair},` : "",
        chEntry.visualFixed.faceAndEyes ? `face: ${chEntry.visualFixed.faceAndEyes},` : "",
        pan.poseDirective || pan.action ? `pose & expression matching: ${pan.poseDirective || pan.action.slice(0, 120)},` : "",
        `${proj.styleProfile.lineworkAndTone || "crisp anime manhwa cel shading"}, studio white background`,
      ]
        .filter(Boolean)
        .join(" ");

      const charOut = await generateImageDirectForAutomation({
        adapter,
        modelOverride: imageModel,
        promptMode: "precision",
        prompt: charPrompt,
        compactPrompt: charPrompt.slice(0, 750),
        negativePrompt: "multiple people, background scenery, complex background, text, speech bubbles, shadow cast on wall",
        size: "1024x1536",
        seed: (pan.seed || 420000) + 101 + i * 29,
        strictReferenceLock: Boolean(chEntry.portraitUrl),
        characterReferences: chEntry.portraitUrl
          ? [
              {
                name: chEntry.canonicalName,
                url: chEntry.portraitUrl,
                sheetLayout: chEntry.sheetLayout,
                entityType,
                screenSide: "center",
              },
            ]
          : [],
      });

      if (chEntry.portraitUrl) refCount++;
      const renderedLoaded = loadSafeReferenceImage(charOut.imageUrl, "character", chEntry.canonicalName, i);
      if (!renderedLoaded) continue;
      const cutout = await removeSolidBgToPngBuffer(renderedLoaded.buffer, 34);
      let finalCutout = cutout.png;
      try {
        const trimmed = await sharp(cutout.png).trim({ threshold: 10 }).png().toBuffer();
        if (trimmed.byteLength > 256) finalCutout = trimmed;
      } catch {
        // Keep untrimmed cutout
      }
      placements.push({
        cutoutBuffer: finalCutout,
        side,
        flipX: side === "left" && panelChars.length >= 2,
      });
    }

    const outW = chSizeSpec.openaiSize === "1536x1024" ? 1152 : chSizeSpec.openaiSize === "1024x1024" ? 1024 : 800;
    const outH = chSizeSpec.openaiSize === "1536x1024" ? 768 : chSizeSpec.openaiSize === "1024x1024" ? 1024 : 1200;

    const compositedBuf = await compositeMultiCharacterPanel({
      backgroundBuffer: bgLoaded.buffer,
      characters: placements,
      width: outW,
      height: outH,
    });
    const savedUrl = saveMediaBuffer(compositedBuf, "image/png");
    return {
      imageUrl: savedUrl,
      model: "split-pass-composite",
      referenceCountUsed: refCount,
    };
  }

  return {
    runPanelVisionQcDirect,
    renderSplitPassPanelDirect,
  };
}
