import type { Express, Request, Response } from "express";
import {
  cancelAutomationJob,
  createAutomationJobRecord,
  executeAutomationJob,
  getAutomationJob,
  getTelegramStatusInfo,
  handleTelegramWebhookUpdate,
  listAutomationJobs,
  registerTelegramWebhook,
  timingSafeSecretMatch,
  type AutomationDeps,
  type DirectImageResult,
} from "../automationService";
import { inferEntityType } from "../../src/lib/bibleExtractor";
import { resolveImageAdapter } from "../../src/lib/chapterAutoBinder";
import {
  compilePanelPrompt,
  prioritizePanelCharacters,
  resolveChapterSize,
} from "../../src/lib/promptCompiler";
import {
  buildSceneAnchorsForChapter,
  classifyPanelLane,
  runNarrativeGateCheck,
} from "../../src/lib/smartAutomationRouter";
import type { StudioProject } from "../../src/types/studio";

export interface AutomationRouteDeps {
  app: Express;
  automationDeps: AutomationDeps;
  resolvePublicAppUrl: (req?: Request) => string;
  sendProviderError: (res: Response, err: unknown) => void;
  readProjectsFromStoreSync: () => StudioProject[];
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    expectedRevision?: number,
    deletedProjectIds?: string[],
    reason?: string,
  ) => { revision: number; updatedAt: string };
  syncV2ProjectSafe: (project: StudioProject, reason: string) => void;
  generateImageDirectForAutomation: (params: any) => Promise<DirectImageResult>;
  runPanelVisionQcDirect: (params: any) => Promise<unknown>;
  renderSplitPassPanelDirect: (params: {
    projectId: string;
    chapterId: string;
    panelId: string;
  }) => Promise<{ imageUrl: string; model: string; referenceCountUsed: number }>;
  isNonEmpty: (value: string | undefined) => boolean;
}

function verifyExternalAutomationAuth(req: Request, res: Response): boolean {
  const expected = (process.env.AUTOMATION_API_TOKEN || "").trim();
  if (!expected) {
    res.status(503).json({
      error: "لحماية نقطة الأتمتة الخارجية، أضف AUTOMATION_API_TOKEN أولًا في Settings > Secrets.",
      code: "MISSING_AUTOMATION_TOKEN",
    });
    return false;
  }
  const authHeader = String(req.headers.authorization || "").trim();
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const customHeader = String(req.headers["x-automation-token"] || "").trim();
  const supplied = bearer || customHeader;
  if (!timingSafeSecretMatch(supplied, expected)) {
    res.status(401).json({ error: "رمز الأتمتة غير صحيح أو مفقود." });
    return false;
  }
  return true;
}

export function registerAutomationRoutes(deps: AutomationRouteDeps): void {
  const {
    app,
    automationDeps,
    resolvePublicAppUrl,
    sendProviderError,
    readProjectsFromStoreSync,
    writeProjectsToStoreSync,
    syncV2ProjectSafe,
    generateImageDirectForAutomation,
    runPanelVisionQcDirect,
    renderSplitPassPanelDirect,
    isNonEmpty,
  } = deps;

  app.get("/api/automation/config", async (req: Request, res: Response) => {
    try {
      const baseUrl = resolvePublicAppUrl(req);
      const telegram = await getTelegramStatusInfo(baseUrl);
      res.json({
        automationTokenConfigured: Boolean((process.env.AUTOMATION_API_TOKEN || "").trim()),
        publicAppUrl: baseUrl,
        endpoints: {
          run: baseUrl ? `${baseUrl}/api/automation/run` : "/api/automation/run",
          jobs: baseUrl ? `${baseUrl}/api/automation/jobs` : "/api/automation/jobs",
          webhook: baseUrl ? `${baseUrl}/api/telegram/webhook` : "/api/telegram/webhook",
        },
        telegram,
      });
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.get("/api/studio/auto-jobs", (_req: Request, res: Response) => {
    res.json({ jobs: listAutomationJobs() });
  });

  app.get("/api/studio/auto-jobs/:jobId", (req: Request, res: Response) => {
    const job = getAutomationJob(String(req.params.jobId || ""));
    if (!job) return res.status(404).json({ error: "المهمة غير موجودة." });
    return res.json({ job });
  });

  app.post("/api/studio/auto-jobs/:jobId/cancel", (req: Request, res: Response) => {
    const job = cancelAutomationJob(String(req.params.jobId || ""));
    if (!job) return res.status(404).json({ error: "المهمة غير موجودة." });
    return res.json({ job });
  });

  app.post("/api/studio/panel-gate-action", async (req: Request, res: Response) => {
    try {
      const projectId = String(req.body?.projectId || "").trim();
      const chapterId = String(req.body?.chapterId || "").trim();
      const panelId = String(req.body?.panelId || "").trim();
      const action = String(req.body?.action || "").trim();

      const projects = readProjectsFromStoreSync();
      const proj = projects.find((p) => p.id === projectId);
      const ch = proj?.chapters.find((c) => c.id === chapterId);
      if (!proj || !ch) {
        return res.status(404).json({ error: "المشروع أو الفصل غير موجود." });
      }

      if (action === "check-gate") {
        const report = runNarrativeGateCheck(proj, ch);
        const anchors = buildSceneAnchorsForChapter(proj, ch);
        ch.narrativeGate = report;
        ch.sceneAnchors = anchors;
        ch.panels = ch.panels.map((p, idx) => {
          const lane = classifyPanelLane(p, ch, idx);
          return {
            ...p,
            renderLane: lane.lane,
            renderLaneReasonAr: lane.reasonAr,
          };
        });
        proj.updatedAt = new Date().toISOString().slice(0, 10);
        const written = writeProjectsToStoreSync(projects);
        syncV2ProjectSafe(proj, "panel-gate:check-gate");
        return res.json({ ok: true, report, anchors, storeRevision: written.revision });
      }

      if (action === "override-gate") {
        if (ch.narrativeGate) {
          ch.narrativeGate = {
            ...ch.narrativeGate,
            status: "override",
            summaryAr: "تم تجاوز بوابة السرد يدويًا بقرار المستخدم.",
          };
        }
        proj.updatedAt = new Date().toISOString().slice(0, 10);
        const written = writeProjectsToStoreSync(projects);
        syncV2ProjectSafe(proj, "panel-gate:override-gate");
        return res.json({ ok: true, report: ch.narrativeGate, storeRevision: written.revision });
      }

      if (action === "approve-panel" && panelId) {
        const pan = ch.panels.find((p) => p.id === panelId);
        if (!pan) return res.status(404).json({ error: "اللوحة غير موجودة." });
        pan.gateStatus = "accepted";
        pan.approvalStatus = "approved";
        if (pan.qualityAudit) {
          pan.qualityAudit = { ...pan.qualityAudit, status: "accepted", verdict: "pass" };
        }
        proj.updatedAt = new Date().toISOString().slice(0, 10);
        const written = writeProjectsToStoreSync(projects);
        syncV2ProjectSafe(proj, "panel-gate:approve-panel");
        return res.json({ ok: true, panel: pan, storeRevision: written.revision });
      }

      if (action === "retry-simple" && panelId) {
        const pan = ch.panels.find((p) => p.id === panelId);
        if (!pan) return res.status(404).json({ error: "اللوحة غير موجودة." });
        const retryPan = { ...pan, autoRetryCount: Math.max(1, (pan.autoRetryCount || 0) + 1) };
        const compiled = compilePanelPrompt(proj, retryPan, ch);
        const adapter = resolveImageAdapter(proj.selectedImageProviderId);
        const imageModel = proj.selectedImageModel || undefined;
        const chSizeSpec = resolveChapterSize(ch.standardSize);
        const anchor = (ch.sceneAnchors || []).find((a) => a.sceneIndex === pan.sceneIndex);
        const panelChars = prioritizePanelCharacters(proj, retryPan, 3);
        const charRefs = panelChars
          .filter((c) => Boolean(c.portraitUrl))
          .map((c) => ({
            name: c.canonicalName,
            url: c.portraitUrl || undefined,
            sheetLayout: c.sheetLayout,
            entityType: inferEntityType(c.canonicalName, c.role, c.entityType, c.visualFixed.ageLook),
            screenSide: pan.screenSides?.[c.id] || anchor?.characterSides?.[c.id],
          }));
        const envObj = proj.environments.find((e) => e.id === pan.environmentId);
        const envRef =
          charRefs.length < 4 && (anchor?.backgroundUrl || envObj?.referenceUrl)
            ? { name: envObj?.name || "المشهد", url: (anchor?.backgroundUrl || envObj?.referenceUrl)! }
            : null;

        const out = await generateImageDirectForAutomation({
          adapter,
          modelOverride: imageModel,
          promptMode: "precision",
          prompt: compiled.precisionPrompt || compiled.structuredText,
          compactPrompt: compiled.precisionPrompt || compiled.compactImagePrompt,
          negativePrompt: compiled.precisionNegative || compiled.negativePrompt,
          size: chSizeSpec.openaiSize,
          seed: (pan.seed || 420000) + 37,
          strictReferenceLock: proj.strictReferenceLock ?? true,
          characterReferences: charRefs,
          environmentReference: envRef,
          cameraAngle: pan.cameraAngle,
          shotType: pan.shotType,
        });

        pan.imageUrl = out.imageUrl;
        pan.modelUsed = out.model;
        pan.adapterUsed = out.adapterUsed;
        pan.referenceModeUsed = out.referenceModeUsed as typeof pan.referenceModeUsed;
        pan.referenceCountUsed = out.referenceCountUsed ?? 0;
        pan.identityLockKept = out.identityLockKept;
        pan.gateStatus = "retried";
        pan.recoveryStrategy = "simplified-retry";
        pan.autoRetryCount = retryPan.autoRetryCount;
        proj.updatedAt = new Date().toISOString().slice(0, 10);
        const written = writeProjectsToStoreSync(projects);
        syncV2ProjectSafe(proj, "panel-gate:retry-simple");

        if (isNonEmpty(process.env.GEMINI_API_KEY)) {
          try {
            await runPanelVisionQcDirect({
              panelImageUrl: out.imageUrl,
              characterReferences: charRefs,
              environmentReference: envRef,
              expectedOutfitSummary: pan.outfitNotes,
              actionText: pan.action,
              poseDirective: pan.poseDirective,
              handAndPropAction: pan.handAndPropAction,
              retryCount: 1,
              projectId,
              chapterId,
              panelId,
            });
          } catch {
            // Non-fatal if QC unavailable
          }
        }

        return res.json({ ok: true, panel: pan, storeRevision: written.revision });
      }

      if (action === "split-pass" && panelId) {
        const pan = ch.panels.find((p) => p.id === panelId);
        if (!pan) return res.status(404).json({ error: "اللوحة غير موجودة." });
        const splitRes = await renderSplitPassPanelDirect({ projectId, chapterId, panelId });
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
        const written = writeProjectsToStoreSync(projects);
        syncV2ProjectSafe(proj, "panel-gate:split-pass");

        if (isNonEmpty(process.env.GEMINI_API_KEY)) {
          try {
            const panelChars = prioritizePanelCharacters(proj, pan, 3);
            const anchor = (ch.sceneAnchors || []).find((a) => a.sceneIndex === pan.sceneIndex);
            const envObj = proj.environments.find((e) => e.id === pan.environmentId);
            await runPanelVisionQcDirect({
              panelImageUrl: splitRes.imageUrl,
              characterReferences: panelChars
                .filter((c) => Boolean(c.portraitUrl))
                .map((c) => ({
                  name: c.canonicalName,
                  url: c.portraitUrl || undefined,
                  sheetLayout: c.sheetLayout,
                })),
              environmentReference:
                anchor?.backgroundUrl || envObj?.referenceUrl
                  ? {
                      name: envObj?.name || "المشهد",
                      url: (anchor?.backgroundUrl || envObj?.referenceUrl)!,
                    }
                  : null,
              expectedOutfitSummary: pan.outfitNotes,
              actionText: pan.action,
              retryCount: 1,
              projectId,
              chapterId,
              panelId,
            });
          } catch {
            // Non-fatal
          }
        }

        return res.json({ ok: true, panel: pan, storeRevision: written.revision });
      }

      return res.status(400).json({ error: "إجراء بوابة غير مدعوم." });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "تعذر تنفيذ إجراء البوابة.",
      });
    }
  });

  app.post("/api/studio/auto-pipeline", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const opts = {
        projectId: typeof body.projectId === "string" ? body.projectId : undefined,
        chapterNumber: body.chapterNumber ? Number(body.chapterNumber) : undefined,
        chapterCount: body.chapterCount ? Number(body.chapterCount) : 1,
        batchMode: (
          body.batchMode === "append-next" ? "append-next" : "from-chapter"
        ) as "append-next" | "from-chapter",
        newChapterTitle: typeof body.newChapterTitle === "string" ? body.newChapterTitle : undefined,
        goalHint: typeof body.goalHint === "string" ? body.goalHint : undefined,
        targetPanelCount: body.targetPanelCount ? Number(body.targetPanelCount) : 13,
        includeAudit: body.includeAudit !== false,
        includeBibleExtract: body.includeBibleExtract !== false,
        includeImages: Boolean(body.includeImages),
        enableNarrativeGate: body.enableNarrativeGate !== false,
        enableDialogueReuse: body.enableDialogueReuse !== false,
        overrideNarrativeGate: Boolean(body.overrideNarrativeGate),
        source: "studio" as const,
      };
      const job = createAutomationJobRecord(automationDeps, opts);
      void executeAutomationJob(automationDeps, job, opts);
      return res.status(202).json({ job });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : "تعذر بدء الأتمتة." });
    }
  });

  // External Headless Automation API (Bearer token required)
  app.post("/api/automation/run", async (req: Request, res: Response) => {
    if (!verifyExternalAutomationAuth(req, res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const opts = {
        projectId: typeof body.projectId === "string" ? body.projectId : undefined,
        chapterNumber: body.chapterNumber ? Number(body.chapterNumber) : undefined,
        chapterCount: body.chapterCount ? Number(body.chapterCount) : 1,
        batchMode: (
          body.batchMode === "append-next" ? "append-next" : "from-chapter"
        ) as "append-next" | "from-chapter",
        newChapterTitle: typeof body.newChapterTitle === "string" ? body.newChapterTitle : undefined,
        goalHint: typeof body.goalHint === "string" ? body.goalHint : undefined,
        targetPanelCount: body.targetPanelCount ? Number(body.targetPanelCount) : 13,
        includeAudit: body.includeAudit !== false,
        includeBibleExtract: body.includeBibleExtract !== false,
        includeImages: Boolean(body.includeImages),
        source: "api" as const,
      };
      const job = createAutomationJobRecord(automationDeps, opts);
      if (body.sync === true || req.query.sync === "1") {
        const finished = await executeAutomationJob(automationDeps, job, opts);
        return res.json({ job: finished });
      }
      void executeAutomationJob(automationDeps, job, opts);
      return res.status(202).json({ job });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : "تعذر تشغيل الأتمتة." });
    }
  });

  app.get("/api/automation/jobs", (req: Request, res: Response) => {
    if (!verifyExternalAutomationAuth(req, res)) return;
    return res.json({ jobs: listAutomationJobs() });
  });

  app.get("/api/automation/jobs/:jobId", (req: Request, res: Response) => {
    if (!verifyExternalAutomationAuth(req, res)) return;
    const job = getAutomationJob(String(req.params.jobId || ""));
    if (!job) return res.status(404).json({ error: "المهمة غير موجودة." });
    return res.json({ job });
  });

  // Telegram Bot endpoints
  app.get("/api/telegram/bot-info", async (req: Request, res: Response) => {
    try {
      const info = await getTelegramStatusInfo(resolvePublicAppUrl(req));
      res.json(info);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/telegram/setup-webhook", async (req: Request, res: Response) => {
    try {
      const baseUrl = resolvePublicAppUrl(req);
      if (!baseUrl) {
        return res.status(400).json({ error: "تعذر تحديد رابط الخادم العلني (APP_URL)." });
      }
      const status = await registerTelegramWebhook(baseUrl);
      return res.json(status);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : "فشل تسجيل Webhook في Telegram.",
      });
    }
  });

  app.post("/api/telegram/webhook", (req: Request, res: Response) => {
    const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
    if (expectedSecret) {
      const supplied = String(req.headers["x-telegram-bot-api-secret-token"] || "").trim();
      if (!timingSafeSecretMatch(supplied, expectedSecret)) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }
    res.status(200).json({ ok: true });
    void handleTelegramWebhookUpdate(automationDeps, req.body ?? {}).catch((err) => {
      console.error("Telegram webhook dispatch error:", err);
    });
  });
}
