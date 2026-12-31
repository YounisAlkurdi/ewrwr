import { ArrowUpRight, Filter, Loader2, Lock, Maximize2, RefreshCw, Sparkles, Trash2, Unlock } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EnvironmentEntry, StudioProject } from "../../types/studio";
import {
  areEnvironmentsSemanticallyDuplicate,
  auditAndCleanStoryPropsAndVfx,
  enrichEnvironmentDetailsLocally,
} from "../../lib/bibleExtractor";
import { compileEnvironmentSheetPrompt } from "../../lib/chapterAutoBinder";
import { resolveGuardrails } from "../../lib/contentGuardrails";
import { notifyServerRevision, patchProjectEntity } from "../../lib/storeSync";
import { SafeImage } from "../SafeImage";

interface BibleEnvironmentsSectionProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onZoomSheet: (sheet: { url: string; title: string }) => void;
}

export function BibleEnvironmentsSection({
  project,
  onUpdateProject,
  onNotify,
  onZoomSheet,
}: BibleEnvironmentsSectionProps) {
  const [generatingEnvId, setGeneratingEnvId] = useState<string | null>(null);
  const [enrichingEnvId, setEnrichingEnvId] = useState<string | null>(null);
  const [splittingEnvId, setSplittingEnvId] = useState<string | null>(null);
  const [envRefreshOverwrite, setEnvRefreshOverwrite] = useState(false);
  const [confirmClearAllEnvs, setConfirmClearAllEnvs] = useState(false);
  const [newEnvName, setNewEnvName] = useState("");
  const [newEnvLandmarks, setNewEnvLandmarks] = useState("");
  const [unlockedAngleEnvIds, setUnlockedAngleEnvIds] = useState<Record<string, boolean>>({});
  const envPatchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (envPatchTimerRef.current !== null) {
        window.clearTimeout(envPatchTimerRef.current);
      }
    };
  }, []);

  const scheduleEnvPatch = (envId: string, patch: Record<string, unknown>) => {
    if (envPatchTimerRef.current !== null) {
      window.clearTimeout(envPatchTimerRef.current);
    }
    envPatchTimerRef.current = window.setTimeout(() => {
      envPatchTimerRef.current = null;
      void patchProjectEntity({
        projectId: project.id,
        kind: "environment",
        entityId: envId,
        patch,
        keepalive: true,
      });
    }, 450);
  };

  const storyAudit = useMemo(() => auditAndCleanStoryPropsAndVfx(project), [project]);
  const envAuditActionCount =
    storyAudit.report.duplicateEnvironmentsRemoved +
    storyAudit.report.nonEnvNoiseRemoved +
    storyAudit.report.duplicateSubLandmarksRemoved +
    storyAudit.report.remappedPanelEnvRefs +
    storyAudit.report.sceneLocationNamesNormalized +
    storyAudit.report.environmentsAnglesFilled;

  const handleSmartEnvAuditClean = () => {
    const res = auditAndCleanStoryPropsAndVfx(project);
    if (!res.changed) {
      onNotify(res.report.summaryAr);
      return;
    }
    onUpdateProject((prev) => auditAndCleanStoryPropsAndVfx(prev).project);
    onNotify(res.report.summaryAr);
  };

  const handleAddEnv = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEnvName.trim()) return;
    const baseItem: EnvironmentEntry = {
      id: `env-${Date.now()}`,
      name: newEnvName.trim(),
      versionTag: "env-v1.0",
      compassLayout: "",
      landmarks: newEnvLandmarks.trim() || "",
      lightingDefault: "",
      weatherAndTime: "",
      materialsAndPalette: "",
      stateChanges: "",
      referenceUrl: null,
    };
    const duplicate = project.environments.find((existing) =>
      areEnvironmentsSemanticallyDuplicate(existing, baseItem),
    );
    if (duplicate) {
      onNotify(`هذا الموقع مسجل بالفعل أو يطابق دلاليًا «${duplicate.name}».`, true);
      return;
    }
    const enrichedItem = enrichEnvironmentDetailsLocally(baseItem, project);
    onUpdateProject((prev) => ({
      ...prev,
      environments: [...prev.environments, enrichedItem],
    }));
    void patchProjectEntity({
      projectId: project.id,
      kind: "environment",
      entityId: enrichedItem.id,
      patch: enrichedItem as unknown as Record<string, unknown>,
      upsert: true,
      keepalive: true,
    });
    setNewEnvName("");
    setNewEnvLandmarks("");
    onNotify("أُضيف موقع جديد بكل حقوله المكانية وتم اختيار نمط الورقة الأنسب تلقائيًا.");
  };

  const handleSplitEnvAngles = async (env: EnvironmentEntry, silent = false) => {
    if (!env.referenceUrl) return;
    setSplittingEnvId(env.id);
    try {
      const res = await fetch("/api/environments/split-angles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referenceUrl: env.referenceUrl,
          projectId: project.id,
          environmentId: env.id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.angles) {
        if (!silent) {
          onNotify(json.error || "تعذّر تقسيم ورقة الموقع إلى 3 زوايا.", true);
        }
        return;
      }
      notifyServerRevision(json.storeRevision);
      onUpdateProject((prev) => ({
        ...prev,
        environments: prev.environments.map((x) =>
          x.id === env.id
            ? {
                ...x,
                referenceAngles: json.angles,
                referenceUpdatedAt: json.angles?.splitAt || new Date().toISOString(),
              }
            : x,
        ),
        updatedAt: new Date().toISOString().slice(0, 10),
      }));
      if (!silent) {
        onNotify(`تم تقسيم ورقة «${env.name}» إلى 3 زوايا مرجعية منفصلة (تأسيسية · عكسية · عمق).`);
      }
    } catch {
      if (!silent) {
        onNotify("تعذّر الاتصال بالخادم لتقسيم زوايا الموقع.", true);
      }
    } finally {
      setSplittingEnvId(null);
    }
  };

  const handleEnrichEnvironments = async (
    targets: EnvironmentEntry[],
    busyKey: string,
    overwriteAll = false,
  ) => {
    if (targets.length === 0 || enrichingEnvId !== null) return;
    setEnrichingEnvId(busyKey);
    try {
      const chaptersContext = project.chapters.slice(0, 8).map((ch) => ({
        number: ch.number,
        title: ch.title,
        scenes: (ch.plan?.scenes || []).map((s) => ({
          locationName: s.locationName,
          timeOfDay: s.timeOfDay,
          conflict: s.conflict,
        })),
      }));

      let enrichedList: EnvironmentEntry[] = [];
      let usedAi = false;

      try {
        const res = await fetch("/api/environments/enrich", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            environments: targets,
            overwriteAll,
            projectTitle: project.title,
            discovery: project.discovery,
            styleProfile: project.styleProfile,
            chaptersContext,
            providerId: project.selectedTextProviderId || "gemini-server",
            modelOverride: project.selectedTextModel || undefined,
          }),
        });
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.environments)) {
            enrichedList = json.environments as EnvironmentEntry[];
            usedAi = json.mode === "ai";
          }
        }
      } catch {
        // Fallback locally below
      }

      if (enrichedList.length === 0) {
        enrichedList = targets.map((t) =>
          enrichEnvironmentDetailsLocally(t, project, { overwriteAll }),
        );
      }

      const byId = new Map(enrichedList.map((e) => [e.id, e]));
      onUpdateProject((prev) => ({
        ...prev,
        environments: prev.environments.map((existing) => byId.get(existing.id) || existing),
        updatedAt: new Date().toISOString().slice(0, 10),
      }));

      const modeLabel = usedAi ? "بالذكاء الاصطناعي" : "محليًا";
      const scopeLabel = overwriteAll ? " (تحديث شامل لكل الحقول)" : "";
      onNotify(
        targets.length === 1
          ? `تم إثراء التخطيط المكاني لموقع «${targets[0].name}» ${modeLabel}${scopeLabel}.`
          : `تم إثراء ${enrichedList.length} مواقع بالطبقات المكانية ونمط الورقة الأنسب ${modeLabel}${scopeLabel}.`,
      );
    } finally {
      setEnrichingEnvId(null);
    }
  };

  const handleUploadEnvImage = (envId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const nowIso = new Date().toISOString();
      onUpdateProject((prev) => ({
        ...prev,
        environments: prev.environments.map((e) =>
          e.id === envId
            ? { ...e, referenceUrl: dataUrl, referenceUpdatedAt: nowIso, referenceAngles: undefined }
            : e,
        ),
      }));
      void patchProjectEntity({
        projectId: project.id,
        kind: "environment",
        entityId: envId,
        patch: { referenceUrl: dataUrl, referenceUpdatedAt: nowIso, referenceAngles: null },
        keepalive: true,
      });
      onNotify("تم تحديث الصورة المرجعية للموقع. إذا كانت ورقة متعددة الزوايا اضغط «تقسيم الورقة إلى 3 زوايا».");
    };
    reader.readAsDataURL(file);
  };

  const handleGenerateEnvImage = async (env: EnvironmentEntry) => {
    setGeneratingEnvId(env.id);
    try {
      const sheet = compileEnvironmentSheetPrompt(project, env);
      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter:
            (project.selectedImageProviderId || "gemini-image") === "gemini-image"
              ? "gemini-image"
              : project.selectedImageProviderId === "cloudflare-ai"
                ? "cloudflare-ai"
                : project.selectedImageProviderId === "pollinations-free"
                  ? "pollinations-free"
                  : project.selectedImageProviderId === "custom-image"
                    ? "openai-compatible"
                    : "comfyui",
          modelOverride: project.selectedImageModel || undefined,
          prompt: sheet.prompt,
          compactPrompt: sheet.compactPrompt,
          negativePrompt: sheet.negativePrompt,
          size: sheet.size,
          aspectRatio: sheet.aspectRatio,
          guardrails: resolveGuardrails(project),
          persistTarget: {
            projectId: project.id,
            kind: "environment-ref",
            entityId: env.id,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "تعذّر توليد الصورة المرجعية للموقع — يمكنك رفعها يدويًا أو التحقق من مزود الصور.", true);
        return;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      const newImageUrl = String(json.imageUrl);
      if (!json.persisted) {
        void patchProjectEntity({
          projectId: project.id,
          kind: "environment",
          entityId: env.id,
          patch: { ...env, referenceUrl: newImageUrl, referenceUpdatedAt: nowIso, referenceAngles: undefined },
          upsert: true,
          keepalive: true,
        });
      }
      const isMultiAngle = (env.sheetMode || "multi-angle-sheet") === "multi-angle-sheet";
      onUpdateProject((prev) => ({
        ...prev,
        environments: prev.environments.map((x) =>
          x.id === env.id
            ? { ...x, referenceUrl: newImageUrl, referenceUpdatedAt: nowIso, referenceAngles: undefined }
            : x,
        ),
        updatedAt: nowIso.slice(0, 10),
      }));
      if (isMultiAngle) {
        await handleSplitEnvAngles({ ...env, referenceUrl: newImageUrl }, true);
        onNotify(`تم توليد ورقة موقع «${env.name}» وتقسيمها تلقائيًا إلى 3 زوايا مرجعية منفصلة.`);
      } else {
        onNotify(`تم توليد الصورة المرجعية لموقع «${env.name}» بنجاح (هذا الموقع فقط).`);
      }
    } catch {
      onNotify("تعذّر الاتصال بخادم الصور لتوليد مرجع الموقع.", true);
    } finally {
      setGeneratingEnvId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-sheet border border-line rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted leading-relaxed max-w-3xl">
          <strong className="text-ink">التخطيط المكاني والمراجع الهندسية:</strong>{" "}
          تُبنى المواقع بثلاث طبقات عمق (مقدمة · وسط · خلفية) مع الجهات ومسارات الحركة لتثبيت الزوايا عند تغيير الكاميرا، وتُولَّد ورقة الموقع المرجعية <strong className="text-ink">خالية من البشر</strong>.
        </p>
        {project.environments.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={envRefreshOverwrite}
                onChange={(e) => setEnvRefreshOverwrite(e.target.checked)}
                className="accent-accent"
              />
              <span>تحديث شامل لكل الحقول (يعيد ضبط الإضاءة والنمط)</span>
            </label>
            <button
              type="button"
              onClick={handleSmartEnvAuditClean}
              data-testid="smart-env-story-audit-btn"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 rounded-md hover:bg-emerald-500/20 cursor-pointer whitespace-nowrap shrink-0"
              title="دمج المواقع والمعالم الفرعية المكررة، توحيد أسماء المواقع في المشاهد، واستكمال زوايا التصوير الثلاث"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>
                {envAuditActionCount > 0
                  ? `فحص وتصفية المواقع والمشاهد (${envAuditActionCount})`
                  : "فحص وتصفية المواقع والمشاهد"}
              </span>
            </button>
            <button
              type="button"
              disabled={enrichingEnvId !== null}
              onClick={() =>
                void handleEnrichEnvironments(project.environments, "all", envRefreshOverwrite)
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
            >
              {enrichingEnvId === "all" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {envRefreshOverwrite
                  ? `تحديث شامل لجميع المواقع (${project.environments.length})`
                  : `إثراء جميع المواقع الحالية (${project.environments.length})`}
              </span>
            </button>
            {confirmClearAllEnvs ? (
              <div className="inline-flex items-center gap-1.5 bg-red-500/10 border border-red-500/30 rounded-md px-2 py-1">
                <span className="text-[11px] font-medium text-red-700 dark:text-red-300">
                  متأكد من حذف الكل؟
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const count = project.environments.length;
                    onUpdateProject((prev) => {
                      const removedIds = prev.environments.map((x) => x.id);
                      const deletedEnvironmentIds = Array.from(
                        new Set([...(prev.deletedEnvironmentIds || []), ...removedIds]),
                      );
                      return {
                        ...prev,
                        environments: [],
                        deletedEnvironmentIds,
                      };
                    });
                    setConfirmClearAllEnvs(false);
                    onNotify(`تم حذف جميع المواقع والمعالم (${count}) لتبدأ من الصفر.`);
                  }}
                  className="px-2 py-0.5 text-[11px] font-semibold bg-red-600 text-white rounded hover:bg-red-700 cursor-pointer"
                >
                  تأكيد الحذف
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAllEnvs(false)}
                  className="px-2 py-0.5 text-[11px] font-medium border border-line rounded text-ink hover:bg-subtle cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAllEnvs(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-red-500/40 text-red-700 dark:text-red-400 rounded-md hover:bg-red-500/10 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>حذف كل المعالم ({project.environments.length})</span>
              </button>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={handleAddEnv}
        className="bg-sheet border border-line rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-muted mb-1">اسم الموقع</label>
          <input
            type="text"
            value={newEnvName}
            onChange={(e) => setNewEnvName(e.target.value)}
            placeholder="مثال: الجسر الغربي المعلّق"
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-6">
          <label className="block text-xs font-medium text-muted mb-1">المعالم الثابتة</label>
          <input
            type="text"
            value={newEnvLandmarks}
            onChange={(e) => setNewEnvLandmarks(e.target.value)}
            placeholder="أقواس حجرية، صف من سبعة فوانيس، حافة بازلتية..."
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full px-4 py-2 text-sm font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer"
          >
            إضافة موقع
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {project.environments.map((env) => (
          <article key={env.id} className="bg-sheet border border-line rounded-xl overflow-hidden flex flex-col">
            <div className="aspect-[16/9] bg-subtle relative overflow-hidden border-b border-line">
              <SafeImage
                src={env.referenceUrl}
                alt={`مرجع معماري لموقع ${env.name}`}
                className="w-full h-full object-cover"
                fallbackTitle={env.name}
                fallbackSubtitle="بدون صورة مرجعية بعد — اضغط «توليد صورة الموقع» أدناه أو ارفع صورة."
              />
              {env.referenceUrl && (
                <button
                  type="button"
                  onClick={() => onZoomSheet({ url: env.referenceUrl!, title: `مرجع موقع ${env.name}` })}
                  title="عرض صورة الموقع بالحجم الكامل"
                  className="absolute bottom-2 left-2 inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium bg-slate-950/80 text-white border border-white/20 rounded hover:bg-slate-900 cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>تكبير الموقع</span>
                </button>
              )}
            </div>
            {(env.referenceAngles?.establishing ||
              env.referenceAngles?.reverse ||
              env.referenceAngles?.depth) && (
              <div className="px-4 py-2.5 bg-paper border-b border-line">
                <div className="flex items-center justify-between text-[11px] text-muted mb-2">
                  <span>الزوايا المقسمة الجاهزة للخطوة 3</span>
                  <span>اضغط أي زاوية للتكبير</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["establishing", "تأسيسية", env.referenceAngles?.establishing],
                      ["reverse", "عكسية", env.referenceAngles?.reverse],
                      ["depth", "عمق", env.referenceAngles?.depth],
                    ] as const
                  ).map(([key, label, url]) =>
                    url ? (
                      <button
                        key={key}
                        type="button"
                        onClick={() =>
                          onZoomSheet({ url, title: `${env.name} — زاوية ${label}` })
                        }
                        className="group text-right border border-line rounded overflow-hidden bg-subtle hover:border-accent cursor-pointer"
                      >
                        <div className="aspect-[16/10] w-full overflow-hidden">
                          <img
                            src={url}
                            alt={`${env.name} ${label}`}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                          />
                        </div>
                        <span className="block px-2 py-1 text-[10px] font-medium text-ink truncate">
                          {label}
                        </span>
                      </button>
                    ) : null,
                  )}
                </div>
              </div>
            )}
            {(env.subLandmarks || []).length > 0 && (
              <div className="px-4 py-2.5 bg-paper border-b border-line">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted mb-2">
                  <span>المعالم الفرعية ({(env.subLandmarks || []).length})</span>
                  <div className="flex items-center gap-2">
                    <span>اضغط الصورة للتكبير أو رقِّ أي معلم</span>
                    <button
                      type="button"
                      onClick={() => {
                        const count = (env.subLandmarks || []).length;
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id ? { ...x, subLandmarks: [] } : x,
                          ),
                        }));
                        onNotify(`حُذفت جميع المعالم الفرعية (${count}) من «${env.name}».`);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium border border-red-500/30 text-red-700 dark:text-red-400 rounded hover:bg-red-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>حذف الفرعية</span>
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(env.subLandmarks || []).map((sl) => (
                    <div
                      key={sl.id}
                      className="border border-line rounded overflow-hidden bg-subtle flex flex-col"
                    >
                      {sl.referenceUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            onZoomSheet({
                              url: sl.referenceUrl!,
                              title: `${env.name} — ${sl.name}`,
                            })
                          }
                          className="aspect-[16/10] w-full overflow-hidden group cursor-pointer"
                        >
                          <SafeImage
                            src={sl.referenceUrl}
                            alt={sl.name}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                            fallbackTitle="بانتظار الصورة"
                            fallbackSubtitle=""
                          />
                        </button>
                      ) : (
                        <div className="aspect-[16/10] w-full flex items-center justify-center bg-paper/70 border-b border-line/60 px-2 text-center">
                          <span className="text-[10px] text-muted font-medium">
                            بانتظار الصورة
                          </span>
                        </div>
                      )}
                      <div className="p-1.5 flex flex-col gap-1.5">
                        <span
                          className="text-[11px] font-medium text-ink truncate"
                          title={sl.descriptionAr || sl.name}
                        >
                          {sl.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateProject((prev) => {
                              const cleanName = sl.name.trim();
                              const existingTarget = prev.environments.find(
                                (x) =>
                                  x.id !== env.id &&
                                  x.name.trim().toLowerCase() === cleanName.toLowerCase(),
                              );
                              const newEnvId =
                                existingTarget?.id ||
                                `env-promoted-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
                              const promotedEnv: EnvironmentEntry | null = existingTarget
                                ? null
                                : enrichEnvironmentDetailsLocally(
                                    {
                                      id: newEnvId,
                                      name: cleanName,
                                      versionTag: "v1.0",
                                      compassLayout: "",
                                      landmarks: sl.descriptionAr?.trim() || cleanName,
                                      englishLandmarks: sl.englishDesc || sl.descriptionEn || "",
                                      englishDesc: sl.englishDesc || sl.descriptionEn || "",
                                      lightingDefault: env.lightingDefault || "",
                                      weatherAndTime: env.weatherAndTime || "",
                                      materialsAndPalette: env.materialsAndPalette || "",
                                      stateChanges: `تمت ترقيته يدوياً كموقع مستقل من ${env.name}`,
                                      referenceUrl: sl.referenceUrl || null,
                                      referenceUpdatedAt: sl.referenceUpdatedAt,
                                      subLandmarks: [],
                                    },
                                    prev,
                                  );

                              const nextEnvs = prev.environments.map((x) => {
                                if (x.id === env.id) {
                                  return {
                                    ...x,
                                    subLandmarks: (x.subLandmarks || []).filter(
                                      (item) => item.id !== sl.id,
                                    ),
                                  };
                                }
                                if (existingTarget && x.id === existingTarget.id && !x.referenceUrl && sl.referenceUrl) {
                                  return {
                                    ...x,
                                    referenceUrl: sl.referenceUrl,
                                    referenceUpdatedAt: sl.referenceUpdatedAt || x.referenceUpdatedAt,
                                  };
                                }
                                return x;
                              });
                              if (promotedEnv) nextEnvs.push(promotedEnv);

                              const nextChapters = prev.chapters.map((ch) => ({
                                ...ch,
                                panels: ch.panels.map((p) =>
                                  p.subLandmarkId === sl.id
                                    ? {
                                        ...p,
                                        environmentId: newEnvId,
                                        subLandmarkId: undefined,
                                      }
                                    : p,
                                ),
                                plan: {
                                  ...ch.plan,
                                  scenes: (ch.plan.scenes || []).map((sc) =>
                                    sc.sideLandmarkIds?.includes(sl.id)
                                      ? {
                                          ...sc,
                                          sideLandmarkIds: sc.sideLandmarkIds.filter(
                                            (id) => id !== sl.id,
                                          ),
                                        }
                                      : sc,
                                  ),
                                },
                              }));

                              return {
                                ...prev,
                                environments: nextEnvs,
                                chapters: nextChapters,
                              };
                            });
                            onNotify(`تمت ترقية «${sl.name}» إلى موقع مستقل مع الحفاظ على صورته وربط لوحاته.`);
                          }}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-medium border border-line rounded bg-paper text-ink hover:border-accent hover:text-accent transition-colors cursor-pointer"
                        >
                          <ArrowUpRight className="w-3 h-3 shrink-0" />
                          <span>ترقية لموقع مستقل</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`حذف المعلم ${sl.name}`}
                          onClick={() => {
                            onUpdateProject((prev) => ({
                              ...prev,
                              environments: prev.environments.map((x) =>
                                x.id === env.id
                                  ? {
                                      ...x,
                                      subLandmarks: (x.subLandmarks || []).filter(
                                        (item) => item.id !== sl.id,
                                      ),
                                    }
                                  : x,
                              ),
                            }));
                            onNotify(`حُذف المعلم الفرعي «${sl.name}».`);
                          }}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-medium border border-red-500/30 rounded bg-paper text-red-700 dark:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" />
                          <span>حذف المعلم</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="p-5 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={env.name}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      environments: prev.environments.map((x) =>
                        x.id === env.id ? { ...x, name: e.target.value } : x,
                      ),
                    }))
                  }
                  className="flex-1 min-w-0 font-display text-2xl font-bold text-ink bg-transparent border-b border-transparent focus:border-accent focus:outline-none"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-xs font-mono-tabular text-muted whitespace-nowrap shrink-0">{env.versionTag}</span>
                  <button
                    type="button"
                    aria-label="حذف الموقع"
                    onClick={() => {
                      onUpdateProject((prev) => ({
                        ...prev,
                        environments: prev.environments.filter((x) => x.id !== env.id),
                        deletedEnvironmentIds: Array.from(
                          new Set([...(prev.deletedEnvironmentIds || []), env.id]),
                        ),
                      }));
                      onNotify(`حُذف الموقع «${env.name}» من موسوعة البيئات.`);
                    }}
                    className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="space-y-2 text-xs">
                <label className="block">
                  <span className="text-muted">الجهات والمداخل</span>
                  <input
                    type="text"
                    value={env.compassLayout}
                    onChange={(e) => {
                      const val = e.target.value;
                      onUpdateProject((prev) => ({
                        ...prev,
                        environments: prev.environments.map((x) =>
                          x.id === env.id ? { ...x, compassLayout: val } : x,
                        ),
                      }));
                      scheduleEnvPatch(env.id, { compassLayout: val });
                    }}
                    className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                  />
                </label>
                <label className="block">
                  <span className="text-muted">المعالم الثابتة (للمجمع الآلي)</span>
                  <textarea
                    rows={2}
                    value={env.landmarks}
                    onChange={(e) => {
                      const val = e.target.value;
                      onUpdateProject((prev) => ({
                        ...prev,
                        environments: prev.environments.map((x) =>
                          x.id === env.id ? { ...x, landmarks: val } : x,
                        ),
                      }));
                      scheduleEnvPatch(env.id, { landmarks: val });
                    }}
                    className="w-full mt-0.5 px-2.5 py-1.5 font-mono-tabular bg-paper border border-line rounded text-ink"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-line">
                  <label className="block">
                    <span className="text-muted">المقدمة القريبة (Foreground)</span>
                    <input
                      type="text"
                      value={env.spatialZones?.foreground || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextZones = {
                          foreground: val,
                          midground: env.spatialZones?.midground || "",
                          background: env.spatialZones?.background || "",
                        };
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id
                              ? {
                                  ...x,
                                  spatialZones: {
                                    foreground: val,
                                    midground: x.spatialZones?.midground || "",
                                    background: x.spatialZones?.background || "",
                                  },
                                }
                              : x,
                          ),
                        }));
                        scheduleEnvPatch(env.id, { spatialZones: nextZones });
                      }}
                      placeholder="أرضية، حافة قريبة..."
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                  <label className="block">
                    <span className="text-muted">الوسط والبؤرة (Midground)</span>
                    <input
                      type="text"
                      value={env.spatialZones?.midground || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextZones = {
                          foreground: env.spatialZones?.foreground || "",
                          midground: val,
                          background: env.spatialZones?.background || "",
                        };
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id
                              ? {
                                  ...x,
                                  spatialZones: {
                                    foreground: x.spatialZones?.foreground || "",
                                    midground: val,
                                    background: x.spatialZones?.background || "",
                                  },
                                }
                              : x,
                          ),
                        }));
                        scheduleEnvPatch(env.id, { spatialZones: nextZones });
                      }}
                      placeholder="منطقة المواجهة والأعمدة..."
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                  <label className="block">
                    <span className="text-muted">الخلفية والأفق (Background)</span>
                    <input
                      type="text"
                      value={env.spatialZones?.background || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextZones = {
                          foreground: env.spatialZones?.foreground || "",
                          midground: env.spatialZones?.midground || "",
                          background: val,
                        };
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id
                              ? {
                                  ...x,
                                  spatialZones: {
                                    foreground: x.spatialZones?.foreground || "",
                                    midground: x.spatialZones?.midground || "",
                                    background: val,
                                  },
                                }
                              : x,
                          ),
                        }));
                        scheduleEnvPatch(env.id, { spatialZones: nextZones });
                      }}
                      placeholder="المخارج البعيدة، السماء..."
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-muted">مسارات الحركة والمداخل (Movement Paths)</span>
                    <input
                      type="text"
                      value={env.movementPaths || ""}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id ? { ...x, movementPaths: e.target.value } : x,
                          ),
                        }))
                      }
                      placeholder="الممر الرئيسي، المخرج الجانبي، السلالم..."
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                  <label className="block">
                    <span className="text-muted">الارتفاع والمقياس (Elevation & Scale)</span>
                    <input
                      type="text"
                      value={env.elevationAndScale || ""}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id ? { ...x, elevationAndScale: e.target.value } : x,
                          ),
                        }))
                      }
                      placeholder="ارتفاع السقف، شرفات، انحدار..."
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                </div>
                {(() => {
                  const isAnglesUnlocked = Boolean(unlockedAngleEnvIds[env.id]);
                  const hasAllBilingual = Boolean(
                    env.angleDescriptions?.establishing?.includes("EN:") &&
                      env.angleDescriptions?.reverse?.includes("EN:") &&
                      env.angleDescriptions?.depth?.includes("EN:"),
                  );
                  const autoAngles = hasAllBilingual
                    ? env.angleDescriptions!
                    : enrichEnvironmentDetailsLocally(env, project).angleDescriptions!;
                  const activeAngles = {
                    establishing: env.angleDescriptions?.establishing?.includes("EN:")
                      ? env.angleDescriptions.establishing.trim()
                      : autoAngles.establishing,
                    reverse: env.angleDescriptions?.reverse?.includes("EN:")
                      ? env.angleDescriptions.reverse.trim()
                      : autoAngles.reverse,
                    depth: env.angleDescriptions?.depth?.includes("EN:")
                      ? env.angleDescriptions.depth.trim()
                      : autoAngles.depth,
                  };
                  return (
                    <div className="p-2.5 bg-subtle/60 border border-line rounded-md space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-medium text-ink">
                          وصف الزوايا الثلاث (عربي / إنجليزي — يُحقن تلقائيًا ومقفل افتراضيًا)
                        </p>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const regenerated = enrichEnvironmentDetailsLocally(env, project, { overwriteAll: true });
                              const nextAngles = regenerated.angleDescriptions!;
                              onUpdateProject((prev) => ({
                                ...prev,
                                environments: prev.environments.map((x) =>
                                  x.id === env.id
                                    ? {
                                        ...x,
                                        angleDescriptions: nextAngles,
                                        lockedFields: Array.from(
                                          new Set([...(x.lockedFields || []), "angleDescriptions"]),
                                        ),
                                      }
                                    : x,
                                ),
                              }));
                              scheduleEnvPatch(env.id, {
                                angleDescriptions: nextAngles,
                                lockedFields: Array.from(
                                  new Set([...(env.lockedFields || []), "angleDescriptions"]),
                                ),
                              });
                              setUnlockedAngleEnvIds((prev) => ({ ...prev, [env.id]: false }));
                              onNotify(`تم تحديث وقفل الزوايا الثلاث (AR/EN) للموقع «${env.name}».`);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded border border-line-strong bg-paper text-ink hover:bg-subtle cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>تحديث تلقائي عربي/إنجليزي</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextUnlocked = !isAnglesUnlocked;
                              setUnlockedAngleEnvIds((prev) => ({ ...prev, [env.id]: nextUnlocked }));
                              onNotify(
                                nextUnlocked
                                  ? `فُتح تعديل الزوايا الثلاث مؤقتًا للموقع «${env.name}».`
                                  : `تم قفل الزوايا الثلاث للموقع «${env.name}».`,
                              );
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                              isAnglesUnlocked
                                ? "border-line-strong bg-paper text-ink hover:bg-subtle"
                                : "border-accent/40 bg-accent/10 text-accent"
                            }`}
                          >
                            {isAnglesUnlocked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                            <span>{isAnglesUnlocked ? "قفل التعديل" : "مقفل (فتح التعديل)"}</span>
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        {(
                          [
                            ["establishing", "الزاوية التأسيسية (Establishing)"],
                            ["reverse", "الزاوية العكسية (Reverse 180°)"],
                            ["depth", "زاوية العمق والمنظور (Depth)"],
                          ] as const
                        ).map(([angleKey, angleLabel]) => {
                          const fullVal = activeAngles[angleKey] || "";
                          const enSplitIdx = fullVal.search(/\bEN:\s*/);
                          const arPart = enSplitIdx >= 0 ? fullVal.slice(0, enSplitIdx).trim() : fullVal.trim();
                          const enPart = enSplitIdx >= 0 ? fullVal.slice(enSplitIdx).replace(/^EN:\s*/, "").trim() : "";
                          return (
                            <div key={angleKey} className="space-y-1">
                              <span className="block text-[11px] font-medium text-muted">{angleLabel}</span>
                              {!isAnglesUnlocked ? (
                                <div className="px-2.5 py-2 text-[11px] leading-relaxed bg-paper border border-line rounded space-y-1.5">
                                  <p dir="rtl" className="text-ink">
                                    {arPart}
                                  </p>
                                  {enPart && (
                                    <p
                                      dir="ltr"
                                      className="pt-1.5 border-t border-line/70 font-mono-tabular text-[10.5px] text-muted text-left"
                                    >
                                      <span className="font-semibold text-accent mr-1">EN:</span>
                                      {enPart}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <textarea
                                  rows={5}
                                  value={fullVal}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    const nextAngles = {
                                      establishing: activeAngles.establishing,
                                      reverse: activeAngles.reverse,
                                      depth: activeAngles.depth,
                                      [angleKey]: val,
                                    };
                                    onUpdateProject((prev) => ({
                                      ...prev,
                                      environments: prev.environments.map((x) =>
                                        x.id === env.id
                                          ? { ...x, angleDescriptions: nextAngles }
                                          : x,
                                      ),
                                    }));
                                    scheduleEnvPatch(env.id, { angleDescriptions: nextAngles });
                                  }}
                                  className="w-full px-2.5 py-1.5 text-[11px] leading-relaxed bg-paper border border-accent/50 rounded text-ink"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-muted">الإضاءة الافتراضية</span>
                    <input
                      type="text"
                      value={env.lightingDefault}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id ? { ...x, lightingDefault: e.target.value } : x,
                          ),
                        }))
                      }
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                  <label className="block">
                    <span className="text-muted">التغيرات الزمنية المسجلة</span>
                    <input
                      type="text"
                      value={env.stateChanges}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id ? { ...x, stateChanges: e.target.value } : x,
                          ),
                        }))
                      }
                      className="w-full mt-0.5 px-2.5 py-1 bg-paper border border-line rounded text-ink"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-muted">حشود ومارة المكان الافتراضية</span>
                    <select
                      value={env.defaultExtras || "none"}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id
                              ? { ...x, defaultExtras: e.target.value as EnvironmentEntry["defaultExtras"] }
                              : x,
                          ),
                        }))
                      }
                      className="w-full mt-0.5 px-2.5 py-1.5 bg-paper border border-line rounded text-ink"
                    >
                      <option value="none">مكان خالٍ / منعزل (بدون مارة أو حشود)</option>
                      <option value="silhouetted-pedestrians">مارة وعابرون مظللون في الشارع (بدون ملامح مستنسخة)</option>
                      <option value="busy-street-market">سوق نشط وباعة ومتسوقون في الخلفية</option>
                      <option value="patrolling-guards">دوريات حراس بالدروع على المحيط</option>
                      <option value="tavern-guild-patrons">رواد حانة أو نقابة جالسون في الظلال</option>
                      <option value="scholars-alchemists">مساعدو أبحاث وباحثون بين الأجهزة</option>
                      <option value="distant-battle-troops">تشكيلات جنود ورايات بعيدة في الأفق</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-muted">نمط الورقة المرجعية للموقع</span>
                    <select
                      value={env.sheetMode || "multi-angle-sheet"}
                      onChange={(e) => {
                        const nextMode = e.target.value as EnvironmentEntry["sheetMode"];
                        onUpdateProject((prev) => ({
                          ...prev,
                          environments: prev.environments.map((x) =>
                            x.id === env.id
                              ? {
                                  ...x,
                                  sheetMode: nextMode,
                                  sheetModeReason: "اختيار يدوي من المستخدم",
                                  referenceAngles:
                                    nextMode === "single-establishing"
                                      ? undefined
                                      : x.referenceAngles,
                                }
                              : x,
                          ),
                        }));
                      }}
                      className="w-full mt-0.5 px-2.5 py-1.5 bg-paper border border-line rounded text-ink"
                    >
                      <option value="multi-angle-sheet">ورقة متعددة الزوايا (تأسيس + زاوية عكسية + عمق)</option>
                      <option value="single-establishing">لقطة تأسيسية شاملة مفردة (16:9)</option>
                    </select>
                    {env.sheetModeReason && (
                      <span className="block mt-1 text-[11px] text-muted leading-snug">
                        السبب: {env.sheetModeReason}
                      </span>
                    )}
                  </label>
                </div>
                <label className="block">
                  <span className="text-muted">الوصف المعماري الإنجليزي للرسم (اختياري — يعزز ثبات الموقع)</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={env.englishDesc || ""}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        environments: prev.environments.map((x) =>
                          x.id === env.id ? { ...x, englishDesc: e.target.value } : x,
                        ),
                      }))
                    }
                    placeholder="e.g. Fissured obsidian cavern floor, glowing crimson magma cracks, shattered stone pillars..."
                    className="w-full mt-0.5 px-2.5 py-1 font-mono-tabular bg-paper border border-line rounded text-ink"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  disabled={enrichingEnvId !== null}
                  onClick={() => void handleEnrichEnvironments([env], env.id, envRefreshOverwrite)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong bg-paper text-ink rounded hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {enrichingEnvId === env.id || enrichingEnvId === "all" ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3 text-accent" />
                  )}
                  <span>{envRefreshOverwrite ? "تحديث شامل للحقول" : "إثراء مكاني ذكي"}</span>
                </button>
                {env.referenceUrl &&
                  (env.sheetMode || "multi-angle-sheet") === "multi-angle-sheet" && (
                    <button
                      type="button"
                      disabled={splittingEnvId !== null || generatingEnvId !== null}
                      onClick={() => void handleSplitEnvAngles(env)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong bg-paper text-ink rounded hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {splittingEnvId === env.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3 text-accent" />
                      )}
                      <span>
                        {env.referenceAngles?.establishing
                          ? "إعادة تقسيم الزوايا"
                          : "تقسيم الورقة إلى 3 زوايا"}
                      </span>
                    </button>
                  )}
                <button
                  type="button"
                  disabled={generatingEnvId !== null}
                  onClick={() => void handleGenerateEnvImage(env)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-accent text-white dark:text-slate-950 rounded hover:bg-accent-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {generatingEnvId === env.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>
                    {env.referenceUrl
                      ? "إعادة توليد ورقة الموقع"
                      : (env.sheetMode || "multi-angle-sheet") === "multi-angle-sheet"
                        ? "توليد ورقة متعددة الزوايا"
                        : "توليد صورة الموقع"}
                  </span>
                </button>
                <label className="inline-block text-xs font-medium text-accent hover:underline cursor-pointer">
                  رفع صورة مرجعية للموقع
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleUploadEnvImage(env.id, file);
                    }}
                  />
                </label>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
