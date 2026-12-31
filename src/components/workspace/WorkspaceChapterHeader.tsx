import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Loader2,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { resolveActiveOutfitForChapter } from "../../lib/chapterAutoBinder";
import type { computeChapterPresenceSummary } from "../../lib/draftBeatNormalizer";
import { isEligibleForRag } from "../../lib/knowledgeRag";
import { formatChapterLabel } from "../../lib/prologueEngine";
import { computeChapterReadiness, detectStalePanels } from "../../lib/studioCraftUpgrade";
import type { ChapterEntry, CharacterEntry, EnvironmentEntry, StudioProject } from "../../types/studio";

type ChapterPresenceSummary = ReturnType<typeof computeChapterPresenceSummary>;

export type WorkspaceStageTab = "script" | "storyboard";

interface WorkspaceChapterHeaderProps {
  project: StudioProject;
  chapter: ChapterEntry;
  stageTab: WorkspaceStageTab;
  isQuickMode: boolean;
  busyAction: string | null;
  generatingPortraitCharId: string | null;
  generatingEnvRefId: string | null;
  activeProviderId: string;
  activeTextModel: string;
  activeImageProviderId: string;
  activeImageModel: string;
  chapterHasDraft: boolean;
  chapterPresence: ChapterPresenceSummary | null;
  chapterCharacters: CharacterEntry[];
  chapterEnvironments: EnvironmentEntry[];
  affectedDownstream: ChapterEntry[];
  showCastAndEnvsDrawer: boolean;
  onToggleCastAndEnvsDrawer: () => void;
  onChangeStageTab: (tab: WorkspaceStageTab) => void;
  onChangeUiMode?: (mode: "quick" | "advanced") => void;
  onChangeNarrativeTone: (mode: StudioProject["narrativeToneMode"]) => void;
  onCancelActiveRun: () => void;
  onGenerateAllMissingPortraits: () => void;
  onGenerateAllMissingEnvs: () => void;
  onGenerateCharacterPortrait: (charId: string) => void;
  onGenerateEnvRef: (envId: string) => void;
  onQuickProduceChapter: () => void;
  onOpenProviders: () => void;
  onOpenAutomation?: () => void;
}

export function WorkspaceChapterHeader({
  project,
  chapter,
  stageTab,
  isQuickMode,
  busyAction,
  generatingPortraitCharId,
  generatingEnvRefId,
  activeProviderId,
  activeTextModel,
  activeImageProviderId,
  activeImageModel,
  chapterHasDraft,
  chapterPresence,
  chapterCharacters,
  chapterEnvironments,
  affectedDownstream,
  showCastAndEnvsDrawer,
  onToggleCastAndEnvsDrawer,
  onChangeStageTab,
  onChangeUiMode,
  onChangeNarrativeTone,
  onCancelActiveRun,
  onGenerateAllMissingPortraits,
  onGenerateAllMissingEnvs,
  onGenerateCharacterPortrait,
  onGenerateEnvRef,
  onQuickProduceChapter,
  onOpenProviders,
  onOpenAutomation,
}: WorkspaceChapterHeaderProps) {
  const readiness = computeChapterReadiness(project, chapter);
  const stale = detectStalePanels(project, chapter);
  const eligibleRagCount = project.knowledgeLibrary.filter((k) => isEligibleForRag(k)).length;

  return (
    <div className="bg-sheet border border-line rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-muted">
            <span>{chapter.arcName}</span>
            <span aria-hidden="true" className="mx-2">·</span>
            <span className="tabular-nums">{formatChapterLabel(chapter)}</span>
            {chapter.latestSnapshot && (
              <>
                <span aria-hidden="true" className="mx-2">·</span>
                <span className="font-mono-tabular">{chapter.latestSnapshot.id}</span>
              </>
            )}
          </p>
          <h1 className="font-display text-3xl font-bold text-ink mt-1">{chapter.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-paper border border-line rounded-lg text-muted"
            title="يتكيف أسلوب السرد تلقائيًا مع نوع قصتك، أو اختر أسلوبًا محددًا"
          >
            <span>نبرة السرد:</span>
            <select
              aria-label="أسلوب السرد المتكيف"
              value={project.narrativeToneMode || "auto"}
              onChange={(e) => onChangeNarrativeTone(e.target.value as StudioProject["narrativeToneMode"])}
              className="bg-transparent text-ink font-medium focus:outline-none cursor-pointer"
            >
              <option value="auto">متكيف تلقائيًا مع القصة</option>
              <option value="noir-investigation">تحقيق ونوار أدبي</option>
              <option value="psychological-thriller">تشويق نفسي مكثف</option>
              <option value="dark-fantasy">فانتازيا داكنة</option>
              <option value="human-drama">دراما إنسانية</option>
              <option value="scifi-system">خيال علمي ونظام</option>
            </select>
          </label>
          {busyAction && (
            <button
              type="button"
              onClick={onCancelActiveRun}
              className="px-3 py-1.5 text-xs font-medium bg-red-700 text-white rounded-md hover:bg-red-800 cursor-pointer whitespace-nowrap"
            >
              إلغاء المهمة الجارية
            </button>
          )}
          {onChangeUiMode && (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-subtle rounded-lg max-w-full" aria-label="وضع الواجهة">
              <button
                type="button"
                onClick={() => onChangeUiMode("quick")}
                className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  isQuickMode ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-accent" />
                <span>الوضع السريع</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeUiMode("advanced")}
                className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  !isQuickMode ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>الوضع المتقدم</span>
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-subtle rounded-lg max-w-full" role="tablist" aria-label="مراحل تحرير الفصل">
            <button
              type="button"
              role="tab"
              aria-selected={stageTab === "script"}
              onClick={() => onChangeStageTab("script")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                stageTab === "script" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              1. الخطة والمسودة
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stageTab === "storyboard"}
              onClick={() => onChangeStageTab("storyboard")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                stageTab === "storyboard" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              2. اللوحات والتركيب
            </button>
          </div>
        </div>
      </div>

      {/* 1-Click Automated Chapter Pipeline & Chapter Character/Outfit Reference Strip */}
      <div className="p-3.5 bg-paper border border-line rounded-lg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-ink">
              التسلسل المعتمد للفصل {chapter.number}: خطة ← مسودة مهيكلة ← قفل المراجع والمقتنيات ← صور المراجع ← اللوحات والحوار ← الرسم
            </p>
            <p className="text-[11px] text-muted mt-0.5">
              {chapterHasDraft
                ? `تم قفل الحضور: ${chapterCharacters.length} شخصية حاضرة${
                    (chapterPresence?.offscreenCharacterNames.length || 0) > 0
                      ? ` · استُبعد ${chapterPresence!.offscreenCharacterNames.length} مذكور خارج الكادر (${chapterPresence!.offscreenCharacterNames.join("، ")})`
                      : ""
                  } · ${chapterEnvironments.length} موقع.`
                : "أنشئ المسودة المهيكلة أولًا قبل توليد صور الشخصيات أو المواقع لتفادي توليد شخصيات غير حاضرة."}
            </p>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] pt-1.5 mt-1.5 border-t border-line/70 tabular-nums">
              <span className="font-medium text-ink">
                جاهزية الفصل: {readiness.readyToRender ? "جاهز للرسم" : `مرحلة ${readiness.stageStep}/5`}
              </span>
              <span className="text-muted">·</span>
              <span className="text-muted">
                الشخصيات {readiness.presentCharsReady}/{readiness.presentCharsTotal}
              </span>
              <span className="text-muted">·</span>
              <span className="text-muted">
                المواقع {readiness.envsReady}/{readiness.envsTotal}
              </span>
              {readiness.subLandmarksTotal > 0 && (
                <>
                  <span className="text-muted">·</span>
                  <span className="text-muted">
                    المعالم الفرعية {readiness.subLandmarksReady}/{readiness.subLandmarksTotal}
                  </span>
                </>
              )}
              {stale.length > 0 && (
                <>
                  <span className="text-muted">·</span>
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    {stale.length} لوحة قديمة بعد تعديل مرجع/مسودة (لوحة {stale.map((s) => s.orderIndex).slice(0, 4).join("، ")})
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {chapterCharacters.some((c) => !c.portraitUrl) && (
              <button
                type="button"
                disabled={busyAction !== null || generatingPortraitCharId !== null || generatingEnvRefId !== null}
                onClick={onGenerateAllMissingPortraits}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-55 cursor-pointer whitespace-nowrap ${
                  !chapterHasDraft ? "opacity-65" : ""
                }`}
              >
                {busyAction === "portraits-batch" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5" />
                )}
                <span>توليد صور الشخصيات الحاضرة فقط</span>
              </button>
            )}
            {chapterEnvironments.some((e) => !e.referenceUrl) && (
              <button
                type="button"
                disabled={busyAction !== null || generatingPortraitCharId !== null || generatingEnvRefId !== null}
                onClick={onGenerateAllMissingEnvs}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle disabled:opacity-55 cursor-pointer whitespace-nowrap"
              >
                {busyAction === "envs-batch" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5" />
                )}
                <span>توليد صور المواقع الناقصة</span>
              </button>
            )}
            {onOpenAutomation && (
              <button
                type="button"
                onClick={onOpenAutomation}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer whitespace-nowrap"
              >
                <Bot className="w-3.5 h-3.5 text-accent" />
                <span>قسم الأتمتة وتلجرام</span>
              </button>
            )}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onQuickProduceChapter}
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {busyAction === "quick-produce" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {chapter.panels.length > 0 ? "تحديث وتوليد الفصل تلقائيًا" : "تجهيز الفصل كاملًا تلقائيًا"}
              </span>
            </button>
          </div>
        </div>

        {(chapterCharacters.length > 0 || chapterEnvironments.length > 0) && (
          <div className="pt-2 border-t border-line/70">
            <button
              type="button"
              onClick={onToggleCastAndEnvsDrawer}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink cursor-pointer"
            >
              {showCastAndEnvsDrawer ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span className="tabular-nums">
                {showCastAndEnvsDrawer ? "إخفاء" : "إظهار"} طاقم ومواقع الفصل ({chapterCharacters.length} شخصيات · {chapterEnvironments.length} مواقع)
              </span>
            </button>
          </div>
        )}

        {showCastAndEnvsDrawer && chapterCharacters.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/70 text-[11px]">
            <span className="text-muted font-medium">طاقم الفصل {chapter.number}:</span>
            {chapterCharacters.map((c) => {
              const activeOutfit = resolveActiveOutfitForChapter(project.outfits, c.id, chapter.number);
              return (
                <div key={c.id} className="flex items-center gap-2 px-2 py-1 rounded border border-line bg-sheet">
                  {c.portraitUrl ? (
                    <img
                      src={c.portraitUrl}
                      alt={c.canonicalName}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 rounded object-cover object-top border border-line shrink-0"
                    />
                  ) : null}
                  <span className="font-semibold text-ink">{c.canonicalName}</span>
                  {activeOutfit && <span className="text-muted">({activeOutfit.label})</span>}
                  <button
                    type="button"
                    disabled={generatingPortraitCharId !== null || generatingEnvRefId !== null || busyAction !== null}
                    onClick={() => onGenerateCharacterPortrait(c.id)}
                    className="px-1.5 py-0.5 text-[10px] font-medium bg-paper border border-line-strong text-accent rounded hover:bg-subtle disabled:opacity-50 cursor-pointer"
                  >
                    {generatingPortraitCharId === c.id ? "جاري..." : c.portraitUrl ? "إعادة توليد" : "توليد ورقة زوايا"}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {showCastAndEnvsDrawer && chapterEnvironments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/50 text-[11px]">
            <span className="text-muted font-medium">مواقع الفصل {chapter.number}:</span>
            {chapterEnvironments.map((env) => (
              <div key={env.id} className="flex items-center gap-2 px-2 py-1 rounded border border-line bg-sheet">
                {env.referenceUrl && (
                  <img
                    src={env.referenceUrl}
                    alt={env.name}
                    referrerPolicy="no-referrer"
                    className="w-6 h-4 rounded object-cover border border-line shrink-0"
                  />
                )}
                <span className="font-semibold text-ink">{env.name}</span>
                <button
                  type="button"
                  disabled={generatingPortraitCharId !== null || generatingEnvRefId !== null || busyAction !== null}
                  onClick={() => onGenerateEnvRef(env.id)}
                  className="px-1.5 py-0.5 text-[10px] font-medium bg-paper border border-line-strong text-accent rounded hover:bg-subtle disabled:opacity-50 cursor-pointer"
                >
                  {generatingEnvRefId === env.id ? "جاري..." : env.referenceUrl ? "إعادة توليد" : "توليد صورة الموقع"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <div className="flex flex-wrap items-center gap-2">
          <span>مزود النص:</span>
          <button
            type="button"
            onClick={onOpenProviders}
            className="px-2 py-0.5 font-mono-tabular bg-paper border border-line-strong rounded text-accent hover:bg-subtle cursor-pointer"
          >
            {activeProviderId} / {activeTextModel}
          </button>
          <span>· مزود الرسم:</span>
          <button
            type="button"
            onClick={onOpenProviders}
            className="px-2 py-0.5 font-mono-tabular bg-paper border border-line-strong rounded text-ink hover:bg-subtle cursor-pointer max-w-full truncate"
          >
            {activeImageProviderId}
            {activeImageModel ? ` (${activeImageModel})` : ""}
          </button>
          {!isQuickMode && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                مراجع معرفة معتمدة (RAG):{" "}
                <span className="tabular-nums text-ink">{eligibleRagCount}</span>
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenProviders}
          className="px-2.5 py-1 text-[11px] font-medium border border-line-strong text-ink rounded hover:bg-subtle cursor-pointer"
        >
          تحديد المزود والنموذج
        </button>
      </div>

      {affectedDownstream.length > 0 && (
        <div className="flex items-start gap-2.5 p-3 text-xs bg-amber-500/10 border border-amber-600/30 rounded-md text-amber-900 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <p>
            عُدّل هذا الفصل بعد اعتماده كـ Canon. الفصول اللاحقة التي قد تتأثر:{" "}
            <span className="font-semibold">
              {affectedDownstream.map((c) => `الفصل ${c.number}`).join("، ")}
            </span>
            . راجع الاستمرارية أو اعتمد Snapshot جديدًا.
          </p>
        </div>
      )}
    </div>
  );
}
