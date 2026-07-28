import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../js/graph.js';
import { computeFaces } from '../js/faces.js';
import {
  addRegularPolygon,
  buildRegularPolygonGraph,
  buildGridGraph,
  countConnectedComponents,
} from './helpers.js';

test('a single triangle is tallied as one 3-gon (sign convention reference case)', () => {
  // This is the exact case hand-verified in algorithms.md section 1 to fix
  // the sign convention: positive signed area = bounded face.
  const { graph } = buildRegularPolygonGraph(3);
  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
  assert.strictEqual(cells.length, 1);
});

test('single n-gons for n = 4..8 are each tallied correctly', () => {
  for (const n of [4, 5, 6, 7, 8]) {
    const { graph } = buildRegularPolygonGraph(n);
    const { histogram } = computeFaces(graph);
    assert.deepStrictEqual(histogram, { [n]: 1 }, `n=${n}`);
  }
});

test('a 2x2 grid of unit squares is tallied as four quadrilaterals', () => {
  const { graph } = buildGridGraph(2, 2);
  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 4 });
  assert.strictEqual(cells.length, 4);
});

test('a pendant edge pointing OUTWARD from a shape does not affect its face', () => {
  const { graph, vertices } = buildRegularPolygonGraph(3);
  const leaf = graph.addVertex(100, 100); // far outside the triangle
  graph.addEdgeRaw(vertices[0].id, leaf.id);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 1 });
});

test('a pendant edge pointing INWARD, into a shape\'s own interior angle, still leaves it a clean face', () => {
  // Regression test: this is the exact case that exposed a real bug. A
  // pendant that geometrically sits inside a shape's own interior angle (not
  // just dangling off to the side) makes the raw traced boundary revisit its
  // attachment vertex, which used to zero out the shape's tally entirely
  // until faces.js started stripping bridge detours before checking for
  // pinches. See algorithms.md section 1 for the full worked example.
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(4, 0);
  const c = graph.addVertex(4, 4);
  const d = graph.addVertex(0, 4);
  graph.addEdgeRaw(a.id, b.id);
  graph.addEdgeRaw(b.id, c.id);
  graph.addEdgeRaw(c.id, d.id);
  graph.addEdgeRaw(d.id, a.id);

  const pendant = graph.addVertex(2, 2); // dead center: inside the square's interior angle at `a`
  graph.addEdgeRaw(a.id, pendant.id);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('an isolated vertex has no effect on face detection', () => {
  const { graph } = buildRegularPolygonGraph(4);
  graph.addVertex(500, 500);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 4: 1 });
});

test('a tree (no cycles) has zero bounded faces', () => {
  const graph = new Graph();
  const a = graph.addVertex(0, 0);
  const b = graph.addVertex(10, 0);
  const c = graph.addVertex(20, 0);
  graph.addEdgeRaw(a.id, b.id);
  graph.addEdgeRaw(b.id, c.id);

  const { histogram, cells } = computeFaces(graph);
  assert.deepStrictEqual(histogram, {});
  assert.strictEqual(cells.length, 0);
});

test('a concave (L-shaped) hexagon is tallied as a single 6-gon', () => {
  const graph = new Graph();
  // A 2x2 square with the top-right 1x1 corner notched out.
  const points = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
  ];
  const verts = points.map(([x, y]) => graph.addVertex(x, y));
  for (let i = 0; i < verts.length; i++) {
    graph.addEdgeRaw(verts[i].id, verts[(i + 1) % verts.length].id);
  }

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 6: 1 });
});

test('two disconnected, non-nested triangles are both counted', () => {
  const graph = new Graph();
  addRegularPolygon(graph, 3, 0, 0, 5);
  addRegularPolygon(graph, 3, 100, 100, 5);

  const { histogram } = computeFaces(graph);
  assert.deepStrictEqual(histogram, { 3: 2 });
});

test('a square nested inside a larger, disconnected square is not double-counted (hole/annulus case)', () => {
  const graph = new Graph();
  addRegularPolygon(graph, 4, 0, 0, 100); // big square, no shared vertex with the small one
  addRegularPolygon(graph, 4, 0, 0, 10); // small square, fully inside the big one

  const { histogram, cells } = computeFaces(graph);
  // Only the inner square is a legitimate simple cell. The "outer square"
  // cycle, traced by itself, looks like a clean quadrilateral but actually
  // encloses the small square -- the true region there is a hole-containing
  // annulus and must be excluded. See algorithms.md section 1.
  assert.deepStrictEqual(histogram, { 4: 1 });
  assert.strictEqual(cells.length, 1);
});

test("Euler's formula holds across a variety of graphs", () => {
  const graphs = [buildGridGraph(3, 3).graph, buildRegularPolygonGraph(6).graph];

  for (const graph of graphs) {
    const { cells } = computeFaces(graph);
    const components = countConnectedComponents(graph);
    const V = graph.vertices.size;
    const E = graph.edges.size;
    const F = cells.length + 1; // +1 for the single unbounded outer face
    assert.strictEqual(V - E + F, 1 + components);
  }
});
