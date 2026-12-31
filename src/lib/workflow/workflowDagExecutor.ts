import { commitProjectToServer } from "../storeSync";
import { canAttemptSelfHealForError, evaluateNodeWarningGate } from "../workflowAutoHeal";
import {
  getUpstreamNodeInputs,
  postJson,
  replaceChapter,
  reportV2PipelineStage,
  WorkflowApiError,
  WorkflowHardStopError,
} from "../workflowNodeHelpers";
import type { ChapterEntry, StudioProject } from "../../types/studio";
import type {
  WorkflowDefinition,
  WorkflowNode,
  WorkflowNodeStatus,
  WorkflowSubStep,
} from "../../types/workflow";

export interface NodeExecutionOutcome {
  output: Record<string, unknown>;
  updatedProject: StudioProject;
  activeOutputPort: string;
  status: WorkflowNodeStatus;
  subSteps: WorkflowSubStep[];
  itemCount?: number;
  durationMs: number;
  openReader?: boolean;
}

export type SingleNodeExecutor = (params: {
  node: WorkflowNode;
  project: StudioProject;
  upstreamInput: Record<string, unknown>;
  chapterNumberOverride?: number;
  signal?: AbortSignal;
}) => Promise<NodeExecutionOutcome>;

export async function runWorkflowDAG(params: {
  executeSingleNode: SingleNodeExecutor;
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
  const { executeSingleNode } = params;
  const scopedNodeIds =
    params.allowedNodeIds && params.allowedNodeIds.length > 0
      ? new Set(
          params.allowedNodeIds.filter((id) =>
            params.workflow.nodes.some((n) => n.id === id),
          ),
        )
      : null;

  const initialQueue: string[] = [];

  if (params.startNodeId) {
    initialQueue.push(params.startNodeId);
  } else if (scopedNodeIds && scopedNodeIds.size > 0) {
    const incomingInScope = new Map<string, number>();
    for (const id of scopedNodeIds) incomingInScope.set(id, 0);
    for (const e of params.workflow.edges) {
      if (scopedNodeIds.has(e.sourceNodeId) && scopedNodeIds.has(e.targetNodeId)) {
        incomingInScope.set(e.targetNodeId, (incomingInScope.get(e.targetNodeId) || 0) + 1);
      }
    }
    const stageRoots = params.workflow.nodes.filter(
      (n) => scopedNodeIds.has(n.id) && (incomingInScope.get(n.id) || 0) === 0,
    );
    if (stageRoots.length > 0) {
      stageRoots.forEach((r) => initialQueue.push(r.id));
    } else {
      const firstInScope = params.workflow.nodes.find((n) => scopedNodeIds.has(n.id));
      if (firstInScope) initialQueue.push(firstInScope.id);
    }
  } else if (params.resetAll) {
    const incomingCount = new Map<string, number>();
    for (const n of params.workflow.nodes) incomingCount.set(n.id, 0);
    for (const e of params.workflow.edges) {
      incomingCount.set(e.targetNodeId, (incomingCount.get(e.targetNodeId) || 0) + 1);
    }
    const roots = params.workflow.nodes.filter((n) => (incomingCount.get(n.id) || 0) === 0);
    if (roots.length > 0) {
      roots.forEach((r) => initialQueue.push(r.id));
    } else if (params.workflow.nodes[0]) {
      initialQueue.push(params.workflow.nodes[0].id);
    }
  } else {
    const readyToResume = params.workflow.nodes.filter((n) => {
      if (n.status === "done" || n.status === "skipped") return false;
      const parents = params.workflow.edges
        .filter((e) => e.targetNodeId === n.id)
        .map((e) => params.workflow.nodes.find((nd) => nd.id === e.sourceNodeId))
        .filter(Boolean);
      const allParentsDone = parents.every((p) => p?.status === "done" || p?.status === "skipped");
      return allParentsDone || parents.length === 0;
    });

    if (readyToResume.length > 0) {
      readyToResume.forEach((r) => initialQueue.push(r.id));
    } else {
      const incomingCount = new Map<string, number>();
      for (const n of params.workflow.nodes) incomingCount.set(n.id, 0);
      for (const e of params.workflow.edges) {
        incomingCount.set(e.targetNodeId, (incomingCount.get(e.targetNodeId) || 0) + 1);
      }
      const roots = params.workflow.nodes.filter((n) => (incomingCount.get(n.id) || 0) === 0);
      roots.forEach((r) => initialQueue.push(r.id));
    }
  }

  const reachable = new Set<string>();
  const discover = [...initialQueue];
  while (discover.length > 0) {
    const id = discover.shift()!;
    if (reachable.has(id)) continue;
    if (scopedNodeIds && !scopedNodeIds.has(id)) continue;
    reachable.add(id);
    if (!params.onlySingleNode) {
      for (const e of params.workflow.edges) {
        if (
          e.sourceNodeId === id &&
          !reachable.has(e.targetNodeId) &&
          (!scopedNodeIds || scopedNodeIds.has(e.targetNodeId))
        ) {
          discover.push(e.targetNodeId);
        }
      }
    }
  }

  let currentWorkflow: WorkflowDefinition = {
    ...params.workflow,
    nodes: params.workflow.nodes.map((n) => {
      if (params.onlySingleNode && n.id !== params.startNodeId) return n;
      if (scopedNodeIds && !params.startNodeId) {
        if (scopedNodeIds.has(n.id)) {
          return {
            ...n,
            status: n.disabled ? "skipped" : "idle",
            error: undefined,
            subSteps: (n.subSteps || []).map((s) => ({ ...s, status: "pending", detail: undefined })),
          };
        }
        return n;
      }
      if (params.startNodeId) {
        if (n.id === params.startNodeId || (!params.onlySingleNode && reachable.has(n.id))) {
          return {
            ...n,
            status: n.disabled ? "skipped" : "idle",
            error: undefined,
            subSteps: (n.subSteps || []).map((s) => ({ ...s, status: "pending", detail: undefined })),
          };
        }
        return n;
      }
      if (params.resetAll) {
        return {
          ...n,
          status: n.disabled ? "skipped" : "idle",
          error: undefined,
          lastOutput: undefined,
          subSteps: (n.subSteps || []).map((s) => ({ ...s, status: "pending", detail: undefined })),
        };
      }
      if (n.status === "done" || (n.status === "skipped" && n.disabled)) {
        return n;
      }
      return {
        ...n,
        status: n.disabled ? "skipped" : "idle",
        error: undefined,
      };
    }),
  };
  let currentProject = params.project;
  params.onProgress(currentWorkflow, currentProject);

  const queue: string[] = [...initialQueue];

  const origBatchRoot =
    !params.onlySingleNode && !params.startNodeId && !scopedNodeIds
      ? params.workflow.nodes.find((n) => {
          if (n.type !== "batch_trigger" || n.disabled) return false;
          if (reachable.has(n.id)) return true;
          if (!params.resetAll) {
            const out = (n.lastOutput || {}) as { chapterNumbers?: unknown };
            return (
              (n.status === "warning" || n.status === "blocked") &&
              Array.isArray(out.chapterNumbers) &&
              out.chapterNumbers.length > 0
            );
          }
          return false;
        })
      : undefined;
  const batchRoot = origBatchRoot
    ? currentWorkflow.nodes.find((n) => n.id === origBatchRoot.id)
    : undefined;

  const runSinglePass = async (opts: {
    waveQueue: string[];
    waveReachable: Set<string>;
    chapterNumberOverride?: number;
    skipDoneNodes?: boolean;
  }): Promise<{ stoppedReason?: "aborted" | "blocked" | "error" }> => {
    const visited = new Set<string>();
    const healedNodes = new Set<string>();
    const errorRetries = new Map<string, number>();
    const readyQueue = [...opts.waveQueue];
    let stoppedReason: "aborted" | "blocked" | "error" | undefined;

    while (readyQueue.length > 0) {
      if (params.signal?.aborted) {
        stoppedReason = "aborted";
        break;
      }
      const nodeId = readyQueue.shift()!;
      if (visited.has(nodeId)) continue;

      if (!params.onlySingleNode) {
        const pendingParent = currentWorkflow.edges.some((e) => {
          if (e.targetNodeId !== nodeId) return false;
          if (!opts.waveReachable.has(e.sourceNodeId)) return false;
          if (visited.has(e.sourceNodeId)) return false;
          const parentNode = currentWorkflow.nodes.find((n) => n.id === e.sourceNodeId);
          if (
            parentNode?.status === "done" ||
            parentNode?.status === "skipped" ||
            parentNode?.status === "warning"
          ) {
            return false;
          }
          return true;
        });
        if (pendingParent) {
          readyQueue.push(nodeId);
          if (readyQueue.every((id) => visited.has(id))) break;
          const allRemainingPending = readyQueue.every((candId) =>
            currentWorkflow.edges.some((e) => {
              if (e.targetNodeId !== candId) return false;
              if (!opts.waveReachable.has(e.sourceNodeId)) return false;
              if (visited.has(e.sourceNodeId)) return false;
              const parentNode = currentWorkflow.nodes.find((n) => n.id === e.sourceNodeId);
              if (
                parentNode?.status === "done" ||
                parentNode?.status === "skipped" ||
                parentNode?.status === "warning"
              ) {
                return false;
              }
              return true;
            }),
          );
          if (!allRemainingPending) continue;
        }
      }

      visited.add(nodeId);
      const node = currentWorkflow.nodes.find((n) => n.id === nodeId);
      if (!node) continue;

      const upstreamInput = getUpstreamNodeInputs(currentWorkflow, nodeId);

      if (opts.skipDoneNodes && node.status === "done") {
        if (!params.onlySingleNode) {
          for (const e of currentWorkflow.edges) {
            if (
              e.sourceNodeId === nodeId &&
              opts.waveReachable.has(e.targetNodeId) &&
              !visited.has(e.targetNodeId) &&
              (e.sourcePort === "main" || e.sourcePort === "pass" || !e.sourcePort)
            ) {
              readyQueue.push(e.targetNodeId);
            }
          }
        }
        continue;
      }

      if (node.disabled) {
        currentWorkflow = {
          ...currentWorkflow,
          nodes: currentWorkflow.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  status: "skipped",
                  lastInput: upstreamInput,
                  lastOutput: upstreamInput,
                }
              : n,
          ),
        };
        params.onProgress(currentWorkflow, currentProject);
        if (!params.onlySingleNode) {
          for (const e of currentWorkflow.edges) {
            if (
              e.sourceNodeId === nodeId &&
              opts.waveReachable.has(e.targetNodeId) &&
              !visited.has(e.targetNodeId)
            ) {
              readyQueue.push(e.targetNodeId);
            }
          }
        }
        continue;
      }

      currentWorkflow = {
        ...currentWorkflow,
        nodes: currentWorkflow.nodes.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                status: "running",
                lastInput: upstreamInput,
                error: undefined,
                subSteps: (n.subSteps || []).map((s, idx) => ({
                  ...s,
                  status: idx === 0 ? "running" : "pending",
                })),
              }
            : n,
        ),
      };
      params.onProgress(currentWorkflow, currentProject);
      const telemetryChapterId = (() => {
        if (opts.chapterNumberOverride !== undefined) {
          return currentProject.chapters.find((c) => c.number === opts.chapterNumberOverride)?.id;
        }
        const upstreamChNum = Number((upstreamInput as Record<string, unknown>).chapterNumber);
        if (Number.isFinite(upstreamChNum)) {
          const found = currentProject.chapters.find((c) => c.number === upstreamChNum);
          if (found) return found.id;
        }
        return currentProject.chapters[0]?.id;
      })();
      reportV2PipelineStage({
        projectId: currentProject.id,
        chapterId: telemetryChapterId,
        nodeType: node.type,
        status: "running",
      });

      try {
        let outcome = await executeSingleNode({
          node,
          project: currentProject,
          upstreamInput,
          chapterNumberOverride: opts.chapterNumberOverride,
          signal: params.signal,
        });
        currentProject = outcome.updatedProject;

        let warningGate =
          outcome.status === "warning"
            ? evaluateNodeWarningGate(
                node.type,
                outcome.output as Record<string, unknown>,
                healedNodes.has(nodeId),
              )
            : { shouldBlockDownstream: false, canAttemptSelfHeal: false };

        if (warningGate.canAttemptSelfHeal && !healedNodes.has(nodeId) && !params.signal?.aborted) {
          healedNodes.add(nodeId);
          const chNumForHeal = Number(
            opts.chapterNumberOverride ??
              (outcome.output as Record<string, unknown>)?.chapterNumber ??
              currentProject.chapters[0]?.number ??
              1,
          );

          if (node.type === "vision_qc_gate") {
            const reports = Array.isArray((outcome.output as Record<string, unknown>)?.reports)
              ? ((outcome.output as Record<string, unknown>).reports as Array<{
                  panelId?: string;
                  verdict?: string;
                }>)
              : [];
            const flaggedIds = new Set(
              reports
                .filter((r) => r.verdict && r.verdict !== "pass" && r.panelId)
                .map((r) => r.panelId!),
            );
            if (flaggedIds.size > 0) {
              const targetCh = currentProject.chapters.find((c) => c.number === chNumForHeal);
              if (targetCh) {
                const clearedCh: ChapterEntry = {
                  ...targetCh,
                  panels: targetCh.panels.map((pan) =>
                    flaggedIds.has(pan.id)
                      ? {
                          ...pan,
                          imageUrl: null,
                          autoRetryCount: (pan.autoRetryCount || 0) + 1,
                          retryBoostHint:
                            pan.qualityAudit?.retryBoostHint ||
                            "Strictly preserve character identity, exact locked landmarks, and unambiguous hand-prop geometry",
                        }
                      : pan,
                  ),
                };
                currentProject = replaceChapter(currentProject, clearedCh);
                await commitProjectToServer(currentProject, "self-heal:qc-clear");

                const renderNode = currentWorkflow.nodes.find(
                  (nd) => nd.type === "panel_image_renderer" || nd.type === "gemini_web_bridge",
                );
                if (renderNode && renderNode.type === "panel_image_renderer") {
                  const healRender = await executeSingleNode({
                    node: {
                      ...renderNode,
                      parameters: {
                        ...(renderNode.parameters || {}),
                        panelFilter: "missing-only",
                        maxPanelsToRender: Math.min(3, flaggedIds.size),
                      },
                    },
                    project: currentProject,
                    upstreamInput: { chapterNumber: chNumForHeal },
                    chapterNumberOverride: chNumForHeal,
                    signal: params.signal,
                  });
                  currentProject = healRender.updatedProject;
                }
                outcome = await executeSingleNode({
                  node,
                  project: currentProject,
                  upstreamInput,
                  chapterNumberOverride: opts.chapterNumberOverride,
                  signal: params.signal,
                });
                currentProject = outcome.updatedProject;
              }
            }
          } else if (node.type === "gemini_web_bridge") {
            try {
              await postJson(
                "/api/bridge/retry-failed",
                { projectId: currentProject.id },
                params.signal,
              );
              outcome = await executeSingleNode({
                node,
                project: currentProject,
                upstreamInput,
                chapterNumberOverride: opts.chapterNumberOverride,
                signal: params.signal,
              });
              currentProject = outcome.updatedProject;
            } catch (healErr) {
              console.warn("[workflow] bridge self-heal retry failed:", healErr);
            }
          } else if (node.type === "panel_image_renderer") {
            outcome = await executeSingleNode({
              node: {
                ...node,
                parameters: { ...(node.parameters || {}), panelFilter: "missing-only" },
              },
              project: currentProject,
              upstreamInput,
              chapterNumberOverride: opts.chapterNumberOverride,
              signal: params.signal,
            });
            currentProject = outcome.updatedProject;
          }

          warningGate =
            outcome.status === "warning"
              ? evaluateNodeWarningGate(
                  node.type,
                  outcome.output as Record<string, unknown>,
                  true,
                )
              : { shouldBlockDownstream: false, canAttemptSelfHeal: false };
        }

        const effectiveBlocked =
          outcome.status === "blocked" || warningGate.shouldBlockDownstream;

        currentWorkflow = {
          ...currentWorkflow,
          lastRunAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          nodes: currentWorkflow.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  status: warningGate.shouldBlockDownstream ? "blocked" : outcome.status,
                  error: warningGate.shouldBlockDownstream ? warningGate.reasonAr : undefined,
                  lastInput: upstreamInput,
                  lastOutput: outcome.output,
                  subSteps: outcome.subSteps,
                  itemCount: outcome.itemCount,
                  durationMs: outcome.durationMs,
                  lastRunAt: new Date().toISOString(),
                }
              : n,
          ),
        };
        params.onProgress(currentWorkflow, currentProject);
        await commitProjectToServer(currentProject, `node:${node.type}`);
        reportV2PipelineStage({
          projectId: currentProject.id,
          chapterId: (() => {
            const outChNum = Number((outcome.output as Record<string, unknown>)?.chapterNumber);
            if (Number.isFinite(outChNum)) {
              const match = currentProject.chapters.find((c) => c.number === outChNum);
              if (match) return match.id;
            }
            return telemetryChapterId;
          })(),
          nodeType: node.type,
          status:
            warningGate.shouldBlockDownstream || outcome.status === "blocked"
              ? "failed"
              : outcome.status === "skipped"
                ? "skipped"
                : "succeeded",
          errorCode: warningGate.shouldBlockDownstream ? "GATE_BLOCKED" : null,
          errorMessage: warningGate.shouldBlockDownstream ? warningGate.reasonAr : null,
        });
        if (outcome.openReader && params.onOpenReader) {
          params.onOpenReader();
        }
        if (effectiveBlocked) {
          stoppedReason = "blocked";
        }
        if (!params.onlySingleNode && !warningGate.shouldBlockDownstream) {
          const nextEdges = currentWorkflow.edges.filter(
            (e) =>
              e.sourceNodeId === nodeId &&
              opts.waveReachable.has(e.targetNodeId) &&
              (e.sourcePort === outcome.activeOutputPort ||
                (outcome.activeOutputPort === "main" && !e.sourcePort)),
          );
          for (const e of nextEdges) {
            if (!visited.has(e.targetNodeId)) {
              readyQueue.push(e.targetNodeId);
            }
          }
        }
      } catch (err) {
        if (err instanceof WorkflowHardStopError && err.updatedProject) {
          currentProject = err.updatedProject;
        }
        const retriesSoFar = errorRetries.get(nodeId) || 0;
        if (retriesSoFar < 1 && canAttemptSelfHealForError(err) && !params.signal?.aborted) {
          errorRetries.set(nodeId, retriesSoFar + 1);
          visited.delete(nodeId);
          currentWorkflow = {
            ...currentWorkflow,
            nodes: currentWorkflow.nodes.map((n) =>
              n.id === nodeId
                ? {
                    ...n,
                    status: "running",
                    subSteps: (n.subSteps || []).map((s) =>
                      s.status === "running"
                        ? { ...s, detail: "إعادة محاولة تعافي تلقائية..." }
                        : s,
                    ),
                  }
                : n,
            ),
          };
          params.onProgress(currentWorkflow, currentProject);
          await new Promise((resolve) => setTimeout(resolve, 900));
          readyQueue.unshift(nodeId);
          continue;
        }
        const msg = err instanceof Error ? err.message : "فشل تنفيذ العقدة.";
        await commitProjectToServer(currentProject, `node-error:${node.type}`);
        reportV2PipelineStage({
          projectId: currentProject.id,
          chapterId: telemetryChapterId,
          nodeType: node.type,
          status: params.signal?.aborted ? "cancelled" : "failed",
          errorCode: err instanceof WorkflowApiError && err.code ? err.code : "NODE_ERROR",
          errorMessage: msg,
        });
        stoppedReason = "error";
        currentWorkflow = {
          ...currentWorkflow,
          nodes: currentWorkflow.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  status: "error",
                  error: msg,
                  subSteps: (n.subSteps || []).map((s) =>
                    s.status === "running" ? { ...s, status: "failed", detail: msg } : s,
                  ),
                }
              : n,
          ),
        };
        params.onProgress(currentWorkflow, currentProject);
        break;
      }
    }

    return { stoppedReason };
  };

  if (batchRoot) {
    const existingBatchOut = (batchRoot.lastOutput || {}) as Record<string, unknown>;
    const shouldReuseExistingBatchQueue =
      !params.resetAll &&
      (origBatchRoot?.status === "warning" || origBatchRoot?.status === "blocked") &&
      Array.isArray(existingBatchOut.chapterNumbers) &&
      existingBatchOut.chapterNumbers.length > 0;
    if (!shouldReuseExistingBatchQueue) {
      await runSinglePass({
        waveQueue: [batchRoot.id],
        waveReachable: new Set([batchRoot.id]),
      });
    }
    const updatedTrigger = currentWorkflow.nodes.find((n) => n.id === batchRoot.id);
    const batchOut = (updatedTrigger?.lastOutput || {}) as Record<string, unknown>;
    const chapterNumbers = Array.isArray(batchOut.chapterNumbers)
      ? (batchOut.chapterNumbers as number[])
      : [];

    if (chapterNumbers.length > 0 && !params.signal?.aborted) {
      const downstreamRoots = currentWorkflow.edges
        .filter((e) => e.sourceNodeId === batchRoot.id)
        .map((e) => e.targetNodeId);
      const downstreamReachable = new Set<string>();
      const disc = [...downstreamRoots];
      while (disc.length > 0) {
        const id = disc.shift()!;
        if (downstreamReachable.has(id)) continue;
        downstreamReachable.add(id);
        for (const e of currentWorkflow.edges) {
          if (e.sourceNodeId === id && !downstreamReachable.has(e.targetNodeId)) {
            disc.push(e.targetNodeId);
          }
        }
      }

      const prevQueue = (batchOut.chapterQueue || {}) as {
        completedChapters?: number[];
        currentChapter?: number | null;
      };
      const priorCompleted =
        !params.resetAll && Array.isArray(prevQueue.completedChapters)
          ? prevQueue.completedChapters.filter((ch) => chapterNumbers.includes(ch))
          : [];
      const completedChapters: number[] = [...priorCompleted];
      const completedSet = new Set(completedChapters);
      const resumeCurrentCh = !params.resetAll ? prevQueue.currentChapter : null;
      const failedChapters: number[] = [];
      for (let idx = 0; idx < chapterNumbers.length; idx++) {
        if (params.signal?.aborted) break;
        const chNum = chapterNumbers[idx];
        if (completedSet.has(chNum)) continue;
        const pendingChapters = chapterNumbers.slice(idx + 1).filter((ch) => !completedSet.has(ch));
        const isResumingSameChapter = !params.resetAll && resumeCurrentCh === chNum;
        currentWorkflow = {
          ...currentWorkflow,
          nodes: currentWorkflow.nodes.map((n) => {
            if (n.id === batchRoot.id) {
              return {
                ...n,
                status: "running",
                lastOutput: {
                  ...batchOut,
                  chapterNumber: chNum,
                  isPrologue: chNum === 0,
                  chapterQueue: {
                    total: chapterNumbers.length,
                    currentChapter: chNum,
                    completedChapters: [...completedChapters],
                    pendingChapters,
                    failedChapters: [...failedChapters],
                  },
                },
              };
            }
            if (downstreamReachable.has(n.id)) {
              if (isResumingSameChapter && n.status === "done") return n;
              return {
                ...n,
                status: n.disabled ? "skipped" : "idle",
                error: undefined,
                subSteps: (n.subSteps || []).map((s) => ({
                  ...s,
                  status: "pending",
                  detail: undefined,
                })),
              };
            }
            return n;
          }),
        };
        params.onProgress(currentWorkflow, currentProject);

        const passRes = await runSinglePass({
          waveQueue: downstreamRoots,
          waveReachable: downstreamReachable,
          chapterNumberOverride: chNum,
          skipDoneNodes: isResumingSameChapter,
        });
        if (
          passRes.stoppedReason === "error" ||
          passRes.stoppedReason === "blocked" ||
          passRes.stoppedReason === "aborted"
        ) {
          failedChapters.push(chNum);
          currentWorkflow = {
            ...currentWorkflow,
            nodes: currentWorkflow.nodes.map((n) =>
              n.id === batchRoot.id
                ? {
                    ...n,
                    status: passRes.stoppedReason === "blocked" ? "blocked" : "warning",
                    lastOutput: {
                      ...batchOut,
                      chapterNumber: chNum,
                      isPrologue: chNum === 0,
                      chapterQueue: {
                        total: chapterNumbers.length,
                        currentChapter: chNum,
                        completedChapters: [...completedChapters],
                        pendingChapters,
                        failedChapters: [...failedChapters],
                      },
                    },
                  }
                : n,
            ),
          };
          params.onProgress(currentWorkflow, currentProject);
          break;
        }
        completedChapters.push(chNum);
      }

      if (completedChapters.length === chapterNumbers.length) {
        currentWorkflow = {
          ...currentWorkflow,
          nodes: currentWorkflow.nodes.map((n) =>
            n.id === batchRoot.id
              ? {
                  ...n,
                  status: "done",
                  lastOutput: {
                    ...batchOut,
                    chapterQueue: {
                      total: chapterNumbers.length,
                      currentChapter: null,
                      completedChapters,
                      pendingChapters: [],
                      failedChapters,
                    },
                  },
                }
              : n,
          ),
        };
        params.onProgress(currentWorkflow, currentProject);
      }
      return { workflow: currentWorkflow, project: currentProject };
    }
  }

  await runSinglePass({
    waveQueue: queue,
    waveReachable: reachable,
  });

  return { workflow: currentWorkflow, project: currentProject };
}
