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

const SNAP_RADIUS = 5;
const COMBO_BUDGET_MS = 500;
const VERTEX_DIAMETER = 8;
const GHOST_COLOR = [30, 120]; // translucent version of the real-vertex fill (30)
const GHOST_SNAP_COLOR = [34, 170, 94, 200]; // green: this click will land on an existing vertex

const SHAPE_NAMES = {
  3: 'Triangle',
  4: 'Quad',
  5: 'Pentagon',
  6: 'Hexagon',
};

function shapeName(sides) {
  return SHAPE_NAMES[sides] || `${sides}-gon`;
}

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

  // The vertex the next click/drag connects FROM (pen-tool-style chaining).
  // Null means the next action just places a lone vertex, per ui.md's
  // drawing-model states (i)/(ii)/(iii): null -> "place a vertex" (i); once
  // that vertex is placed it becomes the anchor, entering "hold-and-drag
  // connects from here" (ii); pressing M or landing on an existing vertex
  // clears the anchor, returning to (i).
  let chainAnchor = null;

  // True between a qualifying mousePressed and its mouseReleased, purely so
  // the rubber-band preview knows whether a drag is actually in progress
  // (as opposed to `p.mouseIsPressed`, which doesn't know if the press
  // started on the canvas rather than the menu).
  let isDragging = false;

  // Edit Mode's counterpart to `chainAnchor`: the vertex currently being
  // dragged (null when not dragging one). Set on mousePressed when
  // `!drawMode` and the press lands on an existing vertex; the graph itself
  // is untouched until mouseReleased commits the move via
  // graph.moveVertex() -- until then this only drives the live preview
  // (see vertexRenderPos), so dragging never triggers a live recompute,
  // only the commit on release does.
  let draggedVertex = null;

  // 'none' | 'square' | 'isomorphic'. Purely a drawing/snapping aid -- never
  // touches the Graph model, so switching or resizing it never changes the
  // drawn shapes.
  let gridType = 'none';
  let gridSpacing = 40;

  // Whether dragging on the canvas is currently allowed to create
  // vertices/edges. Toggled from the menu checkbox or the "D" key; the ghost
  // vertex preview only shows while this is on.
  let drawMode = true;

  let tallyBody, comboStatusEl, undoBtn, clearBtn;
  let gridSelect, gridSpacingSelect;
  let menuToggleBtn, menuContent;
  let drawModeCheckbox, drawModeHint, editModeHint, undoKeyHint;

  let canvasElt;

  p.setup = () => {
    const canvas = p.createCanvas(p.windowWidth, p.windowHeight);
    canvas.parent('canvas-holder');
    canvasElt = canvas.elt;

    tallyBody = document.getElementById('tally-body');
    comboStatusEl = document.getElementById('combo-status');
    undoBtn = document.getElementById('undo-btn');
    clearBtn = document.getElementById('clear-btn');
    gridSelect = document.getElementById('grid-select');
    gridSpacingSelect = document.getElementById('grid-spacing-select');
    menuToggleBtn = document.getElementById('menu-toggle-btn');
    menuContent = document.getElementById('menu-content');
    drawModeCheckbox = document.getElementById('draw-mode-checkbox');
    drawModeHint = document.getElementById('draw-mode-hint');
    editModeHint = document.getElementById('edit-mode-hint');
    undoKeyHint = document.getElementById('undo-key-hint');
    undoKeyHint.textContent = /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';

    undoBtn.addEventListener('click', undo);
    clearBtn.addEventListener('click', clearGraph);
    gridSelect.addEventListener('change', () => {
      gridType = gridSelect.value;
    });
    gridSpacingSelect.addEventListener('change', () => {
      gridSpacing = Number(gridSpacingSelect.value);
    });
    menuToggleBtn.addEventListener('click', toggleMenu);
    drawModeCheckbox.addEventListener('change', () => {
      setDrawMode(drawModeCheckbox.checked);
    });
    setDrawMode(drawMode);

    recomputeAll();
  };

  p.windowResized = () => {
    p.resizeCanvas(p.windowWidth, p.windowHeight);
  };

  p.draw = () => {
    p.background(250);
    drawGrid();
    drawGraph();
    if (drawMode) drawGhostVertex();
    if (drawMode && chainAnchor && isDragging) drawRubberBand();
  };

  p.keyPressed = (event) => {
    // Don't hijack shortcuts while a form control in the menu has focus (e.g.
    // a <select> where "d" is a normal type-to-select keystroke).
    const active = document.activeElement;
    if (active && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName)) return;

    const key = event.key.toLowerCase();

    if (key === 'd') {
      setDrawMode(!drawMode);
      return;
    }

    if (key === 'm') {
      chainAnchor = null; // ui.md (ii): break the chain, next action places a lone vertex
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

    if (drawMode) {
      isDragging = true;
      return;
    }

    // Edit Mode: a press only starts something if it lands on an existing
    // vertex -- Edit Mode never creates new vertices/edges by itself.
    draggedVertex = graph.findVertexNear(p.mouseX, p.mouseY, SNAP_RADIUS);
  };

  p.mouseReleased = (event) => {
    if (draggedVertex) {
      finishVertexDrag(event);
      return;
    }

    if (!isDragging) return;
    isDragging = false;
    if (event.target !== canvasElt) return; // released over the menu: abandon

    const releasePoint = snapPoint(p.mouseX, p.mouseY);

    if (chainAnchor) {
      // ui.md (ii): hold-and-drag connects from the anchor to wherever this
      // release lands, regardless of where the press started.
      const result = graph.addEdgeWithSplitting(
        chainAnchor.x,
        chainAnchor.y,
        releasePoint.x,
        releasePoint.y,
        SNAP_RADIUS
      );
      const changedAnything =
        result.newVertices.length > 0 || result.newEdges.length > 0 || result.removedEdges.length > 0;
      if (changedAnything) {
        history.push(result);
      }

      // ui.md (iii): landing on an already-existing vertex ends the chain;
      // otherwise the point this release just placed becomes the new anchor.
      chainAnchor = releasePoint.onVertex
        ? null
        : graph.findVertexNear(releasePoint.x, releasePoint.y, SNAP_RADIUS);
    } else if (releasePoint.onVertex) {
      // ui.md (i): landing on an existing vertex while unanchored selects it
      // as the anchor -- no vertex/edge is created yet, but the next
      // click/drag can now draw a new edge incident to it.
      chainAnchor = graph.findVertexNear(releasePoint.x, releasePoint.y, SNAP_RADIUS);
    } else {
      // ui.md (i): no anchor yet and nothing existing here, so this just
      // places a lone vertex, which becomes the anchor for the next action.
      chainAnchor = placeIsolatedVertex(releasePoint);
    }

    recomputeAll();
  };

  // Commits an Edit Mode vertex drag: the graph itself was never touched
  // during the drag (only the live preview was), so this is the one point
  // where the move actually happens -- and the only point where the tally
  // needs to update, per ui.md's Edit Mode spec.
  function finishVertexDrag(event) {
    const vertexId = draggedVertex.id;
    draggedVertex = null;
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

  function setDrawMode(value) {
    drawMode = value;
    drawModeCheckbox.checked = value;
    drawModeHint.hidden = !value;
    editModeHint.hidden = value;
  }

  function undo() {
    const last = history.pop();
    if (!last) return;

    chainAnchor = null; // the anchor may be the very vertex this undo removes
    draggedVertex = null; // ditto for a vertex mid-drag in Edit Mode
    // A stale `true` here would let a mouse-up that started before this
    // undo still complete afterward, mutating the now-different graph.
    isDragging = false;
    undoAction(graph, last);

    recomputeAll();
  }

  function toggleMenu() {
    const willExpand = menuContent.hidden;
    menuContent.hidden = !willExpand;
    menuToggleBtn.setAttribute('aria-expanded', String(willExpand));
    menuToggleBtn.setAttribute('aria-label', willExpand ? 'Collapse menu' : 'Expand menu');
  }

  function clearGraph() {
    graph = new Graph();
    history = [];
    chainAnchor = null;
    draggedVertex = null;
    // A stale `true` here would let a mouse-up that started before Clear
    // still complete afterward, silently repopulating the graph Clear was
    // just asked to empty (draw mode: a stray isolated vertex; edit mode is
    // already safe via draggedVertex above, since mouseReleased checks that
    // first regardless of isDragging).
    isDragging = false;
    recomputeAll();
  }

  // Runs after every completed user action (a finished drag, undo, or
  // clear) -- both cells and combos are now live, recomputed together on
  // every release rather than combos being a separate on-demand step.
  function recomputeAll() {
    recomputeFaces();
    recomputeCombos();
    renderTallyTable();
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

  // One row per side-count that appears in either histogram, each showing
  // the cell count, combo count, and their sum -- the single merged tally
  // the Cells/Combos panels used to show separately.
  function renderTallyTable() {
    const sides = [...new Set([...Object.keys(cellHistogram), ...Object.keys(comboHistogram)])]
      .map(Number)
      .sort((a, b) => a - b);

    tallyBody.innerHTML = '';

    if (sides.length === 0) {
      const row = document.createElement('tr');
      row.className = 'tally-empty';
      const cell = document.createElement('td');
      cell.textContent = 'None yet';
      cell.colSpan = 4;
      row.appendChild(cell);
      tallyBody.appendChild(row);
      return;
    }

    for (const n of sides) {
      const cellCount = cellHistogram[n] || 0;
      const comboCount = comboHistogram[n] || 0;

      const row = document.createElement('tr');
      row.append(
        tallyCell(shapeName(n)),
        tallyCell(cellCount),
        tallyCell(comboCount),
        tallyCell(cellCount + comboCount, 'tally-total')
      );
      tallyBody.appendChild(row);
    }
  }

  function tallyCell(content, className) {
    const cell = document.createElement('td');
    cell.textContent = content;
    if (className) cell.className = className;
    return cell;
  }

  function drawGraph() {
    p.stroke(60);
    p.strokeWeight(2);
    for (const edge of graph.edges.values()) {
      const a = vertexRenderPos(edge.a);
      const b = vertexRenderPos(edge.b);
      p.line(a.x, a.y, b.x, b.y);
    }

    p.noStroke();
    for (const vertex of graph.vertices.values()) {
      const pos = vertexRenderPos(vertex.id);
      const isDraggedOntoAnother = draggedVertex && vertex.id === draggedVertex.id && pos.onVertex;
      p.fill(...(isDraggedOntoAnother ? GHOST_SNAP_COLOR : [30]));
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
    if (draggedVertex && vertexId === draggedVertex.id) {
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

  // The rubber-band line runs from the current chain anchor (not the press
  // location -- see ui.md (ii)) and snaps its far end exactly the way a real
  // drop would (existing vertex first, then the grid, if one is active), so
  // the preview never lies about where the edge will land.
  function drawRubberBand() {
    const endPoint = snapPoint(p.mouseX, p.mouseY);

    p.push();
    p.stroke(150);
    p.strokeWeight(1.5);
    p.drawingContext.setLineDash([5, 5]);
    p.line(chainAnchor.x, chainAnchor.y, endPoint.x, endPoint.y);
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
    if (vertexSnap) return { x: vertexSnap.x, y: vertexSnap.y, onVertex: true };
    if (gridType === 'square') return { ...nearestSquareGridPoint(x, y, gridSpacing), onVertex: false };
    if (gridType === 'isomorphic') return { ...nearestIsomorphicGridPoint(x, y, gridSpacing), onVertex: false };
    return { x, y, onVertex: false };
  }

  function nearestSquareGridPoint(x, y, spacing) {
    return {
      x: Math.round(x / spacing) * spacing,
      y: Math.round(y / spacing) * spacing,
    };
  }

  // Isomorphic grid: a triangular lattice generated by basis vectors
  // (spacing, 0) and (spacing/2, rowHeight), rowHeight = spacing*sqrt(3)/2,
  // so every cell is an equilateral triangle with side length `spacing`.
  // Nearest-point search on an oblique lattice isn't plain rounding of the
  // (m, n) basis coordinates -- the four integer neighbors of the fractional
  // (m, n) are checked directly in screen space instead.
  function nearestIsomorphicGridPoint(x, y, spacing) {
    const rowHeight = (spacing * Math.sqrt(3)) / 2;
    const nFloat = y / rowHeight;
    const n0 = Math.floor(nFloat);

    let best = null;
    let bestDistSq = Infinity;
    for (const n of [n0, n0 + 1]) {
      const mFloat = (x - (n * spacing) / 2) / spacing;
      const m0 = Math.floor(mFloat);
      for (const m of [m0, m0 + 1]) {
        const px = m * spacing + (n * spacing) / 2;
        const py = n * rowHeight;
        const dx = px - x;
        const dy = py - y;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = { x: px, y: py };
        }
      }
    }
    return best;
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
  // edge directions of a triangular lattice.
  function drawLineFamily(angleDeg, perpSpacing) {
    const angle = (angleDeg * Math.PI) / 180;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const normalX = -Math.sin(angle);
    const normalY = Math.cos(angle);

    const corners = [
      { x: 0, y: 0 },
      { x: p.width, y: 0 },
      { x: 0, y: p.height },
      { x: p.width, y: p.height },
    ];
    const projections = corners.map((c) => c.x * normalX + c.y * normalY);
    const kMin = Math.floor(Math.min(...projections) / perpSpacing) - 1;
    const kMax = Math.ceil(Math.max(...projections) / perpSpacing) + 1;

    const reach = Math.hypot(p.width, p.height);
    for (let k = kMin; k <= kMax; k++) {
      const baseX = k * perpSpacing * normalX;
      const baseY = k * perpSpacing * normalY;
      p.line(baseX - dirX * reach, baseY - dirY * reach, baseX + dirX * reach, baseY + dirY * reach);
    }
  }
});
