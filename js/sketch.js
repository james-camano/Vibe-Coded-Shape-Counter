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
  4: 'Quadrilateral',
  5: 'Pentagon',
  6: 'Hexagon',
  7: 'Heptagon',
  8: 'Octagon',
  9: 'Nonagon',
  10: 'Decagon',
  11: 'Hendecagon',
  12: 'Dodecagon',
};

function shapeName(sides) {
  return SHAPE_NAMES[sides] || `${sides}-gon`;
}

new p5((p) => {
  let graph = new Graph();
  let latestCells = [];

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

  // 'none' | 'square' | 'isomorphic'. Purely a drawing/snapping aid -- never
  // touches the Graph model, so switching or resizing it never changes the
  // drawn shapes.
  let gridType = 'none';
  let gridSpacing = 40;

  // Whether dragging on the canvas is currently allowed to create
  // vertices/edges. Toggled from the menu checkbox or the "D" key; the ghost
  // vertex preview only shows while this is on.
  let drawMode = true;

  let cellTallyList, comboTallyList, comboStatusEl, undoBtn, clearBtn, findCombosBtn;
  let gridSelect, gridSpacingSelect;
  let menuToggleBtn, menuContent;
  let drawModeCheckbox, drawModeHint, undoKeyHint;

  let canvasElt;

  p.setup = () => {
    const canvas = p.createCanvas(p.windowWidth, p.windowHeight);
    canvas.parent('canvas-holder');
    canvasElt = canvas.elt;

    cellTallyList = document.getElementById('cell-tally-list');
    comboTallyList = document.getElementById('combo-tally-list');
    comboStatusEl = document.getElementById('combo-status');
    undoBtn = document.getElementById('undo-btn');
    clearBtn = document.getElementById('clear-btn');
    findCombosBtn = document.getElementById('find-combos-btn');
    gridSelect = document.getElementById('grid-select');
    gridSpacingSelect = document.getElementById('grid-spacing-select');
    menuToggleBtn = document.getElementById('menu-toggle-btn');
    menuContent = document.getElementById('menu-content');
    drawModeCheckbox = document.getElementById('draw-mode-checkbox');
    drawModeHint = document.getElementById('draw-mode-hint');
    undoKeyHint = document.getElementById('undo-key-hint');
    undoKeyHint.textContent = /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';

    undoBtn.addEventListener('click', undo);
    clearBtn.addEventListener('click', clearGraph);
    findCombosBtn.addEventListener('click', findCombos);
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

    recomputeFaces();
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
    if (!drawMode) return;
    isDragging = true;
  };

  p.mouseReleased = (event) => {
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
    } else {
      // ui.md (i): no anchor yet, so this just places a lone vertex, which
      // then becomes the anchor for the next action.
      chainAnchor = placeIsolatedVertexIfEmpty(releasePoint);
    }

    recomputeFaces();
    invalidateCombos();
  };

  function isInsideCanvas(x, y) {
    return x >= 0 && x <= p.width && y >= 0 && y <= p.height;
  }

  // Returns the placed (or already-existing) vertex, or null if the point
  // landed on an existing vertex and nothing changed -- callers use the
  // return value to decide whether a new chain anchor was established.
  function placeIsolatedVertexIfEmpty(point) {
    if (graph.findVertexNear(point.x, point.y, SNAP_RADIUS)) return null; // clicked an existing vertex: no-op
    const vertex = graph.addVertex(point.x, point.y);
    history.push({ newVertices: [vertex], newEdges: [], removedEdges: [] });
    return vertex;
  }

  function setDrawMode(value) {
    drawMode = value;
    drawModeCheckbox.checked = value;
    drawModeHint.hidden = !value;
  }

  function undo() {
    const last = history.pop();
    if (!last) return;

    chainAnchor = null; // the anchor may be the very vertex this undo removes
    undoAction(graph, last);

    recomputeFaces();
    invalidateCombos();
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
    recomputeFaces();
    invalidateCombos();
  }

  function recomputeFaces() {
    const { cells, histogram } = computeFaces(graph);
    latestCells = cells;
    renderTally(cellTallyList, histogram);
  }

  // Combo search is deliberately not live (see ui.md) -- it only runs when
  // the button is clicked, against whatever cells were current as of the
  // last live recompute.
  function findCombos() {
    const adjacency = buildFaceAdjacency(latestCells);
    const result = enumerateAndTally(latestCells, adjacency, COMBO_BUDGET_MS);

    renderTally(comboTallyList, result.histogram);
    comboStatusEl.textContent = result.truncated
      ? `Stopped early after checking ${result.subsetsConsidered} combos -- results are partial.`
      : `Checked ${result.subsetsConsidered} combos.`;
    comboStatusEl.classList.toggle('truncated', result.truncated);
  }

  function invalidateCombos() {
    comboStatusEl.textContent = '';
    comboStatusEl.classList.remove('truncated');
    renderTally(comboTallyList, {});
  }

  function renderTally(listElement, histogram) {
    const sides = Object.keys(histogram)
      .map(Number)
      .sort((a, b) => a - b);

    listElement.innerHTML = '';

    if (sides.length === 0) {
      const li = document.createElement('li');
      li.className = 'tally-empty';
      li.textContent = 'None yet';
      listElement.appendChild(li);
      return;
    }

    for (const n of sides) {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = shapeName(n);
      const count = document.createElement('span');
      count.textContent = histogram[n];
      li.append(label, count);
      listElement.appendChild(li);
    }
  }

  function drawGraph() {
    p.stroke(60);
    p.strokeWeight(2);
    for (const edge of graph.edges.values()) {
      const a = graph.vertices.get(edge.a);
      const b = graph.vertices.get(edge.b);
      p.line(a.x, a.y, b.x, b.y);
    }

    p.noStroke();
    p.fill(30);
    for (const vertex of graph.vertices.values()) {
      p.circle(vertex.x, vertex.y, VERTEX_DIAMETER);
    }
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
  function snapPoint(x, y) {
    const vertexSnap = graph.findVertexNear(x, y, SNAP_RADIUS);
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
