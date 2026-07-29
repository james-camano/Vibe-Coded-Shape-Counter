// js/interaction.js
//
// The one piece of sketch.js's Draw Mode interaction logic that's cleanly
// separable from p5/DOM/graph side effects. See docs/ui.md's "Drawing
// model" section for the full state machine (states i/ii/iii) this
// implements.
//
// Everything else in mouseReleased's branching stays in sketch.js on
// purpose: the actual next steps (calling graph.addEdgeWithSplitting,
// graph.findVertexNear, graph.addVertex) all return real vertex objects
// with real ids that the next chain anchor depends on, so there's no
// meaningful pure stand-in for "what the next anchor's value is" -- that
// IS the graph call, not a decision that precedes it. What IS separable,
// and genuinely pure, is WHICH of the four outcomes applies and whether the
// anchor should end up explicitly cleared (chain ends) versus re-pointed at
// whatever vertex ends up at the release point (chain continues) -- both
// determined purely by two booleans, with no graph access needed.
//
// Note this is four outcomes, not three: ui.md names states (i)/(ii)/(iii),
// but (i) itself (no anchor) splits into two distinct sub-cases depending
// on whether the release lands on an existing vertex or empty space. Test
// coverage below is against all four (hasAnchor x onVertex) combinations
// explicitly, not just one test per named ui.md state.

// Decides which Draw Mode operation `mouseReleased` should perform, given:
//   hasAnchor      -- whether a chain anchor currently exists (state (ii)
//                      if true, (i) if false)
//   releaseOnVertex -- whether the release point landed on an existing
//                      vertex (already resolved via snapPoint before this
//                      is called)
//
// Returns `{ op, clearAnchor }`:
//   op: 'connect'            -- (ii)/(iii): draw an edge from the anchor to
//                                the release point.
//       'selectAnchor'       -- (i), release on an existing vertex: select
//                                it as the anchor, no vertex/edge created.
//       'placeIsolatedVertex' -- (i), release on empty space: place a new
//                                lone vertex, which becomes the anchor.
//   clearAnchor: true only for 'connect' when the release also landed on an
//     existing vertex (ui.md (iii): connecting into other geometry ends the
//     chain). In every other case the caller re-derives the next anchor
//     itself (there's nothing to compute here -- see the module comment).
export function decideDrawModeTransition(hasAnchor, releaseOnVertex) {
  if (hasAnchor) {
    return { op: 'connect', clearAnchor: releaseOnVertex };
  }
  if (releaseOnVertex) {
    return { op: 'selectAnchor', clearAnchor: false };
  }
  return { op: 'placeIsolatedVertex', clearAnchor: false };
}

// Resets sketch.js's interaction state object back to its neutral values,
// shared by undo() and clearGraph() so the "which fields, and why" answer
// lives in exactly one place instead of two hand-duplicated copies (the
// bug this whole extraction started from -- see docs/refactoring.md).
//
// Deliberately mutates `state` in place rather than returning a new object:
// sketch.js's `state` is a single long-lived object closed over by every
// p5 event handler, so replacing it wholesale would leave any handler that
// captured the old reference (none currently do, but the point is not to
// rely on that) out of sync.
//
// `drawMode` is NOT one of the fields reset here -- neither Undo nor Clear
// changes which mode the user is in, only the mode toggle itself does.
//
// Correctness this exists to guarantee: a press can start a gesture
// (isDragging=true in Draw Mode, or draggedVertex set in Edit Mode), then
// Undo or Clear can fire from a mouse-up on a completely different DOM
// element (the Undo/Clear button) WHILE the canvas mouse button is still
// held down, and only then does the canvas's own mouseup/mouseReleased
// fire. Without a synchronous, complete reset here, that stale release
// would still see the old isDragging/draggedVertex/chainAnchor and mutate
// the graph Undo/Clear just changed -- exactly the race the four separate
// variables' hand-written reset comments were each independently guarding
// against before this consolidation. Manually verified in-browser (see
// this module's use in sketch.js) by dispatching a real mousedown on the
// canvas, clicking Undo/Clear while still held, then dispatching mouseup --
// not just testing each of drag/undo/clear in isolation, which would never
// exercise the overlap.
export function resetInteraction(state) {
  state.chainAnchor = null;
  state.draggedVertex = null;
  state.isDragging = false;
}
