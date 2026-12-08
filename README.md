# Vibe-Coded Shape Counter (Version 3.0)

[![Tests](https://github.com/james-camano/Vibe-Coded-Shape-Counter/actions/workflows/test.yml/badge.svg)](https://github.com/james-camano/Vibe-Coded-Shape-Counter/actions/workflows/test.yml)

<img src="./images/demo.png" alt="A picture of the app in use." style="max-width: 40%; height:auto">

A browser sketch for drawing an undirected planar graph by hand, then
counting the shapes it forms — live, as you draw. Draw Mode is a pen-tool
chain that keeps every intersection a real, split vertex, so the drawing is
always a strict planar embedding; Edit Mode lets you drag and merge existing
vertices without ever creating new geometry. Two tallies update after every
edit: **cells** (the graph's minimal bounded faces) and **combos** (the ways
adjacent cells merge into larger simple polygons).

**[Live demo](https://james-camano.github.io/Vibe-Coded-Shape-Counter/)** ·
**[Run it locally](#running-it-locally)** · **[Architecture](#architecture)**
· **[How this was built](#how-this-was-built)** · **[Testing](#testing--tooling)**

## What it does

- **Draw Mode** — click to place a vertex, then click or drag to keep
  extending an edge from it, pen-tool style. Any edge that crosses an
  existing one gets auto-split at the intersection, on both edges, so
  crossings never silently persist in the underlying graph.
- **Edit Mode** — drag an existing vertex to move it (its edges re-thread
  through the same splitting logic as fresh drawing), or drop it onto
  another vertex to merge them, with self-loops and duplicate edges dropped
  automatically.
- **Live tallies** — a single Cells / Combos / Total table, recomputed after
  every completed action. Combo search is combinatorially expensive in the
  worst case, so it runs under a soft time budget and reports a truncated
  indicator rather than freezing the UI or silently under-reporting.
- **Snapping aids** — optional square or triangular grids, undo/redo-style
  history, and full keyboard shortcuts.

<img src="./images/info-modal.png" alt="The in-app Info modal, listing features and keyboard shortcuts." style="max-width: 40%; height:auto">

## Architecture

The module boundary is the load-bearing design decision here: everything
that isn't p5/DOM is a pure, dependency-free ES module, testable against
hand-built graphs with zero canvas or browser involved.

| Module                                             | Responsibility                                                                                                                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `js/graph.js`                                      | The data model, plus the hard part — `addEdgeWithSplitting()`, which keeps every drawn edge auto-split against existing geometry to preserve a strict planar embedding, cascading in parametric order along the new edge. |
| `js/geometry.js`                                   | `countGeometricSides()` — collapses a traced boundary's raw vertices down to genuine corners, so a T-junction or crossing-split vertex sitting mid-edge is never miscounted as an extra side.                             |
| `js/faces.js`                                      | Finds bounded faces via a rotation-system / half-edge trace, with bridge-edge detours stripped before side-counting.                                                                                                      |
| `js/combos.js`                                     | Enumerates connected cell-adjacency subsets with Wernicke's ESU algorithm — avoiding the naive 2ⁿ blowup — and reports each merge's own geometric side count.                                                             |
| `js/grid.js` / `js/interaction.js` / `js/tally.js` | Pure snap-grid math, the Draw Mode state-transition decision, and tally-table rendering, each extracted specifically so they're unit-testable in isolation.                                                               |
| `js/sketch.js`                                     | The one file that touches p5/DOM — a thin adapter wiring the pure modules to canvas and interaction events.                                                                                                               |

Full design rationale — including several real bugs this shape caught, not
just theoretical concerns — lives in [`docs/design.md`](docs/design.md) and
[`docs/algorithms.md`](docs/algorithms.md).

## How this was built

I designed and directed this project working with **Claude Code** as an AI
coding agent — writing the specs, making the architectural calls, verifying
behavior by hand, and running an actual engineering process around the
agent's output rather than accepting a first draft. A few concrete examples
of what that looked like:

- **Algorithm correctness was diagnosed, not assumed.** The face-tracing
  rotation system had a bug where the "next edge" step picked a neighbor on
  the wrong side of the arriving edge — invisible on a triangle (where
  "before" and "after" a degree-2 vertex are the same thing) and only
  provable wrong by hand-tracing a 2×2 grid, where it produced an inverted
  8-sided outer boundary instead of four unit squares. Same discipline
  caught a duplicate-subset bug in the combo enumerator, where the branch
  exclusion set needed to be threaded per-branch rather than recomputed or
  shared globally — verified by hand-tracing the exact 2×2 case that exposed
  it. Both are documented in [`docs/algorithms.md`](docs/algorithms.md)
  alongside the wrong-first attempts, not just the final answer.
- **A structured refactor, not a "clean this up" prompt.** Partway through,
  I wrote up concrete findings against the actual codebase (`sketch.js`
  mixing five unrelated concerns, an interaction state machine duplicated by
  hand across `undo()`/`clearGraph()`, a real DRY violation, doc drift, no
  CI) in [`docs/refactoring.md`](docs/refactoring.md), sequenced the fixes
  by risk and dependency, and split the work across five explicit mandates —
  Test & Safety-Net Engineer, Refactoring Lead, Style/Tooling Custodian,
  Documentation Steward, and a Reviewer/Skeptic whose job was to adversarially
  try to break each landed change rather than accept "tests pass" as proof —
  run as parallel agents in isolated git worktrees and merged back one branch
  at a time. Ground rule for the whole effort: refactor, not rewrite — every
  step covered by the test suite before the code it covers moved, full suite
  green after every single commit.
- **Verified in a real browser, not just by reading the diff.** UI changes
  were checked by driving the actual running app — dispatching real input
  events, reading back canvas/DOM state, and screenshotting the result —
  since a green test suite and a plausible-looking diff aren't the same
  thing as confirming a feature works.

## Testing & tooling

- **101 tests**, `node --test` across 8 files — no test framework
  dependency, just Node's built-in runner. Hand-built graph/polygon fixtures
  in `test/helpers.js`, catalogued in
  [`docs/test-cases.md`](docs/test-cases.md).
- **CI** runs the full suite on every push and PR ([`.github/workflows/test.yml`](.github/workflows/test.yml)).
- **ESLint + Prettier**, configured deliberately after the structural
  refactor landed so formatting noise never obscured a logic diff.

## Running it locally

```bash
npm install       # dev dependencies only (ESLint, Prettier) — the app itself
                   # has zero runtime dependencies; p5.js loads from a CDN
npm start          # serves the app at http://localhost:8080
npm test           # runs all 101 tests
npm run lint       # ESLint
npm run format     # Prettier, writes in place
```

No build step: plain ES modules in the browser, p5.js loaded from a CDN
`<script>` tag in `index.html`.

## Docs

- [`docs/design.md`](docs/design.md) — design rationale for the module split
- [`docs/algorithms.md`](docs/algorithms.md) — the face/combo algorithms, with the real bugs caught along the way
- [`docs/ui.md`](docs/ui.md) — the Draw Mode / Edit Mode interaction model in full
- [`docs/test-cases.md`](docs/test-cases.md) — the test catalog
- [`docs/refactoring.md`](docs/refactoring.md) — the refactor's findings, goals, and team charter

## Known Bugs

- Vertex Click + Highlighting needs to be fixed in edit mode.
- Duplicate vertices can sometimes be found.
