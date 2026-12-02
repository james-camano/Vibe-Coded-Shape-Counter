// test/history.test.js
//
// Undo/Clear are UI concepts, but the actual state change is just
// `undoAction` (graph.js) or "throw the Graph away" -- both pure operations
// on a Graph, so they're tested here the same way the rest of the data model
// is: no DOM, no p5. The point of these tests is the underlying `Graph`
// staying an accurate reflection of whatever the user would see on screen,
// even across several undos and even when an undone action had triggered a
// crossing split on an unrelated edge.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph, undoAction } from '../js/graph.js';
import { edgeSignatures } from './helpers.js';

test('undoing a triangle one edge at a time removes it completely, in reverse order', () => {
  const graph = new Graph();
  const history = [];

  history.push(graph.addEdgeWithSplitting(0, 0, 10, 0)); // A-B (creates A, B)
  history.push(graph.addEdgeWithSplitting(10, 0, 5, 10)); // B-C (creates C)
  history.push(graph.addEdgeWithSplitting(5, 10, 0, 0)); // C-A (closes the triangle, no new vertices)

  assert.strictEqual(graph.vertices.size, 3);
  assert.strictEqual(graph.edges.size, 3);

  undoAction(graph, history.pop()); // undo C-A
  assert.strictEqual(graph.vertices.size, 3, 'closing edge only removed itself, not a vertex');
  assert.strictEqual(graph.edges.size, 2);

  undoAction(graph, history.pop()); // undo B-C
  assert.strictEqual(
    graph.vertices.size,
    2,
    'undoing B-C should also remove the vertex it created (C)'
  );
  assert.strictEqual(graph.edges.size, 1);

  undoAction(graph, history.pop()); // undo A-B
  assert.strictEqual(
    graph.vertices.size,
    0,
    'undoing the first edge should return to a fully empty graph'
  );
  assert.strictEqual(graph.edges.size, 0);
});

test('undoing an isolated vertex placement returns to an empty graph', () => {
  const graph = new Graph();
  const vertex = graph.addVertex(5, 5);
  // Matches exactly what the UI pushes for a plain click on empty space (see
  // sketch.js's placeIsolatedVertex): no edges involved at all.
  const action = { newVertices: [vertex], newEdges: [], removedEdges: [] };

  assert.strictEqual(graph.vertices.size, 1);

  undoAction(graph, action);

  assert.strictEqual(graph.vertices.size, 0);
  assert.strictEqual(graph.edges.size, 0);
});

test('clearing a fully-connected K5 resets to a completely empty graph', () => {
  let graph = new Graph();

  const vertices = [];
  for (let i = 0; i < 5; i++) {
    const angle = (2 * Math.PI * i) / 5;
    vertices.push(graph.addVertex(20 * Math.cos(angle), 20 * Math.sin(angle)));
  }
  for (let i = 0; i < vertices.length; i++) {
    for (let j = i + 1; j < vertices.length; j++) {
      graph.addEdgeWithSplitting(vertices[i].x, vertices[i].y, vertices[j].x, vertices[j].y, 0.1);
    }
  }

  // Sanity check this is actually the non-trivial K5 pentagram embedding
  // (the 5 diagonals cross each other, so there's more going on than 5
  // vertices/10 edges) before checking that Clear discards all of it.
  assert.ok(graph.vertices.size > 5);
  assert.ok(graph.edges.size > 10);

  graph = new Graph(); // exactly what the UI's Clear button does

  assert.strictEqual(graph.vertices.size, 0);
  assert.strictEqual(graph.edges.size, 0);
});

test('undoing every connection of a 5th vertex restores the exact prior K4 -- including reversing the edge crossings those connections caused', () => {
  const graph = new Graph();
  const history = [];

  // A square (K4 minus nothing -- all 6 pairs) with its two diagonals drawn,
  // which cross at the center per docs/ui.md's note on K4/K5 in convex
  // position. Corners, in order: A(0,0) B(20,0) C(20,20) D(0,20).
  const sideAB = graph.addEdgeWithSplitting(0, 0, 20, 0);
  const [A, B] = sideAB.newVertices;
  const sideBC = graph.addEdgeWithSplitting(20, 0, 20, 20);
  const [C] = sideBC.newVertices;
  const sideCD = graph.addEdgeWithSplitting(20, 20, 0, 20);
  const [D] = sideCD.newVertices;
  const sideDA = graph.addEdgeWithSplitting(0, 20, 0, 0);
  const diagonalAC = graph.addEdgeWithSplitting(A.x, A.y, C.x, C.y); // no crossing yet
  const diagonalBD = graph.addEdgeWithSplitting(B.x, B.y, D.x, D.y); // crosses A-C at the center
  history.push(sideAB, sideBC, sideCD, sideDA, diagonalAC, diagonalBD);

  // K4: 4 corners + 1 crossing vertex; 4 sides + 4 half-diagonals.
  assert.strictEqual(graph.vertices.size, 5);
  assert.strictEqual(graph.edges.size, 8);
  const k4VertexIds = new Set(graph.vertices.keys());
  const k4EdgeSignatures = edgeSignatures(graph);

  // A 5th vertex E, placed inside the bottom triangle (A, B, center) so that
  // its connections to the two *near* corners (A, B) stay inside that
  // triangle, while its connections to the two *far* corners (C, D) must
  // cross one of the half-diagonal edges on the way -- the mixed
  // crossing/non-crossing connectivity a real K5 embedding has.
  const spokeToA = graph.addEdgeWithSplitting(10, 2, A.x, A.y); // creates E
  const [E] = spokeToA.newVertices;
  const spokeToB = graph.addEdgeWithSplitting(E.x, E.y, B.x, B.y);
  const spokeToC = graph.addEdgeWithSplitting(E.x, E.y, C.x, C.y); // crosses B-center
  const spokeToD = graph.addEdgeWithSplitting(E.x, E.y, D.x, D.y); // crosses A-center
  history.push(spokeToA, spokeToB, spokeToC, spokeToD);

  // Confirm the test is actually exercising crossings, not silently passing
  // on a coincidentally-clean layout.
  assert.strictEqual(spokeToA.removedEdges.length, 0);
  assert.strictEqual(spokeToB.removedEdges.length, 0);
  assert.strictEqual(
    spokeToC.removedEdges.length,
    1,
    'E-C should have crossed and split an existing half-diagonal'
  );
  assert.strictEqual(
    spokeToD.removedEdges.length,
    1,
    'E-D should have crossed and split an existing half-diagonal'
  );
  assert.ok(
    graph.vertices.size > k4VertexIds.size + 1,
    'expected extra crossing vertices beyond E itself'
  );

  // Undo all 4 of E's connections (LIFO, same as repeatedly clicking Undo).
  undoAction(graph, history.pop()); // spokeToD
  undoAction(graph, history.pop()); // spokeToC
  undoAction(graph, history.pop()); // spokeToB
  undoAction(graph, history.pop()); // spokeToA -- this is what finally removes E

  assert.strictEqual(graph.vertices.has(E.id), false);
  assert.deepStrictEqual(
    new Set(graph.vertices.keys()),
    k4VertexIds,
    'vertex set should exactly match K4 again'
  );
  assert.deepStrictEqual(
    edgeSignatures(graph),
    k4EdgeSignatures,
    'connectivity should exactly match K4 again, including the restored half-diagonal'
  );
});

test('undoing a segment drawn along the middle of a longer edge restores it without crashing', () => {
  // Both endpoints T-junction-split the same original edge, so the first
  // split's edge is torn down again by the second within one action. Used to
  // throw mid-undo and leave an edge pointing at a deleted vertex -- which
  // made every later p5 draw() throw, freezing the canvas (even across Clear).
  const graph = new Graph();
  const history = [graph.addEdgeWithSplitting(0, 0, 40, 0)];
  history.push(graph.addEdgeWithSplitting(10, 0, 20, 0));

  undoAction(graph, history.pop());
  assert.strictEqual(graph.vertices.size, 2);
  assert.strictEqual(graph.edges.size, 1);

  undoAction(graph, history.pop());
  assert.strictEqual(graph.vertices.size, 0);
  assert.strictEqual(graph.edges.size, 0);
});

test('undo restores split edges under their original ids, so undoing older actions still removes them', () => {
  const graph = new Graph();
  const history = [];
  history.push(graph.addEdgeWithSplitting(0, 0, 0, 20));
  history.push(graph.addEdgeWithSplitting(20, 0, 20, 20));
  history.push(graph.addEdgeWithSplitting(0, 0, 20, 0)); // joins two existing vertices
  history.push(graph.addEdgeWithSplitting(10, -10, 10, 10)); // splits that joining edge

  undoAction(graph, history.pop());
  assert.strictEqual(graph.edges.size, 3);

  undoAction(graph, history.pop());
  assert.strictEqual(graph.edges.size, 2, 'the joining edge must be gone, not left behind');
});
