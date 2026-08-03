# User Interface

## Drawing model: pen-tool-style chaining with snapping

Drawing is a small state machine over a **chain anchor** — the vertex the next
click/drag connects from. `null` means the next action just places a lone
vertex; once a vertex is placed it becomes the anchor, and it stays the
anchor — through as many connects as the user wants, including landing on
existing vertices — until "Esc" explicitly clears it.

- **(i) No anchor** ("Esc mode" — either just cleared by "Esc" or the very
  start of a drawing):
  - **Pressing directly on an existing vertex anchors it immediately**, on
    the press itself rather than waiting to see where the release lands —
    the pen tool picks up its next stroke from there, and the user chooses
    when and where to release. Releasing anywhere (empty space or another
    existing vertex) draws an edge from that vertex to the release point and
    continues the chain from there, same as (ii); releasing back on that
    same vertex (no real drag happened) is a no-op click that just leaves it
    anchored, ready for a separate action to extend from it.
  - **Pressing on empty space**: the outcome is instead decided by where the
    _release_ lands. Releasing on an existing vertex selects it as the
    anchor directly, with no vertex/edge created — the point originally
    pressed is discarded, and this becomes the starting point for the next
    click/drag. Releasing on empty space places a new lone vertex there,
    which becomes the new anchor.
- **(ii) An anchor exists**: hold-and-drag is the default, like the pen tool
  in InDesign — press anywhere (not necessarily on the anchor) and release
  anywhere; an edge is drawn from the anchor to the release point, snapping
  to an existing vertex within the snap radius, or to the grid if one is
  active, or else creating a new vertex there. The release point becomes the
  new anchor regardless of whether it was empty space or an existing
  vertex — connecting into other geometry does **not** end the chain, the
  same as connecting to a fresh point. If that edge would duplicate one that
  already exists, it's a no-op (graph.js's own dedup), but the anchor still
  moves to the release point exactly the same way, so a coincident
  edge/vertex attempt never gets stuck. The chain keeps going, however many
  connects the user makes, until they explicitly end it.
- **Pressing "Esc"** clears the anchor at any time, returning to (i) for the
  next action (e.g. to start an unconnected new vertex without lifting a
  finger off the chain you were just drawing). This is the **only** way a
  chain ends — nothing about where you click or what you connect to ends it
  on its own.
- **Snap radius**: ~5px around a vertex, used for both ends of a drag.
- Undo and Clear both reset the anchor to `null`, since either can remove the
  vertex the anchor was pointing at.
- **Visual anchor feedback**: whenever an anchor exists, it's ringed with a
  green halo, and a dashed rubber-band line follows the cursor from the
  anchor to wherever the next click/drag would land — both shown just from
  hovering, not only once a drag is already in progress. No halo and no
  rubber band means (i): the next click places an isolated point. Halo plus
  rubber band means (ii): the next click/drag draws an edge and the chain
  continues from there.

## Edit Mode: dragging existing vertices

Edit Mode is the complement of Draw Mode — the same toggle, off instead of
on. It never creates a vertex or edge from a click on empty space; the only
thing it does is let the user pick up an existing vertex and drag it, which
can change the graph's topology (not just redraw the same shapes in a new
position):

- **Press on an existing vertex** to pick it up. The drag is purely a live
  preview — the vertex (and, since edges are just lines between vertex
  positions, every edge touching it) visually follows the cursor, snapped
  the same way a normal drag snaps (existing vertex first, then the grid, if
  one is active). The underlying graph is untouched until release. The
  vertex is filled green for the duration of the drag, reverting to its
  normal fill the moment it's released.
- **Releasing on empty space** commits the vertex to that position. Every
  edge that was incident to it is re-threaded through the same
  crossing/T-junction splitting `graph.js` already uses for normal drawing,
  so a move that makes one of its edges cross another (or land on some other
  edge's interior) splits exactly the way freshly drawing that edge would.
- **Releasing on/near another existing vertex merges the two**: the dragged
  vertex is deleted and its edges are re-pointed onto the target vertex
  instead — except an edge that would become a **self-loop** (dragged onto
  one of its own neighbors) or a **duplicate** (the target is already
  connected to that neighbor) is dropped rather than recreated, per "delete
  any edge that becomes coincident with another." Whenever the drag's live
  position has snapped onto that other vertex, it's ringed with the same
  green halo Draw Mode uses for its chain anchor, so it's clear a release
  would merge rather than just move — the halo disappears the moment the
  drag moves back off it.
- **Releasing off-canvas** (e.g. over the menu) abandons the drag: the
  vertex snaps back to wherever it actually was, no graph change.
- The tally table only updates once, on release/commit — not live during the
  drag itself, so dragging stays smooth regardless of graph size.
- Undo reverses a move exactly like any other edit: a plain move restores
  the vertex's old position, a merge restores the deleted vertex (including
  whatever it takes to reconnect its original edges).

## Keeping the drawing planar

Every completed edge is checked against all existing edges for crossings. Each crossing splits **both** the new edge and the existing edge it crosses, inserting a new vertex at the intersection point. If the new edge crosses multiple existing edges, splits are applied in order along the new edge (sorted by parametric position), so the drawing is always a strict planar straight-line embedding — true crossings never persist in the underlying graph.

This has a real consequence worth remembering when testing: drawing the classic 2D layout of a graph that's abstractly non-planar (e.g. the usual pentagram-in-pentagon rendering of the Petersen graph, or K4/K5 with vertices in convex position) does **not** preserve that abstract graph. The crossings get auto-split into new degree-4 vertices, producing a different, larger planar graph. Face counts should be computed from what's actually on screen after splitting, not from the abstract graph's theoretical properties.

## Live stats: cell tally

Recomputed after every completed action (a finished drag, a vertex move, an undo, or a clear) — cheap enough to run every time, since a full face recompute at a few hundred vertices/edges is milliseconds. Shows counts per polygon type: triangle, quadrilateral, pentagon, hexagon, etc.

## Live stats: combo tally

Recomputed alongside the cell tally after every completed action (a finished drag, a vertex move, an undo, or a clear) — no separate button. The combo search (connected-subset enumeration over the face-adjacency graph) is combinatorially expensive in the worst case, so it still runs under a soft time budget; if it doesn't finish, the panel shows a **partial/truncated indicator** rather than freezing the UI or silently under-reporting without saying so. Results are tallied by resulting side-count, same categories as the live cell panel.

Internally, each valid merge found is kept as its own record (member cell indices, resulting side count, and traced boundary) rather than only a tally count, separately from the cell list -- so a "cell" cycle and a "combo" cycle remain distinguishable for later use (e.g. rendering them differently).

## Other controls

- **Undo** — reverses the most recent completed action as a unit: a Draw Mode drag (the vertex/edge it added, plus any crossing-splits it triggered), or an Edit Mode vertex move/merge (see above).
- **Clear** — resets the whole graph.
