// test/grid.test.js
//
// Direct unit tests for js/grid.js's pure snap-grid math, extracted from
// js/sketch.js as part of the refactoring effort (docs/refactoring.md).
// This is the first test coverage this math has ever had -- previously it
// only lived inside the p5 sketch closure, untestable without a DOM.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nearestSquareGridPoint,
  nearestIsomorphicGridPoint,
  computeLineFamilySegments,
} from '../js/grid.js';

test('nearestSquareGridPoint rounds independently to the nearest multiple of spacing on each axis', () => {
  assert.deepStrictEqual(nearestSquareGridPoint(23, 68, 20), { x: 20, y: 60 });
  assert.deepStrictEqual(nearestSquareGridPoint(29, 51, 20), { x: 20, y: 60 });
});

test('nearestSquareGridPoint leaves an exact grid point unchanged', () => {
  assert.deepStrictEqual(nearestSquareGridPoint(40, 80, 20), { x: 40, y: 80 });
});

test('nearestSquareGridPoint rounds .5 up, matching Math.round', () => {
  // 25 is exactly halfway between the grid lines at 20 and 30 for spacing
  // 10 -- pin down which way the tie goes since it's just Math.round's own
  // documented behavior (round-half-up), not anything grid-specific.
  assert.deepStrictEqual(nearestSquareGridPoint(25, 0, 10), { x: 30, y: 0 });
});

test('nearestIsomorphicGridPoint leaves an exact lattice point unchanged', () => {
  const spacing = 40;
  // (m=1, n=0) -> (40, 0); (m=0, n=1) -> (20, rowHeight).
  const rowHeight = (spacing * Math.sqrt(3)) / 2;
  assert.deepStrictEqual(nearestIsomorphicGridPoint(40, 0, spacing), { x: 40, y: 0 });
  const p = nearestIsomorphicGridPoint(20, rowHeight, spacing);
  assert.ok(Math.abs(p.x - 20) < 1e-9);
  assert.ok(Math.abs(p.y - rowHeight) < 1e-9);
});

test('nearestIsomorphicGridPoint finds the true nearest lattice point on an oblique (non-axis-aligned) approach', () => {
  const spacing = 40;
  const rowHeight = (spacing * Math.sqrt(3)) / 2;
  // A point close to, but not exactly on, the row-1 lattice point (20,
  // rowHeight) -- nudged diagonally so a naive per-axis rounding (as if
  // this were a square grid) would NOT land here, only genuine
  // nearest-neighbor search over the oblique lattice does.
  const p = nearestIsomorphicGridPoint(23, rowHeight - 2, spacing);
  assert.ok(Math.abs(p.x - 20) < 1e-9);
  assert.ok(Math.abs(p.y - rowHeight) < 1e-9);
});

test('nearestIsomorphicGridPoint tie-break: an exact tie between two candidates in the SAME row resolves to the lower m checked first', () => {
  // Real, existing behavior (not something to "clean up"): the inner loop
  // checks `m0` before `m0 + 1`, and the distance comparison is strict `<`,
  // so on an exact tie the first-checked candidate keeps "best". Midpoint
  // (20, 0) between lattice points (0, 0) [m=0] and (40, 0) [m=1] in row
  // n=0 is exactly equidistant from both (distSq = 400 either way) -- hand
  // verified: dx=-20/dy=0 vs dx=20/dy=0, both distSq = 400.
  const spacing = 40;
  const p = nearestIsomorphicGridPoint(20, 0, spacing);
  assert.deepStrictEqual(p, { x: 0, y: 0 }, 'm=0 (checked before m=1) wins the tie');
});

test('nearestIsomorphicGridPoint tie-break: an exact tie between two candidates in ADJACENT rows resolves to the lower n checked first', () => {
  // Same principle, across the outer `n` loop instead of the inner `m`
  // loop. (0, 0) [n=0, m=0] and (20, rowHeight) [n=1, m=0] are nearest
  // neighbors in a triangular lattice of side `spacing` (distance exactly
  // `spacing` apart -- hand-verified: dx=20, dy=rowHeight,
  // dx^2+dy^2 = 400 + 1200 = 1600 = 40^2). Their midpoint (10, rowHeight/2)
  // is therefore exactly equidistant from both (distSq = 400 to each), and
  // since n=0 is checked before n=1, (0, 0) wins even though (20, rowHeight)
  // is an equally valid nearest point.
  const spacing = 40;
  const rowHeight = (spacing * Math.sqrt(3)) / 2;
  const p = nearestIsomorphicGridPoint(10, rowHeight / 2, spacing);
  assert.deepStrictEqual(p, { x: 0, y: 0 }, 'n=0 (checked before n=1) wins the tie');
});

test('computeLineFamilySegments generates evenly-spaced horizontal lines for angle 0, each spanning past both canvas edges', () => {
  // angle=0 -> lines run horizontally (constant y), spaced `perpSpacing`
  // apart vertically. For a 100x100 canvas and perpSpacing=50: corner
  // y-projections are {0, 0, 100, 100}, so kMin = floor(0/50)-1 = -1 and
  // kMax = ceil(100/50)+1 = 3 -- 5 lines at y = -50, 0, 50, 100, 150.
  const segments = computeLineFamilySegments(0, 50, 100, 100);
  assert.strictEqual(segments.length, 5);

  const ys = segments.map((s) => s.y1);
  assert.deepStrictEqual(ys, [-50, 0, 50, 100, 150]);
  for (const s of segments) {
    assert.strictEqual(s.y1, s.y2, 'a 0deg line has constant y');
    // reach = hypot(100, 100), so each line spans well past both x edges
    // (0 and 100) of the canvas in both directions.
    assert.ok(s.x1 < 0 && s.x2 > 100, 'the line fully crosses the canvas width');
  }
});

test('computeLineFamilySegments generates evenly-spaced vertical lines for angle 90, including the extra line floating-point noise adds', () => {
  // angle=90 -> lines run vertically (constant x), spaced `perpSpacing`
  // apart horizontally. This case is deliberately NOT the clean mirror of
  // the angle-0 test above: `Math.cos(Math.PI / 2)` is not exactly 0 in
  // IEEE 754 (it's ~6.12e-17), so `normalY` (cos of the angle) carries a
  // tiny nonzero residue. That nudges the (0,100)/(100,100) corners'
  // projections from an exact 0 up to a tiny positive number
  // (100 * 6.12e-17 ~ 6.12e-15), which is enough to flip
  // `Math.ceil(maxProjection / perpSpacing)` from 0 to 1 -- one extra line
  // versus the "0, 50, 100" that idealized real-number math would suggest.
  // This is real, preexisting behavior of the unchanged algorithm (not
  // introduced by extracting it into this module), so the test pins down
  // what actually happens -- 6 lines, not 5 -- rather than what a clean
  // hand-derivation would expect. Hand-verified via a throwaway script
  // computing the exact intermediate values.
  const segments = computeLineFamilySegments(90, 50, 100, 100);
  assert.strictEqual(segments.length, 6);

  const expectedXs = [150, 100, 50, 0, -50, -100];
  segments.forEach((s, i) => {
    assert.ok(Math.abs(s.x1 - expectedXs[i]) < 1e-9, `segment ${i} x1`);
    assert.ok(Math.abs(s.x2 - expectedXs[i]) < 1e-9, `segment ${i} x2`);
    assert.ok(Math.abs(s.x1 - s.x2) < 1e-9, 'a 90deg line has (numerically) constant x');
    assert.ok(s.y1 < 0 && s.y2 > 100, 'the line fully crosses the canvas height');
  });
});
