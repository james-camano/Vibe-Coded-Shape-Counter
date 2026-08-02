// test/edit-mode.test.js
//
// Edit Mode's entry point is `Graph.moveVertex()` (js/graph.js): move a
// vertex, or -- if the target lands within snapRadius of a DIFFERENT
// existing vertex -- merge it into that vertex instead, re-threading every
// incident edge through the existing `addEdgeWithSplitting()` so a move that
// introduces a new crossing or T-junction splits exactly like fresh drawing.
// These tests are deliberately independent of any ad-hoc smoke testing done
// while building the feature: each scenario below was designed by reading
// moveVertex/_restoreVertex/findVertexNear/undoAction directly and picking
// geometry that isolates one behavior at a time (self-loop drop vs. duplicate
// drop, isolated-vertex T-junctions, crossing-splits nested inside a merge's
// reconnection, etc.), the way a skeptical reviewer would.
//
// Coordinates were chosen, and every scenario hand-traced, against the
// ACTUAL default snap radius (5) so that unrelated vertices in a test's setup
// never accidentally fall within snapping distance of a target position --
// several tests use an explicit small snapRadius (mirroring the convention
// already used in graph.test.js/history.test.js) specifically to avoid that
// trap at small test-scale coordinates.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph, undoAction } from '../js/graph.js';
import { computeFaces } from '../js/faces.js';
import { buildFaceAdjacency, enumerateAndTally } from '../js/combos.js';
import { edgeSignatures } from './helpers.js';

test('a plain move updates the vertex position and leaves face topology intact', () => {
  // A square, with one corner dragged outward while staying convex: the face
  // histogram should read {4: 1} both before and after, but the moved
  // corner's coordinates must reflect the new position.
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const B = graph.addVertex(10, 0);
  const C = graph.addVertex(10, 10);
  const D = graph.addVertex(0, 10);
  graph.addEdgeRaw(A.id, B.id);
  graph.addEdgeRaw(B.id, C.id);
  graph.addEdgeRaw(C.id, D.id);
  graph.addEdgeRaw(D.id, A.id);

  assert.deepStrictEqual(computeFaces(graph).histogram, { 4: 1 }, 'square before the move');

  const result = graph.moveVertex(C.id, 12, 12, 5);

  assert.strictEqual(graph.vertices.get(C.id).x, 12);
  assert.strictEqual(graph.vertices.get(C.id).y, 12);
  assert.deepStrictEqual(
    computeFaces(graph).histogram,
    { 4: 1 },
    'still a single quadrilateral after the move'
  );
  assert.deepStrictEqual(result.movedVertices, [{ id: C.id, fromX: 10, fromY: 10 }]);
  assert.strictEqual(result.removedVertices.length, 0);
});

test('a plain move that introduces a new crossing splits both edges at the intersection', () => {
  // A horizontal edge C-D sits at y=10. A separate vertical-ish edge A-N
  // starts entirely below it (no crossing). Dragging A up above the line
  // makes A-N's new geometry cross C-D at (5, 10).
  const graph = new Graph();
  const C = graph.addVertex(0, 10);
  const D = graph.addVertex(10, 10);
  graph.addEdgeRaw(C.id, D.id);
  const A = graph.addVertex(5, 0);
  const N = graph.addVertex(5, -10);
  graph.addEdgeRaw(A.id, N.id);

  assert.strictEqual(graph.vertices.size, 4);
  assert.strictEqual(graph.edges.size, 2);

  const result = graph.moveVertex(A.id, 5, 20, 5);

  // 4 original vertices + 1 crossing vertex; each of the two original edges
  // (C-D and A-N) is split into 2 by the crossing = 4 edges total.
  assert.strictEqual(graph.vertices.size, 5);
  assert.strictEqual(graph.edges.size, 4);
  assert.strictEqual(result.newVertices.length, 1);
  assert.strictEqual(
    result.removedEdges.length,
    2,
    'the original A-N and the original C-D both got removed'
  );

  const crossingVertex = graph.findVertexNear(5, 10, 0.5);
  assert.ok(crossingVertex, 'a vertex should exist at the crossing point (5, 10)');
  assert.strictEqual(graph.neighbors(crossingVertex.id).length, 4, 'connects to C, D, A, and N');
});

test('dragging an isolated vertex to create an edit-mode T-junction leaves the split shape a clean quadrilateral', () => {
  // Edit-mode counterpart to the draw-mode pendant-spur test in
  // faces.test.js: a vertex that starts elsewhere on the canvas is dragged
  // (moveVertex) onto a square's top edge interior. This is the "vertex
  // dragged onto another edge's interior" T-junction case moveVertex's own
  // header comment describes -- the isolated vertex has zero incident edges
  // going in, so nothing it's attached to survives to matter, but the
  // T-junction split it triggers on arrival must still leave the square a
  // clean 4-gon, not a 5-gon with a spurious extra side at the drop point.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 10, 0); // top
  graph.addEdgeWithSplitting(10, 0, 10, 10); // right
  graph.addEdgeWithSplitting(10, 10, 0, 10); // bottom
  graph.addEdgeWithSplitting(0, 10, 0, 0); // left
  const dropped = graph.addVertex(100, 100); // isolated, far from the square

  graph.moveVertex(dropped.id, 5, 0, 0.1); // drag onto the top edge's midpoint

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('BUG FIX regression: an edit-mode T-junction within tolerance but not exactly on the line does not spuriously add a side', () => {
  // Edit-mode counterpart to the same regression in faces.test.js: dragging
  // a vertex to within graph.js's T-junction tolerance (1e-6) of an existing
  // edge's line, but not exactly onto it, used to leave a tiny-but-real kink
  // that geometry.js's tighter collinearity check (1e-9) would NOT collapse.
  const graph = new Graph();
  graph.addEdgeWithSplitting(0, 0, 1000, 0);
  graph.addEdgeWithSplitting(1000, 0, 1000, 100);
  graph.addEdgeWithSplitting(1000, 100, 0, 100);
  graph.addEdgeWithSplitting(0, 100, 0, 0);
  const pendant = graph.addVertex(500, 50);
  const anchor = graph.addVertex(500, 40);
  graph.addEdgeRaw(pendant.id, anchor.id);

  graph.moveVertex(pendant.id, 500, 5e-7, 5); // drag onto the base edge's interior, 5e-7 off its line

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('a plain move that creates a T-junction (moved vertex has an existing neighbor) splits the crossed edge', () => {
  const graph = new Graph();
  const C = graph.addVertex(0, 0);
  const D = graph.addVertex(10, 0);
  graph.addEdgeRaw(C.id, D.id);
  const V = graph.addVertex(5, 20);
  const W = graph.addVertex(5, 30);
  graph.addEdgeRaw(V.id, W.id);

  // Explicit small snap radius: (5,0) is exactly 5 units from both C and D,
  // which would otherwise tie against the library's default 5px radius.
  graph.moveVertex(V.id, 5, 0, 0.1);

  assert.strictEqual(
    graph.vertices.size,
    4,
    '(0,0),(10,0),(5,0),(5,30) -- no new vertex needed, V itself is the junction'
  );
  assert.strictEqual(graph.edges.size, 3, 'base edge split into 2, plus the still-intact V-W edge');
  assert.deepStrictEqual(new Set(graph.neighbors(V.id)), new Set([C.id, D.id, W.id]));
});

test('a plain move onto an edge interior creates a T-junction even when the moved vertex has ZERO incident edges', () => {
  // This is the specific edge case flagged during design review: an isolated
  // vertex dragged onto another edge's interior. moveVertex's
  // neighbor-reconnection loop never runs (there are no neighbors to
  // iterate), so the T-junction check at the vertex's own new position must
  // not depend on that loop running at all.
  const graph = new Graph();
  const C = graph.addVertex(0, 0);
  const D = graph.addVertex(10, 0);
  graph.addEdgeRaw(C.id, D.id);
  const V = graph.addVertex(100, 100); // isolated: no edges at all

  assert.strictEqual(
    graph.neighbors(V.id).length,
    0,
    'sanity check: V really is isolated before the move'
  );

  const result = graph.moveVertex(V.id, 5, 0, 0.1);

  assert.strictEqual(graph.vertices.size, 3, 'no new vertex needed: V itself becomes the junction');
  assert.strictEqual(graph.edges.size, 2, 'the base edge split into C-V and V-D');
  assert.deepStrictEqual(new Set(graph.neighbors(V.id)), new Set([C.id, D.id]));
  assert.strictEqual(result.newVertices.length, 0);
  assert.strictEqual(
    result.removedEdges.length,
    1,
    'the original C-D edge was removed by the split'
  );
});

test('merging a vertex onto an existing different vertex absorbs it and re-points its edges', () => {
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const N1 = graph.addVertex(-10, 0);
  graph.addEdgeRaw(A.id, N1.id);
  const T = graph.addVertex(20, 0);
  const N2 = graph.addVertex(30, 0);
  graph.addEdgeRaw(T.id, N2.id);

  assert.strictEqual(graph.vertices.size, 4);

  const result = graph.moveVertex(A.id, 19, 1, 5); // within 5 of T, not of anything else

  assert.strictEqual(graph.vertices.has(A.id), false, 'A was absorbed');
  assert.strictEqual(graph.vertices.size, 3);
  assert.ok(
    graph.hasEdgeBetween(T.id, N1.id),
    "A's former neighbor now connects to the merge target"
  );
  assert.ok(graph.hasEdgeBetween(T.id, N2.id), "the target's own pre-existing edge is untouched");
  assert.strictEqual(result.survivor.id, T.id);
  assert.deepStrictEqual(result.removedVertices, [{ id: A.id, x: 0, y: 0 }]);
});

test("merging onto one of the vertex's own neighbors drops that edge as a self-loop, but transfers the rest", () => {
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const B = graph.addVertex(10, 0); // merge target AND A's existing neighbor
  const E = graph.addVertex(0, -10); // unrelated neighbor
  graph.addEdgeRaw(A.id, B.id);
  graph.addEdgeRaw(A.id, E.id);

  graph.moveVertex(A.id, 9, 1, 5); // drag A onto B

  assert.strictEqual(graph.vertices.size, 2, 'A absorbed into B');
  assert.strictEqual(
    graph.edges.size,
    1,
    'only B-E survives -- A-B was never recreated as a self-loop'
  );
  assert.ok(graph.hasEdgeBetween(B.id, E.id), "A's OTHER edge correctly transferred to B");
  assert.strictEqual(graph.hasEdgeBetween(B.id, B.id), false);
});

test('merging where a reconnected edge would duplicate an existing one drops it, leaving exactly one edge', () => {
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const T = graph.addVertex(20, 0); // merge target
  const C = graph.addVertex(10, 10); // common neighbor: A-C AND T-C already exist
  const D = graph.addVertex(0, -10); // unrelated: only A-D exists
  graph.addEdgeRaw(A.id, C.id);
  graph.addEdgeRaw(T.id, C.id);
  graph.addEdgeRaw(A.id, D.id);

  graph.moveVertex(A.id, 19, 1, 5); // drag A onto T

  assert.strictEqual(graph.vertices.size, 3, 'A absorbed into T');
  assert.strictEqual(
    graph.edges.size,
    2,
    'T-C (untouched original) and T-D (newly reconnected) -- not two T-C edges'
  );
  assert.ok(graph.hasEdgeBetween(T.id, C.id));
  assert.ok(graph.hasEdgeBetween(T.id, D.id));

  const tcEdges = [...graph.edges.values()].filter(
    (e) => (e.a === T.id && e.b === C.id) || (e.a === C.id && e.b === T.id)
  );
  assert.strictEqual(tcEdges.length, 1, 'exactly one T-C edge, not a duplicate');
});

test('merging can simultaneously drop a self-loop edge, drop a duplicate edge, and transfer a normal edge', () => {
  // A single merge that exercises all three reconnection outcomes at once:
  // A-T would self-loop (T is the target itself), A-C would duplicate
  // (T-C already exists), and A-D transfers normally.
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const T = graph.addVertex(20, 0);
  const C = graph.addVertex(10, 10);
  const D = graph.addVertex(0, -10);
  graph.addEdgeRaw(A.id, T.id); // self-loop trigger
  graph.addEdgeRaw(A.id, C.id);
  graph.addEdgeRaw(T.id, C.id); // pre-existing -- makes A-C a duplicate trigger
  graph.addEdgeRaw(A.id, D.id); // normal transfer

  graph.moveVertex(A.id, 19, 1, 5);

  assert.strictEqual(graph.vertices.size, 3);
  assert.strictEqual(
    graph.edges.size,
    2,
    'only T-C (original) and T-D (transferred) should remain'
  );
  assert.ok(graph.hasEdgeBetween(T.id, C.id));
  assert.ok(graph.hasEdgeBetween(T.id, D.id));
  assert.strictEqual(graph.hasEdgeBetween(T.id, T.id), false);
});

test('merging an isolated vertex (zero incident edges) onto an existing vertex makes it vanish, leaving the target untouched', () => {
  const graph = new Graph();
  const T = graph.addVertex(20, 0);
  const N = graph.addVertex(30, 0);
  const originalEdge = graph.addEdgeRaw(T.id, N.id);
  const A = graph.addVertex(0, 0); // isolated

  const result = graph.moveVertex(A.id, 19, 1, 5);

  assert.strictEqual(graph.vertices.has(A.id), false);
  assert.strictEqual(graph.vertices.size, 2);
  assert.strictEqual(graph.edges.size, 1);
  assert.strictEqual(result.newEdges.length, 0, 'nothing needed reconnecting');
  assert.strictEqual(result.removedEdges.length, 0, 'A had no edges to remove in the first place');
  assert.strictEqual(
    [...graph.edges.values()][0].id,
    originalEdge.id,
    'T-N is the SAME edge object, never touched'
  );
});

test('a no-op move (target equals current position) leaves the graph untouched and returns the fully-empty shape', () => {
  const graph = new Graph();
  const A = graph.addVertex(5, 5);
  const B = graph.addVertex(15, 5);
  const edge = graph.addEdgeRaw(A.id, B.id);

  const result = graph.moveVertex(A.id, 5, 5, 5);

  assert.deepStrictEqual(result, {
    newVertices: [],
    newEdges: [],
    removedEdges: [],
    movedVertices: [],
    removedVertices: [],
  });
  assert.strictEqual(graph.vertices.size, 2);
  assert.strictEqual(graph.edges.size, 1);
  assert.strictEqual(graph.vertices.get(A.id).x, 5);
  assert.strictEqual(graph.vertices.get(A.id).y, 5);
  assert.strictEqual([...graph.edges.values()][0].id, edge.id);
});

test("findVertexNear's excludeId parameter excludes that vertex, changing which vertex is found", () => {
  const graph = new Graph();
  const V = graph.addVertex(10, 10);
  const B = graph.addVertex(12, 10); // 2 units from V, still within a radius-5 search

  // Without exclusion, V is trivially its own closest match (distance 0) --
  // this is exactly the "snaps to itself" trap moveVertex's target vertex
  // would fall into mid-drag without excludeId.
  assert.strictEqual(graph.findVertexNear(10, 10, 5).id, V.id);

  // With V excluded, the search has to look past it and find B instead.
  assert.strictEqual(graph.findVertexNear(10, 10, 5, V.id).id, B.id);

  // And with a radius too small to reach B once V is excluded, nothing
  // qualifies at all -- confirms this isn't just "returns the second-closest
  // vertex" by coincidence, exclusion genuinely removes V from consideration.
  assert.strictEqual(graph.findVertexNear(10, 10, 1, V.id), null);
});

test('undoing a plain move restores the exact original position and connectivity, including reversing a crossing split', () => {
  const graph = new Graph();
  const C = graph.addVertex(0, 10);
  const D = graph.addVertex(10, 10);
  graph.addEdgeRaw(C.id, D.id);
  const A = graph.addVertex(5, 0);
  const N = graph.addVertex(5, -10);
  graph.addEdgeRaw(A.id, N.id);

  const verticesBefore = new Set(graph.vertices.keys());
  const edgesBefore = edgeSignatures(graph);

  const action = graph.moveVertex(A.id, 5, 20, 5); // triggers a crossing split, per the earlier test
  assert.strictEqual(
    graph.vertices.size,
    5,
    'sanity check: the move really did add a crossing vertex'
  );

  undoAction(graph, action);

  assert.deepStrictEqual(
    new Set(graph.vertices.keys()),
    verticesBefore,
    'vertex set restored exactly, crossing vertex gone'
  );
  assert.deepStrictEqual(edgeSignatures(graph), edgesBefore, 'connectivity restored exactly');
  assert.strictEqual(graph.vertices.get(A.id).x, 5, "A's position reverted");
  assert.strictEqual(graph.vertices.get(A.id).y, 0);
});

test('undoing a merge restores the deleted vertex as a fresh object and tears down crossing-split side effects', () => {
  // T is the merge target, with an unrelated pre-existing edge T-N. A (to be
  // merged away) has a neighbor D. An unrelated edge P-Q sits where the
  // reconnected T-D edge will cross it, so this merge's OWN reconnection
  // step triggers a crossing split -- exactly the kind of side effect that's
  // easy to leave torn down incorrectly.
  const graph = new Graph();
  const T = graph.addVertex(20, 0);
  const N = graph.addVertex(30, 0);
  graph.addEdgeRaw(T.id, N.id);
  const A = graph.addVertex(0, 0);
  const D = graph.addVertex(0, -10);
  graph.addEdgeRaw(A.id, D.id);
  const P = graph.addVertex(10, -2);
  const Q = graph.addVertex(10, -8);
  graph.addEdgeRaw(P.id, Q.id);

  const verticesBefore = new Set(graph.vertices.keys());
  const edgesBefore = edgeSignatures(graph);
  const originalARef = graph.vertices.get(A.id);

  const action = graph.moveVertex(A.id, 20, 0, 5); // exactly onto T -- forces the merge branch

  // Confirm the test is actually exercising a crossing during the merge's
  // own reconnection, not silently passing on a coincidentally clean layout.
  assert.strictEqual(
    action.newVertices.length,
    1,
    'the T-D reconnection crossed P-Q and created a split vertex'
  );
  assert.strictEqual(
    graph.vertices.size,
    6,
    'A removed, one crossing vertex added -- net unchanged count'
  );
  assert.strictEqual(
    graph.edges.size,
    5,
    'T-N untouched, plus T-X, X-D, P-X, X-Q from the crossing split'
  );

  undoAction(graph, action);

  assert.deepStrictEqual(
    new Set(graph.vertices.keys()),
    verticesBefore,
    'vertex set restored exactly, including A back and the crossing vertex gone'
  );
  assert.deepStrictEqual(
    edgeSignatures(graph),
    edgesBefore,
    'P-Q restored as ONE edge, not left as two split halves'
  );

  const restoredA = graph.vertices.get(A.id);
  assert.ok(restoredA, 'A exists again');
  assert.notStrictEqual(
    restoredA,
    originalARef,
    '_restoreVertex creates a NEW object, not the original reference'
  );
  assert.deepStrictEqual(
    restoredA,
    { id: A.id, x: 0, y: 0 },
    'restored at the right id and original position'
  );
  assert.ok(graph.hasEdgeBetween(A.id, D.id), "A's original edge restored");
  assert.strictEqual(
    graph.hasEdgeBetween(T.id, D.id),
    false,
    "the merge's reconnected T-D edge was torn down, not left behind"
  );
});

test('end-to-end: a moveVertex merge that splits two squares into a bowtie of two triangles tallies correctly through computeFaces/combos', () => {
  // Two unit-ish squares sharing edge B-C: ABCD on the left, BEFC on the
  // right (B and C are the shared vertical edge). Before any edit, this is
  // the standard 2-square grid: two 4-gons.
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const B = graph.addVertex(10, 0);
  const C = graph.addVertex(10, 10);
  const D = graph.addVertex(0, 10);
  graph.addEdgeRaw(A.id, B.id);
  graph.addEdgeRaw(B.id, C.id);
  graph.addEdgeRaw(C.id, D.id);
  graph.addEdgeRaw(D.id, A.id);
  const E = graph.addVertex(20, 0);
  const F = graph.addVertex(20, 10);
  graph.addEdgeRaw(B.id, E.id);
  graph.addEdgeRaw(E.id, F.id);
  graph.addEdgeRaw(F.id, C.id);

  assert.deepStrictEqual(
    computeFaces(graph).histogram,
    { 4: 2 },
    'two unit squares before the edit'
  );

  // Drag B directly onto C (B is C's own neighbor via the shared edge, so
  // that edge is dropped as a self-loop). B's other two neighbors (A and E)
  // reconnect to C as brand-new diagonals -- A and C are opposite corners of
  // the left square, E and C are opposite corners of the right square -- so
  // each square collapses from a quadrilateral into a triangle, and the two
  // triangles now touch at C alone (a single shared vertex, not a shared
  // edge): a bowtie.
  const result = graph.moveVertex(B.id, C.x, C.y, 5);
  assert.strictEqual(result.survivor.id, C.id);
  assert.strictEqual(graph.vertices.size, 5, 'A, C, D, E, F -- B absorbed');
  assert.strictEqual(
    graph.edges.size,
    6,
    'two triangles worth of edges: D-A/A-C/C-D and C-E/E-F/F-C'
  );

  // This is the exact recompute the live UI runs on every drag release: feed
  // the post-move graph straight through computeFaces, then combos.
  const { cells, histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 2 }, 'two triangles, verified by hand: A-D-C and C-E-F');
  assert.strictEqual(cells.length, 2);

  const adjacency = buildFaceAdjacency(cells);
  assert.deepStrictEqual(
    adjacency,
    [[], []],
    'the triangles share only a vertex, not an edge, so they are not face-adjacent'
  );

  const tally = enumerateAndTally(cells, adjacency, 1000);
  assert.deepStrictEqual(
    tally.histogram,
    {},
    'no valid combos: nothing is face-adjacent to merge with'
  );
  assert.strictEqual(tally.subsetsConsidered, 0);
});

test('moving a high-degree (4-way) vertex re-threads every incident edge with no spurious splits', () => {
  const graph = new Graph();
  const center = graph.addVertex(10, 10);
  const n = graph.addVertex(10, 0);
  const s = graph.addVertex(10, 20);
  const e = graph.addVertex(20, 10);
  const w = graph.addVertex(0, 10);
  graph.addEdgeRaw(center.id, n.id);
  graph.addEdgeRaw(center.id, s.id);
  graph.addEdgeRaw(center.id, e.id);
  graph.addEdgeRaw(center.id, w.id);

  const result = graph.moveVertex(center.id, 12, 8, 5); // a small nudge, off-axis

  assert.strictEqual(graph.vertices.size, 5, 'no new vertices -- just a reposition');
  assert.strictEqual(graph.edges.size, 4, 'no edges gained or lost');
  assert.strictEqual(result.newVertices.length, 0);
  assert.strictEqual(
    result.removedEdges.length,
    4,
    'all 4 original spokes came down to be re-threaded'
  );
  assert.strictEqual(result.newEdges.length, 4, 'and all 4 were rebuilt from the new position');
  assert.deepStrictEqual(new Set(graph.neighbors(center.id)), new Set([n.id, s.id, e.id, w.id]));
  assert.strictEqual(graph.vertices.get(center.id).x, 12);
  assert.strictEqual(graph.vertices.get(center.id).y, 8);
});

test('BUG FIX regression: undoing a move where two re-threaded spokes cross the SAME pre-existing edge does not crash, and restores the original graph', () => {
  // A square (TL-TR-BR-BL) plus both diagonals: the diagonals cross at their
  // own midpoint, creating a degree-4 crossing vertex -- K4 drawn as a
  // square-with-diagonals. Dragging that center vertex straight up, past the
  // TL-TR edge, re-threads its 4 spokes one neighbor at a time (moveVertex's
  // own loop). The TL and TR spokes land directly (no crossing). The BL and
  // BR spokes both have to cross the TL-TR edge to reach their targets --
  // the FIRST of those two splits TL-TR into two pieces, and the SECOND
  // spoke's own crossing lands on one of those brand-new pieces, splitting
  // an edge that was itself created moments earlier in this SAME move. That
  // transient edge used to leak into `removedEdges` (see js/graph.js's
  // cancelTransientEdges), and undoAction would crash trying to restore it
  // after its endpoint (a newVertex from the first split) was already
  // deleted.
  const graph = new Graph();
  const TL = graph.addVertex(0, 0);
  const TR = graph.addVertex(10, 0);
  const BR = graph.addVertex(10, 10);
  const BL = graph.addVertex(0, 10);
  graph.addEdgeRaw(TL.id, TR.id);
  graph.addEdgeRaw(TR.id, BR.id);
  graph.addEdgeRaw(BR.id, BL.id);
  graph.addEdgeRaw(BL.id, TL.id);
  graph.addEdgeWithSplitting(TL.x, TL.y, BR.x, BR.y, 0.5);
  graph.addEdgeWithSplitting(TR.x, TR.y, BL.x, BL.y, 0.5);

  const center = graph.findVertexNear(5, 5, 0.5);
  assert.ok(center, 'sanity check: the diagonals crossed and created a center vertex');

  const verticesBefore = new Set(graph.vertices.keys());
  const edgesBefore = edgeSignatures(graph);

  const action = graph.moveVertex(center.id, 5, -20, 0.5);
  assert.strictEqual(
    action.newVertices.length,
    2,
    'both BL and BR spokes crossed TL-TR, at two distinct points'
  );

  assert.doesNotThrow(() => undoAction(graph, action), 'undo must not crash');

  assert.deepStrictEqual(
    new Set(graph.vertices.keys()),
    verticesBefore,
    'vertex set restored exactly, both crossing vertices gone'
  );
  assert.deepStrictEqual(
    edgeSignatures(graph),
    edgesBefore,
    'TL-TR restored as ONE edge, not left split, and every spoke reattached to the center'
  );
  assert.strictEqual(graph.vertices.get(center.id).x, 5, "center's position reverted");
  assert.strictEqual(graph.vertices.get(center.id).y, 5);
});
