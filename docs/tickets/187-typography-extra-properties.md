# TICKET-187: Keep extra typography properties with a warning

**Phase:** 12 — DTCG 2025.10
**Priority:** Medium
**Effort:** S
**Status:** Open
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

- [ ] Package tests in `@dta/core`: extra properties kept, with the warning; aliases in them resolve; a bad known property is still an error; `sameValue` sees a change in an extra property
- [ ] A fixture token with `fontStyle` and `textTransform`: `lint` warns, `build` succeeds, `dta diff --tokens-only` reports a changed `textTransform`, recorded by name
- [ ] Existing snapshots unchanged
- [ ] All gates pass, and the GitHub run is green

## Open questions

- Should a team be able to make `extra-property` an error, for a strict format? `lint.rules` only configures named lint rules today (`packages/lint/src/config.ts`), not parse warnings. Proposed answer: not in this ticket; the warning is enough until someone asks.
- Should CSS output extra properties as separate custom properties (`--typography-base-text-transform`), the way Terrazzo's CSS plugin does? Proposed answer: not in this ticket. Do it as its own ticket once someone needs it, together with `letterSpacing`, which the `font` shorthand drops today. In the Terrazzo fixture, `letterSpacing: 0rem` was silently missing from `--typography-base`.

## Notes

Found while running DTA against Terrazzo's resolver fixtures (`terrazzoapp/terrazzo`, `packages/plugin-css/test/fixtures/option-utility`) on 2026-12-15. Build our own fixture; don't copy theirs.
