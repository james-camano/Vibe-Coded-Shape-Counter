import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../js/graph.js';
import { computeFaces } from '../js/faces.js';
import {
  addRegularPolygon,
  buildRegularPolygonGraph,
  buildGridGraph,
  buildConvexPolygonAllDiagonals,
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

test("a pendant edge pointing INWARD, into a shape's own interior angle, still leaves it a clean face", () => {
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
  assert.strictEqual(
    cells[0].boundary.length,
    6,
    'the raw traced boundary still has all 6 vertices, for rendering'
  );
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

test('a fan triangulation of a convex hexagon gives 4 triangles (n-2), no crash on the shared apex vertex', () => {
  // docs/test-cases.md section 3 (triangulated regions), the simple case: a
  // fan of diagonals from ONE vertex of a convex n-gon splits it into exactly
  // n-2 triangles, no crossings involved at all (every diagonal shares the
  // apex, so none of them cross each other). For n=6: 4 triangles.
  const graph = new Graph();
  const n = 6;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const angle = (2 * Math.PI * i) / n;
    pts.push(graph.addVertex(100 * Math.cos(angle), 100 * Math.sin(angle)));
  }
  for (let i = 0; i < n; i++) {
    graph.addEdgeRaw(pts[i].id, pts[(i + 1) % n].id); // the hexagon's own sides
  }
  for (let i = 2; i < n - 1; i++) {
    graph.addEdgeRaw(pts[0].id, pts[i].id); // fan diagonals from vertex 0
  }

  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 4 });
  assert.strictEqual(cells.length, 4);
});

test('a fully-triangulated convex n-gon (every diagonal drawn) matches the closed-form face count for n=4, 5, 10, and 12', () => {
  // docs/test-cases.md section 3's closed-form check: C(n,4) + C(n,2) - n + 1
  // total bounded faces once every diagonal of a convex n-gon (in GENERIC
  // position -- see buildConvexPolygonAllDiagonals's own comment on why exact
  // regularity undercounts this) is drawn and auto-split at every crossing.
  // Verified values straight from test-cases.md: n=4 -> 1+6-4+1=4 (also
  // test-cases.md section 7's "K4 in convex position" case -- the two
  // diagonals of a square splitting it into 4 triangles -- flagged by a
  // reviewing subagent as documented but never actually run through
  // computeFaces before this line), n=5 -> 5+10-5+1=11, n=10 ->
  // 210+45-10+1=246, n=12 -> 495+66-12+1=550.
  const closedForm = (n) => {
    const C = (a, b) => {
      if (b < 0 || b > a) return 0;
      let r = 1;
      for (let i = 0; i < b; i++) r = (r * (a - i)) / (i + 1);
      return Math.round(r);
    };
    return C(n, 4) + C(n, 2) - n + 1;
  };

  for (const [n, expectedTotal] of [
    [4, 4],
    [5, 11],
    [10, 246],
    [12, 550],
  ]) {
    assert.strictEqual(
      closedForm(n),
      expectedTotal,
      `sanity check on the formula itself for n=${n}`
    );
    const graph = buildConvexPolygonAllDiagonals(n);
    const { histogram } = computeFaces(graph);
    const total = Object.values(histogram).reduce((sum, count) => sum + count, 0);
    assert.strictEqual(total, expectedTotal, `n=${n}: total bounded faces`);
  }
});

test('pentagram-in-pentagon: a convex pentagon with all 5 diagonals drawn is 10 triangles plus 1 central pentagon', () => {
  // docs/test-cases.md section 7's "pentagram-in-pentagon" case. A convex
  // pentagon has exactly 5 diagonals (its only diagonals ARE the "long"
  // pentagram chords), so buildConvexPolygonAllDiagonals(5) IS this case --
  // shared with the section-3 closed-form test above (total 11), but this
  // test additionally hand-verifies the actual n=5 SHAPE breakdown, not just
  // the total: computed independently against BOTH a generic-position layout
  // and the classic exact-regular-pentagon layout (which, unlike even-n
  // regular polygons, has no concurrent diagonals to begin with), and both
  // agree on {3: 10, 5: 1} -- 10 triangles (5 star points plus 5 more between
  // the star points and the pentagon's own sides) surrounding 1 central
  // pentagon. As the caveat in test-cases.md section 7 stresses: this is the
  // actual post-split planar graph's face count, not a claim about the
  // (non-planar-as-drawn) abstract Petersen/pentagram graph.
  const graph = buildConvexPolygonAllDiagonals(5);
  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 10, 5: 1 });
  assert.strictEqual(cells.length, 11);
});

test('9.1: a sliver triangle (nearly-collinear vertices, tiny nonzero area) is still tallied as one clean triangle', () => {
  // docs/test-cases.md section 9.1. C sits only 0.5 units off the line
  // through A-B, which itself is 1000 units long -- an extremely small
  // interior angle at C, but a genuinely nonzero one. Must not spuriously
  // split, error, or misclassify the outer face.
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const B = graph.addVertex(1000, 0);
  const C = graph.addVertex(500, 0.5);
  graph.addEdgeRaw(A.id, B.id);
  graph.addEdgeRaw(B.id, C.id);
  graph.addEdgeRaw(C.id, A.id);

  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
  assert.strictEqual(cells.length, 1);
});

test('9.6: a wheel of many rim triangles always gives N clean triangles, evenly spaced or tightly clustered', () => {
  // docs/test-cases.md section 9.6. Directly stresses the rotation system's
  // angle-sort step at a single high-degree hub vertex (degree N): an
  // unstable sort near the epsilon boundary could misorder two close angles
  // and corrupt the face trace on both sides of the misordering. A clean
  // N-spoke wheel must always give exactly N triangles regardless of how the
  // rim points are spaced angularly.
  const buildWheel = (rimAngleDegrees) => {
    const graph = new Graph();
    const center = graph.addVertex(0, 0);
    const rimPoints = rimAngleDegrees
      .map((deg) => (deg * Math.PI) / 180)
      .sort((a, b) => a - b)
      .map((angle) => graph.addVertex(1000 * Math.cos(angle), 1000 * Math.sin(angle)));
    for (let i = 0; i < rimPoints.length; i++) {
      graph.addEdgeRaw(center.id, rimPoints[i].id);
      graph.addEdgeRaw(rimPoints[i].id, rimPoints[(i + 1) % rimPoints.length].id);
    }
    return graph;
  };

  // 24 rim points, evenly spaced 15 degrees apart.
  const evenlySpacedDegrees = Array.from({ length: 24 }, (_, i) => i * 15);
  assert.deepStrictEqual(computeFaces(buildWheel(evenlySpacedDegrees)).histogram, { 3: 24 });

  // Harsher variant: same 24 points, but 5 of them crammed into a 2-degree
  // arc (0, 0.4, 0.8, 1.2, 1.6 degrees apart) while the rest fan out over the
  // remaining ~358 degrees -- forces the angle-sort to correctly order
  // several near-identical angles right next to each other.
  const clusteredDegrees = [
    40,
    40.4,
    40.8,
    41.2,
    41.6, // the tight cluster
    ...Array.from({ length: 19 }, (_, i) => 60 + i * (300 / 19)), // the rest, spread out
  ];
  assert.strictEqual(clusteredDegrees.length, 24);
  assert.deepStrictEqual(computeFaces(buildWheel(clusteredDegrees)).histogram, { 3: 24 });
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
