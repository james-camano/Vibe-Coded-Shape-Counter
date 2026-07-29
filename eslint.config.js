// eslint.config.js
//
// Flat config (ESLint 9+). Kept deliberately simple and zero-build: this
// project ships plain ES modules straight to the browser (see CLAUDE.md), so
// this config just teaches ESLint the two runtime environments that already
// exist in the tree rather than adding any tooling that would require one.
//
// - js/*.js runs in the browser. It touches the DOM directly and, in
//   sketch.js only, references the bare `p5` global once (`new p5((p) =>
//   {...})`, see sketch.js's own header comment) to construct the instance;
//   every other p5 call goes through that instance's `p` parameter, which is
//   just a normal function parameter, not a global -- so `p5` is the only
//   p5-related global this config needs to declare.
// - test/*.js and server.js run under Node (`node --test`, `node server.js`).
//
// `eslint:recommended` is the baseline ruleset. `no-unused-vars` (part of
// recommended) is the main thing this guards that nothing else in the repo
// currently catches -- see docs/refactoring.md goal 5's rationale: dead code
// today is only caught by manual grep.

import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    // .claude/** covers this harness's own worktree checkouts for
    // background agents (nested under .claude/worktrees/ when several are
    // active at once) -- those are separate git checkouts of this same
    // repo, not files belonging to it, and linting them from a parent
    // checkout is both redundant and misleading.
    ignores: ['node_modules/**', '.claude/**'],
  },
  {
    files: ['js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        p5: 'readonly',
      },
    },
  },
  {
    files: ['test/**/*.js', 'server.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
  },
];
