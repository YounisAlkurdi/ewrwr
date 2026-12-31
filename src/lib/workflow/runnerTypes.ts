import type { StudioProject } from "../../types/studio";
import type { WorkflowNode } from "../../types/workflow";
import type { NodeExecutionOutcome } from "./workflowDagExecutor";

export interface WorkflowNodeContext {
  node: WorkflowNode;
  p: Record<string, unknown>;
  project: StudioProject;
  upstreamInput: Record<string, unknown>;
  signal?: AbortSignal;
  startedAt: number;
  chapterNumber: number;
  textProviderId: string;
  textModel?: string;
  imageProviderId: string;
  imageModel?: string;
}

export type WorkflowNodeHandler = (ctx: WorkflowNodeContext) => Promise<NodeExecutionOutcome>;
