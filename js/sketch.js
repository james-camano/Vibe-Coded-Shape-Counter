// js/sketch.js
//
// p5 entry point: wires the Graph/faces/combos modules to the canvas and the
// DOM side panel described in ui.md. Uses p5 "instance mode" (`new p5(...)`)
// rather than the usual global setup()/draw() functions, because this file
// is loaded as an ES module (`<script type="module">`) -- top-level function
// declarations in a module are scoped to the module, not the window, so p5's
// global mode (which looks for `window.setup`, `window.draw`, etc.) would
// never find them.

import { Graph, undoAction } from './graph.js';
import { computeFaces } from './faces.js';
import { buildFaceAdjacency, enumerateAndTally } from './combos.js';
import {
  nearestSquareGridPoint,
  nearestIsomorphicGridPoint,
  computeLineFamilySegments,
} from './grid.js';
import { renderTallyTable } from './tally.js';
import { decideDrawModeTransition, resetInteraction } from './interaction.js';

const SNAP_RADIUS = 5;
const COMBO_BUDGET_MS = 500;
const VERTEX_DIAMETER = 8;
const GHOST_COLOR = [30, 120]; // translucent version of the real-vertex fill (30)
const GHOST_SNAP_COLOR = [34, 170, 94, 200]; // green: this click will land on an existing vertex
const ANCHOR_HALO_COLOR = [34, 170, 94]; // same green as GHOST_SNAP_COLOR: this vertex is "live"
const ANCHOR_HALO_DIAMETER = VERTEX_DIAMETER + 8;
const DRAGGED_VERTEX_COLOR = [34, 170, 94]; // same green family: this vertex is being dragged

new p5((p) => {
  let graph = new Graph();
  let latestCells = [];
  // Every valid combo found by the last live recompute, each tagged with its
  // own resulting `sides`, member cell indices, and traced boundary -- kept
  // separate from `latestCells` so a "cell" cycle and a "combo" cycle stay
  // distinguishable later (e.g. for rendering them differently).
  let latestCombos = [];

  // Side-count -> occurrence-count, one histogram per cycle kind, combined
  // into the single Cells/Combos/Total tally table on every recompute.
  let cellHistogram = {};
  let comboHistogram = {};

  // One entry per completed user action (a finished drag, or a plain-click
  // vertex placement), so Undo can remove exactly what that action changed --
  // including reversing any crossing/T-junction splits it triggered, not
  // just the brand-new vertices/edges. See ui.md's Undo spec.
  let history = [];

  // The canvas interaction state machine: Draw Mode's pen-tool chaining
  // (ui.md states i/ii/iii) plus Edit Mode's vertex-drag flow, as one
  // object rather than four independent closure variables. Consolidated
  // specifically so undo()/clearGraph() can share a single reset function
  // (resetInteraction(), imported from interaction.js -- a plain function
  // over a plain object, so it's unit-testable without any DOM) instead of
  // each hand-duplicating "which fields must go back to their neutral
  // value, and why". They used to carry near-identical comments explaining
  // the same isDragging-reset invariant twice.
  const state = {
    // Whether dragging on the canvas is currently allowed to create
    // vertices/edges. Toggled from the menu's mode slider or the "M" key;
    // the ghost vertex preview only shows while this is on. Undo/Clear never
    // touch this -- only the toggle itself does.
    drawMode: true,

    // The vertex the next click/drag connects FROM (pen-tool-style
    // chaining). Null means the next action just places a lone vertex, per
    // ui.md's drawing-model states (i)/(ii)/(iii): null -> "place a vertex"
    // (i); once that vertex is placed it becomes the anchor, entering
    // "hold-and-drag connects from here" (ii); pressing M or landing on an
    // existing vertex clears the anchor, returning to (i).
    chainAnchor: null,

    // True between a qualifying mousePressed and its mouseReleased, purely
    // so the rubber-band preview knows whether a drag is actually in
    // progress (as opposed to `p.mouseIsPressed`, which doesn't know if the
    // press started on the canvas rather than the menu).
    isDragging: false,

    // Edit Mode's counterpart to `chainAnchor`: the vertex currently being
    // dragged (null when not dragging one). Set on mousePressed when
    // `!state.drawMode` and the press lands on an existing vertex; the
    // graph itself is untouched until mouseReleased commits the move via
    // graph.moveVertex() -- until then this only drives the live preview
    // (see vertexRenderPos), so dragging never triggers a live recompute,
    // only the commit on release does.
    draggedVertex: null,
  };

  // 'none' | 'square' | 'isomorphic'. Purely a drawing/snapping aid -- never
  // touches the Graph model, so switching or resizing it never changes the
  // drawn shapes.
  let gridType = 'none';
  let gridSpacing = 40;

  let tallyBody, comboStatusEl, undoBtn, clearBtn;
  let gridTypeButtons, gridSpacingSlider, gridSpacingValueEl, gridSpacingGroup;
  let modeToggleBtn, modeContent, gridToggleBtn, gridContent;
  let modeSliderEl, modeOptionDraw, modeOptionEdit, drawModeHint, editModeHint, undoKeyHint;
  let infoBtn, infoModal, infoCloseBtn;

  let canvasElt;

  // Set by mousePressed, consumed by the very next mouseReleased: the id of
  // a vertex this specific press cycle just anchored (see mousePressed's own
  // comment), or null if this press didn't do that (anchor already existed,
  // or press landed on empty space). Deliberately NOT part of `state`/
  // resetInteraction -- it's always freshly overwritten at the start of
  // every mousePressed and consumed by its matching mouseReleased, so there
  // is nothing for Undo/Clear to race against the way there is for
  // isDragging/draggedVertex/chainAnchor (see resetInteraction's own
  // comment for that race).
  let pressAnchoredVertexId = null;

  p.setup = () => {
    const canvas = p.createCanvas(p.windowWidth, p.windowHeight);
    canvas.parent('canvas-holder');
    canvasElt = canvas.elt;

    tallyBody = document.getElementById('tally-body');
    comboStatusEl = document.getElementById('combo-status');
    undoBtn = document.getElementById('undo-btn');
    clearBtn = document.getElementById('clear-btn');
    gridTypeButtons = Array.from(document.querySelectorAll('.grid-type-btn'));
    gridSpacingSlider = document.getElementById('grid-spacing-slider');
    gridSpacingValueEl = document.getElementById('grid-spacing-value');
    gridSpacingGroup = document.getElementById('grid-spacing-group');
    modeToggleBtn = document.getElementById('mode-toggle-btn');
    modeContent = document.getElementById('mode-content');
    gridToggleBtn = document.getElementById('grid-toggle-btn');
    gridContent = document.getElementById('grid-content');
    modeSliderEl = document.getElementById('mode-slider');
    modeOptionDraw = document.getElementById('mode-option-draw');
    modeOptionEdit = document.getElementById('mode-option-edit');
    drawModeHint = document.getElementById('draw-mode-hint');
    editModeHint = document.getElementById('edit-mode-hint');
    undoKeyHint = document.getElementById('undo-key-hint');
    infoBtn = document.getElementById('info-btn');
    infoModal = document.getElementById('info-modal');
    infoCloseBtn = document.getElementById('info-close-btn');

    const undoKeyLabel = /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
    undoKeyHint.textContent = undoKeyLabel;
    document.getElementById('info-undo-key-hint').textContent = undoKeyLabel;

    undoBtn.addEventListener('click', undo);
    clearBtn.addEventListener('click', clearGraph);
    gridTypeButtons.forEach((btn) => {
      btn.addEventListener('click', () => setGridType(btn.dataset.gridType));
    });
    setGridType(gridType);
    gridSpacingSlider.addEventListener('input', () => {
      gridSpacing = Number(gridSpacingSlider.value);
      gridSpacingValueEl.textContent = `${gridSpacing} px`;
    });
    setupPanelToggle(modeToggleBtn, modeContent, 'mode panel');
    setupPanelToggle(gridToggleBtn, gridContent, 'grid panel');
    modeOptionDraw.addEventListener('click', () => setDrawMode(true));
    modeOptionEdit.addEventListener('click', () => setDrawMode(false));
    setDrawMode(state.drawMode);

    infoBtn.addEventListener('click', () => infoModal.showModal());
    infoCloseBtn.addEventListener('click', () => infoModal.close());
    infoModal.addEventListener('click', (event) => {
      if (event.target === infoModal) infoModal.close(); // click landed on the backdrop
    });

    recomputeAll();
  };

  p.windowResized = () => {
    p.resizeCanvas(p.windowWidth, p.windowHeight);
  };

  p.draw = () => {
    p.background(250);
    drawGrid();
    drawGraph();
    if (state.drawMode) {
      drawAnchorHalo();
      drawGhostVertex();
      drawRubberBand();
    } else {
      drawMergeTargetHalo();
    }
  };

  p.keyPressed = (event) => {
    // Don't hijack shortcuts while the info modal is open (e.g. "Escape"/"m"
    // typed while reading it shouldn't silently change canvas state
    // underneath).
    if (infoModal.open) return;

    // Don't hijack shortcuts while a form control in the menu has focus (e.g.
    // a <select> where a stray keystroke is a normal type-to-select action).
    const active = document.activeElement;
    if (active && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName)) return;

    const key = event.key.toLowerCase();

    if (key === 'm') {
      setDrawMode(!state.drawMode);
      return;
    }

    if (key === 'escape') {
      state.chainAnchor = null; // ui.md (ii): break the chain, next action places a lone vertex
      return;
    }

    if (key === 'z' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault(); // don't also trigger the browser's own undo
      undo();
      return;
    }

    if (key === 'backspace') {
      event.preventDefault(); // don't also trigger the browser's back-navigation
      clearGraph();
    }
  };

  p.mousePressed = (event) => {
    // The floating menu panel overlaps the canvas now that the canvas fills
    // the whole window, and p5 listens for mouse events on the whole
    // document -- so clicks on menu controls need to be excluded explicitly,
    // not just by coordinate range.
    if (event.target !== canvasElt) return;
    if (!isInsideCanvas(p.mouseX, p.mouseY)) return;

    if (state.drawMode) {
      state.isDragging = true;
      pressAnchoredVertexId = null;

      // ui.md (i), first sub-case: pressing directly on an existing vertex
      // picks it up as the anchor right away, rather than waiting to see
      // where the release lands -- otherwise dragging away from it before
      // releasing would fall through to "release on empty space" (the
      // second sub-case) and silently place an isolated vertex at the
      // release point instead, discarding the vertex just pressed on. The
      // user still chooses when/where to release; mouseReleased below is
      // still what actually draws the connecting edge.
      if (!state.chainAnchor) {
        const pressedVertex = graph.findVertexNear(p.mouseX, p.mouseY, SNAP_RADIUS);
        if (pressedVertex) {
          state.chainAnchor = pressedVertex;
          pressAnchoredVertexId = pressedVertex.id;
        }
      }
      return;
    }

    // Edit Mode: a press only starts something if it lands on an existing
    // vertex -- Edit Mode never creates new vertices/edges by itself.
    state.draggedVertex = graph.findVertexNear(p.mouseX, p.mouseY, SNAP_RADIUS);
  };

  p.mouseReleased = (event) => {
    // This check must come before the isDragging check below, not after:
    // it's what keeps an Edit Mode drag safe across a Clear/Undo that
    // fires mid-drag (draggedVertex gets reset to null by resetInteraction,
    // so this becomes a no-op) regardless of isDragging's own value, which
    // is Draw Mode's flag and is never set in Edit Mode at all.
    if (state.draggedVertex) {
      finishVertexDrag(event);
      return;
    }

    if (!state.isDragging) return;
    state.isDragging = false;
    if (event.target !== canvasElt) return; // released over the menu: abandon

    const releasePoint = snapPoint(p.mouseX, p.mouseY);

    // If this press just anchored an existing vertex (see mousePressed)
    // and the release resolves back onto that SAME vertex, this was a
    // plain click to select a starting point -- leave it anchored as-is
    // rather than running it through decideDrawModeTransition below, which
    // (now that an anchor exists) would read a same-vertex release as
    // ui.md (iii) and immediately clear the anchor right back off again.
    if (
      pressAnchoredVertexId !== null &&
      releasePoint.onVertex &&
      releasePoint.vertexId === pressAnchoredVertexId
    ) {
      pressAnchoredVertexId = null;
      return;
    }
    pressAnchoredVertexId = null;

    // ui.md states (i)/(ii)/(iii): which operation applies depends only on
    // whether an anchor currently exists and whether the release landed on
    // an existing vertex -- see decideDrawModeTransition's own comment for
    // why that decision is pulled out as a pure, tested function while the
    // actual graph calls below stay here.
    const { op, clearAnchor } = decideDrawModeTransition(
      Boolean(state.chainAnchor),
      releasePoint.onVertex
    );

    if (op === 'connect') {
      // ui.md (ii): hold-and-drag connects from the anchor to wherever this
      // release lands, regardless of where the press started.
      const result = graph.addEdgeWithSplitting(
        state.chainAnchor.x,
        state.chainAnchor.y,
        releasePoint.x,
        releasePoint.y,
        SNAP_RADIUS
      );
      const changedAnything =
        result.newVertices.length > 0 ||
        result.newEdges.length > 0 ||
        result.removedEdges.length > 0;
      if (changedAnything) {
        history.push(result);
      }

      // ui.md (iii): landing on an already-existing vertex ends the chain;
      // otherwise the point this release just placed becomes the new anchor.
      state.chainAnchor = clearAnchor
        ? null
        : graph.findVertexNear(releasePoint.x, releasePoint.y, SNAP_RADIUS);
    } else if (op === 'selectAnchor') {
      // ui.md (i): landing on an existing vertex while unanchored selects it
      // as the anchor -- no vertex/edge is created yet, but the next
      // click/drag can now draw a new edge incident to it.
      state.chainAnchor = graph.findVertexNear(releasePoint.x, releasePoint.y, SNAP_RADIUS);
    } else {
      // ui.md (i): no anchor yet and nothing existing here, so this just
      // places a lone vertex, which becomes the anchor for the next action.
      state.chainAnchor = placeIsolatedVertex(releasePoint);
    }

    recomputeAll();
  };

  // Commits an Edit Mode vertex drag: the graph itself was never touched
  // during the drag (only the live preview was), so this is the one point
  // where the move actually happens -- and the only point where the tally
  // needs to update, per ui.md's Edit Mode spec.
  function finishVertexDrag(event) {
    const vertexId = state.draggedVertex.id;
    state.draggedVertex = null;
    if (event.target !== canvasElt) return; // released over the menu: abandon, no move

    const dropPoint = snapPoint(p.mouseX, p.mouseY, vertexId);
    const result = graph.moveVertex(vertexId, dropPoint.x, dropPoint.y, SNAP_RADIUS);
    const changedAnything =
      result.newVertices.length > 0 ||
      result.newEdges.length > 0 ||
      result.removedEdges.length > 0 ||
      result.movedVertices.length > 0 ||
      result.removedVertices.length > 0;
    if (changedAnything) {
      history.push(result);
    }

    recomputeAll();
  }

  function isInsideCanvas(x, y) {
    return x >= 0 && x <= p.width && y >= 0 && y <= p.height;
  }

  function placeIsolatedVertex(point) {
    const vertex = graph.addVertex(point.x, point.y);
    history.push({ newVertices: [vertex], newEdges: [], removedEdges: [] });
    return vertex;
  }

  // Mirrors setDrawMode's single-source-of-truth pattern for the grid-type
  // buttons: each button's own pressed state is derived from `gridType`
  // rather than toggled independently, so exactly one is ever shown active.
  function setGridType(value) {
    gridType = value;
    for (const btn of gridTypeButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.gridType === value));
    }
    // Line spacing has no visual effect with no grid drawn, so hide it
    // rather than leave a control that silently does nothing.
    gridSpacingGroup.hidden = value === 'none';
  }

  function setDrawMode(value) {
    state.drawMode = value;
    modeSliderEl.classList.toggle('mode-slider--edit', !value);
    modeOptionDraw.setAttribute('aria-pressed', String(value));
    modeOptionEdit.setAttribute('aria-pressed', String(!value));
    drawModeHint.hidden = !value;
    editModeHint.hidden = value;
  }

  function undo() {
    const last = history.pop();
    if (!last) return;

    // The anchor/dragged-vertex may be the very vertex this undo removes --
    // see resetInteraction()'s own comment for why every field but drawMode
    // resets here.
    resetInteraction(state);
    undoAction(graph, last);

    recomputeAll();
  }

  // Shared collapse/expand wiring for every top-level floating panel that
  // has one (Mode, Grid, ...) -- each panel just supplies its own toggle
  // button/content pair and a label for the aria-label text.
  function setupPanelToggle(toggleBtn, content, label) {
    toggleBtn.addEventListener('click', () => {
      const willExpand = content.hidden;
      content.hidden = !willExpand;
      toggleBtn.setAttribute('aria-expanded', String(willExpand));
      toggleBtn.setAttribute('aria-label', willExpand ? `Collapse ${label}` : `Expand ${label}`);
    });
  }

  function clearGraph() {
    graph = new Graph();
    history = [];
    // See resetInteraction()'s own comment: a stale `isDragging === true`
    // would let a mouse-up that started before Clear still complete
    // afterward, silently repopulating the graph Clear was just asked to
    // empty.
    resetInteraction(state);
    recomputeAll();
  }

  // Runs after every completed user action (a finished drag, undo, or
  // clear) -- both cells and combos are now live, recomputed together on
  // every release rather than combos being a separate on-demand step.
  function recomputeAll() {
    recomputeFaces();
    recomputeCombos();
    renderTallyTable(tallyBody, cellHistogram, comboHistogram);
  }

  function recomputeFaces() {
    const { cells, histogram } = computeFaces(graph);
    latestCells = cells;
    cellHistogram = histogram;
  }

  // Combo search runs against whatever cells recomputeFaces just found.
  // `latestCombos` keeps the actual merged cycles (not just the tally), each
  // tagged with its own member cells and boundary -- separate from
  // `latestCells` so a "cell" cycle and a "combo" cycle stay distinguishable
  // for later use (e.g. rendering them differently).
  function recomputeCombos() {
    const adjacency = buildFaceAdjacency(latestCells);
    const result = enumerateAndTally(latestCells, adjacency, COMBO_BUDGET_MS);
    latestCombos = result.combos;
    comboHistogram = result.histogram;

    comboStatusEl.textContent = result.truncated
      ? `Stopped early after checking ${result.subsetsConsidered} combos -- results are partial.`
      : '';
    comboStatusEl.classList.toggle('truncated', result.truncated);
  }

  function drawGraph() {
    p.stroke(60);
    p.strokeWeight(2);
    for (const edge of graph.edges.values()) {
      const a = vertexRenderPos(edge.a);
      const b = vertexRenderPos(edge.b);
      p.line(a.x, a.y, b.x, b.y);
    }

    // While dragging, if the live drag position has snapped onto another
    // vertex, that vertex is the merge target -- both it and the dragged
    // vertex are filled green below, not just the dragged one. They render
    // at the exact same point (the drag has snapped onto the target), so
    // whichever of the two happens to iterate later in graph.vertices and
    // gets drawn "on top" would otherwise silently hide the other one's
    // fill; making both green means the merge indication is correct
    // regardless of that draw-order accident. The moment the drag moves back
    // out of snap range, mergeTargetId goes back to null on the very next
    // frame and the (former) target reverts to its normal fill automatically
    // -- there's no separate "revert" step to get right.
    const dragPos = state.draggedVertex ? vertexRenderPos(state.draggedVertex.id) : null;
    const mergeTargetId = dragPos && dragPos.onVertex ? dragPos.vertexId : null;

    p.noStroke();
    for (const vertex of graph.vertices.values()) {
      const isBeingDragged = state.draggedVertex && vertex.id === state.draggedVertex.id;
      const pos = isBeingDragged ? dragPos : vertexRenderPos(vertex.id);
      const isMergeTarget = vertex.id === mergeTargetId;
      p.fill(...(isBeingDragged || isMergeTarget ? DRAGGED_VERTEX_COLOR : [30]));
      p.circle(pos.x, pos.y, VERTEX_DIAMETER);
    }
  }

  // Both a graph edge's endpoints and a vertex's own render position go
  // through here, so an Edit Mode drag previews its incident edges moving
  // with it for free -- no separate/duplicate edge-drawing path. Returns
  // the live drag-preview position (snapped, possibly onto another vertex
  // -- see snapPoint) for the vertex currently being dragged, else its real
  // stored position. The underlying graph is untouched until the drag
  // commits on release (see finishVertexDrag), so this is purely visual.
  function vertexRenderPos(vertexId) {
    if (state.draggedVertex && vertexId === state.draggedVertex.id) {
      return snapPoint(p.mouseX, p.mouseY, vertexId);
    }
    return graph.vertices.get(vertexId);
  }

  // Follows the pointer as a preview of where the next click/drag will
  // land -- lighter/translucent than a real vertex, and colored green when
  // it's currently sitting on an existing vertex (i.e. this click would
  // connect rather than create).
  function drawGhostVertex() {
    if (!isInsideCanvas(p.mouseX, p.mouseY)) return;

    const ghost = snapPoint(p.mouseX, p.mouseY);
    p.noStroke();
    p.fill(...(ghost.onVertex ? GHOST_SNAP_COLOR : GHOST_COLOR));
    p.circle(ghost.x, ghost.y, VERTEX_DIAMETER);
  }

  // Rings the current chain anchor in green whenever one exists, so it's
  // visible which vertex the next click/drag connects FROM independent of
  // where the cursor currently is -- pairs with the rubber band below, which
  // shows where it currently connects TO. Together the two mean a user never
  // has to click to find out whether they're about to place an isolated
  // point (no anchor, no halo, no rubber band) or draw an edge (anchor
  // haloed, rubber band live).
  function drawAnchorHalo() {
    if (!state.chainAnchor) return;

    p.push();
    p.noFill();
    p.stroke(...ANCHOR_HALO_COLOR);
    p.strokeWeight(2);
    p.circle(state.chainAnchor.x, state.chainAnchor.y, ANCHOR_HALO_DIAMETER);
    p.pop();
  }

  // Edit Mode's counterpart to the anchor halo above: while a vertex is
  // being dragged, if its live position has snapped onto another existing
  // vertex (a merge is imminent on release, not just a move), ring that
  // OTHER vertex in the same green used everywhere else in this UI for "this
  // is about to happen." `vertexRenderPos` already resolves the drag's live
  // snapped position via `snapPoint`, so when `onVertex` is true, `pos.x/y`
  // already sit exactly on the target vertex -- no separate lookup needed.
  // The ring itself is drawn at a larger diameter than either vertex's fill
  // circle, so -- unlike the fill colors, which `drawGraph` separately makes
  // green on BOTH vertices -- it's already immune to whichever of the two
  // overlapping vertices happens to draw on top.
  function drawMergeTargetHalo() {
    if (!state.draggedVertex) return;

    const pos = vertexRenderPos(state.draggedVertex.id);
    if (!pos.onVertex) return;

    p.push();
    p.noFill();
    p.stroke(...ANCHOR_HALO_COLOR);
    p.strokeWeight(2);
    p.circle(pos.x, pos.y, ANCHOR_HALO_DIAMETER);
    p.pop();
  }

  // The rubber-band line runs from the current chain anchor (not the press
  // location -- see ui.md (ii)) and snaps its far end exactly the way a real
  // drop would (existing vertex first, then the grid, if one is active), so
  // the preview never lies about where the edge will land. Shown whenever an
  // anchor exists, not only while a drag is already in progress -- so hovering
  // alone previews whether the next action places a point or draws an edge,
  // rather than only revealing that once the user has already committed to a
  // press.
  function drawRubberBand() {
    if (!state.chainAnchor) return;
    if (!isInsideCanvas(p.mouseX, p.mouseY)) return;

    const endPoint = snapPoint(p.mouseX, p.mouseY);

    p.push();
    p.stroke(150);
    p.strokeWeight(1.5);
    p.drawingContext.setLineDash([5, 5]);
    p.line(state.chainAnchor.x, state.chainAnchor.y, endPoint.x, endPoint.y);
    p.pop();
  }

  // Existing vertices win over the grid: connecting precisely to a vertex
  // that's slightly off-grid (e.g. one created by a crossing split) should
  // never get dragged onto the nearest grid point instead. `onVertex` tells
  // callers (the ghost vertex) whether this landed on an existing vertex, so
  // they can indicate "this click connects" distinctly from "this click
  // starts something new."
  function snapPoint(x, y, excludeVertexId = null) {
    const vertexSnap = graph.findVertexNear(x, y, SNAP_RADIUS, excludeVertexId);
    if (vertexSnap)
      return { x: vertexSnap.x, y: vertexSnap.y, onVertex: true, vertexId: vertexSnap.id };
    if (gridType === 'square')
      return { ...nearestSquareGridPoint(x, y, gridSpacing), onVertex: false };
    if (gridType === 'isomorphic')
      return { ...nearestIsomorphicGridPoint(x, y, gridSpacing), onVertex: false };
    return { x, y, onVertex: false };
  }

  function drawGrid() {
    if (gridType === 'none') return;

    p.push();
    p.stroke(210);
    p.strokeWeight(1);
    p.drawingContext.setLineDash([2, 4]);

    if (gridType === 'square') {
      drawLineFamily(0, gridSpacing);
      drawLineFamily(90, gridSpacing);
    } else if (gridType === 'isomorphic') {
      const rowHeight = (gridSpacing * Math.sqrt(3)) / 2;
      drawLineFamily(0, rowHeight);
      drawLineFamily(60, rowHeight);
      drawLineFamily(120, rowHeight);
    }

    p.pop();
  }

  // Draws every line at `angleDeg`, spaced `perpSpacing` apart perpendicular
  // to that angle, that could possibly cross the canvas. Shared by both grid
  // styles: a square grid is just the 0deg/90deg families, and the
  // isomorphic (triangular) grid is the 0/60/120deg families -- the three
  // edge directions of a triangular lattice. The actual line-family geometry
  // (where each line falls) is pure math and lives in grid.js, tested
  // there; this just turns the resulting segments into p.line() calls.
  function drawLineFamily(angleDeg, perpSpacing) {
    const segments = computeLineFamilySegments(angleDeg, perpSpacing, p.width, p.height);
    for (const s of segments) {
      p.line(s.x1, s.y1, s.x2, s.y2);
    }
  }
});
