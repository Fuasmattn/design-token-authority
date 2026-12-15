# TICKET-187: Keep extra typography properties with a warning

**Phase:** 12 — DTCG 2025.10
**Priority:** Medium
**Effort:** S
**Status:** Review
**Spec:** [dtcg-2025-10](../specs/dtcg-2025-10.md) (decision 3)

## Problem

A `typography` value with a property other than the five the Format report names (`fontFamily`, `fontSize`, `fontWeight`, `letterSpacing`, `lineHeight`) is an `invalid-value` error, and `lint` and `build` stop:

```
error [invalid-value] Token "typography.base" (typography): the $value has an unknown property "fontStyle".
```

Terrazzo accepts more properties and its users write them: Terrazzo's `option-utility` fixture uses `fontStyle`, `fontVariantNumeric`, `textDecoration` and `textTransform` in one token. So a token set that builds in Terrazzo stops DTA outright, which blocks Terrazzo projects from using `dta diff`. With those four properties removed, the same fixture lints and builds.

The check is `compositeProblem` in `packages/core/src/values.ts`, which rejects any key outside the type's parts. Colour objects already have a softer path: `isLegacyValue` keeps a colour with properties the Color module does not name, with a `legacy-value` warning.

## What to build

- In `typography` values, a property outside the five is kept in the model and the source, with one warning per token: `extra-property`, naming the properties, e.g. "Token "typography.base" (typography): DTA keeps "fontStyle", "textTransform" but no output uses them." Not `legacy-value`: these aren't from an earlier draft.
- The five known properties are still validated as today; a known property with a bad value is still an error.
- Extra properties may be aliases (`"textTransform": "{text.case.upper}"`). Resolve them like other sub-values, but don't type-check them (the report gives them no type).
- Outputs ignore extra properties for now (the `font` shorthand cannot hold them). `formatValue` / `sameValue` include them, so `dta diff` shows a change to `textTransform` as a change to the token.
- Other composite types (`shadow`, `border`, `transition`, `gradient`) stay strict; widen them only when a real token set needs it.
- Document it in the Token files reference and in "Where DTA differs" on the Learn DTCG page.

## Acceptance criteria

- [x] Package tests in `@dta/core`: extra properties kept, with the warning; aliases in them resolve; a bad known property is still an error; `sameValue` sees a change in an extra property
- [x] A fixture token with `fontStyle` and `textTransform`: `lint` warns, `build` succeeds, `dta diff --tokens-only` reports a changed `textTransform`, recorded by name
- [x] Existing snapshots unchanged
- [ ] All gates pass, and the GitHub run is green (gates pass locally; GitHub run pending)

## Open questions

- Should a team be able to make `extra-property` an error, for a strict format? `lint.rules` only configures named lint rules today (`packages/lint/src/config.ts`), not parse warnings. Proposed answer: not in this ticket; the warning is enough until someone asks.
- Should CSS output extra properties as separate custom properties (`--typography-base-text-transform`), the way Terrazzo's CSS plugin does? Proposed answer: not in this ticket. Do it as its own ticket once someone needs it, together with `letterSpacing`, which the `font` shorthand drops today. In the Terrazzo fixture, `letterSpacing: 0rem` was silently missing from `--typography-base`.

## Notes

Built: `extraProperties` in `@dta/core` (`values.ts`) names the extras; `valueProblem` accepts them for `typography` only, `parseTokenFiles` warns once per token (`extra-property`), naming the extra properties of all its modes or resolver contexts, `formatValue` lists them after the shorthand. `@dta/build` drops them before Style Dictionary, whose `typography/css/shorthand` would otherwise put `fontStyle` into the `font` shorthand. Fixture `test/fixtures/typography-extras/` (scenarios `build`, `lint`, `diff-tokens` and the defaults).

**Budget:** the playground's analysis chunk grew to 50,058 bytes gzip, over its 50 KB budget; the budget in `site/playground.e2e.test.ts` is now 55 KB (measured, rounded up to the next 5 KB as before; approved by the maintainer 2026-12-15).

Found while running DTA against Terrazzo's resolver fixtures (`terrazzoapp/terrazzo`, `packages/plugin-css/test/fixtures/option-utility`) on 2026-12-15. Build our own fixture; don't copy theirs.
