import type { ChapterEntry, StoryboardPanel } from "../types/studio";

export type MediaExportKind = "reels" | "youtube";
export type ShotCropMode = "full" | "focus" | "detail";

export interface MediaExportBeat {
  index: number;
  panelId: string;
  panelOrder: number;
  cropMode: ShotCropMode;
  sourceFile: string;
  outputFile: string;
  isReusedCrop: boolean;
  startSec: number;
  durationSec: number;
  motionHintAr: string;
  motionHintEn: string;
  narrationAr: string;
  speakerSummary: string;
  hasImage: boolean;
  imageUrl: string | null;
}

export interface MediaExportPlan {
  kind: MediaExportKind;
  includeCrops: boolean;
  totalPanels: number;
  uniqueImages: number;
  totalShots: number;
  reusedCropCount: number;
  aiSavedPercent: number;
  totalDurationSec: number;
  beats: MediaExportBeat[];
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${pad2(rem)}`;
}

export function formatSrtTime(seconds: number): string {
  const msTotal = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(msTotal / 3_600_000);
  const m = Math.floor((msTotal % 3_600_000) / 60_000);
  const s = Math.floor((msTotal % 60_000) / 1000);
  const ms = msTotal % 1000;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${String(ms).padStart(3, "0")}`;
}

function estimateReadingSeconds(text: string, kind: MediaExportKind, cropMode: ShotCropMode): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (kind === "reels") {
    return Math.min(6, Math.max(3, Number((2.4 + words * 0.28).toFixed(1))));
  }
  if (cropMode === "full") {
    return Math.min(8, Math.max(4, Number((3.2 + words * 0.34).toFixed(1))));
  }
  if (cropMode === "focus") {
    return Math.min(7, Math.max(3.5, Number((2.8 + words * 0.3).toFixed(1))));
  }
  return Math.min(5.5, Math.max(3, Number((2.6 + words * 0.2).toFixed(1))));
}

function isInternalMetaNote(text: string): boolean {
  const t = (text || "").trim();
  if (!t) return true;
  return /^(?:تصعيد إيقاع الفصل مع ثبات الجغرافيا والحواجز الفيزيائية|استمرار طبيعي للقطة السابقة|continuity lock|barrier state lock)/i.test(
    t,
  );
}

function cleanNarrationText(text: string): string {
  const t = (text || "").trim();
  return isInternalMetaNote(t) ? "" : t;
}

function extractPanelNarration(panel: StoryboardPanel): {
  fullText: string;
  leadText: string;
  tailText: string;
  detailText: string;
  speakerSummary: string;
} {
  const usable = panel.bubbles
    .filter((b) => b.kind !== "sfx" && b.text.trim().length > 0 && !isInternalMetaNote(b.text))
    .sort((a, b) => a.yPercent - b.yPercent);

  const safeResulting = cleanNarrationText(panel.resultingState || "");
  const safeAction = cleanNarrationText(panel.action || "");

  if (usable.length === 0) {
    const fallback = (safeAction || `لوحة ${panel.orderIndex}`).trim();
    return {
      fullText: fallback,
      leadText: fallback,
      tailText: safeResulting || fallback,
      detailText: safeResulting || fallback,
      speakerSummary: "راوي",
    };
  }

  const lines = usable.map((b) => {
    const sp = b.speaker?.trim();
    return b.kind === "narration" || !sp ? b.text.trim() : `${sp}: ${b.text.trim()}`;
  });

  const speakers = Array.from(
    new Set(usable.map((b) => (b.kind === "narration" ? "راوي" : b.speaker?.trim() || "حوار"))),
  );

  const mid = Math.ceil(lines.length / 2);
  const leadText = lines.slice(0, mid).join(" — ");
  const tailText = lines.slice(mid).join(" — ") || lines[lines.length - 1];
  return {
    fullText: lines.join(" — "),
    leadText,
    tailText,
    detailText: safeResulting || safeAction || tailText,
    speakerSummary: speakers.join("، "),
  };
}

export function cleanFileSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "sifr-chapter"
  );
}

export function buildMediaExportPlan(
  chapter: ChapterEntry,
  kind: MediaExportKind,
  includeCrops = true,
  sourceExtByPanelId?: Record<string, string>,
): MediaExportPlan {
  const panels = [...chapter.panels].sort((a, b) => a.orderIndex - b.orderIndex);
  const effectiveIncludeCrops = kind === "youtube" ? includeCrops : false;
  const beats: MediaExportBeat[] = [];
  let cursorSec = 0;

  for (const panel of panels) {
    const baseName = `${pad2(panel.orderIndex)}_ch${pad2(chapter.number)}-p${pad2(panel.orderIndex)}`;
    const detectedExt =
      sourceExtByPanelId?.[panel.id] ||
      (panel.imageUrl && /\.(webp|png|jpe?g)(?:$|\?)/i.exec(panel.imageUrl)?.[1]?.toLowerCase().replace("jpeg", "jpg")) ||
      "jpg";
    const sourceFile = `images/${baseName}.${detectedExt}`;
    const extracted = extractPanelNarration(panel);
    const hasImage = Boolean(panel.imageUrl);

    if (kind === "reels" || !effectiveIncludeCrops) {
      const durationSec = estimateReadingSeconds(extracted.fullText, kind, "full");
      beats.push({
        index: beats.length + 1,
        panelId: panel.id,
        panelOrder: panel.orderIndex,
        cropMode: "full",
        sourceFile,
        outputFile: sourceFile,
        isReusedCrop: false,
        startSec: Number(cursorSec.toFixed(1)),
        durationSec,
        motionHintAr:
          kind === "reels"
            ? "زوم بطيء للداخل (4%) أو تمرير رأسي ناعم — بدون فقاعات"
            : "كادر كامل ثابت مع زوم سينمائي خفيف (5%)",
        motionHintEn:
          kind === "reels" ? "Slow push-in 4% or gentle vertical tilt (clean art)" : "Establishing full frame + slow push-in 5%",
        narrationAr: extracted.fullText,
        speakerSummary: extracted.speakerSummary,
        hasImage,
        imageUrl: panel.imageUrl || null,
      });
      cursorSec += durationSec;
      continue;
    }

    // YouTube Zero-Extra-Image strategy:
    // Slice each existing bubble-free vertical image locally into 2–3 distinct 16:9 shots
    // (full establishing -> focus upper expression/face -> detail lower action/prop).
    const fullDur = estimateReadingSeconds(extracted.leadText, "youtube", "full");
    beats.push({
      index: beats.length + 1,
      panelId: panel.id,
      panelOrder: panel.orderIndex,
      cropMode: "full",
      sourceFile,
      outputFile: sourceFile,
      isReusedCrop: false,
      startSec: Number(cursorSec.toFixed(1)),
      durationSec: fullDur,
      motionHintAr: "كادر كامل تأسيسي مع حركة كاميرا بطيئة (5%)",
      motionHintEn: "Establishing wide shot + subtle 5% Ken Burns zoom",
      narrationAr: extracted.leadText,
      speakerSummary: extracted.speakerSummary,
      hasImage,
      imageUrl: panel.imageUrl || null,
    });
    cursorSec += fullDur;

    const focusDur = estimateReadingSeconds(extracted.tailText, "youtube", "focus");
    beats.push({
      index: beats.length + 1,
      panelId: panel.id,
      panelOrder: panel.orderIndex,
      cropMode: "focus",
      sourceFile,
      outputFile: `crops/${baseName}_focus.jpg`,
      isReusedCrop: true,
      startSec: Number(cursorSec.toFixed(1)),
      durationSec: focusDur,
      motionHintAr: "قص محلي علوي (16:9) لتعابير الشخصية من نفس الصورة",
      motionHintEn: "Local 16:9 upper focus crop (same source image, 0 extra AI)",
      narrationAr: extracted.tailText,
      speakerSummary: extracted.speakerSummary,
      hasImage,
      imageUrl: panel.imageUrl || null,
    });
    cursorSec += focusDur;

    const warrantsDetailBeat =
      panel.shotType === "climax" ||
      panel.shotType === "close-up" ||
      panel.gutterAfter === "dramatic" ||
      panel.bubbles.length >= 2 ||
      panel.orderIndex % 2 === 1;

    if (warrantsDetailBeat) {
      const detailText = extracted.detailText;
      const detailDur = estimateReadingSeconds(detailText, "youtube", "detail");
      beats.push({
        index: beats.length + 1,
        panelId: panel.id,
        panelOrder: panel.orderIndex,
        cropMode: "detail",
        sourceFile,
        outputFile: `crops/${baseName}_detail.jpg`,
        isReusedCrop: true,
        startSec: Number(cursorSec.toFixed(1)),
        durationSec: detailDur,
        motionHintAr: "قص محلي سفلي (16:9) لإبراز الحركة أو الأداة من نفس الصورة",
        motionHintEn: "Local 16:9 lower action/prop crop (same source image, 0 extra AI)",
        narrationAr: detailText,
        speakerSummary: "وصف بصري / انتقال",
        hasImage,
        imageUrl: panel.imageUrl || null,
      });
      cursorSec += detailDur;
    }
  }

  const totalShots = beats.length;
  const uniqueImages = panels.filter((p) => Boolean(p.imageUrl)).length;
  const reusedCropCount = beats.filter((b) => b.isReusedCrop).length;
  const aiSavedPercent =
    totalShots > 0 ? Math.max(0, Math.round(((totalShots - panels.length) / totalShots) * 100)) : 0;

  return {
    kind,
    includeCrops: effectiveIncludeCrops,
    totalPanels: panels.length,
    uniqueImages,
    totalShots,
    reusedCropCount,
    aiSavedPercent,
    totalDurationSec: Number(cursorSec.toFixed(1)),
    beats,
  };
}

/**
 * Pure geometry calculation for cropping a source image (typically 9:16) into a
 * target aspect ratio (16:9 for YouTube, 9:16 for Reels) without distortion.
 */
export function computeCropRect(
  srcW: number,
  srcH: number,
  mode: ShotCropMode,
  targetAspect: number,
): CropRect {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const srcAspect = safeW / safeH;

  let sw = safeW;
  let sh = safeH;

  if (mode === "full") {
    if (srcAspect > targetAspect) {
      sw = Math.round(safeH * targetAspect);
      sh = safeH;
    } else {
      sw = safeW;
      sh = Math.round(safeW / targetAspect);
    }
    return {
      sx: Math.round((safeW - sw) / 2),
      sy: Math.round((safeH - sh) / 2),
      sw,
      sh,
    };
  }

  // Tighter zoom for focus / detail crops while staying strictly inside source bounds.
  const zoomFactor = mode === "focus" ? 0.86 : 0.82;
  if (srcAspect > targetAspect) {
    sh = Math.round(safeH * zoomFactor);
    sw = Math.min(safeW, Math.round(sh * targetAspect));
  } else {
    sw = Math.round(safeW * zoomFactor);
    sh = Math.min(safeH, Math.round(sw / targetAspect));
  }

  const sx = Math.max(0, Math.round((safeW - sw) / 2));
  const maxSy = Math.max(0, safeH - sh);
  const sy =
    mode === "focus"
      ? Math.min(maxSy, Math.round(safeH * 0.12))
      : Math.min(maxSy, Math.max(0, safeH - sh - Math.round(safeH * 0.08)));

  return { sx, sy, sw, sh };
}

export function buildCleanScriptText(
  projectTitle: string,
  chapter: ChapterEntry,
  plan: MediaExportPlan,
): string {
  const headerLines = [
    `=== ${projectTitle} — الفصل ${chapter.number}: ${chapter.title} ===`,
    `نوع التصدير: ${plan.kind === "youtube" ? "فيديو YouTube (أفقي 16:9)" : "Reels / Shorts (عمودي 9:16)"}`,
    `عدد اللوحات الفريدة (بدون فقاعات): ${plan.totalPanels}`,
    `عدد اللقطات في المونتاج: ${plan.totalShots}${plan.reusedCropCount > 0 ? ` (${plan.reusedCropCount} قص محلي من نفس الصورة — توفير ${plan.aiSavedPercent}% من توليد الصور)` : ""}`,
    `المدة التقديرية الإجمالية: ~${formatClock(plan.totalDurationSec)}`,
    "ملاحظة: جميع الصور داخل images/ نظيفة تماماً بدون أي فقاعات حوار.",
    "",
    "--- السكربت والترتيب ---",
    "",
  ];

  const bodyLines = plan.beats.flatMap((b) => {
    const start = formatClock(b.startSec);
    const end = formatClock(b.startSec + b.durationSec);
    const reusedTag = b.isReusedCrop ? "  [قص محلي - نفس الصورة]" : "";
    return [
      `[${pad2(b.index)}] ${start} → ${end} (${b.durationSec}s) | ${b.outputFile}${reusedTag}`,
      `الحركة: ${b.motionHintAr}`,
      `النص: ${b.narrationAr}`,
      "",
    ];
  });

  return [...headerLines, ...bodyLines].join("\n").trimEnd() + "\n";
}

export function buildSrtFromPlan(plan: MediaExportPlan): string {
  const merged: Array<{ startSec: number; endSec: number; text: string }> = [];
  for (const b of plan.beats) {
    const text = cleanNarrationText(b.narrationAr);
    if (!text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.text === text) {
      prev.endSec = Math.max(prev.endSec, b.startSec + b.durationSec);
    } else {
      merged.push({
        startSec: b.startSec,
        endSec: b.startSec + b.durationSec,
        text,
      });
    }
  }
  return merged
    .map((m, idx) => {
      const start = formatSrtTime(m.startSec);
      const end = formatSrtTime(m.endSec);
      return `${idx + 1}\n${start} --> ${end}\n${m.text}\n`;
    })
    .join("\n");
}

export function buildPackReadme(
  projectTitle: string,
  chapter: ChapterEntry,
  plan: MediaExportPlan,
): string {
  const lines = [
    `${projectTitle} — الفصل ${chapter.number}: ${chapter.title}`,
    `الحزمة: ${plan.kind === "youtube" ? "YouTube Video Pack (16:9 — صفر صور AI إضافية)" : "Reels / Shorts Pack (9:16)"}`,
    "",
    "محتويات المجلد:",
    `  images/            ${plan.totalPanels} صور أصلية نظيفة بامتدادها الحقيقي (.png / .webp / .jpg) بدون فقاعات`,
  ];

  if (plan.kind === "youtube") {
    lines.push(
      `  youtube-frames/    ${plan.totalPanels} إطارات عريضة 16:9 (1280×720) بالنمط المختار دون قص مزعج`,
      "  concat-frames.txt  قائمة توقيت جاهزة لدمج الإطارات عبر FFmpeg",
      "  render-ffmpeg.txt  أوامر FFmpeg جاهزة لتوليد فيديو MP4 عالي الجودة",
    );
    if (plan.includeCrops) {
      lines.push(
        `  crops/             ${plan.reusedCropCount} لقطات 16:9 مقصوصة محلياً من نفس الصور (صفر صور AI إضافية)`,
      );
    }
  }

  lines.push(
    "  script-ar.txt      السكربت النصي المرتّب بالتوقيت وإرشادات الحركة",
    "  captions-ar.srt    ملف الترجمة/التعليق الصوتي جاهز للاستيراد في CapCut أو Premiere أو DaVinci",
    "  shots-manifest.json تفاصيل كل لقطة وترتيبها وزمنها",
    "",
    "طريقة الاستخدام السريعة:",
    "1. استورد إطارات youtube-frames/ (أو images/ لـ Reels) بالترتيب الرقمي (01، 02، ...) في برنامج المونتاج.",
    "2. أضف التعليق الصوتي أو ملف captions-ar.srt لمطابقة التوقيت.",
    "3. أو شغّل الأمر داخل render-ffmpeg.txt لإنتاج ملف MP4 مباشرةً من سطر الأوامر.",
  );

  return lines.join("\n") + "\n";
}

export interface ChapterBundle {
  bundleIndex: number;
  labelAr: string;
  rangeLabel: string;
  chapters: ChapterEntry[];
}

export interface MultiChapterTimelineEntry {
  kind: "chapter-card" | "panel-beat";
  index: number;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  arcName: string;
  startSec: number;
  durationSec: number;
  narrationAr: string;
  outputFile: string;
  beat?: MediaExportBeat;
}

export interface MultiChapterYouTubePlan {
  bundleLabel: string;
  chapterNumbers: number[];
  totalChapters: number;
  totalPanels: number;
  totalShots: number;
  reusedCropCount: number;
  aiSavedPercent: number;
  totalDurationSec: number;
  chapterStarts: Array<{
    chapterId: string;
    chapterNumber: number;
    title: string;
    startSec: number;
  }>;
  entries: MultiChapterTimelineEntry[];
}

export function groupChaptersIntoBundles(
  chapters: ChapterEntry[],
  bundleSize = 5,
): ChapterBundle[] {
  const safeSize = Math.max(1, Math.round(bundleSize));
  const sorted = [...chapters].sort((a, b) => a.number - b.number);
  const bundles: ChapterBundle[] = [];
  for (let i = 0; i < sorted.length; i += safeSize) {
    const slice = sorted.slice(i, i + safeSize);
    const first = slice[0]?.number ?? i + 1;
    const last = slice[slice.length - 1]?.number ?? first;
    const rangeLabel = first === last ? `${first}` : `${first}-${last}`;
    bundles.push({
      bundleIndex: bundles.length + 1,
      labelAr:
        first === last
          ? `الفصل ${first}`
          : `الفصول ${first} إلى ${last} (${slice.length} فصول)`,
      rangeLabel,
      chapters: slice,
    });
  }
  return bundles;
}

export function formatYouTubeTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${pad2(m)}:${pad2(s)}`;
}

export function buildMultiChapterYouTubePlan(
  chapters: ChapterEntry[],
  includeCrops = true,
  introCardDurationSec = 3.5,
): MultiChapterYouTubePlan {
  const sorted = [...chapters].sort((a, b) => a.number - b.number);
  const entries: MultiChapterTimelineEntry[] = [];
  const chapterStarts: MultiChapterYouTubePlan["chapterStarts"] = [];

  let cursorSec = 0;
  let totalPanels = 0;
  let totalShots = 0;
  let reusedCropCount = 0;

  for (const ch of sorted) {
    const chSlug = `ch${pad2(ch.number)}`;
    chapterStarts.push({
      chapterId: ch.id,
      chapterNumber: ch.number,
      title: ch.title,
      startSec: Number(cursorSec.toFixed(1)),
    });

    entries.push({
      kind: "chapter-card",
      index: entries.length + 1,
      chapterId: ch.id,
      chapterNumber: ch.number,
      chapterTitle: ch.title,
      arcName: ch.arcName || "",
      startSec: Number(cursorSec.toFixed(1)),
      durationSec: introCardDurationSec,
      narrationAr: `الفصل ${ch.number}: ${ch.title}`,
      outputFile: `youtube-frames/${chSlug}_00_title.jpg`,
    });
    cursorSec += introCardDurationSec;

    const chPlan = buildMediaExportPlan(ch, "youtube", includeCrops);
    totalPanels += chPlan.totalPanels;
    totalShots += chPlan.totalShots;
    reusedCropCount += chPlan.reusedCropCount;

    for (const beat of chPlan.beats) {
      const prefixedOutput = beat.isReusedCrop
        ? beat.outputFile.replace(/^crops\//, `crops/${chSlug}_`)
        : `images/${chSlug}_${beat.outputFile.replace(/^images\//, "")}`;
      entries.push({
        kind: "panel-beat",
        index: entries.length + 1,
        chapterId: ch.id,
        chapterNumber: ch.number,
        chapterTitle: ch.title,
        arcName: ch.arcName || "",
        startSec: Number(cursorSec.toFixed(1)),
        durationSec: beat.durationSec,
        narrationAr: beat.narrationAr,
        outputFile: prefixedOutput,
        beat,
      });
      cursorSec += beat.durationSec;
    }
  }

  const firstNum = sorted[0]?.number ?? 1;
  const lastNum = sorted[sorted.length - 1]?.number ?? firstNum;
  const aiSavedPercent =
    totalShots > 0 ? Math.max(0, Math.round(((totalShots - totalPanels) / totalShots) * 100)) : 0;

  return {
    bundleLabel: firstNum === lastNum ? `الفصل ${firstNum}` : `الفصول ${firstNum}-${lastNum}`,
    chapterNumbers: sorted.map((c) => c.number),
    totalChapters: sorted.length,
    totalPanels,
    totalShots,
    reusedCropCount,
    aiSavedPercent,
    totalDurationSec: Number(cursorSec.toFixed(1)),
    chapterStarts,
    entries,
  };
}

export function buildYouTubeChaptersTimestamps(plan: MultiChapterYouTubePlan): string {
  return plan.chapterStarts
    .map((cs) => `${formatYouTubeTimestamp(cs.startSec)} الفصل ${cs.chapterNumber}: ${cs.title}`)
    .join("\n");
}

export function buildMultiChapterScriptText(
  projectTitle: string,
  plan: MultiChapterYouTubePlan,
): string {
  const header = [
    `=== ${projectTitle} — حزمة يوتيوب (${plan.bundleLabel}) ===`,
    `عدد الفصول: ${plan.totalChapters} | إجمالي اللوحات الفريدة: ${plan.totalPanels} | إجمالي اللقطات: ${plan.totalShots}`,
    `المدة التقديرية: ~${formatClock(plan.totalDurationSec)} | توفير الصور: ${plan.aiSavedPercent}%`,
    "",
    "--- فواصل الفصول لوصف YouTube ---",
    buildYouTubeChaptersTimestamps(plan),
    "",
    "--- السكربت الزمني الكامل ---",
    "",
  ];
  const body = plan.entries.flatMap((e) => {
    const s = formatClock(e.startSec);
    const en = formatClock(e.startSec + e.durationSec);
    if (e.kind === "chapter-card") {
      return [
        `[${pad2(e.index)}] ${s} → ${en} (${e.durationSec}s) | ${e.outputFile}  [بطاقة فصل]`,
        `عنوان: الفصل ${e.chapterNumber}: ${e.chapterTitle}${e.arcName ? ` — ${e.arcName}` : ""}`,
        "",
      ];
    }
    return [
      `[${pad2(e.index)}] ${s} → ${en} (${e.durationSec}s) | ${e.outputFile}${e.beat?.isReusedCrop ? "  [قص محلي]" : ""}`,
      `النص: ${e.narrationAr}`,
      "",
    ];
  });
  return [...header, ...body].join("\n").trimEnd() + "\n";
}

export function buildMultiChapterSrt(plan: MultiChapterYouTubePlan): string {
  const merged: Array<{ startSec: number; endSec: number; text: string }> = [];
  for (const e of plan.entries) {
    const text = cleanNarrationText(e.narrationAr);
    if (!text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.text === text) {
      prev.endSec = Math.max(prev.endSec, e.startSec + e.durationSec);
    } else {
      merged.push({
        startSec: e.startSec,
        endSec: e.startSec + e.durationSec,
        text,
      });
    }
  }
  return merged
    .map((m, idx) => {
      const start = formatSrtTime(m.startSec);
      const end = formatSrtTime(m.endSec);
      return `${idx + 1}\n${start} --> ${end}\n${m.text}\n`;
    })
    .join("\n");
}

