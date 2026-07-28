// test/helpers.js
//
// Shared graph builders and lookups for the test suite. Not a test file
// itself (no `test()` calls) -- package.json's test script lists the actual
// test files explicitly rather than globbing the directory, so this file is
// never mistaken for one by Node's test runner.

import { Graph } from '../js/graph.js';

// Adds a regular n-gon to an existing graph (so multi-component test graphs
// can combine several shapes in one `Graph`) and returns its vertices.
export function addRegularPolygon(graph, n, centerX = 0, centerY = 0, radius = 10) {
  const vertices = [];
  for (let i = 0; i < n; i++) {
    const angle = (2 * Math.PI * i) / n;
    vertices.push(
      graph.addVertex(centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle))
    );
  }
  for (let i = 0; i < n; i++) {
    graph.addEdgeRaw(vertices[i].id, vertices[(i + 1) % n].id);
  }
  return vertices;
}

export function buildRegularPolygonGraph(n, radius = 10) {
  const graph = new Graph();
  const vertices = addRegularPolygon(graph, n, 0, 0, radius);
  return { graph, vertices };
}

// Builds an outer triangle A(0,0)-B(4,0)-C(2,4) split into two smaller
// triangles by a cevian from A to M, the midpoint of the DIAGONAL edge B-C
// (deliberately not a horizontal/vertical edge). Used by the combos tests to
// confirm the merged-region collinear-point-collapse fix isn't accidentally
// axis-aligned-only: merging the two triangular cells back together cancels
// edge A-M, and M -- sitting exactly on the straight line from B to C --
// must collapse as a flat pass-through point, leaving the original triangle.
export function buildDiagonalSplitTriangleGraph() {
  const graph = new Graph();
  const A = graph.addVertex(0, 0);
  const B = graph.addVertex(4, 0);
  const C = graph.addVertex(2, 4);
  const M = graph.addVertex(3, 2); // midpoint of B-C
  graph.addEdgeRaw(A.id, B.id);
  graph.addEdgeRaw(B.id, M.id);
  graph.addEdgeRaw(M.id, C.id);
  graph.addEdgeRaw(C.id, A.id);
  graph.addEdgeRaw(A.id, M.id);
  return { graph, A, B, C, M };
}

// Builds a `cols` x `rows` grid of unit squares as a Graph (a (cols+1) x
// (rows+1) lattice of points, with every horizontal/vertical grid edge).
export function buildGridGraph(cols, rows) {
  const graph = new Graph();
  const vertexAt = new Map(); // `${col},${row}` -> vertex

  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      vertexAt.set(`${col},${row}`, graph.addVertex(col, row));
    }
  }

  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col < cols; col++) {
      const a = vertexAt.get(`${col},${row}`);
      const b = vertexAt.get(`${col + 1},${row}`);
      graph.addEdgeRaw(a.id, b.id);
    }
  }
  for (let col = 0; col <= cols; col++) {
    for (let row = 0; row < rows; row++) {
      const a = vertexAt.get(`${col},${row}`);
      const b = vertexAt.get(`${col},${row + 1}`);
      graph.addEdgeRaw(a.id, b.id);
    }
  }

  return { graph, vertexAt };
}

// Euler's formula sanity check: V - E + F = 1 + C for any planar graph,
// where C is the number of connected components (isolated vertices each
// count as their own component) and F counts every face, including the
// single unbounded outer one.
export function countConnectedComponents(graph) {
  const visited = new Set();
  let count = 0;

  for (const vertexId of graph.vertices.keys()) {
    if (visited.has(vertexId)) continue;
    count++;

    const queue = [vertexId];
    visited.add(vertexId);
    while (queue.length > 0) {
      const current = queue.shift();
      for (const neighborId of graph.adjacency.get(current).keys()) {
        if (!visited.has(neighborId)) {
          visited.add(neighborId);
          queue.push(neighborId);
        }
      }
    }
  }

  return count;
}

// Finds the index (into a `cells` array from computeFaces) of the cell whose
// polygon contains the given point. Cells only store vertex ids, so this
// needs the graph to resolve coordinates. Used in combos tests to target a
// specific cell precisely (e.g. "the cell at grid position (1,1)") instead of
// relying on cell array order, which is an implementation detail.
export function findCellIndexContaining(graph, cells, x, y) {
  const point = { x, y };
  for (let i = 0; i < cells.length; i++) {
    const polygon = cells[i].vertices.map((id) => graph.vertices.get(id));
    if (pointInPolygon(point, polygon)) return i;
  }
  return -1;
}

// A graph's connectivity as a Set of canonical "min-max" vertex-id-pair
// strings, one per edge -- order-independent and, crucially, independent of
// each edge's own id. Used to compare graph state before/after an undo:
// `undoAction` restores a removed edge via `addEdgeRaw`, which creates a
// brand-new edge id joining the same two vertices rather than resurrecting
// the original id, so comparing raw edge-id sets would report a real,
// correct undo as a mismatch. Vertex ids, by contrast, are stable across an
// undo (a vertex is either still the same object or was removed entirely),
// so callers can compare `graph.vertices` keys directly.
export function edgeSignatures(graph) {
  return new Set([...graph.edges.values()].map((edge) => edgeKey(edge.a, edge.b)));
}

function edgeKey(a, b) {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const vi = polygon[i];
    const vj = polygon[j];
    const straddlesRay = vi.y > point.y !== vj.y > point.y;
    if (!straddlesRay) continue;
    const xAtIntersection = ((vj.x - vi.x) * (point.y - vi.y)) / (vj.y - vi.y) + vi.x;
    if (point.x < xAtIntersection) inside = !inside;
  }
  return inside;
}
