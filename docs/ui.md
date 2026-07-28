# User Interface

## Drawing model: drag-to-connect with snapping

- **Click-drag from a vertex** draws an edge. A rubber-band line follows the cursor during the drag, snapping to any existing vertex it comes within the snap radius of.
- **Releasing on/near an existing vertex** (within snap radius) connects to that vertex.
- **Releasing on empty space** creates a new vertex at the release point and connects to it.
- **A plain click (no drag) on empty space** drops an isolated vertex — no edge.
- **Snap radius**: ~5px around a vertex, used both for "does this drag start near a vertex" and "does this drag end near a vertex."
- **Drag-vs-click threshold**: a mouse-down/mouse-up pair with movement below a small threshold (matching the snap radius, ~5px) is treated as a plain click, not a zero-length drag.

## Keeping the drawing planar

Every completed edge is checked against all existing edges for crossings. Each crossing splits **both** the new edge and the existing edge it crosses, inserting a new vertex at the intersection point. If the new edge crosses multiple existing edges, splits are applied in order along the new edge (sorted by parametric position), so the drawing is always a strict planar straight-line embedding — true crossings never persist in the underlying graph.

This has a real consequence worth remembering when testing: drawing the classic 2D layout of a graph that's abstractly non-planar (e.g. the usual pentagram-in-pentagon rendering of the Petersen graph, or K4/K5 with vertices in convex position) does **not** preserve that abstract graph. The crossings get auto-split into new degree-4 vertices, producing a different, larger planar graph. Face counts should be computed from what's actually on screen after splitting, not from the abstract graph's theoretical properties.

## Live stats: cell tally

Updated after every edge is added (cheap — full face recompute at a few hundred vertices/edges is milliseconds). Shows counts per polygon type: triangle, quadrilateral, pentagon, hexagon, etc.

## On-demand stats: combo tally

**Deliberately not live** — the combo search (connected-subset enumeration over the face-adjacency graph) is combinatorially expensive in the worst case, and running it after every single edge would make drawing feel laggy on anything beyond small graphs. Instead:

- A **"Find Combos"** button triggers the search.
- The search runs under a soft time budget; if it doesn't finish, the panel shows a **partial/truncated indicator** rather than freezing the UI or silently under-reporting without saying so.
- Results are tallied by resulting side-count, same categories as the live cell panel.

## Other controls

- **Undo** — removes the most recently added vertex/edge (or the most recent drag operation as a unit, including any crossing-splits it triggered).
- **Clear** — resets the whole graph.
