import type { ChapterEntry, StudioProject } from "../types/studio";
import type {
  StudioNodeType,
  WorkflowDefinition,
  WorkflowSubStep,
} from "../types/workflow";

export type V2PipelineStage =
  | "draft"
  | "bible"
  | "refs"
  | "storyboard"
  | "panels"
  | "qa"
  | "approved";

export const STAGE3_NO_RAG_NODES = new Set([
  "storyboard_splitter",
  "panel_image_renderer",
  "gemini_web_bridge",
  "bridge_smoke_test",
  "bubble_placement_audit",
  "layer_compositor_bubbles",
  "art_direction_qa",
]);

export function mapWorkflowNodeToV2Stage(nodeType: StudioNodeType): V2PipelineStage | null {
  switch (nodeType) {
    case "chapter_planner":
    case "chapter_drafter":
      return "draft";
    case "bible_extractor":
    case "continuity_auditor":
      return "bible";
    case "reference_generator":
    case "pose_bank_generator":
    case "env_angle_splitter":
      return "refs";
    case "storyboard_splitter":
      return "storyboard";
    case "panel_image_renderer":
    case "gemini_web_bridge":
      return "panels";
    case "narrative_gate":
    case "art_direction_qa":
    case "vision_qc_gate":
    case "bubble_placement_audit":
    case "layer_compositor_bubbles":
      return "qa";
    case "reader_export":
      return "approved";
    default:
      return null;
  }
}

export function reportV2PipelineStage(params: {
  projectId: string;
  chapterId: string | undefined;
  nodeType: StudioNodeType;
  status: "running" | "succeeded" | "failed" | "skipped" | "cancelled";
  errorCode?: string | null;
  errorMessage?: string | null;
}): void {
  const stage = mapWorkflowNodeToV2Stage(params.nodeType);
  if (!stage || !params.projectId || !params.chapterId) return;
  void fetch(
    `/api/v2/projects/${encodeURIComponent(params.projectId)}/chapters/${encodeURIComponent(params.chapterId)}/pipeline/record`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stage,
        status: params.status,
        errorCode: params.errorCode ?? null,
        errorMessage: params.errorMessage ?? null,
      }),
    },
  ).catch(() => {
    // Non-fatal telemetry ping; never interrupt workflow execution
  });
}

export function replaceChapter(project: StudioProject, nextCh: ChapterEntry): StudioProject {
  return {
    ...project,
    chapters: project.chapters.map((c) => (c.id === nextCh.id ? nextCh : c)),
    updatedAt: new Date().toISOString(),
  };
}

export function getActiveDraftText(chapter: ChapterEntry): string {
  const rev =
    chapter.revisions.find((r) => r.id === chapter.activeRevisionId) ||
    chapter.revisions[chapter.revisions.length - 1];
  return rev?.text || "";
}

export function getUpstreamNodeInputs(
  workflow: WorkflowDefinition,
  nodeId: string,
): Record<string, unknown> {
  const targetNode = workflow.nodes.find((n) => n.id === nodeId);
  const blockRag = Boolean(targetNode && STAGE3_NO_RAG_NODES.has(targetNode.type));
  const incoming = workflow.edges.filter((e) => e.targetNodeId === nodeId);
  if (incoming.length === 0) return {};
  const merged: Record<string, unknown> = {};
  for (const edge of incoming) {
    const src = workflow.nodes.find((n) => n.id === edge.sourceNodeId);
    if (!src || src.lastOutput == null) continue;
    merged[src.title] = src.lastOutput;
    if (typeof src.lastOutput === "object" && !Array.isArray(src.lastOutput)) {
      for (const [k, v] of Object.entries(src.lastOutput as Record<string, unknown>)) {
        if (v === undefined) continue;
        if (k === "ragSnippets" && Array.isArray(v)) {
          const prev = Array.isArray(merged.ragSnippets) ? (merged.ragSnippets as unknown[]) : [];
          merged.ragSnippets = Array.from(new Set([...prev, ...v]));
          continue;
        }
        merged[k] = v;
      }
    }
  }
  if (blockRag) {
    delete merged.ragSnippets;
    delete merged.hits;
    merged.enableRagForNarrative = false;
  }
  return merged;
}

export function doneSteps(
  steps: WorkflowSubStep[] | undefined,
  detailMap?: Record<string, string>,
): WorkflowSubStep[] {
  return (steps || []).map((s) => ({
    ...s,
    status: "done",
    detail: detailMap?.[s.id] ?? s.detail,
  }));
}

export class WorkflowApiError extends Error {
  status: number;
  creditExhausted: boolean;
  code?: string;
  constructor(message: string, status = 500, creditExhausted = false, code?: string) {
    super(message);
    this.name = "WorkflowApiError";
    this.status = status;
    this.creditExhausted = creditExhausted;
    this.code = code;
  }
}

export class WorkflowHardStopError extends Error {
  updatedProject?: StudioProject;
  statusCode?: number;
  creditExhausted?: boolean;
  constructor(
    message: string,
    updatedProject?: StudioProject,
    statusCode?: number,
    creditExhausted = false,
  ) {
    super(message);
    this.name = "WorkflowHardStopError";
    this.updatedProject = updatedProject;
    this.statusCode = statusCode;
    this.creditExhausted = creditExhausted;
  }
}

export async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    creditExhausted?: boolean;
    code?: string;
  };
  if (!res.ok) {
    const isCreditErr =
      Boolean(data.creditExhausted) ||
      res.status === 402 ||
      res.status === 429 ||
      /quota|credit|insufficient|rate\s*limit|رصيد|حصة/i.test(data.error || "");
    throw new WorkflowApiError(
      data.error || `فشل الطلب إلى ${url} (${res.status})`,
      res.status,
      isCreditErr,
      data.code,
    );
  }
  return data;
}

export async function cancelOrphanBridgeJobs(
  projectId: string,
  jobIds: string[],
  reason: string,
): Promise<void> {
  if (!projectId || jobIds.length === 0) return;
  try {
    await fetch("/api/bridge/jobs/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, jobIds, reason }),
    });
  } catch {
    // Non-fatal cleanup when server is unreachable
  }
}

export function sanitizeStuckRunningNodes(workflow: WorkflowDefinition): {
  workflow: WorkflowDefinition;
  recoveredCount: number;
} {
  let recoveredCount = 0;
  const nodes = workflow.nodes.map((n) => {
    if (n.status !== "running") return n;
    recoveredCount += 1;
    return {
      ...n,
      status: "error" as const,
      error: "توقف التنفيذ بسبب إعادة تحميل الصفحة أو إعادة تشغيل الخادم — يمكنك الاستئناف من هذه العقدة.",
      subSteps: (n.subSteps || []).map((s) =>
        s.status === "running"
          ? { ...s, status: "failed" as const, detail: "توقف بسبب إعادة التحميل/إعادة التشغيل" }
          : s,
      ),
    };
  });
  return recoveredCount > 0 ? { workflow: { ...workflow, nodes }, recoveredCount } : { workflow, recoveredCount: 0 };
}

export function getFallbackReferenceDataUrl(
  name: string,
  kind: "character" | "environment" | "prop",
): string {
  const bg = kind === "character" ? "#1e1b4b" : kind === "environment" ? "#064e3b" : "#78350f";
  const fg = kind === "character" ? "#818cf8" : kind === "environment" ? "#34d399" : "#fbbf24";
  const label = kind === "character" ? "شخصية" : kind === "environment" ? "مكان" : "عنصر";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <rect width="512" height="512" fill="${bg}" />
    <circle cx="256" cy="200" r="90" fill="${fg}" opacity="0.2" />
    <text x="256" y="220" font-family="sans-serif" font-size="72" fill="${fg}" font-weight="bold" text-anchor="middle">${(name || "Sifr").slice(0, 2).toUpperCase()}</text>
    <text x="256" y="340" font-family="sans-serif" font-size="32" fill="#ffffff" text-anchor="middle">${name || "مرجع"}</text>
    <text x="256" y="390" font-family="sans-serif" font-size="20" fill="${fg}" text-anchor="middle">${label} — استوديو سِفر</text>
  </svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}
