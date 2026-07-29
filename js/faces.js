// js/faces.js
//
// Computes the minimal bounded faces ("cells") of a planar straight-line
// graph, tallied by side count. Pure and stateless: takes a graph snapshot,
// returns derived data, mutates nothing. Duck-types its input (anything with
// `.vertices`, `.edges`, `.adjacency` in the shape `graph.js` produces) rather
// than importing the Graph class, keeping this module fully decoupled.
//
// See design.md for the module's place in the architecture and algorithms.md
// section 1 for the hand-verified correctness notes behind every step below
// -- several of them (the sign convention, the bridge/pendant behavior, and
// especially the nested-component containment pass) are easy to get subtly
// wrong, so the comments here point at exactly where and why.

import { countGeometricSides } from './geometry.js';

const AREA_EPSILON = 1e-9;
const ANGLE_EPSILON = 1e-9;

export function computeFaces(graph) {
  if (graph.edges.size === 0) {
    return { cells: [], histogram: {} };
  }

  const rotation = buildRotationSystem(graph);
  const halfEdges = buildHalfEdges(graph, rotation);
  const cycles = traceCycles(halfEdges);

  // A bridge/pendant edge always lands as an immediate out-and-back detour
  // within whichever single cycle it dangles into -- and if it happens to
  // point into that cycle's own interior angle (rather than away from it),
  // the raw trace revisits the attachment vertex even though the shape
  // itself hasn't actually been subdivided. Stripping these detours first
  // means a stray pendant can never make an otherwise-clean face vanish from
  // the tally. See algorithms.md section 1 for the worked example that
  // caught this and why the fix is a stack-based twin-cancellation (the same
  // shape as matched-parentheses cancellation, robust to arbitrarily nested
  // or branching dangling structure).
  for (const cycle of cycles) {
    cycle.boundary = stripBridgeDetours(cycle.boundary);
    cycle.points = cycle.boundary.map((halfEdge) => graph.vertices.get(halfEdge.from));
    cycle.signedArea = shoelaceSignedArea(cycle.points);
    cycle.isSimple = !hasDuplicateVertex(cycle.boundary);
  }

  // Bounded-face candidates: positive signed area and a simple (non-self-
  // touching) boundary. The sign convention (positive = bounded) was
  // hand-verified on a reference triangle -- see algorithms.md section 1.
  let candidates = cycles.filter(
    (cycle) => cycle.signedArea > AREA_EPSILON && cycle.isSimple && cycle.boundary.length >= 3
  );

  candidates = excludeCyclesContainingOtherComponents(graph, candidates);

  const cells = candidates.map((cycle) => ({
    vertices: cycle.boundary.map((halfEdge) => halfEdge.from),
    // `fromPoint` is a plain {x, y} copy (not a live reference into
    // graph.vertices) so `cells` stays a fully decoupled, immutable
    // snapshot -- combos.js needs actual coordinates to tell a merged
    // region's genuine corners from flat collinear pass-through points, but
    // still has zero dependency on graph.js itself.
    boundary: cycle.boundary.map((halfEdge) => {
      const point = graph.vertices.get(halfEdge.from);
      return {
        from: halfEdge.from,
        to: halfEdge.to,
        edgeId: halfEdge.edgeId,
        fromPoint: { x: point.x, y: point.y },
      };
    }),
    // Geometric corner count, not the raw vertex count: two or more
    // consecutive collinear edges (e.g. a T-junction or crossing-split
    // vertex sitting mid-side) count as one side, not one per raw graph
    // edge. Same helper, and same reasoning, as combos.js's merged-region
    // side count -- see geometry.js.
    sides: countGeometricSides(cycle.points),
  }));

  const histogram = {};
  for (const cell of cells) {
    histogram[cell.sides] = (histogram[cell.sides] || 0) + 1;
  }

  return { cells, histogram };
}

// For each vertex with at least one edge, the list of its neighbors sorted by
// increasing angle (atan2), with a stable tie-break on neighbor id so that
// floating-point jitter between two edges leaving a vertex at nearly the same
// angle can't nondeterministically flip the sort order between recomputes.
function buildRotationSystem(graph) {
  const rotation = new Map();

  for (const [vertexId, neighborMap] of graph.adjacency) {
    if (neighborMap.size === 0) continue; // isolated vertex: irrelevant to face tracing

    const vertex = graph.vertices.get(vertexId);
    const neighborIds = [...neighborMap.keys()];

    neighborIds.sort((a, b) => {
      const angleA = angleFromTo(vertex, graph.vertices.get(a));
      const angleB = angleFromTo(vertex, graph.vertices.get(b));
      if (Math.abs(angleA - angleB) > ANGLE_EPSILON) return angleA - angleB;
      return a - b;
    });

    rotation.set(vertexId, neighborIds);
  }

  return rotation;
}

function angleFromTo(from, to) {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

// Builds the two directed half-edges for every graph edge and wires up each
// half-edge's `next` pointer: next(u -> v) is v -> w, where w is the neighbor
// immediately BEFORE u in v's rotation (cyclically).
//
// This "before", not "after", is easy to get backwards -- and a reference
// triangle alone can't catch the mistake, because every vertex in a triangle
// has degree 2, and in a 2-element cyclic list "the entry before" and "the
// entry after" are the same entry. The bug only manifests at degree >= 3
// vertices (e.g. a grid's internal lattice points), where it was in fact
// caught: an earlier version of this code used "after", which traces
// bounded faces clockwise (negative area) and the outer boundary
// counterclockwise (positive) -- exactly backwards from the sign convention
// the rest of this module assumes. See algorithms.md section 1.
function buildHalfEdges(graph, rotation) {
  const halfEdges = new Map(); // `${from}->${to}` -> half-edge record

  for (const edge of graph.edges.values()) {
    halfEdges.set(halfEdgeKey(edge.a, edge.b), { from: edge.a, to: edge.b, edgeId: edge.id });
    halfEdges.set(halfEdgeKey(edge.b, edge.a), { from: edge.b, to: edge.a, edgeId: edge.id });
  }

  for (const halfEdge of halfEdges.values()) {
    const rot = rotation.get(halfEdge.to);
    const arrivingFromIndex = rot.indexOf(halfEdge.from);
    const previousNeighbor = rot[(arrivingFromIndex - 1 + rot.length) % rot.length];
    halfEdge.next = halfEdges.get(halfEdgeKey(halfEdge.to, previousNeighbor));
  }

  return halfEdges;
}

function halfEdgeKey(from, to) {
  return `${from}->${to}`;
}

// Partitions every half-edge into its face cycle by following `next`
// pointers. Every one of the 2*|E| half-edges ends up in exactly one cycle,
// including bridges/dangling edges -- a degree-1 vertex has only one rotation
// entry, so its two half-edges are always consecutive in whichever single
// cycle already owns that wedge. Whether that detour disturbs the cycle's
// vertex sequence depends on the pendant's exact angular position, which is
// exactly what `stripBridgeDetours` cleans up afterward.
function traceCycles(halfEdges) {
  const visited = new Set();
  const cycles = [];

  for (const startHalfEdge of halfEdges.values()) {
    const startKey = halfEdgeKey(startHalfEdge.from, startHalfEdge.to);
    if (visited.has(startKey)) continue;

    const boundary = [];
    let current = startHalfEdge;
    do {
      visited.add(halfEdgeKey(current.from, current.to));
      boundary.push(current);
      current = current.next;
    } while (current !== startHalfEdge);

    cycles.push({ boundary });
  }

  return cycles;
}

// Removes bridge/pendant out-and-back detours from a traced cycle: whenever
// a half-edge is immediately followed by its own twin (the same graph edge,
// reversed), that pair is a dead-end excursion that adds nothing to the
// shape's real boundary, so both are cancelled. This is the same shape as
// matched-parentheses cancellation via a stack, which is what makes it
// correct for arbitrarily deep or branching dangling structure, not just a
// single pendant edge: cancelling the innermost (leaf) bounce first exposes
// the next pair out, which then cancels in turn, and so on all the way back
// up the detour.
//
// A final wraparound cleanup handles the case where the cycle's arbitrary
// starting point happens to fall in the middle of a detour, leaving one
// cancellable pair split across the start and end of the array.
function stripBridgeDetours(boundary) {
  const stack = [];
  for (const halfEdge of boundary) {
    const top = stack[stack.length - 1];
    if (top && isTwinHalfEdge(top, halfEdge)) {
      stack.pop();
    } else {
      stack.push(halfEdge);
    }
  }

  while (stack.length >= 2 && isTwinHalfEdge(stack[stack.length - 1], stack[0])) {
    stack.pop();
    stack.shift();
  }

  return stack;
}

function isTwinHalfEdge(a, b) {
  return a.edgeId === b.edgeId && a.from === b.to && a.to === b.from;
}

// Twice the signed area of the polygon traced by `points` (the factor of 2
// from the shoelace formula doesn't matter -- only the sign is used).
function shoelaceSignedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return sum;
}

function hasDuplicateVertex(boundary) {
  const seen = new Set();
  for (const halfEdge of boundary) {
    if (seen.has(halfEdge.from)) return true;
    seen.add(halfEdge.from);
  }
  return false;
}

// When the graph has more than one connected component, sign + simplicity
// alone are not enough to identify true minimal cells. Concrete failure case:
// a small square drawn entirely inside a larger square with no shared vertex.
// The small square's inward trace is a clean positive-area cycle -- correctly
// a cell. The big square's inward trace is ALSO a clean positive-area cycle
// by itself, but that's wrong: the true region there is the annulus between
// the two squares (a hole), not a plain filled square. The per-component
// trace can't see this on its own, since there's no half-edge connecting the
// two components.
//
// This pass is a guaranteed no-op when there's only one connected component
// (a simple bounded cycle can never contain another face within a single
// connected planar subdivision), so it's skipped entirely in that common case.
function excludeCyclesContainingOtherComponents(graph, candidates) {
  const componentOf = computeComponents(graph);

  const withMeta = candidates.map((cycle) => ({
    cycle,
    component: componentOf.get(cycle.boundary[0].from),
    representativePoint: computeRepresentativePoint(graph, cycle),
    polygon: cycle.boundary.map((halfEdge) => graph.vertices.get(halfEdge.from)),
  }));

  const distinctComponents = new Set(withMeta.map((c) => c.component));
  if (distinctComponents.size <= 1) return candidates;

  // A cycle is excluded if some OTHER component's cycle sits inside it -- it
  // encloses more structure than just its own boundary, so it isn't a
  // minimal simple cell. Note it's the container that gets excluded, not the
  // contained cycle: the contained cycle remains a legitimate cell (unless
  // something is nested inside it in turn, in which case it's excluded too).
  const excluded = new Set();
  for (const container of withMeta) {
    for (const other of withMeta) {
      if (other === container || other.component === container.component) continue;
      if (pointInPolygon(other.representativePoint, container.polygon)) {
        excluded.add(container);
        break;
      }
    }
  }

  return withMeta.filter((c) => !excluded.has(c)).map((c) => c.cycle);
}

// BFS connected components over vertices with at least one edge. Isolated
// vertices are skipped -- they never appear in any cycle's boundary anyway.
function computeComponents(graph) {
  const componentOf = new Map();
  let nextComponentId = 0;

  for (const vertexId of graph.adjacency.keys()) {
    if (graph.adjacency.get(vertexId).size === 0) continue;
    if (componentOf.has(vertexId)) continue;

    const queue = [vertexId];
    componentOf.set(vertexId, nextComponentId);
    while (queue.length > 0) {
      const current = queue.shift();
      for (const neighborId of graph.adjacency.get(current).keys()) {
        if (!componentOf.has(neighborId)) {
          componentOf.set(neighborId, nextComponentId);
          queue.push(neighborId);
        }
      }
    }
    nextComponentId++;
  }

  return componentOf;
}

// A point guaranteed to sit just inside the polygon, robust to concave and
// near-degenerate shapes (unlike a centroid, which can land outside a
// concave polygon): offset a small distance from the midpoint of the cycle's
// first edge, on the side its winding direction identifies as "interior" --
// the left side of a positively-signed (counterclockwise) boundary.
function computeRepresentativePoint(graph, cycle) {
  const first = cycle.boundary[0];
  const p = graph.vertices.get(first.from);
  const q = graph.vertices.get(first.to);

  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const length = Math.hypot(dx, dy);
  const unitX = dx / length;
  const unitY = dy / length;

  const leftNormalX = -unitY;
  const leftNormalY = unitX;

  const offset = Math.max(length * 1e-3, 1e-6);
  const midX = (p.x + q.x) / 2;
  const midY = (p.y + q.y) / 2;

  return { x: midX + leftNormalX * offset, y: midY + leftNormalY * offset };
}

// Standard ray-casting point-in-polygon test.
function pointInPolygon(point, polygon) {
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
