import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFaces } from '../js/faces.js';
import { buildFaceAdjacency, testMerge, enumerateAndTally } from '../js/combos.js';
import { buildGridGraph, findCellIndexContaining } from './helpers.js';

test('buildFaceAdjacency connects only cells that share an edge, not diagonal neighbors', () => {
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);
  const adjacency = buildFaceAdjacency(cells);

  const bl = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const tr = findCellIndexContaining(graph, cells, 1.5, 1.5);

  assert.strictEqual(adjacency[bl].length, 2); // adjacent to br and tl, not the diagonal tr
  assert.ok(!adjacency[bl].includes(tr));
});

test('merging two adjacent unit squares gives a hexagon', () => {
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);

  const bl = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const br = findCellIndexContaining(graph, cells, 1.5, 0.5);

  const result = testMerge([bl, br], cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 6);
});

test('merging 3 of 4 cells in a 2x2 grid (an L-tromino) is a VALID octagon, not a pinch', () => {
  // An earlier design draft assumed this pinches at the shared center vertex.
  // Hand-tracing showed it doesn't: excluding just one of the four cells
  // leaves the other three occupying a single contiguous angular arc at the
  // center vertex, so the merged boundary passes through it exactly once.
  // See algorithms.md section 2 for the full derivation.
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);

  const bl = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const br = findCellIndexContaining(graph, cells, 1.5, 0.5);
  const tl = findCellIndexContaining(graph, cells, 0.5, 1.5);
  // top-right cell deliberately excluded

  const result = testMerge([bl, br, tl], cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 8);
});

test('merging all 4 cells of a 2x2 grid gives a combinatorial octagon (no collinear simplification)', () => {
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);
  const allIndices = cells.map((_, i) => i);

  const result = testMerge(allIndices, cells);
  assert.strictEqual(result.valid, true);
  // Each side of the outer 2x2 square is split in two by a lattice vertex at
  // its midpoint, so the combinatorial boundary is an 8-gon, not a 4-gon --
  // side count is always the combinatorial edge count, never a visually
  // simplified count after merging collinear straight-through vertices.
  assert.strictEqual(result.sides, 8);
});

test('a ring of cells around a deliberately-excluded center cell is rejected as a hole', () => {
  const { graph } = buildGridGraph(3, 3);
  const { cells } = computeFaces(graph);

  const centerIndex = findCellIndexContaining(graph, cells, 1.5, 1.5);
  const ringIndices = cells.map((_, i) => i).filter((i) => i !== centerIndex);

  const result = testMerge(ringIndices, cells);
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.reason, 'hole');
});

test('a specific 7-cell subset of a 4x4 grid pinches at a shared vertex and is rejected', () => {
  // Verified by hand in algorithms.md section 2: two DIAGONAL cells at the
  // shared vertex (2,2) are included, the other two cells touching that same
  // vertex are excluded, and connectivity is maintained via a path around the
  // grid that avoids both excluded cells -- alternating included/excluded
  // wedges at (2,2) means the merged boundary passes through it twice.
  const { graph } = buildGridGraph(4, 4);
  const { cells } = computeFaces(graph);
  const cellAt = (col, row) => findCellIndexContaining(graph, cells, col + 0.5, row + 0.5);

  const subset = [
    cellAt(1, 1), // lower-left of the pinch vertex (included)
    cellAt(2, 2), // upper-right of the pinch vertex (included, diagonal to the above)
    cellAt(1, 0),
    cellAt(2, 0),
    cellAt(3, 0),
    cellAt(3, 1),
    cellAt(3, 2), // connecting path around the excluded cells
  ];
  assert.ok(
    subset.every((index) => index >= 0),
    'every referenced cell should be found'
  );

  const result = testMerge(subset, cells);
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.reason, 'pinch');
});

test('enumerateAndTally finds all 9 connected combos in a 2x2 grid, correctly classified', () => {
  // Face-adjacency in a 2x2 grid is a 4-cycle: 4 connected pairs (the cycle's
  // edges), 4 connected trios (removing any one node from a 4-cycle leaves a
  // connected path), and 1 connected quad (all of them) = 9 total connected
  // subsets, none of which have holes at this small scale.
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);
  const adjacency = buildFaceAdjacency(cells);

  const result = enumerateAndTally(cells, adjacency, 1000);

  assert.strictEqual(result.truncated, false);
  assert.strictEqual(result.subsetsConsidered, 9);
  assert.deepStrictEqual(result.histogram, { 6: 4, 8: 5 });
});

test('enumerateAndTally truncates cleanly under a very small time budget on a large grid', () => {
  const { graph } = buildGridGraph(8, 8); // 64 cells: an enormous connected-subset space
  const { cells } = computeFaces(graph);
  const adjacency = buildFaceAdjacency(cells);

  const result = enumerateAndTally(cells, adjacency, 5); // 5ms budget

  assert.strictEqual(result.truncated, true);
  assert.ok(result.elapsedMs < 1000, 'should abort quickly rather than run to completion');
});
