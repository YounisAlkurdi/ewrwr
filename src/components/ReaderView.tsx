import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Monitor,
  Smartphone,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ASSET_COVER_CH1 } from "../data/seedProject";
import { getBubbleDisplayText } from "../lib/bilingualBubbles";
import { resolveChapterSize } from "../lib/promptCompiler";
import { computeWebtoonBubblePlan } from "../lib/manhwaBalloonPath";
import { derivePanelDirectionDefaults, getChapterLengthTier } from "../lib/smartChapterDirector";
import { resolveChapterReactionStickers } from "../lib/reactionStickers";
import {
  formatChapterLabel,
  sortChaptersChronologically,
} from "../lib/prologueEngine";
import {
  analyzeScrollFoldAndRhythm,
  buildLutCssFilter,
  inferSceneColorScriptLocal,
  inferSceneLightVectorLocal,
  LIGHT_DIRECTION_LABELS_AR,
} from "../lib/artDirectionEngine";
import {
  buildProGutterHeightPx,
  resolveCrossGutterAtmosphereCss,
} from "../lib/studioCraftUpgrade";
import type {
  ChapterStandardSize,
  LanguageMode,
  ScreenOverlaySpec,
  StoryboardPanel,
  StudioProject,
  TimelineMode,
} from "../types/studio";
import { ComicalPanelOverlay } from "./ComicalPanelOverlay";
import { MangaEffectsLayer } from "./MangaEffectsLayer";
import { PaperGrainOverlay } from "./PaperGrainOverlay";
import { SafeImage } from "./SafeImage";
import { SurfaceGroundingOverlay } from "./SurfaceGroundingOverlay";

interface ReaderViewProps {
  project: StudioProject;
  onChangeLanguageMode?: (mode: LanguageMode) => void;
}

type ReadMode = "vertical" | "paged";
type DirectionMode = "rtl" | "ltr";
type CanvasTheme = "white" | "dark" | "sepia";
type InkFinish = "native" | "naver-cool" | "dramatic-ink" | "manga-halftone";

function getArtFilterClass(finish: InkFinish): string {
  switch (finish) {
    case "naver-cool":
      return "contrast-[1.06] saturate-[0.9] brightness-[0.97]";
    case "dramatic-ink":
      return "contrast-[1.2] saturate-[0.82] brightness-[0.94]";
    case "manga-halftone":
      return "grayscale contrast-[1.32] brightness-[1.04]";
    case "native":
    default:
      return "";
  }
}

type StripHeightPreset = "auto" | "tall-1-2" | "splash-5-12" | "standard-9-16";

function getPanelAspectClass(
  format?: StoryboardPanel["panelFormat"],
  chapterSize?: ChapterStandardSize,
  heightPreset: StripHeightPreset = "auto",
): string {
  if (heightPreset === "tall-1-2" && (!format || format === "vertical" || format === "tall" || format === "splash")) {
    return "aspect-[1/2]";
  }
  if (heightPreset === "splash-5-12" && (!format || format === "vertical" || format === "tall" || format === "splash")) {
    return "aspect-[5/12]";
  }
  if (heightPreset === "standard-9-16" && (!format || format === "vertical" || format === "tall" || format === "splash")) {
    return "aspect-[9/16]";
  }
  switch (format) {
    case "tall":
      return "aspect-[1/2]";
    case "splash":
      return "aspect-[5/12]";
    case "portrait":
      return "aspect-[3/4]";
    case "square":
      return "aspect-square";
    case "wide":
      return "aspect-[16/9]";
    case "vertical":
    default:
      return resolveChapterSize(chapterSize).aspectClass;
  }
}

function getGutterClass(gutter?: StoryboardPanel["gutterAfter"]): string {
  switch (gutter) {
    case "none":
      return "mt-0";
    case "tight":
      return "mt-2";
    case "dramatic":
      return "mt-20";
    case "normal":
    default:
      return "mt-8";
  }
}

function getCanvasColors(theme: CanvasTheme) {
  if (theme === "dark") {
    return {
      bg: "bg-[#0a0d12]",
      text: "text-slate-100",
      muted: "text-slate-400",
      frameBorder: "border-slate-800",
      dividerVia: "via-slate-700/70",
    };
  }
  if (theme === "sepia") {
    return {
      bg: "bg-[#f7f1e3]",
      text: "text-[#2c2218]",
      muted: "text-[#6b5a45]",
      frameBorder: "border-[#dfd3bc]",
      dividerVia: "via-[#b8a58a]/60",
    };
  }
  return {
    bg: "bg-white",
    text: "text-slate-900",
    muted: "text-slate-500",
    frameBorder: "border-slate-200",
    dividerVia: "via-slate-300",
  };
}

function renderPanelBubbles(
  panel: StoryboardPanel,
  theme: CanvasTheme,
  paperGrain = 0.045,
  languageMode: LanguageMode = "ar",
  timelineMode?: TimelineMode,
) {
  return (
    <>
      <SurfaceGroundingOverlay surfaces={panel.detectedSurfaces} />
      <ComicalPanelOverlay
        bubbles={panel.bubbles}
        screenOverlays={panel.screenOverlays}
        reactionStickers={panel.reactionStickers}
        panelMood={panel.colorMood}
        panelLighting={panel.lighting}
        panelAction={panel.action}
        panelTimelineMode={timelineMode ?? panel.timelineMode}
        languageMode={languageMode}
        theme={theme}
      />
      <PaperGrainOverlay enabled={paperGrain > 0} opacity={paperGrain} />
    </>
  );
}

export function ReaderView({ project, onChangeLanguageMode }: ReaderViewProps) {
  const orderedChapters = sortChaptersChronologically(project.chapters);
  const chaptersWithPanels = orderedChapters.filter((c) => c.panels.length > 0);
  const [selectedChapterId, setSelectedChapterId] = useState(
    chaptersWithPanels[0]?.id || orderedChapters[0]?.id || "",
  );

  useEffect(() => {
    const firstWithPanels = orderedChapters.find((c) => c.panels.length > 0);
    setSelectedChapterId(firstWithPanels?.id || orderedChapters[0]?.id || "");
  }, [project.id]);
  const [readingLang, setReadingLang] = useState<LanguageMode>(project.activeLanguageMode || "ar");
  useEffect(() => {
    setReadingLang(project.activeLanguageMode || "ar");
  }, [project.id, project.activeLanguageMode]);

  const handleSelectLanguage = (nextLang: LanguageMode) => {
    setReadingLang(nextLang);
    onChangeLanguageMode?.(nextLang);
  };

  const [mode, setMode] = useState<ReadMode>("vertical");
  const [dirMode, setDirMode] = useState<DirectionMode>("rtl");
  const [canvasTheme, setCanvasTheme] = useState<CanvasTheme>("dark");
  const [inkFinish, setInkFinish] = useState<InkFinish>("naver-cool");
  const [stripHeight, setStripHeight] = useState<StripHeightPreset>("auto");
  const [mobileFrame, setMobileFrame] = useState(false);
  const [showDrafts, setShowDrafts] = useState(true);
  const [publicPreview, setPublicPreview] = useState(false);
  const [showFoldQa, setShowFoldQa] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const [scrollPct, setScrollPct] = useState(0);
  const [naturalDimsById, setNaturalDimsById] = useState<Record<string, { w: number; h: number }>>({});

  const resolveNaturalPanelRatio = (p: StoryboardPanel): number | null => {
    const dims =
      p.naturalWidth && p.naturalHeight
        ? { w: p.naturalWidth, h: p.naturalHeight }
        : naturalDimsById[p.id];
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return dims.w / dims.h;
  };

  const chapterIndex = orderedChapters.findIndex((c) => c.id === selectedChapterId);
  const chapter =
    (chapterIndex >= 0 ? orderedChapters[chapterIndex] : orderedChapters[0]) || null;
  const effectiveChapterCover =
    chapter?.coverImageUrl &&
    !(project.seriesCoverUrl && chapter.coverImageUrl === ASSET_COVER_CH1)
      ? chapter.coverImageUrl
      : project.seriesCoverUrl || chapter?.coverImageUrl || null;
  const nextChapter =
    chapter && chapterIndex >= 0 && chapterIndex < orderedChapters.length - 1
      ? orderedChapters[chapterIndex + 1]
      : null;

  const panels = chapter
    ? chapter.panels.filter(
        (p) => (publicPreview ? true : showDrafts) || p.approvalStatus === "approved",
      )
    : [];

  const storageKey = `sifr-read-pos-${project.id}-${chapter?.id}`;

  useEffect(() => {
    if (!chapter) return;
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const idx = Number(saved);
      if (!Number.isNaN(idx) && idx >= 0 && idx < panels.length) {
        setPageIdx(idx);
        return;
      }
    }
    setPageIdx(0);
  }, [storageKey, chapter, panels.length]);

  useEffect(() => {
    if (!chapter) return;
    localStorage.setItem(storageKey, String(pageIdx));
  }, [pageIdx, storageKey, chapter]);

  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      if (max <= 0) {
        setScrollPct(100);
        return;
      }
      setScrollPct(Math.min(100, Math.max(0, Math.round((window.scrollY / max) * 100))));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [mode, selectedChapterId, panels.length]);

  const activePanel = panels[pageIdx] || panels[0];
  const theme = getCanvasColors(canvasTheme);

  const handleNextPage = () => setPageIdx((i) => Math.min(panels.length - 1, i + 1));
  const handlePrevPage = () => setPageIdx((i) => Math.max(0, i - 1));

  useEffect(() => {
    if (mode !== "paged" || panels.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (dirMode === "rtl") handleNextPage();
        else handlePrevPage();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (dirMode === "rtl") handlePrevPage();
        else handleNextPage();
      } else if (e.key === " ") {
        e.preventDefault();
        handleNextPage();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, dirMode, panels.length]);

  const handleJumpChapter = (chId: string) => {
    setSelectedChapterId(chId);
    setPageIdx(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="min-h-[calc(100vh-120px)]">
      {/* Thin Sticky Reading Progress Bar */}
      <div className="sticky top-0 z-20 h-1 w-full bg-subtle/60 backdrop-blur-sm">
        <div
          className="h-full bg-accent transition-[width] duration-150"
          style={{
            width: `${
              mode === "paged" && panels.length > 0
                ? Math.round(((pageIdx + 1) / panels.length) * 100)
                : scrollPct
            }%`,
          }}
        />
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-8 pt-6 pb-4">
        {/* Compact Reader Bar */}
        <div className="bg-sheet border border-line rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-5 h-5 text-accent shrink-0" />
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-ink leading-tight truncate">
                {publicPreview
                  ? `${project.title} — قراءة الفصل`
                  : "القارئ الداخلي"}
              </h1>
              {!publicPreview && (
                <p className="text-[11px] text-muted truncate tabular-nums">
                  {panels.length} لوحة متسلسلة · ~{(Math.max(1, Math.round((panels.length * 580) / 500)) * 500).toLocaleString("en-US")}px · ~{getChapterLengthTier(panels.length).readingTimeAr}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={chapter?.id || ""}
              onChange={(e) => handleJumpChapter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-paper border border-line-strong rounded-md text-ink"
            >
              {orderedChapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {formatChapterLabel(c)}: {c.title}
                  {!publicPreview ? ` (${c.status === "canon" ? "معتمد" : "مسودة"})` : ""}
                </option>
              ))}
            </select>

            {/* Reading Mode */}
            <div className="flex items-center gap-0.5 p-0.5 bg-subtle rounded-lg">
              <button
                type="button"
                onClick={() => setMode("vertical")}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  mode === "vertical"
                    ? "bg-sheet text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                ويب تون عمودي
              </button>
              <button
                type="button"
                onClick={() => setMode("paged")}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  mode === "paged"
                    ? "bg-sheet text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                صفحات مانهوا
              </button>
            </div>

            {/* Bilingual Speech Bubble Language Switcher */}
            <div
              role="group"
              aria-label="لغة الفقاعات"
              title="تبديل لغة الحوارات والفقاعات (عربي / إنجليزي / ثنائي)"
              className="flex items-center gap-0.5 p-0.5 bg-subtle rounded-lg"
            >
              {(
                [
                  { id: "ar" as const, label: "عربي" },
                  { id: "en" as const, label: "EN" },
                  { id: "both" as const, label: "عربي+EN" },
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={readingLang === opt.id}
                  onClick={() => handleSelectLanguage(opt.id)}
                  className={`px-2 py-1 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                    readingLang === opt.id
                      ? "bg-accent text-white dark:text-slate-950 shadow-sm"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Canvas Background Theme */}
            <div className="flex items-center gap-1 p-1 bg-subtle rounded-lg" title="خلفية صفحة القراءة">
              {(
                [
                  { id: "dark", label: "ليلي", swatch: "bg-[#0a0d12] border-slate-500" },
                  { id: "white", label: "أبيض", swatch: "bg-white border-slate-300" },
                  { id: "sepia", label: "ورقي", swatch: "bg-[#f7f1e3] border-[#c4b192]" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCanvasTheme(t.id)}
                  aria-label={`خلفية ${t.label}`}
                  className={`flex items-center gap-1 px-2 py-0.5 text-[11px] rounded cursor-pointer ${
                    canvasTheme === t.id
                      ? "bg-sheet text-ink shadow-sm font-medium"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full border ${t.swatch}`} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            {/* Unified Artist Color Grade & Halftone Ink Finish */}
            <select
              value={inkFinish}
              onChange={(e) => setInkFinish(e.target.value as InkFinish)}
              title="فلتر توحيد الألوان والحبر عبر كل اللوحات"
              aria-label="توحيد نمط الألوان والحبر"
              className="px-2 py-1.5 text-[11px] bg-paper border border-line-strong rounded-md text-ink cursor-pointer"
            >
              <option value="naver-cool">مانهوا موحّدة (Naver Tone)</option>
              <option value="native">أصلي بدون فلتر</option>
              <option value="dramatic-ink">حبر درامي عالي التباين</option>
              <option value="manga-halftone">مانغا حبر + هالفتون</option>
            </select>

            {mode === "vertical" && (
              <select
                value={stripHeight}
                onChange={(e) => setStripHeight(e.target.value as StripHeightPreset)}
                title="طول لوحة المانهوا العمودية"
                aria-label="طول لوحة المانهوا"
                className="px-2 py-1.5 text-[11px] bg-paper border border-line-strong rounded-md text-ink cursor-pointer"
              >
                <option value="auto">ارتفاع الفصل ({resolveChapterSize(chapter?.standardSize).width}×{resolveChapterSize(chapter?.standardSize).height})</option>
                <option value="tall-1-2">طول مانهوا طويل (1:2)</option>
                <option value="splash-5-12">طول مانهوا ممتد جدًا (5:12)</option>
                <option value="standard-9-16">عمودي قياسي (9:16)</option>
              </select>
            )}

            {/* Direction (for paged mode) */}
            {mode === "paged" && (
              <div className="flex items-center gap-0.5 p-0.5 bg-subtle rounded-lg">
                <button
                  type="button"
                  onClick={() => setDirMode("rtl")}
                  className={`px-2 py-1 text-xs font-medium rounded cursor-pointer ${
                    dirMode === "rtl" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  RTL
                </button>
                <button
                  type="button"
                  onClick={() => setDirMode("ltr")}
                  className={`px-2 py-1 text-xs font-medium rounded cursor-pointer ${
                    dirMode === "ltr" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  LTR
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileFrame((m) => !m)}
              title={mobileFrame ? "عرض سطح المكتب" : "معاينة شاشة الهاتف"}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
            >
              {mobileFrame ? (
                <Monitor className="w-3.5 h-3.5" />
              ) : (
                <Smartphone className="w-3.5 h-3.5" />
              )}
              <span>{mobileFrame ? "حاسوب" : "هاتف"}</span>
            </button>

            <button
              type="button"
              onClick={() => setPublicPreview((p) => !p)}
              className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                publicPreview
                  ? "bg-accent text-white dark:text-slate-950 border-accent"
                  : "border-line-strong text-ink hover:bg-subtle"
              }`}
            >
              {publicPreview ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              <span>{publicPreview ? "إنهاء معاينة النشر" : "وضع القارئ العام"}</span>
            </button>

            {!publicPreview && (
              <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer whitespace-nowrap px-1">
                <input
                  type="checkbox"
                  checked={showDrafts}
                  onChange={(e) => setShowDrafts(e.target.checked)}
                  className="accent-accent"
                />
                <span>المسودات</span>
              </label>
            )}

            {mode === "vertical" && !publicPreview && (
              <button
                type="button"
                onClick={() => setShowFoldQa((v) => !v)}
                title="فحص بصري لطيّات الشاشة كل 700px وإيقاع القراءة ومخطط الألوان"
                className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md border cursor-pointer whitespace-nowrap transition-colors ${
                  showFoldQa
                    ? "bg-amber-500/20 text-amber-300 border-amber-500/60"
                    : "border-line-strong text-ink hover:bg-subtle"
                }`}
              >
                {showFoldQa ? "إخفاء فاحص الطيات" : "فاحص طية 700px"}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Bleed Reading Canvas */}
      <div className={`${theme.bg} ${theme.text} transition-colors duration-200 pt-8 pb-16 px-3`}>
        <div
          dir={dirMode}
          className={`mx-auto transition-all duration-200 ${
            mobileFrame
              ? `max-w-[390px] border-x border-y ${theme.frameBorder} rounded-[28px] overflow-hidden shadow-2xl ${theme.bg}`
              : mode === "vertical"
                ? "max-w-[720px]"
                : "max-w-[600px]"
          }`}
        >
          {/* Full-Bleed 2:3 Episode Cover Banner */}
          {chapter && effectiveChapterCover && (
            <div className="relative w-full aspect-[2/3] overflow-hidden mb-10">
              <SafeImage
                src={effectiveChapterCover}
                alt={`غلاف ${formatChapterLabel(chapter)}: ${chapter.title}`}
                className="w-full h-full object-cover scale-[1.02]"
                fallbackTitle={formatChapterLabel(chapter)}
                fallbackSubtitle={chapter.title}
              />
              <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-transparent to-black/85 pointer-events-none" />
              <div dir="rtl" className="absolute top-6 inset-x-6 text-center text-white space-y-1.5 drop-shadow">
                <p className="text-xs tracking-wide opacity-90">{project.title}</p>
                <p className="font-display text-4xl md:text-5xl font-bold leading-tight">
                  {chapter.title}
                </p>
                <p className="text-xs opacity-85 tabular-nums">
                  {formatChapterLabel(chapter)} · {chapter.arcName}
                </p>
              </div>
              <div dir="rtl" className="absolute bottom-6 inset-x-6 text-center text-white/90 space-y-1">
                <p className="text-xs leading-relaxed">
                  {mode === "vertical"
                    ? "مرّر للأسفل لقراءة الحلقة كاملة"
                    : "انتقل بين الصفحات بالأسهم"}
                </p>
              </div>
            </div>
          )}

          {/* Header if chapter has no cover */}
          {chapter && !effectiveChapterCover && (
            <div dir="rtl" className={`text-center py-8 px-4 mb-6 border-b ${theme.frameBorder}`}>
              <p className={`text-xs ${theme.muted}`}>{project.title} · {chapter.arcName}</p>
              <h2 className="font-display text-3xl font-bold mt-1">
                {formatChapterLabel(chapter)}: {chapter.title}
              </h2>
            </div>
          )}

          {panels.length === 0 ? (
            <div
              dir="rtl"
              className={`border ${theme.frameBorder} rounded-xl p-12 text-center space-y-2 mx-2`}
            >
              <p className="text-sm font-medium">لا توجد لوحات جاهزة للعرض في هذا الفصل.</p>
              <p className={`text-xs ${theme.muted}`}>
                {publicPreview
                  ? "لم تُعتمد لوحات منشورة لهذا الفصل بعد."
                  : "تأكد من تفعيل «المسودات» أو إنشاء لوحات Storyboard من تبويب «الفصول واللوحات»."}
              </p>
            </div>
          ) : mode === "vertical" ? (
            /* Authentic Seamless Vertical Webtoon Strip (with 2-up Split Support + Optional 700px Scroll-Fold Heatmap QA) */
            <div className="relative">
              {showFoldQa && chapter && !publicPreview && (() => {
                const report = analyzeScrollFoldAndRhythm(chapter);
                const scenes = chapter.plan?.scenes || [];
                return (
                  <div
                    dir="rtl"
                    className="mb-6 rounded-xl border border-amber-500/40 bg-[#121620] text-slate-100 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-amber-300">
                        فاحص طية الشاشة (700px) · الإيقاع البصري
                      </span>
                      <span className="tabular-nums text-slate-300">
                        {report.estimatedFolds} طية شاشة · {report.totalEstimatedHeightPx}px · تقييم {report.score}/100
                      </span>
                    </div>
                    {scenes.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-400">مخطط الألوان واتجاه الضوء لكل مشهد:</p>
                        <div className="flex flex-wrap gap-1.5">
                          {scenes.map((sc, idx) => {
                            const cs = sc.colorScript || inferSceneColorScriptLocal(sc);
                            const lv = sc.lightVector || inferSceneLightVectorLocal(sc);
                            return (
                              <span
                                key={sc.id || `scene-${idx}`}
                                className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-slate-700 bg-slate-900/70 text-[10px]"
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                                  style={{ backgroundColor: cs.accentHex }}
                                />
                                <span>م{idx + 1}: {cs.moodLabelAr}</span>
                                <span className="text-slate-400">· {LIGHT_DIRECTION_LABELS_AR[lv.direction]}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {report.issues.length === 0 ? (
                      <p className="text-[11px] text-emerald-400">
                        إيقاع القراءة ممتاز — لا توجد لقطات متكررة مملة أو فقاعات مثقلة داخل طيات الشاشة.
                      </p>
                    ) : (
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {report.issues.slice(0, 6).map((iss, idx) => (
                          <div
                            key={`${iss.panelId}-${iss.code}-${idx}`}
                            className={`text-[11px] px-2 py-1 rounded border ${
                              iss.severity === "warn"
                                ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
                                : "border-slate-700 bg-slate-900/60 text-slate-300"
                            }`}
                          >
                            <strong>لوحة {iss.orderIndex}:</strong> {iss.messageAr}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
              {showFoldQa && !publicPreview && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-40"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(to bottom, transparent 0, transparent 698px, rgba(245,158,11,0.55) 698px, rgba(245,158,11,0.55) 700px)",
                  }}
                />
              )}
              {(() => {
                const resolvedDirs = panels.map((p, idx) =>
                  derivePanelDirectionDefaults(p, idx > 0 ? panels[idx - 1] : null),
                );
                const resolvedReactions = resolveChapterReactionStickers(panels, project);
                const stripEntries: Array<
                  | { kind: "single"; panel: StoryboardPanel; idx: number }
                  | {
                      kind: "split-pair";
                      left: StoryboardPanel;
                      right: StoryboardPanel;
                      idx: number;
                      staggered?: boolean;
                    }
                > = [];
                for (let i = 0; i < panels.length; i++) {
                  const curr = panels[i];
                  const next = panels[i + 1];
                  const currDir = resolvedDirs[i];
                  const nextDir = next ? resolvedDirs[i + 1] : null;
                  if (curr.splitGroupId && next && next.splitGroupId === curr.splitGroupId) {
                    const orderedPair =
                      curr.splitPosition === "right" && next.splitPosition === "left"
                        ? [next, curr]
                        : [curr, next];
                    stripEntries.push({
                      kind: "split-pair",
                      left: orderedPair[0],
                      right: orderedPair[1],
                      idx: i,
                      staggered: false,
                    });
                    i++;
                  } else if (
                    currDir.frameShape === "stagger-pair" &&
                    next &&
                    nextDir?.frameShape === "stagger-pair"
                  ) {
                    stripEntries.push({
                      kind: "split-pair",
                      left: curr,
                      right: next,
                      idx: i,
                      staggered: true,
                    });
                    i++;
                  } else {
                    stripEntries.push({ kind: "single", panel: curr, idx: i });
                  }
                }

                const getGutterBandBg = (
                  gTheme: "white" | "black" | "gradient" | "zigzag" | "stepped-dark-white",
                ) => {
                  if (gTheme === "stepped-dark-white") {
                    return "bg-white";
                  }
                  if (canvasTheme === "dark") {
                    if (gTheme === "gradient") return "bg-gradient-to-b from-[#0a0d12] via-[#131926] to-[#05070b]";
                    return "bg-[#05070b]";
                  }
                  if (gTheme === "black") return "bg-[#05070b]";
                  if (gTheme === "white") return canvasTheme === "sepia" ? "bg-[#f7f1e3]" : "bg-white";
                  if (gTheme === "gradient") return "bg-gradient-to-b from-white via-slate-400 to-[#05070b]";
                  return "bg-white";
                };

                const getGutterHeightPx = (g?: StoryboardPanel["gutterAfter"]) =>
                  buildProGutterHeightPx(g);

                const getFrameClipStyle = (
                  shape: NonNullable<StoryboardPanel["frameShape"]>,
                  panelIndex = 0,
                ): React.CSSProperties | undefined => {
                  if (shape === "slanted") {
                    return { clipPath: "polygon(0 2%, 100% 0, 100% 98%, 0 100%)" };
                  }
                  if (shape === "diagonal-slash") {
                    return { clipPath: "polygon(0 6%, 100% 0, 100% 94%, 0 100%)" };
                  }
                  if (shape === "diagonal-clash") {
                    return {
                      clipPath:
                        panelIndex % 2 === 0
                          ? "polygon(0 0, 100% 7%, 100% 100%, 0 93%)"
                          : "polygon(0 7%, 100% 0, 100% 93%, 0 100%)",
                    };
                  }
                  if (shape === "stepped-cut") {
                    return {
                      clipPath:
                        "polygon(0 0, 68% 0, 68% 5%, 100% 5%, 100% 100%, 32% 100%, 32% 95%, 0 95%)",
                    };
                  }
                  if (shape === "chamfered") {
                    return { clipPath: "polygon(18px 0, calc(100% - 18px) 0, 100% 18px, 100% calc(100% - 18px), calc(100% - 18px) 100%, 18px 100%, 0 calc(100% - 18px), 0 18px)" };
                  }
                  return undefined;
                };

                const getStaggerFrameLayoutClass = (
                  p: StoryboardPanel,
                  panelIndex: number,
                  dir: ReturnType<typeof derivePanelDirectionDefaults>,
                ): string => {
                  if (dir.frameShape === "corner-overlap") {
                    return "w-[56%] sm:w-[48%] mr-auto ml-3 sm:ml-6 -mb-10 sm:-mb-14 relative z-30 shadow-[0_14px_34px_rgba(0,0,0,0.45)]";
                  }
                  if (dir.frameShape === "eye-slit") {
                    return "w-[90%] sm:w-[84%] mx-auto my-2 z-20";
                  }
                  if (dir.frameShape === "stagger-pair") {
                    return "w-[62%] sm:w-[54%] ml-auto mr-3 sm:mr-6 -mb-5 z-20";
                  }
                  if (dir.frameShape === "diagonal-clash") {
                    return "w-[95%] mx-auto -my-2 z-20";
                  }
                  if (dir.frameShape === "inset-overlap") {
                    return "w-[74%] sm:w-[68%] mx-auto -mb-16 sm:-mb-24 z-30 shadow-2xl";
                  }
                  if (dir.frameShape === "peek-overlap") {
                    return "w-[92%] sm:w-[86%] mx-auto -mt-12 sm:-mt-16 z-30";
                  }
                  if (dir.frameShape === "stepped-cut") {
                    return "w-full";
                  }
                  if (dir.frameShape === "diagonal-slash") {
                    return "w-[96%] mx-auto my-2";
                  }
                  if (p.panelFormat === "splash" || p.panelFormat === "wide") return "w-full";
                  if (dir.beatRole === "establishing" || panelIndex === 0) {
                    return "w-[94%] sm:w-[90%] mx-auto";
                  }
                  if (dir.beatRole === "prop-insert" || dir.beatRole === "reaction") {
                    return panelIndex % 2 === 1
                      ? "w-[80%] sm:w-[70%] mr-auto ml-2 sm:ml-6"
                      : "w-[80%] sm:w-[70%] ml-auto mr-2 sm:mr-6";
                  }
                  const mod = panelIndex % 3;
                  if (mod === 1) return "w-[88%] sm:w-[78%] ml-auto mr-2 sm:mr-8";
                  if (mod === 2) return "w-[88%] sm:w-[78%] mr-auto ml-2 sm:ml-8";
                  return "w-[92%] sm:w-[84%] mx-auto";
                };

                const renderSinglePanelBox = (
                  p: StoryboardPanel,
                  panelIndex: number,
                  prevP?: StoryboardPanel | null,
                  forceAspect?: string,
                ) => {
                  const dir = derivePanelDirectionDefaults(p, prevP);
                  const naturalRatio = resolveNaturalPanelRatio(p);
                  const isSpecialCutAspect =
                    dir.frameShape === "eye-slit" || dir.frameShape === "corner-overlap";
                  const isStripOrLandscapeNatural =
                    !isSpecialCutAspect &&
                    stripHeight === "auto" &&
                    !forceAspect &&
                    naturalRatio !== null &&
                    (naturalRatio >= 0.9 || Boolean(p.modelUsed?.includes("strip")) || Boolean(p.adapterUsed?.includes("strip")));
                  const aspectClass =
                    !forceAspect && dir.frameShape === "eye-slit"
                      ? "aspect-[16/5]"
                      : !forceAspect && dir.frameShape === "corner-overlap"
                        ? "aspect-[16/10]"
                        : isStripOrLandscapeNatural
                          ? ""
                          : forceAspect ||
                            getPanelAspectClass(p.panelFormat, chapter?.standardSize, stripHeight);
                  const aspectStyle: React.CSSProperties | undefined = isStripOrLandscapeNatural && naturalRatio
                    ? { aspectRatio: `${naturalRatio.toFixed(4)} / 1` }
                    : undefined;

                  const objectPos = p.characterIds.length === 1 ? "object-top" : "object-center";
                  const activeLang = readingLang;
                  const resolveBubbleDisplay = (b: StoryboardPanel["bubbles"][number]) =>
                    getBubbleDisplayText(b, activeLang);
                  const resolveBubbleText = (b: StoryboardPanel["bubbles"][number]) =>
                    resolveBubbleDisplay(b).primary;

                  const bubblePlan = computeWebtoonBubblePlan(p.bubbles || [], dir.narrationAnchor);

                  const moodFilterClass =
                    dir.panelMoodMode === "flashback"
                      ? "sepia-[0.28] contrast-[0.96] brightness-[0.95]"
                      : dir.panelMoodMode === "imagination"
                        ? "saturate-[0.9] brightness-[1.05]"
                        : "";
                  const moodFrameRing =
                    dir.frameShape === "inset-overlap" || dir.frameShape === "corner-overlap"
                      ? "ring-2 ring-slate-950 bg-white shadow-[0_14px_38px_rgba(0,0,0,0.45)]"
                      : dir.frameShape === "eye-slit" || dir.frameShape === "stagger-pair"
                        ? "ring-2 ring-slate-950"
                        : dir.frameShape === "borderless"
                          ? ""
                          : dir.panelMoodMode === "system-ui"
                            ? "ring-2 ring-inset ring-sky-400/50"
                            : dir.panelMoodMode === "comedic-chibi"
                              ? "ring-2 ring-slate-900/75"
                              : canvasTheme === "dark"
                                ? "ring-1 ring-white/10"
                                : "ring-1 ring-slate-900/15";
                  const clipStyle = getFrameClipStyle(dir.frameShape, panelIndex);

                  const matchedSceneForLut = chapter?.plan?.scenes?.[Math.max(0, (p.sceneIndex || 1) - 1)];
                  const lutFilter =
                    chapter?.colorScriptEnabled === true && matchedSceneForLut
                      ? buildLutCssFilter(
                          (matchedSceneForLut.colorScript || inferSceneColorScriptLocal(matchedSceneForLut)).lutTone,
                        )
                      : "";

                  const renderOuterNarrationCard = (
                    b: StoryboardPanel["bubbles"][number],
                    slotIndex: number,
                    side: "top" | "bottom",
                  ) => {
                    const disp = resolveBubbleDisplay(b);
                    const alignClass =
                      (b.xPercent ?? 50) >= 58 || slotIndex % 2 === 1
                        ? "self-end"
                        : (b.xPercent ?? 50) <= 38
                          ? "self-start"
                          : "self-center";
                    return (
                      <div
                        key={`outer-nar-${p.id}-${side}-${b.id || "b"}-${slotIndex}`}
                        dir={disp.dir}
                        className={`${alignClass} ${forceAspect ? "max-w-[94%] px-2.5 py-1.5" : "max-w-[82%] sm:max-w-[70%] px-4 py-2"} border text-center text-xs sm:text-[13px] font-semibold leading-relaxed shadow-sm ${
                          canvasTheme === "dark"
                            ? "bg-[#111722] text-slate-100 border-slate-300/60"
                            : "bg-[#fcfaf5] text-slate-900 border-slate-900"
                        }`}
                      >
                        <div>{disp.primary}</div>
                        {disp.secondary && (
                          <div
                            dir="ltr"
                            className="mt-1 pt-1 border-t border-current/20 text-[11px] font-medium opacity-85"
                          >
                            {disp.secondary}
                          </div>
                        )}
                      </div>
                    );
                  };

                  const renderOuterSfx = (b: StoryboardPanel["bubbles"][number], side: "top" | "bottom", idx: number) => {
                    const disp = resolveBubbleDisplay(b);
                    return (
                      <div
                        key={`outer-sfx-${p.id}-${side}-${b.id || "b"}-${idx}`}
                        dir={disp.dir}
                        aria-label="مؤثر صوتي"
                        className={`pointer-events-none select-none font-display text-2xl sm:text-3xl font-black italic tracking-wider ${
                          idx % 2 === 0 ? "self-start -rotate-6" : "self-end rotate-6"
                        } ${
                          canvasTheme === "dark" ? "text-white" : "text-slate-950"
                        } ${side === "top" ? "px-3 pb-1" : "px-3 pt-1"}`}
                        style={{
                          textShadow:
                            canvasTheme === "dark"
                              ? "0 0 12px rgba(255,255,255,0.85), 0 0 24px rgba(147,197,253,0.55), -2px -2px 0 #05070b, 2px 2px 0 #05070b"
                              : "0 0 10px rgba(255,255,255,0.95), -2px -2px 0 #ffffff, 2px 2px 0 #ffffff",
                        }}
                      >
                        <div>{disp.primary}</div>
                        {disp.secondary && (
                          <div dir="ltr" className="text-xs font-bold tracking-widest opacity-85 not-italic">
                            {disp.secondary}
                          </div>
                        )}
                      </div>
                    );
                  };

                  const staggerClass = forceAspect
                    ? "w-full"
                    : getStaggerFrameLayoutClass(p, panelIndex, dir);

                  const existingOverlays = p.screenOverlays || [];
                  const hasMediaOverlay = existingOverlays.some(
                    (o) => o.template === "news-feed" || o.template === "comments-thread" || o.template === "chat",
                  );
                  let autoMediaCards: ScreenOverlaySpec[] = [];
                  let effectiveOverlays: ScreenOverlaySpec[] = existingOverlays;
                  let effectiveBubbles = bubblePlan.edgeAndInsideBubbles;

                  if (dir.panelMoodMode === "media-feed" && !hasMediaOverlay) {
                    const contextText = `${p.action} ${(p.bubbles || []).map((b) => b.text).join(" ")}`;
                    const isComments = /تعليقات|ردود|منتدى|منشور|forum|comment/i.test(contextText);
                    const feedLines = effectiveBubbles
                      .filter((b) => b.kind !== "sfx" && resolveBubbleText(b))
                      .map((b) => resolveBubbleText(b));
                    const bodyLines =
                      feedLines.length > 0
                        ? feedLines
                        : [p.action].filter(Boolean);
                    if (bodyLines.length > 0) {
                      autoMediaCards = [
                        {
                          id: `auto-media-${p.id}`,
                          template: isComments ? "comments-thread" : "news-feed",
                          title: isComments ? "تعليقات الجمهور" : "تغطية إعلامية",
                          bodyAr: bodyLines.join("\n"),
                          xPercent: 4,
                          yPercent: 0,
                          widthPercent: 92,
                          theme: canvasTheme === "dark" ? "dark" : "light",
                        },
                      ];
                      if (feedLines.length > 0) {
                        effectiveBubbles = effectiveBubbles.filter((b) => b.kind === "sfx");
                      }
                    }
                  }

                  return (
                    <div className={`relative overflow-visible ${staggerClass}`}>
                      {(bubblePlan.outerTopNarration.length > 0 || bubblePlan.outerTopSfx.length > 0 || autoMediaCards.length > 0) && (
                        <div className="flex flex-col gap-3 pb-4 px-1">
                          {autoMediaCards.map((ov, i) => (
                            <div
                              key={ov.id || `auto-media-${p.id}-${i}`}
                              className={`w-full rounded-lg border px-3.5 py-2.5 text-right shadow-md ${
                                canvasTheme === "dark"
                                  ? "bg-[#0f172a]/95 border-slate-600/70 text-slate-100"
                                  : "bg-white/95 border-slate-300 text-slate-900"
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] font-bold opacity-80 mb-1">
                                <span>{ov.title}</span>
                                <span className="font-mono text-[10px]">{ov.template === "comments-thread" ? "💬" : "📰"}</span>
                              </div>
                              <p className="text-xs leading-relaxed whitespace-pre-line">{ov.bodyAr}</p>
                            </div>
                          ))}
                          {bubblePlan.outerTopSfx.map((b, i) => renderOuterSfx(b, "top", i))}
                          {bubblePlan.outerTopNarration.map((b, i) => renderOuterNarrationCard(b, i, "top"))}
                        </div>
                      )}

                      <div
                        style={aspectStyle}
                        className={`relative isolate z-10 w-full overflow-visible ${aspectClass} ${
                          bubblePlan.hasTopOverhang ? "mt-7 sm:mt-9" : ""
                        } ${bubblePlan.hasBottomOverhang ? "mb-7 sm:mb-9" : ""}`}
                      >
                        <div
                          style={clipStyle}
                          className={`relative w-full h-full overflow-hidden rounded-[2px] ${moodFrameRing}`}
                        >
                          <div className="w-full h-full" style={lutFilter ? { filter: lutFilter } : undefined}>
                            <SafeImage
                              src={p.imageUrl}
                              alt={`لوحة ${p.orderIndex}`}
                              onNaturalDimensions={(w, h) => {
                                setNaturalDimsById((prev) =>
                                  prev[p.id]?.w === w && prev[p.id]?.h === h
                                    ? prev
                                    : { ...prev, [p.id]: { w, h } },
                                );
                              }}
                              className={`w-full h-full object-cover ${objectPos} transition-all duration-200 ${getArtFilterClass(inkFinish)} ${moodFilterClass}`}
                              fallbackTitle={`اللوحة ${p.orderIndex}`}
                              fallbackSubtitle={p.action}
                            />
                          </div>
                          {p.imageUrl && inkFinish === "manga-halftone" && (
                            <div
                              className="absolute inset-0 pointer-events-none opacity-25 mix-blend-multiply"
                              style={{
                                backgroundImage:
                                  "radial-gradient(circle, rgba(10,12,18,0.9) 1px, transparent 1.25px)",
                                backgroundSize: "5px 5px",
                              }}
                            />
                          )}
                          {p.imageUrl && dir.physicalBarrier.type === "glass-partition" && (
                            <div
                              aria-hidden="true"
                              className="absolute inset-0 pointer-events-none mix-blend-screen opacity-20"
                              style={{
                                backgroundImage:
                                  "linear-gradient(118deg, transparent 22%, rgba(210,235,255,0.65) 28%, transparent 32%, transparent 62%, rgba(210,235,255,0.4) 66%, transparent 70%)",
                              }}
                            />
                          )}
                          {p.imageUrl && dir.physicalBarrier.type === "window-rain" && (
                            <div
                              aria-hidden="true"
                              className="absolute inset-0 pointer-events-none opacity-20 overflow-hidden"
                              style={{
                                backgroundImage:
                                  "repeating-linear-gradient(100deg, transparent, transparent 26px, rgba(200,225,255,0.42) 27px, transparent 28px)",
                              }}
                            />
                          )}
                          {dir.panelMoodMode === "imagination" && (
                            <div
                              aria-hidden="true"
                              className="absolute inset-0 pointer-events-none shadow-[inset_0_0_48px_rgba(255,255,255,0.65)]"
                            />
                          )}
                          <MangaEffectsLayer
                            effect={p.mangaEffect}
                            intensity={p.mangaEffectIntensity}
                            blendMode={p.mangaEffectBlend}
                            inkStrokes={p.inkStrokes}
                            seed={p.seed}
                          />
                          {!publicPreview && p.approvalStatus !== "approved" && (
                            <span
                              dir="rtl"
                              className="absolute top-2 right-2 px-2 py-0.5 text-[10px] font-medium bg-black/65 text-amber-200 rounded z-10"
                            >
                              مسودة · لوحة {p.orderIndex}
                            </span>
                          )}
                        </div>

                        {/* Border-straddling Speech Balloons & Phone/UI Overlays sit unclipped above frame edge */}
                        <div className="absolute inset-0 pointer-events-none overflow-visible z-20">
                          {renderPanelBubbles(
                            {
                              ...p,
                              bubbles: effectiveBubbles,
                              screenOverlays: effectiveOverlays,
                              reactionStickers: resolvedReactions[panelIndex],
                            },
                            canvasTheme,
                            p.paperGrain ?? project.paperGrainGlobal ?? 0.045,
                            activeLang,
                            p.timelineMode || chapter?.plan?.scenes?.[Math.max(0, (p.sceneIndex || 1) - 1)]?.timelineMode,
                          )}
                        </div>
                      </div>

                      {(bubblePlan.outerBottomNarration.length > 0 || bubblePlan.outerBottomSfx.length > 0) && (
                        <div className="flex flex-col gap-3 pt-4 px-1">
                          {bubblePlan.outerBottomNarration.map((b, i) => renderOuterNarrationCard(b, i, "bottom"))}
                          {bubblePlan.outerBottomSfx.map((b, i) => renderOuterSfx(b, "bottom", i))}
                        </div>
                      )}
                    </div>
                  );
                };

                return stripEntries.map((entry) => {
                  const isFirst = entry.idx === 0;
                  const prevPanel = entry.idx > 0 ? panels[entry.idx - 1] : null;
                  const prevDir = entry.idx > 0 ? resolvedDirs[entry.idx - 1] : null;
                  const currPanel = entry.kind === "split-pair" ? entry.left : entry.panel;
                  const dir = resolvedDirs[entry.idx];
                  const prevOverlapsNext =
                    prevDir?.frameShape === "corner-overlap" ||
                    prevDir?.frameShape === "inset-overlap" ||
                    dir.frameShape === "peek-overlap";
                  const prevGutter = prevPanel ? (prevPanel.gutterAfter || dir.gutterAfter) : "none";
                  const gutterHeight = isFirst || prevOverlapsNext ? 0 : getGutterHeightPx(prevGutter);

                  const gutterDivider =
                    !isFirst && gutterHeight > 0 ? (
                      dir.gutterTheme === "zigzag" ? (
                        <div className="relative w-full bg-white overflow-hidden" style={{ height: Math.max(48, gutterHeight) }}>
                          <svg
                            viewBox="0 0 120 12"
                            preserveAspectRatio="none"
                            className="absolute inset-x-0 bottom-0 w-full h-3 text-sky-100"
                          >
                            <path
                              d="M0 12 L0 6 L6 0 L12 6 L18 0 L24 6 L30 0 L36 6 L42 0 L48 6 L54 0 L60 6 L66 0 L72 6 L78 0 L84 6 L90 0 L96 6 L102 0 L108 6 L114 0 L120 6 L120 12 Z"
                              fill="currentColor"
                            />
                          </svg>
                        </div>
                      ) : dir.gutterTheme === "stepped-dark-white" ? (
                        <div
                          className="relative w-full overflow-hidden"
                          style={{ height: Math.max(72, gutterHeight) }}
                        >
                          {/* Upper white canvas */}
                          <div className="absolute inset-x-0 top-0 h-[44%] bg-white" />
                          {/* Lower textured dark charcoal film-grain zone (like Korean manhwa scene cut) */}
                          <div
                            className="absolute inset-x-0 bottom-0 h-[56%] bg-[#26292e]"
                            style={{
                              backgroundImage:
                                "radial-gradient(rgba(255,255,255,0.06) 1px, transparent 0), radial-gradient(rgba(0,0,0,0.22) 1px, transparent 0)",
                              backgroundSize: "6px 6px, 9px 9px",
                              backgroundPosition: "0 0, 3px 3px",
                            }}
                          />
                        </div>
                      ) : (
                        <div
                          className={`relative w-full flex items-center justify-center overflow-hidden ${getGutterBandBg(dir.gutterTheme)}`}
                          style={{ height: gutterHeight }}
                        >
                          {(() => {
                            const atmBg = resolveCrossGutterAtmosphereCss(
                              prevPanel?.mangaEffect,
                              currPanel.mangaEffect,
                            );
                            return atmBg ? (
                              <div
                                aria-hidden="true"
                                className="absolute inset-0 pointer-events-none"
                                style={{ backgroundImage: atmBg }}
                              />
                            ) : null;
                          })()}
                          {prevGutter === "dramatic" && (
                            <div className={`relative z-10 w-px h-20 bg-gradient-to-b from-transparent ${dir.gutterTheme === "black" ? "via-slate-500/60" : theme.dividerVia} to-transparent`} />
                          )}
                        </div>
                      )
                    ) : null;

                  if (entry.kind === "split-pair") {
                    return (
                      <div key={entry.left.id || `split-${entry.idx}`}>
                        {gutterDivider}
                        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 w-[94%] mx-auto items-start">
                          <div>{renderSinglePanelBox(entry.left, entry.idx, prevPanel, "aspect-[3/4]")}</div>
                          <div className={entry.staggered ? "pt-10 sm:pt-16" : ""}>
                            {renderSinglePanelBox(entry.right, entry.idx + 1, entry.left, "aspect-[3/4]")}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={entry.panel.id || `panel-${entry.idx}`}>
                      {gutterDivider}
                      {renderSinglePanelBox(entry.panel, entry.idx, prevPanel)}
                    </div>
                  );
                });
              })()}
            </div>
          ) : (
            /* Tall Framed Portrait Comic Page Mode */
            activePanel && (() => {
              const activeNaturalRatio = resolveNaturalPanelRatio(activePanel);
              const useNaturalPagedAspect =
                stripHeight === "auto" &&
                activeNaturalRatio !== null &&
                (activeNaturalRatio >= 0.9 || Boolean(activePanel.modelUsed?.includes("strip")) || Boolean(activePanel.adapterUsed?.includes("strip")));
              return (
              <div className="space-y-5 px-2 py-6">
                <div
                  style={
                    useNaturalPagedAspect && activeNaturalRatio
                      ? { aspectRatio: `${activeNaturalRatio.toFixed(4)} / 1` }
                      : undefined
                  }
                  className={`relative isolate z-10 w-full overflow-visible ${
                    useNaturalPagedAspect
                      ? ""
                      : getPanelAspectClass(activePanel.panelFormat, chapter?.standardSize, stripHeight)
                  }`}
                >
                  <div
                    className={`relative w-full h-full overflow-hidden border-2 ${
                      canvasTheme === "dark" ? "border-slate-700" : "border-slate-900"
                    } shadow-xl`}
                  >
                    <SafeImage
                      src={activePanel.imageUrl}
                      alt={`صفحة ${pageIdx + 1}`}
                      onNaturalDimensions={(w, h) => {
                        setNaturalDimsById((prev) =>
                          prev[activePanel.id]?.w === w && prev[activePanel.id]?.h === h
                            ? prev
                            : { ...prev, [activePanel.id]: { w, h } },
                        );
                      }}
                      className={`w-full h-full object-cover transition-all duration-200 ${getArtFilterClass(inkFinish)}`}
                      fallbackTitle={`اللوحة ${activePanel.orderIndex}`}
                      fallbackSubtitle={activePanel.action}
                    />
                    {inkFinish === "manga-halftone" && (
                      <div
                        className="absolute inset-0 pointer-events-none opacity-25 mix-blend-multiply"
                        style={{
                          backgroundImage:
                            "radial-gradient(circle, rgba(10,12,18,0.9) 1px, transparent 1.25px)",
                          backgroundSize: "5px 5px",
                        }}
                      />
                    )}
                    <MangaEffectsLayer
                      effect={activePanel.mangaEffect}
                      intensity={activePanel.mangaEffectIntensity}
                      blendMode={activePanel.mangaEffectBlend}
                      inkStrokes={activePanel.inkStrokes}
                      seed={activePanel.seed}
                    />
                  </div>
                  <div className="absolute inset-0 pointer-events-none overflow-visible z-20">
                    {renderPanelBubbles(
                      {
                        ...activePanel,
                        reactionStickers: resolveChapterReactionStickers(panels, project)[pageIdx],
                      },
                      canvasTheme,
                      activePanel.paperGrain ?? project.paperGrainGlobal ?? 0.045,
                      readingLang,
                      activePanel.timelineMode ||
                        chapter?.plan?.scenes?.[Math.max(0, (activePanel.sceneIndex || 1) - 1)]?.timelineMode,
                    )}
                    {!publicPreview && (
                      <span
                        dir="rtl"
                        className="absolute bottom-2 left-2 px-2 py-0.5 text-[10px] font-medium bg-black/65 text-white rounded tabular-nums"
                      >
                        صفحة {pageIdx + 1} / {panels.length}
                        {activePanel.approvalStatus !== "approved" ? " · مسودة" : ""}
                      </span>
                    )}
                  </div>
                </div>

                <div
                  className={`flex items-center justify-between gap-4 border ${theme.frameBorder} rounded-lg px-4 py-3`}
                >
                  <button
                    type="button"
                    disabled={pageIdx === 0}
                    onClick={handlePrevPage}
                    className={`flex items-center gap-1 px-3 py-1.5 text-xs font-medium border ${theme.frameBorder} rounded hover:opacity-80 disabled:opacity-35 cursor-pointer`}
                  >
                    {dirMode === "rtl" ? (
                      <ChevronRight className="w-4 h-4" />
                    ) : (
                      <ChevronLeft className="w-4 h-4" />
                    )}
                    <span>السابقة</span>
                  </button>
                  <span className={`text-xs tabular-nums ${theme.muted}`}>
                    {pageIdx + 1} / {panels.length}
                  </span>
                  <button
                    type="button"
                    disabled={pageIdx >= panels.length - 1}
                    onClick={handleNextPage}
                    className={`flex items-center gap-1 px-3 py-1.5 text-xs font-medium border ${theme.frameBorder} rounded hover:opacity-80 disabled:opacity-35 cursor-pointer`}
                  >
                    <span>التالية</span>
                    {dirMode === "rtl" ? (
                      <ChevronLeft className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
              );
            })()
          )}

          {/* Cliffhanger Episode Footer & Chamfered Next Episode Preview */}
          {panels.length > 0 && (
            <div
              dir="rtl"
              className={`mt-14 pt-12 pb-10 px-4 text-center space-y-6 ${
                canvasTheme === "dark" ? "bg-[#05070b]" : ""
              }`}
            >
              {nextChapter ? (() => {
                const nextTeaserImg =
                  nextChapter.panels.find((x) => x.imageUrl)?.imageUrl ||
                  nextChapter.coverImageUrl ||
                  effectiveChapterCover;
                const chamferBadgeClip = {
                  clipPath: "polygon(10px 0, calc(100% - 10px) 0, 100% 10px, 100% calc(100% - 10px), calc(100% - 10px) 100%, 10px 100%, 0 calc(100% - 10px), 0 10px)",
                };
                const chamferPanelClip = {
                  clipPath: "polygon(22px 0, calc(100% - 22px) 0, 100% 22px, 100% calc(100% - 22px), calc(100% - 22px) 100%, 22px 100%, 0 calc(100% - 22px), 0 22px)",
                };
                return (
                  <div className="mx-auto max-w-md space-y-4 text-right">
                    <div className="flex items-center justify-between gap-3">
                      <div
                        style={chamferBadgeClip}
                        className="inline-block bg-[#9a7b5c] p-[2px]"
                      >
                        <div
                          style={chamferBadgeClip}
                          className="bg-[#f5e6d3] px-4 py-1.5 text-xs font-extrabold tracking-wide text-[#241911]"
                        >
                          معاينة الحلقة القادمة
                        </div>
                      </div>
                      <span className={`text-[11px] ${theme.muted}`}>
                        {chapter ? `نهاية ${formatChapterLabel(chapter)}` : "نهاية الفصل"}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleJumpChapter(nextChapter.id)}
                      style={chamferPanelClip}
                      className="group relative block w-full bg-[#b48a5a] p-[3px] text-right transition-transform duration-200 hover:scale-[1.01] cursor-pointer"
                    >
                      <div
                        style={chamferPanelClip}
                        className="relative aspect-[16/9] w-full overflow-hidden bg-[#0c1017]"
                      >
                        {nextTeaserImg ? (
                          <SafeImage
                            src={nextTeaserImg}
                            alt={`معاينة ${formatChapterLabel(nextChapter)}`}
                            className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
                            fallbackTitle={formatChapterLabel(nextChapter)}
                            fallbackSubtitle={nextChapter.title}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1f2937] via-[#0f172a] to-[#05070b]" />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent" />
                        <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-[11px] font-medium text-amber-300">
                              يتبع في {formatChapterLabel(nextChapter)}
                            </p>
                            <p className="font-display text-lg font-bold text-white leading-snug">
                              {nextChapter.title}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-white/95 px-3 py-1.5 text-xs font-bold text-slate-950 shadow">
                            <span>اقرأ الآن</span>
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })() : (
                <div className={`border-t ${theme.frameBorder} pt-8 space-y-2`}>
                  <p className="font-display text-2xl font-bold">انتهت العيّنة المنشورة</p>
                  <p className={`text-xs leading-relaxed ${theme.muted}`}>
                    {publicPreview
                      ? `شكرًا لقراءتك «${project.title}».`
                      : "يمكنك إضافة لوحات جديدة أو فصل جديد من تبويب «الفصول واللوحات»."}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
