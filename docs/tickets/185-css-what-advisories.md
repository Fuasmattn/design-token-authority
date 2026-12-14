# TICKET-185: `css-what` advisories

**Phase:** 13 — Maintenance
**Priority:** High
**Effort:** XS
**Status:** Open (2026-12-14, change ready locally, no pull request yet)
**Spec:** [maintenance](../specs/maintenance.md)

## Problem

The `audit` job fails on main since 2026-12-14 (runs for #93 and #92; every other CI job is green). Three moderate advisories in `css-what` were published, all fixed only in 8.1.0:

- GHSA-4x64-245j-54h4: raw CSS structural delimiters in selectors are accepted and re-emitted (CSS injection in consumers).
- GHSA-2xp8-p559-r942: deeply nested selectors overflow the parser call stack.
- GHSA-9j36-46c5-8qff: serializing deeply nested selector ASTs exhausts the call stack.

Both paths are site build tooling, nothing in `@dta/*` ships it:

- `site > astro > svgo 4.1.0 > css-select 6 > css-what 7`
- `site > @astrojs/preact > @preact/preset-vite > vite-prerender-plugin > node-html-parser 6 > css-select 5 > css-what 6`

There is no patched 6.x or 7.x, and the latest svgo and node-html-parser still ask for `css-select` 6 and 5. That is also why Dependabot's css-what updates fail: nothing in range reaches 8.1.

## What to build

- Override in `pnpm-workspace.yaml`: `css-what@<8.1.0: ^8.1.0`. This crosses majors, unlike the other overrides, so it needs the checks below.

Why that is safe:

- css-what 8 exports the same API as 6 and 7 (`parse`, `stringify`, `isTraversal`, `SelectorType`, `AttributeAction`, `IgnoreCaseMode`, same enum values); the `.d.ts` diff is doc comments only.
- css-what 8 is ESM only (`engines: node >=20.19.0`). css-select 5's CommonJS build `require()`s it, which works because Node 24 (`.nvmrc`) loads ES modules from `require()` by default.

## Acceptance criteria

- [x] `pnpm audit` passes (only the already-ignored advisories remain)
- [x] node-html-parser (CommonJS, css-select 5) and svgo (css-select 6, `inlineStyles`, `removeAttributesBySelector`) match selectors correctly with css-what 8.1.0
- [x] Gates and snapshot check green, site build green (checked locally on Node 22.23)
- [ ] `site` job (rendered contrast tests) and the rest of CI green on the pull request, on Node 24
- [ ] Drop the override once svgo and node-html-parser depend on css-select 7 (css-what 8)
