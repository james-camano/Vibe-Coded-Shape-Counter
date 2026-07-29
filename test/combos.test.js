import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFaces } from '../js/faces.js';
import { buildFaceAdjacency, testMerge, enumerateAndTally } from '../js/combos.js';
import {
  buildGridGraph,
  findCellIndexContaining,
  buildDiagonalSplitTriangleGraph,
  buildDiagonalSplitGridGraph,
  buildConvexPolygonAllDiagonals,
} from './helpers.js';

test('buildFaceAdjacency connects only cells that share an edge, not diagonal neighbors', () => {
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);
  const adjacency = buildFaceAdjacency(cells);

  const bl = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const tr = findCellIndexContaining(graph, cells, 1.5, 1.5);

  assert.strictEqual(adjacency[bl].length, 2); // adjacent to br and tl, not the diagonal tr
  assert.ok(!adjacency[bl].includes(tr));
});

test('merging two adjacent unit squares gives a quadrilateral', () => {
  // Bug fix: the shared edge's two endpoints (1,0) and (1,1) survive the
  // cancellation/splicing step as boundary vertices (they're still corners of
  // the individual cells being merged), but geometrically they're flat 180-
  // degree pass-through points -- (0,0)->(1,0)->(2,0) is a straight line, and
  // so is (2,1)->(1,1)->(0,1). A person looking at the screen sees a plain
  // 2x1 rectangle, not a hexagon. `testMerge` must collapse both of those
  // collinear points before reporting `sides`, leaving the true 4 corners:
  // (0,0), (2,0), (2,1), (0,1).
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);

  const bl = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const br = findCellIndexContaining(graph, cells, 1.5, 0.5);

  const result = testMerge([bl, br], cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 4);
});

test('merging 3 of 4 cells in a 2x2 grid (an L-tromino) is a VALID hexagon, not a pinch', () => {
  // An earlier design draft assumed this pinches at the shared center vertex.
  // Hand-tracing showed it doesn't: excluding just one of the four cells
  // leaves the other three occupying a single contiguous angular arc at the
  // center vertex, so the merged boundary passes through it exactly once.
  // See algorithms.md section 2 for the full derivation of validity.
  //
  // Side count: the raw traced boundary has 8 vertices, but two of them --
  // (1,0), a flat pass-through between the bottom edge's two unit segments,
  // and (0,1), a flat pass-through between the left edge's two unit segments
  // -- are geometrically collinear with their neighbors, not real corners.
  // Collapsing those two leaves the true L-shaped outline's 6 corners:
  // (0,0), (2,0), (2,1), (1,1) [the reflex inner corner], (1,2), (0,2).
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);

  const bl = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const br = findCellIndexContaining(graph, cells, 1.5, 0.5);
  const tl = findCellIndexContaining(graph, cells, 0.5, 1.5);
  // top-right cell deliberately excluded

  const result = testMerge([bl, br, tl], cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 6);
});

test('merging all 4 cells of a 2x2 grid collapses to a geometric quadrilateral', () => {
  // Each side of the outer 2x2 square is split in two by a lattice vertex at
  // its midpoint -- (1,0), (2,1), (1,2), (0,1) -- so the raw, un-simplified
  // combinatorial boundary traced by cancellation/splicing is an 8-gon. But
  // all four of those midpoints are flat 180-degree pass-through points, not
  // real corners: the shape a person sees is just the outer square. The
  // post-fix `sides` count reflects that visual/geometric reality (4), not
  // the raw combinatorial edge count (8) -- collapsing runs of collinear
  // points is exactly the bug fix this test now encodes.
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);
  const allIndices = cells.map((_, i) => i);

  const result = testMerge(allIndices, cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 4);
});

test('BUG FIX regression: two merged unit squares report as a plain quadrilateral, not a hexagon', () => {
  // Crisp, minimal, explicit regression test for the exact reported bug:
  // merging two face-adjacent unit-grid cells across their shared edge must
  // report the visually-obvious rectangle (4 sides), never the raw
  // combinatorial hexagon (6) that includes the two flat shared-edge-endpoint
  // pass-through vertices. Kept deliberately separate from the more detailed
  // test above so there's always one unambiguous, obviously-named assertion
  // of this exact bug report, independent of how the other test evolves.
  const { graph } = buildGridGraph(2, 1);
  const { cells } = computeFaces(graph);

  const left = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const right = findCellIndexContaining(graph, cells, 1.5, 0.5);

  const result = testMerge([left, right], cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 4);
});

test('merging three cells in a row collapses TWO collinear points per side to a quadrilateral', () => {
  // The 2x2 grid tests above only ever have a single pass-through point per
  // side of the merged shape, so they can't catch a fix that only strips one
  // collinear point per side and stops. A 1x3 row of unit cells merged
  // together makes a 3x1 rectangle whose top and bottom sides each cross TWO
  // interior lattice vertices -- bottom: (0,0)->(1,0)->(2,0)->(3,0), top:
  // (3,1)->(2,1)->(1,1)->(0,1) -- both of which must collapse for each side,
  // not just the first one encountered. Only 4 genuine corners survive:
  // (0,0), (3,0), (3,1), (0,1).
  const { graph } = buildGridGraph(3, 1);
  const { cells } = computeFaces(graph);

  const c0 = findCellIndexContaining(graph, cells, 0.5, 0.5);
  const c1 = findCellIndexContaining(graph, cells, 1.5, 0.5);
  const c2 = findCellIndexContaining(graph, cells, 2.5, 0.5);

  const result = testMerge([c0, c1, c2], cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 4);
});

test('merging across a non-axis-aligned shared edge still collapses the collinear midpoint', () => {
  // Confirms the fix isn't accidentally axis-aligned-only. Built from an
  // outer triangle A(0,0)-B(4,0)-C(2,4) split by a cevian from A to M(3,2),
  // the midpoint of the DIAGONAL edge B-C (not a horizontal/vertical edge).
  // Merging the two resulting triangular cells cancels the shared edge A-M,
  // and the raw traced boundary is the 4-cycle A,B,M,C -- but M sits exactly
  // on the straight line from B to C (both B->M and M->C are the direction
  // vector (-1,2)), so it's a flat pass-through point, not a real corner.
  // The correctly-collapsed result is the original triangle A,B,C (3 sides).
  const { graph } = buildDiagonalSplitTriangleGraph();
  const { cells } = computeFaces(graph);
  assert.strictEqual(cells.length, 2, 'expected exactly the two triangular cells');

  const allIndices = cells.map((_, i) => i);
  const result = testMerge(allIndices, cells);
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.sides, 3);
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
  //
  // Post-fix, geometric side counts (see the individual testMerge cases
  // above for the full per-shape collinear-collapse derivation): each of the
  // 4 pairs is a 2x1 rectangle (4 sides); each of the 4 trios is an
  // L-tromino (6 sides); the 1 full quad is the outer 2x2 square (4 sides).
  // So the 4-sided bucket gets the 4 pairs plus the 1 quad (5 total), and the
  // 6-sided bucket gets the 4 L-trominoes.
  const { graph } = buildGridGraph(2, 2);
  const { cells } = computeFaces(graph);
  const adjacency = buildFaceAdjacency(cells);

  const result = enumerateAndTally(cells, adjacency, 1000);

  assert.strictEqual(result.truncated, false);
  assert.strictEqual(result.subsetsConsidered, 9);
  assert.deepStrictEqual(result.histogram, { 4: 5, 6: 4 });
});

test('enumerateAndTally truncates cleanly under a very small time budget on a large grid', () => {
  const { graph } = buildGridGraph(8, 8); // 64 cells: an enormous connected-subset space
  const { cells, histogram: faceHistogram } = computeFaces(graph);
  const adjacency = buildFaceAdjacency(cells);

  const result = enumerateAndTally(cells, adjacency, 5); // 5ms budget

  assert.strictEqual(result.truncated, true);
  assert.ok(result.elapsedMs < 1000, 'should abort quickly rather than run to completion');
  // docs/test-cases.md section 10.1's other half of the claim: live face
  // stats are always exact and completely independent of combo truncation.
  assert.deepStrictEqual(
    faceHistogram,
    { 4: 64 },
    'face stats stay exact regardless of what happens to combo search'
  );
});

test('10.2: a 15x15 grid (225 cells) reliably forces truncation without a multi-second stall', () => {
  // docs/test-cases.md section 10.2. Bigger than the 8x8 case above --
  // confirms the time budget actually bounds WALL-CLOCK time at a size that
  // would make a naive 2^n-style enumeration hopeless, and that a partial
  // result still comes back rather than the call hanging.
  const { graph } = buildGridGraph(15, 15);
  const { cells } = computeFaces(graph);
  assert.strictEqual(cells.length, 225);
  const adjacency = buildFaceAdjacency(cells);

  const start = Date.now();
  const result = enumerateAndTally(cells, adjacency, 20); // 20ms budget
  const wallClockMs = Date.now() - start;

  assert.strictEqual(result.truncated, true);
  assert.ok(wallClockMs < 2000, `expected a quick abort, took ${wallClockMs}ms wall-clock`);
  assert.ok(
    result.subsetsConsidered > 0,
    'should have found at least some valid combos before truncating'
  );
});

test('10.3: a dense triangulated grid (diagonal-split squares) truncates cleanly, probing density rather than just cell count', () => {
  // docs/test-cases.md section 10.3. An 8x8 grid where every square is ALSO
  // split by its own diagonal: 128 small triangular cells (double the plain
  // 8x8 grid's 64) packed into the same footprint -- more, smaller cells per
  // unit area, which stresses the combo search differently than simply
  // having more cells spread over a larger area (as in 10.2).
  const { graph } = buildDiagonalSplitGridGraph(8, 8);
  const { cells, histogram: faceHistogram } = computeFaces(graph);
  assert.deepStrictEqual(
    faceHistogram,
    { 3: 128 },
    'hand-verified: each of the 64 unit squares split into exactly 2 triangles'
  );
  const adjacency = buildFaceAdjacency(cells);

  const result = enumerateAndTally(cells, adjacency, 20); // 20ms budget

  assert.strictEqual(result.truncated, true);
  assert.ok(result.elapsedMs < 1000, 'should abort quickly rather than run to completion');
});

test('10.4: a large convex 10-gon and 12-gon with all diagonals stay exact on face stats while combo search truncates', () => {
  // docs/test-cases.md section 10.4: combines heavy crossing-cascade load
  // (every one of C(n,2) diagonals auto-splitting against the others as it's
  // added) with a large resulting face count, stressing the split logic and
  // the combo time budget together. Face counts (246, 550) are the same
  // closed-form values hand-verified in faces.test.js's section 3 test --
  // repeated here as an independent check that they stay EXACT even when the
  // combo search over that many face-adjacent cells has to truncate.
  for (const [n, expectedFaceTotal] of [
    [10, 246],
    [12, 550],
  ]) {
    const graph = buildConvexPolygonAllDiagonals(n);
    const { cells, histogram: faceHistogram } = computeFaces(graph);
    const total = Object.values(faceHistogram).reduce((sum, count) => sum + count, 0);
    assert.strictEqual(total, expectedFaceTotal, `n=${n}: face stats must stay exact`);

    const adjacency = buildFaceAdjacency(cells);
    const result = enumerateAndTally(cells, adjacency, 20); // 20ms budget

    assert.strictEqual(
      result.truncated,
      true,
      `n=${n}: expected the combo search to truncate at this scale`
    );
    // Re-derive the same exact face histogram AFTER the combo search ran, to
    // directly confirm combo truncation had zero effect on it (the two are
    // computed from independent passes over the same `cells` array).
    assert.deepStrictEqual(computeFaces(graph).histogram, faceHistogram);
  }
});
