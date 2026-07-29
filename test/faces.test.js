import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../js/graph.js';
import { computeFaces } from '../js/faces.js';
import {
  addRegularPolygon,
  buildRegularPolygonGraph,
  buildGridGraph,
  countConnectedComponents,
} from './helpers.js';

test('a single triangle is tallied as one 3-gon (sign convention reference case)', () => {
  // This is the exact case hand-verified in algorithms.md section 1 to fix
  // the sign convention: positive signed area = bounded face.
  const { graph } = buildRegularPolygonGraph(3);
  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
  assert.strictEqual(cells.length, 1);
});

test('single n-gons for n = 4..8 are each tallied correctly', () => {
  for (const n of [4, 5, 6, 7, 8]) {
    const { graph } = buildRegularPolygonGraph(n);
    const { histogram } = computeFaces(graph);
    assert.deepStrictEqual(histogram, { [n]: 1 }, `n=${n}`);
  }
});

test('a 2x2 grid of unit squares is tallied as four quadrilaterals', () => {
  const { graph } = buildGridGraph(2, 2);
  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 4 });
  assert.strictEqual(cells.length, 4);
});

test('a pendant edge pointing OUTWARD from a shape does not affect its face', () => {
  const { graph, vertices } = buildRegularPolygonGraph(3);
  const leaf = graph.addVertex(100, 100); // far outside the triangle
  graph.addEdgeRaw(vertices[0].id, leaf.id);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
});

test('a pendant edge pointing INWARD, into a shape\'s own interior angle, still leaves it a clean face', () => {
  // Regression test: this is the exact case that exposed a real bug. A
  // pendant that geometrically sits inside a shape's own interior angle (not
  // just dangling off to the side) makes the raw traced boundary revisit its
  // attachment vertex, which used to zero out the shape's tally entirely
  // until faces.js started stripping bridge detours before checking for
  // pinches. See algorithms.md section 1 for the full worked example.
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(4, 0);
  const c = graph.addVertex(4, 4);
  const d = graph.addVertex(0, 4);
  graph.addEdgeRaw(a.id, b.id);
  graph.addEdgeRaw(b.id, c.id);
  graph.addEdgeRaw(c.id, d.id);
  graph.addEdgeRaw(d.id, a.id);

  const pendant = graph.addVertex(2, 2); // dead center: inside the square's interior angle at `a`
  graph.addEdgeRaw(a.id, pendant.id);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('an isolated vertex has no effect on face detection', () => {
  const { graph } = buildRegularPolygonGraph(4);
  graph.addVertex(500, 500);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('a tree (no cycles) has zero bounded faces', () => {
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(10, 0);
  const c = graph.addVertex(20, 0);
  graph.addEdgeRaw(a.id, b.id);
  graph.addEdgeRaw(b.id, c.id);

  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, {});
  assert.strictEqual(cells.length, 0);
});

test('a concave (L-shaped) hexagon is tallied as a single 6-gon', () => {
  const graph = new Graph();
  // A 2x2 square with the top-right 1x1 corner notched out.
  const points = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
  ];
  const verts = points.map(([x, y]) => graph.addVertex(x, y));
  for (let i = 0; i < verts.length; i++) {
    graph.addEdgeRaw(verts[i].id, verts[(i + 1) % verts.length].id);
  }

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 6: 1 });
});

test('two disconnected, non-nested triangles are both counted', () => {
  const graph = new Graph();
  addRegularPolygon(graph, 3, 0, 0, 5);
  addRegularPolygon(graph, 3, 100, 100, 5);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 2 });
});

test('a square nested inside a larger, disconnected square is not double-counted (hole/annulus case)', () => {
  const graph = new Graph();
  addRegularPolygon(graph, 4, 0, 0, 100); // big square, no shared vertex with the small one
  addRegularPolygon(graph, 4, 0, 0, 10); // small square, fully inside the big one

  const { histogram, cells } = computeFaces(graph);
  // Only the inner square is a legitimate simple cell. The "outer square"
  // cycle, traced by itself, looks like a clean quadrilateral but actually
  // encloses the small square -- the true region there is a hole-containing
  // annulus and must be excluded. See algorithms.md section 1.
  assert.deepStrictEqual(histogram, { 4: 1 });
  assert.strictEqual(cells.length, 1);
});

test('BUG FIX regression: a rectangle with a collinear midpoint on two opposite sides is a quadrilateral, not a hexagon', () => {
  // Crisp, minimal regression test for the exact reported bug: two
  // rectangles, each drawn with an extra (grid-snapped) point at the
  // midpoint of its top and bottom edge, were tallied as hexagons because
  // computeFaces counted raw boundary vertices (6) instead of genuine
  // corners (4). Both midpoints are flat 180-degree pass-through points.
  const graph = new Graph();
  const TL = graph.addVertex(0, 0);
  const TM = graph.addVertex(40, 0);
  const TR = graph.addVertex(80, 0);
  const BR = graph.addVertex(80, 40);
  const BM = graph.addVertex(40, 40);
  const BL = graph.addVertex(0, 40);
  graph.addEdgeRaw(TL.id, TM.id);
  graph.addEdgeRaw(TM.id, TR.id);
  graph.addEdgeRaw(TR.id, BR.id);
  graph.addEdgeRaw(BR.id, BM.id);
  graph.addEdgeRaw(BM.id, BL.id);
  graph.addEdgeRaw(BL.id, TL.id);

  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
  assert.strictEqual(cells[0].sides, 4);
  assert.strictEqual(cells[0].boundary.length, 6, 'the raw traced boundary still has all 6 vertices, for rendering');
});

test('two side-by-side rectangles, each split by a midpoint on top and bottom, are both tallied as quads', () => {
  // The exact two-shape scenario from the bug report: two disconnected
  // rectangles, each individually shaped like the single-cell case above.
  const graph = new Graph();
  const buildSplitRectangle = (x0, y0, x1, y1) => {
    const TL = graph.addVertex(x0, y0);
    const TM = graph.addVertex((x0 + x1) / 2, y0);
    const TR = graph.addVertex(x1, y0);
    const BR = graph.addVertex(x1, y1);
    const BM = graph.addVertex((x0 + x1) / 2, y1);
    const BL = graph.addVertex(x0, y1);
    graph.addEdgeRaw(TL.id, TM.id);
    graph.addEdgeRaw(TM.id, TR.id);
    graph.addEdgeRaw(TR.id, BR.id);
    graph.addEdgeRaw(BR.id, BM.id);
    graph.addEdgeRaw(BM.id, BL.id);
    graph.addEdgeRaw(BL.id, TL.id);
  };
  buildSplitRectangle(0, 0, 80, 40);
  buildSplitRectangle(0, 100, 80, 140);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 2 });
});

test('a run of collinear points on one side of a triangle still collapses to a triangle', () => {
  // Multiple (3, not just 1) extra points along a single straight side --
  // confirms the per-cell fix isn't limited to stripping one collinear point
  // and stopping.
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const P1 = graph.addVertex(2, 0);
  const P2 = graph.addVertex(4, 0);
  const P3 = graph.addVertex(6, 0);
  const B = graph.addVertex(8, 0);
  const C = graph.addVertex(4, 8);
  graph.addEdgeRaw(A.id, P1.id);
  graph.addEdgeRaw(P1.id, P2.id);
  graph.addEdgeRaw(P2.id, P3.id);
  graph.addEdgeRaw(P3.id, B.id);
  graph.addEdgeRaw(B.id, C.id);
  graph.addEdgeRaw(C.id, A.id);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
});

test('three collinear points placed via chained draw-mode clicks (addEdgeWithSplitting) collapse to a triangle, not a pentagon', () => {
  // The literal draw-mode reproduction of the original bug report: a user
  // pen-tool-chains three clicks in a straight line (no crossing or
  // T-junction involved at all -- this is just how sketch.js calls
  // addEdgeWithSplitting for each successive chain link), then closes the
  // shape. Confirms the fix holds through the actual draw-mode entry point,
  // not just via addEdgeRaw-built test graphs.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 4, 0); // A -> P1 (chain link 1)
  graph.addEdgeWithSplitting(4, 0, 8, 0); // P1 -> P2 (chain link 2, collinear with the first)
  graph.addEdgeWithSplitting(8, 0, 4, 8); // P2 -> B (turns to close the triangle)
  graph.addEdgeWithSplitting(4, 8, 0, 0); // B -> A (closes it)

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
});

test('a draw-mode vertex-edge T-junction from a pendant spur leaves the shape it splits a clean quadrilateral', () => {
  // Draw a square through the real draw-mode entry point, then draw a
  // SEPARATE edge (not chained) whose far endpoint lands exactly on the
  // square's top edge interior -- a genuine T-junction ("vertex-edge
  // intersection"), splitting that edge into two collinear halves. The spur
  // itself is a dead-end (degree-1) edge from the graph's perspective, so
  // stripBridgeDetours removes it from the square's traced boundary, but the
  // T-junction vertex itself remains as a flat pass-through on the top edge
  // -- exactly the shape of the original bug, reached via a real T-junction
  // split instead of a hand-placed collinear vertex.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 10, 0); // top
  graph.addEdgeWithSplitting(10, 0, 10, 10); // right
  graph.addEdgeWithSplitting(10, 10, 0, 10); // bottom
  graph.addEdgeWithSplitting(0, 10, 0, 0); // left

  graph.addEdgeWithSplitting(5, -10, 5, 0); // pendant spur landing on the top edge's midpoint

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('BUG FIX regression: a draw-mode T-junction within tolerance but not exactly on the line does not spuriously add a side', () => {
  // End-to-end version of the graph.test.js snapping regression, through
  // computeFaces: a T-junction endpoint 5e-7 units off the crossed edge's
  // line (well inside graph.js's own T-junction tolerance) used to leave a
  // tiny-but-real kink that geometry.js's tighter collinearity check would
  // NOT collapse -- reporting {5:1} instead of {4:1}. Confirmed via
  // addEdgeWithSplitting, not by hand-injecting coordinates.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 1000, 0);
  graph.addEdgeWithSplitting(1000, 0, 1000, 100);
  graph.addEdgeWithSplitting(1000, 100, 0, 100);
  graph.addEdgeWithSplitting(0, 100, 0, 0);
  graph.addEdgeWithSplitting(500, 5e-7, 500, 50);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('a collinear midpoint on a non-axis-aligned side of a single cell still collapses', () => {
  // Confirms the per-cell fix isn't accidentally axis-aligned-only, mirroring
  // combos.test.js's equivalent check for merged regions.
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const B = graph.addVertex(4, 0);
  const C = graph.addVertex(2, 4);
  const M = graph.addVertex(3, 2); // exact midpoint of B-C
  graph.addEdgeRaw(A.id, B.id);
  graph.addEdgeRaw(B.id, M.id);
  graph.addEdgeRaw(M.id, C.id);
  graph.addEdgeRaw(C.id, A.id);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
});

test("Euler's formula holds across a variety of graphs", () => {
  const graphs = [buildGridGraph(3, 3).graph, buildRegularPolygonGraph(6).graph];

  for (const graph of graphs) {
    const { cells } = computeFaces(graph);
    const components = countConnectedComponents(graph);
    const V = graph.vertices.size;
    const E = graph.edges.size;
    const F = cells.length + 1; // +1 for the single unbounded outer face
    assert.strictEqual(V - E + F, 1 + components);
  }
});
