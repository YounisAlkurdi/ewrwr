import type { StudioProject } from "../types/studio";
import type { WorkflowDefinition, WorkflowNode } from "../types/workflow";
import { getUpstreamNodeInputs, sanitizeStuckRunningNodes } from "./workflowNodeHelpers";
import {
  runBridgeSmokeTestNode,
  runGeminiWebBridgeNode,
} from "./workflow/bridgeHandlers";
import {
  runArtDirectionQaNode,
  runBubblePlacementAuditNode,
  runLayerCompositorBubblesNode,
  runReaderExportNode,
  runVisionQcGateNode,
} from "./workflow/qcAndExportHandlers";
import {
  runEnvAngleSplitterNode,
  runPoseBankGeneratorNode,
  runReferenceGeneratorNode,
} from "./workflow/referenceAndPoseHandlers";
import type { WorkflowNodeContext } from "./workflow/runnerTypes";
import {
  runNarrativeGateNode,
  runPanelImageRendererNode,
  runStoryboardSplitterNode,
} from "./workflow/storyboardAndRenderHandlers";
import {
  runBatchTriggerNode,
  runBibleExtractorNode,
  runChapterDrafterNode,
  runChapterPlannerNode,
  runContinuityAuditorNode,
  runIdeaSeasonPlannerNode,
  runManualTriggerNode,
  runRagFusionNode,
  runRagSearchNode,
  runTelegramTriggerNode,
} from "./workflow/triggerAndStoryHandlers";
import {
  runWorkflowDAG,
  type NodeExecutionOutcome,
} from "./workflow/workflowDagExecutor";

export { getUpstreamNodeInputs, sanitizeStuckRunningNodes };
export type { NodeExecutionOutcome };

export async function executeSingleWorkflowNode(params: {
  node: WorkflowNode;
  project: StudioProject;
  upstreamInput: Record<string, unknown>;
  chapterNumberOverride?: number;
  signal?: AbortSignal;
}): Promise<NodeExecutionOutcome> {
  const startedAt = Date.now();
  const { node, upstreamInput, signal, chapterNumberOverride, project } = params;
  const p = node.parameters || {};
  const chapterNumber = Math.max(
    0,
    Number(
      chapterNumberOverride ??
        upstreamInput.chapterNumber ??
        p.chapterNumber ??
        project.chapters[0]?.number ??
        1,
    ),
  );
  const ctx: WorkflowNodeContext = {
    node,
    p,
    project,
    upstreamInput,
    signal,
    startedAt,
    chapterNumber,
    textProviderId: project.selectedTextProviderId || "gemini-server",
    textModel: project.selectedTextModel || undefined,
    imageProviderId: project.selectedImageProviderId || "gemini-image",
    imageModel: project.selectedImageModel || undefined,
  };

  switch (node.type) {
    case "manual_trigger": {
      return runManualTriggerNode(ctx);
    }
    case "batch_trigger": {
      return runBatchTriggerNode(ctx);
    }
    case "telegram_trigger": {
      return runTelegramTriggerNode(ctx);
    }
    case "idea_season_planner": {
      return runIdeaSeasonPlannerNode(ctx);
    }
    case "rag_search": {
      return runRagSearchNode(ctx);
    }
    case "rag_fusion": {
      return runRagFusionNode(ctx);
    }
    case "chapter_planner": {
      return runChapterPlannerNode(ctx);
    }
    case "chapter_drafter": {
      return runChapterDrafterNode(ctx);
    }
    case "continuity_auditor": {
      return runContinuityAuditorNode(ctx);
    }
    case "bible_extractor": {
      return runBibleExtractorNode(ctx);
    }
    case "reference_generator": {
      return runReferenceGeneratorNode(ctx);
    }
    case "pose_bank_generator": {
      return runPoseBankGeneratorNode(ctx);
    }
    case "env_angle_splitter": {
      return runEnvAngleSplitterNode(ctx);
    }
    case "storyboard_splitter": {
      return runStoryboardSplitterNode(ctx);
    }
    case "narrative_gate": {
      return runNarrativeGateNode(ctx);
    }
    case "panel_image_renderer": {
      return runPanelImageRendererNode(ctx);
    }
    case "gemini_web_bridge": {
      return runGeminiWebBridgeNode(ctx);
    }
    case "bridge_smoke_test": {
      return runBridgeSmokeTestNode(ctx);
    }
    case "vision_qc_gate": {
      return runVisionQcGateNode(ctx);
    }
    case "bubble_placement_audit": {
      return runBubblePlacementAuditNode(ctx);
    }
    case "layer_compositor_bubbles": {
      return runLayerCompositorBubblesNode(ctx);
    }
    case "art_direction_qa": {
      return runArtDirectionQaNode(ctx);
    }
    case "reader_export": {
      return runReaderExportNode(ctx);
    }
  }
}

export async function executeWorkflowDAG(params: {
  workflow: WorkflowDefinition;
  project: StudioProject;
  startNodeId?: string;
  onlySingleNode?: boolean;
  resetAll?: boolean;
  allowedNodeIds?: string[];
  onProgress: (nextWorkflow: WorkflowDefinition, nextProject: StudioProject) => void;
  onOpenReader?: () => void;
  signal?: AbortSignal;
}): Promise<{ workflow: WorkflowDefinition; project: StudioProject }> {
  return runWorkflowDAG({
    executeSingleNode: executeSingleWorkflowNode,
    ...params,
  });
}
