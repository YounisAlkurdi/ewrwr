import type { Express, Request, Response } from "express";
import fs from "fs";
import path from "path";
import type { QuotaLedgerState } from "../../src/lib/quotaFailover";

export interface ProviderHealthRoutesDeps {
  rootDir: string;
  geminiModel: string;
  isNonEmpty: (val: string | undefined) => boolean;
  getProviderList: () => Array<{
    id: string;
    kind: "text" | "image";
    label: string;
    configured: boolean;
    model: string;
    availableModels: string[];
    envVarsRequired: string[];
    commercialUseSummary: string;
    trainingPolicy: string;
    termsWarning: string;
    termsUrl: string;
  }>;
  refreshLiveOpenRouterQuota: () => Promise<boolean>;
  refreshLiveCloudflareNeurons: () => Promise<boolean>;
  getQuotaSnapshot: () => unknown;
  loadQuotaLedger: () => QuotaLedgerState;
  saveQuotaLedger: (ledger: QuotaLedgerState) => void;
  resolveProviderId: (requested: unknown) => string;
  runStructuredProvider: <T>(
    providerId: any,
    systemInstruction: string,
    userPrompt: string,
    schema: Record<string, unknown>,
    promptVersion: string,
    runId: string | undefined,
    thinkingLevel?: "low" | "medium" | "high",
    modelOverride?: string,
    validateData?: (data: T) => boolean,
  ) => Promise<{
    data: T;
    model: string;
    provider: string;
    durationMs: number;
    promptVersion: string;
    costDisplay: string;
    failoverUsed?: boolean;
    failoverFrom?: string;
    failoverReason?: string;
  }>;
  executeImagePreview: (reqBody: Record<string, unknown>, res: Response) => Promise<unknown>;
  sendProviderError: (res: Response, err: unknown) => unknown;
}

export function registerProviderHealthRoutes(app: Express, deps: ProviderHealthRoutesDeps) {
  const {
    rootDir,
    geminiModel,
    isNonEmpty,
    getProviderList,
    refreshLiveOpenRouterQuota,
    refreshLiveCloudflareNeurons,
    getQuotaSnapshot,
    loadQuotaLedger,
    saveQuotaLedger,
    resolveProviderId,
    runStructuredProvider,
    executeImagePreview,
    sendProviderError,
  } = deps;

  app.get("/api/health", (_req: Request, res: Response) => {
    const providers = getProviderList();
    res.json({
      ok: true,
      provider: "gemini-server",
      model: geminiModel,
      configured: isNonEmpty(process.env.GEMINI_API_KEY),
      configuredTextProviders: providers.filter((p) => p.kind === "text" && p.configured).length,
      configuredImageProviders: providers.filter((p) => p.kind === "image" && p.configured).length,
      persistence: "server-json",
    });
  });

  app.get("/api/providers", (_req: Request, res: Response) => {
    res.json({
      providers: getProviderList(),
      envTemplate: [
        "# default Gemini text/image provider",
        "GEMINI_API_KEY=",
        "# Free Daily Tier: Groq (Llama 3.3 / Qwen 3 / GPT-OSS)",
        "GROQ_API_KEY=",
        "# Free Tier: OpenRouter (:free models)",
        "OPENROUTER_API_KEY=",
        "# Free Daily Tier (10,000 Neurons/day, NO credit card): Cloudflare Text & Images",
        "CLOUDFLARE_ACCOUNT_ID=",
        "CLOUDFLARE_API_TOKEN=",
        "# Free Starter Tier: Pollinations AI (enter.pollinations.ai)",
        "POLLINATIONS_API_KEY=",
        "# OpenAI-compatible text provider (Together / Cerebras / vLLM)",
        "CUSTOM_TEXT_BASE_URL=",
        "CUSTOM_TEXT_API_KEY=",
        "CUSTOM_TEXT_MODEL=",
        "CUSTOM_TEXT_LABEL=",
        "# Anthropic Claude API",
        "ANTHROPIC_API_KEY=",
        "ANTHROPIC_MODEL=",
        "# Local Ollama server",
        "OLLAMA_BASE_URL=",
        "OLLAMA_MODEL=",
        "# ComfyUI (Modal $30/mo free serverless, Lightning AI free tier, or local GPU)",
        "COMFYUI_URL=",
        "# AUTOMATIC1111 WebUI (--api enabled)",
        "A1111_WEBUI_URL=",
        "# Custom OpenAI-compatible image provider",
        "CUSTOM_IMAGE_BASE_URL=",
        "CUSTOM_IMAGE_API_KEY=",
        "CUSTOM_IMAGE_MODEL=",
      ].join("\n"),
      note: "تُقرأ المفاتيح حصريًا من متغيرات بيئة الخادم (.env / Settings > Secrets) ولا تُعاد أبدًا إلى المتصفح.",
    });
  });

  app.get("/api/quotas", async (req: Request, res: Response) => {
    if (req.query.live === "1") {
      await Promise.all([refreshLiveOpenRouterQuota(), refreshLiveCloudflareNeurons()]);
    }
    res.json(getQuotaSnapshot());
  });

  app.post("/api/quotas/refresh", async (_req: Request, res: Response) => {
    const [openRouterRefreshed, cfRefreshed] = await Promise.all([
      refreshLiveOpenRouterQuota(),
      refreshLiveCloudflareNeurons(),
    ]);
    const refreshedLiveSources: string[] = [];
    if (openRouterRefreshed) refreshedLiveSources.push("openrouter-free");
    if (cfRefreshed) refreshedLiveSources.push("cloudflare-text", "cloudflare-ai");
    res.json({
      ...(getQuotaSnapshot() as Record<string, unknown>),
      refreshedLiveSources,
    });
  });

  app.get("/api/studio/check-assets", (_req: Request, res: Response) => {
    const dirs = [
      { prefix: "/src/assets", root: path.resolve(rootDir, "src/assets") },
      { prefix: "/public/assets", root: path.resolve(rootDir, "public/assets") },
    ];
    const existing: string[] = [];
    const walk = (dir: string, prefix: string, rel = "") => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, prefix, nextRel);
        } else {
          existing.push(`${prefix}/${nextRel}`);
        }
      }
    };
    for (const d of dirs) walk(d.root, d.prefix);
    res.json({ existing });
  });

  app.patch("/api/quotas/:providerId", (req: Request, res: Response) => {
    const providerId = String(req.params.providerId || "").trim();
    const ledger = loadQuotaLedger();
    if (!ledger.providers[providerId]) {
      return res.status(404).json({ error: "المزود غير موجود في سجل الحصص." });
    }
    const { dailyLimit, resetUsed, clearCustomLimit } = (req.body ?? {}) as {
      dailyLimit?: unknown;
      resetUsed?: unknown;
      clearCustomLimit?: unknown;
    };
    if (typeof dailyLimit === "number" && Number.isFinite(dailyLimit) && dailyLimit >= 1 && dailyLimit <= 100000) {
      ledger.providers[providerId].dailyLimit = Math.round(dailyLimit);
      ledger.providers[providerId].customLimitSet = true;
    }
    if (clearCustomLimit === true) {
      ledger.providers[providerId].customLimitSet = false;
    }
    if (resetUsed === true) {
      ledger.providers[providerId].usedToday = 0;
      ledger.providers[providerId].lastError = null;
      ledger.providers[providerId].cooldownUntil = null;
    }
    saveQuotaLedger(ledger);
    return res.json(getQuotaSnapshot());
  });

  app.post("/api/providers/test", async (req: Request, res: Response) => {
    try {
      const providerId = resolveProviderId(req.body?.providerId);
      const modelOverride = typeof req.body?.model === "string" ? req.body.model : undefined;
      const result = await runStructuredProvider<{ status: string }>(
        providerId,
        "أجب بكائن JSON واحد فقط يحتوي الحقل status بقيمة ok.",
        "اختبار اتصال سريع.",
        {
          type: "object",
          properties: { status: { type: "string" } },
          required: ["status"],
        },
        "ping-v1",
        undefined,
        "low",
        modelOverride,
      );
      res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        durationMs: result.durationMs,
      });
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/studio/compare-models", async (req: Request, res: Response) => {
    try {
      const { projectTitle, primaryProviderId, secondaryProviderId, primaryModel, secondaryModel, canonSample, characters } = req.body ?? {};
      const providers = getProviderList().filter((p) => p.kind === "text");
      const primaryId = resolveProviderId(primaryProviderId);
      const secondaryId = resolveProviderId(secondaryProviderId);

      const schema = {
        type: "object",
        properties: {
          verdict: { type: "string" },
          strengths: { type: "array", items: { type: "string" } },
          risks: { type: "array", items: { type: "string" } },
          checklist: { type: "array", items: { type: "string" } },
          sampleRewrite: { type: "string" },
        },
        required: ["verdict", "strengths", "risks", "checklist", "sampleRewrite"],
      };

      const sys = "أنت مشرف جودة انتقال نماذج السرد. راجع عينة المشروع وأعد صياغة مشهد قصير بأسلوب مانهوا عربي متوتر وحادّ محافظًا على أسماء الشخصيات والحقائق، مع تقييم الجاهزية والمخاطر.";
      const usr = JSON.stringify({ projectTitle, canonSample, characters }, null, 2);

      const primaryRes = await runStructuredProvider(
        primaryId,
        sys,
        usr,
        schema,
        "compare-v2.0",
        undefined,
        "low",
        typeof primaryModel === "string" ? primaryModel : undefined,
      );

      const secondaryMeta = providers.find((p) => p.id === secondaryId);
      let secondaryRes: unknown = null;
      if ((secondaryId !== primaryId || (secondaryModel && secondaryModel !== primaryModel)) && secondaryMeta?.configured) {
        secondaryRes = await runStructuredProvider(
          secondaryId,
          sys,
          usr,
          schema,
          "compare-v2.0",
          undefined,
          "low",
          typeof secondaryModel === "string" ? secondaryModel : undefined,
        );
      }

      res.json({
        mode: secondaryRes ? "dual-provider" : "single-provider",
        primary: primaryRes,
        secondary: secondaryRes,
      });
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post("/api/providers/image-preview", async (req: Request, res: Response) => {
    await executeImagePreview((req.body ?? {}) as Record<string, unknown>, res);
  });
}
