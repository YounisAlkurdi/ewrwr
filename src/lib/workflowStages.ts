import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeStatus,
} from "../types/workflow";

export type WorkflowMacroStageId =
  | "stage_start_rag"
  | "stage_plan_draft"
  | "stage_bible_refs"
  | "stage_storyboard_lock"
  | "stage_render"
  | "stage_direction_export";

export interface WorkflowMacroStage {
  id: WorkflowMacroStageId;
  order: number;
  titleAr: string;
  arabicNumeral: string;
  subtitleAr: string;
  accent: "emerald" | "indigo" | "amber" | "cyan" | "violet" | "rose";
  nodeIds: string[];
  nodes: WorkflowNode[];
  status: WorkflowNodeStatus;
  doneCount: number;
  totalCount: number;
  disabledCount: number;
  durationMs: number;
}

export interface WorkflowMacroEdge {
  id: string;
  sourceStageId: WorkflowMacroStageId;
  targetStageId: WorkflowMacroStageId;
  status: WorkflowNodeStatus;
}

const STAGE_META: Array<{
  id: WorkflowMacroStageId;
  order: number;
  arabicNumeral: string;
  titleAr: string;
  defaultSubtitleAr: string;
  accent: WorkflowMacroStage["accent"];
}> = [
  {
    id: "stage_start_rag",
    order: 1,
    arabicNumeral: "١",
    titleAr: "البدء والمعرفة",
    defaultSubtitleAr: "تحديد الفصل واسترجاع السياق السردي (RAG)",
    accent: "emerald",
  },
  {
    id: "stage_plan_draft",
    order: 2,
    arabicNumeral: "٢",
    titleAr: "الخطة والمسودة",
    defaultSubtitleAr: "تخطيط المشاهد وصياغة مسودة الفصل",
    accent: "indigo",
  },
  {
    id: "stage_bible_refs",
    order: 3,
    arabicNumeral: "٣",
    titleAr: "الموسوعة والمراجع",
    defaultSubtitleAr: "تحديث الشخصيات والبيئات وتوليد أوراق المراجع",
    accent: "amber",
  },
  {
    id: "stage_storyboard_lock",
    order: 4,
    arabicNumeral: "٤",
    titleAr: "اللوحات وقفل الضوء",
    defaultSubtitleAr: "تقسيم الستوري بورد وتثبيت الإضاءة والألوان قبل الرسم",
    accent: "cyan",
  },
  {
    id: "stage_render",
    order: 5,
    arabicNumeral: "٥",
    titleAr: "الرسم والتوليد",
    defaultSubtitleAr: "توليد صور اللوحات حسب المحرك المحدد",
    accent: "violet",
  },
  {
    id: "stage_direction_export",
    order: 6,
    arabicNumeral: "٦",
    titleAr: "الإخراج والقارئ",
    defaultSubtitleAr: "تدقيق الفقاعات وVFX/SFX وتجهيز القارئ العمودي",
    accent: "rose",
  },
];

export function classifyNodeToMacroStage(node: WorkflowNode): WorkflowMacroStageId {
  switch (node.type) {
    case "manual_trigger":
    case "batch_trigger":
    case "telegram_trigger":
    case "rag_search":
    case "rag_fusion":
    case "idea_season_planner":
      return "stage_start_rag";
    case "chapter_planner":
    case "chapter_drafter":
      return "stage_plan_draft";
    case "bible_extractor":
    case "reference_generator":
    case "pose_bank_generator":
    case "env_angle_splitter":
    case "continuity_auditor":
      return "stage_bible_refs";
    case "storyboard_splitter":
      return "stage_storyboard_lock";
    case "art_direction_qa":
      return node.parameters?.phase === "pre-render"
        ? "stage_storyboard_lock"
        : "stage_direction_export";
    case "panel_image_renderer":
    case "gemini_web_bridge":
    case "bridge_smoke_test":
      return "stage_render";
    case "bubble_placement_audit":
    case "vision_qc_gate":
    case "narrative_gate":
    case "layer_compositor_bubbles":
    case "reader_export":
      return "stage_direction_export";
    default:
      return "stage_direction_export";
  }
}

export function resolveStageStatus(nodes: WorkflowNode[]): WorkflowNodeStatus {
  if (nodes.length === 0) return "idle";
  const active = nodes.filter((n) => !n.disabled);
  if (active.length === 0) return "skipped";

  if (active.some((n) => n.status === "running")) return "running";
  if (active.some((n) => n.status === "error")) return "error";
  if (active.some((n) => n.status === "blocked")) return "blocked";
  if (active.some((n) => n.status === "warning")) return "warning";
  if (active.every((n) => n.status === "done" || n.status === "skipped")) return "done";
  if (active.some((n) => n.status === "done")) return "idle";
  return "idle";
}

function sortNodesTopologically(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  if (nodes.length <= 1) return nodes;
  const nodeIds = new Set(nodes.map((n) => n.id));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adjacency.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeIds.has(e.sourceNodeId) && nodeIds.has(e.targetNodeId)) {
      adjacency.get(e.sourceNodeId)!.push(e.targetNodeId);
      inDegree.set(e.targetNodeId, (inDegree.get(e.targetNodeId) || 0) + 1);
    }
  }

  const orderIndex = new Map(nodes.map((n, i) => [n.id, i]));
  const queue = nodes
    .filter((n) => (inDegree.get(n.id) || 0) === 0)
    .sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0))
    .map((n) => n.id);

  const ordered: WorkflowNode[] = [];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodeById.get(id);
    if (node) ordered.push(node);

    for (const nextId of adjacency.get(id) || []) {
      const nextDeg = (inDegree.get(nextId) || 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0 && !seen.has(nextId)) {
        queue.push(nextId);
      }
    }
  }

  // Fallback for any disconnected/cyclic leftovers
  for (const n of nodes) {
    if (!seen.has(n.id)) ordered.push(n);
  }
  return ordered;
}

function buildDynamicSubtitle(
  stageId: WorkflowMacroStageId,
  nodes: WorkflowNode[],
  fallback: string,
): string {
  if (stageId === "stage_start_rag") {
    const hasBatch = nodes.some((n) => n.type === "batch_trigger" && !n.disabled);
    const hasRag = nodes.some((n) => (n.type === "rag_search" || n.type === "rag_fusion") && !n.disabled);
    if (hasBatch && hasRag) return "طابور الفصول + بحث المعرفة RAG";
    if (hasBatch) return "تشغيل دفعة فصول متسلسلة من نقطة البداية";
    if (hasRag) return "محفّز الفصل + بحث المعرفة RAG";
  }
  if (stageId === "stage_render") {
    const bridge = nodes.find((n) => n.type === "gemini_web_bridge");
    if (bridge) {
      const stripMode = String(bridge.parameters?.stripMode || "");
      if (stripMode === "strip-3x") return "توليد اللوحات عبر جسر المتصفح (شريط 3× وقصّ تلقائي)";
      if (stripMode === "strip-2x") return "توليد اللوحات عبر جسر المتصفح (شريط 2× وقصّ تلقائي)";
      return "توليد اللوحات عبر جسر المتصفح الشامل";
    }
    const smoke = nodes.find((n) => n.type === "bridge_smoke_test");
    if (smoke) return "فحص سريع لجسر المتصفح وإرجاع صورة تجريبية";
    const api = nodes.find((n) => n.type === "panel_image_renderer");
    if (api) {
      const mode = String(api.parameters?.renderMode || "");
      if (mode === "hybrid-2x") return "رسم اللوحات عبر المزود النشط (وضع هجين 2×)";
      return "رسم صور اللوحات عبر المزود النشط";
    }
  }
  if (stageId === "stage_storyboard_lock") {
    const hasPreLock = nodes.some(
      (n) => n.type === "art_direction_qa" && n.parameters?.phase === "pre-render" && !n.disabled,
    );
    if (hasPreLock) return "تقسيم اللوحات + قفل الضوء والألوان والملابس";
    return "تقسيم المشاهد إلى لوحات ستوري بورد وربطها";
  }
  if (stageId === "stage_bible_refs") {
    const hasPose = nodes.some((n) => n.type === "pose_bank_generator");
    const hasEnvSplit = nodes.some((n) => n.type === "env_angle_splitter");
    if (hasPose && hasEnvSplit) return "توليد بنك الوضعيات وزوايا البيئات المرجعية";
    const hasContinuity = nodes.some((n) => n.type === "continuity_auditor");
    if (hasContinuity && !nodes.some((n) => n.type === "reference_generator")) {
      return "استخراج الكيانات وتدقيق الاستمرارية السردية";
    }
  }
  if (stageId === "stage_direction_export") {
    const hasQc = nodes.some((n) => n.type === "vision_qc_gate");
    const hasAudit = nodes.some((n) => n.type === "bubble_placement_audit");
    const hasPost = nodes.some(
      (n) => n.type === "art_direction_qa" && n.parameters?.phase !== "pre-render",
    );
    if (hasAudit && hasPost) return "تدقيق الفقاعات + التركيب + VFX/SFX + القارئ";
    if (hasQc) return "الفحص البصري + تركيب الفقاعات + القارئ العمودي";
  }
  return fallback;
}

export function buildWorkflowMacroStages(workflow: WorkflowDefinition): WorkflowMacroStage[] {
  const buckets = new Map<WorkflowMacroStageId, WorkflowNode[]>();
  for (const meta of STAGE_META) buckets.set(meta.id, []);

  for (const node of workflow.nodes) {
    const stageId = classifyNodeToMacroStage(node);
    buckets.get(stageId)!.push(node);
  }

  const stages: WorkflowMacroStage[] = [];
  for (const meta of STAGE_META) {
    const rawNodes = buckets.get(meta.id) || [];
    if (rawNodes.length === 0) continue;

    const orderedNodes = sortNodesTopologically(rawNodes, workflow.edges);
    const activeNodes = orderedNodes.filter((n) => !n.disabled);
    const doneCount = activeNodes.filter((n) => n.status === "done" || n.status === "skipped").length;
    const disabledCount = orderedNodes.length - activeNodes.length;
    const durationMs = orderedNodes.reduce((acc, n) => acc + (n.durationMs || 0), 0);

    stages.push({
      id: meta.id,
      order: meta.order,
      arabicNumeral: meta.arabicNumeral,
      titleAr: meta.titleAr,
      subtitleAr: buildDynamicSubtitle(meta.id, orderedNodes, meta.defaultSubtitleAr),
      accent: meta.accent,
      nodeIds: orderedNodes.map((n) => n.id),
      nodes: orderedNodes,
      status: resolveStageStatus(orderedNodes),
      doneCount,
      totalCount: activeNodes.length > 0 ? activeNodes.length : orderedNodes.length,
      disabledCount,
      durationMs,
    });
  }

  return stages;
}

export function computeMacroStageEdges(
  stages: WorkflowMacroStage[],
  edges: WorkflowEdge[],
): WorkflowMacroEdge[] {
  const nodeToStage = new Map<string, WorkflowMacroStageId>();
  const stageById = new Map<WorkflowMacroStageId, WorkflowMacroStage>();
  for (const st of stages) {
    stageById.set(st.id, st);
    for (const id of st.nodeIds) nodeToStage.set(id, st.id);
  }

  const seenPairs = new Set<string>();
  const macroEdges: WorkflowMacroEdge[] = [];
  for (const e of edges) {
    const s = nodeToStage.get(e.sourceNodeId);
    const t = nodeToStage.get(e.targetNodeId);
    if (!s || !t || s === t) continue;
    const key = `${s}->${t}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);

    const srcStage = stageById.get(s);
    const tgtStage = stageById.get(t);
    let status: WorkflowNodeStatus = "idle";
    if (srcStage?.status === "running" || (srcStage?.status === "done" && tgtStage?.status === "running")) {
      status = "running";
    } else if (srcStage?.status === "done" && tgtStage?.status === "done") {
      status = "done";
    } else if (srcStage?.status === "error" || srcStage?.status === "blocked") {
      status = srcStage.status;
    }

    macroEdges.push({
      id: `macro-${key}`,
      sourceStageId: s,
      targetStageId: t,
      status,
    });
  }

  return macroEdges;
}
