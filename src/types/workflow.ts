export type NodeCategoryId =
  | "triggers"
  | "story"
  | "knowledge"
  | "bible"
  | "visuals"
  | "gates_output";

export type StudioNodeType =
  | "manual_trigger"
  | "batch_trigger"
  | "telegram_trigger"
  | "idea_season_planner"
  | "chapter_planner"
  | "chapter_drafter"
  | "rag_search"
  | "rag_fusion"
  | "bible_extractor"
  | "reference_generator"
  | "pose_bank_generator"
  | "env_angle_splitter"
  | "storyboard_splitter"
  | "continuity_auditor"
  | "narrative_gate"
  | "panel_image_renderer"
  | "gemini_web_bridge"
  | "bridge_smoke_test"
  | "bubble_placement_audit"
  | "art_direction_qa"
  | "vision_qc_gate"
  | "layer_compositor_bubbles"
  | "reader_export";

export type WorkflowNodeStatus =
  | "idle"
  | "running"
  | "done"
  | "warning"
  | "blocked"
  | "error"
  | "skipped";

export interface WorkflowSubStep {
  id: string;
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  detail?: string;
}

export interface WorkflowPort {
  id: string;
  label: string;
  kind?: "main" | "pass" | "blocked" | "retry";
}

export interface WorkflowNode {
  id: string;
  type: StudioNodeType;
  title: string;
  subtitle?: string;
  category: NodeCategoryId;
  position: { x: number; y: number };
  disabled?: boolean;
  expanded?: boolean;
  parameters: Record<string, unknown>;
  status: WorkflowNodeStatus;
  subSteps?: WorkflowSubStep[];
  lastInput?: unknown;
  lastOutput?: unknown;
  durationMs?: number;
  itemCount?: number;
  error?: string;
  lastRunAt?: string;
}

export interface WorkflowEdge {
  id: string;
  sourceNodeId: string;
  sourcePort: string;
  targetNodeId: string;
  targetPort: string;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  presetId: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  updatedAt: string;
  lastRunAt?: string;
}

export interface NodeParamField {
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "boolean" | "select";
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  placeholder?: string;
  hint?: string;
}

export interface NodeCatalogItem {
  type: StudioNodeType;
  title: string;
  shortDesc: string;
  category: NodeCategoryId;
  icon:
    | "Play"
    | "Layers"
    | "Send"
    | "Sparkles"
    | "ListChecks"
    | "FileText"
    | "Search"
    | "GitMerge"
    | "BookOpen"
    | "Accessibility"
    | "Compass"
    | "LayoutGrid"
    | "ShieldCheck"
    | "GitBranch"
    | "Image"
    | "Globe"
    | "Eye"
    | "MessageSquare"
    | "Download";
  inputs: WorkflowPort[];
  outputs: WorkflowPort[];
  defaultParameters: Record<string, unknown>;
  defaultSubSteps: WorkflowSubStep[];
  paramFields: NodeParamField[];
}

export type WorkflowPresetCategory = "production" | "merged" | "diagnostic" | "disabled";

export interface WorkflowPresetTemplate {
  id: string;
  name: string;
  description: string;
  category?: WorkflowPresetCategory;
  hiddenInSelector?: boolean;
  statusNoteAr?: string;
  mergedIntoPresetId?: string;
  build: (chapterNumber: number) => {
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
  };
}
