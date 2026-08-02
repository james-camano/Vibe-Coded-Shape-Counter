# Algorithms

## 1. Face tracing (rotation system / half-edges)

**Construction:**

```
rotation[v] = neighbors of v sorted by increasing atan2(ny - vy, nx - vx),
              tie-break on neighbor id (protects against float jitter when
              two edges leave v at nearly the same angle)

for each edge (a,b): create two directed half-edges he(a->b), he(b->a)

next(u -> v) := v -> w,  where w = the entry immediately BEFORE u
                in rotation[v] (cyclic wraparound)
```

Tracing: follow `next()` from any unvisited half-edge until it returns to the start; each such cycle is a face candidate. Every one of the 2·|E| half-edges belongs to exactly one cycle.

**"Before", not "after" — and this is a real bug that a triangle alone cannot catch.** Every vertex in a triangle has degree 2, and in a 2-element cyclic list "the entry before" and "the entry after" are literally the same entry — so a reference-triangle hand trace passes identically under _either_ rule and proves nothing about which one is correct. The bug only manifests at degree ≥ 3 vertices. An earlier implementation used "after," verified fine on the triangle, then failed on a 2×2 grid: the four unit-square cells traced as a single 8-sided outer boundary (positive area) while the real quadrilaterals traced clockwise (negative area) — exactly backwards. Debug output for that broken version, for reference:

```
cycle len 8  area +8   (the OUTER boundary — wrongly signed positive)
cycle len 4  area -2   x4  (the four real unit squares — wrongly signed negative)
```

Switching "after" to "before" is exactly equivalent to reversing every cycle's traversal direction, which uniformly flips every sign — confirmed by re-deriving the reference triangle below with the corrected rule and checking it still lands on the same convention.

**Sign convention (hand-verified with the corrected rule):** compute the signed area of each cycle's vertex sequence via the shoelace sum `Σ(xᵢyᵢ₊₁ − xᵢ₊₁yᵢ)`. Traced by hand on the reference triangle A(0,0), B(1,0), C(0,1) (degree 2 everywhere, so this rule is identical to "after" here — the real discriminating test was the grid above, not this triangle):

- `rotation[B] = [C, A]`, `rotation[C] = [A, B]`, `rotation[A] = [B, C]`
- Tracing from `C->A`: `next(C->A)=A->B`, `next(A->B)=B->C`, `next(B->C)=C->A` — closes after 3 steps, vertex sequence `[A,B,C]`
- Shoelace sum = `(0·0−1·0) + (1·1−0·0) + (0·0−0·1) = 0+1+0 = 1` → **positive**

The other 3 half-edges (`B->A, A->C, C->B`) trace the complementary cycle, vertex sequence `[B,A,C]`, shoelace sum `= -1` → negative.

**Rule: positive signed area = bounded-face candidate, negative = outer-face-side.** This is implemented as a hardcoded constant checked by a unit test on exactly this triangle (it locks in the convention, even though it can't by itself distinguish "before" from "after" — the grid test in `test/faces.test.js` is what actually exercises the degree-≥3 case).

### Bridges / dangling edges — a real pinch, and the fix for it

At a degree-1 vertex D with sole neighbor B, `rotation[D] = [B]`, so `next(B->D) = D->B` (wraps to itself) — the two half-edges of a dangling edge are always consecutive in the _same_ trace. **Which trace depends on the pendant's angular position, and this is not always harmless.** Worked example: square A(0,0) B(4,0) C(4,4) D(0,4) plus pendant A–P with P=(2,2), placed _inside_ the square's own interior angle at A (between the directions to B at 0° and D at 90°). With the corrected "before" rule, the two traced cycles come out as:

- `[A,B,C,D,A,P]` (shoelace = +32) — the bounded-side candidate, but it **revisits A**
- `[B,A,D,C]` (shoelace = −32) — the clean square, but on the **excluded** (negative) side

Both candidates fail: the positive one isn't simple, and the simple one has the wrong sign. Naively this produces **zero** cells for a plain square with a pendant poking inward — clearly wrong; the square should still count as `{4:1}` regardless of where a stray pendant happens to point.

**Fix: strip bridge detours before checking for pinches or counting sides.** Whenever a half-edge is immediately followed by its own twin in the traced sequence (the exact signature of "went out on a dead-end edge and immediately came back"), that pair contributes nothing to the shape's real boundary and is cancelled. This is implemented as a stack-based scan — push each half-edge, but pop instead of pushing when it's the twin of whatever's on top — which is the same mechanism as matched-parentheses cancellation, and for the same reason: it correctly unwinds arbitrarily deep or _branching_ dangling structure (not just a single pendant edge), because cancelling the innermost (leaf) bounce first exposes the next pair out, which then cancels in turn. A final wraparound cleanup (checking whether the first and last remaining entries are twins of each other) handles the case where the cycle's arbitrary starting point happens to land mid-detour. Re-tracing the worked example above with stripping applied correctly yields `{4:1}`.

**Isolated vertices (degree 0)** never enter `rotation` or the half-edge set at all — ignored entirely by face tracing.

**Rule kept regardless:** after stripping, reject any candidate cycle whose _remaining_ vertex sequence still contains a repeated vertex — that's a genuine pinch (see the combo section below for a verified construction), not a bridge artifact.

### Per-cell side count is geometric, not raw

`cell.sides` is the same `geometry.js` `countGeometricSides` walk used for merged combos (section 2 below), not `cycle.boundary.length`. Reported bug: two rectangles, each drawn (grid-snapped) with an extra point at the midpoint of its top and bottom edge, tallied as hexagons — the raw traced boundary really does have 6 vertices, but two of them (the midpoints) are flat 180-degree pass-through points, not corners a person looking at the screen would count. Any origin for such a point behaves identically here, since the collapse only ever looks at final (x, y) coordinates: a T-junction from `_splitEdgesPassingThrough` (draw-mode vertex-edge intersection, or edit-mode `moveVertex` re-threading onto an existing edge's interior), a crossing split from `_insertSplittingChain` (draw-mode or edit-mode edge-vs-edge crossing), or a plain hand-placed point that happens to land on a straight line. `cell.boundary` itself is untouched (still every raw vertex, in order) — only the reported `cell.sides` is collapsed, exactly mirroring the `cell.boundary` vs. `sides` split `combos.js` already had for merged regions.

### Nested disconnected components — the real gap

If the graph has more than one connected component, sign + simplicity alone are **not sufficient**. Concrete failure case: a small square drawn entirely inside a larger square, no shared vertex between them (two separate connected components). The small square's inward trace is a clean positive-area 4-cycle — correctly a cell. The _big_ square's inward trace is _also_ a clean positive-area 4-cycle by itself — but this is wrong: the true region there is the annulus between the two squares (the big square's interior minus the small square), which is bounded by two separate loops (a hole), not a simple polygon. The per-component algorithm can't see this because there's no half-edge connecting the two components.

**Fix — containment resolution pass, run only when >1 connected component exists (guaranteed no-op for a single component, since a simple bounded cycle can never contain another face within one connected planar subdivision):**

```
compute connected components of the graph (BFS/union-find over adjacency,
  skipping isolated vertices)
for each candidate cycle, compute a representativePoint():
   take the cycle's first boundary edge (p, q)
   mid = midpoint(p, q)
   dir = normalize(q - p)
   left = (-dir.y, dir.x)              // left-hand normal
   return mid + left * epsilon         // epsilon ~ edgeLength * 1e-3
   // (works for concave/near-pinched shapes, unlike a centroid — always lands
   // just inside the polygon relative to *this* edge, regardless of shape)
for each candidate Y, if some other candidate X from a DIFFERENT component has
  representativePoint(X) inside polygon(Y) (ray-casting point-in-polygon):
    exclude Y  -- Y's boundary actually encloses more structure (X sits inside
                  it), so Y is not a minimal simple cell
```

Note it's the **container** (Y) that gets excluded, not the contained cycle (X) — X remains a legitimate minimal cell (assuming nothing is nested inside X in turn). Cost is O(F²·L) worst case; trivial at target scale, and the "only compare across components" restriction keeps it cheap in the common single-component case (skipped entirely).

## 2. Combo enumeration (face-adjacency + connected subsets)

**Face-adjacency graph:** nodes = bounded cells (array index into `cells`); an edge connects two cells iff exactly two distinct cells share a graph edge on their boundary (a bridge edge's both half-edges land in the _same_ cell, so it never creates an adjacency).

**Connected-subset enumeration:** this is Wernicke's ESU (reverse-search) algorithm, generalized to record every connected subset of size ≥2 rather than only fixed-size-k leaves:

```
order nodes by index (canonical, fixed)
for each node v:
   ext = { u in adj[v] : index(u) > index(v) }
   excludedSoFar = {v} ∪ ext
   extend({v}, ext, v, excludedSoFar)

extend(subgraph, extension, root, excludedSoFar):
   if |subgraph| >= 2: processSubset(subgraph)
   remaining = copy(extension)
   for w in extension (snapshot):
      if w not in remaining: continue
      remaining.remove(w)
      newCandidates = { x in adj[w] : index(x) > index(root)
                                       and x not in excludedSoFar }
      nextExt = remaining ∪ newCandidates
      nextExcludedSoFar = excludedSoFar ∪ newCandidates
      extend(subgraph ∪ {w}, nextExt, root, nextExcludedSoFar)
```

Each connected subset is generated exactly once (always rooted at its minimum-index member), avoiding the naive 2ⁿ blow-up of testing every subset.

**`excludedSoFar` must be threaded per-branch, not recomputed fresh per call or shared globally across siblings — this is the part that's easy to get wrong.** An earlier implementation recomputed the exclusion set fresh at each call as just `subgraph ∪ extension` (that call's own pair, nothing inherited). Hand-tracing a 2×2 grid (face-adjacency is a 4-cycle: 0-1, 1-3, 3-2, 2-0) exposed the bug directly: the full 4-cell subset `{0,1,2,3}` was generated **twice** — once via branch order `0→1→2→3`, and again via `0→2→3→1`. The second route reached vertex 1 because, by the time the search was three levels deep into the `0→2→3` branch, its freshly-recomputed exclusion set was just `{0,2,3}`, with no memory that vertex 1 had already been "spoken for" as a sibling at the very first branching decision.

The tempting overcorrection — one mutable exclusion set shared for the _entire_ root's search, only ever growing — is also wrong, just in the other direction: hand-tracing shows it makes the legitimate subset `{0,2,3}` unreachable. Vertex 3 gets marked "used" while exploring the sibling branch through vertex 1 (`0→1→3`), and a shared/global set then refuses to let vertex 2's branch discover 3 again — even though `{0,2,3}` doesn't involve vertex 1 at all and is a perfectly valid, independent connected subset that must be generated once in its own right.

**The correct fix** sits between these: each branch inherits `excludedSoFar` from its parent and extends its _own_ copy by exactly the new candidates it discovers, but that extended copy is never written back to the parent or shared with sibling branches. Concretely: vertex 1, being part of the root's _original_ top-level extension `{1,2}`, is present in `excludedSoFar` from the very start of _every_ branch descending from root 0 — so it's correctly excluded no matter which sibling is explored first, preventing the `{0,1,2,3}` duplicate. Vertex 3, by contrast, is only discovered _within_ a specific branch's own exploration, so each sibling (the one through vertex 1, and the one through vertex 2) is free to discover it independently — which is exactly what lets both `{0,1,3}` and `{0,2,3}` exist as separate, correctly-generated subsets. Verified against a brute-force connected-subgraph enumeration on the 2×2 grid: exactly 9 connected subsets (4 pairs, 4 trios, 1 quad), matching `test/combos.test.js`.

### Merge validity test (the trickiest part)

**Step 1 — cancellation.** Collect every boundary half-edge of every cell in the subset, tagged by owning cell. For a given graph edge, if its two half-edges belong to two _different_ member cells, both cancel (that edge is interior to the merged region).

**Step 2 — splicing (the critical correctness fix).** The wrong instinct: "when `next(he)` is cancelled, keep walking forward in the _same_ cell's boundary past it." **Verified wrong** by hand-tracing two adjacent unit squares sharing edge B–C: that rule produces `A→B` followed by `C→D`, which don't even connect (B≠C) — it skips the neighboring cell's contribution entirely. The correct rule crosses into the _neighboring_ cell via the cancelled edge's twin:

```
mergedNext(he):
   candidate = ownerCell(he).next(he)
   while candidate is cancelled:
       candidate = ownerCell(twin(candidate)).next(twin(candidate))  // hop to neighbor
   return candidate
```

Verified on the two-square example (squares ABCD-left and B-E-F-C-right, sharing edge B–C): `mergedNext(A→B)` → cell1.next = `B→C` (cancelled) → hop to cell2.next(`C→B`) = `B→E` — correct. Full traced boundary: `A→B, B→E, E→F, F→C, C→D, D→A` — 6 vertices, matching a merged rectangle where the two shared-edge endpoints (B and C) remain in the boundary as flat (180°) vertices.

**Superseded design decision (kept here for the record): side-count used to be this raw combinatorial edge count**, deliberately _not_ simplified after merging collinear straight-through vertices — i.e. the two-square example above was reported as a 6-sided "hexagon." **This was wrong from a user's perspective and has been reversed**: a person looking at two merged unit squares sees a plain rectangle, not a hexagon, and reported it as a bug. `sides` is now the _geometric_ corner count — collapse every boundary vertex whose incoming and outgoing edges are collinear (turn ≈ 0) before counting. Concretely, on the example above: B and C are each a flat pass-through (their surviving neighbors, once cancellation removes the shared edge, sit on the same straight line through them), so the corrected side count is 4, not 6.

Implementation (`geometry.js`'s `countGeometricSides`, shared with `faces.js` — see below): once a merge is confirmed `valid` (single cycle, no repeated vertex — see Step 3 below, computed BEFORE this collapse and unaffected by it), walk the cycle's actual (x, y) points (added to each cell's boundary half-edges by `faces.js` specifically so `combos.js` can do this without importing `graph.js`) and, for each point, take the cross product of its incoming and outgoing edge vectors normalized by their lengths — exactly `sin(theta)` of the turn there. A magnitude below `1e-9` (matching this file's existing `AREA_EPSILON`/`ANGLE_EPSILON` convention) means "flat, not a real corner." This check is purely local (each point against its own immediate _raw_ neighbors, never an already-collapsed one), which is sufficient even when several consecutive points lie on the same straight run (e.g. 3+ cells merged in a row) — collinearity between any two vectors on one line holds pairwise, so no cascading pass is needed. A valid merge (the union of ≥2 real, positive-area planar cells) can never collapse below 3 corners: fewer than 3 would mean a doubled line segment, which has zero area.

**Scope, since broadened:** this geometric collapse originally applied only to _merged_ (combo) side-counts, with `faces.js`'s live per-cell tally deliberately left untouched (raw vertex count, T-junction pass-throughs included). That scoping turned out to be exactly the shape of a second, independently reported bug: a single cell whose boundary passes through a T-junction/crossing-split vertex (e.g. two grid-snapped rectangles, each split by a midpoint on its top and bottom edge) was tallied by its raw 6-vertex count as a hexagon, when a person looking at the screen sees a plain rectangle. Fix: pull `countGeometricSides` out into its own module, `geometry.js`, and have `faces.js` call it too — see the per-cell note in section 1 below. `faces.js`'s `cell.boundary` still keeps every raw vertex (rendering, and `combos.js`'s cancellation, both need them); only the reported `cell.sides` is collapsed.

**Step 3 — validity.** Trace the surviving half-edges via `mergedNext` into cycle(s):

- More than one resulting cycle ⇒ **hole** ⇒ reject. (E.g. a ring of cells around one deliberately-excluded center cell: the ring's outer perimeter and the inner perimeter around the hole are two separate cycles.)
- Exactly one cycle, but it revisits a vertex ⇒ **pinch** ⇒ reject.
- Otherwise: valid, tally by the geometric corner count (see above), not `|cycle|`.

### A claimed pinch example that turned out wrong, and the one that's verified

An earlier design draft claimed: "merging 3 of the 4 unit squares in a 2×2 grid (an L-tromino) pinches at the shared center vertex." **I hand-traced this and it's incorrect.** Using squares BL=(0,0)-(1,1), BR=(1,0)-(2,1), TL=(0,1)-(1,2), TR=(1,1)-(2,2), merging {BL,BR,TL} (excluding TR) gives boundary: `(0,0)→(1,0)→(2,0)→(2,1)→(1,1)→(1,2)→(0,2)→(0,1)→(0,0)` — a clean cycle, 8 distinct vertices, **no repeat**, so it's valid (not a pinch). The reason: at the shared center vertex, the 4 cells occupy 4 contiguous angular wedges, and excluding just 1 of the 4 leaves the other 3 as a _single contiguous arc_ — one gap, one pass through the vertex, no pinch. **A pinch requires the excluded cells at a vertex to create two or more separate gaps** in the surviving cells' angular arrangement — one missing wedge is never enough. (This 8-vertex count is the raw combinatorial trace; per the geometric side-count fix above, (1,0) and (0,1) are flat pass-through points, so the reported `sides` for this L-shaped merge is 6, not 8 — the pinch/hole validity reasoning here is unaffected either way.)

**Verified working pinch construction:** needs a vertex where the included cells alternate with excluded ones (≥2 separate gaps), _and_ the included cells still form one connected subset via a path elsewhere. Built on a 4×4 grid (cells indexed `cell(col,row)`, col,row ∈ 0..3), center vertex `(2,2)` is touched by exactly 4 cells: `cell(1,1)` [lower-left quadrant], `cell(2,1)` [lower-right], `cell(1,2)` [upper-left], `cell(2,2)` [upper-right]. Include `cell(1,1)` and `cell(2,2)` (diagonal pair), exclude `cell(2,1)` and `cell(1,2)` (the other diagonal pair) — around vertex `(2,2)` this is an alternating INCL/EXCL/INCL/EXCL pattern, two separate gaps. Connect the two included diagonal cells via a path that avoids both excluded ones: `cell(1,1) → cell(1,0) → cell(2,0) → cell(3,0) → cell(3,1) → cell(3,2) → cell(2,2)`. Full subset (7 cells): `{cell(1,1), cell(1,0), cell(2,0), cell(3,0), cell(3,1), cell(3,2), cell(2,2)}`. At vertex `(2,2)`, cell(1,1) contributes two boundary edges meeting there (one visit) and, _separately_, cell(2,2) contributes its own two boundary edges meeting there (a second, independent visit) — vertex `(2,2)` is genuinely visited twice. This is encoded directly as a `testMerge()` unit test (looking up the specific cells by centroid rather than relying on enumeration order) since constructing it via full enumeration would depend on incidental ordering.

## 3. Time-budget safety valve

```
deadline = performance.now() + budgetMs   // default ~300-500ms
// check every ~200 recursive calls (not every call, to amortize the
// performance.now() syscall cost)
if (++callCounter % 200 === 0 && performance.now() > deadline) {
    truncated = true
    throw BudgetExceeded   // unwind cleanly rather than trying to resume
}
```

Report `{ histogram, truncated, subsetsConsidered, elapsedMs }`. **Guarantee that must hold regardless of truncation:** every combo actually reported passed the full hole/pinch validity check — truncation only ever produces an _incomplete_ list, never an _incorrect_ one.

**Known bias, accepted for v1:** ESU is depth-first per root, so if the budget runs out mid-run, low-index-rooted subsets get explored (possibly exhaustively) while high-index-rooted subsets may never be reached — partial results skew toward "low-id-cell neighborhoods," not a uniform sample. Mitigations (round-robin across roots, or Wernicke's RAND-ESU sampling variant) are deferred; for v1, plain DFS + honest `truncated: true` is acceptable.

## 4. Edge insertion, crossing detection, and splitting (`graph.js`)

- **Duplicate/self-loop rejection** happens first, via the O(1) adjacency lookup, _before_ crossing detection — a fully-overlapping duplicate edge isn't a normal transversal crossing and shouldn't be treated as one.
- **Segment intersection** uses the standard cross-product formula; a near-zero denominator (parallel/collinear) is a separate branch, not silently treated as "no intersection" (which would let full overlaps through undetected). The current implementation detects and safely ignores the collinear-overlap case rather than fully resolving partial overlaps — flagged as a known simplification, not a robustness guarantee.
- **T-junctions** (an edge endpoint landing exactly on another edge's _interior_ — a "vertex-edge intersection") are handled with inclusive parametric bounds, so a release point landing on an existing edge still splits it, rather than leaving a visually-touching but graph-disconnected junction (which would silently corrupt face tracing nearby).

### T-junction splits are snapped exactly onto the crossed line

`pointOnSegmentInterior` (used by `_splitEdgesPassingThrough`, called both from `addEdgeWithSplitting` for a fresh endpoint and from `moveVertex` for the vertex's own new position — i.e. both the draw-mode and edit-mode T-junction paths) is a _tolerance_ check: it accepts a point within `COINCIDENT_VERTEX_EPSILON` (`1e-6`) of the crossed edge's line, not only a point exactly on it. Splitting at the point's own (possibly slightly off-line) coordinates used to leave the two resulting sub-edges not-quite-collinear with each other — usually far too small a deviation to matter, but not always: `geometry.js`'s `countGeometricSides` (section 1/2 above) uses a much tighter, scale-invariant `sin(theta)` tolerance (`1e-9`), and for a T-junction landing near the crossed edge's _own_ endpoint (where the accepted sub-edge can be very short), the resulting turn angle can be pushed arbitrarily higher for the same worst-case positional slop — so no single fixed, reasonable `COLLINEAR_EPSILON` can be loosened enough to paper over every case. Confirmed reproducible (via a stress-testing subagent, exercising the real `addEdgeWithSplitting`/`moveVertex` APIs, not hand-injected coordinates) with an endpoint offset as small as `~2.5e-7` units on a length-1000 edge: `computeFaces` reported a spurious extra side.

**Fix, at the root rather than the symptom:** once `pointOnSegmentInterior` accepts a T-junction, snap the vertex's position exactly onto the crossed edge's infinite line (`projectOntoLine(point, a, b)`) _before_ creating the split — eliminating the sub-epsilon offset entirely rather than trying to out-run it with a looser corner-check tolerance. Safe to mutate the vertex's position in place: at this point in either caller it's the vertex's first and only finalized position for the current operation, and the correction is bounded by `COINCIDENT_VERTEX_EPSILON` (visually imperceptible). This has no effect on the genuine-crossing path (`_insertSplittingChain`'s `segSegIntersection`-based splits): those already place the shared vertex at the mathematically exact intersection of the two lines, so both resulting sub-edge pairs are already collinear with their respective originals to within ordinary double-precision error (~`1e-13`) — nowhere near either epsilon.

**Practical severity note (why this wasn't user-visible despite being real):** mouse/touch-driven coordinates never land within `~1e-7` units of exact collinearity by accident — that's roughly six orders of magnitude finer than the arithmetic drift the app's own crossing-point division produces at realistic canvas scales (0–2000), let alone actual pointer precision. The gap was only reachable via coordinates constructed programmatically. Fixed anyway, rather than left as a documented-but-accepted gap, since the fix is small, contained to one function, and closes the geometric guarantee unconditionally rather than leaving it contingent on input precision.

**A deeper, deliberately-unfixed variant, found while re-verifying the above:** `_splitEdgesPassingThrough` snaps `vertex` once per qualifying edge, in `this.edges` iteration order. If `vertex` happens to be simultaneously within `COINCIDENT_VERTEX_EPSILON` of two _different_ edges' lines at once, the second snap silently overwrites the first, which can retroactively de-collinearize the first split. Confirmed only constructible by hand-placing two edges within about `1e-6` units of each other AND overriding the default `snapRadius` (5) down to something like `1e-9` — under any ordinary `snapRadius`, the app's own vertex-snapping would already have merged two edges that close together before this could arise. Left unfixed: strictly more pathological than the single-T-junction gap above (which itself required programmatic coordinates), and resolving simultaneous multi-edge snaps would add real complexity for a case with no plausible path from normal use.

### `moveVertex`'s multi-neighbor re-threading can leak a transient edge into `removedEdges`, crashing Undo

`moveVertex` re-threads a moved vertex's surviving neighbors one at a time, each through its own `addEdgeWithSplitting` call, against whatever the graph looks like _so far in that same move_ — not a single shared snapshot. A single `addEdgeWithSplitting` call can never reference its own output in `removedEdges` (its crossing scan snapshots `this.edges` once, before any mutation), but `moveVertex`'s loop calls it repeatedly, so a _later_ neighbor's edge can legitimately cross an edge an _earlier_ neighbor's own split created moments earlier in the same move. Concretely: dragging a degree-4 vertex (e.g. a square's crossing-split diagonal center) up past one of the square's own edges re-threads two spokes through that same edge — the first spoke's crossing splits it into two pieces, and the second spoke's own crossing lands on one of those brand-new pieces, splitting an edge that never existed before the move began and was itself just listed in this same action's `newEdges`.

That edge ends up in _both_ `newEdges` (from the first split) and `removedEdges` (torn down again by the second) — an implementation detail of how the move got there, not a real part of the before/after diff. Left in `removedEdges`, `undoAction` — which deletes `newVertices` (including the first split's new crossing vertex) _before_ restoring `removedEdges` — crashes trying to reconnect an edge whose endpoint no longer has an adjacency entry: `TypeError: Cannot read properties of undefined (reading 'set')` in `addEdgeRaw`, leaving the graph partially unwound and the canvas's own mouse handlers broken (the exception aborts `undo()` mid-function, so `recomputeAll()` never runs and `resetInteraction` never re-arms cleanly).

**Fix:** since edge ids are never reused, any id present in both `newEdges` and `removedEdges` at the end of `moveVertex` can only refer to that one transient edge — `cancelTransientEdges` cancels matching ids out of _both_ lists before returning, however many generations of splitting chained together (found reproducible with exactly two generations; the same reasoning generalizes to N). This is a `moveVertex`-only hazard: Draw Mode's `addEdgeWithSplitting` is called once per user action, so it can never see its own prior output within the same call.

**Practical severity note:** unlike the T-junction sub-epsilon gap above, this one needs no exotic coordinates — any vertex with 3+ neighbors, dragged across an edge shared by two or more of its re-threaded spokes, reaches it under completely ordinary mouse-driven use. Caught via manual reproduction (draw a square with both diagonals, drag the diagonals' crossing point past one of the square's own edges in Edit Mode, then Undo), not a stress-testing subagent.

- **Near-coincident vertex dedup**: before creating a new vertex at a computed crossing point, check for an existing vertex within epsilon — including vertices created _earlier in the same insertion operation_, not just pre-existing graph state.
- **Angle-sort tie-break**: neighbor id as secondary sort key, so float jitter in `atan2` for near-identical angles can't nondeterministically flip rotation order between recomputes.
- **Split ordering**: all crossings against the pre-split existing-edge set are computed up front, sorted once by parametric `t` along the new drag segment, and applied in that order — splitting an existing edge doesn't change the new edge's other `t` values, so no iterative re-scan is needed.
- **Full recompute, not incremental**: `computeFaces` is called fresh after every edge add; no incremental DCEL maintenance (see `design.md` for the rationale).
