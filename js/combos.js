// js/combos.js
//
// On-demand combo detection: finds every connected group of 2+ face-adjacent
// cells whose shared interior edges cancel out to leave a single simple
// polygon (no holes, no self-touching), tallied by resulting side count.
//
// Pure and stateless: operates only on the `cells` array produced by
// `faces.js` (each cell's `.boundary` -- an ordered half-edge list -- is the
// only structure this module needs), using each cell's ARRAY INDEX as its
// canonical id throughout. No import of graph.js or faces.js -- fully
// decoupled from how cells were derived.
//
// See algorithms.md section 2 for the hand-verified reasoning behind the
// trickiest part here (the `mergedNext` splicing rule), including two
// specific claims from an earlier design draft that turned out to be wrong
// on inspection and had to be corrected.

const DEFAULT_BUDGET_MS = 500;
const BUDGET_CHECK_INTERVAL = 200;

// Thrown internally by enumerateAndTally to unwind its recursion cleanly once
// the time budget is exceeded; never escapes the function.
class BudgetExceeded extends Error {}

// Builds the face-adjacency graph: adjacency[i] is the sorted list of cell
// indices that share a graph edge with cell i. A bridge edge's two
// half-edges both land in the SAME cell, so it never creates an adjacency --
// that falls out naturally below without any special-casing.
export function buildFaceAdjacency(cells) {
  const cellsByEdge = new Map(); // edgeId -> Set(cellIndex)

  cells.forEach((cell, cellIndex) => {
    for (const halfEdge of cell.boundary) {
      let owners = cellsByEdge.get(halfEdge.edgeId);
      if (!owners) {
        owners = new Set();
        cellsByEdge.set(halfEdge.edgeId, owners);
      }
      owners.add(cellIndex);
    }
  });

  const adjacency = cells.map(() => new Set());
  for (const owners of cellsByEdge.values()) {
    if (owners.size === 2) {
      const [a, b] = owners;
      adjacency[a].add(b);
      adjacency[b].add(a);
    }
  }

  return adjacency.map((set) => [...set].sort((a, b) => a - b));
}

// Tests whether merging the given set of cells (by index) yields a single
// valid simple polygon, and if so, its side count.
//
// Step 1: cancellation. An edge shared between two DIFFERENT member cells is
// interior to the merged region -- both its half-edges cancel. (A bridge
// edge appearing twice within the SAME member cell is correctly left
// uncancelled: it's not shared with a different cell, so it's genuinely part
// of the merged boundary.)
//
// Step 2: splicing. Walking from a surviving half-edge to the next one in
// the SAME owning cell's boundary is wrong whenever that next position was
// cancelled -- verified by hand-tracing two adjacent unit squares sharing an
// edge, where that naive rule produces two half-edges that don't even
// connect. The correct rule hops into the NEIGHBORING cell via the cancelled
// edge's twin, cascading through any further cancellations at that vertex.
//
// Step 3: validity. More than one resulting cycle means the merge has a hole
// (e.g. a ring of cells around a deliberately-excluded center). A single
// cycle that revisits a vertex means a pinch (verified achievable, but only
// with a specific multi-cell construction -- see algorithms.md section 2;
// a naive "L-tromino" example from an earlier draft turned out NOT to pinch).
// Both checks run on the RAW traced vertex-id sequence, deliberately BEFORE
// any geometric simplification -- they're purely topological properties
// (how many boundary loops, does one revisit a vertex) that collinearity
// never changes, so step 4 below can't affect their outcome either way.
//
// Step 4: side count. The two endpoints of a just-cancelled shared edge
// remain in the traced boundary as flat, 180-degree pass-through points --
// e.g. two merged unit squares keep the shared edge's endpoints as vertices,
// even though a person looking at the screen sees a plain rectangle. Reusing
// the raw edge count here would report that rectangle as a hexagon (this was
// actually a deliberate, documented, and tested design decision at one
// point -- see the old revision of algorithms.md section 2 -- reversed after
// a real user found it counterintuitive). The reported `sides` is instead
// the count of GENUINE corners: walk the validated cycle's actual (x, y)
// points and count only vertices where the turn between the incoming and
// outgoing edge is non-negligible (see `countGeometricSides` below).
//
// NOTE ON SCOPE: this geometric collapse applies only to merged (combo)
// side-counts. `faces.js`'s live per-cell tally is NOT geometrically
// simplified -- a single minimal face that happens to have a collinear
// pass-through vertex on one side (e.g. from a T-junction) still reports its
// raw vertex count. Deliberately scoped this way for now: the reported bug
// was specifically about merged regions, and fixing the live tally too would
// be a separate, broader change to `faces.js` itself.
export function testMerge(subsetIds, cells) {
  const positionKey = (cellIndex, position) => `${cellIndex}:${position}`;

  // Every boundary half-edge of every member cell, tagged with where it came
  // from, keyed by graph edge id so we can find "the other side" of a shared
  // edge in O(1).
  const ownersByEdge = new Map(); // edgeId -> [{cellIndex, position}, ...]
  for (const cellIndex of subsetIds) {
    cells[cellIndex].boundary.forEach((halfEdge, position) => {
      let owners = ownersByEdge.get(halfEdge.edgeId);
      if (!owners) {
        owners = [];
        ownersByEdge.set(halfEdge.edgeId, owners);
      }
      owners.push({ cellIndex, position });
    });
  }

  const cancelled = new Set();
  for (const owners of ownersByEdge.values()) {
    if (owners.length === 2 && owners[0].cellIndex !== owners[1].cellIndex) {
      cancelled.add(positionKey(owners[0].cellIndex, owners[0].position));
      cancelled.add(positionKey(owners[1].cellIndex, owners[1].position));
    }
  }

  function mergedNext(cellIndex, position) {
    let currentCellIndex = cellIndex;
    let currentPosition = (position + 1) % cells[currentCellIndex].boundary.length;

    while (cancelled.has(positionKey(currentCellIndex, currentPosition))) {
      const halfEdge = cells[currentCellIndex].boundary[currentPosition];
      const owners = ownersByEdge.get(halfEdge.edgeId);
      const twin = owners.find((owner) => owner.cellIndex !== currentCellIndex);
      currentCellIndex = twin.cellIndex;
      currentPosition = (twin.position + 1) % cells[currentCellIndex].boundary.length;
    }

    return { cellIndex: currentCellIndex, position: currentPosition };
  }

  // Trace every surviving (non-cancelled) half-edge into its boundary cycle.
  const visited = new Set();
  const cycles = [];
  for (const cellIndex of subsetIds) {
    const boundary = cells[cellIndex].boundary;
    for (let position = 0; position < boundary.length; position++) {
      const startKey = positionKey(cellIndex, position);
      if (cancelled.has(startKey) || visited.has(startKey)) continue;

      const vertexSequence = [];
      let current = { cellIndex, position };
      do {
        const key = positionKey(current.cellIndex, current.position);
        visited.add(key);
        const halfEdge = cells[current.cellIndex].boundary[current.position];
        vertexSequence.push({ id: halfEdge.from, point: halfEdge.fromPoint });
        current = mergedNext(current.cellIndex, current.position);
      } while (positionKey(current.cellIndex, current.position) !== startKey);

      cycles.push(vertexSequence);
    }
  }

  if (cycles.length !== 1) {
    return { valid: false, reason: 'hole' };
  }

  const seenVertices = new Set();
  for (const { id } of cycles[0]) {
    if (seenVertices.has(id)) {
      return { valid: false, reason: 'pinch' };
    }
    seenVertices.add(id);
  }

  return { valid: true, sides: countGeometricSides(cycles[0].map((v) => v.point)), boundary: cycles[0] };
}

const COLLINEAR_EPSILON = 1e-9; // matches faces.js's AREA_EPSILON/ANGLE_EPSILON convention

// Counts genuine corners in a closed polygon given as points in cyclic
// boundary order. A point counts as a corner only if the turn from its
// incoming edge to its outgoing edge is non-negligible; a "flat" (180
// degree) pass-through point -- where cancellation removed a shared edge but
// left its endpoint on the boundary -- does not.
//
// `sinAngle` below is exactly sin(theta) for the turn at `curr` (the cross
// product of the two edge vectors, normalized by their lengths), so this is
// scale-invariant and doesn't need a different tolerance for a tiny merge
// versus a huge one.
//
// Checked purely locally, against each vertex's own immediate RAW neighbors
// -- never an already-collapsed neighbor -- which is sufficient even when
// several consecutive points lie on the same straight run (e.g. 3+ cells
// merged in a row): collinearity between any two vectors on one line holds
// pairwise regardless of how many other points sit on that line, so no
// cascading/iterative pass is needed.
//
// A valid `testMerge` result is always the boundary of >=2 unioned real,
// positive-area planar cells, i.e. a genuine simple polygon enclosing
// positive area -- which can never collapse to fewer than 3 corners (2 or
// fewer corners is only possible for a degenerate doubled line, zero area).
function countGeometricSides(points) {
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

    if (Math.abs(sinAngle) > COLLINEAR_EPSILON) corners++;
  }

  return corners;
}

// Enumerates every connected subset (size >= 2) of the face-adjacency graph
// and tallies the valid merges by side count. This is Wernicke's ESU
// (reverse-search) algorithm: each connected subset is generated exactly
// once, rooted at its minimum-index member, avoiding the naive 2^n blow-up of
// testing every subset. Generalized here from the usual "fixed size k"
// formulation to record every size >= 2 while continuing to grow larger --
// see algorithms.md section 2.
//
// Guarded by a soft time budget: if it fires, the search stops and reports
// `truncated: true`, but everything tallied up to that point has already
// passed the full validity check in `testMerge` -- truncation only ever
// produces an incomplete result, never an incorrect one.
export function enumerateAndTally(cells, faceAdjacency, budgetMs = DEFAULT_BUDGET_MS) {
  const cellCount = cells.length;
  const histogram = {};
  // Every valid merge found, not just its tally -- the actual member cells
  // and traced boundary, so callers can distinguish a "combo" cycle from a
  // plain "cell" cycle later (e.g. to render them differently).
  const combos = [];
  let subsetsConsidered = 0;
  let truncated = false;

  const startTime = performance.now();
  const deadline = startTime + budgetMs;
  let stepCount = 0;

  function checkBudget() {
    stepCount++;
    if (stepCount % BUDGET_CHECK_INTERVAL === 0 && performance.now() > deadline) {
      truncated = true;
      throw new BudgetExceeded();
    }
  }

  function recordSubset(subgraph) {
    subsetsConsidered++;
    const result = testMerge(subgraph, cells);
    if (result.valid) {
      histogram[result.sides] = (histogram[result.sides] || 0) + 1;
      combos.push({ sides: result.sides, cellIndices: [...subgraph], boundary: result.boundary });
    }
  }

  // ExtendSubgraph(V_subgraph, V_extension, root) from ESU. `root` is fixed
  // for an entire outer-loop iteration and is what guarantees uniqueness:
  // every candidate added anywhere in this call tree must have an index
  // greater than root, so a given connected subgraph can only ever be
  // produced starting from its own minimum-index member.
  //
  // `excludedSoFar` is the second half of that uniqueness guarantee, and the
  // part that's easy to get wrong: it must be threaded down and extended
  // along EACH branch's own lineage (starting from root U the root's initial
  // extension), never recomputed fresh from just the current call's
  // (subgraph, extension) pair, and never shared back across SIBLING
  // branches. Recomputing it fresh per call lets the same final subgraph be
  // reached twice -- verified by hand-tracing a 2x2 grid, where {all 4
  // cells} was generated via both 0->1->2->3 and 0->2->3->1, because the
  // second route's exclusion set had no memory that vertex 1 was already
  // spoken for by the first route's sibling branch. Sharing the exclusion
  // set ACROSS siblings instead (one mutable set for the whole root) over-
  // corrects: it wrongly blocks legitimate subsets like {0,2,3} that don't
  // even involve vertex 1, simply because vertex 3 happened to be reached
  // first via the sibling exploring vertex 1. Threading a separate,
  // independently-growing copy down each branch is what makes both cases
  // come out right -- see algorithms.md section 2.
  function extend(subgraph, extension, root, excludedSoFar) {
    checkBudget();
    if (subgraph.length >= 2) recordSubset(subgraph);

    const remaining = new Set(extension);
    for (const w of extension) {
      if (!remaining.has(w)) continue; // already consumed by an earlier branch
      remaining.delete(w);

      // Vertices freshly discovered via w's neighbors join both the next
      // extension set (candidates still available to grow this branch) and
      // the next exclusion set (so they can never be rediscovered as if new
      // by a deeper call down this same branch) -- built together in one
      // pass since every new candidate goes into both.
      const nextExtension = new Set(remaining);
      const nextExcludedSoFar = new Set(excludedSoFar);
      for (const neighbor of faceAdjacency[w]) {
        if (neighbor > root && !excludedSoFar.has(neighbor)) {
          nextExtension.add(neighbor);
          nextExcludedSoFar.add(neighbor);
        }
      }

      extend([...subgraph, w], nextExtension, root, nextExcludedSoFar);
    }
  }

  try {
    for (let root = 0; root < cellCount; root++) {
      const initialExtension = new Set();
      for (const neighbor of faceAdjacency[root]) {
        if (neighbor > root) initialExtension.add(neighbor);
      }
      const initialExcludedSoFar = new Set([root, ...initialExtension]);
      extend([root], initialExtension, root, initialExcludedSoFar);
    }
  } catch (err) {
    if (!(err instanceof BudgetExceeded)) throw err;
  }

  return {
    histogram,
    combos,
    truncated,
    subsetsConsidered,
    elapsedMs: performance.now() - startTime,
  };
}
