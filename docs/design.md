# Design: Planar Graph Shape Counter

## Overview

A p5.js sketch where the user draws an undirected planar graph by hand (click-drag to place vertices and edges). The sketch continuously reports how many minimal bounded regions ("cells") of each polygon type (triangle, quadrilateral, pentagon, ...) exist in the drawing, and — on demand — how many ways groups of face-adjacent cells merge into larger simple polygons ("combos").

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
js/faces.js          rotation-system face tracing (live cell stats)
js/combos.js         face-adjacency + connected-subset enumeration (on-demand combo stats)
js/sketch.js          p5 instance-mode sketch, mouse handling, wiring stats to the DOM panel
package.json          "type": "module", test script -> `node --test`, start script -> `node server.js`
test/helpers.js
test/graph.test.js
test/geometry.test.js
test/faces.test.js
test/combos.test.js
```

`graph.js`, `faces.js`, and `combos.js` have no dependency on p5 or the DOM — they are plain ES modules operating on plain data, so they run identically under Node (for tests) and in the browser (for the real sketch). `sketch.js` is the only file that touches p5 globals or the DOM.

## Data representation

```js
Vertex = { id, x, y }
Edge   = { id, a, b }   // vertex ids; undirected, stored as an ordered pair
```

The `Graph` class (`js/graph.js`) wraps these with an incrementally-maintained adjacency index:

```js
adjacency: Map<vertexId, Map<neighborVertexId, edgeId>>
```

This gives O(1) duplicate-edge and self-loop checks, and is exactly the input the rotation-system algorithm needs (each vertex's neighbor list, ready to sort by angle).

**Half-edge / rotation-system structures are deliberately NOT part of the persistent data model.** They are derived, ephemeral structures rebuilt from scratch by `computeFaces()` on every call. At the target scale (a few hundred vertices/edges), a full O(E log E) rebuild is a few milliseconds. Incremental DCEL maintenance (updating half-edge `next` pointers as edges are added/split) is a well-known source of subtle bugs and isn't worth it here — full recompute after every edit is simpler and safer.

## Module responsibilities

- **`graph.js`** — the `Graph` class (vertices, edges, adjacency), geometry helpers (`distance`, `segSegIntersection`), and `addEdgeWithSplitting(ax, ay, bx, by, snapRadius)`, the single high-level entry point the UI calls when the user completes a drag. Returns `{ newVertices, newEdges, removedEdges }` — including the *original* edges any crossing/T-junction split removed — so the UI can undo a whole drag as one unit, splits and all. Also `removeVertex(id)`, used by undo. Handles vertex snapping, duplicate/self-loop rejection, T-junction splitting, and cascading crossing splits — see `algorithms.md` for the details and pitfalls.
- **`geometry.js`** — `countGeometricSides(points, epsilon)`: given a closed polygon's boundary as cyclic (x, y) points, counts only the genuine corners (non-negligible turn angle), treating a flat 180-degree pass-through point — the shape a T-junction or crossing split leaves behind — as not a side. Shared by `faces.js` (per-cell tally) and `combos.js` (merged-region tally) so neither has to import the other.
- **`faces.js`** — `computeFaces(graph) -> { cells, histogram }`. Pure function, no mutation. Each `cell` carries its vertex sequence, its ordered half-edge `boundary` (`{from, to, edgeId}[]`, every raw vertex, needed for rendering and because `combos.js` needs that structure to perform edge cancellation), and a `sides` count that's already been through `geometry.js`'s collapse.
- **`combos.js`** — `buildFaceAdjacency(cells)`, `enumerateAndTally(cells, adjacency, budgetMs)`, `testMerge(subsetIds, cells)`. All pure functions over the `cells` array produced by `faces.js`.
- **`sketch.js`** — a p5 *instance-mode* sketch (`new p5((p) => {...})` rather than global `setup()`/`draw()`), which is what lets it live as an ES module and `import` the other files directly. Mouse handlers implement drag-to-connect with snapping (`ui.md`'s interaction model), recompute faces after every edge add (live), and trigger `enumerateAndTally` only when the "Find Combos" button is clicked (not live — see `ui.md` for why). Maintains an action-level `history` list (each entry is exactly one `addEdgeWithSplitting`/vertex-placement result) so Undo can reverse a whole drag — new vertices, new edges, and any edges a crossing split removed — as one atomic step.

Keeping `geometry.js`, `faces.js`, and `combos.js` pure and stateless was a deliberate choice made specifically so they could be unit-tested against small hand-built graphs without any canvas/DOM involved — see `test-cases.md`. Given how easy it is to get the half-edge splicing and nesting/hole logic subtly wrong (documented in `algorithms.md`), this separation is what makes the test suite possible at all.
