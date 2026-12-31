import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  ExternalLink,
  Eye,
  FastForward,
  Loader2,
  Play,
  Settings2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { getNodeCatalogItem, NODE_CATEGORIES } from "../lib/workflowCatalog";
import {
  applyTriggerCascade,
  CHAPTER_SCOPED_NODE_TYPES,
  formatBatchRangePreviewAr,
  resolveTriggerChapterState,
} from "../lib/workflowPrologueSync";
import { getUpstreamNodeInputs } from "../lib/workflowRunner";
import type { WorkflowDefinition, WorkflowNode } from "../types/workflow";
import { SafeImage } from "./SafeImage";

interface NodeInspectorModalProps {
  workflow: WorkflowDefinition;
  node: WorkflowNode;
  isExecuting: boolean;
  onClose: () => void;
  onUpdateNode: (nodeId: string, updater: (prev: WorkflowNode) => WorkflowNode) => void;
  onUpdateWorkflow?: (updater: (prev: WorkflowDefinition) => WorkflowDefinition) => void;
  onRunSingleNode: (nodeId: string) => void;
  onRunFromNode: (nodeId: string) => void;
  onOpenProviders: () => void;
}

export function NodeInspectorModal({
  workflow,
  node,
  isExecuting,
  onClose,
  onUpdateNode,
  onUpdateWorkflow,
  onRunSingleNode,
  onRunFromNode,
  onOpenProviders,
}: NodeInspectorModalProps) {
  const catalog = getNodeCatalogItem(node.type);
  const catMeta = NODE_CATEGORIES.find((c) => c.id === node.category) || NODE_CATEGORIES[0];

  const [inputMode, setInputMode] = useState<"schema" | "json">("schema");
  const [outputMode, setOutputMode] = useState<"preview" | "json">("preview");
  const triggerState = useMemo(() => resolveTriggerChapterState(workflow), [workflow]);

  const upstreamInput = useMemo(() => {
    const live = getUpstreamNodeInputs(workflow, node.id);
    if (Object.keys(live).length > 0) return live;
    if (node.lastInput && typeof node.lastInput === "object") {
      return node.lastInput as Record<string, unknown>;
    }
    return {};
  }, [workflow, node.id, node.lastInput]);

  const outputObj =
    node.lastOutput && typeof node.lastOutput === "object"
      ? (node.lastOutput as Record<string, unknown>)
      : null;

  const updateParam = (key: string, value: unknown) => {
    if (
      onUpdateWorkflow &&
      (node.type === "manual_trigger" || node.type === "batch_trigger")
    ) {
      onUpdateWorkflow((prev) => applyTriggerCascade(prev, node.id, key, value));
      return;
    }
    onUpdateNode(node.id, (prev) => ({
      ...prev,
      parameters: { ...prev.parameters, [key]: value },
    }));
  };

  const isTriggerNode = node.type === "manual_trigger" || node.type === "batch_trigger";
  const isAppendNextBatch =
    node.type === "batch_trigger" && node.parameters?.batchMode !== "from-chapter";
  const isChapterScopedNode = CHAPTER_SCOPED_NODE_TYPES.has(node.type);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 md:p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1320px] h-[88vh] bg-sheet border border-line-strong rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Modal Bar */}
        <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-3 bg-paper">
          <div className="flex items-center gap-3 min-w-0">
            <span
              style={{ backgroundColor: catMeta.accentHex }}
              className="w-2.5 h-2.5 rounded-full shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-ink truncate">{node.title}</h2>
                <span className="text-xs text-muted">· {catMeta.label}</span>
              </div>
              <p className="text-xs text-muted truncate">{catalog.shortDesc}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => onRunSingleNode(node.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-accent text-white rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {node.status === "running" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>تشغيل هذه الخطوة</span>
            </button>

            <button
              type="button"
              disabled={isExecuting}
              onClick={() => onRunFromNode(node.id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-sheet border border-line-strong text-ink rounded-lg hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <FastForward className="w-3.5 h-3.5" />
              <span>التشغيل من هنا</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق نافذة الفحص"
              className="p-2 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Three-Column n8n Inspector Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-line">
          {/* Column 1: INPUT */}
          <section className="lg:col-span-3 flex flex-col min-h-0 bg-paper/40">
            <div className="px-4 py-2.5 border-b border-line flex items-center justify-between">
              <span className="text-xs font-bold text-ink">المدخلات (Input)</span>
              <div className="flex items-center gap-1 bg-subtle p-0.5 rounded-md text-[11px]">
                <button
                  type="button"
                  onClick={() => setInputMode("schema")}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    inputMode === "schema" ? "bg-sheet text-ink font-medium shadow-xs" : "text-muted"
                  }`}
                >
                  منظم
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode("json")}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    inputMode === "json" ? "bg-sheet text-ink font-medium shadow-xs" : "text-muted"
                  }`}
                >
                  JSON
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 text-xs">
              {Object.keys(upstreamInput).length === 0 ? (
                <div className="text-muted py-8 text-center space-y-1.5">
                  <p className="font-medium text-ink">لا توجد بيانات واردة بعد</p>
                  <p className="text-[11px] leading-relaxed">
                    قم بتشغيل العقد السابقة المتصلة بهذه العقدة لعرض مدخلاتها الحية هنا.
                  </p>
                </div>
              ) : inputMode === "json" ? (
                <pre
                  dir="ltr"
                  className="font-mono text-[11px] leading-relaxed bg-sheet border border-line rounded-lg p-3 overflow-x-auto text-ink"
                >
                  {JSON.stringify(upstreamInput, null, 2)}
                </pre>
              ) : (
                <div className="space-y-2">
                  {Object.entries(upstreamInput).map(([key, val]) => (
                    <div
                      key={key}
                      className="bg-sheet border border-line rounded-lg p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-accent truncate">
                          {key}
                        </span>
                        <span className="text-[10px] text-muted">
                          {Array.isArray(val) ? `مصفوفة (${val.length})` : typeof val}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted break-words line-clamp-3">
                        {typeof val === "string"
                          ? val
                          : typeof val === "number" || typeof val === "boolean"
                            ? String(val)
                            : JSON.stringify(val).slice(0, 180)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Column 2: PARAMETERS */}
          <section className="lg:col-span-4 flex flex-col min-h-0 bg-sheet">
            <div className="px-4 py-2.5 border-b border-line flex items-center justify-between">
              <span className="text-xs font-bold text-ink">الإعدادات (Parameters)</span>
              <button
                type="button"
                onClick={onOpenProviders}
                className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline cursor-pointer"
              >
                <Settings2 className="w-3 h-3" />
                <span>المزودون والنماذج</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Editable Title */}
              <div>
                <label className="block text-xs font-medium text-ink mb-1">اسم العقدة</label>
                <input
                  type="text"
                  value={node.title}
                  onChange={(e) =>
                    onUpdateNode(node.id, (prev) => ({ ...prev, title: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-lg text-ink focus:outline-none focus:border-accent"
                />
              </div>

              {catalog.paramFields.map((field) => {
                const rawVal =
                  node.parameters?.[field.key] !== undefined
                    ? node.parameters[field.key]
                    : catalog.defaultParameters?.[field.key];
                if (field.type === "boolean") {
                  return (
                    <label
                      key={field.key}
                      className="flex items-center justify-between gap-3 p-3 bg-paper border border-line rounded-lg cursor-pointer"
                    >
                      <span className="text-xs font-medium text-ink">{field.label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(rawVal)}
                        onChange={(e) => updateParam(field.key, e.target.checked)}
                        className="w-4 h-4 accent-accent cursor-pointer"
                      />
                    </label>
                  );
                }
                if (field.type === "select") {
                  return (
                    <div key={field.key}>
                      <label className="block text-xs font-medium text-ink mb-1">
                        {field.label}
                      </label>
                      <select
                        value={String(rawVal ?? "")}
                        onChange={(e) => updateParam(field.key, e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-lg text-ink focus:outline-none focus:border-accent cursor-pointer"
                      >
                        {(field.options || []).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                }
                if (field.type === "textarea") {
                  return (
                    <div key={field.key}>
                      <label className="block text-xs font-medium text-ink mb-1">
                        {field.label}
                      </label>
                      <textarea
                        rows={3}
                        value={String(rawVal ?? "")}
                        placeholder={field.placeholder}
                        onChange={(e) => updateParam(field.key, e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-lg text-ink focus:outline-none focus:border-accent leading-relaxed"
                      />
                    </div>
                  );
                }
                if (field.type === "number") {
                  const isIgnoredStartChapter =
                    isAppendNextBatch && field.key === "startChapter";
                  return (
                    <div key={field.key} className={isIgnoredStartChapter ? "opacity-55" : ""}>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-medium text-ink">
                          {field.label}
                        </label>
                        {isIgnoredStartChapter && (
                          <span className="text-[10px] text-muted">تلقائي بعد آخر فصل</span>
                        )}
                      </div>
                      <input
                        type="number"
                        disabled={isIgnoredStartChapter}
                        min={field.min}
                        max={field.max}
                        step={field.max && field.max <= 1 ? 0.05 : 1}
                        value={Number(rawVal ?? 0)}
                        onChange={(e) => updateParam(field.key, Number(e.target.value))}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-paper border border-line rounded-lg text-ink focus:outline-none focus:border-accent disabled:cursor-not-allowed"
                      />
                    </div>
                  );
                }
                return (
                  <div key={field.key}>
                    <label className="block text-xs font-medium text-ink mb-1">{field.label}</label>
                    <input
                      type="text"
                      value={String(rawVal ?? "")}
                      placeholder={field.placeholder}
                      onChange={(e) => updateParam(field.key, e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-paper border border-line rounded-lg text-ink focus:outline-none focus:border-accent"
                    />
                  </div>
                );
              })}

              {/* Smart Chapter 0 & Batch Sync Summary */}
              {isTriggerNode && triggerState && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1 leading-relaxed ${
                    triggerState.hasPrologueInQueue
                      ? "bg-amber-50/70 dark:bg-amber-950/30 border-amber-300/70 dark:border-amber-800 text-amber-950 dark:text-amber-100"
                      : "bg-paper border-line text-muted"
                  }`}
                >
                  <p className="font-semibold text-ink">{formatBatchRangePreviewAr(triggerState)}</p>
                  {triggerState.isPrologueOnly ? (
                    <p className="text-[11px]">
                      تم ضبط باقي العقد تلقائياً على وضع الفصل 0 التمهيدي (8–12 لوحة، تشويق نفسي دون حرق، وسقف صور وجسر مناسب للبرولوج).
                    </p>
                  ) : triggerState.hasPrologueInQueue ? (
                    <p className="text-[11px]">
                      عند تشغيل هذه الدفعة، سيُنفَّذ الفصل 0 تلقائياً كتمهيد قصير (8–12 لوحة) بينما تحصل الفصول 1 فأعلى على كامل العدد المحدد ({triggerState.basePanelCount} لوحة).
                    </p>
                  ) : (
                    <p className="text-[11px]">
                      أي تغيير هنا يزامن رقم الفصل وعدد اللوحات مع باقي عقد المسار تلقائياً.
                    </p>
                  )}
                </div>
              )}

              {!isTriggerNode && isChapterScopedNode && triggerState?.hasPrologueInQueue && (
                <div className="p-3 rounded-lg border border-amber-300/70 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/25 text-[11px] leading-relaxed text-amber-950 dark:text-amber-100">
                  <span className="font-semibold">تكيّف تلقائي مع الفصل 0: </span>
                  {triggerState.isPrologueOnly
                    ? "المحفز مضبوط على الفصل 0 (تمهيد)، لذا تلتزم هذه العقدة تلقائياً بسقف 8–12 لوحة وبنية التشويق التمهيدية."
                    : `الدفعة تشمل الفصل 0؛ ستُطبَّق ميزانية التمهيد (8–12 لوحة) تلقائياً على الفصل 0، ثم يعود العدد إلى ${triggerState.basePanelCount} لوحة للفصول 1 فأعلى.`}
                </div>
              )}

              {/* Sub-steps status list inside inspector */}
              {node.subSteps && node.subSteps.length > 0 && (
                <div className="pt-3 border-t border-line">
                  <h4 className="text-xs font-bold text-ink mb-2">الخطوات الداخلية للعقدة</h4>
                  <ul className="space-y-1.5 text-xs">
                    {node.subSteps.map((st) => (
                      <li
                        key={st.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-paper border border-line rounded-md"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {st.status === "done" ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : st.status === "running" ? (
                            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                          ) : st.status === "failed" ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-line-strong shrink-0" />
                          )}
                          <span className="text-ink truncate">{st.label}</span>
                        </div>
                        {st.detail && (
                          <span className="text-[11px] text-muted truncate max-w-[140px]">
                            {st.detail}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {/* Column 3: OUTPUT */}
          <section className="lg:col-span-5 flex flex-col min-h-0 bg-paper/40">
            <div className="px-4 py-2.5 border-b border-line flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-ink">المخرجات (Output)</span>
                {typeof node.durationMs === "number" && (
                  <span className="text-[11px] font-mono tabular-nums text-muted">
                    · {node.durationMs >= 1000 ? `${(node.durationMs / 1000).toFixed(2)}ث` : `${node.durationMs}مس`}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 bg-subtle p-0.5 rounded-md text-[11px]">
                <button
                  type="button"
                  onClick={() => setOutputMode("preview")}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                    outputMode === "preview" ? "bg-sheet text-ink font-medium shadow-xs" : "text-muted"
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>معاينة حية</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOutputMode("json")}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                    outputMode === "json" ? "bg-sheet text-ink font-medium shadow-xs" : "text-muted"
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>JSON</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 text-xs">
              {node.error && (
                <div className="mb-3 p-3 bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900 rounded-lg text-red-700 dark:text-red-200">
                  <p className="font-bold mb-0.5">حدث خطأ أثناء التنفيذ</p>
                  <p className="text-[11px] leading-relaxed">{node.error}</p>
                </div>
              )}

              {!outputObj ? (
                <div className="py-12 text-center space-y-3">
                  <p className="font-medium text-ink">لم تُنفذ هذه العقدة بعد</p>
                  <p className="text-[11px] text-muted max-w-xs mx-auto leading-relaxed">
                    اضغط على «تشغيل هذه الخطوة» لمعاينة النتائج والصور والبرومبت المجمّع هنا مباشرة.
                  </p>
                  <button
                    type="button"
                    disabled={isExecuting}
                    onClick={() => onRunSingleNode(node.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-accent text-white rounded-lg hover:bg-accent-hover cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>تشغيل العقدة الآن</span>
                  </button>
                </div>
              ) : outputMode === "json" ? (
                <pre
                  dir="ltr"
                  className="font-mono text-[11px] leading-relaxed bg-sheet border border-line rounded-lg p-3 overflow-x-auto text-ink"
                >
                  {JSON.stringify(outputObj, null, 2)}
                </pre>
              ) : (
                <NodeVisualOutputPreview
                  output={outputObj}
                  onResumeAndRun={async () => {
                    await fetch("/api/bridge/resume", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({}),
                    }).catch(() => {});
                    onRunSingleNode(node.id);
                  }}
                  onRetryFailedBridge={async () => {
                    await fetch("/api/bridge/retry-failed", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ includeStaleClaimed: true }),
                    }).catch(() => {});
                    onRunSingleNode(node.id);
                  }}
                />
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function NodeVisualOutputPreview({
  output,
  onResumeAndRun,
  onRetryFailedBridge,
}: {
  output: Record<string, unknown>;
  onResumeAndRun: () => void | Promise<void>;
  onRetryFailedBridge: () => void | Promise<void>;
}) {
  const quotaPaused = Boolean(output.quotaPaused);
  const quotaReason = typeof output.quotaReason === "string" ? output.quotaReason : "";
  const suggestedAuthUserIndex = Number(output.suggestedAuthUserIndex ?? 0);
  const bridgeLastError = typeof output.lastError === "string" ? output.lastError : "";
  const bridgeExtensionDisconnected = output.extensionConnected === false;
  const bridgeRecentLogs = Array.isArray(output.recentLogs)
    ? (output.recentLogs as Array<{ at?: string; level?: string; message?: string }>)
    : null;
  const auditWarnings = Array.isArray(output.warnings)
    ? (output.warnings as string[])
    : null;
  const chapterQueue =
    output.chapterQueue && typeof output.chapterQueue === "object"
      ? (output.chapterQueue as {
          total?: number;
          currentChapter?: number | null;
          completedChapters?: number[];
          pendingChapters?: number[];
          failedChapters?: number[];
        })
      : null;

  // 1. Rendered panel images (panel_image_renderer or reader_export)
  const renderedPanels = Array.isArray(output.renderedPanels)
    ? (output.renderedPanels as { id: string; orderIndex: number; imageUrl?: string; error?: string }[])
    : null;

  const readerPanels = Array.isArray(output.panels)
    ? (output.panels as {
        id: string;
        orderIndex: number;
        imageUrl?: string;
        shotType?: string;
        action?: string;
        bubblesCount?: number;
        promptPreview?: string;
      }[])
    : null;

  // 2. Pose bank items
  const poseItems = Array.isArray(output.items)
    ? (output.items as { id: string; label?: string; imageUrl?: string }[])
    : null;
  const sheetUrl = typeof output.sheetUrl === "string" ? output.sheetUrl : null;

  // 3. Environment split angles
  const angles =
    output.angles && typeof output.angles === "object"
      ? (output.angles as { establishing?: string; reverse?: string; depth?: string })
      : null;

  // 4. Characters / Environments extracted
  const characters = Array.isArray(output.characters)
    ? (output.characters as { id: string; name: string; role?: string; portraitUrl?: string }[])
    : null;

  // 5. Issues / Gate report
  const issues = Array.isArray(output.issues)
    ? (output.issues as { id?: string; severity?: string; message?: string; messageAr?: string; category?: string }[])
    : null;

  // 6. RAG snippets / hits
  const ragSnippets = Array.isArray(output.ragSnippets) ? (output.ragSnippets as string[]) : null;

  // 7. Draft text preview
  const previewText =
    typeof output.previewText === "string"
      ? output.previewText
      : typeof output.draftText === "string"
        ? output.draftText
        : null;

  return (
    <div className="space-y-4">
      {quotaPaused && (
        <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-400/70 space-y-2.5 text-xs">
          <div className="font-bold text-amber-900 dark:text-amber-200">
            توقّفت العقدة عند انتهاء حصة الحساب في الموقع المستهدف
          </div>
          {quotaReason && <p className="text-amber-900/90 dark:text-amber-200/90">{quotaReason}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`https://gemini.google.com/app?authuser=${suggestedAuthUserIndex}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/60 bg-sheet text-ink font-medium hover:bg-subtle"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>فتح جمناي بحساب آخر (authuser={suggestedAuthUserIndex})</span>
            </a>
            <button
              type="button"
              onClick={() => void onResumeAndRun()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>بدّلت الحساب — استئناف وتكميل</span>
            </button>
          </div>
        </div>
      )}

      {(bridgeExtensionDisconnected || bridgeLastError || (bridgeRecentLogs && bridgeRecentLogs.length > 0)) && (
        <div className="p-3 rounded-xl bg-sheet border border-line space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-ink">
              {bridgeExtensionDisconnected
                ? "إضافة Chrome غير متصلة حالياً"
                : "سجل وتفاصيل جسر المتصفح الشامل"}
            </span>
            <button
              type="button"
              onClick={() => void onRetryFailedBridge()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line-strong bg-paper text-ink text-[11px] font-medium hover:bg-subtle cursor-pointer"
            >
              <span>إعادة محاولة الفاشلة / العالقة</span>
            </button>
          </div>
          {bridgeLastError && (
            <p className="text-[11px] text-red-700 dark:text-red-300 bg-red-50/70 dark:bg-red-950/30 border border-red-300/60 dark:border-red-900 rounded-md px-2.5 py-1.5">
              {bridgeLastError}
            </p>
          )}
          {bridgeRecentLogs && bridgeRecentLogs.length > 0 && (
            <ul className="max-h-32 overflow-y-auto space-y-1 text-[10px] bg-paper border border-line rounded-md p-2">
              {bridgeRecentLogs.slice(0, 8).map((entry, idx) => (
                <li
                  key={`${entry.at || idx}-${idx}`}
                  className={
                    entry.level === "error"
                      ? "text-red-700 dark:text-red-300"
                      : entry.level === "warn"
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-muted"
                  }
                >
                  {entry.message || ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {auditWarnings && auditWarnings.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-300/70 dark:border-amber-800 space-y-1 text-xs">
          <div className="font-bold text-amber-900 dark:text-amber-200">ملاحظات تدقيق الفقاعات</div>
          <ul className="list-disc list-inside text-[11px] text-amber-900/90 dark:text-amber-200/90 space-y-0.5">
            {auditWarnings.slice(0, 6).map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {chapterQueue && (
        <div className="p-3 rounded-xl bg-sheet border border-line space-y-2 text-xs">
          <div className="flex items-center justify-between font-bold text-ink">
            <span>حالة طابور الفصول المتسلسل</span>
            <span className="font-mono tabular-nums text-accent">
              {(chapterQueue.completedChapters?.length || 0)} / {chapterQueue.total || 0}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] text-muted">
            {chapterQueue.currentChapter && (
              <span className="text-blue-600 dark:text-blue-400 font-semibold">
                قيد المعالجة: فصل {chapterQueue.currentChapter}
              </span>
            )}
            {(chapterQueue.completedChapters?.length || 0) > 0 && (
              <span className="text-emerald-700 dark:text-emerald-400">
                مكتمل: {chapterQueue.completedChapters?.join("، ")}
              </span>
            )}
            {(chapterQueue.pendingChapters?.length || 0) > 0 && (
              <span>منتظر: {chapterQueue.pendingChapters?.join("، ")}</span>
            )}
            {(chapterQueue.failedChapters?.length || 0) > 0 && (
              <span className="text-red-600">توقف عند: {chapterQueue.failedChapters?.join("، ")}</span>
            )}
          </div>
        </div>
      )}

      {/* Top Scalar Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {Object.entries(output)
          .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
          .filter(([k]) => k !== "draftText" && k !== "previewText" && k !== "sheetUrl")
          .slice(0, 9)
          .map(([k, v]) => (
            <div key={k} className="bg-sheet border border-line rounded-lg p-2.5">
              <div className="text-[10px] font-mono text-muted truncate">{k}</div>
              <div className="mt-0.5 text-xs font-semibold text-ink tabular-nums break-words line-clamp-2">
                {String(v)}
              </div>
            </div>
          ))}
      </div>

      {/* Rendered Images Grid */}
      {renderedPanels && renderedPanels.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">الصور المولدة ({renderedPanels.length})</h4>
          <div className="grid grid-cols-2 gap-3">
            {renderedPanels.map((rp) => (
              <div key={rp.id} className="bg-sheet border border-line rounded-lg overflow-hidden">
                <SafeImage
                  src={rp.imageUrl || null}
                  alt={`لوحة ${rp.orderIndex}`}
                  className="w-full aspect-[3/4] object-cover"
                  fallbackTitle={`لوحة #${rp.orderIndex}`}
                  fallbackSubtitle={rp.error || "بدون صورة"}
                />
                <div className="px-2.5 py-1.5 border-t border-line text-[11px] flex items-center justify-between">
                  <span className="font-semibold text-ink tabular-nums">لوحة #{rp.orderIndex}</span>
                  <span className={rp.error ? "text-red-600" : "text-emerald-600"}>
                    {rp.error ? "تعذر" : "جاهزة"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Environment Angles */}
      {angles && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">زوايا البيئة المقسّمة</h4>
          <div className="grid grid-cols-3 gap-2">
            {(["establishing", "reverse", "depth"] as const).map((k) => (
              <div key={k} className="bg-sheet border border-line rounded-lg overflow-hidden">
                <SafeImage
                  src={angles[k] || null}
                  alt={k}
                  className="w-full aspect-square object-cover"
                />
                <div className="px-2 py-1 text-[10px] font-mono text-center text-muted border-t border-line">
                  {k}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pose Sheet & Cutouts */}
      {(sheetUrl || (poseItems && poseItems.length > 0)) && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">بنك الوضعيات</h4>
          {sheetUrl && (
            <SafeImage
              src={sheetUrl}
              alt="شبكة الوضعيات"
              className="w-full rounded-lg border border-line object-contain max-h-60 bg-sheet"
            />
          )}
          {poseItems && poseItems.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {poseItems.map((it) => (
                <div key={it.id} className="bg-sheet border border-line rounded-lg overflow-hidden">
                  <SafeImage
                    src={it.imageUrl || null}
                    alt={it.label || "وضعية"}
                    className="w-full aspect-square object-contain bg-subtle"
                  />
                  <div className="px-2 py-1 text-[10px] text-ink truncate border-t border-line">
                    {it.label || it.id}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Characters Cards */}
      {characters && characters.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">الشخصيات المستخرجة ({characters.length})</h4>
          <div className="grid grid-cols-2 gap-2">
            {characters.slice(0, 6).map((ch) => (
              <div
                key={ch.id}
                className="bg-sheet border border-line rounded-lg p-2 flex items-center gap-2.5"
              >
                <SafeImage
                  src={ch.portraitUrl || null}
                  alt={ch.name}
                  className="w-10 h-10 rounded-md object-cover shrink-0"
                  fallbackTitle={ch.name.slice(0, 2)}
                  fallbackSubtitle=""
                />
                <div className="min-w-0">
                  <div className="font-semibold text-ink truncate">{ch.name}</div>
                  {ch.role && <div className="text-[11px] text-muted truncate">{ch.role}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Storyboard / Reader Panels Preview */}
      {readerPanels && readerPanels.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">اللوحات ({readerPanels.length})</h4>
          <div className="space-y-2">
            {readerPanels.slice(0, 8).map((pan) => (
              <div
                key={pan.id}
                className="bg-sheet border border-line rounded-lg p-2.5 flex items-start gap-3"
              >
                {pan.imageUrl && (
                  <SafeImage
                    src={pan.imageUrl}
                    alt={`لوحة ${pan.orderIndex}`}
                    className="w-14 h-20 rounded object-cover shrink-0 border border-line"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-ink tabular-nums">لوحة #{pan.orderIndex}</span>
                    <span className="text-[11px] text-muted">
                      {pan.shotType || "لقطة"} · {pan.bubblesCount ?? 0} فقاعات
                    </span>
                  </div>
                  {pan.action && <p className="text-[11px] text-ink line-clamp-2">{pan.action}</p>}
                  {pan.promptPreview && (
                    <p dir="ltr" className="text-[10px] font-mono text-muted line-clamp-2">
                      {pan.promptPreview}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Continuity / Narrative Gate Issues */}
      {issues && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">تقرير الفحص والبوابة ({issues.length})</h4>
          {issues.length === 0 ? (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg text-emerald-700 dark:text-emerald-300">
              لم تُرصد أي تعارضات سردية أو استمرارية.
            </div>
          ) : (
            <div className="space-y-1.5">
              {issues.map((iss, idx) => (
                <div
                  key={iss.id || idx}
                  className="bg-sheet border border-line rounded-lg p-2.5 flex items-start justify-between gap-2"
                >
                  <span className="text-ink leading-relaxed">
                    {iss.messageAr || iss.message || "ملاحظة فحص"}
                  </span>
                  <span
                    className={`shrink-0 text-[10px] font-semibold ${
                      iss.severity === "error" || iss.severity === "block"
                        ? "text-red-600"
                        : "text-amber-600"
                    }`}
                  >
                    {iss.severity || "تنبيه"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* RAG Snippets */}
      {ragSnippets && ragSnippets.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-bold text-ink">مقاطع المعرفة المسترجعة ({ragSnippets.length})</h4>
          <div className="space-y-1.5">
            {ragSnippets.map((snip, i) => (
              <div key={i} className="bg-sheet border border-line rounded-lg p-2.5 text-[11px] text-ink leading-relaxed">
                {snip}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Draft Text Preview */}
      {previewText && (
        <div className="space-y-1.5">
          <h4 className="font-bold text-ink">معاينة النص المولّد</h4>
          <div className="bg-sheet border border-line rounded-lg p-3 text-xs text-ink whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
            {previewText}
          </div>
        </div>
      )}
    </div>
  );
}
