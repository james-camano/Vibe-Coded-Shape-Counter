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
//
// Geometry ownership, made deliberately rather than left to accrete (see
// docs/refactoring.md goal 4): this file, geometry.js, and grid.js each hold
// pure geometry, and none of them import each other. That's not oversight --
// each serves a different caller with different needs, the same principle
// geometry.js's own header already applies to itself:
//   - segSegIntersection/pointOnSegmentInterior/projectOntoLine (below) exist
//     ONLY to keep addEdgeWithSplitting/moveVertex's planar-splitting
//     correct. The latter two aren't even exported -- nothing outside this
//     file's own splitting algorithm has ever needed them. Their epsilons
//     (INTERSECTION_EPSILON, and pointOnSegmentInterior's own looser 1e-6
//     tolerance -- see CLAUDE.md) are tuned specifically for THIS algorithm's
//     tradeoffs, not a general-purpose default; folding them into geometry.js
//     would falsely imply they should share a tolerance with
//     countGeometricSides' unrelated 1e-9, when the two are deliberately
//     different for reasons specific to each.
//   - geometry.js's countGeometricSides/pointInPolygon operate on whole
//     polygon boundaries for faces.js/combos.js's shape-analysis needs, a
//     different shape of problem (a closed cyclic point list) from this
//     file's pairwise segment tests.
//   - grid.js's lattice math (nearest-point snapping, line-family geometry)
//     serves sketch.js's drawing-aid/snapping UI alone and has nothing to do
//     with keeping the underlying graph planar.
// Merging any pair would add a cross-module dependency that doesn't exist
// today, for functions that already have exactly the caller they need.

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
  // at computed crossing points. `excludeId`, if given, skips that vertex --
  // needed by moveVertex, whose target vertex is still sitting at its OLD
  // position in this map while a drag is in progress, so without exclusion a
  // vertex that's barely moved would trivially "snap to itself."
  findVertexNear(x, y, radius = DEFAULT_SNAP_RADIUS, excludeId = null) {
    let closest = null;
    let closestDistance = Infinity;
    for (const vertex of this.vertices.values()) {
      if (vertex.id === excludeId) continue;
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

  // Recreates a vertex with an EXPLICIT id rather than the next
  // auto-incremented one. Used only by undoAction, to bring back a vertex
  // that moveVertex's merge branch deleted -- the removedEdges undoAction
  // also restores still reference that vertex's original id, so it has to
  // exist again, under that same id, before those edges are re-added.
  _restoreVertex(id, x, y) {
    const vertex = { id, x, y };
    this.vertices.set(id, vertex);
    this.adjacency.set(id, new Map());
    if (id >= this._nextVertexId) this._nextVertexId = id + 1;
    return vertex;
  }

  // Edge counterpart to _restoreVertex: brings back an edge under its
  // ORIGINAL id. Undo has to preserve edge identity, not just connectivity:
  // OLDER history entries still name this edge by id in their own
  // newEdges, so restoring it under a fresh id would make undoing one of
  // those older actions silently fail to remove it, leaving a stale
  // duplicate/crossing edge on the canvas. Ids are never reused otherwise
  // (_nextEdgeId only grows), so the original id is always free here.
  _restoreEdge(id, aId, bId) {
    if (aId === bId || this.hasEdgeBetween(aId, bId)) return null;
    const edge = { id, a: aId, b: bId };
    this.edges.set(id, edge);
    this.adjacency.get(aId).set(bId, id);
    this.adjacency.get(bId).set(aId, id);
    if (id >= this._nextEdgeId) this._nextEdgeId = id + 1;
    return edge;
  }

  // Places a lone vertex at (x, y) (Draw Mode's click with no chain anchor),
  // or returns the existing vertex within `snapRadius`. A vertex placed on an
  // existing edge's interior splits that edge, same as a drawn endpoint
  // landing there would -- otherwise it would sit visually on the edge while
  // being topologically disconnected from it. Returns the vertex plus an
  // undoable { newVertices, newEdges, removedEdges } action.
  placeVertex(x, y, snapRadius = DEFAULT_SNAP_RADIUS) {
    const existing = this.findVertexNear(x, y, snapRadius);
    if (existing) {
      return { vertex: existing, action: { newVertices: [], newEdges: [], removedEdges: [] } };
    }
    const vertex = this.addVertex(x, y);
    const newEdges = [];
    const removedEdges = [];
    this._splitEdgesPassingThrough(vertex, newEdges, removedEdges);
    return { vertex, action: { newVertices: [vertex], newEdges, removedEdges } };
  }

  // Edit Mode's entry point: moves vertex `vertexId` to (targetX, targetY),
  // or -- if that lands within `snapRadius` of a DIFFERENT existing vertex --
  // merges it into that vertex instead. Either way, every incident edge is
  // re-threaded through _threadEdge (the same insertion path fresh drawing
  // uses) between the moved/surviving vertex and each neighbor, passed
  // directly as vertex objects -- never re-resolved by coordinates, which
  // could snap to a different nearby vertex. Any crossing, T-junction,
  // pass-through vertex, or collinear overlap the move introduces is handled
  // exactly as in normal drawing, with no separate geometry code here.
  // `snapRadius` only governs the merge-target lookup. Two edges that share
  // the moved vertex as an endpoint never register as "crossing" each other
  // (the crossing search skips edges touching either endpoint of the
  // segment being inserted), so a vertex's own fan of incident edges can
  // never falsely split against itself.
  //
  // Merging drops, rather than recreates, any edge that would become a
  // self-loop (merging onto one of the vertex's own neighbors) or a
  // duplicate (merging onto a vertex already connected to one of its
  // neighbors) -- this is the "coincident edges get deleted" merge rule.
  //
  // Returns a superset of addEdgeWithSplitting's { newVertices, newEdges,
  // removedEdges } shape, plus movedVertices/removedVertices, so undoAction
  // can reverse a move exactly like any other edit.
  moveVertex(vertexId, targetX, targetY, snapRadius = DEFAULT_SNAP_RADIUS) {
    const vertex = this.vertices.get(vertexId);
    const fromX = vertex.x;
    const fromY = vertex.y;

    if (targetX === fromX && targetY === fromY) {
      // Didn't actually move -- e.g. a plain click that picked the vertex up
      // and put it back down without dragging. No-op, so this doesn't churn
      // edge ids or push a no-op entry onto the UI's undo history.
      return {
        newVertices: [],
        newEdges: [],
        removedEdges: [],
        movedVertices: [],
        removedVertices: [],
      };
    }

    const newVertices = [];
    const newEdges = [];
    const removedEdges = [];
    const movedVertices = [];
    const removedVertices = [];

    // Snapshot BEFORE mutating -- removeEdge below shrinks the adjacency map
    // we'd otherwise be iterating live. Every incident edge has to come down
    // first regardless of which branch follows: a still-attached edge can't
    // be re-threaded.
    const neighborEntries = [...this.adjacency.get(vertexId)]; // [[neighborId, edgeId], ...]
    for (const [, edgeId] of neighborEntries) {
      removedEdges.push(this.edges.get(edgeId));
      this.removeEdge(edgeId);
    }

    const mergeTarget = this.findVertexNear(targetX, targetY, snapRadius, vertexId);

    if (mergeTarget) {
      removedVertices.push({ id: vertex.id, x: fromX, y: fromY });
      this.removeVertex(vertexId); // already edge-less at this point

      for (const [neighborId] of neighborEntries) {
        if (neighborId === mergeTarget.id) continue; // would self-loop on the target: drop
        if (this.hasEdgeBetween(mergeTarget.id, neighborId)) continue; // would duplicate: drop
        const neighbor = this.vertices.get(neighborId);
        this._threadEdge(mergeTarget, neighbor, newVertices, newEdges, removedEdges);
      }

      return {
        newVertices,
        ...cancelTransientEdges(newEdges, removedEdges),
        movedVertices,
        removedVertices,
        survivor: mergeTarget,
      };
    }

    vertex.x = targetX;
    vertex.y = targetY;
    movedVertices.push({ id: vertex.id, fromX, fromY });

    // T-junction at the vertex's OWN new position -- needed even when it has
    // no neighbors at all (an isolated vertex dragged onto another edge's
    // interior), which the neighbor-reconnection loop below would never
    // reach in that case.
    this._splitEdgesPassingThrough(vertex, newEdges, removedEdges);

    for (const [neighborId] of neighborEntries) {
      const neighbor = this.vertices.get(neighborId);
      this._threadEdge(vertex, neighbor, newVertices, newEdges, removedEdges);
    }

    return {
      newVertices,
      ...cancelTransientEdges(newEdges, removedEdges),
      movedVertices,
      removedVertices,
      survivor: vertex,
    };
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
      // Degenerate drag: both endpoints resolved to the same vertex. If that
      // vertex is brand new and landed on an edge, it still has to split it.
      this._splitEdgesPassingThrough(start, newEdges, removedEdges);
      return { newVertices, newEdges, removedEdges };
    }

    this._threadEdge(start, end, newVertices, newEdges, removedEdges);

    // Both endpoints' T-junction splits can chain: if start AND end both
    // land inside the same existing edge (drawing a short segment along the
    // middle of a longer one), start's split creates an edge that end's
    // split then immediately tears down again. That edge references a
    // vertex created by this same call, so leaving it in removedEdges makes
    // undoAction try to restore it after deleting its endpoint -- see
    // cancelTransientEdges.
    return { newVertices, ...cancelTransientEdges(newEdges, removedEdges) };
  }

  // Inserts a straight edge between two EXISTING vertices, keeping the
  // embedding planar: splits any edge whose interior either endpoint lands
  // on (T-junction), splits any edge the segment crosses, connects through
  // any existing vertex the segment passes exactly over, and reuses (never
  // duplicates) any existing edge it runs collinearly along. Shared by
  // addEdgeWithSplitting and moveVertex, so a re-threaded edge always
  // connects to the exact vertex it started from, rather than re-resolving
  // that vertex by coordinates (which could snap to a different nearby one).
  _threadEdge(start, end, newVertices, newEdges, removedEdges) {
    // A newly-created endpoint might land exactly on the interior of an
    // existing edge (a T-junction) rather than passing through it as a
    // crossing -- split that edge now, otherwise the graph ends up with a
    // junction that's visually touching but topologically disconnected,
    // which would silently corrupt face tracing nearby. This also makes any
    // collinear edge overlapping the new segment end exactly at start/end,
    // so its remaining endpoints are all picked up as pass-through vertices
    // by _insertSplittingChain below.
    for (const vertex of [start, end]) {
      this._splitEdgesPassingThrough(vertex, newEdges, removedEdges);
    }

    if (this.hasEdgeBetween(start.id, end.id)) return; // duplicate drag: no-op

    const chain = this._insertSplittingChain(start, end, newVertices, newEdges, removedEdges);

    for (let i = 0; i < chain.length - 1; i++) {
      // addEdgeRaw returns null for a duplicate, which is exactly how a
      // stretch of the new segment running along an existing collinear edge
      // reuses that edge instead of overlapping it.
      const edge = this.addEdgeRaw(chain[i].id, chain[i + 1].id);
      if (edge) newEdges.push(edge);
    }
  }

  // Returns the ordered chain of vertices [start, ...stops, end] the new
  // segment (start -> end) should be threaded through, where a stop is
  // either an existing vertex the segment passes exactly over, or a point
  // where it crosses an existing edge's interior (that edge is split there).
  // Crossings are deduplicated against near-coincident vertices, including
  // ones created earlier in this same call.
  _insertSplittingChain(start, end, newVertices, newEdges, removedEdges) {
    const stops = [];

    // Existing vertices lying on the segment's interior. Their incident
    // edges only touch the segment at an endpoint (u = 0 or 1), which the
    // crossing test below deliberately excludes -- so without this pass, a
    // segment drawn straight through an existing vertex (very common with a
    // grid active) would pass over it without connecting, leaving a visual
    // junction the face trace can't see.
    for (const vertex of this.vertices.values()) {
      if (vertex.id === start.id || vertex.id === end.id) continue;
      const t = segmentInteriorParam(vertex, start, end, COINCIDENT_VERTEX_EPSILON);
      if (t !== null) stops.push({ t, vertex });
    }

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
    stops.push(...crossings);
    stops.sort((a, b) => a.t - b.t);

    const chain = [start];
    const pushStop = (vertex) => {
      if (chain[chain.length - 1].id !== vertex.id) chain.push(vertex);
    };
    for (const crossing of stops) {
      if (crossing.vertex) {
        pushStop(crossing.vertex);
        continue;
      }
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

      pushStop(crossingVertex);
    }
    pushStop(end);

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
        // `pointOnSegmentInterior` is a TOLERANCE check (within
        // COINCIDENT_VERTEX_EPSILON of the line), not an exact-collinearity
        // one -- `vertex` itself might sit up to that epsilon off the true
        // line through p1-p2. Left as-is, that tiny offset can make the two
        // resulting split edges fail faces.js/combos.js's much tighter
        // geometric-corner check (geometry.js's COLLINEAR_EPSILON), which
        // would report a spurious extra side for what both this check and
        // the user's eye agree is a straight T-junction. Snapping the
        // vertex exactly onto the line closes that gap at its root, rather
        // than trying to loosen the corner-check epsilon to compensate --
        // see algorithms.md section 4 for why a looser epsilon there can't
        // fully cover this (the gap widens, not narrows, near an edge's own
        // endpoint). Safe to mutate in place: `vertex` is either a
        // brand-new vertex resolved this same call, or the vertex a
        // moveVertex drag just repositioned -- either way this is its
        // first and only finalized position for this operation, and the
        // shift is bounded by COINCIDENT_VERTEX_EPSILON (imperceptible).
        //
        // Known simplification, deliberately not handled: if `vertex` is
        // simultaneously within tolerance of TWO DIFFERENT edges' lines at
        // once, each qualifying edge snaps it in turn, so the LAST one
        // (iteration order over `this.edges`) wins and can retroactively
        // undo an earlier snap's exact collinearity. Confirmed only reachable
        // by hand-crafting two edges within ~1e-6 units of each other and an
        // explicit near-zero snapRadius override -- the default snapRadius
        // (5) already merges anything that close under ordinary use, so this
        // is a deeper, even-less-reachable variant of the single-T-junction
        // gap above, not worth the added complexity of resolving multiple
        // simultaneous snaps.
        const onLine = projectOntoLine(vertex, p1, p2);
        vertex.x = onLine.x;
        vertex.y = onLine.y;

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
// whatever it removed. Restored edges get their ORIGINAL ids back (see
// _restoreEdge) -- older history entries reference them by id, so a fresh
// id would break undoing those older entries.
//
// `removedVertices`/`movedVertices` (both optional, default []) extend this
// to also reverse a moveVertex call: `removedVertices` restores a vertex a
// merge deleted -- with its ORIGINAL id, via `_restoreVertex`, since
// `removedEdges` entries for that vertex still reference that id -- and
// must run before `removedEdges` are re-added. `movedVertices` resets a
// plain (non-merge) move's position, applied last since it just needs the
// vertex to still exist. Actions from before moveVertex existed never carry
// these fields, so this extension changes nothing about undoing them.
//
// This is the UI's Undo. It lives here, not in sketch.js, so it can be
// exercised by the test suite without a DOM/p5 environment -- getting the
// crossing-split reversal right (removedEdges) is exactly the kind of thing
// that's easy to get subtly wrong, per graph.js's own splitting logic above.
export function undoAction(graph, action) {
  for (const edge of action.newEdges) graph.removeEdge(edge.id);
  for (const vertex of action.newVertices) graph.removeVertex(vertex.id);
  for (const vertex of action.removedVertices ?? [])
    graph._restoreVertex(vertex.id, vertex.x, vertex.y);
  for (const edge of action.removedEdges) graph._restoreEdge(edge.id, edge.a, edge.b);
  for (const move of action.movedVertices ?? []) {
    const vertex = graph.vertices.get(move.id);
    if (vertex) {
      vertex.x = move.fromX;
      vertex.y = move.fromY;
    }
  }
}

export function distance(p, q) {
  return Math.hypot(p.x - q.x, p.y - q.y);
}

function edgeTouchesVertex(edge, vertexId) {
  return edge.a === vertexId || edge.b === vertexId;
}

// moveVertex re-threads each surviving neighbor through its own
// _threadEdge call, one neighbor at a time, against whatever the
// graph looks like so far in that SAME move -- so a later neighbor's edge
// can legitimately cross an edge an EARLIER neighbor's own split just
// created a moment ago (e.g. two re-threaded spokes both crossing the same
// pre-existing edge at different points). When that happens, the earlier
// edge shows up in this action's own `newEdges` (from the first call) AND
// its own `removedEdges` (torn down again by the second call's split) --
// an edge that never existed before the move and doesn't exist after it
// either, purely an intermediate rung on the way there. Left in
// `removedEdges`, undoAction would try to restore it after already
// deleting its endpoint (a newVertex from that same first split), crashing
// addEdgeRaw on a vertex with no adjacency entry. Since edge ids are never
// reused, any id present in both lists can only refer to that same
// transient edge, so cancelling matching ids out of BOTH lists is always
// correct, however many generations of splitting chain together.
function cancelTransientEdges(newEdges, removedEdges) {
  const removedIds = new Set(removedEdges.map((edge) => edge.id));
  const newIds = new Set(newEdges.map((edge) => edge.id));
  return {
    newEdges: newEdges.filter((edge) => !removedIds.has(edge.id)),
    removedEdges: removedEdges.filter((edge) => !newIds.has(edge.id)),
  };
}

// Intersection of segments p1-p2 and p3-p4, parameterized as
// p1 + t*(p2-p1) = p3 + u*(p4-p3). Returns { point, t, u } for the crossing of
// any two non-parallel segments (t/u land outside [0,1] if the crossing is
// beyond one segment's extent -- callers decide what range counts). Returns
// null for parallel/collinear segments.
//
// Collinear overlapping segments fall into the "null" branch here (the
// denominator is ~0); _threadEdge resolves them instead, by T-junction-
// splitting at the new segment's endpoints and then threading through every
// existing vertex on it, so the overlapping stretch reuses existing edges.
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
  return segmentInteriorParam(point, a, b, eps) !== null;
}

// Same test as pointOnSegmentInterior, but returns the point's parametric
// position t along a -> b (in (0, 1)) when it passes, or null -- used to
// order pass-through vertices along a new segment.
function segmentInteriorParam(point, a, b, eps) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = point.x - a.x;
  const apy = point.y - a.y;

  const lengthSquared = abx * abx + aby * aby;
  if (lengthSquared < eps) return null; // degenerate zero-length edge

  const cross = abx * apy - aby * apx;
  const distanceFromLine = Math.abs(cross) / Math.sqrt(lengthSquared);
  if (distanceFromLine > eps) return null; // not collinear enough

  const t = (apx * abx + apy * aby) / lengthSquared;
  return t > eps && t < 1 - eps ? t : null;
}

// The closest point to `point` on the infinite line through a-b. Used to
// correct a T-junction vertex that `pointOnSegmentInterior` accepted as
// "close enough" but which isn't exactly on the line, before splitting --
// see the comment at its call site in `_splitEdgesPassingThrough`.
function projectOntoLine(point, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = point.x - a.x;
  const apy = point.y - a.y;

  const lengthSquared = abx * abx + aby * aby;
  const t = (apx * abx + apy * aby) / lengthSquared;

  return { x: a.x + t * abx, y: a.y + t * aby };
}
