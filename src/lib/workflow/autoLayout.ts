import type { WorkflowEdge, WorkflowNode } from "../../types/workflow";

export interface AutoLayoutOptions {
  columns?: number;
  cardWidth?: number;
  horizontalGap?: number;
  verticalGap?: number;
  startX?: number;
  startY?: number;
}

/**
 * Topologically orders workflow nodes and arranges them in clean RTL multi-row lanes
 * so the interactive n8n-style canvas remains legible at comfortable zoom (~70–90%).
 */
export function computeAutoLayoutNodes(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  options: AutoLayoutOptions = {},
): WorkflowNode[] {
  if (nodes.length === 0) return nodes;

  const columns = options.columns ?? (nodes.length <= 6 ? 3 : 4);
  const cardWidth = options.cardWidth ?? 264;
  const colStep = cardWidth + (options.horizontalGap ?? 76);
  const rowStep = options.verticalGap ?? 210;
  const startY = options.startY ?? 80;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const origOrder = new Map(nodes.map((n, i) => [n.id, i]));

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adjacency.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeMap.has(e.sourceNodeId) && nodeMap.has(e.targetNodeId)) {
      adjacency.get(e.sourceNodeId)!.push(e.targetNodeId);
      inDegree.set(e.targetNodeId, (inDegree.get(e.targetNodeId) || 0) + 1);
    }
  }

  const queue = nodes
    .filter((n) => (inDegree.get(n.id) || 0) === 0)
    .sort((a, b) => (origOrder.get(a.id) ?? 0) - (origOrder.get(b.id) ?? 0))
    .map((n) => n.id);

  const orderedIds: string[] = [];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    orderedIds.push(id);

    const nextIds = [...(adjacency.get(id) || [])].sort(
      (a, b) => (origOrder.get(a) ?? 0) - (origOrder.get(b) ?? 0),
    );
    for (const nextId of nextIds) {
      const deg = (inDegree.get(nextId) || 0) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0 && !seen.has(nextId)) queue.push(nextId);
    }
  }

  for (const n of nodes) {
    if (!seen.has(n.id)) orderedIds.push(n.id);
  }

  const actualCols = Math.min(columns, orderedIds.length);
  const rightEdgeX = options.startX ?? actualCols * colStep;
  const positionById = new Map<string, { x: number; y: number }>();

  orderedIds.forEach((id, idx) => {
    const row = Math.floor(idx / columns);
    const col = idx % columns;
    positionById.set(id, {
      x: Math.round(rightEdgeX - col * colStep),
      y: Math.round(startY + row * rowStep),
    });
  });

  return nodes.map((n) => {
    const pos = positionById.get(n.id);
    return pos ? { ...n, position: pos } : n;
  });
}

/**
 * Detects an unreadable ultra-wide single-row layout (legacy horizontal preset train)
 * so the canvas can auto-wrap it neatly into multi-row n8n lanes without overriding
 * custom user arrangements.
 */
export function isFlatSingleRowLayout(nodes: WorkflowNode[], cardWidth = 264): boolean {
  if (nodes.length < 6) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.position.x);
    maxX = Math.max(maxX, n.position.x + cardWidth);
    minY = Math.min(minY, n.position.y);
    maxY = Math.max(maxY, n.position.y);
  }
  return maxX - minX > 2100 && maxY - minY < 260;
}
