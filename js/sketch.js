// js/sketch.js
//
// p5 entry point: wires the Graph/faces/combos modules to the canvas and the
// DOM side panel described in ui.md. Uses p5 "instance mode" (`new p5(...)`)
// rather than the usual global setup()/draw() functions, because this file
// is loaded as an ES module (`<script type="module">`) -- top-level function
// declarations in a module are scoped to the module, not the window, so p5's
// global mode (which looks for `window.setup`, `window.draw`, etc.) would
// never find them.

import { Graph, distance } from './graph.js';
import { computeFaces } from './faces.js';
import { buildFaceAdjacency, enumerateAndTally } from './combos.js';

const SNAP_RADIUS = 5;
const DRAG_CLICK_THRESHOLD = 5; // matches the snap radius, per ui.md
const COMBO_BUDGET_MS = 500;
const VERTEX_DIAMETER = 8;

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

  // Tracks an in-progress drag: the raw screen point where the mouse went
  // down, used both for the click-vs-drag distance check and as the "from"
  // point when the drag completes. Null when no drag is in progress.
  let dragStartPoint = null;

  let cellTallyList, comboTallyList, comboStatusEl, undoBtn, clearBtn, findCombosBtn;

  p.setup = () => {
    const canvas = p.createCanvas(p.windowWidth * 0.75, p.windowHeight);
    canvas.parent('canvas-holder');

    cellTallyList = document.getElementById('cell-tally-list');
    comboTallyList = document.getElementById('combo-tally-list');
    comboStatusEl = document.getElementById('combo-status');
    undoBtn = document.getElementById('undo-btn');
    clearBtn = document.getElementById('clear-btn');
    findCombosBtn = document.getElementById('find-combos-btn');

    undoBtn.addEventListener('click', undo);
    clearBtn.addEventListener('click', clearGraph);
    findCombosBtn.addEventListener('click', findCombos);

    recomputeFaces();
  };

  p.windowResized = () => {
    p.resizeCanvas(p.windowWidth * 0.75, p.windowHeight);
  };

  p.draw = () => {
    p.background(250);
    drawGraph();
    if (dragStartPoint && p.mouseIsPressed) drawRubberBand();
  };

  p.mousePressed = () => {
    if (!isInsideCanvas(p.mouseX, p.mouseY)) return;
    dragStartPoint = { x: p.mouseX, y: p.mouseY };
  };

  p.mouseReleased = () => {
    if (!dragStartPoint) return;
    const releasePoint = { x: p.mouseX, y: p.mouseY };
    const dragDistance = distance(dragStartPoint, releasePoint);

    if (dragDistance < DRAG_CLICK_THRESHOLD) {
      placeIsolatedVertexIfEmpty(dragStartPoint);
    } else {
      const result = graph.addEdgeWithSplitting(
        dragStartPoint.x,
        dragStartPoint.y,
        releasePoint.x,
        releasePoint.y,
        SNAP_RADIUS
      );
      const changedAnything =
        result.newVertices.length > 0 || result.newEdges.length > 0 || result.removedEdges.length > 0;
      if (changedAnything) {
        history.push(result);
      }
    }

    dragStartPoint = null;
    recomputeFaces();
    invalidateCombos();
  };

  function isInsideCanvas(x, y) {
    return x >= 0 && x <= p.width && y >= 0 && y <= p.height;
  }

  function placeIsolatedVertexIfEmpty(point) {
    if (graph.findVertexNear(point.x, point.y, SNAP_RADIUS)) return; // clicked an existing vertex: no-op
    const vertex = graph.addVertex(point.x, point.y);
    history.push({ newVertices: [vertex], newEdges: [], removedEdges: [] });
  }

  function undo() {
    const last = history.pop();
    if (!last) return;

    for (const edge of last.newEdges) graph.removeEdge(edge.id);
    for (const vertex of last.newVertices) graph.removeVertex(vertex.id);
    for (const edge of last.removedEdges) graph.addEdgeRaw(edge.a, edge.b);

    recomputeFaces();
    invalidateCombos();
  }

  function clearGraph() {
    graph = new Graph();
    history = [];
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

  // The rubber-band line snaps its far end to any vertex within snap radius,
  // giving the same visual feedback the real drop will actually use.
  function drawRubberBand() {
    const snapped = graph.findVertexNear(p.mouseX, p.mouseY, SNAP_RADIUS);
    const endPoint = snapped || { x: p.mouseX, y: p.mouseY };

    p.push();
    p.stroke(150);
    p.strokeWeight(1.5);
    p.drawingContext.setLineDash([5, 5]);
    p.line(dragStartPoint.x, dragStartPoint.y, endPoint.x, endPoint.y);
    p.pop();
  }
});
