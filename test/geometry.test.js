// test/geometry.test.js
//
// Direct unit tests for `countGeometricSides`, isolated from both faces.js
// and combos.js (which each just feed it a cyclic point list derived their
// own way -- see faces.test.js and combos.test.js for those integrations).

import test from 'node:test';
import assert from 'node:assert/strict';
import { countGeometricSides } from '../js/geometry.js';

test('a plain square with no collinear points counts all 4 corners', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  assert.strictEqual(countGeometricSides(square), 4);
});

test('a single collinear midpoint on one side collapses that side to one', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 5, y: 0 }, // flat pass-through: (0,0), (5,0), (10,0) are collinear
    { x: 10, y: 0 },
    { x: 5, y: 10 },
  ];
  assert.strictEqual(countGeometricSides(points), 3);
});

test('a run of 4+ collinear points on one side all collapse together, not just the first', () => {
  // A run this long can't pass a fix that only strips one collinear point
  // per side and stops looking.
  const points = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 4, y: 0 },
    { x: 6, y: 0 },
    { x: 8, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  assert.strictEqual(countGeometricSides(points), 4);
});

test('collinear collapsing works on a non-axis-aligned line, not just horizontal/vertical', () => {
  const A = { x: 0, y: 0 };
  const B = { x: 4, y: 0 };
  const C = { x: 2, y: 4 };
  const M = { x: 3, y: 2 }; // exact midpoint of B-C
  assert.strictEqual(countGeometricSides([A, B, M, C]), 3);
});

test('collinear points on multiple sides of the same polygon all collapse independently', () => {
  // A hexagon-shaped raw boundary (midpoint on both the top and bottom
  // edges) that's geometrically just a rectangle -- the exact shape of the
  // reported bug.
  const points = [
    { x: 0, y: 0 }, // top-left
    { x: 40, y: 0 }, // top-mid (collinear)
    { x: 80, y: 0 }, // top-right
    { x: 80, y: 40 }, // bottom-right
    { x: 40, y: 40 }, // bottom-mid (collinear)
    { x: 0, y: 40 }, // bottom-left
  ];
  assert.strictEqual(countGeometricSides(points), 4);
});

test('a real corner is never collapsed, no matter how obtuse, as long as the turn is non-negligible', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 1 }, // deliberately close to (but not on) the line through (0,0)-(10,0)
    { x: 20, y: 10 },
    { x: 0, y: 10 },
  ];
  assert.strictEqual(countGeometricSides(points), 5);
});

test('an explicit epsilon parameter can loosen or tighten what counts as "flat"', () => {
  // Same shape as the previous test. The turn at (10,0) has sin(theta) ~
  // 0.0995 -- real, but small. A looser epsilon than that treats it as flat;
  // a tighter one still calls it a genuine corner. Using an explicit
  // parameter here (rather than trying to land exactly on the 1e-9 default)
  // keeps this test's expected value independent of floating-point rounding.
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 1 },
    { x: 20, y: 10 },
    { x: 0, y: 10 },
  ];
  assert.strictEqual(
    countGeometricSides(points, 0.05),
    5,
    'epsilon tighter than the turn: still a corner'
  );
  assert.strictEqual(
    countGeometricSides(points, 0.2),
    4,
    'epsilon looser than the turn: now treated as flat'
  );
});

test('the default epsilon is tight enough that ordinary hand-drawn angles are never accidentally collapsed', () => {
  // A very slightly-off-square rectangle (one corner nudged by a visible
  // amount, not a floating-point artifact) must still read as a genuine
  // quadrilateral with a fifth near-flat point, not silently rounded down.
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0.01 }, // 0.01 units off the (0,0)-(10,0) line: a real, visible kink
    { x: 20, y: 10 },
    { x: 0, y: 10 },
  ];
  assert.strictEqual(countGeometricSides(points), 5);
});
