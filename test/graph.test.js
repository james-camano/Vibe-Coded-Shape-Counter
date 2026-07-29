import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph, distance, segSegIntersection } from '../js/graph.js';

test('addVertex assigns increasing ids and stores coordinates', () => {
  const graph = new Graph();
  const v1 = graph.addVertex(0, 0);
  const v2 = graph.addVertex(10, 10);
  assert.notStrictEqual(v1.id, v2.id);
  assert.deepStrictEqual(graph.vertices.get(v1.id), { id: v1.id, x: 0, y: 0 });
});

test('findVertexNear respects the radius', () => {
  const graph = new Graph();
  const v = graph.addVertex(100, 100);
  assert.strictEqual(graph.findVertexNear(103, 100, 5).id, v.id);
  assert.strictEqual(graph.findVertexNear(110, 100, 5), null);
});

test('distance computes euclidean distance', () => {
  assert.strictEqual(distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
});

test('segSegIntersection finds the crossing point of two segments', () => {
  const hit = segSegIntersection({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 });
  assert.ok(hit);
  assert.ok(Math.abs(hit.point.x - 5) < 1e-9);
  assert.ok(Math.abs(hit.point.y - 5) < 1e-9);
});

test('segSegIntersection returns null for parallel segments', () => {
  const hit = segSegIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 1 }, { x: 10, y: 1 });
  assert.strictEqual(hit, null);
});

test('addEdgeWithSplitting connects two fresh points with a single edge', () => {
  const graph = new Graph();
  const { newVertices, newEdges } = graph.addEdgeWithSplitting(0, 0, 10, 0);
  assert.strictEqual(newVertices.length, 2);
  assert.strictEqual(newEdges.length, 1);
  assert.strictEqual(graph.vertices.size, 2);
  assert.strictEqual(graph.edges.size, 1);
});

test('dragging onto an existing vertex snaps instead of creating a duplicate', () => {
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(10, 0);
  graph.addEdgeRaw(a.id, b.id);

  const { newVertices } = graph.addEdgeWithSplitting(12, 2, 20, 20, 5);
  assert.strictEqual(newVertices.length, 1); // only the far endpoint (20,20) is new
  assert.ok(graph.hasEdgeBetween(b.id, newVertices[0].id));
});

test('a degenerate drag (both endpoints snap to the same vertex) is a no-op', () => {
  const graph = new Graph();
  graph.addVertex(0, 0);
  const before = { vertices: graph.vertices.size, edges: graph.edges.size };

  const result = graph.addEdgeWithSplitting(0, 0, 1, 1, 5); // both snap to the same vertex
  assert.strictEqual(result.newVertices.length, 0);
  assert.strictEqual(result.newEdges.length, 0);
  assert.strictEqual(graph.vertices.size, before.vertices);
  assert.strictEqual(graph.edges.size, before.edges);
});

test('dragging between two already-connected vertices is a no-op', () => {
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(10, 0);
  graph.addEdgeRaw(a.id, b.id);
  const edgeCountBefore = graph.edges.size;

  const result = graph.addEdgeWithSplitting(0, 0, 10, 0, 5);
  assert.strictEqual(graph.edges.size, edgeCountBefore);
  assert.strictEqual(result.newEdges.length, 0);
});

test('a single crossing splits both edges at the intersection', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 10, 10); // first diagonal: 2 vertices, 1 edge
  graph.addEdgeWithSplitting(0, 10, 10, 0); // second diagonal, crosses the first at (5,5)

  // 4 corner vertices + 1 crossing vertex = 5; each original diagonal is
  // split into 2 edges by the crossing = 4 edges total.
  assert.strictEqual(graph.vertices.size, 5);
  assert.strictEqual(graph.edges.size, 4);

  const crossingVertex = graph.findVertexNear(5, 5, 0.5);
  assert.ok(crossingVertex, 'a vertex should exist at the crossing point');
  assert.strictEqual(graph.neighbors(crossingVertex.id).length, 4);
});

test('a long edge crossing three existing edges splits all three in the correct order', () => {
  // Explicit small snap radius: these points are intentionally close together
  // at this small test scale, well inside the library's default 5px radius,
  // which would otherwise snap them all into one vertex.
  const graph = new Graph();
  graph.addEdgeWithSplitting(1, -1, 1, 1, 0.1);
  graph.addEdgeWithSplitting(2, -1, 2, 1, 0.1);
  graph.addEdgeWithSplitting(3, -1, 3, 1, 0.1);

  graph.addEdgeWithSplitting(0, 0, 4, 0, 0.1);

  assert.strictEqual(graph.vertices.size, 11);
  assert.strictEqual(graph.edges.size, 10);

  for (const x of [1, 2, 3]) {
    const crossingVertex = graph.findVertexNear(x, 0, 0.5);
    assert.ok(crossingVertex, `expected a crossing vertex near (${x}, 0)`);
    assert.strictEqual(graph.neighbors(crossingVertex.id).length, 4);
  }
});

test('an edge endpoint landing on an existing edge interior creates a T-junction split', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 10, 0); // the base edge

  // Explicit small snap radius: the midpoint (5,0) is exactly 5 units from
  // each corner, which would otherwise tie against the library's default
  // 5px radius and snap to a corner instead of landing on the edge interior.
  graph.addEdgeWithSplitting(5, 5, 5, 0, 0.1); // drops straight down onto the midpoint

  const junctionVertex = graph.findVertexNear(5, 0, 0.5);
  assert.ok(junctionVertex);
  // The junction connects to: left half of the base edge, right half of the
  // base edge, and the new vertical edge -- degree 3.
  assert.strictEqual(graph.neighbors(junctionVertex.id).length, 3);
  assert.strictEqual(graph.vertices.size, 4); // (0,0),(10,0),(5,5),(5,0)
  assert.strictEqual(graph.edges.size, 3); // base split in 2, plus the new vertical edge
});

test('a T-junction endpoint within tolerance but not exactly on the line snaps exactly onto it', () => {
  // Regression test for a confirmed (if not mouse-reachable) gap between
  // pointOnSegmentInterior's T-junction tolerance (COINCIDENT_VERTEX_EPSILON,
  // 1e-6) and geometry.js's much tighter geometric-corner-check tolerance
  // (1e-9, scale-invariant): an endpoint just barely within the T-junction
  // tolerance, but not exactly on the line, used to leave the split vertex
  // at its own off-line coordinates, which could then read as a genuine
  // (if tiny) corner instead of a flat pass-through point. See algorithms.md
  // section 4.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 1000, 0); // the base edge, y=0

  // (500, 5e-7) is 5e-7 units off the base edge's line -- comfortably inside
  // the 1e-6 T-junction tolerance, but 1e-9-epsilon geometry.js code would
  // NOT treat a resulting kink of this size as flat without this fix.
  const { newVertices } = graph.addEdgeWithSplitting(500, 5e-7, 500, 50, 0.1);

  const junction = newVertices.find((v) => Math.abs(v.x - 500) < 1 && v.y < 1);
  assert.ok(junction, 'expected a new vertex near (500, ~0)');
  assert.strictEqual(junction.y, 0, "snapped exactly onto the base edge's line, not left at 5e-7");
});

test('addEdgeWithSplitting reports the original edges removed by a crossing split', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 10, 10); // first diagonal
  const originalDiagonal = [...graph.edges.values()][0];

  const { removedEdges } = graph.addEdgeWithSplitting(0, 10, 10, 0); // crosses it at (5,5)

  assert.strictEqual(removedEdges.length, 1);
  assert.strictEqual(removedEdges[0].id, originalDiagonal.id);
});

test('removeVertex deletes a vertex and every edge still touching it', () => {
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(10, 0);
  const c = graph.addVertex(0, 10);
  graph.addEdgeRaw(a.id, b.id);
  graph.addEdgeRaw(a.id, c.id);

  graph.removeVertex(a.id);

  assert.strictEqual(graph.vertices.has(a.id), false);
  assert.strictEqual(graph.edges.size, 0);
  assert.strictEqual(graph.neighbors(b.id).length, 0);
  assert.strictEqual(graph.neighbors(c.id).length, 0);
});
