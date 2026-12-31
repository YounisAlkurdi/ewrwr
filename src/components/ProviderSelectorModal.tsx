import { Check, Copy, Cpu, Download, ExternalLink, Image as ImageIcon, KeyRound, Loader2, Play, RefreshCw, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { resolveProviderCapabilities } from "../lib/providerCapabilities";
import type { ProviderQuotaEntry } from "../lib/quotaFailover";
import type { ProviderDescriptor, StudioProject } from "../types/studio";
import { StudioCostAndQualityPanel } from "./StudioCostAndQualityPanel";

interface BridgeStatusSummary {
  pairingToken: string;
  extensionConnected: boolean;
  lastExtensionHeartbeatAt: string | null;
  lastExtensionLabel: string | null;
  quotaPaused: boolean;
  quotaPausedAt: string | null;
  quotaReason: string | null;
  suggestedAuthUserIndex: number;
  counts: {
    pending: number;
    claimed: number;
    completed: number;
    failed: number;
  };
  lastError?: string | null;
  recentLogs?: Array<{
    at: string;
    level: "info" | "warn" | "error";
    message: string;
    jobId?: string;
  }>;
  selectors?: {
    version: number;
    updatedAt: string;
    source: "default" | "calibrated" | "remote";
    targetUrl?: string;
    captureMode?: "auto" | "downloads-watch" | "dom-image";
    autoDownloadPanelKit?: boolean;
    siteMacros?: Record<string, { targetUrl?: string; updatedAt: string }>;
  };
}

interface ProviderSelectorModalProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function ProviderSelectorModal({
  project,
  onUpdateProject,
  onClose,
  onNotify,
}: ProviderSelectorModalProps) {
  const [providers, setProviders] = useState<ProviderDescriptor[]>([]);
  const [modalTab, setModalTab] = useState<"providers" | "budget">("providers");
  const [quotas, setQuotas] = useState<Record<string, ProviderQuotaEntry>>({});
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatusSummary | null>(null);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [resumingBridge, setResumingBridge] = useState(false);
  const [retryingBridge, setRetryingBridge] = useState(false);
  const [resettingSelectors, setResettingSelectors] = useState(false);
  const [savingBridgeCfg, setSavingBridgeCfg] = useState(false);
  const [runningSmokeTest, setRunningSmokeTest] = useState(false);
  const [bridgeTargetUrl, setBridgeTargetUrl] = useState("https://gemini.google.com/image");
  const [bridgeCaptureMode, setBridgeCaptureMode] = useState<"auto" | "downloads-watch" | "dom-image">("auto");
  const [bridgeAutoKit, setBridgeAutoKit] = useState(false);
  const [bridgeFieldsInitialized, setBridgeFieldsInitialized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [customTextModelInput, setCustomTextModelInput] = useState(
    project.selectedTextModel || "gemini-helium",
  );
  const [customImageModelInput, setCustomImageModelInput] = useState(
    project.selectedImageModel || "gemini-3.1-flash-lite-image",
  );

  const selectedTextProviderId = project.selectedTextProviderId || "gemini-server";
  const selectedImageProviderId = project.selectedImageProviderId || "gemini-image";

  const fetchProviders = useCallback(async () => {
    setLoading(true);
    try {
      const [provRes, quotaRes, bridgeRes] = await Promise.all([
        fetch("/api/providers"),
        fetch("/api/quotas"),
        fetch(`/api/bridge/status?projectId=${encodeURIComponent(project.id)}`),
      ]);
      if (provRes.ok) {
        const json = await provRes.json();
        setProviders(Array.isArray(json.providers) ? json.providers : []);
      }
      if (quotaRes.ok) {
        const qJson = (await quotaRes.json()) as { entries?: ProviderQuotaEntry[] };
        if (Array.isArray(qJson.entries)) {
          const map: Record<string, ProviderQuotaEntry> = {};
          for (const entry of qJson.entries) map[entry.providerId] = entry;
          setQuotas(map);
        }
      }
      if (bridgeRes.ok) {
        const bJson = (await bridgeRes.json()) as BridgeStatusSummary;
        setBridgeStatus(bJson);
        if (!bridgeFieldsInitialized && bJson.selectors) {
          setBridgeTargetUrl(bJson.selectors.targetUrl || "https://gemini.google.com/image");
          setBridgeCaptureMode(bJson.selectors.captureMode || "auto");
          setBridgeAutoKit(Boolean(bJson.selectors.autoDownloadPanelKit));
          setBridgeFieldsInitialized(true);
        }
      }
    } catch {
      // ignore offline error
    } finally {
      setLoading(false);
    }
  }, [project.id, bridgeFieldsInitialized]);

  useEffect(() => {
    void fetchProviders();
    const timer = window.setInterval(() => {
      void fetch(`/api/bridge/status?projectId=${encodeURIComponent(project.id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((bJson) => {
          if (bJson) setBridgeStatus(bJson as BridgeStatusSummary);
        })
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [fetchProviders, project.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const textProviders = providers.filter((p) => p.kind === "text");
  const imageProviders = providers.filter((p) => p.kind === "image");
  const activeTextMeta = textProviders.find((p) => p.id === selectedTextProviderId);
  const activeImageMeta = imageProviders.find((p) => p.id === selectedImageProviderId);

  const handleSelectTextProvider = (p: ProviderDescriptor) => {
    const nextModel = p.availableModels?.[0] || p.model;
    setCustomTextModelInput(nextModel);
    onUpdateProject((prev) => ({
      ...prev,
      selectedTextProviderId: p.id,
      selectedTextModel: nextModel,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    onNotify(`تم تحديد مزود النص: ${p.label} (${nextModel}).`);
  };

  const handleSelectImageProvider = (providerId: string, defaultModel: string) => {
    setCustomImageModelInput(defaultModel);
    onUpdateProject((prev) => ({
      ...prev,
      selectedImageProviderId: providerId,
      selectedImageModel: defaultModel,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    onNotify(`تم تحديد مزود الرسم: ${providerId} (${defaultModel}).`);
  };

  const handleCopyPairingToken = async () => {
    let tok = bridgeStatus?.pairingToken;
    if (!tok) return;
    if (tok.includes("••••")) {
      try {
        const res = await fetch("/api/bridge/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rotate: false }),
        });
        if (res.ok) {
          const json = (await res.json()) as { pairingToken?: string };
          if (json.pairingToken) {
            tok = json.pairingToken;
            setBridgeStatus((prev) => (prev ? { ...prev, pairingToken: json.pairingToken! } : prev));
          }
        }
      } catch {
        // fall through
      }
    }
    try {
      await navigator.clipboard.writeText(tok);
      onNotify("تم نسخ رمز إقران الإضافة.");
    } catch {
      onNotify("انسخ الرمز يدويًا من الحقل.", true);
    }
  };

  const handleRotatePairingToken = async () => {
    setRotatingToken(true);
    try {
      const res = await fetch("/api/bridge/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rotate: true }),
      });
      if (res.ok) {
        const json = (await res.json()) as { pairingToken?: string };
        if (json.pairingToken) {
          setBridgeStatus((prev) => (prev ? { ...prev, pairingToken: json.pairingToken! } : prev));
          onNotify("تم توليد رمز إقران جديد — حمّل الإضافة أو حدّث الرمز داخلها.");
        }
      }
    } finally {
      setRotatingToken(false);
    }
  };

  const handleResumeBridgeQueue = async () => {
    setResumingBridge(true);
    try {
      const res = await fetch("/api/bridge/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const bJson = (await res.json()) as BridgeStatusSummary;
        setBridgeStatus(bJson);
        onNotify("تم استئناف طابور جسر المتصفح الشامل.");
      }
    } catch {
      onNotify("تعذّر استئناف طابور الجسر.", true);
    } finally {
      setResumingBridge(false);
    }
  };

  const handleRetryFailedBridgeJobs = async () => {
    setRetryingBridge(true);
    try {
      const res = await fetch("/api/bridge/retry-failed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, includeStaleClaimed: true }),
      });
      if (res.ok) {
        const json = (await res.json()) as BridgeStatusSummary & { retriedCount?: number };
        setBridgeStatus(json);
        onNotify(
          json.retriedCount && json.retriedCount > 0
            ? `أُعيدت ${json.retriedCount} مهمة فاشلة أو عالقة إلى الطابور.`
            : "لا توجد مهام فاشلة أو عالقة حالياً.",
        );
      } else {
        onNotify("تعذّر إعادة جدولة المهام.", true);
      }
    } catch {
      onNotify("تعذّر الاتصال بخدمة الجسر.", true);
    } finally {
      setRetryingBridge(false);
    }
  };

  const handleResetBridgeQueueAll = async () => {
    setRetryingBridge(true);
    try {
      const res = await fetch("/api/bridge/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, resetAll: true }),
      });
      if (res.ok) {
        const json = (await res.json()) as BridgeStatusSummary & { clearedCount?: number };
        setBridgeStatus(json);
        onNotify(
          json.clearedCount && json.clearedCount > 0
            ? `تم تصفير الطابور وإزالة ${json.clearedCount} مهمة.`
            : "الطابور مُصفّر وجاهز بالفعل.",
        );
      } else {
        onNotify("تعذّر تصفير الطابور.", true);
      }
    } catch {
      onNotify("تعذّر الاتصال بخدمة الجسر.", true);
    } finally {
      setRetryingBridge(false);
    }
  };

  const handleResetBridgeSelectors = async () => {
    setResettingSelectors(true);
    try {
      const res = await fetch("/api/bridge/selectors/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const json = (await res.json()) as { selectors?: BridgeStatusSummary["selectors"] };
        setBridgeStatus((prev) => (prev && json.selectors ? { ...prev, selectors: json.selectors } : prev));
        setBridgeTargetUrl(json.selectors?.targetUrl || "https://gemini.google.com/image");
        setBridgeCaptureMode(json.selectors?.captureMode || "auto");
        setBridgeAutoKit(Boolean(json.selectors?.autoDownloadPanelKit));
        onNotify("تمت استعادة المحددات الافتراضية لجسر المتصفح الشامل.");
      }
    } catch {
      onNotify("تعذّرت استعادة المحددات الافتراضية.", true);
    } finally {
      setResettingSelectors(false);
    }
  };

  const handleSaveBridgeConfig = async () => {
    setSavingBridgeCfg(true);
    try {
      const cleanUrl = bridgeTargetUrl.trim() || "https://gemini.google.com/image";
      const res = await fetch("/api/bridge/selectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUrl: cleanUrl,
          captureMode: bridgeCaptureMode,
          autoDownloadPanelKit: bridgeAutoKit,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { selectors?: BridgeStatusSummary["selectors"] };
        setBridgeStatus((prev) => (prev && json.selectors ? { ...prev, selectors: json.selectors } : prev));
        onNotify("تم حفظ إعدادات الموقع المستهدف ومراقب التنزيلات بنجاح.");
      } else {
        onNotify("تعذّر حفظ إعدادات الجسر.", true);
      }
    } catch {
      onNotify("تعذّر الاتصال بخادم الجسر.", true);
    } finally {
      setSavingBridgeCfg(false);
    }
  };

  const handleRunBridgeSmokeTest = async () => {
    setRunningSmokeTest(true);
    try {
      const cleanUrl = bridgeTargetUrl.trim() || "https://gemini.google.com/image";
      const res = await fetch("/api/bridge/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          chapterId: "ch-test",
          panelId: `test-${Date.now().toString(36)}`,
          panelOrder: 1,
          prompt:
            "Place the attached anime traveler character (short dark navy hair, dark teal jacket with gold trim) standing on a vibrant sunset rooftop overlooking a calm coastal city, crisp manhwa lineart, NO text, NO speech bubbles",
          aspectRatio: "2:3",
          targetUrl: cleanUrl,
          captureMode: bridgeCaptureMode,
          autoDownloadPanelKit: false,
          references: [
            {
              name: "بطل اختبار افتراضي",
              kind: "character",
              url: "/assets/bridge-test-ref.jpg",
            },
          ],
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        status?: BridgeStatusSummary;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok) {
        onNotify(json?.error || "تعذّر إرسال مهمة اختبار الجسر السريع.", true);
        return;
      }
      if (json.status) setBridgeStatus(json.status);
      onNotify("أُرسلت مهمة اختبار الجسر السريع (5 نقرات) — راقب الإضافة أو طابور الجسر.");
    } catch {
      onNotify("تعذّر الاتصال بخادم الجسر لإرسال الاختبار.", true);
    } finally {
      setRunningSmokeTest(false);
    }
  };

  const handleTest = async (providerId: string, model?: string) => {
    setTestingId(providerId);
    try {
      const res = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId, model }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "هذا المزود غير مهيأ على الخادم بعد.", true);
        return;
      }
      onNotify(`الاتصال ناجح: ${json.provider} / ${json.model} (${json.durationMs}ms)`);
    } catch {
      onNotify("تعذّر الاتصال بالخادم المحلي.", true);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="إعدادات المزودين والميزانية"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-sheet border border-line rounded-2xl shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-ink">
              إعدادات المزودين والميزانية
            </h2>
            <p className="text-xs text-muted mt-1 leading-relaxed">
              حدّد مزود الكتابة والرسم وجسر المتصفح، وتابع سقف الميزانية وجاهزية الفصول من مكان واحد.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchProviders()}
              className="p-2 text-muted hover:text-ink rounded-lg hover:bg-subtle cursor-pointer"
              title="تحديث حالة المزودات"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 text-muted hover:text-ink rounded-lg hover:bg-subtle cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-paper border border-line">
          <button
            type="button"
            onClick={() => setModalTab("providers")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              modalTab === "providers"
                ? "bg-sheet text-ink shadow-xs border border-line"
                : "text-muted hover:text-ink"
            }`}
          >
            المزودون والجسر
          </button>
          <button
            type="button"
            onClick={() => setModalTab("budget")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              modalTab === "budget"
                ? "bg-sheet text-ink shadow-xs border border-line"
                : "text-muted hover:text-ink"
            }`}
          >
            الميزانية وجودة الفصول
          </button>
        </div>

        {modalTab === "budget" ? (
          <StudioCostAndQualityPanel project={project} onNotify={onNotify} />
        ) : (
        <>
        {/* Automatic Failover Guarantee Banner */}
        <div className="px-3.5 py-2.5 rounded-lg bg-paper border border-line flex items-start gap-2 text-xs text-ink">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <span className="font-semibold">التحويل التلقائي مفعّل:</span>{" "}
            عند نفاد الحصة اليومية لأي مزود أو ظهور خطأ <span dir="ltr" className="font-mono">429</span>،
            يُحوَّل الطلب للمزود المهيأ التالي مع الحفاظ الكامل على مراجع الشخصيات والأزياء والمواقع والـ{" "}
            <span dir="ltr" className="font-mono">seed</span>.
          </p>
        </div>

        {/* TEXT PROVIDER + MODEL SELECTION */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Cpu className="w-4 h-4 text-accent" />
            <span>1. مزود النص والسيناريو وتخطيط اللوحات</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {textProviders.map((p) => {
              const active = selectedTextProviderId === p.id;
              return (
                <div
                  key={p.id}
                  onClick={() => handleSelectTextProvider(p)}
                  className={`p-3.5 rounded-xl border cursor-pointer transition-colors space-y-2 ${
                    active ? "border-accent bg-accent/5" : "border-line bg-paper hover:border-line-strong"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">{p.label}</span>
                    <span
                      className={`text-[11px] font-medium shrink-0 whitespace-nowrap ${
                        p.configured
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      {p.configured ? "جاهز" : "بانتظار مفتاح الخادم"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <p className="font-mono-tabular text-muted truncate min-w-0">
                      <span className="ml-1">الافتراضي:</span>
                      <span dir="ltr" className="inline-block">{p.model}</span>
                    </p>
                    {quotas[p.id] && (
                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums font-semibold shrink-0 ${
                          quotas[p.id].status === "exhausted"
                            ? "text-red-700 dark:text-red-400"
                            : quotas[p.id].status === "low" || quotas[p.id].status === "cooldown"
                              ? "text-amber-700 dark:text-amber-400"
                              : "text-emerald-700 dark:text-emerald-400"
                        }`}
                        title={quotas[p.id].realUnitNoteAr}
                      >
                        {quotas[p.id].source === "unlimited"
                          ? `بلا حد · ${quotas[p.id].usedToday} اليوم`
                          : quotas[p.id].liveBalanceText
                            ? quotas[p.id].liveBalanceText
                            : quotas[p.id].source === "live"
                              ? `${quotas[p.id].remaining}/${quotas[p.id].dailyLimit} حيّ`
                              : quotas[p.id].customLimitSet
                                ? `${quotas[p.id].remaining}/${quotas[p.id].dailyLimit}`
                                : `نُفّذ ${quotas[p.id].usedToday} اليوم`}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-accent font-medium flex items-center gap-1">
                      {active && <Check className="w-3.5 h-3.5" />}
                      <span>{active ? "مفعّل حاليًا" : "اضغط للاختيار"}</span>
                    </span>
                    <button
                      type="button"
                      disabled={!p.configured || testingId === p.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTest(p.id, active ? customTextModelInput : undefined);
                      }}
                      className="px-2.5 py-1 text-[11px] border border-line-strong rounded hover:bg-subtle text-ink disabled:opacity-40 cursor-pointer"
                    >
                      {testingId === p.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        "اختبار"
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-paper border border-line rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-ink">
                النموذج المحدد للمزود ({selectedTextProviderId}):
              </label>
              <span className="text-[11px] text-muted">
                اختر من النماذج المقترحة أو أدخل معرف النموذج المطلوب
              </span>
            </div>
            {activeTextMeta?.availableModels && activeTextMeta.availableModels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set(activeTextMeta.availableModels)).map((m) => {
                  const chosen = customTextModelInput === m;
                  return (
                    <button
                      key={`${selectedTextProviderId}-${m}`}
                      type="button"
                      onClick={() => {
                        setCustomTextModelInput(m);
                        onUpdateProject((prev) => ({
                          ...prev,
                          selectedTextModel: m,
                          updatedAt: new Date().toISOString().slice(0, 10),
                        }));
                        onNotify(`حُدّد النموذج: ${m}`);
                      }}
                      className={`px-2.5 py-1 text-[11px] font-mono-tabular rounded border cursor-pointer ${
                        chosen
                          ? "bg-accent text-white dark:text-slate-950 border-accent"
                          : "bg-sheet border-line-strong text-ink hover:bg-subtle"
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                dir="ltr"
                value={customTextModelInput}
                onChange={(e) => setCustomTextModelInput(e.target.value)}
                placeholder="اسم النموذج مثل gemini-helium أو gpt-4.1..."
                className="flex-1 px-3 py-1.5 text-xs font-mono-tabular bg-sheet border border-line rounded-md text-ink"
              />
              <button
                type="button"
                onClick={() => {
                  const val = customTextModelInput.trim();
                  if (!val) return;
                  onUpdateProject((prev) => ({
                    ...prev,
                    selectedTextModel: val,
                    updatedAt: new Date().toISOString().slice(0, 10),
                  }));
                  onNotify(`تم حفظ النموذج: ${val}`);
                }}
                className="px-3.5 py-1.5 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer"
              >
                اعتماد النموذج
              </button>
            </div>
            {activeTextMeta && (
              <div className="p-2.5 rounded-lg bg-sheet border border-line text-[11px] space-y-1">
                <p className="font-semibold text-ink">
                  حالة الترخيص: <span className="font-normal text-muted">{activeTextMeta.commercialUseSummary}</span>
                </p>
                <p className="text-muted">
                  المفاتيح المطلوبة في Settings &gt; Secrets:{" "}
                  <span dir="ltr" className="font-mono-tabular text-ink">{activeTextMeta.envVarsRequired.join(" · ")}</span>
                </p>
              </div>
            )}
          </div>
        </section>

        {/* IMAGE PROVIDER + CHECKPOINT SELECTION */}
        <section className="space-y-3 pt-2 border-t border-line">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ImageIcon className="w-4 h-4 text-accent" />
            <span>2. مزود رسم اللوحات ونموذج التوليد (Image Adapter)</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {imageProviders.map((p) => {
              const active = selectedImageProviderId === p.id;
              return (
                <div
                  key={p.id}
                  onClick={() => handleSelectImageProvider(p.id, p.availableModels?.[0] || p.model)}
                  className={`p-3.5 rounded-xl border cursor-pointer transition-colors space-y-1.5 ${
                    active ? "border-accent bg-accent/5" : "border-line bg-paper hover:border-line-strong"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">{p.label}</span>
                    <span
                      className={`text-[10px] font-medium shrink-0 whitespace-nowrap ${
                        p.configured
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      {p.configured ? "جاهز" : "معلّق"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <p dir="ltr" className="font-mono-tabular text-muted truncate min-w-0 text-right">{p.model}</p>
                    {quotas[p.id] && (
                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums font-semibold shrink-0 ${
                          quotas[p.id].status === "exhausted"
                            ? "text-red-700 dark:text-red-400"
                            : quotas[p.id].status === "low" || quotas[p.id].status === "cooldown"
                              ? "text-amber-700 dark:text-amber-400"
                              : "text-emerald-700 dark:text-emerald-400"
                        }`}
                        title={quotas[p.id].realUnitNoteAr}
                      >
                        {quotas[p.id].source === "unlimited"
                          ? `بلا حد · ${quotas[p.id].usedToday} اليوم`
                          : quotas[p.id].liveBalanceText
                            ? quotas[p.id].liveBalanceText
                            : quotas[p.id].source === "live"
                              ? `${quotas[p.id].remaining}/${quotas[p.id].dailyLimit} حيّ`
                              : quotas[p.id].customLimitSet
                                ? `${quotas[p.id].remaining}/${quotas[p.id].dailyLimit}`
                                : `نُفّذ ${quotas[p.id].usedToday} اليوم`}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-muted leading-snug">
                    {(() => {
                      const adapterKey = p.id === "custom-image" ? "openai-compatible" : p.id;
                      const caps = resolveProviderCapabilities(adapterKey, p.model);
                      const supportsRefs =
                        quotas[p.id]?.supportsImageRefs ??
                        (caps.maxImageRefs > 0);
                      if (!supportsRefs) {
                        return "نص فقط — بدون صور مرجعية (يُستبعد عند تفعيل قفل المراجع)";
                      }
                      const extras: string[] = [];
                      if (caps.supportsRegionalPrompter) extras.push("تقسيم المناطق BREAK");
                      if (caps.supportsControlNet) extras.push("ControlNet");
                      if (caps.supportsADetailer) extras.push("ADetailer");
                      if (caps.maxRefDimensionPx) extras.push(`مرجع ≤ ${caps.maxRefDimensionPx}px`);
                      return `يدعم ${caps.maxImageRefs} صور مرجعية${extras.length > 0 ? ` · ${extras.join(" · ")}` : ""}`;
                    })()}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-accent font-medium flex items-center gap-1">
                      {active && <Check className="w-3.5 h-3.5" />}
                      <span>{active ? "مفعّل حاليًا" : "اختيار للوحات"}</span>
                    </span>
                    <a
                      href={p.termsUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong rounded hover:bg-subtle text-ink"
                      title="فتح صفحة المزود الرسمية في تبويب جديد"
                    >
                      <span>رابط الموقع</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  </div>
                </div>
              );
            })}

            {/* Universal Web Bridge Card (5-Click Macro + Downloads Watcher) */}
            <div
              onClick={() => handleSelectImageProvider("gemini-web-bridge", "universal-web-bridge")}
              className={`p-3.5 rounded-xl border cursor-pointer transition-colors space-y-1.5 ${
                selectedImageProviderId === "gemini-web-bridge"
                  ? "border-accent bg-accent/5"
                  : "border-line bg-paper hover:border-line-strong"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">
                  جسر المتصفح الشامل (أي موقع AI · 5 نقرات)
                </span>
                <span
                  className={`text-[10px] font-medium shrink-0 whitespace-nowrap ${
                    bridgeStatus?.quotaPaused
                      ? "text-amber-700 dark:text-amber-400"
                      : bridgeStatus?.extensionConnected
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-muted"
                  }`}
                >
                  {bridgeStatus?.quotaPaused
                    ? "متوقف: نفدت حصة الحساب"
                    : bridgeStatus?.extensionConnected
                      ? "متصل بإضافة Chrome"
                      : "بانتظار ربط الإضافة"}
                </span>
              </div>
              <p dir="ltr" className="text-[11px] font-mono-tabular text-muted text-right">
                Gemini · Whisk · Grok · Any URL · Downloads Watcher
              </p>
              <p className="text-[10px] text-muted leading-snug">
                يعبئ البرومبت والمراجع في أي موقع AI تحدده عبر ماكرو 5 نقرات (... ثم Download) ويلتقط الصورة المنزّلة تلقائياً إلى لوحة المشروع.
              </p>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-accent font-medium flex items-center gap-1">
                  {selectedImageProviderId === "gemini-web-bridge" && <Check className="w-3.5 h-3.5" />}
                  <span>
                    {selectedImageProviderId === "gemini-web-bridge" ? "مفعّل حاليًا" : "اختيار للوحات"}
                  </span>
                </span>
                <span className="text-[10px] font-mono tabular-nums text-muted">
                  طابور: {bridgeStatus?.counts?.pending ?? 0} انتظار · {bridgeStatus?.counts?.completed ?? 0} مكتمل
                </span>
              </div>
            </div>

            <div
              onClick={() => handleSelectImageProvider("manual-studio", "استيراد وتنسيق يدوي")}
              className={`p-3.5 rounded-xl border cursor-pointer transition-colors space-y-1.5 ${
                selectedImageProviderId === "manual-studio"
                  ? "border-accent bg-accent/5"
                  : "border-line bg-paper hover:border-line-strong"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">استيراد / رسم يدوي</span>
                <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                  متاح دائمًا
                </span>
              </div>
              <p className="text-[11px] text-muted">رفع لوحاتك أو نسخ أوامر ComfyUI JSON</p>
              <span className="text-[11px] text-accent font-medium flex items-center gap-1 pt-1">
                {selectedImageProviderId === "manual-studio" && <Check className="w-3.5 h-3.5" />}
                <span>{selectedImageProviderId === "manual-studio" ? "مفعّل حاليًا" : "اختيار"}</span>
              </span>
            </div>
          </div>

          {/* Dedicated Universal Web Chrome Extension Setup & Macro Panel */}
          <div className="bg-paper border border-line rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-ink">
                  إضافة Chrome — جسر المتصفح الشامل v2.3.0 Turbo (تعافي تلقائي + جلب خلفي بلا CORS)
                </h3>
                <p className="text-[11px] text-muted mt-0.5">
                  تعمل على أي موقع توليد صور: تفتح الرابط المحدد، تنفّذ النقرات الخمس (بما فيها زر ... ثم Download)، تجلب الصور بالخلفية لتجاوز CORS، تحمي من ربط تنزيلات قديمة، وتضم زر تصفير وإيقاف الطابور.
                </p>
              </div>
              <a
                href="/api/bridge/extension.zip"
                download="sifr-universal-web-bridge.zip"
                onClick={() => onNotify("بدأ تنزيل حزمة جسر المتصفح الشامل v2.3.0 Turbo (مضبوطة برمز إقرانك الحالي).")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تنزيل الإضافة v2.3 Turbo (ZIP)</span>
              </a>
            </div>

            <div className="p-3 rounded-lg bg-sheet border border-line space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-muted">
                    رابط الموقع المستهدف الافتراضي (URL)
                  </label>
                  <input
                    type="url"
                    dir="ltr"
                    value={bridgeTargetUrl}
                    onChange={(e) => setBridgeTargetUrl(e.target.value)}
                    placeholder="https://gemini.google.com/image"
                    className="w-full px-2.5 py-1.5 text-[11px] font-mono bg-paper border border-line rounded text-ink focus:outline-none focus:border-accent"
                  />
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {[
                      { label: "Gemini Image", url: "https://gemini.google.com/image" },
                      { label: "Google Whisk", url: "https://labs.google/fx/tools/whisk" },
                      { label: "Google Flow", url: "https://labs.google/fx/tools/flow" },
                      { label: "Grok Imagine", url: "https://grok.com/imagine" },
                    ].map((preset) => (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() => setBridgeTargetUrl(preset.url)}
                        className="px-2 py-0.5 text-[10px] border border-line rounded bg-paper hover:bg-subtle text-ink cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-muted">
                    وضع التقاط النتيجة
                  </label>
                  <select
                    value={bridgeCaptureMode}
                    onChange={(e) =>
                      setBridgeCaptureMode(e.target.value as "auto" | "downloads-watch" | "dom-image")
                    }
                    className="w-full px-2.5 py-1.5 text-[11px] bg-paper border border-line rounded text-ink focus:outline-none focus:border-accent"
                  >
                    <option value="auto">تلقائي (مراقب التنزيلات + الصفحة)</option>
                    <option value="downloads-watch">مراقب التنزيلات فقط (زر Download)</option>
                    <option value="dom-image">التقاط الصورة من الصفحة مباشرة (DOM)</option>
                  </select>
                  <label className="flex items-center gap-2 pt-1 text-[11px] text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bridgeAutoKit}
                      onChange={(e) => setBridgeAutoKit(e.target.checked)}
                      className="w-3.5 h-3.5 accent-accent cursor-pointer"
                    />
                    <span>تنزيل مجلد مراجع اللوحة والسكربت تلقائياً (<span dir="ltr" className="font-mono text-[10px]">Downloads/Sifr-Panels/</span>)</span>
                  </label>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
                <span className="text-[10px] text-muted">
                  مواقع معايرة:{" "}
                  {bridgeStatus?.selectors?.siteMacros &&
                  Object.keys(bridgeStatus.selectors.siteMacros).length > 0 ? (
                    <span dir="ltr" className="font-mono text-ink">
                      {Object.keys(bridgeStatus.selectors.siteMacros).join(", ")}
                    </span>
                  ) : (
                    <span>افتراضي (اضغط «معايرة الموقع المفتوح» داخل الإضافة لتسجيل أي موقع جديد)</span>
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={runningSmokeTest}
                    onClick={() => void handleRunBridgeSmokeTest()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong rounded bg-paper hover:bg-subtle text-ink disabled:opacity-50 cursor-pointer"
                    title="إرسال مهمة فحص سريعة للإضافة (5 نقرات) بدون تعديل أي فصل"
                  >
                    {runningSmokeTest ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3 text-accent" />
                    )}
                    <span>اختبار سريع (5 نقرات)</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingBridgeCfg}
                    onClick={() => void handleSaveBridgeConfig()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-accent text-white dark:text-slate-950 rounded hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                  >
                    {savingBridgeCfg && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>حفظ إعدادات الجسر</span>
                  </button>
                </div>
              </div>
            </div>

            {bridgeStatus?.quotaPaused && (
              <div className="p-3 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-400/60 text-xs space-y-2">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  توقّف الطابور مؤقتًا لانتهاء الحصة: {bridgeStatus.quotaReason || "بلغ الحساب الحد المسموح"}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`https://gemini.google.com/app?authuser=${bridgeStatus.suggestedAuthUserIndex}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-500/60 bg-sheet text-ink font-medium hover:bg-subtle"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>افتح جمناي بحساب جوجل التالي (#{bridgeStatus.suggestedAuthUserIndex})</span>
                  </a>
                  <button
                    type="button"
                    disabled={resumingBridge}
                    onClick={() => void handleResumeBridgeQueue()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    {resumingBridge ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    <span>استئناف الطابور بعد التبديل</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 text-[11px] text-muted shrink-0">
                <KeyRound className="w-3.5 h-3.5" />
                <span>رمز الإقران (Pairing Token):</span>
              </div>
              <input
                type="text"
                readOnly
                dir="ltr"
                value={bridgeStatus?.pairingToken || "جارٍ التحميل..."}
                className="flex-1 min-w-[200px] px-2.5 py-1 text-[11px] font-mono bg-sheet border border-line rounded text-ink"
              />
              <button
                type="button"
                onClick={() => void handleCopyPairingToken()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border border-line-strong rounded hover:bg-subtle text-ink cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>نسخ</span>
              </button>
              <button
                type="button"
                disabled={rotatingToken}
                onClick={() => void handleRotatePairingToken()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border border-line-strong rounded hover:bg-subtle text-ink disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${rotatingToken ? "animate-spin" : ""}`} />
                <span>تدوير الرمز</span>
              </button>
            </div>

            <ol className="list-decimal list-inside text-[11px] text-muted space-y-1 leading-relaxed">
              <li>نزّل ملف <span dir="ltr" className="font-mono text-ink">sifr-universal-web-bridge.zip</span> وفك ضغطه في مجلد على جهازك.</li>
              <li>افتح <span dir="ltr" className="font-mono text-ink">chrome://extensions</span> ← فعّل وضع المطوّر ← اختر <strong>Load unpacked</strong> واختر المجلد.</li>
              <li>لالتقاط الملفات المنزّلة تلقائياً من جهازك، افتح <strong>Details</strong> للإضافة وفعّل <strong>Allow access to file URLs</strong>.</li>
              <li>افتح أي موقع توليد صور (Gemini / Whisk / Flow / Grok...) واضغط <strong>«معايرة الموقع المفتوح (5 نقرات)»</strong> لتحديد: (1) زر الرفع (+) ← (2) مربع البرومبت ← (3) زر الإرسال ← (4) زر القائمة (...) لفتح خيار التنزيل ← (5) زر التنزيل Download.</li>
            </ol>

            {bridgeStatus?.selectors && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line text-[11px]">
                <span className="text-muted">
                  ملف الماكرو والمحددات:{" "}
                  <strong className="text-ink font-mono">v{bridgeStatus.selectors.version}</strong>{" "}
                  ·{" "}
                  {bridgeStatus.selectors.source === "calibrated"
                    ? "معايرة يدوية محفوظة على الخادم"
                    : bridgeStatus.selectors.source === "remote"
                      ? "تحديث عن بُعد"
                      : "افتراضية ذكية"}
                </span>
                {bridgeStatus.selectors.source !== "default" && (
                  <button
                    type="button"
                    disabled={resettingSelectors}
                    onClick={() => void handleResetBridgeSelectors()}
                    className="px-2 py-0.5 border border-line-strong rounded hover:bg-subtle text-ink disabled:opacity-40 cursor-pointer"
                  >
                    استعادة الافتراضي
                  </button>
                )}
              </div>
            )}

            {(bridgeStatus?.lastError ||
              (bridgeStatus?.counts?.failed ?? 0) > 0 ||
              (bridgeStatus?.counts?.claimed ?? 0) > 0 ||
              (bridgeStatus?.recentLogs && bridgeStatus.recentLogs.length > 0)) && (
              <div className="pt-2.5 border-t border-line space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-semibold text-ink">تشخيص وسجل الجسر الحي</span>
                    {bridgeStatus?.lastExtensionHeartbeatAt && (
                      <span className="text-muted font-mono tabular-nums">
                        آخر نبضة: {new Date(bridgeStatus.lastExtensionHeartbeatAt).toLocaleTimeString("ar")}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={retryingBridge}
                      onClick={() => void handleRetryFailedBridgeJobs()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong rounded hover:bg-subtle text-ink disabled:opacity-40 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${retryingBridge ? "animate-spin" : ""}`} />
                      <span>إعادة محاولة الفاشلة / العالقة</span>
                    </button>
                    <button
                      type="button"
                      disabled={retryingBridge}
                      onClick={() => void handleResetBridgeQueueAll()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-red-400/60 text-red-700 dark:text-red-300 rounded hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40 cursor-pointer"
                    >
                      <span>تصفير الطابور</span>
                    </button>
                  </div>
                </div>

                {bridgeStatus?.lastError && (
                  <p className="text-[11px] text-red-700 dark:text-red-300 bg-red-50/70 dark:bg-red-950/30 border border-red-300/70 dark:border-red-900 rounded-md px-2.5 py-1.5">
                    آخر خطأ: {bridgeStatus.lastError}
                  </p>
                )}

                {bridgeStatus?.recentLogs && bridgeStatus.recentLogs.length > 0 && (
                  <ul className="max-h-28 overflow-y-auto space-y-1 bg-sheet border border-line rounded-md p-2 text-[10px]">
                    {bridgeStatus.recentLogs.slice(0, 8).map((entry, idx) => (
                      <li
                        key={`${entry.at}-${idx}`}
                        className={`flex items-start justify-between gap-2 ${
                          entry.level === "error"
                            ? "text-red-700 dark:text-red-300"
                            : entry.level === "warn"
                              ? "text-amber-700 dark:text-amber-300"
                              : "text-muted"
                        }`}
                      >
                        <span className="leading-snug">{entry.message}</span>
                        <span className="font-mono tabular-nums shrink-0 opacity-75">
                          {new Date(entry.at).toLocaleTimeString("ar")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="bg-paper border border-line rounded-xl p-4 space-y-2.5">
            <label className="block text-xs font-semibold text-ink">
              نموذج الرسم / Checkpoint ({selectedImageProviderId}):
            </label>
            {activeImageMeta?.availableModels && activeImageMeta.availableModels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set(activeImageMeta.availableModels)).map((m) => {
                  const chosen = customImageModelInput === m;
                  return (
                    <button
                      key={`${selectedImageProviderId}-${m}`}
                      type="button"
                      onClick={() => {
                        setCustomImageModelInput(m);
                        onUpdateProject((prev) => ({
                          ...prev,
                          selectedImageModel: m,
                          updatedAt: new Date().toISOString().slice(0, 10),
                        }));
                        onNotify(`حُدّد نموذج الرسم: ${m}`);
                      }}
                      className={`px-2.5 py-1 text-[11px] font-mono-tabular rounded border cursor-pointer ${
                        chosen
                          ? "bg-accent text-white dark:text-slate-950 border-accent"
                          : "bg-sheet border-line-strong text-ink hover:bg-subtle"
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                dir="ltr"
                value={customImageModelInput}
                onChange={(e) => setCustomImageModelInput(e.target.value)}
                placeholder="اسم الـ Checkpoint أو Image Model..."
                className="flex-1 px-3 py-1.5 text-xs font-mono-tabular bg-sheet border border-line rounded-md text-ink"
              />
              <button
                type="button"
                onClick={() => {
                  const val = customImageModelInput.trim();
                  if (!val) return;
                  onUpdateProject((prev) => ({
                    ...prev,
                    selectedImageModel: val,
                    updatedAt: new Date().toISOString().slice(0, 10),
                  }));
                  onNotify(`تم حفظ نموذج الرسم: ${val}`);
                }}
                className="px-3.5 py-1.5 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer"
              >
                اعتماد
              </button>
            </div>
            {activeImageMeta && (
              <div className="p-2.5 rounded-lg bg-sheet border border-line text-[11px] space-y-1.5">
                <p className="font-semibold text-ink">
                  تنبيه الاستخدام التجاري: <span className="font-normal text-muted">{activeImageMeta.commercialUseSummary}</span>
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-muted">
                    المتغيرات المطلوبة في Settings &gt; Secrets:{" "}
                    <span dir="ltr" className="font-mono-tabular text-ink">{activeImageMeta.envVarsRequired.join(" · ")}</span>
                  </p>
                  <a
                    href={activeImageMeta.termsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    <span>صفحة المزود الرسمية</span>
                    <span aria-hidden="true">↗</span>
                  </a>
                </div>
                <p className="text-amber-700 dark:text-amber-400">
                  {activeImageMeta.termsWarning}
                </p>
              </div>
            )}
            {/noobai|flux\.1-dev/i.test(customImageModelInput) && (
              <p className="text-[11px] font-semibold text-red-700 dark:text-red-400">
                تحذير تجاري: النموذج «{customImageModelInput}» يحمل قيودًا تمنع الاستخدام التجاري — استبدله بـ animagine-xl-4.0-opt.safetensors أو FLUX.1-schnell أو gpt-image-1.
              </p>
            )}
          </div>
        </section>
        </>
        )}
      </div>
    </div>
  );
}
