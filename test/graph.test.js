import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFaces } from '../js/faces.js';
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
  const hit = segSegIntersection(
    { x: 0, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
    { x: 10, y: 0 }
  );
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

test('9.2: two long, nearly-parallel edges crossing at a shallow angle are still detected and split', () => {
  // docs/test-cases.md section 9.2. The two edges differ in slope by only
  // ~0.04/1000 ~= 2.3 degrees (endpoints 20 units apart in y over a
  // 1000-unit run), crossing near the canvas middle at (500, 510). A shallow
  // crossing angle shrinks the denominator in segSegIntersection's cross
  // product, so this specifically stresses that the fixed INTERSECTION_EPSILON
  // (1e-9) doesn't reject a real, still-well-defined crossing as "parallel."
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 500, 1000, 520, 0.1); // slopes up slightly
  const result = graph.addEdgeWithSplitting(0, 520, 1000, 500, 0.1); // slopes down slightly, crosses near x=500

  // 4 corner vertices + 1 crossing vertex; each original edge split in two.
  assert.strictEqual(graph.vertices.size, 5);
  assert.strictEqual(graph.edges.size, 4);
  assert.strictEqual(
    result.removedEdges.length,
    1,
    'the first edge should have been split by the crossing'
  );

  const crossingVertex = graph.findVertexNear(500, 510, 1);
  assert.ok(crossingVertex, 'a vertex should exist near the shallow crossing point (500, 510)');
  assert.strictEqual(graph.neighbors(crossingVertex.id).length, 4);
});

test('9.3: near-miss -- two long, nearly-collinear segments with a constant perpendicular offset never cross', () => {
  // docs/test-cases.md section 9.3, the false-positive counterpart to 9.2:
  // two segments that are almost parallel AND almost collinear, but offset by
  // a constant 20 units, so they never actually intersect no matter how far
  // they're extended within their own length. Confirms the detector doesn't
  // fire just because two segments are "close" along most of their length.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 500, 1000, 500.02, 0.1);
  const result = graph.addEdgeWithSplitting(0, 520, 1000, 520.02, 0.1);

  assert.strictEqual(
    result.newVertices.length,
    2,
    'both endpoints of the second edge are new -- no snapping, no splitting'
  );
  assert.strictEqual(
    result.removedEdges.length,
    0,
    'nothing should have been split: there is no real crossing'
  );
  assert.strictEqual(graph.vertices.size, 4);
  assert.strictEqual(graph.edges.size, 2, 'two separate, unconnected edges');
});

test('9.4: endpoint separations of 4px, 5px, and 6px are handled consistently against the 5px default snap radius', () => {
  // docs/test-cases.md section 9.4. findVertexNear's own cutoff is `d <=
  // radius` (see graph.js), so a separation exactly AT the default radius (5)
  // must still snap, same as one comfortably inside it (4); only a separation
  // past the radius (6) should resolve as a genuinely distinct new vertex.
  // Getting this boundary backwards (or fuzzy) would leave near-duplicate
  // vertices a fraction of a pixel apart, corrupting later face tracing.
  for (const sep of [4, 5, 6]) {
    const graph = new Graph();
    const a = graph.addVertex(0, 0);
    const { newVertices } = graph.addEdgeWithSplitting(sep, 0, 100, 100); // default 5px radius, no override
    const shouldSnap = sep <= 5;
    assert.strictEqual(
      newVertices.length,
      shouldSnap ? 1 : 2,
      `sep=${sep}: expected ${shouldSnap ? 'the near endpoint to snap to the existing vertex' : 'both endpoints to be new'}`
    );
    if (shouldSnap) {
      assert.ok(graph.hasEdgeBetween(a.id, newVertices[0].id));
    }
  }
});

test('9.5: a drag below the snap-radius threshold is a no-op click; a drag past it is a normal short edge', () => {
  // docs/test-cases.md section 9.5. There's no separate "click vs. drag"
  // concept in graph.js itself -- sketch.js just calls addEdgeWithSplitting
  // with the press and release points either way -- so the effective
  // threshold IS the default 5px snap radius: a release within it of the
  // press point snaps back to the same (start) vertex addEdgeWithSplitting
  // just created, which is the "both endpoints resolved to the same vertex"
  // degenerate case, leaving an isolated vertex and no edge. A release past
  // it resolves to a genuinely separate second vertex, producing a real edge.
  for (const dragLength of [2, 3, 6, 7]) {
    const graph = new Graph();
    const result = graph.addEdgeWithSplitting(0, 0, dragLength, 0);
    const isClick = dragLength < 5;
    assert.strictEqual(
      result.newEdges.length,
      isClick ? 0 : 1,
      `dragLength=${dragLength}: expected ${isClick ? 'no edge (click)' : 'one short edge (drag)'}`
    );
    assert.strictEqual(graph.vertices.size, isClick ? 1 : 2);
  }
});

test('9.7: a ~1000-unit edge and a ~3-unit edge crossing it are both split correctly in the same graph', () => {
  // docs/test-cases.md section 9.7 (mixed-scale drawing): confirms the fixed,
  // absolute (not scale-relative) snap/intersection tolerances behave
  // consistently when one edge in the drawing is ~300x longer than another.
  // An explicit small snap radius keeps the short edge's own two endpoints
  // (3 units apart) from snapping to EACH OTHER under the library's much
  // larger 5px default, which would turn this into a degenerate no-op instead
  // of the crossing this case is meant to exercise.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 1000, 0, 0.1); // the long edge
  const result = graph.addEdgeWithSplitting(500, -1.5, 500, 1.5, 0.1); // the short edge, crossing it at (500, 0)

  assert.strictEqual(graph.vertices.size, 5, '4 endpoints + 1 crossing vertex');
  assert.strictEqual(
    graph.edges.size,
    4,
    'both the long and short edge split in two by the crossing'
  );
  assert.strictEqual(result.removedEdges.length, 1, 'the long edge was split');

  const crossingVertex = graph.findVertexNear(500, 0, 0.5);
  assert.ok(crossingVertex, 'a vertex should exist exactly at the crossing point (500, 0)');
  assert.strictEqual(graph.neighbors(crossingVertex.id).length, 4);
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

// Segment-through-vertex, collinear overlap, and click-on-edge: all three
// used to leave a vertex sitting on an edge (or two edges overlapping)
// without the graph knowing they touch, so the face count depended on the
// order shapes were drawn in. Very common with a grid active, since grid
// lines make exact pass-throughs and overlaps the norm rather than a fluke.

function edgeCoords(graph) {
  return [...graph.edges.values()]
    .map((edge) => {
      const a = graph.vertices.get(edge.a);
      const b = graph.vertices.get(edge.b);
      const [p, q] = [a, b].sort((u, v) => u.x - v.x || u.y - v.y);
      return `${p.x},${p.y}-${q.x},${q.y}`;
    })
    .sort();
}

test('a new segment passing exactly through an existing vertex connects to it', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 10, 10, 10);
  graph.addEdgeWithSplitting(10, 10, 10, 0);
  const center = graph.findVertexNear(10, 10, 0);

  graph.addEdgeWithSplitting(0, 0, 20, 20);

  assert.strictEqual(graph.neighbors(center.id).length, 4);
  assert.deepStrictEqual(edgeCoords(graph), [
    '0,0-10,10',
    '0,10-10,10',
    '10,0-10,10',
    '10,10-20,20',
  ]);
});

test('a new segment passing exactly over an isolated vertex connects to it', () => {
  const graph = new Graph();
  const lone = graph.addVertex(10, 0);
  graph.addEdgeWithSplitting(0, 0, 20, 0);
  assert.strictEqual(graph.neighbors(lone.id).length, 2);
  assert.strictEqual(graph.edges.size, 2);
});

test('a segment partially overlapping an existing collinear edge reuses the shared stretch', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 20, 0);
  graph.addEdgeWithSplitting(10, 0, 30, 0);
  assert.deepStrictEqual(edgeCoords(graph), ['0,0-10,0', '10,0-20,0', '20,0-30,0']);
});

test('a segment drawn along the middle of a longer edge splits it without duplicating', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 40, 0);
  graph.addEdgeWithSplitting(10, 0, 20, 0);
  assert.deepStrictEqual(edgeCoords(graph), ['0,0-10,0', '10,0-20,0', '20,0-40,0']);
});

test('placeVertex on an edge interior splits the edge; a zero-length drag there does too', () => {
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 40, 0);
  const { vertex, action } = graph.placeVertex(10, 0);
  assert.strictEqual(graph.neighbors(vertex.id).length, 2);
  assert.strictEqual(action.removedEdges.length, 1);

  graph.addEdgeWithSplitting(30, 0, 30, 0);
  assert.deepStrictEqual(edgeCoords(graph), ['0,0-10,0', '10,0-30,0', '30,0-40,0']);
});

test('the same 2x2 grid drawn as four squares then long lines, or long lines only, gives the same cells', () => {
  const linesOnly = new Graph();
  for (const c of [0, 20, 40]) {
    linesOnly.addEdgeWithSplitting(0, c, 40, c);
    linesOnly.addEdgeWithSplitting(c, 0, c, 40);
  }

  const squaresThenLines = new Graph();
  for (const [x, y] of [
    [0, 0],
    [20, 0],
    [0, 20],
    [20, 20],
  ]) {
    squaresThenLines.addEdgeWithSplitting(x, y, x + 20, y);
    squaresThenLines.addEdgeWithSplitting(x + 20, y, x + 20, y + 20);
    squaresThenLines.addEdgeWithSplitting(x + 20, y + 20, x, y + 20);
    squaresThenLines.addEdgeWithSplitting(x, y + 20, x, y);
  }
  for (const c of [0, 20, 40]) {
    squaresThenLines.addEdgeWithSplitting(0, c, 40, c);
    squaresThenLines.addEdgeWithSplitting(c, 0, c, 40);
  }

  assert.deepStrictEqual(edgeCoords(squaresThenLines), edgeCoords(linesOnly));
  assert.deepStrictEqual(computeFaces(squaresThenLines).histogram, { 4: 4 });
  assert.deepStrictEqual(computeFaces(linesOnly).histogram, { 4: 4 });
});
