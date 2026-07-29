// js/geometry.js
//
// Small shared pure-geometry helpers, with no dependency on p5, the DOM, or
// either of the two higher-level modules that need them. Pulled into its own
// module specifically so `faces.js` and `combos.js` can each depend on this
// without depending on EACH OTHER -- `combos.js` is deliberately decoupled
// from `faces.js` (see its own header comment), and `faces.js` sits upstream
// of `combos.js` in the pipeline (graph -> faces -> combos), so it has no
// business reaching into combos.js either. Both need the exact same "how
// many genuine corners does this closed polygon have" logic: `faces.js` for
// a single traced cell's boundary, `combos.js` for a merged group of cells'
// boundary -- see algorithms.md section 1 (per-cell) and section 2 (combos)
// for the worked examples and history behind this.
//
// `pointInPolygon` lives here for the same reason: it used to be copy-pasted
// identically into `faces.js` (production, for the nested-component
// containment check) and `test/helpers.js` (test-only, for locating a cell
// by a point inside it) -- a real DRY violation, not just a stylistic one,
// since a future fix to the ray-casting edge cases would otherwise have to
// be applied twice by hand. Both callers already depend on this module for
// `countGeometricSides`, so this is the path of least new coupling rather
// than standing up a third shared module.
//
// This is one of three homes for pure geometry in `js/` -- graph.js (segment
// intersection/collinearity, for planar-drawing correctness) and grid.js
// (lattice snapping, for the drawing-aid grid) are the other two, and none of
// the three imports another. That's a deliberate call, not an accident --
// see graph.js's header for the full reasoning (each serves a different
// caller with different needs, the same principle behind this module not
// merging into faces.js or combos.js).

export const COLLINEAR_EPSILON = 1e-9;

// Counts genuine corners in a closed polygon given as points in cyclic
// boundary order. A point counts as a corner only if the turn from its
// incoming edge to its outgoing edge is non-negligible; a "flat" (180
// degree) pass-through point -- e.g. a T-junction or crossing-split vertex
// sitting on an otherwise-straight run, or (for a merged combo) a cancelled
// shared edge's surviving endpoint -- does not, regardless of how many raw
// graph edges make up that straight run.
//
// `sinAngle` below is exactly sin(theta) for the turn at `curr` (the cross
// product of the two edge vectors, normalized by their lengths), so this is
// scale-invariant and doesn't need a different tolerance for a tiny polygon
// versus a huge one.
//
// Checked purely locally, against each point's own immediate RAW neighbors
// -- never an already-collapsed neighbor -- which is sufficient even when
// several consecutive points lie on the same straight run (three or more
// collinear points in a row): collinearity between any two vectors on one
// line holds pairwise regardless of how many other points sit on that line,
// so no cascading/iterative pass is needed.
export function countGeometricSides(points, epsilon = COLLINEAR_EPSILON) {
  const n = points.length;
  let corners = 0;

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const inX = curr.x - prev.x;
    const inY = curr.y - prev.y;
    const outX = next.x - curr.x;
    const outY = next.y - curr.y;

    const cross = inX * outY - inY * outX;
    const inLength = Math.hypot(inX, inY);
    const outLength = Math.hypot(outX, outY);
    const sinAngle = cross / (inLength * outLength);

    if (Math.abs(sinAngle) > epsilon) corners++;
  }

  return corners;
}

// Standard ray-casting point-in-polygon test: casts a ray in the +x
// direction from `point` and counts how many polygon edges it crosses,
// toggling `inside` on each crossing. `polygon` is an array of {x, y}
// points in boundary order (winding direction doesn't matter here, unlike
// `countGeometricSides`'s cross-product sign).
export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const vi = polygon[i];
    const vj = polygon[j];
    const straddlesRay = vi.y > point.y !== vj.y > point.y;
    if (!straddlesRay) continue;
    const xAtIntersection = ((vj.x - vi.x) * (point.y - vi.y)) / (vj.y - vi.y) + vi.x;
    if (point.x < xAtIntersection) inside = !inside;
  }
  return inside;
}
