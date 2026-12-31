import type { Express, Request, Response } from "express";
import sharp from "sharp";
import { computeImageSha256, validateBridgeImage } from "../bridgeImageGuard";
import { buildGeminiBridgeExtensionZip } from "../chromeExtensionBuilder";
import type { GeminiBridgeService } from "../geminiBridgeService";
import { splitVerticalThreePanelStrip } from "../panelPostProcessor";

export interface BridgeImagePersistTarget {
  projectId: string;
  kind:
    | "series-cover"
    | "character-portrait"
    | "character-expressions"
    | "environment-ref"
    | "sub-landmark-ref"
    | "prop-hero"
    | "chapter-cover"
    | "panel-image";
  entityId: string;
  chapterId?: string;
}

export interface BridgeRouteDeps {
  app: Express;
  port: number;
  bridgeService: GeminiBridgeService;
  resolvePublicAppUrl: (req?: Request) => string;
  requireBridgeAuth: (req: Request) => boolean;
  saveCompressedMediaBuffer: (buffer: Buffer, mimeType: string) => Promise<string>;
  loadSafeReferenceImage: (
    url: string,
    kind: "style",
    label: string,
    idx: number,
  ) => { buffer: Buffer } | null;
  persistImageTargetToStore: (
    target: BridgeImagePersistTarget,
    imageUrl: string,
    modelUsed?: string,
    dimensions?: { width: number; height: number },
  ) => { persisted: boolean; revision?: number; updatedAt?: string };
  registerBridgeMediaEntrySync: (
    url: string,
    meta: { projectId: string; chapterId: string; panelId: string; label: string },
  ) => void;
  broadcastStoreRevision: (payload: { revision: number; updatedAt: string; reason?: string }) => void;
  readStoreRevisionSync: () => number;
}

/**
 * Modular Express registration for all `/api/bridge/*` routes used by the
 * Chrome Universal Web Bridge extension and the studio queue UI.
 */
export function registerBridgeRoutes(deps: BridgeRouteDeps): void {
  const {
    app,
    port,
    bridgeService,
    resolvePublicAppUrl,
    requireBridgeAuth,
    saveCompressedMediaBuffer,
    loadSafeReferenceImage,
    persistImageTargetToStore,
    registerBridgeMediaEntrySync,
    broadcastStoreRevision,
    readStoreRevisionSync,
  } = deps;

  function setBridgeCorsHeaders(req: Request, res: Response): void {
    const origin = String(req.headers.origin || "").trim();
    const allowed =
      origin.startsWith("chrome-extension://") ||
      origin === "https://gemini.google.com" ||
      origin === resolvePublicAppUrl(req);
    if (allowed && origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token, Authorization");
    }
  }

  app.options("/api/bridge/*", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    return res.status(204).end();
  });

  app.get("/api/bridge/status", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    const hasAuth = requireBridgeAuth(req);
    if (origin && origin !== resolvePublicAppUrl(req) && !hasAuth) {
      return res.status(401).json({ error: "رمز إقران الجسر غير صالح." });
    }
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    const summary = bridgeService.getStatusSummary(projectId);
    if (!hasAuth && summary.pairingToken) {
      const raw = summary.pairingToken;
      const masked = `${raw.slice(0, 10)}••••${raw.slice(-4)}`;
      return res.json({
        ...summary,
        pairingToken: masked,
        pairingTokenMasked: true,
      });
    }
    return res.json(summary);
  });

  app.post("/api/bridge/token", (req: Request, res: Response) => {
    const rotate = Boolean(req.body?.rotate);
    const pairingToken = rotate
      ? bridgeService.rotatePairingToken()
      : bridgeService.getPairingToken();
    return res.json({ pairingToken });
  });

  app.get("/api/bridge/extension.zip", async (req: Request, res: Response) => {
    try {
      const studioOrigin = resolvePublicAppUrl(req) || `http://localhost:${port}`;
      const zipBuffer = await buildGeminiBridgeExtensionZip({
        studioOrigin,
        pairingToken: bridgeService.getPairingToken(),
      });
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="sifr-universal-web-bridge.zip"');
      return res.send(zipBuffer);
    } catch (err) {
      console.error("Failed building extension zip:", err);
      return res.status(500).json({ error: "تعذر تجهيز حزمة إضافة Chrome." });
    }
  });

  app.post("/api/bridge/jobs", (req: Request, res: Response) => {
    const {
      projectId,
      chapterId,
      panelId,
      panelOrder,
      prompt,
      compactPrompt,
      negativePrompt,
      scriptSummary,
      aspectRatio,
      targetUrl,
      captureMode,
      autoDownloadPanelKit,
      stripPanelIds,
      stripCount,
      sceneIndex,
      resetSessionBeforeSend,
      references,
    } = req.body ?? {};
    if (!projectId || !chapterId || !panelId || !prompt) {
      return res.status(400).json({ error: "معرّفات اللوحة والبرومبت مطلوبة لإرسال المهمة للجسر." });
    }
    const job = bridgeService.enqueueJob({
      projectId: String(projectId),
      chapterId: String(chapterId),
      panelId: String(panelId),
      panelOrder: Number(panelOrder) || 1,
      prompt: String(prompt),
      compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
      negativePrompt: typeof negativePrompt === "string" ? negativePrompt : undefined,
      scriptSummary: typeof scriptSummary === "string" ? scriptSummary : undefined,
      aspectRatio: typeof aspectRatio === "string" ? aspectRatio : "2:3",
      targetUrl: typeof targetUrl === "string" ? targetUrl : undefined,
      captureMode:
        captureMode === "downloads-watch" || captureMode === "dom-image" || captureMode === "auto"
          ? captureMode
          : undefined,
      autoDownloadPanelKit:
        typeof autoDownloadPanelKit === "boolean" ? autoDownloadPanelKit : undefined,
      stripPanelIds: Array.isArray(stripPanelIds) ? stripPanelIds.map((x) => String(x)) : undefined,
      stripCount: stripCount === 2 ? 2 : stripCount === 3 ? 3 : undefined,
      sceneIndex:
        typeof sceneIndex === "number" && Number.isFinite(sceneIndex) ? sceneIndex : undefined,
      resetSessionBeforeSend: Boolean(resetSessionBeforeSend),
      references: Array.isArray(references) ? references : [],
    });
    return res.json({ ok: true, job, status: bridgeService.getStatusSummary(String(projectId)) });
  });

  app.get("/api/bridge/jobs/next", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    if (!requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const workerLabel = typeof req.query.worker === "string" ? req.query.worker : undefined;
    const result = bridgeService.claimNextJob(workerLabel);
    return res.json(result);
  });

  app.post("/api/bridge/jobs/:jobId/complete", async (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    if (!requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const jobId = String(req.params.jobId || "").trim();
    const job = bridgeService.getJobById(jobId);
    if (!job) {
      return res.status(404).json({ error: "مهمة الجسر غير موجودة." });
    }
    const rawDataUrl = typeof req.body?.imageDataUrl === "string" ? req.body.imageDataUrl.trim() : "";
    const rawHttpUrl = typeof req.body?.imageUrl === "string" ? req.body.imageUrl.trim() : "";
    let savedUrl = "";
    let rawImageBuffer: Buffer | null = null;

    const m = rawDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    let parsedMime = "image/png";
    if (m) {
      parsedMime = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
      const buf = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
      if (buf.byteLength === 0 || buf.byteLength > 15 * 1024 * 1024) {
        return res.status(400).json({ error: "حجم الصورة المستلمة غير صالح." });
      }
      rawImageBuffer = buf;
    } else if (rawHttpUrl.startsWith("/api/media/")) {
      savedUrl = rawHttpUrl;
      rawImageBuffer =
        loadSafeReferenceImage(savedUrl, "style", "bridge-validate-existing", 0)?.buffer || null;
    } else {
      return res.status(400).json({ error: "صيغة الصورة المستلمة غير صالحة." });
    }

    const stripIds = Array.isArray(job.stripPanelIds)
      ? job.stripPanelIds.slice(0, 3).filter(Boolean)
      : [];
    const isTestJob = job.panelId.startsWith("test-");
    let validatedSha256: string | undefined;
    let validatedDims: { width: number; height: number } | undefined;

    if (rawImageBuffer) {
      const candidateHash = computeImageSha256(rawImageBuffer);
      const duplicateJob = isTestJob
        ? undefined
        : bridgeService.findCompletedJobBySha256(job.projectId, candidateHash, jobId);
      const check = await validateBridgeImage({
        buffer: rawImageBuffer,
        expectedAspectRatio: job.aspectRatio,
        isStripJob: stripIds.length >= 2,
        skipDuplicateCheck: isTestJob,
        duplicateMatchPanelOrder: duplicateJob?.panelOrder ?? null,
      });
      if (!check.ok) {
        const rejection = bridgeService.rejectJobWithRetryOnce(
          jobId,
          check.code || "INVALID_IMAGE_BUFFER",
          check.message || "رُفضت الصورة لأنها لم تجتز الفحص.",
        );
        return res.status(422).json({
          ok: false,
          rejected: true,
          code: check.code,
          error: check.message,
          retried: rejection.retried,
          needsRetry: !rejection.retried,
          job: rejection.job,
        });
      }
      validatedSha256 = check.sha256;
      if (check.width && check.height) {
        validatedDims = { width: check.width, height: check.height };
      }
      if (!savedUrl) {
        savedUrl = await saveCompressedMediaBuffer(rawImageBuffer, parsedMime);
      }
    }

    if (stripIds.length >= 2) {
      try {
        const stripBuf =
          rawImageBuffer ||
          loadSafeReferenceImage(savedUrl, "style", "bridge-strip-master", 0)?.buffer ||
          null;
        if (!stripBuf) {
          throw new Error("تعذّر قراءة صورة الشريط الرئيسية للقصّ التلقائي.");
        }
        const sliced = await splitVerticalThreePanelStrip(stripBuf, stripIds.length as 2 | 3, 1440);
        const slicedUrls: string[] = [];
        for (let i = 0; i < stripIds.length && i < sliced.frames.length; i++) {
          const frameUrl = await saveCompressedMediaBuffer(sliced.frames[i], sliced.mimeType);
          slicedUrls.push(frameUrl);
          persistImageTargetToStore(
            {
              projectId: job.projectId,
              kind: "panel-image",
              chapterId: job.chapterId,
              entityId: stripIds[i],
            },
            frameUrl,
            `universal-web-bridge-strip-${stripIds.length}x`,
            sliced.dimensions[i],
          );
        }
        const completedStrip = bridgeService.completeJob(
          jobId,
          slicedUrls[0] || savedUrl,
          slicedUrls,
          sliced.dimensions,
          validatedDims,
          validatedSha256,
        );
        slicedUrls.forEach((sUrl, idx) => {
          registerBridgeMediaEntrySync(sUrl, {
            projectId: job.projectId,
            chapterId: job.chapterId,
            panelId: stripIds[idx] || job.panelId,
            label: `لوحة شريط ${idx + 1} (${job.panelOrder})`,
          });
        });
        return res.json({
          ok: true,
          job: completedStrip,
          imageUrl: slicedUrls[0] || savedUrl,
          slicedImageUrls: slicedUrls,
          slicedImageDimensions: sliced.dimensions,
          slicedPanelIds: stripIds,
          isStripJob: true,
          persisted: slicedUrls.length > 0,
        });
      } catch (sliceErr) {
        console.warn("Bridge strip auto-slice fallback to single image:", sliceErr);
      }
    }

    let singleDimensions: { width: number; height: number } | undefined = validatedDims;
    if (!singleDimensions) {
      try {
        const imgBuf =
          rawImageBuffer ||
          loadSafeReferenceImage(savedUrl, "style", "bridge-single-dim", 0)?.buffer ||
          null;
        if (imgBuf) {
          const meta = await sharp(imgBuf).metadata();
          if (meta.width && meta.height) {
            singleDimensions = { width: meta.width, height: meta.height };
          }
        }
      } catch (err) {
        console.warn(
          "[bridge-complete] Failed reading image dimensions:",
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    const completed = bridgeService.completeJob(
      jobId,
      savedUrl,
      undefined,
      undefined,
      singleDimensions,
      validatedSha256,
    );
    registerBridgeMediaEntrySync(savedUrl, {
      projectId: job.projectId,
      chapterId: job.chapterId,
      panelId: job.panelId,
      label: `لوحة ${job.panelOrder}`,
    });
    if (job.panelId.startsWith("test-")) {
      return res.json({
        ok: true,
        job: completed,
        imageUrl: savedUrl,
        persisted: false,
        isTestJob: true,
      });
    }
    const targetKind = job.panelId.startsWith("char-expr-")
      ? ("character-expressions" as const)
      : job.panelId.startsWith("char-")
        ? ("character-portrait" as const)
        : job.panelId.startsWith("env-")
          ? ("environment-ref" as const)
          : ("panel-image" as const);
    const entityId = job.panelId.startsWith("char-expr-")
      ? job.panelId.replace(/^char-expr-/, "")
      : job.panelId.startsWith("char-")
        ? job.panelId.replace(/^char-/, "")
        : job.panelId.startsWith("env-")
          ? job.panelId.replace(/^env-/, "")
          : job.panelId;

    const persisted = persistImageTargetToStore(
      {
        projectId: job.projectId,
        kind: targetKind,
        chapterId: job.chapterId,
        entityId,
      },
      savedUrl,
      "gemini-web-nano-banana-3",
      singleDimensions,
    );
    return res.json({
      ok: true,
      job: completed,
      imageUrl: savedUrl,
      persisted: persisted.persisted,
      revision: persisted.revision,
    });
  });

  app.post("/api/bridge/jobs/:jobId/quota-hit", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    if (!requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const jobId = String(req.params.jobId || "").trim();
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const host = typeof req.body?.host === "string" ? req.body.host : undefined;
    bridgeService.markQuotaHit(jobId === "none" ? undefined : jobId, reason, host);
    broadcastStoreRevision({
      revision: readStoreRevisionSync(),
      updatedAt: new Date().toISOString(),
      reason: "bridge-quota-hit",
    });
    return res.json({ ok: true, status: bridgeService.getStatusSummary() });
  });

  app.post("/api/bridge/resume", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const nextIdx =
      typeof req.body?.nextAuthUserIndex === "number" ? req.body.nextAuthUserIndex : undefined;
    bridgeService.resumeQueue(nextIdx);
    return res.json({ ok: true, ...bridgeService.getStatusSummary() });
  });

  app.post("/api/bridge/jobs/:jobId/fail", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    if (!requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const jobId = String(req.params.jobId || "").trim();
    const errorMsg =
      typeof req.body?.error === "string" && req.body.error.trim()
        ? req.body.error.trim()
        : "فشل تنفيذ المهمة داخل إضافة Chrome.";
    const softRetry = Boolean(req.body?.softRetry);
    const failed = bridgeService.failJob(jobId, errorMsg, softRetry);
    if (!failed) {
      return res.status(404).json({ error: "مهمة الجسر غير موجودة." });
    }
    return res.json({ ok: true, job: failed, status: bridgeService.getStatusSummary(failed.projectId) });
  });

  app.post("/api/bridge/retry-failed", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId : undefined;
    const retriedCount = bridgeService.retryFailedJobs(projectId);
    return res.json({ ok: true, retriedCount, ...bridgeService.getStatusSummary(projectId) });
  });

  app.post("/api/bridge/jobs/cancel", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const jobIds = Array.isArray(req.body?.jobIds)
      ? (req.body.jobIds as unknown[]).map((id) => String(id || "").trim()).filter(Boolean)
      : [];
    const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId : undefined;
    const cancelledCount = bridgeService.cancelJobsByIds(jobIds, reason);
    return res.json({ ok: true, cancelledCount, ...bridgeService.getStatusSummary(projectId) });
  });

  app.post("/api/bridge/clear", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId : undefined;
    const resetAll = req.body?.resetAll === true || req.body?.mode === "all";
    const clearedCount = resetAll ? bridgeService.resetAllJobs(projectId) : 0;
    if (!resetAll) {
      bridgeService.clearFinishedJobs();
    }
    return res.json({ ok: true, clearedCount, ...bridgeService.getStatusSummary(projectId) });
  });

  app.get("/api/bridge/selectors", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير صالح." });
    }
    return res.json({ ok: true, selectors: bridgeService.getSelectorsConfig() });
  });

  app.post("/api/bridge/selectors", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const selectors = bridgeService.updateSelectorsConfig(req.body || {});
    return res.json({ ok: true, selectors });
  });

  app.post("/api/bridge/selectors/reset", (req: Request, res: Response) => {
    setBridgeCorsHeaders(req, res);
    const origin = String(req.headers.origin || "").trim();
    if (origin && origin !== resolvePublicAppUrl(req) && !requireBridgeAuth(req)) {
      return res.status(401).json({ error: "رمز إقران الجسر غير مصرح له." });
    }
    const selectors = bridgeService.resetSelectorsConfig();
    return res.json({ ok: true, selectors });
  });
}
