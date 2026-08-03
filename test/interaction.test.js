// test/interaction.test.js
//
// Direct unit tests for decideDrawModeTransition, the one piece of
// sketch.js's Draw Mode chaining logic that's pure and separable from p5/
// DOM/graph side effects -- see js/interaction.js's header comment for why
// the rest of mouseReleased's branching stays in sketch.js. All three
// (hasAnchor x releaseOnVertex) combinations that matter are covered
// explicitly, not just one test per ui.md-named state, since ui.md's (i)
// itself splits into two distinct outcomes depending on releaseOnVertex --
// and to lock in that releaseOnVertex is irrelevant once hasAnchor is true
// (the chain connects and keeps going either way; only Esc ends it).

import test from 'node:test';
import assert from 'node:assert/strict';
import { decideDrawModeTransition, resetInteraction } from '../js/interaction.js';

test('no anchor, release on empty space (ui.md i, first sub-case): places an isolated vertex', () => {
  assert.strictEqual(decideDrawModeTransition(false, false), 'placeIsolatedVertex');
});

test('no anchor, release on an existing vertex (ui.md i, second sub-case): selects it as the anchor', () => {
  assert.strictEqual(decideDrawModeTransition(false, true), 'selectAnchor');
});

test('anchor exists, release on empty space (ui.md ii): connects, and the chain continues from the new point', () => {
  assert.strictEqual(decideDrawModeTransition(true, false), 'connect');
});

test('anchor exists, release on an existing vertex (ui.md ii): still just connects -- landing on existing geometry no longer ends the chain', () => {
  assert.strictEqual(decideDrawModeTransition(true, true), 'connect');
});

test('resetInteraction clears chainAnchor, draggedVertex, and isDragging back to their neutral values, but leaves drawMode untouched', () => {
  const anchorVertex = { id: 1, x: 5, y: 5 };
  const draggedVertexObj = { id: 2, x: 10, y: 10 };
  const state = {
    drawMode: false, // deliberately not the default, to prove this is untouched
    chainAnchor: anchorVertex,
    isDragging: true,
    draggedVertex: draggedVertexObj,
  };

  resetInteraction(state);

  assert.deepStrictEqual(state, {
    drawMode: false,
    chainAnchor: null,
    isDragging: false,
    draggedVertex: null,
  });
});

test('resetInteraction is idempotent -- calling it again on an already-neutral state is a no-op', () => {
  const state = { drawMode: true, chainAnchor: null, isDragging: false, draggedVertex: null };
  resetInteraction(state);
  assert.deepStrictEqual(state, {
    drawMode: true,
    chainAnchor: null,
    isDragging: false,
    draggedVertex: null,
  });
});
