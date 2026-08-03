# Design: Planar Graph Shape Counter

## Overview

A p5.js sketch where the user draws an undirected planar graph by hand — **Draw Mode** (the default) is pen-tool-style chained click-dragging, with auto-splitting to keep the drawing planar; **Edit Mode** instead lets the user pick up and drag an existing vertex to move or merge it (see `ui.md` for both interaction models in full). The sketch continuously reports two live statistics, recomputed together after every completed action: how many minimal bounded regions ("cells") of each polygon type (triangle, quadrilateral, pentagon, ...) exist in the drawing, and how many ways groups of face-adjacent cells merge into larger simple polygons ("combos").

There are two genuinely hard problems here, and the architecture is built around keeping them isolated and testable:

1. **Face detection** — given a planar straight-line graph, find its minimal bounded faces. Must handle disconnected components, nested (non-touching) components, bridges/dangling edges, and non-convex faces.
2. **Combo detection** — given the faces, find every connected group of 2+ face-adjacent cells whose union is a single simple polygon (no holes, no self-touching), and tally by side count. This is combinatorially explosive in the worst case and needs a soft time budget.

## File structure

```
index.html          canvas + side stats panel (plain HTML/CSS, not p5 DOM elements)
style.css
server.js            zero-dependency static file server (`npm start`)
js/graph.js          data model, geometry helpers, edge-splitting-on-crossing
js/geometry.js       shared pure-geometry helpers (currently: geometric side counting)
js/grid.js           pure snap-grid math (nearest-point snapping, line-family geometry)
js/faces.js          rotation-system face tracing (live cell stats)
js/combos.js         face-adjacency + connected-subset enumeration (live combo stats)
js/tally.js          tally-table DOM rendering (still DOM-touching, no test coverage)
js/interaction.js    pure Draw Mode decision logic + shared interaction-state reset
js/sketch.js          p5 instance-mode sketch, mouse handling, wiring stats to the DOM panel
package.json          "type": "module", test script -> `node --test`, start script -> `node server.js`
test/helpers.js
test/graph.test.js
test/geometry.test.js
test/grid.test.js
test/interaction.test.js
test/faces.test.js
test/combos.test.js
test/history.test.js
test/edit-mode.test.js
```

`graph.js`, `geometry.js`, `grid.js`, `interaction.js`, `faces.js`, and `combos.js` have no dependency on p5 or the DOM at all — they are plain ES modules operating on plain data, so they run identically under Node (for tests) and in the browser (for the real sketch), and are exactly the files exercised by `test/`. `tally.js` sits a step closer to the UI: it builds real DOM nodes (so it isn't Node-testable the way the others are), but still has zero dependency on p5 itself. `sketch.js` is the only file that touches p5 globals.

## Data representation

```js
Vertex = { id, x, y };
Edge = { id, a, b }; // vertex ids; undirected, stored as an ordered pair
```

The `Graph` class (`js/graph.js`) wraps these with an incrementally-maintained adjacency index:

```js
adjacency: Map<vertexId, Map<neighborVertexId, edgeId>>
```

This gives O(1) duplicate-edge and self-loop checks, and is exactly the input the rotation-system algorithm needs (each vertex's neighbor list, ready to sort by angle).

**Half-edge / rotation-system structures are deliberately NOT part of the persistent data model.** They are derived, ephemeral structures rebuilt from scratch by `computeFaces()` on every call. At the target scale (a few hundred vertices/edges), a full O(E log E) rebuild is a few milliseconds. Incremental DCEL maintenance (updating half-edge `next` pointers as edges are added/split) is a well-known source of subtle bugs and isn't worth it here — full recompute after every edit is simpler and safer.

## Module responsibilities

- **`graph.js`** — the `Graph` class (vertices, edges, adjacency), geometry helpers (`distance`, `segSegIntersection`), and `addEdgeWithSplitting(ax, ay, bx, by, snapRadius)`, the single high-level entry point the UI calls when the user completes a drag. Returns `{ newVertices, newEdges, removedEdges }` — including the _original_ edges any crossing/T-junction split removed — so the UI can undo a whole drag as one unit, splits and all. Also `removeVertex(id)`, used by undo, and `moveVertex(vertexId, targetX, targetY, snapRadius)`, Edit Mode's entry point (`ui.md`) — re-threads every edge incident to the moved vertex through `addEdgeWithSplitting` against its new position, or merges the vertex into a different one within snap radius, dropping any edge that would become a self-loop or duplicate. `undoAction(graph, action)` reverses a `moveVertex` result the same way it reverses `addEdgeWithSplitting`'s, via two additional optional fields (`movedVertices`/`removedVertices`, both defaulting to `[]`). Handles vertex snapping, duplicate/self-loop rejection, T-junction splitting, and cascading crossing splits — see `algorithms.md` for the details and pitfalls.
- **`geometry.js`** — `countGeometricSides(points, epsilon)`: given a closed polygon's boundary as cyclic (x, y) points, counts only the genuine corners (non-negligible turn angle), treating a flat 180-degree pass-through point — the shape a T-junction or crossing split leaves behind — as not a side. Shared by `faces.js` (per-cell tally) and `combos.js` (merged-region tally) so neither has to import the other. Also `pointInPolygon(point, polygon)` (standard ray-casting), moved here from what used to be an identical copy-paste in `faces.js`'s nested-component containment check and `test/helpers.js`'s cell-lookup-by-point helper — a real DRY violation, not just a stylistic one, fixed by consolidating into the module both callers already depended on for `countGeometricSides` rather than standing up a third shared module (`refactoring.md` goal 3).
- **`faces.js`** — `computeFaces(graph) -> { cells, histogram }`. Pure function, no mutation. Each `cell` carries its vertex sequence, its ordered half-edge `boundary` (`{from, to, edgeId}[]`, every raw vertex, needed for rendering and because `combos.js` needs that structure to perform edge cancellation), and a `sides` count that's already been through `geometry.js`'s collapse.
- **`combos.js`** — `buildFaceAdjacency(cells)`, `enumerateAndTally(cells, adjacency, budgetMs)`, `testMerge(subsetIds, cells)`. All pure functions over the `cells` array produced by `faces.js`.
- **`grid.js`** — `nearestSquareGridPoint(x, y, spacing)`, `nearestIsomorphicGridPoint(x, y, spacing)`, and `computeLineFamilySegments(angleDeg, perpSpacing, width, height)`: the snap-grid math for both grid styles (axis-aligned "square" and triangular "isomorphic"), plus the line geometry used to render either one. Extracted verbatim from `sketch.js`'s closure — it was already pure, just never testable in isolation while it only existed inline; `test/grid.test.js` now pins it down directly, including two exact-tie cases for `nearestIsomorphicGridPoint`'s tie-break order (real pre-existing behavior, not something a future edit should "clean up"). `sketch.js` still owns the actual `p.line()` calls — this module only computes _where_ the lines and snapped points are.
- **`tally.js`** — `renderTallyTable(tallyBody, cellHistogram, comboHistogram)`: builds the Cells/Combos/Total `<tr>`/`<td>` rows described in `ui.md`'s "Live stats" sections from the two histograms into a given `<tbody>`. Unlike `grid.js`, this extraction is still DOM-touching (it builds real DOM nodes), so it doesn't gain unit-test coverage the way `grid.js`'s did — the win here is single-responsibility separation from `sketch.js`'s interaction/canvas-rendering code, not testability. `sketch.js` still decides _when_ this runs (once per `recomputeAll`, after both histograms are fresh); `tally.js` only decides _how_ the table gets built from them.
- **`interaction.js`** — the one piece of Draw Mode's `mouseReleased` branching (`ui.md`'s states (i)/(ii)) that's cleanly separable from p5/DOM/graph side effects. `decideDrawModeTransition(hasAnchor, releaseOnVertex)` returns which of three outcomes applies, as a plain string — state (i) itself splits into two (select an existing vertex as the anchor, or place an isolated one). The chain anchor never auto-clears: once `hasAnchor` is true the outcome is always `'connect'` regardless of `releaseOnVertex` — connecting into an existing vertex continues the chain exactly like connecting to a fresh point, so `releaseOnVertex` only matters for choosing between (i)'s two sub-cases. "Esc" (handled entirely in `sketch.js`'s `keyPressed`, outside this module) is the only thing that clears the anchor. Everything else in that branching stays in `sketch.js` on purpose: the actual `graph.addEdgeWithSplitting`/`findVertexNear`/`addVertex` calls return real vertex objects with real ids the next anchor depends on, so there's no meaningful pure stand-in for that step. `resetInteraction(state)` zeroes `chainAnchor`/`draggedVertex`/`isDragging` back to neutral (never `drawMode`, which only the mode toggle changes) — replacing what used to be two independently hand-duplicated reset blocks in `undo()`/`clearGraph()`, each carrying its own comment explaining why `isDragging` must go back to `false`; that duplication is exactly what `refactoring.md` flagged as a sign the invariant belonged in one function. Tested in `test/interaction.test.js`: all three `hasAnchor`×`releaseOnVertex` combinations that matter, plus two `resetInteraction` cases (including idempotency).
- **`sketch.js`** — a p5 _instance-mode_ sketch (`new p5((p) => {...})` rather than global `setup()`/`draw()`), which is what lets it live as an ES module and `import` the other files directly. In Draw Mode, mouse handlers implement pen-tool-style chained drag-to-connect with snapping (`ui.md`'s interaction model); toggling Draw Mode off enters Edit Mode, where a press on an existing vertex picks it up and a release commits the move (or merge) via `graph.js`'s `moveVertex`. Both cell and combo stats recompute together after every completed action — a finished drag, a vertex move, an undo, or a clear (`ui.md`) — there's no separate on-demand step. Maintains an action-level `history` list (each entry is exactly one `addEdgeWithSplitting`/`moveVertex`/vertex-placement result) so Undo can reverse a whole drag or move — new vertices, new/removed edges, and any moved/removed vertices — as one atomic step. What used to be four loosely-coupled closure variables (`chainAnchor`, `isDragging`, `draggedVertex`, `drawMode`) is now a single `state` object. Delegates the pure snap-grid math to `grid.js`, the tally-table DOM rendering to `tally.js`, and the one separable piece of its Draw Mode decision logic plus its undo/clear state reset to `interaction.js`, keeping its own code focused on the graph calls and p5 canvas drawing that can't be factored out.

**Geometry ownership is a deliberate three-way split, not accretion (`refactoring.md` goal 4).** `graph.js` (segment-pair math — `segSegIntersection`, and the unexported `pointOnSegmentInterior`/`projectOntoLine` — tuned specifically to `addEdgeWithSplitting`/`moveVertex`'s own splitting tolerances), `geometry.js` (whole-polygon-boundary math for `faces.js`/`combos.js`'s shape analysis), and `grid.js` (lattice math for the drawing-aid grid alone) each hold pure geometry serving a different caller with different needs, and none of the three imports another. That's the same principle `geometry.js`'s own header already applies to itself — why it doesn't merge into `faces.js`/`combos.js` — now extended to cover `grid.js` too. See `graph.js`'s header comment for the full reasoning; not duplicated here beyond this summary.

Keeping `geometry.js`, `grid.js`, `interaction.js`, `faces.js`, and `combos.js` pure and stateless was a deliberate choice made specifically so they could be unit-tested against small hand-built graphs (or, for `grid.js`/`interaction.js`, plain coordinates/state objects) without any canvas/DOM involved — see `test-cases.md`. Given how easy it is to get the half-edge splicing and nesting/hole logic subtly wrong (documented in `algorithms.md`), this separation is what makes the test suite possible at all. `tally.js` is the one extracted module that doesn't fit that same "pure, therefore tested" story — its extraction is worth doing anyway for the same single-responsibility reason, just without the testability payoff.
