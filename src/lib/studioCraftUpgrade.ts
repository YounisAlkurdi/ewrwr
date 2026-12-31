import { normalizeArabicEntityKey } from "./bibleExtractor";
import { computeChapterPresenceSummary } from "./draftBeatNormalizer";
import type { ChapterEntry, StoryboardPanel, StudioProject } from "../types/studio";

export type SfxMotionClass = "impact" | "crack" | "whisper" | "tension" | "whoosh";

export interface SfxMotionStyle {
  motion: SfxMotionClass;
  skewXDeg: number;
  strokeWidth: number;
  opacity: number;
  letterSpacingPx: number;
  hasEchoShadow: boolean;
  echoOffsetX: number;
  echoOffsetY: number;
  blurPx: number;
  fontScale: number;
}

/**
 * Classifies an Arabic or English comic SFX into semantic motion styling
 * matching pro webtoon lettering physics (sharp impacts vs soft whispers).
 */
export function classifySfxMotion(text?: string | null): SfxMotionStyle {
  const s = (text || "")
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .trim()
    .toLowerCase();
  if (/باا+م|بو+م|دوي|انفجار|طراخ|ارتطام|ضرب|boom|bam|bang|crash|slam|smash/.test(s)) {
    return {
      motion: "impact",
      skewXDeg: -12,
      strokeWidth: 9.5,
      opacity: 1,
      letterSpacingPx: 0,
      hasEchoShadow: true,
      echoOffsetX: 4,
      echoOffsetY: 5,
      blurPx: 0,
      fontScale: 1.12,
    };
  }
  if (/كرا+ك|تشقق|تصدع|تحطم|انكسر|زجاج|crack|snap|shatter|creak|clang/.test(s)) {
    return {
      motion: "crack",
      skewXDeg: -16,
      strokeWidth: 8.5,
      opacity: 1,
      letterSpacingPx: 0,
      hasEchoShadow: true,
      echoOffsetX: -3,
      echoOffsetY: 3,
      blurPx: 0,
      fontScale: 1.06,
    };
  }
  if (/انـ?دفاع|وش|هوو+ش|صفير|ريح|قطع|slash|whoosh|swish|dash|zip/.test(s)) {
    return {
      motion: "whoosh",
      skewXDeg: -20,
      strokeWidth: 7,
      opacity: 0.96,
      letterSpacingPx: 0,
      hasEchoShadow: true,
      echoOffsetX: 8,
      echoOffsetY: 0,
      blurPx: 0.35,
      fontScale: 1.08,
    };
  }
  if (/خفوت|هس+س|همس|صمت|أنفاس|نفس|whisper|hiss|drip|shh|rustle/.test(s)) {
    return {
      motion: "whisper",
      skewXDeg: -6,
      strokeWidth: 4.5,
      opacity: 0.84,
      letterSpacingPx: 0.5,
      hasEchoShadow: false,
      echoOffsetX: 0,
      echoOffsetY: 0,
      blurPx: 0.4,
      fontScale: 0.86,
    };
  }
  if (/تِ?ك|دق|نبض|خطو|صوت|tick|tock|thump|step|beep|buzz/.test(s)) {
    return {
      motion: "tension",
      skewXDeg: -8,
      strokeWidth: 6.5,
      opacity: 0.95,
      letterSpacingPx: 0,
      hasEchoShadow: false,
      echoOffsetX: 0,
      echoOffsetY: 0,
      blurPx: 0,
      fontScale: 0.94,
    };
  }
  return {
    motion: "impact",
    skewXDeg: -9,
    strokeWidth: 7.5,
    opacity: 1,
    letterSpacingPx: 0,
    hasEchoShadow: false,
    echoOffsetX: 0,
    echoOffsetY: 0,
    blurPx: 0,
    fontScale: 1,
  };
}

/**
 * Pro webtoon vertical clock (space = time):
 * tight = breathless action (36px), normal = conversation (136px), dramatic = dread/time-skip (360px).
 */
export function buildProGutterHeightPx(gutter?: StoryboardPanel["gutterAfter"]): number {
  if (gutter === "none") return 0;
  if (gutter === "tight") return 36;
  if (gutter === "dramatic") return 360;
  return 136;
}

/**
 * Subtle cross-gutter atmospheric tint bridging two panels when rain, fog, sparks, or speedlines appear.
 */
export function resolveCrossGutterAtmosphereCss(
  prevEffect?: StoryboardPanel["mangaEffect"],
  nextEffect?: StoryboardPanel["mangaEffect"],
): string | null {
  const combined = `${prevEffect || ""} ${nextEffect || ""}`;
  if (/\brain\b/.test(combined)) {
    return "repeating-linear-gradient(108deg, rgba(148,163,184,0.16) 0 1px, transparent 1px 14px)";
  }
  if (/\b(?:smoke|dark-frame)\b/.test(combined)) {
    return "linear-gradient(180deg, rgba(15,23,42,0.22) 0%, rgba(148,163,184,0.08) 50%, rgba(15,23,42,0.22) 100%)";
  }
  if (/\b(?:impact-burst|speed-radial|speed-vertical|speed-diagonal|speed-zoom)\b/.test(combined)) {
    return "radial-gradient(ellipse at 50% 50%, rgba(251,191,36,0.18) 0%, transparent 72%)";
  }
  return null;
}

function stableShortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Computes a deterministic upstream dependency fingerprint for a panel so edits to
 * locations, side landmarks, outfits, wear, or shot framing can flag stale renders.
 */
export function computePanelDependencyFingerprint(
  project: StudioProject,
  panel: StoryboardPanel,
): string {
  const env = project.environments.find((e) => e.id === panel.environmentId);
  const sub = env?.subLandmarks?.find((s) => s.id === panel.subLandmarkId);
  const chars = [...panel.characterIds].sort().join(",");
  const payload = [
    panel.environmentId || "",
    env?.englishDesc || env?.name || "",
    env?.landmarks || "",
    panel.subLandmarkId || "",
    sub?.englishDesc || sub?.name || "",
    chars,
    panel.outfitId || "",
    panel.outfitWearCondition || "",
    panel.shotType || "",
    panel.cameraAngle || "",
    panel.blockingAxis || "",
    (panel.action || "").slice(0, 120),
  ].join("|");
  return `fp-${stableShortHash(payload)}`;
}

export interface StalePanelFinding {
  panelId: string;
  orderIndex: number;
  reasons: string[];
}

function parseIsoMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Flags rendered panels whose upstream references (location, side landmark, character portrait)
 * or chapter draft revision were updated AFTER the panel's image was generated.
 */
export function detectStalePanels(
  project: StudioProject,
  chapter: ChapterEntry,
): StalePanelFinding[] {
  const findings: StalePanelFinding[] = [];
  const activeRev =
    chapter.revisions.find((r) => r.id === chapter.activeRevisionId) ||
    chapter.revisions[chapter.revisions.length - 1];
  const revMs = parseIsoMs(activeRev?.updatedAt || activeRev?.createdAt);

  for (const panel of chapter.panels || []) {
    if (!panel.imageUrl) continue;
    const renderMs = parseIsoMs(panel.imageUpdatedAt);
    if (renderMs <= 0) continue;

    const reasons: string[] = [];
    const env = project.environments.find((e) => e.id === panel.environmentId);
    if (env && parseIsoMs(env.referenceUpdatedAt) > renderMs + 1000) {
      reasons.push(`تحدّث مرجع المكان (${env.name})`);
    }
    const sub = env?.subLandmarks?.find((s) => s.id === panel.subLandmarkId);
    if (sub && parseIsoMs(sub.referenceUpdatedAt) > renderMs + 1000) {
      reasons.push(`تحدّث المعلم الفرعي (${sub.name})`);
    }
    for (const cid of panel.characterIds || []) {
      const ch = project.characters.find((c) => c.id === cid);
      if (ch && parseIsoMs(ch.portraitUpdatedAt) > renderMs + 1000) {
        reasons.push(`تحدّث مرجع الشخصية (${ch.canonicalName})`);
        break;
      }
    }
    if (revMs > renderMs + 5000) {
      reasons.push("تعدّلت مسودة الفصل بعد رسم اللوحة");
    }

    if (reasons.length > 0) {
      findings.push({
        panelId: panel.id,
        orderIndex: panel.orderIndex,
        reasons,
      });
    }
  }
  return findings;
}

export interface ChapterReadinessReport {
  hasPlan: boolean;
  hasDraft: boolean;
  hasReferenceLock: boolean;
  presentCharsTotal: number;
  presentCharsReady: number;
  envsTotal: number;
  envsReady: number;
  subLandmarksTotal: number;
  subLandmarksReady: number;
  panelsCount: number;
  renderedCount: number;
  staleCount: number;
  readyToRender: boolean;
  stageStep: 1 | 2 | 3 | 4 | 5;
  missingSummaryAr: string;
}

/**
 * Single concise readiness summary for WorkspaceView & AutomationView so writers see
 * exact chapter blockers before spending any image API calls.
 */
export function computeChapterReadiness(
  project: StudioProject,
  chapter: ChapterEntry,
): ChapterReadinessReport {
  const hasPlan = (chapter.plan?.scenes || []).length > 0;
  const activeRev =
    chapter.revisions.find((r) => r.id === chapter.activeRevisionId) ||
    chapter.revisions[chapter.revisions.length - 1];
  const hasDraft = Boolean(activeRev && (activeRev.text.trim().length > 0 || (activeRev.structuredBeats || []).length > 0));
  const hasReferenceLock = Boolean(chapter.referenceLock);

  const presence = computeChapterPresenceSummary(project, chapter);
  const presentChars = project.characters.filter((c) => presence.presentCharacterIds.includes(c.id));
  const presentCharsReady = presentChars.filter((c) => Boolean(c.portraitUrl)).length;

  const usedEnvs = project.environments.filter((e) => presence.usedEnvironmentIds.includes(e.id));
  const envsReady = usedEnvs.filter((e) => Boolean(e.referenceUrl)).length;

  const referencedSubIds = new Set<string>();
  for (const sc of chapter.plan?.scenes || []) {
    for (const sid of sc.sideLandmarkIds || []) referencedSubIds.add(sid);
  }
  for (const pan of chapter.panels || []) {
    if (pan.subLandmarkId) referencedSubIds.add(pan.subLandmarkId);
  }
  const allSubs = usedEnvs.flatMap((e) => e.subLandmarks || []);
  const relevantSubs =
    referencedSubIds.size > 0
      ? project.environments.flatMap((e) => e.subLandmarks || []).filter((s) => referencedSubIds.has(s.id))
      : allSubs;
  const subLandmarksReady = relevantSubs.filter((s) => Boolean(s.referenceUrl)).length;

  const panelsCount = (chapter.panels || []).length;
  const renderedCount = (chapter.panels || []).filter((p) => Boolean(p.imageUrl)).length;
  const staleCount = detectStalePanels(project, chapter).length;

  const blockers: string[] = [];
  if (!hasPlan) blockers.push("خطة المشاهد");
  if (!hasDraft) blockers.push("المسودة");
  if (presentChars.length - presentCharsReady > 0) {
    blockers.push(`${presentChars.length - presentCharsReady} مرجع شخصية`);
  }
  if (usedEnvs.length - envsReady > 0) {
    blockers.push(`${usedEnvs.length - envsReady} مرجع موقع`);
  }
  if (panelsCount === 0) blockers.push("اللوحات");

  const readyToRender =
    hasDraft &&
    panelsCount > 0 &&
    presentCharsReady === presentChars.length &&
    envsReady === usedEnvs.length;

  const stageStep: 1 | 2 | 3 | 4 | 5 =
    !hasPlan || !hasDraft
      ? 1
      : presentCharsReady < presentChars.length || envsReady < usedEnvs.length
        ? 2
        : panelsCount === 0
          ? 3
          : renderedCount < panelsCount || staleCount > 0
            ? 4
            : 5;

  return {
    hasPlan,
    hasDraft,
    hasReferenceLock,
    presentCharsTotal: presentChars.length,
    presentCharsReady,
    envsTotal: usedEnvs.length,
    envsReady,
    subLandmarksTotal: relevantSubs.length,
    subLandmarksReady,
    panelsCount,
    renderedCount,
    staleCount,
    readyToRender,
    stageStep,
    missingSummaryAr:
      blockers.length > 0
        ? `الناقص قبل الرسم: ${blockers.join(" · ")}`
        : staleCount > 0
          ? `جاهز مع ${staleCount} لوحة قديمة بعد تعديل مرجع/مسودة`
          : "جاهز للرسم والتصدير",
  };
}

/**
 * Matches side landmark names mentioned inside a scene's draft beats/notes
 * so scene plans keep sideLandmarkIds synchronized automatically.
 */
export function matchSceneSideLandmarkIds(
  project: StudioProject,
  sceneText: string,
  existingIds: string[] = [],
): string[] {
  const hay = normalizeArabicEntityKey(sceneText);
  if (!hay) return existingIds;
  const out = new Set<string>(existingIds);
  for (const env of project.environments || []) {
    for (const sl of env.subLandmarks || []) {
      const sk = normalizeArabicEntityKey(sl.name);
      if (sk.length >= 3 && hay.includes(sk)) {
        out.add(sl.id);
      }
    }
  }
  return Array.from(out);
}

const SINGLE_ONLY_SHAPES = new Set([
  "eye-slit",
  "diagonal-slash",
  "diagonal-clash",
  "corner-overlap",
  "stepped-cut",
]);

export type HybridRenderJob =
  | { kind: "pair"; panels: [StoryboardPanel, StoryboardPanel] }
  | { kind: "single"; panel: StoryboardPanel };

export interface HybridRenderPlan {
  jobs: HybridRenderJob[];
  estimatedCalls: number;
  pairedPanelsCount: number;
  singlePanelsCount: number;
}

/**
 * Groups consecutive pending guided/normal panels in the same scene & environment
 * into 2-panel strip batches (1 API call = 2 panels) while isolating hero/splash/
 * wide/editorial-cut panels as dedicated 1x single renders (~35-40% call savings).
 */
export function buildHybridRenderPlan(
  targetPanels: StoryboardPanel[],
  mode: "hybrid-2x" | "single" = "hybrid-2x",
): HybridRenderPlan {
  if (mode === "single" || targetPanels.length <= 1) {
    return {
      jobs: targetPanels.map((panel) => ({ kind: "single", panel })),
      estimatedCalls: targetPanels.length,
      pairedPanelsCount: 0,
      singlePanelsCount: targetPanels.length,
    };
  }

  const isPairEligible = (p: StoryboardPanel): boolean => {
    if (p.renderLane === "hero") return false;
    if (p.isHeroPropShot) return false;
    if (p.panelFormat === "splash" || p.panelFormat === "wide") return false;
    if (p.frameShape && SINGLE_ONLY_SHAPES.has(p.frameShape)) return false;
    if ((p.screenOverlays || []).length > 0) return false;
    return true;
  };

  const jobs: HybridRenderJob[] = [];
  let pairedPanelsCount = 0;
  let singlePanelsCount = 0;

  for (let i = 0; i < targetPanels.length; i++) {
    const curr = targetPanels[i];
    const next = targetPanels[i + 1];
    if (
      next &&
      isPairEligible(curr) &&
      isPairEligible(next) &&
      curr.sceneIndex === next.sceneIndex &&
      (curr.environmentId || "") === (next.environmentId || "")
    ) {
      jobs.push({ kind: "pair", panels: [curr, next] });
      pairedPanelsCount += 2;
      i += 1;
    } else {
      jobs.push({ kind: "single", panel: curr });
      singlePanelsCount += 1;
    }
  }

  return {
    jobs,
    estimatedCalls: jobs.length,
    pairedPanelsCount,
    singlePanelsCount,
  };
}
