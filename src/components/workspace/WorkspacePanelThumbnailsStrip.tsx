import { AlertTriangle } from "lucide-react";
import { detectGhostCastIssues } from "../../lib/chapterAutoBinder";
import { resolveChapterSize } from "../../lib/promptCompiler";
import type { ChapterEntry, StoryboardPanel, StudioProject } from "../../types/studio";
import { SafeImage } from "../SafeImage";

export interface WorkspacePanelThumbnailsStripProps {
  project: StudioProject;
  chapter: ChapterEntry;
  selectedPanelId: string;
  onSelectPanel: (panelId: string) => void;
  resolvePanelNaturalRatio: (panel: StoryboardPanel) => number | null;
  onNaturalDimensions: (panelId: string, w: number, h: number) => void;
}

export function WorkspacePanelThumbnailsStrip({
  project,
  chapter,
  selectedPanelId,
  onSelectPanel,
  resolvePanelNaturalRatio,
  onNaturalDimensions,
}: WorkspacePanelThumbnailsStripProps) {
  return (
    <div className="xl:col-span-4 grid grid-cols-2 xl:grid-cols-2 gap-3">
      {chapter.panels.map((p) => {
        const isSel = selectedPanelId === p.id;
        const ghostHits = detectGhostCastIssues(project, p);
        const naturalRatio = resolvePanelNaturalRatio(p);
        const isStripSlice = p.modelUsed === "universal-web-bridge-strip-3x";
        const useNaturalAspect = Boolean(
          !p.panelFormatManual && naturalRatio && (isStripSlice || naturalRatio >= 0.9),
        );
        const thumbAspect =
          p.panelFormat === "wide"
            ? "aspect-[16/9]"
            : p.panelFormat === "square"
              ? "aspect-square"
              : p.panelFormat === "portrait"
                ? "aspect-[3/4]"
                : p.panelFormat === "splash"
                  ? "aspect-[5/12]"
                  : p.panelFormat === "tall"
                    ? "aspect-[1/2]"
                    : resolveChapterSize(chapter.standardSize).aspectClass;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onSelectPanel(p.id)}
            className={`w-full text-right bg-sheet border rounded-xl overflow-hidden cursor-pointer transition-colors ${
              isSel ? "border-accent ring-1 ring-accent" : "border-line hover:border-line-strong"
            }`}
          >
            <div
              className={`${useNaturalAspect ? "" : thumbAspect} bg-subtle overflow-hidden`}
              style={
                useNaturalAspect && naturalRatio
                  ? { aspectRatio: `${naturalRatio.toFixed(4)} / 1` }
                  : undefined
              }
            >
              <SafeImage
                src={p.imageUrl}
                alt={`اللوحة ${p.orderIndex}`}
                className={`w-full h-full object-cover ${p.characterIds.length === 1 ? "object-top" : "object-center"}`}
                fallbackTitle={`اللوحة ${p.orderIndex}`}
                fallbackSubtitle="بانتظار الرسم"
                onNaturalDimensions={(w, h) => onNaturalDimensions(p.id, w, h)}
              />
            </div>
            <div className="p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-ink tabular-nums">
                  لوحة {p.orderIndex}
                </span>
                <span
                  className={
                    p.approvalStatus === "approved"
                      ? "text-emerald-700 dark:text-emerald-400 font-medium"
                      : "text-amber-700 dark:text-amber-400 font-medium"
                  }
                >
                  {p.approvalStatus === "approved" ? "معتمدة" : "مرشحة"}
                </span>
              </div>
              {p.splitGroupId && (
                <p className="text-[10px] text-accent font-medium truncate">
                  تقسيم ثنائي 2-up · {p.splitPosition === "left" ? "نصف أ" : "نصف ب"}
                </p>
              )}
              {p.lastRenderError && (
                <p className="text-[10px] text-red-700 dark:text-red-400 truncate">
                  توقف: {p.lastRenderError}
                </p>
              )}
              {ghostHits.length > 0 && (
                <p className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-1.5 py-0.5 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span className="truncate">اشتباه شخصية شبحية ({ghostHits.length})</span>
                </p>
              )}
              {p.offscreenCharacterNames && p.offscreenCharacterNames.length > 0 && (
                <p className="text-[10px] text-muted truncate">
                  خارج الكادر: {p.offscreenCharacterNames.join("، ")}
                </p>
              )}
              <p className="text-[11px] text-muted line-clamp-2">{p.action}</p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
