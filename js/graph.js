// js/graph.js
//
// The planar graph data model: vertices, edges, and an incrementally
// maintained adjacency index. Also owns the geometry needed to keep the
// drawing planar as the user draws: segment intersection, vertex snapping,
// and crossing-triggered edge splitting.
//
// This module knows nothing about faces or combos -- it only ever deals in
// vertices, edges, and coordinates. See design.md and algorithms.md section 4
// for the rationale and pitfalls behind the splitting logic below.

const DEFAULT_SNAP_RADIUS = 5;
const INTERSECTION_EPSILON = 1e-9;
const COINCIDENT_VERTEX_EPSILON = 1e-6;

export class Graph {
  constructor() {
    this.vertices = new Map(); // id -> { id, x, y }
    this.edges = new Map(); // id -> { id, a, b }
    this.adjacency = new Map(); // vertexId -> Map(neighborVertexId -> edgeId)
    this._nextVertexId = 1;
    this._nextEdgeId = 1;
  }

  addVertex(x, y) {
    const vertex = { id: this._nextVertexId++, x, y };
    this.vertices.set(vertex.id, vertex);
    this.adjacency.set(vertex.id, new Map());
    return vertex;
  }

  // Nearest vertex within `radius` of (x, y), or null. Used both for
  // snap-to-vertex while dragging and for de-duplicating new vertices created
  // at computed crossing points.
  findVertexNear(x, y, radius = DEFAULT_SNAP_RADIUS) {
    let closest = null;
    let closestDistance = Infinity;
    for (const vertex of this.vertices.values()) {
      const d = distance(vertex, { x, y });
      if (d <= radius && d < closestDistance) {
        closest = vertex;
        closestDistance = d;
      }
    }
    return closest;
  }

  hasEdgeBetween(aId, bId) {
    return this.adjacency.get(aId)?.has(bId) ?? false;
  }

  neighbors(vertexId) {
    return [...this.adjacency.get(vertexId).keys()];
  }

  // Low-level edge insertion between two EXISTING vertices. Rejects
  // self-loops and duplicate edges (returns null). Callers that need
  // snapping/splitting against the rest of the drawing should go through
  // `addEdgeWithSplitting` instead -- this method is also used internally by
  // it once endpoints and split points are already resolved.
  addEdgeRaw(aId, bId) {
    if (aId === bId) return null;
    if (this.hasEdgeBetween(aId, bId)) return null;

    const edge = { id: this._nextEdgeId++, a: aId, b: bId };
    this.edges.set(edge.id, edge);
    this.adjacency.get(aId).set(bId, edge.id);
    this.adjacency.get(bId).set(aId, edge.id);
    return edge;
  }

  removeEdge(edgeId) {
    const edge = this.edges.get(edgeId);
    if (!edge) return;
    this.edges.delete(edgeId);
    this.adjacency.get(edge.a)?.delete(edge.b);
    this.adjacency.get(edge.b)?.delete(edge.a);
  }

  // Removes a vertex along with any edges still touching it. Used by the UI
  // for undo, where a vertex created by a past action needs to disappear
  // along with everything that action attached to it.
  removeVertex(vertexId) {
    const neighborIds = [...(this.adjacency.get(vertexId)?.keys() ?? [])];
    for (const neighborId of neighborIds) {
      this.removeEdge(this.adjacency.get(vertexId).get(neighborId));
    }
    this.adjacency.delete(vertexId);
    this.vertices.delete(vertexId);
  }

  // The single high-level entry point the UI calls when a drag completes.
  // Resolves both endpoints (snapping to existing vertices, or creating new
  // ones), then threads the new edge through -- splitting it, and any
  // existing edges it crosses, at every intersection point along the way, so
  // the graph always stays a strict planar straight-line embedding.
  //
  // Returns { newVertices, newEdges, removedEdges } describing everything
  // this call changed, so the UI can support undo -- including reversing
  // whatever crossing/T-junction splits it triggered, not just deleting the
  // brand-new stuff -- without having to recompute faces to figure out what
  // changed.
  addEdgeWithSplitting(ax, ay, bx, by, snapRadius = DEFAULT_SNAP_RADIUS) {
    const newVertices = [];
    const newEdges = [];
    const removedEdges = [];

    const resolveEndpoint = (x, y) => {
      const existing = this.findVertexNear(x, y, snapRadius);
      if (existing) return existing;
      const created = this.addVertex(x, y);
      newVertices.push(created);
      return created;
    };

    const start = resolveEndpoint(ax, ay);
    const end = resolveEndpoint(bx, by);

    if (start.id === end.id) {
      // Degenerate drag: both endpoints resolved to the same vertex.
      return { newVertices, newEdges, removedEdges };
    }

    // A newly-created endpoint might land exactly on the interior of an
    // existing edge (a T-junction) rather than passing through it as a
    // crossing -- split that edge now, otherwise the graph ends up with a
    // junction that's visually touching but topologically disconnected,
    // which would silently corrupt face tracing nearby.
    for (const vertex of [start, end]) {
      this._splitEdgesPassingThrough(vertex, newEdges, removedEdges);
    }

    if (this.hasEdgeBetween(start.id, end.id)) {
      return { newVertices, newEdges, removedEdges }; // duplicate drag: no-op
    }

    const chain = this._insertSplittingChain(start, end, newVertices, newEdges, removedEdges);

    for (let i = 0; i < chain.length - 1; i++) {
      const edge = this.addEdgeRaw(chain[i].id, chain[i + 1].id);
      if (edge) newEdges.push(edge);
    }

    return { newVertices, newEdges, removedEdges };
  }

  // Finds every existing edge whose interior the new segment (start -> end)
  // crosses, splits each at its crossing point, and returns the ordered chain
  // of vertices [start, ...crossings, end] the new edge should be threaded
  // through. Crossings are deduplicated against near-coincident vertices,
  // including ones created earlier in this same call.
  _insertSplittingChain(start, end, newVertices, newEdges, removedEdges) {
    const crossings = [];
    // Snapshot into an array first: this loop calls removeEdge/addEdgeRaw on
    // `this.edges` as it finds crossings, which would otherwise mutate the
    // Map being iterated.
    for (const edge of [...this.edges.values()]) {
      if (edgeTouchesVertex(edge, start.id) || edgeTouchesVertex(edge, end.id)) {
        continue; // shares an endpoint with our new segment: not a real crossing
      }
      const p3 = this.vertices.get(edge.a);
      const p4 = this.vertices.get(edge.b);
      const hit = segSegIntersection(start, end, p3, p4, INTERSECTION_EPSILON);
      if (hit && isStrictlyInterior(hit.t) && isStrictlyInterior(hit.u)) {
        crossings.push({ edge, point: hit.point, t: hit.t });
      }
    }

    // Splitting an existing edge never changes the new edge's OWN parametric
    // position along its own length, so a single upfront sort by t (no
    // iterative re-scanning) is enough to apply the splits in the correct
    // order along the new segment.
    crossings.sort((a, b) => a.t - b.t);

    const chain = [start];
    for (const crossing of crossings) {
      let crossingVertex = this.findVertexNear(
        crossing.point.x,
        crossing.point.y,
        COINCIDENT_VERTEX_EPSILON
      );
      if (!crossingVertex) {
        crossingVertex = this.addVertex(crossing.point.x, crossing.point.y);
        newVertices.push(crossingVertex);
      }

      // The crossed edge might already have been split by an earlier
      // crossing in this same call (if two new crossing points coincided),
      // or might already terminate at this vertex -- only split if it's
      // still intact and doesn't already have this vertex as an endpoint.
      const stillIntact = this.edges.has(crossing.edge.id);
      const alreadyEndpoint = edgeTouchesVertex(crossing.edge, crossingVertex.id);
      if (stillIntact && !alreadyEndpoint) {
        this.removeEdge(crossing.edge.id);
        removedEdges.push(crossing.edge);
        const first = this.addEdgeRaw(crossing.edge.a, crossingVertex.id);
        const second = this.addEdgeRaw(crossingVertex.id, crossing.edge.b);
        if (first) newEdges.push(first);
        if (second) newEdges.push(second);
      }

      chain.push(crossingVertex);
    }
    chain.push(end);

    return chain;
  }

  // Splits any existing edge whose interior passes through `vertex`'s
  // position (a T-junction), skipping edges already incident to it.
  _splitEdgesPassingThrough(vertex, newEdges, removedEdges) {
    // Snapshot into an array first, for the same reason as in
    // _insertSplittingChain: this loop mutates `this.edges` as it splits.
    for (const edge of [...this.edges.values()]) {
      if (edgeTouchesVertex(edge, vertex.id)) continue;
      const p1 = this.vertices.get(edge.a);
      const p2 = this.vertices.get(edge.b);
      if (pointOnSegmentInterior(vertex, p1, p2, COINCIDENT_VERTEX_EPSILON)) {
        this.removeEdge(edge.id);
        removedEdges.push(edge);
        const first = this.addEdgeRaw(edge.a, vertex.id);
        const second = this.addEdgeRaw(vertex.id, edge.b);
        if (first) newEdges.push(first);
        if (second) newEdges.push(second);
      }
    }
  }
}

// Reverses one action returned by `addEdgeWithSplitting` (or the UI's
// isolated-vertex placement, which uses the same { newVertices, newEdges,
// removedEdges } shape): deletes whatever the action added and restores
// whatever it removed. Restoring an edge creates a fresh edge object (a new
// id) between the same two vertices rather than resurrecting the original
// id -- callers that need to compare graph state across an undo should
// compare connectivity (which vertices an edge joins), not edge identity.
//
// This is the UI's Undo. It lives here, not in sketch.js, so it can be
// exercised by the test suite without a DOM/p5 environment -- getting the
// crossing-split reversal right (removedEdges) is exactly the kind of thing
// that's easy to get subtly wrong, per graph.js's own splitting logic above.
export function undoAction(graph, action) {
  for (const edge of action.newEdges) graph.removeEdge(edge.id);
  for (const vertex of action.newVertices) graph.removeVertex(vertex.id);
  for (const edge of action.removedEdges) graph.addEdgeRaw(edge.a, edge.b);
}

export function distance(p, q) {
  return Math.hypot(p.x - q.x, p.y - q.y);
}

function edgeTouchesVertex(edge, vertexId) {
  return edge.a === vertexId || edge.b === vertexId;
}

// Intersection of segments p1-p2 and p3-p4, parameterized as
// p1 + t*(p2-p1) = p3 + u*(p4-p3). Returns { point, t, u } for the crossing of
// any two non-parallel segments (t/u land outside [0,1] if the crossing is
// beyond one segment's extent -- callers decide what range counts). Returns
// null for parallel/collinear segments.
//
// Known simplification: exactly-collinear overlapping segments are not
// specially resolved here (they fall into the "null" branch since the
// denominator is ~0). Full overlap/partial-overlap handling would need a
// separate 1-D interval-overlap branch; out of scope for this pass.
export function segSegIntersection(p1, p2, p3, p4, eps = INTERSECTION_EPSILON) {
  const d1x = p2.x - p1.x;
  const d1y = p2.y - p1.y;
  const d2x = p4.x - p3.x;
  const d2y = p4.y - p3.y;

  const denominator = d1x * d2y - d1y * d2x;
  if (Math.abs(denominator) < eps) return null;

  const dx = p3.x - p1.x;
  const dy = p3.y - p1.y;
  const t = (dx * d2y - dy * d2x) / denominator;
  const u = (dx * d1y - dy * d1x) / denominator;

  return { point: { x: p1.x + t * d1x, y: p1.y + t * d1y }, t, u };
}

function isStrictlyInterior(t, eps = INTERSECTION_EPSILON) {
  return t > eps && t < 1 - eps;
}

// Is `point` on the open interior of segment a-b (not at or beyond an
// endpoint), within `eps`? Used to detect T-junctions.
function pointOnSegmentInterior(point, a, b, eps) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = point.x - a.x;
  const apy = point.y - a.y;

  const lengthSquared = abx * abx + aby * aby;
  if (lengthSquared < eps) return false; // degenerate zero-length edge

  const cross = abx * apy - aby * apx;
  const distanceFromLine = Math.abs(cross) / Math.sqrt(lengthSquared);
  if (distanceFromLine > eps) return false; // not collinear enough

  const t = (apx * abx + apy * aby) / lengthSquared;
  return t > eps && t < 1 - eps;
}
