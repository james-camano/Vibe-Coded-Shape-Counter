# Test Case Catalog

Reference catalog for validating `faces.js`, `combos.js`, and `graph.js`. A representative subset of these is encoded as automated tests in `test/`; the rest are documented here as a checklist for manual/exploratory testing and for extending the suite later.

## 1. Basic named polygons (single bounded face)

Triangle, quadrilateral, pentagon, hexagon, up through at least an octagon — each as a single closed cycle of vertices. Expected: `{n: 1}` for the appropriate n, nothing else. Baseline correctness check for the rotation-system trace and sign convention.

**Collinear pass-through points collapse, for a single cell just as for a combo (see `algorithms.md` §1 "Per-cell side count is geometric").** A quadrilateral drawn (or split, via a T-junction/crossing) with one or more extra collinear points along a side must still tally as `{4: 1}`, not by its raw vertex count — this is the bug this section's regression case (two grid-snapped rectangles, each with a midpoint on the top and bottom edge, wrongly tallied as hexagons) directly encodes. Applies regardless of how the extra point arose: hand-placed on a straight line, a draw-mode vertex-edge T-junction split, an edit-mode `moveVertex` re-thread onto an existing edge, or a crossing split — the collapse only looks at final coordinates.

## 2. Grids / tilings

- **2×2 grid** (4 unit-square cells, 3×3 lattice of points): `{4: 4}`. Also the basic face-adjacency/combo substrate — see §6.
- **Larger grids** (8×8, 15×15/20×20): see §10 (combo time-budget stress).

## 3. Triangulated regions

Fan triangulation of a convex polygon, or a full triangulation (all diagonals) of a convex n-gon in **generic (irregular) position** to avoid accidental concurrent diagonals. Closed-form total bounded-face count for all-diagonals-drawn: `C(n,4) + C(n,2) − n + 1`. Verified values: n=5 → 5+10−5+1=11; n=10 → 210+45−10+1=246; n=12 → 495+66−12+1=550. Good stress test for combo enumeration since many small triangular cells create many connected subsets — see §10.4.

## 4. Non-convex / concave single faces

An L-shape or star-outline drawn as one simple (non-self-intersecting) polygon. Expected: `{n: 1}` where n = vertex count of that cycle. Confirms the rotation-system trace doesn't implicitly assume convexity (it shouldn't — angle-sorting and the sign convention are convexity-agnostic).

## 5. Disconnected components

- **Side-by-side, non-nested**: two separate triangles sharing no vertices. Expected `{3: 2}`.
- **Nested, non-touching (critical case)**: a small square drawn entirely inside a larger square with no shared vertex. There are three real regions of the plane: inside the small square, the annulus between the two squares, and the true unbounded outside. Expected: `{4: 1}` — **only the inner square**. The naive per-component trace would also produce a clean-looking cycle for the outer square by itself; that must be excluded by the containment/nesting resolution pass (see `algorithms.md` §1). Getting `{4: 2}` here is the specific bug this test catches.

## 6. Bridges, dangling edges, isolated vertices

- Triangle plus one pendant edge to a leaf vertex: still `{3: 1}` — the pendant contributes no face and both its half-edges land in the same (excluded, outer-side) trace.
- A tree with no cycles at all: zero bounded faces, no crash.
- An isolated vertex anywhere in the drawing: no effect on any tally, no crash (it never enters the half-edge structure).

## 7. Crossing-heavy drawings (auto-split stress)

- **Single crossing**: the two diagonals of a square. One new vertex at the center, both diagonals split into two edges each; result is 4 triangular cells.
- **Cascading multi-crossing**: one long edge crossing three or more existing edges in sequence — validates that splits are applied in correct parametric order along the new edge.
- **Pentagram-in-pentagon** (the classic Petersen graph rendering): 5 outer pentagon vertices, edges forming both the pentagon and the inner pentagram (the 5 "long diagonal" chords). **Caveat, worth remembering**: the Petersen graph is abstractly non-planar, so this straight-line layout necessarily has ~5 crossings. Auto-splitting converts those into new vertices, producing a different, larger planar graph — not literally "the Petersen graph" anymore. Compute expected faces from the actual post-split drawing (a central pentagon plus 5 point-triangles, plus outer structure), not from Petersen's abstract graph-theoretic properties.
- **K4 or K5 in convex position**: similarly crossing-dense and similarly not abstractly planar in general (K5 is never planar); same caveat applies — treat it as a stress test for the split logic and compute expected results from the actual on-screen post-split graph.

## 8. Duplicate-edge / idempotency and T-junctions

- Dragging between two vertices that are already connected: no-op, no duplicate edge created.
- An edge endpoint released exactly on another existing edge's interior (not near any vertex): should split that edge at the new point (T-junction), not leave a visually-touching but graph-disconnected junction.
- Both draw-mode T-junctions (a fresh edge endpoint landing on an existing edge's interior) and edit-mode T-junctions (dragging an existing vertex, via `moveVertex`, onto an existing edge's interior) leave the split point as a flat collinear pass-through on whichever cell(s) border that edge — live cell/combo side counts must reflect the collapsed geometric count, not the raw post-split vertex count. See §1.

## 9. Numerical / degenerate stress cases

**9.1 Sliver triangle.** A triangle with one very small interior angle (nearly-collinear vertices) — very small but nonzero area. Must not error, must not spuriously split, must not misclassify the outer face.

**9.2 Nearly-parallel crossing edges.** Two long edges crossing at a shallow angle (e.g. a few degrees apart) near the canvas middle. Must still be detected and split correctly, not dropped as "parallel/no intersection."

**9.3 Near-miss (almost-parallel, genuinely non-crossing).** Two long, nearly-collinear segments with a small constant perpendicular offset that never actually cross. The false-positive counterpart to 9.2 — confirms the detector doesn't fire on close-but-non-intersecting segments.

**9.4 Endpoints that almost-but-don't-quite touch.** Test separations at roughly 4px, 5px, and 6px relative to a ~5px snap radius, to confirm the snap cutoff is applied consistently and doesn't leave near-duplicate vertices a fraction of a pixel apart (which would corrupt later face tracing with near-degenerate tiny edges).

**9.5 Very short edge near the drag-vs-click threshold.** A ~2–3px drag (below threshold → isolated vertex, no edge) versus a ~6–7px drag (above threshold → a normal, fully functional short edge).

**9.6 Hub with many edges at tiny angular gaps.** A center vertex with many rim points at small angular spacing (e.g. 24 points at 15° apart, or a harsher variant with several points clustered within a 2° arc), rim closed into a wheel of triangles. Directly stresses the angle-sort step: an unstable sort near the epsilon boundary could misorder two close angles and corrupt the face trace on both sides. Expected: a clean N-spoke closed wheel always gives exactly N triangular faces (`{3: N}`) regardless of clustering, however tight.

**9.7 Mixed-scale drawing.** A ~1000-unit edge and a ~3-unit edge in the same drawing, both crossed by a third edge. Confirms the fixed absolute snap/epsilon tolerance behaves consistently across very different edge-length scales in one graph.

## 10. Large-scale stress cases (combo time-budget)

**10.1 8×8 grid (64 cells).** Live face stats always exact (`{4: 64}`), unaffected by combo truncation. Combo search may or may not complete within budget; every combo actually reported must still be individually valid (real, hole-free, pinch-free) even if the run is truncated — truncation must only ever produce an incomplete list, never an incorrect one.

**10.2 Larger grid (15×15 or 20×20).** Should reliably force truncation. Confirms the time budget actually bounds wall-clock time (no multi-second or indefinite freeze) and that partial results are still returned.

**10.3 Dense triangulated grid (diagonal-split squares).** An 8×8 (or 6×6) grid where each square is additionally split by one diagonal, doubling cell count (128 or 72 small triangles). More, smaller cells per unit area than a plain quad grid — probes where the time-budget threshold sits relative to cell *density*, not just cell count.

**10.4 Large convex n-gon with all diagonals (n=10 or 12).** Combines heavy crossing-cascade load (many simultaneous crossings as diagonals are added) with a large resulting face count (246 or 550 bounded faces per the §3 formula), stressing both the split logic and the combo time budget together. Live face stats must remain exact at these sizes regardless of combo truncation.

## Cross-cutting invariants (check across all cases)

- **Euler's formula** as an independent sanity check: `V − E + F = 2` for a connected post-split graph, or `V − E + F = 1 + C` for C connected components (F counts the single outer face too).
- A bridge/dangling edge never bounds a face by itself.
- Exactly one unbounded face exists per drawing, no matter how many connected components.
- A bounded region with a hole (disjoint boundary loops) is never tallied as a simple n-gon.
- A self-touching ("pinch") merged boundary is never reported as a valid combo.
- Truncated combo results are always a valid *subset* of the true full combo list — never containing an invalid entry, only an incomplete one.
- Live face stats are always exact and completely independent of the combo time budget.
- A cell or combo's reported side count is always the count of genuine (non-negligible-turn) corners, never the raw traced-boundary vertex count — collinear pass-through points, however they arose, are never counted as sides.

## Verified pinch/hole examples (hand-derived, used as actual unit tests)

Two specific claims about pinches were checked by hand during design and turned out to need correction — documented in full in `algorithms.md` §1 and §2:

- A pendant edge drawn into a face's own interior **does** create a genuine pinch in the raw traced boundary (this was verified false in an earlier draft of this document, then found to actually occur once implementation exposed it) — the fix is `faces.js`'s `stripBridgeDetours`, which cancels bridge out-and-back detours before the pinch/side-count checks run. Encoded as `'a dangling pendant edge off a triangle...'` and the inside-pointing variant in `test/faces.test.js`. See `algorithms.md` §1 for the full worked example.
- Merging 3 of 4 unit squares in a 2×2 grid (an L-tromino) does **not** pinch at the shared center vertex — it produces a clean octagon. (An earlier design draft claimed this pinches; verified false by hand-tracing.)

The verified *working* pinch construction — 7 specific cells in a 4×4 grid, chosen so two diagonal cells at a shared vertex are included, their two other neighbors at that vertex excluded, and connectivity maintained via a path around the outside — is described in `algorithms.md` §2 and encoded directly in `test/combos.test.js` via `testMerge()` on that exact cell subset (looked up by centroid, not by enumeration order, since enumeration order is an implementation detail).
