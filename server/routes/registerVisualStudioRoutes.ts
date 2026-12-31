import type { GoogleGenAI } from "@google/genai";
import type { Express, Request, Response } from "express";
import sharp from "sharp";
import { inferEntityType } from "../../src/lib/bibleExtractor";
import { resolveImageAdapter } from "../../src/lib/chapterAutoBinder";
import { buildThreePanelSequencePrompt, pickSequenceCandidatePanels } from "../../src/lib/panelStripPrompt";
import { selectPosesForContext } from "../../src/lib/poseLibrary";
import { sanitizePositivePromptToPureEnglish, toPureEnglishVisualText } from "../../src/lib/promptHygiene";
import type { StudioProject } from "../../src/types/studio";
import type { DirectImageResult } from "../automationService";
import { splitEnvironmentMultiAngleSheet } from "../envAngleSplitter";
import { crispUpscaleForWebtoon, splitVerticalThreePanelStrip, type WebtoonInkFinish } from "../panelPostProcessor";
import { applyMaskComposite, removeSolidBgToPngBuffer, splitPoseSheetIntoCutouts } from "../poseAndMaskService";
import type { VisionQcInspectParams } from "../services/visualQcAndSplitService";

export interface VisualStudioRoutesDeps {
  getAiClient: () => GoogleGenAI;
  readProjectsFromStoreSync: () => StudioProject[];
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    prevRevisionOverride?: number,
    deletedProjectIdsOverride?: string[],
    backupReason?: string,
  ) => { revision: number; updatedAt: string; backupFilename?: string | null };
  syncV2ProjectSafe: (proj: StudioProject, context: string) => boolean;
  loadSafeReferenceImage: (
    rawUrl: unknown,
    kind: "character" | "environment" | "style",
    label: string,
    index: number,
  ) => { buffer: Buffer; mimeType: string } | null;
  extractCharacterFaceCrop: (
    refImg: any,
    sheetLayout?: string,
    entityType?: "human" | "dragon" | "creature" | "spirit",
  ) => Promise<{ buffer: Buffer; mimeType: string } | null>;
  saveMediaBuffer: (buffer: Buffer, mimeType: string) => string;
  persistImageTargetToStore: (
    target: any,
    imageUrl: string,
    modelUsed?: string,
    dimensions?: { width: number; height: number },
  ) => { persisted: boolean; revision?: number; updatedAt?: string };
  persistEnvironmentAnglesToStore: (
    projectId: string,
    environmentId: string,
    angles: { establishing: string; reverse: string; depth: string; splitAt: string },
  ) => { persisted: boolean; revision?: number; updatedAt?: string };
  generateImageDirectForAutomation: (body: Record<string, unknown>) => Promise<DirectImageResult>;
  runPanelVisionQcDirect: (params: VisionQcInspectParams) => Promise<Record<string, unknown>>;
  renderSplitPassPanelDirect: (params: {
    projectId: string;
    chapterId: string;
    panelId: string;
  }) => Promise<{ imageUrl: string; model: string; referenceCountUsed: number }>;
  sendProviderError: (res: Response, err: unknown) => unknown;
}

function extractImageFromInteraction(interaction: {
  output_image?: { data?: string; mime_type?: string };
  steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; mime_type?: string }> }>;
}): { buffer: Buffer; mimeType: string } | null {
  let imgData = interaction.output_image?.data;
  let imgMime = interaction.output_image?.mime_type || "image/png";
  if (!imgData && Array.isArray(interaction.steps)) {
    for (const step of interaction.steps) {
      if (step.type === "model_output" && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block.type === "image" && block.data) {
            imgData = block.data;
            imgMime = block.mime_type || "image/png";
            break;
          }
        }
      }
      if (imgData) break;
    }
  }
  if (!imgData) return null;
  return { buffer: Buffer.from(imgData, "base64"), mimeType: imgMime };
}

export function registerVisualStudioRoutes(app: Express, deps: VisualStudioRoutesDeps) {
  const {
    getAiClient,
    readProjectsFromStoreSync,
    writeProjectsToStoreSync,
    syncV2ProjectSafe,
    loadSafeReferenceImage,
    extractCharacterFaceCrop,
    saveMediaBuffer,
    persistImageTargetToStore,
    persistEnvironmentAnglesToStore,
    generateImageDirectForAutomation,
    runPanelVisionQcDirect,
    renderSplitPassPanelDirect,
    sendProviderError,
  } = deps;

  const decodeImageDataUrlOrLocal = (raw: string): Buffer | null => {
    const s = (raw || "").trim();
    if (!s) return null;
    const dataMatch = s.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
    if (dataMatch) {
      return Buffer.from(dataMatch[1], "base64");
    }
    const loaded = loadSafeReferenceImage(s, "style", "input", 0);
    return loaded ? loaded.buffer : null;
  };

  app.post("/api/studio/remove-bg", async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.imageUrl || "").trim();
      const tolerance = Math.min(90, Math.max(12, Number(req.body?.tolerance) || 34));
      if (!rawUrl) {
        return res.status(400).json({ error: "رابط الصورة مطلوب لإزالة الخلفية." });
      }

      const loaded = loadSafeReferenceImage(rawUrl, "character", "cutout", 0);
      if (!loaded) {
        return res.status(400).json({ error: "تعذّر قراءة الصورة لإزالة الخلفية." });
      }

      const { data, info } = await sharp(loaded.buffer)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const w = info.width;
      const h = info.height;
      const buf = Buffer.from(data);

      const samplePixel = (x: number, y: number): [number, number, number] => {
        const i = (y * w + x) * 4;
        return [buf[i], buf[i + 1], buf[i + 2]];
      };
      const seeds: [number, number, number][] = [
        samplePixel(0, 0),
        samplePixel(w - 1, 0),
        samplePixel(0, h - 1),
        samplePixel(w - 1, h - 1),
      ];

      const distToBg = (idx: number): number => {
        const r = buf[idx];
        const g = buf[idx + 1];
        const b = buf[idx + 2];
        let best = 999;
        for (const [sr, sg, sb] of seeds) {
          const d = Math.sqrt((r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2);
          if (d < best) best = d;
        }
        return best;
      };

      const visited = new Uint8Array(w * h);
      const queue = new Int32Array(w * h);
      let head = 0;
      let tail = 0;

      const push = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= w || y >= h) return;
        const p = y * w + x;
        if (visited[p]) return;
        visited[p] = 1;
        const idx = p * 4;
        if (distToBg(idx) <= tolerance) {
          queue[tail++] = p;
        }
      };

      for (let x = 0; x < w; x++) {
        push(x, 0);
        push(x, h - 1);
      }
      for (let y = 0; y < h; y++) {
        push(0, y);
        push(w - 1, y);
      }

      let removedPixels = 0;
      while (head < tail) {
        const p = queue[head++];
        const idx = p * 4;
        buf[idx + 3] = 0;
        removedPixels++;
        const x = p % w;
        const y = (p - x) / w;
        push(x + 1, y);
        push(x - 1, y);
        push(x, y + 1);
        push(x, y - 1);
      }

      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const p = y * w + x;
          const idx = p * 4;
          if (buf[idx + 3] === 0) continue;
          const nearClear =
            buf[(p - 1) * 4 + 3] === 0 ||
            buf[(p + 1) * 4 + 3] === 0 ||
            buf[(p - w) * 4 + 3] === 0 ||
            buf[(p + w) * 4 + 3] === 0;
          if (nearClear) {
            const d = distToBg(idx);
            if (d < tolerance * 1.45) {
              const alphaScale = Math.max(0, Math.min(1, (d - tolerance * 0.65) / (tolerance * 0.8)));
              buf[idx + 3] = Math.round(buf[idx + 3] * alphaScale);
            }
          }
        }
      }

      const outPng = await sharp(buf, { raw: { width: w, height: h, channels: 4 } })
        .png({ compressionLevel: 9 })
        .toBuffer();

      const savedUrl = saveMediaBuffer(outPng, "image/png");
      const targetProjectId =
        typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
      const targetCharacterId =
        typeof req.body?.characterId === "string" ? req.body.characterId.trim() : "";
      const persisted =
        targetProjectId && targetCharacterId
          ? persistImageTargetToStore(
              {
                projectId: targetProjectId,
                kind: "character-portrait",
                entityId: targetCharacterId,
                preserveApproved: true,
              },
              savedUrl,
            )
          : { persisted: false };
      return res.json({
        imageUrl: savedUrl,
        removedPercent: Math.round((removedPixels / Math.max(1, w * h)) * 100),
        width: w,
        height: h,
        persisted: persisted.persisted,
        storeRevision: persisted.revision,
      });
    } catch (err) {
      return sendProviderError(res, err);
    }
  });

  app.post("/api/studio/inspect-panel", async (req: Request, res: Response) => {
    try {
      const result = await runPanelVisionQcDirect((req.body ?? {}) as VisionQcInspectParams);
      return res.json({
        ok: true,
        ...result,
      });
    } catch (err) {
      console.error("Panel visual QC inspection error:", err);
      const msg = err instanceof Error ? err.message : "تعذّر إتمام الفحص البصري للوحة حاليًا.";
      const code = msg.includes("مطلوبة") ? 400 : msg.includes("العثور") ? 404 : 502;
      return res.status(code).json({ ok: false, error: msg });
    }
  });

  app.post("/api/studio/panel-split-pass", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const chapterId = String(req.body?.chapterId || "").trim();
      const panelId = String(req.body?.panelId || "").trim();
      if (!projectId || !chapterId || !panelId) {
        return res.status(400).json({ error: "معرّفات المشروع والفصل واللوحة مطلوبة." });
      }
      const splitRes = await renderSplitPassPanelDirect({ projectId, chapterId, panelId });

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters.find((c) => c.id === chapterId);
      const pan = ch?.panels.find((p) => p.id === panelId);
      if (proj && ch && pan) {
        pan.imageUrl = splitRes.imageUrl;
        pan.modelUsed = splitRes.model;
        pan.adapterUsed = "split-pass-composite";
        pan.referenceModeUsed = "multimodal-ref";
        pan.referenceCountUsed = splitRes.referenceCountUsed;
        pan.identityLockKept = true;
        pan.gateStatus = "retried";
        pan.recoveryStrategy = "split-pass";
        pan.autoRetryCount = 1;
        proj.updatedAt = new Date().toISOString().slice(0, 10);
        writeProjectsToStoreSync(projects);
      }

      return res.json({ ok: true, ...splitRes });
    } catch (err) {
      console.error("Split-Pass panel error:", err);
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر تنفيذ التركيب الطبقي (Split-Pass) للوحة.",
      });
    }
  });

  app.post("/api/studio/generate-panel-strip", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const chapterId = String(req.body?.chapterId || "").trim();
      const startPanelId = typeof req.body?.startPanelId === "string" ? req.body.startPanelId.trim() : undefined;
      const requestedIds: string[] = Array.isArray(req.body?.panelIds)
        ? req.body.panelIds.map((v: unknown) => String(v || "").trim()).filter(Boolean)
        : [];
      const adapterOverride = typeof req.body?.adapterOverride === "string" ? req.body.adapterOverride.trim() : "";
      const modelOverride = typeof req.body?.modelOverride === "string" ? req.body.modelOverride.trim() : "";

      if (!projectId || !chapterId) {
        return res.status(400).json({ ok: false, error: "معرّف المشروع والفصل مطلوبان لتوليد شريط اللوحات." });
      }

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters.find((c) => c.id === chapterId);
      if (!proj || !ch) {
        return res.status(404).json({ ok: false, error: "المشروع أو الفصل غير موجود." });
      }

      const targetPanels =
        requestedIds.length >= 2
          ? requestedIds
              .map((id) => ch.panels.find((p) => p.id === id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p))
              .slice(0, 3)
          : pickSequenceCandidatePanels(ch, startPanelId, 3);

      if (targetPanels.length < 2) {
        return res.status(400).json({
          ok: false,
          error: "يجب توفر لوحتين أو 3 لوحات متتالية على الأقل في الفصل لاستخدام التوليد الشريطي.",
        });
      }

      const seqPrompt = buildThreePanelSequencePrompt(proj, ch, targetPanels);
      const activeAdapter = adapterOverride || resolveImageAdapter(proj.selectedImageProviderId);
      const resolvedModel = modelOverride || (activeAdapter === "gemini-image" ? undefined : proj.selectedImageModel || undefined);

      const leadCharRefs = seqPrompt.leadCharacterIds
        .map((cid) => proj.characters.find((c) => c.id === cid))
        .filter((c): c is NonNullable<typeof c> => Boolean(c && c.portraitUrl))
        .slice(0, 2)
        .map((c, idx) => ({
          name: c.canonicalName,
          url: c.portraitUrl as string,
          sheetLayout: c.sheetLayout,
          entityType: inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook),
          screenSide: idx === 0 ? "right" : "left",
        }));

      const envObj = proj.environments.find((e) => e.id === seqPrompt.environmentId);
      const envAngleUrl =
        envObj?.referenceAngles?.[seqPrompt.environmentAngle] || envObj?.referenceUrl || undefined;
      const anchorPanel = targetPanels[0];
      const subLandmarkObj =
        anchorPanel?.subLandmarkId && envObj?.subLandmarks
          ? envObj.subLandmarks.find((s) => s.id === anchorPanel.subLandmarkId && s.referenceUrl)
          : undefined;
      const propObj =
        anchorPanel?.activePropId && proj.propCards
          ? proj.propCards.find((pr) => pr.id === anchorPanel.activePropId && pr.heroImageUrl)
          : undefined;

      const stripOut = await generateImageDirectForAutomation({
        adapter: activeAdapter,
        modelOverride: resolvedModel,
        promptMode: "precision",
        prompt: seqPrompt.fullPrompt,
        compactPrompt: seqPrompt.compactPrompt,
        negativePrompt: seqPrompt.negativePrompt,
        size: "1024x1536",
        seed: (anchorPanel.seed || 420000) + 77,
        strictReferenceLock: leadCharRefs.length > 0 || Boolean(envAngleUrl),
        characterReferences: leadCharRefs,
        environmentReference: envAngleUrl
          ? {
              name: envObj?.name || "setting",
              url: envAngleUrl,
              sheetMode: envObj?.referenceAngles?.[seqPrompt.environmentAngle]
                ? "single-establishing"
                : envObj?.sheetMode,
              angle: seqPrompt.environmentAngle,
            }
          : undefined,
        subLandmarkReference: subLandmarkObj?.referenceUrl
          ? {
              name: subLandmarkObj.name,
              englishDesc: subLandmarkObj.englishDesc || subLandmarkObj.name,
              url: subLandmarkObj.referenceUrl,
            }
          : undefined,
        propReference: propObj?.heroImageUrl
          ? {
              name: propObj.name,
              englishDesc: propObj.canonicalDescEn || propObj.name,
              url: propObj.heroImageUrl,
            }
          : undefined,
      });

      const loadedStrip = loadSafeReferenceImage(stripOut.imageUrl, "style", "strip-master", 0);
      if (!loadedStrip) {
        throw new Error("تعذّر قراءة صورة الشريط الرئيسية للقص التلقائي.");
      }

      const sliced = await splitVerticalThreePanelStrip(loadedStrip.buffer, seqPrompt.panelCount, 1080);
      const nowIso = new Date().toISOString();
      const updatedPanels: Array<{
        id: string;
        orderIndex: number;
        imageUrl: string;
        imageUpdatedAt: string;
        width: number;
        height: number;
      }> = [];

      for (let i = 0; i < seqPrompt.panelCount && i < sliced.frames.length; i++) {
        const targetPan = targetPanels[i];
        const savedUrl = saveMediaBuffer(sliced.frames[i], sliced.mimeType);
        const dims = sliced.dimensions[i] || { width: 1440, height: 810 };

        const storePan = ch.panels.find((p) => p.id === targetPan.id);
        if (storePan) {
          storePan.imageUrl = savedUrl;
          storePan.imageUpdatedAt = nowIso;
          storePan.naturalWidth = dims.width;
          storePan.naturalHeight = dims.height;
          const ratio = dims.width / Math.max(1, dims.height);
          if (ratio >= 1.25 && (!storePan.panelFormat || storePan.panelFormat === "vertical" || storePan.panelFormat === "tall" || storePan.panelFormat === "splash")) {
            storePan.panelFormat = "wide";
          } else if (ratio >= 0.88 && ratio <= 1.15 && (!storePan.panelFormat || storePan.panelFormat === "vertical" || storePan.panelFormat === "tall" || storePan.panelFormat === "splash")) {
            storePan.panelFormat = "square";
          }
          storePan.modelUsed = stripOut.model;
          storePan.adapterUsed = `panel-strip-${seqPrompt.panelCount}x`;
          storePan.referenceModeUsed = (stripOut.referenceModeUsed || "multimodal-ref") as
            | "image-edit"
            | "ipadapter"
            | "multi-ref-edit"
            | "multimodal-ref"
            | "prompt-fallback"
            | "text-only";
          storePan.referenceCountUsed = stripOut.referenceCountUsed;
          storePan.identityLockKept = stripOut.identityLockKept;
        }
        updatedPanels.push({
          id: targetPan.id,
          orderIndex: targetPan.orderIndex,
          imageUrl: savedUrl,
          imageUpdatedAt: nowIso,
          width: dims.width,
          height: dims.height,
        });
      }

      proj.updatedAt = nowIso.slice(0, 10);
      writeProjectsToStoreSync(projects);

      return res.json({
        ok: true,
        strategy: sliced.strategy,
        gutterSafetyPassed: sliced.gutterSafetyPassed,
        cutRiskReason: sliced.cutRiskReason,
        panelCount: seqPrompt.panelCount,
        masterStripUrl: stripOut.imageUrl,
        modelUsed: stripOut.model,
        adapterUsed: activeAdapter,
        updatedPanels,
      });
    } catch (err) {
      console.error("generate-panel-strip error:", err);
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر توليد وتقطيع شريط اللوحات المتتالية.",
      });
    }
  });

  app.post("/api/studio/upscale-panel", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const chapterId = String(req.body?.chapterId || "").trim();
      const panelId = String(req.body?.panelId || "").trim();
      const targetWidth = Number(req.body?.targetWidth) || 800;
      const inkFinishRaw = String(req.body?.inkFinish || "native");
      const inkFinish: WebtoonInkFinish =
        inkFinishRaw === "naver-cool" || inkFinishRaw === "dramatic-ink" ? inkFinishRaw : "native";

      if (!projectId || !chapterId || !panelId) {
        return res.status(400).json({ ok: false, error: "معرّفات المشروع والفصل واللوحة مطلوبة." });
      }

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters.find((c) => c.id === chapterId);
      const pan = ch?.panels.find((p) => p.id === panelId);
      if (!proj || !ch || !pan || !pan.imageUrl) {
        return res.status(404).json({ ok: false, error: "تعذّر العثور على صورة اللوحة لرفع دقتها." });
      }

      const loaded = loadSafeReferenceImage(pan.imageUrl, "style", `upscale-${panelId}`, 0);
      if (!loaded) {
        return res.status(404).json({ ok: false, error: "تعذّر قراءة ملف صورة اللوحة على الخادم." });
      }

      const upscaled = await crispUpscaleForWebtoon(loaded.buffer, {
        targetWidth,
        inkFinish,
        format: "png",
      });
      const savedUrl = saveMediaBuffer(upscaled.buffer, upscaled.mimeType);
      const nowIso = new Date().toISOString();
      pan.imageUrl = savedUrl;
      pan.imageUpdatedAt = nowIso;
      proj.updatedAt = nowIso.slice(0, 10);
      writeProjectsToStoreSync(projects);

      return res.json({
        ok: true,
        imageUrl: savedUrl,
        imageUpdatedAt: nowIso,
        width: upscaled.width,
        height: upscaled.height,
      });
    } catch (err) {
      console.error("upscale-panel error:", err);
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر رفع دقة اللوحة.",
      });
    }
  });

  app.post("/api/studio/upscale-chapter-batch", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const chapterId = String(req.body?.chapterId || "").trim();
      const targetWidth = Number(req.body?.targetWidth) || 800;
      const persistOnPanels = req.body?.persistOnPanels === true;
      const inkFinishRaw = String(req.body?.inkFinish || "native");
      const inkFinish: WebtoonInkFinish =
        inkFinishRaw === "naver-cool" || inkFinishRaw === "dramatic-ink" ? inkFinishRaw : "native";

      if (!projectId || !chapterId) {
        return res.status(400).json({ ok: false, error: "معرّف المشروع والفصل مطلوبان." });
      }

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters.find((c) => c.id === chapterId);
      if (!proj || !ch) {
        return res.status(404).json({ ok: false, error: "المشروع أو الفصل غير موجود." });
      }

      const items: Array<{
        panelId: string;
        orderIndex: number;
        imageUrl: string;
        mimeType: string;
        width: number;
        height: number;
      }> = [];
      const nowIso = new Date().toISOString();

      for (const pan of [...ch.panels].sort((a, b) => a.orderIndex - b.orderIndex)) {
        if (!pan.imageUrl) continue;
        const loaded = loadSafeReferenceImage(pan.imageUrl, "style", `batch-up-${pan.id}`, 0);
        if (!loaded) continue;
        const upscaled = await crispUpscaleForWebtoon(loaded.buffer, {
          targetWidth,
          inkFinish,
          format: persistOnPanels ? "png" : "jpeg",
          quality: 93,
        });
        const savedUrl = saveMediaBuffer(upscaled.buffer, upscaled.mimeType);
        if (persistOnPanels) {
          pan.imageUrl = savedUrl;
          pan.imageUpdatedAt = nowIso;
        }
        items.push({
          panelId: pan.id,
          orderIndex: pan.orderIndex,
          imageUrl: savedUrl,
          mimeType: upscaled.mimeType,
          width: upscaled.width,
          height: upscaled.height,
        });
      }

      if (persistOnPanels && items.length > 0) {
        proj.updatedAt = nowIso.slice(0, 10);
        writeProjectsToStoreSync(projects);
      }

      return res.json({
        ok: true,
        count: items.length,
        targetWidth,
        inkFinish,
        persisted: persistOnPanels,
        items,
      });
    } catch (err) {
      console.error("upscale-chapter-batch error:", err);
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر معالجة رفع دقة لوحات الفصل.",
      });
    }
  });

  app.post("/api/studio/audit-bubbles-batch", async (req: Request, res: Response) => {
    try {
      const rawDataUrl =
        typeof req.body?.contactSheetDataUrl === "string" ? req.body.contactSheetDataUrl.trim() : "";
      const panelsMeta = Array.isArray(req.body?.panels) ? req.body.panels : [];
      const match = rawDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
      if (!match || panelsMeta.length === 0) {
        return res.status(400).json({ error: "ورقة التجميع وقائمة اللوحات مطلوبة لتدقيق الفقاعات." });
      }
      const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
      const base64Data = match[2].replace(/\s+/g, "");
      const cols = Number(req.body?.cols) || 3;
      const rows = Number(req.body?.rows) || 1;

      const ai = getAiClient();
      const schema = {
        type: "object",
        properties: {
          placements: {
            type: "array",
            items: {
              type: "object",
              properties: {
                panelId: { type: "string" },
                warning: { type: "string" },
                bubbles: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      xPercent: { type: "integer" },
                      yPercent: { type: "integer" },
                      widthPercent: { type: "integer" },
                      placementZone: {
                        type: "string",
                        enum: ["auto", "inside", "edge-top", "edge-bottom", "gutter"],
                      },
                      tail: {
                        type: "string",
                        enum: ["none", "left", "right", "center", "top-left", "top-right"],
                      },
                      tailTargetX: { type: "integer" },
                      tailTargetY: { type: "integer" },
                    },
                    required: ["id", "xPercent", "yPercent", "tail"],
                  },
                },
              },
              required: ["panelId", "bubbles"],
            },
          },
        },
        required: ["placements"],
      };

      const promptText = [
        `This is a single ${cols}x${rows} contact sheet containing numbered manhwa panels labeled #1, #2, etc. in yellow-bordered corner badges.`,
        "For EACH panel listed below, return panel-relative integer coordinates to place speech/narration bubbles in EMPTY quiet space WITHOUT covering any character's face, eyes, or head.",
        "Prefer Webtoon border-straddling placement (`placementZone`: 'edge-top' with yPercent between -10 and 4, or 'edge-bottom' with yPercent between 82 and 94) so the balloon straddles the panel frame edge while `tailTargetX`/`tailTargetY` (inside 18..82%) aims smoothly inside toward the speaking character's mouth/chin.",
        "Keep vertical reading order (first bubble higher than second) and avoid overlapping bubbles.",
        `Panels metadata:\n${JSON.stringify(panelsMeta, null, 2)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: [
          {
            type: "image" as const,
            data: base64Data,
            mime_type: mimeType,
          },
          {
            type: "text" as const,
            text: promptText,
          },
        ],
        generation_config: {
          thinking_level: "low",
        },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{"placements":[]}') as {
        placements?: unknown[];
      };
      return res.json({
        ok: true,
        model: "gemini-helium",
        callsUsed: 1,
        placements: Array.isArray(parsed.placements) ? parsed.placements : [],
      });
    } catch (err) {
      console.error("audit-bubbles-batch error:", err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : "تعذّر تدقيق الفقاعات الدُفعي.",
      });
    }
  });

  app.post("/api/studio/detect-surfaces", async (req: Request, res: Response) => {
    try {
      const panelImageUrl = typeof req.body?.panelImageUrl === "string" ? req.body.panelImageUrl.trim() : "";
      if (!panelImageUrl) {
        return res.status(400).json({ error: "رابط صورة اللوحة مطلوب لاكتشاف الأسطح." });
      }
      const loaded = loadSafeReferenceImage(panelImageUrl, "style", "panel", 0);
      if (!loaded) {
        return res.status(404).json({ error: "تعذّر قراءة صورة اللوحة على الخادم." });
      }

      const defaultClockTime = typeof req.body?.clockTime === "string" ? req.body.clockTime.trim() : "";
      const ai = getAiClient();
      const schema = {
        type: "object",
        properties: {
          surfaces: {
            type: "array",
            items: {
              type: "object",
              properties: {
                kind: { type: "string", enum: ["clock", "phone", "ticket", "screen", "document"] },
                labelAr: { type: "string" },
                ymin: { type: "integer" },
                xmin: { type: "integer" },
                ymax: { type: "integer" },
                xmax: { type: "integer" },
                confidence: { type: "number" },
                suggestedTime: { type: "string" },
                suggestedText: { type: "string" },
              },
              required: ["kind", "labelAr", "ymin", "xmin", "ymax", "xmax", "confidence"],
            },
          },
        },
        required: ["surfaces"],
      };

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: [
          {
            type: "image" as const,
            data: loaded.buffer.toString("base64"),
            mime_type: loaded.mimeType,
          },
          {
            type: "text" as const,
            text: "Locate all prominent readable surfaces in this manhwa panel where crisp vector overlays (clock hands, phone screen text, punched ticket stamp, digital display, or document lines) should be placed. Kinds: clock, phone, ticket, screen, document. Return tight normalized bounding boxes with integer coordinates 0-1000 (ymin, xmin, ymax, xmax). If none exist clearly, return an empty surfaces array.",
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{"surfaces":[]}') as {
        surfaces?: Array<{
          kind?: string;
          labelAr?: string;
          ymin?: number;
          xmin?: number;
          ymax?: number;
          xmax?: number;
          confidence?: number;
          suggestedTime?: string;
          suggestedText?: string;
        }>;
      };

      const allowedKinds = new Set(["clock", "phone", "ticket", "screen", "document"]);
      const surfaces = (Array.isArray(parsed.surfaces) ? parsed.surfaces : [])
        .filter((s) => s && allowedKinds.has(String(s.kind)))
        .slice(0, 6)
        .map((s, idx) => {
          const ymin = Math.max(0, Math.min(980, Math.round(Number(s.ymin) || 0)));
          const xmin = Math.max(0, Math.min(980, Math.round(Number(s.xmin) || 0)));
          const ymax = Math.max(ymin + 15, Math.min(1000, Math.round(Number(s.ymax) || ymin + 100)));
          const xmax = Math.max(xmin + 15, Math.min(1000, Math.round(Number(s.xmax) || xmin + 100)));
          const kind = s.kind as "clock" | "phone" | "ticket" | "screen" | "document";
          return {
            id: `surf-${Date.now()}-${idx}`,
            kind,
            label: String(s.labelAr || (kind === "clock" ? "ساعة" : kind === "phone" ? "شاشة هاتف" : kind === "ticket" ? "تذكرة" : "سطح نصي")),
            box2d: [ymin, xmin, ymax, xmax] as [number, number, number, number],
            confidence: Math.max(0, Math.min(1, Number(s.confidence) || 0.75)),
            overlayTime: kind === "clock" ? (defaultClockTime || String(s.suggestedTime || "23:54")) : undefined,
            overlayText: kind !== "clock" ? String(s.suggestedText || "").trim() : undefined,
            enabled: true,
          };
        });

      const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
      const chapterId = typeof req.body?.chapterId === "string" ? req.body.chapterId.trim() : "";
      const panelId = typeof req.body?.panelId === "string" ? req.body.panelId.trim() : "";
      let storeRevision: number | undefined;
      if (projectId && chapterId && panelId) {
        const projects = readProjectsFromStoreSync();
        const proj = projects.find((p) => p.id === projectId);
        const ch = proj?.chapters.find((c) => c.id === chapterId);
        const pan = ch?.panels.find((p) => p.id === panelId);
        if (proj && ch && pan) {
          pan.detectedSurfaces = surfaces;
          proj.updatedAt = new Date().toISOString().slice(0, 10);
          const written = writeProjectsToStoreSync(projects);
          storeRevision = written.revision;
        }
      }

      return res.json({ ok: true, surfaces, storeRevision });
    } catch (err) {
      console.error("detect-surfaces error:", err);
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر اكتشاف الأسطح داخل اللوحة.",
      });
    }
  });

  app.post("/api/studio/generate-pose-bank", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const characterId = String(req.body?.characterId || "").trim();
      const chapterId = typeof req.body?.chapterId === "string" ? req.body.chapterId.trim() : undefined;
      const propCardId = typeof req.body?.propCardId === "string" ? req.body.propCardId.trim() : undefined;
      const graspType = typeof req.body?.graspType === "string" ? req.body.graspType.trim() : "rest";
      const poseCount = Math.min(6, Math.max(4, Math.round(Number(req.body?.poseCount) || 4)));
      const category = typeof req.body?.category === "string" ? req.body.category.trim() : "auto";
      const sceneContextText = typeof req.body?.sceneContextText === "string" ? req.body.sceneContextText.trim() : "";
      const presetIds = Array.isArray(req.body?.presetIds)
        ? req.body.presetIds.map((x: unknown) => String(x || "").trim()).filter(Boolean)
        : undefined;
      const modelOverride = typeof req.body?.modelOverride === "string" ? req.body.modelOverride.trim() : "";
      const targetImageModel =
        modelOverride === "gemini-nano-banana-3" || modelOverride === "gemini-3-pro-image"
          ? modelOverride
          : "gemini-3.1-flash-lite-image";

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const char = proj?.characters.find((c) => c.id === characterId);
      if (!proj || !char) {
        return res.status(404).json({ error: "المشروع أو الشخصية غير موجودة." });
      }

      const propCard = propCardId ? (proj.propCards || []).find((pr) => pr.id === propCardId) : undefined;
      const chapterObj = chapterId ? proj.chapters.find((c) => c.id === chapterId) : undefined;
      const inferredChapterContext =
        sceneContextText ||
        [
          chapterObj?.plan?.objective,
          ...(chapterObj?.plan?.scenes || []).map((s) => `${s.title} ${s.conflict} ${s.locationName}`),
          ...(chapterObj?.panels || []).map((pan) => `${pan.action} ${pan.handAndPropAction || ""}`),
        ]
          .filter(Boolean)
          .join(" ");

      const chosenPresets = selectPosesForContext({
        category,
        contextText: inferredChapterContext,
        graspType: graspType as "pinch" | "palm-cradle" | "power-grip" | "flat-brace" | "paper-edge" | "rest",
        poseCount,
        propDescEn: propCard?.canonicalDescEn || propCard?.canonicalDescAr,
        presetIds,
      });
      const poseLabelsAr = chosenPresets.map((p) => p.labelAr);
      const posePromptsEn = chosenPresets.map((p, idx) =>
        idx === 4 && propCard
          ? `active upper-body action holding ${toPureEnglishVisualText(propCard.canonicalDescEn || propCard.canonicalDescAr, "story prop")} with ${graspType} grip`
          : p.actionCueEn,
      );

      const layoutRule =
        poseCount <= 4
          ? `SINGLE ROW of EXACTLY ${poseCount} well-separated full-body poses left-to-right with wide empty pure white (#FFFFFF) gutters between each figure.`
          : `TWO CLEAN ROWS (${Math.ceil(poseCount / 2)} poses top row, ${Math.floor(poseCount / 2)} poses bottom row) of well-separated full-body poses with wide empty pure white (#FFFFFF) gutters between every figure.`;

      const safeCharSubject = sanitizePositivePromptToPureEnglish(
        `${toPureEnglishVisualText(char.canonicalName, "Character")}, ${toPureEnglishVisualText(char.visualFixed.ageLook, "young adult")}, ${toPureEnglishVisualText(char.visualFixed.faceAndEyes, "sharp eyes")}, hair: ${toPureEnglishVisualText(char.visualFixed.hair, "neat dark hair")}, marks: ${toPureEnglishVisualText(char.visualFixed.marks, "")}`,
      );
      const safeStyleLine = toPureEnglishVisualText(
        proj.styleProfile.lineworkAndTone,
        "sharp tapered dark ink outline and 2-tone cel shading",
      ).slice(0, 180);
      const safePropEn = propCard
        ? toPureEnglishVisualText(propCard.canonicalDescEn || propCard.canonicalDescAr, "")
        : "";

      const promptText = sanitizePositivePromptToPureEnglish(
        [
          `CHARACTER POSE BANK SHEET ON FLAT PURE SOLID #FFFFFF WHITE BACKGROUND (NO SCENERY, NO GRID LINES, NO TEXT, NO BORDERS).`,
          layoutRule,
          `Subject: ${safeCharSubject}.`,
          `Poses left-to-right: ${posePromptsEn.map((p, i) => `(${i + 1}) ${p}`).join("; ")}.`,
          safePropEn ? `Prop consistency: ${safePropEn}.` : "",
          `Style: ${safeStyleLine}. Crisp clean tapered dark ink outline separating every silhouette cleanly from pure solid #FFFFFF background, 2-tone cel shading, full-body head to boots, zero overlapping limbs.`,
        ]
          .filter(Boolean)
          .join(" "),
      );

      const inputParts: Array<{ type: "image"; data: string; mime_type: string } | { type: "text"; text: string }> = [];
      if (char.portraitUrl) {
        const ref = loadSafeReferenceImage(char.portraitUrl, "character", char.canonicalName, 0);
        if (ref) {
          const face = await extractCharacterFaceCrop(ref, char.sheetLayout, char.entityType);
          if (face) {
            inputParts.push({ type: "image", data: face.buffer.toString("base64"), mime_type: face.mimeType });
          }
          inputParts.push({ type: "image", data: ref.buffer.toString("base64"), mime_type: ref.mimeType });
        }
      }
      inputParts.push({ type: "text", text: promptText });

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: targetImageModel,
        input: inputParts,
        response_format: {
          type: "image",
          aspect_ratio: poseCount <= 4 ? "16:9" : "3:2",
        },
        store: false,
      });

      const extracted = extractImageFromInteraction(interaction);
      if (!extracted) {
        return res.status(502).json({ error: "لم يُعد نموذج الصور لوحة الوضعيات المطلوبة." });
      }

      const sheetUrl = saveMediaBuffer(extracted.buffer, extracted.mimeType);
      const cutouts = await splitPoseSheetIntoCutouts(extracted.buffer, poseCount);
      const poses = cutouts.map((cut, idx) => ({
        id: `pose-${Date.now()}-${idx}`,
        label: poseLabelsAr[idx] || `وضعية ${idx + 1}`,
        posePresetId: chosenPresets[idx]?.id || `preset-${idx}`,
        actionCueEn: posePromptsEn[idx] || "dynamic stance",
        graspType: (chosenPresets[idx]?.graspType || graspType) as "pinch" | "palm-cradle" | "power-grip" | "flat-brace" | "paper-edge" | "rest",
        imageUrl: saveMediaBuffer(cut.png, "image/png"),
        status: "ready" as const,
        width: cut.width,
        height: cut.height,
      }));

      const asset = {
        id: `posebank-${Date.now()}`,
        characterId: char.id,
        chapterId,
        propCardId,
        graspType: graspType as "pinch" | "palm-cradle" | "power-grip" | "flat-brace" | "paper-edge" | "rest",
        sheetUrl,
        poses,
        createdAt: new Date().toISOString(),
      };

      proj.poseAssets = [asset, ...(proj.poseAssets || [])].slice(0, 24);
      proj.updatedAt = new Date().toISOString().slice(0, 10);
      const written = writeProjectsToStoreSync(projects);
      syncV2ProjectSafe(proj, "generate-pose-bank");

      return res.json({ ok: true, asset, storeRevision: written.revision });
    } catch (err) {
      console.error("generate-pose-bank error:", err);
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر توليد بنك الوضعيات.",
      });
    }
  });

  app.post("/api/studio/regenerate-pose", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const assetId = String(req.body?.assetId || "").trim();
      const poseId = String(req.body?.poseId || "").trim();
      const actionCueEn = String(req.body?.actionCueEn || "dynamic 3/4 character pose").trim();

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const asset = (proj?.poseAssets || []).find((a) => a.id === assetId);
      const pose = asset?.poses.find((p) => p.id === poseId);
      const char = proj?.characters.find((c) => c.id === asset?.characterId);
      if (!proj || !asset || !pose || !char) {
        return res.status(404).json({ error: "لم يُعثر على الوضعية المطلوبة لإعادة رسمها." });
      }
      const propCard = asset.propCardId
        ? (proj.propCards || []).find((pr) => pr.id === asset.propCardId)
        : undefined;

      const inputParts: Array<{ type: "image"; data: string; mime_type: string } | { type: "text"; text: string }> = [];
      if (char.portraitUrl) {
        const ref = loadSafeReferenceImage(char.portraitUrl, "character", char.canonicalName, 0);
        if (ref) {
          const face = await extractCharacterFaceCrop(ref, char.sheetLayout, char.entityType);
          if (face) inputParts.push({ type: "image", data: face.buffer.toString("base64"), mime_type: face.mimeType });
          inputParts.push({ type: "image", data: ref.buffer.toString("base64"), mime_type: ref.mimeType });
        }
      }
      const singlePoseSubject = sanitizePositivePromptToPureEnglish(
        `${toPureEnglishVisualText(char.canonicalName, "Character")}, ${toPureEnglishVisualText(char.visualFixed.faceAndEyes, "sharp eyes")}, hair: ${toPureEnglishVisualText(char.visualFixed.hair, "neat hair")}`,
      );
      const singlePoseCue = toPureEnglishVisualText(actionCueEn, "dynamic 3/4 character pose");
      const singlePropEn = propCard
        ? toPureEnglishVisualText(propCard.canonicalDescEn || propCard.canonicalDescAr, "")
        : "";
      inputParts.push({
        type: "text",
        text: sanitizePositivePromptToPureEnglish(
          `SINGLE FULL-BODY CHARACTER CUTOUT on flat pure solid #FFFFFF white background (zero scenery, zero text, zero borders). ${singlePoseSubject}. Pose: ${singlePoseCue}. ${singlePropEn ? `Holding prop: ${singlePropEn} (${pose.graspType || asset.graspType || "rest"} grip).` : ""} Crisp tapered ink contour, 2-tone cel shading, head to boots fully inside frame.`,
        ),
      });

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-3.1-flash-lite-image",
        input: inputParts,
        response_format: { type: "image", aspect_ratio: "2:3" },
        store: false,
      });
      const extracted = extractImageFromInteraction(interaction);
      if (!extracted) {
        return res.status(502).json({ error: "تعذّرت إعادة رسم هذه الوضعية." });
      }
      const cutout = await removeSolidBgToPngBuffer(extracted.buffer, 36);
      pose.imageUrl = saveMediaBuffer(cutout.png, "image/png");
      pose.status = "ready";
      pose.width = cutout.width;
      pose.height = cutout.height;
      pose.actionCueEn = actionCueEn;
      proj.updatedAt = new Date().toISOString().slice(0, 10);
      const written = writeProjectsToStoreSync(projects);

      return res.json({ ok: true, pose, asset, storeRevision: written.revision });
    } catch (err) {
      console.error("regenerate-pose error:", err);
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "فشلت إعادة رسم الوضعية.",
      });
    }
  });

  app.post("/api/studio/generate-vfx", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const name = String(req.body?.name || "تأثير بصري").trim();
      const promptEn = String(req.body?.promptEn || "anime rain streaks and atmospheric dust motes").trim();
      const allowedVfxCategories = new Set(["smoke", "rain", "sparks", "dust", "glow", "speedlines"]);
      const rawCat = String(req.body?.category || req.body?.kind || "dust");
      const category = (allowedVfxCategories.has(rawCat) ? rawCat : "dust") as
        | "smoke"
        | "rain"
        | "sparks"
        | "dust"
        | "glow"
        | "speedlines";
      const bgMode = req.body?.bgMode === "black" ? "black" : "white";

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) {
        return res.status(404).json({ error: "المشروع غير موجود." });
      }

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-3.1-flash-lite-image",
        input: `Isolated 2D anime VFX overlay element: ${promptEn}. Centered cleanly on a flat pure solid ${bgMode === "black" ? "#000000 black" : "#FFFFFF white"} background with generous empty margin, zero characters, zero scenery, zero text, sharp stylized cel-shaded ink strokes.`,
        response_format: { type: "image", aspect_ratio: "1:1" },
        store: false,
      });
      const extracted = extractImageFromInteraction(interaction);
      if (!extracted) {
        return res.status(502).json({ error: "لم يُعد نموذج الصور عنصر المؤثر المطلوب." });
      }

      const cutout = await removeSolidBgToPngBuffer(extracted.buffer, bgMode === "black" ? 28 : 34);
      const vfx = {
        id: `vfx-${Date.now()}`,
        name,
        category,
        imageUrl: saveMediaBuffer(cutout.png, "image/png"),
        createdAt: new Date().toISOString(),
      };
      proj.vfxLibrary = [vfx, ...(proj.vfxLibrary || [])].slice(0, 30);
      proj.updatedAt = new Date().toISOString().slice(0, 10);
      const written = writeProjectsToStoreSync(projects);

      return res.json({ ok: true, vfx, storeRevision: written.revision });
    } catch (err) {
      console.error("generate-vfx error:", err);
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "تعذّر توليد المؤثر البصري.",
      });
    }
  });

  app.post("/api/studio/inpaint-mask", async (req: Request, res: Response) => {
    try {
      const baseImageUrl = String(req.body?.baseImageUrl || "").trim();
      const maskDataUrl = String(req.body?.maskDataUrl || "").trim();
      const promptText = String(req.body?.prompt || "").trim();
      if (!baseImageUrl || !maskDataUrl || !promptText) {
        return res.status(400).json({ error: "الصورة الأساسية والماسك ووصف التعديل مطلوبة." });
      }

      const baseBuf = decodeImageDataUrlOrLocal(baseImageUrl);
      const maskBuf = decodeImageDataUrlOrLocal(maskDataUrl);
      if (!baseBuf || !maskBuf) {
        return res.status(400).json({ error: "تعذّرت قراءة الصورة أو الماسك." });
      }

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-3.1-flash-lite-image",
        input: [
          { type: "image", data: baseBuf.toString("base64"), mime_type: "image/png" },
          { type: "image", data: maskBuf.toString("base64"), mime_type: "image/png" },
          {
            type: "text",
            text: `Image #1 is the base manhwa panel. Image #2 is a binary edit mask where WHITE marks the ONLY region to edit and BLACK must remain untouched. Apply this localized edit inside the white mask region only, seamlessly matching surrounding lighting, perspective, and tapered ink linework: ${promptText}. Zero text, zero speech bubbles, zero watermarks.`,
          },
        ],
        response_format: { type: "image" },
        store: false,
      });

      const extracted = extractImageFromInteraction(interaction);
      if (!extracted) {
        return res.status(502).json({ error: "لم يُعد نموذج الصور نتيجة التعديل الموضعي." });
      }

      const composited = await applyMaskComposite(baseBuf, extracted.buffer, maskBuf);
      const savedUrl = saveMediaBuffer(composited, "image/png");

      return res.json({ ok: true, imageUrl: savedUrl });
    } catch (err) {
      console.error("inpaint-mask error:", err);
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "فشل التعديل الموضعي عبر الماسك.",
      });
    }
  });

  app.post("/api/studio/harmonize-composite", async (req: Request, res: Response) => {
    try {
      const compositeDataUrl = String(req.body?.compositeDataUrl || "").trim();
      const moodNote = String(req.body?.moodNote || "cohesive dramatic anime rim lighting and contact shadows").trim();
      const buf = decodeImageDataUrlOrLocal(compositeDataUrl);
      if (!buf) {
        return res.status(400).json({ error: "صورة الدمج المسطحة غير صالحة." });
      }

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-3.1-flash-lite-image",
        input: [
          { type: "image", data: buf.toString("base64"), mime_type: "image/png" },
          {
            type: "text",
            text: `Subtle lighting harmonization pass ONLY: keep EXACT character poses, faces, hair color, clothing colors, props, and background composition strictly identical. Add gentle matching rim light, ambient color bounce, and grounded contact shadows beneath feet/hands so foreground characters blend seamlessly into the scene (${moodNote}). Zero redesign, zero text, zero speech bubbles.`,
          },
        ],
        response_format: { type: "image" },
        store: false,
      });

      const extracted = extractImageFromInteraction(interaction);
      if (!extracted) {
        return res.status(502).json({ error: "تعذّر إتمام الدمج البصري الخفيف." });
      }
      const savedUrl = saveMediaBuffer(extracted.buffer, extracted.mimeType);
      return res.json({ ok: true, imageUrl: savedUrl });
    } catch (err) {
      console.error("harmonize-composite error:", err);
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "فشل الدمج البصري الخفيف.",
      });
    }
  });

  app.post("/api/environments/split-angles", async (req: Request, res: Response) => {
    try {
      const referenceUrl = typeof req.body?.referenceUrl === "string" ? req.body.referenceUrl.trim() : "";
      if (!referenceUrl) {
        return res.status(400).json({ error: "رابط الورقة المرجعية للموقع مطلوب للتقسيم." });
      }
      const loaded = loadSafeReferenceImage(referenceUrl, "environment", "ورقة الموقع", 0);
      if (!loaded) {
        return res.status(404).json({ error: "تعذّر العثور على صورة الورقة المرجعية محليًا على الخادم." });
      }
      const split = await splitEnvironmentMultiAngleSheet(loaded.buffer);
      const establishingUrl = saveMediaBuffer(split.establishing, "image/jpeg");
      const reverseUrl = saveMediaBuffer(split.reverse, "image/jpeg");
      const depthUrl = saveMediaBuffer(split.depth, "image/jpeg");
      const angles = {
        establishing: establishingUrl,
        reverse: reverseUrl,
        depth: depthUrl,
        splitAt: new Date().toISOString(),
      };
      const targetProjectId =
        typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
      const targetEnvId =
        typeof req.body?.environmentId === "string" ? req.body.environmentId.trim() : "";
      const persisted =
        targetProjectId && targetEnvId
          ? persistEnvironmentAnglesToStore(targetProjectId, targetEnvId, angles)
          : { persisted: false };
      return res.json({
        ok: true,
        strategy: split.strategy,
        angles,
        persisted: persisted.persisted,
        storeRevision: persisted.revision,
      });
    } catch (err) {
      console.error("Environment split-angles error:", err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : "تعذّر تقسيم الورقة المرجعية إلى 3 زوايا.",
      });
    }
  });
}
