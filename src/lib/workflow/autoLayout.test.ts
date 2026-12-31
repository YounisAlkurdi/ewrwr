import test from "node:test";
import assert from "node:assert/strict";
import { computeAutoLayoutNodes, isFlatSingleRowLayout } from "./autoLayout";
import type { WorkflowEdge, WorkflowNode } from "../../types/workflow";

function makeNode(id: string, x: number, y: number): WorkflowNode {
  return {
    id,
    type: "chapter_planner",
    category: "story",
    title: id,
    position: { x, y },
    parameters: {},
    status: "idle",
  } as WorkflowNode;
}

test("isFlatSingleRowLayout detects wide legacy single-row trains only", () => {
  const flat = Array.from({ length: 13 }, (_, i) => makeNode(`n${i}`, 4000 - i * 330, 200));
  assert.equal(isFlatSingleRowLayout(flat), true);

  const wrapped = computeAutoLayoutNodes(flat, []);
  assert.equal(isFlatSingleRowLayout(wrapped), false);
});

test("computeAutoLayoutNodes respects topological edge order in RTL multi-row lanes", () => {
  const nodes = [makeNode("c", 0, 0), makeNode("a", 0, 0), makeNode("b", 0, 0), makeNode("d", 0, 0), makeNode("e", 0, 0)];
  const edges: WorkflowEdge[] = [
    { id: "e1", sourceNodeId: "a", sourcePort: "out", targetNodeId: "b", targetPort: "in" },
    { id: "e2", sourceNodeId: "b", sourcePort: "out", targetNodeId: "c", targetPort: "in" },
    { id: "e3", sourceNodeId: "c", sourcePort: "out", targetNodeId: "d", targetPort: "in" },
    { id: "e4", sourceNodeId: "d", sourcePort: "out", targetNodeId: "e", targetPort: "in" },
  ];

  const out = computeAutoLayoutNodes(nodes, edges, { columns: 4 });
  const byId = new Map(out.map((n) => [n.id, n]));

  // Row 0 flows RTL: a -> b -> c -> d
  assert.ok(byId.get("a")!.position.x > byId.get("b")!.position.x);
  assert.ok(byId.get("b")!.position.x > byId.get("c")!.position.x);
  assert.ok(byId.get("c")!.position.x > byId.get("d")!.position.x);
  assert.equal(byId.get("a")!.position.y, byId.get("d")!.position.y);

  // Row 1 starts beneath Row 0 at the right edge: e
  assert.ok(byId.get("e")!.position.y > byId.get("d")!.position.y);
  assert.equal(byId.get("e")!.position.x, byId.get("a")!.position.x);
});
