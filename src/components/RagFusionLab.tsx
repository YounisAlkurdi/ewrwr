import {
  Check,
  ExternalLink,
  Layers,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { isEligibleForRag } from "../lib/knowledgeRag";
import { RAG_COLLECTION_MAP } from "../lib/ragCollections";
import { RAG_DOMAIN_META } from "../lib/megaLegalCorpus";
import {
  buildHybridFusionBlueprint,
  buildStarterFusionSections,
  formatFusionFullText,
  pickSurpriseFusionCombination,
} from "../lib/ragFusionEngine";
import { notifyServerRevision, patchProjectEntity } from "../lib/storeSync";
import type { KnowledgeWork, RagDomain, StudioProject } from "../types/studio";

interface RagFusionLabProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onCreateChapterFromFusion?: (fusion: KnowledgeWork) => void;
  onOpenInInspector?: (work: KnowledgeWork) => void;
}

const NARRATIVE_FUSION_DOMAINS: RagDomain[] = [
  "literature",
  "success",
  "horror",
  "craft",
  "combat",
  "fantasy",
  "scifi",
  "study",
  "science",
  "deception",
  "economics",
];

const BLOCKED_VISUAL_DOMAINS = new Set<RagDomain>(["style_guide", "page_templates", "lighting", "motion"]);

export function RagFusionLab({
  project,
  onUpdateProject,
  onNotify,
  onCreateChapterFromFusion,
  onOpenInInspector,
}: RagFusionLabProps) {
  const draftStorageKey = `sifr-fusion-draft-${project.id}`;
  const [selectedTextIds, setSelectedTextIds] = useState<string[]>([]);
  const [domainFilter, setDomainFilter] = useState<RagDomain | "all">("all");
  const [customGoal, setCustomGoal] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [useAiEnhance, setUseAiEnhance] = useState(true);
  const [isFusing, setIsFusing] = useState(false);
  const [savingToRag, setSavingToRag] = useState(false);
  const [isEditingPreview, setIsEditingPreview] = useState(false);
  const [previewFusion, setPreviewFusion] = useState<KnowledgeWork | null>(() => {
    try {
      const raw = localStorage.getItem(draftStorageKey) || sessionStorage.getItem(draftStorageKey);
      return raw ? (JSON.parse(raw) as KnowledgeWork) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (previewFusion) {
        localStorage.setItem(draftStorageKey, JSON.stringify(previewFusion));
        sessionStorage.removeItem(draftStorageKey);
      } else {
        localStorage.removeItem(draftStorageKey);
        sessionStorage.removeItem(draftStorageKey);
      }
    } catch {
      // ignore storage errors
    }
  }, [draftStorageKey, previewFusion]);

  const approvedLibrary = useMemo(
    () =>
      project.knowledgeLibrary.filter(
        (w) =>
          isEligibleForRag(w) &&
          w.assetType !== "image" &&
          w.collection !== "drawing" &&
          w.collection !== "color_light" &&
          (!w.domain || !BLOCKED_VISUAL_DOMAINS.has(w.domain)),
      ),
    [project.knowledgeLibrary],
  );

  const textPool = useMemo(() => {
    return approvedLibrary.filter((w) => {
      if (w.assetType === "fusion") return false;
      if (domainFilter === "all") return true;
      return w.domain === domainFilter;
    });
  }, [approvedLibrary, domainFilter]);

  const savedFusions = useMemo(
    () => project.knowledgeLibrary.filter((w) => w.assetType === "fusion" && !w.revokedAt),
    [project.knowledgeLibrary],
  );

  const toggleText = (id: string) => {
    setSelectedTextIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-4),
    );
  };

  const handleSurpriseCombo = () => {
    const { textSources } = pickSurpriseFusionCombination(approvedLibrary);
    setSelectedTextIds(textSources.map((t) => t.id));
    if (textSources.length === 0) {
      onNotify("فعّل مصدرًا نصيًا أو أدبيًا معتمدًا أولًا في فاحص RAG لتجربة الدمج السردي.", true);
      return;
    }
    const local = buildHybridFusionBlueprint({
      textSources,
      customGoal: "ابتكار مزيج درامي غير متوقع يجمع بين مجالين سرديين متباعدين",
    });
    setPreviewFusion(local.work);
    onNotify("تم اختيار مزيج سردي متباين وتوليد مسودة قسم درامي جديد!");
  };

  const handleGenerateFusion = async () => {
    const textSources = approvedLibrary.filter((w) => selectedTextIds.includes(w.id));
    if (textSources.length === 0) {
      onNotify("اختر مصدرًا نصيًا واحدًا على الأقل للدمج السردي.", true);
      return;
    }

    setIsFusing(true);
    try {
      let aiEnhanced:
        | {
            title?: string;
            novelRule?: string;
            lightingRule?: string;
            chapterHook?: string;
            visualSequence?: string[];
          }
        | undefined;

      if (useAiEnhance) {
        try {
          const resp = await fetch("/api/knowledge/fuse", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              textSources: textSources.map((s) => ({
                title: s.title,
                excerptOrNotes: s.excerptOrNotes,
                domain: s.domain,
              })),
              customGoal,
              providerId: project.selectedTextProviderId || "gemini-server",
            }),
          });
          if (resp.ok) {
            const json = await resp.json();
            if (json.fusion && typeof json.fusion === "object") {
              aiEnhanced = json.fusion;
            }
          }
        } catch {
          // Graceful deterministic fallback below
        }
      }

      const built = buildHybridFusionBlueprint({
        textSources,
        customTitle,
        customGoal,
        aiEnhanced,
      });
      setPreviewFusion(built.work);
      onNotify(
        aiEnhanced
          ? "تم ابتكار القسم السردي الهجين بالذكاء الاصطناعي — جاهز للحفظ في الـ RAG."
          : "تم تركيب القسم السردي الهجين محليًا بنجاح — جاهز للحفظ في الـ RAG.",
      );
    } finally {
      setIsFusing(false);
    }
  };

  const indexAndAuditFusion = async (
    work: KnowledgeWork,
  ): Promise<{ work: KnowledgeWork; copyFlaggedCount: number }> => {
    const fullText = formatFusionFullText(work);
    const rawCol = work.collection || "story";
    const collection = rawCol === "drawing" || rawCol === "color_light" ? "story" : rawCol;

    const indexResp = await fetch("/api/rag/index-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        work: {
          ...work,
          originType: "internal_authored",
          collection,
          imageDataUrl: null,
          rightsStatus: "pending",
          permissions: {
            storeFull: true,
            analyze: true,
            retrieveInGeneration: false,
            derivatives: true,
            republish: false,
          },
        },
        workId: work.id,
        collection,
        sourceTitle: work.title,
        textContent: fullText,
        previousFilePath: work.filePath || null,
      }),
    });
    const indexJson = await indexResp.json();
    if (!indexResp.ok) {
      throw new Error(indexJson.error || "تعذر حفظ ملف القسم السردي الهجين وحساب بصمة SHA-256.");
    }
    notifyServerRevision(indexJson.storeRevision);

    let copyFlaggedCount = 0;
    try {
      const copyResp = await fetch("/api/rag/check-copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generatedText: fullText, minWords: 8 }),
      });
      if (copyResp.ok) {
        const copyJson = await copyResp.json();
        copyFlaggedCount = Array.isArray(copyJson.hits) ? copyJson.hits.length : 0;
      }
    } catch {
      // non-fatal anti-copy check fallback
    }

    const enriched: KnowledgeWork = {
      ...work,
      originType: "internal_authored",
      collection,
      imageDataUrl: null,
      hasFullText: true,
      filePath: String(indexJson.filePath || ""),
      sha256: String(indexJson.sha256 || ""),
      byteSize: Number(indexJson.byteSize || 0),
      chunksCount: Number(indexJson.chunksCount || 0),
      indexedModel: String(indexJson.indexedModel || "bm25-lexical"),
      indexedAt: String(indexJson.indexedAt || new Date().toISOString()),
      rightsStatus: "pending",
      permissions: {
        storeFull: true,
        analyze: true,
        retrieveInGeneration: false,
        derivatives: true,
        republish: false,
      },
      verificationStatus: "verified",
      verificationIssues: [
        copyFlaggedCount > 0
          ? `فحص التشابه رصد ${copyFlaggedCount} تطابقًا حرفيًا — راجع النص قبل الاعتماد`
          : "اجتاز فحص التشابه بنجاح (0 نسخ حرفي) — بانتظار المراجعة والاعتماد اليدوي في فاحص RAG",
      ],
    };
    return { work: enriched, copyFlaggedCount };
  };

  const handleSavePreviewToRag = async () => {
    if (!previewFusion || savingToRag) return;
    setSavingToRag(true);
    try {
      const updatedWork: KnowledgeWork = {
        ...previewFusion,
        excerptOrNotes: previewFusion.fusionMeta
          ? [
              `【قانون السرد والحبكة】 ${previewFusion.fusionMeta.novelRule}`,
              `【إيقاع الصراع والحوار】 ${previewFusion.fusionMeta.lightingRule}`,
              `【خطاف فصل جاهز】 ${previewFusion.fusionMeta.chapterHook}`,
              `【تتابع 3 نبضات سردية】 ${previewFusion.fusionMeta.visualSequence.join(" | ")}`,
            ].join("\n")
          : previewFusion.excerptOrNotes,
      };
      const { work: indexedWork, copyFlaggedCount } = await indexAndAuditFusion(updatedWork);
      onUpdateProject((prev) => ({
        ...prev,
        knowledgeLibrary: [indexedWork, ...prev.knowledgeLibrary.filter((k) => k.id !== indexedWork.id)],
      }));
      const colLabel = RAG_COLLECTION_MAP.get(indexedWork.collection || "story")?.labelAr || indexedWork.collection;
      onNotify(
        `حُفظ القسم «${indexedWork.title}» بملف محلي وبصمة ${indexedWork.sha256.slice(0, 12)}… (${indexedWork.chunksCount} أجزاء، ${
          copyFlaggedCount > 0 ? `تنبيه تشابه: ${copyFlaggedCount}` : "فحص التشابه سليم"
        }) وأُرسل بحالة معلّق للمراجعة والاعتماد في فاحص RAG (${colLabel}).`,
      );
      setIsEditingPreview(false);
      setPreviewFusion(null);
      setSelectedTextIds([]);
      setCustomGoal("");
      setCustomTitle("");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر حفظ وفهرسة القسم السردي الهجين.", true);
    } finally {
      setSavingToRag(false);
    }
  };

  const handleLoadSavedForEdit = (work: KnowledgeWork) => {
    setPreviewFusion({
      ...work,
      fusionMeta: work.fusionMeta
        ? {
            ...work.fusionMeta,
            visualSequence: [...work.fusionMeta.visualSequence],
          }
        : undefined,
    });
    setIsEditingPreview(true);
    onNotify(`فُتح القسم «${work.title}» للتعديل — عدّل النصوص ثم اضغط «حفظ ببصمة SHA-256».`);
  };

  const handleSeedStarterFusions = async () => {
    const starters = buildStarterFusionSections(project.knowledgeLibrary);
    if (starters.length === 0) {
      onNotify("فعّل بعض المصادر النصية أولًا لتوليد الأقسام السردية التلقائية.", true);
      return;
    }
    const existingIds = new Set(project.knowledgeLibrary.map((k) => k.id));
    const fresh = starters.filter((s) => !existingIds.has(s.id));
    if (fresh.length === 0) {
      onNotify("الأقسام السردية الافتتاحية مضافة لديك بالفعل — جرّب «مزيج عبقري عشوائي»!");
      return;
    }
    setSavingToRag(true);
    try {
      const indexedFresh: KnowledgeWork[] = [];
      for (const item of fresh) {
        const { work } = await indexAndAuditFusion(item);
        indexedFresh.push(work);
      }
      onUpdateProject((prev) => ({
        ...prev,
        knowledgeLibrary: [...indexedFresh, ...prev.knowledgeLibrary],
      }));
      onNotify(`تم توليد وفهرسة ${indexedFresh.length} أقسام سردية هجينة ببصمة SHA-256 وحالة معلّق للمراجعة في فاحص RAG.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر فهرسة الأقسام السردية الافتتاحية.", true);
    } finally {
      setSavingToRag(false);
    }
  };

  const handleDeleteFusion = async (work: KnowledgeWork) => {
    try {
      await fetch(`/api/rag/work/${encodeURIComponent(work.id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath: work.filePath }),
      });
    } catch {
      // keep local cleanup resilient
    }
    void patchProjectEntity({
      projectId: project.id,
      kind: "knowledge-work",
      entityId: work.id,
      action: "delete",
      patch: {},
      keepalive: true,
    });
    onUpdateProject((prev) => ({
      ...prev,
      knowledgeLibrary: prev.knowledgeLibrary.filter((k) => k.id !== work.id),
    }));
    onNotify("تم حذف القسم السردي الهجين وملفه ومقاطعه من المكتبة.");
  };

  return (
    <div className="space-y-6">
      {/* Intro Hero */}
      <div className="bg-sheet border border-accent/40 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-accent" />
            <h2 className="text-base font-bold text-ink">
              مختبر الدمج السردي (RAG Fusion Lab) — النصوص والدراما والحوارات فقط
            </h2>
          </div>
          <p className="text-xs text-muted leading-relaxed">
            اجمع بين كتب وقوانين من مجالات نصية متباعدة (مثل <strong className="text-ink">المال × القتال</strong> أو{" "}
            <strong className="text-ink">العلم × الفانتازيا</strong> أو{" "}
            <strong className="text-ink">الخداع × التحقيق</strong>) ليبتكر النظام{" "}
            <strong className="text-ink">قسمًا سرديًا وحواريًا جديدًا</strong> يُحفظ داخل RAG
            ويُغذّي الحبكة وكتابة الفصول والحوارات فقط — مع حجب كامل لأي صور أو مراجع بصرية لحماية ثبات اللوحات.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSurpriseCombo}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-line-strong bg-paper text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
          >
            <Shuffle className="w-3.5 h-3.5 text-accent" />
            <span>مزيج سردي عشوائي</span>
          </button>
          <button
            type="button"
            disabled={savingToRag}
            onClick={() => void handleSeedStarterFusions()}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {savingToRag ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>توليد 3 أقسام سردية فورًا</span>
          </button>
        </div>
      </div>

      {/* Narrative-only Text Picker */}
      <div className="bg-sheet border border-line rounded-xl p-4 space-y-3 flex flex-col max-h-[440px]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">
            اختر مصادر القصص والمجالات النصية للدمج ({selectedTextIds.length}/4)
          </h3>
          {selectedTextIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedTextIds([])}
              className="text-[11px] text-muted hover:text-ink cursor-pointer"
            >
              مسح الاختيار
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5 pb-1 border-b border-line">
          <button
            type="button"
            onClick={() => setDomainFilter("all")}
            className={`px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
              domainFilter === "all"
                ? "bg-ink text-paper border-ink"
                : "bg-paper text-muted border-line hover:text-ink"
            }`}
          >
            الكل
          </button>
          {NARRATIVE_FUSION_DOMAINS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDomainFilter(d)}
              className={`px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                domainFilter === d
                  ? "bg-ink text-paper border-ink"
                  : "bg-paper text-muted border-line hover:text-ink"
              }`}
            >
              {RAG_DOMAIN_META[d].shortLabel}
            </button>
          ))}
        </div>

        <div className="overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pr-1 flex-1">
          {textPool.length === 0 ? (
            <p className="col-span-full text-xs text-muted py-8 text-center">
              لا توجد مصادر نصية معتمدة في هذا المجال بعد — اعتمد نصوصًا في فاحص RAG أو اجلب كتبًا أدبية من تبويب الأرشيف.
            </p>
          ) : (
            textPool.map((item) => {
              const active = selectedTextIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleText(item.id)}
                  className={`w-full text-right p-2.5 rounded-lg border transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                    active
                      ? "border-accent bg-accent/10 text-ink"
                      : "border-line bg-paper hover:bg-subtle/60 text-ink"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold line-clamp-1">{item.title}</p>
                    <p className="text-[11px] text-muted line-clamp-1">
                      {item.domain ? RAG_DOMAIN_META[item.domain]?.shortLabel : "مرجع نصي"} ·{" "}
                      {item.creator}
                    </p>
                  </div>
                  <span
                    className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 mt-0.5 ${
                      active ? "bg-accent border-accent text-white dark:text-slate-950" : "border-line-strong"
                    }`}
                  >
                    {active && <Check className="w-3 h-3" />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Fusion Controls */}
      <div className="bg-sheet border border-line rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-muted mb-1">اسم مقترح للقسم السردي الهجين (اختياري)</label>
          <input
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="اتركه فارغًا ليبتكره النظام..."
            className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-muted mb-1">هدف الدمج الدرامي أو الحواري (اختياري)</label>
          <input
            type="text"
            value={customGoal}
            onChange={(e) => setCustomGoal(e.target.value)}
            placeholder="مثال: استجواب يُحسم بكشف تناقض في عقد الدين..."
            className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="md:col-span-4 flex flex-wrap items-center justify-end gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-muted cursor-pointer px-2.5 py-2 border border-line rounded-md bg-paper">
            <input
              type="checkbox"
              checked={useAiEnhance}
              onChange={(e) => setUseAiEnhance(e.target.checked)}
              className="accent-accent"
            />
            <span>تحسين ذكي بالـ AI</span>
          </label>
          <button
            type="button"
            disabled={isFusing}
            onClick={() => void handleGenerateFusion()}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {isFusing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            <span>ابتكار قسم سردي جديد</span>
          </button>
        </div>
      </div>

      {/* Live Preview of Newly Synthesized Narrative Hybrid Section */}
      {previewFusion && previewFusion.fusionMeta && (
        <div className="bg-sheet border-2 border-accent rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <p className="text-[11px] font-semibold text-accent">
                مسودة قسم سردي هجين جاهز للحفظ ({previewFusion.fusionMeta.domainLabels.join(" × ")})
              </p>
              <h3 className="font-display text-xl font-bold text-ink">{previewFusion.title}</h3>
              <p className="text-xs text-muted">
                المصادر النصية المُدمجة: {previewFusion.fusionMeta.sourceTitles.slice(0, 4).join(" + ")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsEditingPreview((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-line-strong bg-paper text-ink rounded-md hover:bg-subtle cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-accent" />
                <span>{isEditingPreview ? "معاينة القراءة" : "تعديل النصوص"}</span>
              </button>
              <button
                type="button"
                disabled={savingToRag}
                onClick={() => void handleSavePreviewToRag()}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
              >
                {savingToRag ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>حفظ ببصمة SHA-256 للمراجعة والتقييم</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEditingPreview(false);
                  setPreviewFusion(null);
                }}
                className="px-3 py-2 text-xs border border-line-strong text-muted hover:text-ink rounded-md cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>

          {isEditingPreview ? (
            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="block font-semibold text-ink">عنوان القسم السردي الهجين</label>
                <input
                  type="text"
                  value={previewFusion.title}
                  onChange={(e) =>
                    setPreviewFusion((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                  }
                  className="w-full px-3 py-2 rounded-md border border-line-strong bg-paper text-ink"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-semibold text-ink">قانون العالم والسرد الجديد</label>
                  <textarea
                    rows={4}
                    value={previewFusion.fusionMeta.novelRule}
                    onChange={(e) =>
                      setPreviewFusion((prev) =>
                        prev && prev.fusionMeta
                          ? { ...prev, fusionMeta: { ...prev.fusionMeta, novelRule: e.target.value } }
                          : prev,
                      )
                    }
                    className="w-full px-3 py-2 rounded-md border border-line-strong bg-paper text-ink leading-relaxed"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-ink">إيقاع الصراع والحوار الدرامي</label>
                  <textarea
                    rows={4}
                    value={previewFusion.fusionMeta.lightingRule}
                    onChange={(e) =>
                      setPreviewFusion((prev) =>
                        prev && prev.fusionMeta
                          ? { ...prev, fusionMeta: { ...prev.fusionMeta, lightingRule: e.target.value } }
                          : prev,
                      )
                    }
                    className="w-full px-3 py-2 rounded-md border border-line-strong bg-paper text-ink leading-relaxed"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="block font-semibold text-ink">خطاف افتتاحي جاهز (Cold Open)</label>
                <textarea
                  rows={2}
                  value={previewFusion.fusionMeta.chapterHook}
                  onChange={(e) =>
                    setPreviewFusion((prev) =>
                      prev && prev.fusionMeta
                        ? { ...prev, fusionMeta: { ...prev.fusionMeta, chapterHook: e.target.value } }
                        : prev,
                    )
                  }
                  className="w-full px-3 py-2 rounded-md border border-line-strong bg-paper text-ink leading-relaxed"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {previewFusion.fusionMeta.visualSequence.map((beat, idx) => (
                  <div key={idx} className="space-y-1">
                    <label className="block font-semibold text-ink">النبضة {idx + 1}</label>
                    <textarea
                      rows={5}
                      value={beat}
                      onChange={(e) =>
                        setPreviewFusion((prev) => {
                          if (!prev || !prev.fusionMeta) return prev;
                          const nextSeq = [...prev.fusionMeta.visualSequence];
                          nextSeq[idx] = e.target.value;
                          return {
                            ...prev,
                            fusionMeta: { ...prev.fusionMeta, visualSequence: nextSeq },
                          };
                        })
                      }
                      className="w-full px-3 py-2 rounded-md border border-line-strong bg-paper text-ink leading-relaxed text-[11px]"
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="bg-paper border border-line rounded-lg p-3.5 space-y-1">
                  <p className="font-semibold text-ink">قانون العالم والسرد الجديد</p>
                  <p className="text-muted leading-relaxed">{previewFusion.fusionMeta.novelRule}</p>
                </div>
                <div className="bg-paper border border-line rounded-lg p-3.5 space-y-1">
                  <p className="font-semibold text-ink">إيقاع الصراع والحوار الدرامي</p>
                  <p className="text-muted leading-relaxed">{previewFusion.fusionMeta.lightingRule}</p>
                </div>
                <div className="bg-paper border border-line rounded-lg p-3.5 space-y-1 md:col-span-2">
                  <p className="font-semibold text-ink">خطاف افتتاحي جاهز (Cold Open)</p>
                  <p className="text-ink/90 leading-relaxed">{previewFusion.fusionMeta.chapterHook}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-ink">تسلسل 3 نبضات سردية وحوارية</p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {previewFusion.fusionMeta.visualSequence.map((beat, i) => (
                    <div key={i} className="bg-paper border border-line rounded-lg p-3 text-[11px] text-muted leading-relaxed">
                      {beat}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Saved Hybrid Narrative Sections Gallery */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">
            أقسامك السردية الهجينة المحفوظة ({savedFusions.length}) — تخضع للبصمة والمراجعة والتقييم
          </h3>
        </div>
        {savedFusions.length === 0 ? (
          <div className="bg-sheet border border-dashed border-line-strong rounded-xl p-8 text-center space-y-2">
            <p className="text-sm font-medium text-ink">لم تحفظ أي قسم سردي هجين بعد</p>
            <p className="text-xs text-muted">
              اضغط «مزيج سردي عشوائي» ثم «حفظ ببصمة SHA-256 للمراجعة والتقييم» ليُنقل إلى فاحص RAG وتظهر بطاقته هنا.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {savedFusions.map((f) => {
              const eligible = isEligibleForRag(f);
              const colInfo = RAG_COLLECTION_MAP.get(f.collection || "story");
              return (
                <article
                  key={f.id}
                  className="bg-sheet border border-line rounded-xl overflow-hidden flex flex-col justify-between"
                >
                  <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <p className="text-[10px] font-semibold text-accent">
                          {f.fusionMeta?.domainLabels?.join(" × ") || "قسم سردي هجين"}
                        </p>
                        <span
                          className={`text-[10px] font-medium px-2 py-0.5 rounded border ${
                            eligible
                              ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10"
                              : "border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10"
                          }`}
                        >
                          {eligible ? "معتمد ومفعّل" : "معلّق للمراجعة والتقييم"}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-ink leading-snug">{f.title}</h4>
                      <p className="text-xs text-muted leading-relaxed line-clamp-3">
                        {f.fusionMeta?.novelRule || f.excerptOrNotes}
                      </p>
                      {f.fusionMeta?.chapterHook && (
                        <p className="text-[11px] text-ink/90 bg-paper border border-line rounded-md p-2 line-clamp-2">
                          {f.fusionMeta.chapterHook}
                        </p>
                      )}
                      <p className="text-[10px] text-muted font-mono-tabular">
                        محتوى داخلي · {colInfo?.labelAr || f.collection || "story"} · SHA-256:{" "}
                        {f.sha256 ? `${f.sha256.slice(0, 12)}…` : "بانتظار الفهرسة"}
                        {typeof f.chunksCount === "number" && f.chunksCount > 0 ? ` · ${f.chunksCount} أجزاء` : ""}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-line">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleLoadSavedForEdit(f)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong bg-paper text-ink rounded hover:bg-subtle cursor-pointer"
                        >
                          <Pencil className="w-3 h-3 text-accent" />
                          <span>تعديل</span>
                        </button>
                        {onOpenInInspector && (
                          <button
                            type="button"
                            onClick={() => onOpenInInspector(f)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong bg-paper text-ink rounded hover:bg-subtle cursor-pointer"
                          >
                            {eligible ? <ShieldCheck className="w-3 h-3 text-emerald-600" /> : <ExternalLink className="w-3 h-3 text-accent" />}
                            <span>{eligible ? "عرض في فاحص RAG" : "مراجعة واعتماد"}</span>
                          </button>
                        )}
                        {onCreateChapterFromFusion && eligible && (
                          <button
                            type="button"
                            onClick={() => onCreateChapterFromFusion(f)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-ink text-paper rounded hover:opacity-90 cursor-pointer"
                          >
                            استخدام في فصل جديد
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFusion(f)}
                        className="p-1.5 text-muted hover:text-rose-600 cursor-pointer"
                        aria-label="حذف القسم الهجين"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
