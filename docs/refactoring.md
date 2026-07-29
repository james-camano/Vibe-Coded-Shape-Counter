# Refactoring: goals, findings, and team charter

This document is the shared reference for the `refactoring` branch effort. It
records *why* each goal exists (concrete evidence from the codebase, not
generic advice), the order they should happen in, and who owns what. Anyone
(human or agent) picking up work on this branch should read this first.

**Ground rule for the whole effort: refactor, not rewrite.** Every step must
be covered by the existing test suite (currently 73 tests across
`test/graph.test.js`, `test/geometry.test.js`, `test/faces.test.js`,
`test/combos.test.js`, `test/history.test.js`, `test/edit-mode.test.js`) or by
new tests added *before* the code they cover moves. `npm test` must stay green
after every commit, not just at the end of a phase. No big-bang rewrites —
one seam at a time, verified.

## Where the codebase stands

`js/graph.js`, `js/faces.js`, `js/combos.js`, and `js/geometry.js` are in good
shape: pure, single-purpose, unit-tested against hand-built graphs, and
documented in `docs/algorithms.md`/`docs/design.md` with *why*, including
corrections of past-wrong assumptions caught during development. That
discipline has not yet reached `js/sketch.js`, which is where this effort is
focused.

## Findings (concrete, not hypothetical)

1. **`js/sketch.js` mixes five unrelated concerns in one 549-line closure**:
   p5 rendering, DOM wiring, mouse/keyboard interaction state, grid math
   (`nearestSquareGridPoint`, `nearestIsomorphicGridPoint`, `drawLineFamily`),
   and tally-table DOM rendering (`renderTallyTable`, `tallyCell`). None of
   the non-DOM logic in here has any test coverage, unlike everything else in
   `js/`.
2. **The interaction state machine is four loosely-coupled variables**
   (`chainAnchor`, `isDragging`, `draggedVertex`, `drawMode`) whose reset
   rules are duplicated by hand. `undo()` and `clearGraph()` each carry
   near-identical comments explaining *why* `isDragging` must be reset to
   `false` — that repetition is a sign the invariant belongs in one function,
   not two call sites independently remembering it.
3. **A real DRY violation**: `pointInPolygon` is implemented identically in
   `js/faces.js` (production) and `test/helpers.js` (test-only) — the same
   ray-casting algorithm, copy-pasted rather than shared.
4. **Docs have already drifted**: `docs/design.md`'s file-structure listing
   omits `test/edit-mode.test.js` and `test/history.test.js`, which exist and
   run as part of `npm test`. Nothing currently catches this kind of drift
   automatically.
5. **No lint/formatter, no CI.** `CLAUDE.md` says so explicitly. The only
   thing enforcing consistency right now is careful hand-editing.
6. **Scattered pure-geometry primitives with no deliberate home.** Segment/line
   math lives in `graph.js` (`segSegIntersection`, `pointOnSegmentInterior`,
   `projectOntoLine`); polygon math lives in `faces.js` (`pointInPolygon`) and
   `geometry.js` (`countGeometricSides`). Not necessarily wrong to keep
   separate, but nobody has made that call on purpose — it's accreted.
7. **What's *not* broken, for calibration:** `style.css` already uses CSS
   custom properties for color/spacing tokens and is in decent shape — not a
   priority. The graph/faces/combos/geometry module boundary is the strongest
   part of the codebase and is the *model* the rest should be refactored
   toward, not itself a target.

## Goals, in sequence

Numbered in the order they should land. Later goals depend on earlier ones
being stable, not necessarily on wall-clock spawn order.

1. **Safety net before anything else.** Stand up CI (`npm test` on push/PR)
   and close any gap between `docs/test-cases.md`'s documented test catalog
   and what's actually automated, so later steps are diff-and-verify, not
   rewrite-and-hope.
2. **Give `sketch.js` the same treatment `graph.js` already got.** Extract
   grid math into a pure, tested module first (lowest risk — it's already
   side-effect-free). Then the tally-table DOM rendering (SRP separation,
   even without full test coverage). Then — the highest-value, highest-risk
   piece — formalize the interaction state machine into something explicit,
   single-source-of-truth, and as testable as possible. Target: `sketch.js`
   shrinks to a thin adapter wiring pure modules to p5/DOM events.
3. **Kill duplication where it's real**, starting with `pointInPolygon`.
   Small, low-risk, good warm-up.
4. **Make a deliberate call on pure-geometry ownership** — one geometry home,
   or explicitly-justified separate ones — and document the reasoning either
   way, the way `geometry.js`'s own header already explains why it doesn't
   merge into `faces.js` or `combos.js`.
5. **Add lint/format tooling** (config first, isolated repo-wide format pass
   later, once structural changes have landed and stabilized — never mixed
   into a logic-changing diff).
6. **Treat doc-sync as a standing discipline.** Fix the current drift, then
   keep `docs/*.md` and `CLAUDE.md` in sync with every structural change as
   it lands, not as an end-of-project cleanup.

## Team & roles

Five mandates, sized for a ~1,700-line source tree with a ~1,600-line test
suite — not an enterprise org chart. Each works in an isolated git worktree
(its own branch off `refactoring`) so parallel work never collides in the
shared working directory; the coordinator reviews and merges each branch back
into `refactoring` individually, running the full suite after every merge.

- **Test & Safety-Net Engineer** — owns goal 1. Stands up CI, audits current
  coverage against `docs/test-cases.md`'s catalog, closes gaps. Runs first
  and independently of everyone else.
- **Refactoring Lead** — owns goals 2, 3, and 4. Does the actual extraction
  work from `sketch.js`, in the priority order above, writing tests for each
  extracted piece as it moves. The biggest and riskiest mandate; smallest
  safe steps, one seam per commit.
- **Style/Tooling Custodian** — owns goal 5. Configures the linter/formatter
  now; the full repo-wide format pass waits until the Lead's structural work
  has landed and stabilized, so formatting noise never obscures a logic diff.
- **Documentation Steward** — owns goal 6. Fixes known drift immediately;
  documents the Lead's new module boundaries once they land.
- **Reviewer / Skeptic** — gates all of the above. Hand-verifies claims and
  actively tries to break each landed step with adversarial cases (the same
  function a stress-testing agent served on the `bugfix/parallel-edges`
  branch) rather than accepting "tests pass" as proof of correctness on its
  own. Does not work ahead of what's actually landed.

All four working roles report progress to the coordinator as they go, not
only at the end — after every commit-worthy milestone, and immediately if
something looks ambiguous or riskier than expected rather than guessing.
