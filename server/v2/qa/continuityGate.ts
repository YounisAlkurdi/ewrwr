import {
  type PanelRecord,
  type ProjectSnapshot,
  type PropCardRecord,
  isPermanentCloudUrl,
  normalizeEntityKey,
} from "../domain/entities";
import { NotFoundError } from "../domain/errors";
import {
  type CompilePromptOptions,
  type CompiledPromptResult,
  compilePanelPrompt,
  findMatchingProp,
  isEmptyPropName,
} from "../prompt/promptCompiler";

export type GateSeverity = "error" | "warning";

export interface GateIssue {
  code:
    | "MISSING_ENVIRONMENT"
    | "ENV_REF_MISSING"
    | "DELETED_OR_MISSING_ENV"
    | "SUB_ENV_MISMATCH"
    | "EMPTY_VISUAL_DIRECTION"
    | "ARABIC_LEAK_IN_ENGLISH_PROMPT"
    | "PROP_GRASP_CONFLICT"
    | "PROP_CARD_MISSING"
    | "DUPLICATE_BUBBLE_ID"
    | "MISSING_BUBBLE_ID"
    | "EMPTY_BUBBLE_TEXT"
    | "SCENE_ENV_JUMP"
    | "PROMPT_BUDGET_TRIMMED"
    | "BAD_IMAGE_DIMENSIONS";
  severity: GateSeverity;
  message: string;
  fixHint: string;
}

export interface PanelGateReport {
  panelId: string;
  orderIndex: number;
  sceneIndex: number;
  canGenerate: boolean;
  score: number;
  errors: GateIssue[];
  warnings: GateIssue[];
  compiled: CompiledPromptResult;
}

export interface ChapterPreflightReport {
  projectId: string;
  chapterId: string;
  chapterNumber: number;
  totalPanels: number;
  readyPanels: number;
  blockedPanels: number;
  averageScore: number;
  totalEstimatedTokens: number;
  issueCountsByCode: Record<string, number>;
  panels: PanelGateReport[];
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const RESTING_CONTEXT_RE = /\b(lying\s+(?:next\s+to|on|beside)|resting\s+(?:on|beside|next\s+to)|placed\s+(?:on|beside)|mounted\s+on)\b|موضوعة\s+على|ملقاة\s+على|عقاربها\s+بجوار/i;
const ACTIVE_HAND_VERB_RE = /\b(hold|holds|holding|grab|grabs|grabbing|grip|grips|gripping|drop|drops|dropping|lift|lifts|lifting|carry|carries|carrying|clutch|clutches|clutching|wave|waving|raise|raises|raising)\b|يمسك|تشد|يسقط|يرفع|يحمل/i;
const ERROR_PENALTY = 30;
const WARNING_PENALTY = 8;

function isPropRestingOnSurface(panel: PanelRecord): boolean {
  const combined = `${panel.englishVisualPrompt || ""} ${panel.action || ""}`;
  return RESTING_CONTEXT_RE.test(combined) && !ACTIVE_HAND_VERB_RE.test(combined);
}

/**
 * Evaluates a single panel BEFORE spending image-generation credits (and validates
 * image dimensions if already generated). Zero LLM calls, 100% deterministic.
 */
export function evaluatePanelGate(
  snapshot: ProjectSnapshot,
  panel: PanelRecord,
  options: CompilePromptOptions & {
    prevPanelInSameScene?: PanelRecord | null;
    expectedPortrait?: boolean;
  } = {},
): PanelGateReport {
  const issues: GateIssue[] = [];
  const compiled = compilePanelPrompt(snapshot, panel, options);

  // 1. Environment & Sub-landmark referential integrity
  if (!panel.environmentId) {
    issues.push({
      code: "MISSING_ENVIRONMENT",
      severity: "error",
      message: `اللوحة #${panel.orderIndex} غير مربوطة بأي مكان (environmentId).`,
      fixHint: "اربط اللوحة بمكان ثابت من الدليل قبل توليد الصورة لضمان ثبات الخلفية.",
    });
  } else {
    const env = snapshot.environments.find((e) => e.id === panel.environmentId);
    if (!env) {
      issues.push({
        code: "DELETED_OR_MISSING_ENV",
        severity: "error",
        message: `المكان المربوط (${panel.environmentId}) غير موجود أو محذوف.`,
        fixHint: "اختر مكاناً حياً من قائمة الأماكن الحالية.",
      });
    } else {
      if (!isPermanentCloudUrl(env.referenceUrl)) {
        issues.push({
          code: "ENV_REF_MISSING",
          severity: "warning",
          message: `المكان "${env.name}" بلا صورة مرجعية سحابية دائمة.`,
          fixHint: "ولّد مرجع المكان أولاً لتثبيت الزوايا والألوان عبر كل اللوحات.",
        });
      }
      if (panel.subLandmarkId && !env.subLandmarks.some((s) => s.id === panel.subLandmarkId)) {
        issues.push({
          code: "SUB_ENV_MISMATCH",
          severity: "error",
          message: `المعلم الفرعي (${panel.subLandmarkId}) لا يتبع للمكان "${env.name}".`,
          fixHint: "صحّح المعلم الفرعي أو بدّل المكان إلى الأب الصحيح.",
        });
      }
    }
  }

  // 2. Scene environment jump check (catches swapped-environment bugs inside the same scene!)
  const prev = options.prevPanelInSameScene;
  if (
    prev &&
    prev.sceneIndex === panel.sceneIndex &&
    prev.environmentId &&
    panel.environmentId &&
    prev.environmentId !== panel.environmentId
  ) {
    issues.push({
      code: "SCENE_ENV_JUMP",
      severity: "warning",
      message: `قفز مفاجئ في المكان داخل المشهد #${panel.sceneIndex} بين اللوحة #${prev.orderIndex} واللوحة #${panel.orderIndex}.`,
      fixHint: "تحقق إن كان تبديل المكان مقصوداً؛ وإلا وحّد environmentId لنفس المشهد.",
    });
  }

  // 3. Visual direction & Arabic leakage
  const hasEnglish = Boolean(panel.englishVisualPrompt.trim());
  const hasAction = Boolean(panel.action.trim());
  if (!hasEnglish && !hasAction) {
    issues.push({
      code: "EMPTY_VISUAL_DIRECTION",
      severity: "error",
      message: `اللوحة #${panel.orderIndex} بلا وصف بصري أو حدث (englishVisualPrompt / action).`,
      fixHint: "اكتب وصف الحركة أو اللقطة قبل استدعاء نموذج الصور لتفادي صورة عشوائية مهدرة.",
    });
  } else if (hasEnglish && ARABIC_CHAR_RE.test(panel.englishVisualPrompt)) {
    issues.push({
      code: "ARABIC_LEAK_IN_ENGLISH_PROMPT",
      severity: "warning",
      message: "يوجد نص عربي متسرّب داخل englishVisualPrompt.",
      fixHint: "حوّل الوصف البصري بالكامل إلى الإنجليزية لضمان التزام نموذج الرسم.",
    });
  }

  // 4. Prop card & grasp conflict (ignores empty placeholders like "بدون" and allows surface rest shots)
  if (!isEmptyPropName(panel.activePropName)) {
    const matchedProp = findMatchingProp(snapshot.propCards, panel.activePropName);
    if (!matchedProp) {
      issues.push({
        code: "PROP_CARD_MISSING",
        severity: "warning",
        message: `الأداة "${panel.activePropName}" غير مسجّلة في بطاقات الأدوات (propCards).`,
        fixHint: "أضف بطاقة أداة قياسية لها لضمان ثبات شكلها وحجمها في اللقطات القريبة.",
      });
    } else if (
      matchedProp.defaultGrasp &&
      panel.graspType &&
      normalizeEntityKey(panel.graspType) !== normalizeEntityKey(matchedProp.defaultGrasp) &&
      !(normalizeEntityKey(panel.graspType) === "rest" && isPropRestingOnSurface(panel))
    ) {
      issues.push({
        code: "PROP_GRASP_CONFLICT",
        severity: "warning",
        message: `تعارض قبضة الأداة "${matchedProp.name}": اللوحة تستخدم "${panel.graspType}" بينما القياسي "${matchedProp.defaultGrasp}".`,
        fixHint: `اضبط graspType على "${matchedProp.defaultGrasp}" أو وثّق سبب التغيير.`,
      });
    }
  }

  // 5. Bubble integrity
  const seenBubbleIds = new Set<string>();
  for (const bubble of panel.bubbles) {
    if (!bubble.id || !bubble.id.trim()) {
      issues.push({
        code: "MISSING_BUBBLE_ID",
        severity: "error",
        message: `توجد فقاعة بلا معرّف (id) في اللوحة #${panel.orderIndex}.`,
        fixHint: "عيّن معرّفاً فريداً لكل فقاعة لتفادي فقدان التموضع عند الدمج.",
      });
    } else if (seenBubbleIds.has(bubble.id)) {
      issues.push({
        code: "DUPLICATE_BUBBLE_ID",
        severity: "error",
        message: `معرّف الفقاعة "${bubble.id}" مكرر داخل اللوحة #${panel.orderIndex}.`,
        fixHint: "امنح كل فقاعة معرّفاً مختلفاً داخل نفس اللوحة.",
      });
    } else {
      seenBubbleIds.add(bubble.id);
    }
    if (!bubble.text.trim()) {
      issues.push({
        code: "EMPTY_BUBBLE_TEXT",
        severity: "warning",
        message: `توجد فقاعة بنص فارغ في اللوحة #${panel.orderIndex}.`,
        fixHint: "احذف الفقاعة الفارغة أو اكتب نصها قبل التركيب.",
      });
    }
  }

  // 6. Prompt trimming warning
  if (compiled.trimmedFields.length > 0) {
    issues.push({
      code: "PROMPT_BUDGET_TRIMMED",
      severity: "warning",
      message: `تم اختصار بعض الحقول (${compiled.trimmedFields.join(", ")}) للالتزام بسقف التوكنز.`,
      fixHint: "اختصر الوصف الإنجليزي للأماكن/الحركة لتحسين الدقة بدون قص.",
    });
  }

  // 7. Post-generation image dimension sanity check
  if (panel.naturalWidth !== null && panel.naturalHeight !== null) {
    const w = panel.naturalWidth;
    const h = panel.naturalHeight;
    const ratio = w > 0 && h > 0 ? w / h : 0;
    const invalidSize = w <= 0 || h <= 0;
    const extremeRatio = options.expectedPortrait
      ? ratio > 1.35 || ratio < 0.25
      : ratio > 4.0 || ratio < 0.2;
    if (invalidSize || extremeRatio) {
      issues.push({
        code: "BAD_IMAGE_DIMENSIONS",
        severity: "error",
        message: `أبعاد الصورة غير طبيعية (${w}×${h}) للوحة #${panel.orderIndex}.`,
        fixHint: "أعد توليد الصورة أو قصّها بنسبة عمودية صحيحة للويبتون.",
      });
    }
  }

  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  const rawScore = 100 - errors.length * ERROR_PENALTY - warnings.length * WARNING_PENALTY;
  const score = Math.max(0, Math.min(100, rawScore));

  return {
    panelId: panel.id,
    orderIndex: panel.orderIndex,
    sceneIndex: panel.sceneIndex,
    canGenerate: errors.length === 0,
    score,
    errors,
    warnings,
    compiled,
  };
}

/**
 * Audits an entire chapter before triggering paid panel generation.
 */
export function auditChapterContinuity(
  snapshot: ProjectSnapshot,
  chapterId: string,
  options: CompilePromptOptions = {},
): ChapterPreflightReport {
  const chapter = snapshot.chapters.find((c) => c.id === chapterId);
  if (!chapter) {
    throw new NotFoundError("الفصل غير موجود في لقطة المشروع.", { chapterId });
  }

  const sortedPanels = [...chapter.panels].sort((a, b) => a.orderIndex - b.orderIndex);
  const reports: PanelGateReport[] = [];
  const issueCountsByCode: Record<string, number> = {};

  for (let i = 0; i < sortedPanels.length; i += 1) {
    const panel = sortedPanels[i];
    const prev = i > 0 ? sortedPanels[i - 1] : null;
    const report = evaluatePanelGate(snapshot, panel, {
      ...options,
      prevPanelInSameScene: prev,
    });
    reports.push(report);
    for (const issue of [...report.errors, ...report.warnings]) {
      issueCountsByCode[issue.code] = (issueCountsByCode[issue.code] ?? 0) + 1;
    }
  }

  const readyPanels = reports.filter((r) => r.canGenerate).length;
  const blockedPanels = reports.length - readyPanels;
  const averageScore =
    reports.length > 0
      ? Math.round(reports.reduce((acc, r) => acc + r.score, 0) / reports.length)
      : 100;
  const totalEstimatedTokens = reports.reduce(
    (acc, r) => acc + r.compiled.estimatedTokens,
    0,
  );

  return {
    projectId: snapshot.project.id,
    chapterId: chapter.id,
    chapterNumber: chapter.number,
    totalPanels: reports.length,
    readyPanels,
    blockedPanels,
    averageScore,
    totalEstimatedTokens,
    issueCountsByCode,
    panels: reports,
  };
}
