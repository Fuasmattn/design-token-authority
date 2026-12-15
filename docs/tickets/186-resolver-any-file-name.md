# TICKET-186: Read a resolver document the config names, whatever its file name

**Phase:** 12 — DTCG 2025.10
**Priority:** Medium
**Effort:** S
**Status:** Open
**Spec:** [dtcg-2025-10](../specs/dtcg-2025-10.md) (decision 12)

## Problem

DTA only treats files ending in `.resolver.json` as resolver documents, even when `tokens.resolver` in the config names a file explicitly. Terrazzo projects often call theirs `resolver.json` (8 of the resolver fixtures in Terrazzo's own repository do). In such a project:

- without `tokens.resolver`, every file is `invalid-file-name` (`resolver.json`, `primitives.json`, … are read as `{Collection}.{Mode}.json` files);
- with `tokens.resolver: 'tokens/resolver.json'`, the result is `resolver-not-found`: "The resolver document "tokens/resolver.json" is not in the tokens directory."

The Resolver report only recommends the extension ("Users SHOULD use the `.resolver.json` file extension"), so a document named otherwise is still valid. After renaming the file to `ds.resolver.json`, the same Terrazzo fixtures lint, build and `dta diff` cleanly, so the name is the only thing in the way.

The suffix check is repeated in five places:

- `packages/core/src/parse.ts` (`isTokenFileName`, and the `resolvers` filter in `parseTokenFiles`)
- `packages/cli/src/io/token-dir.ts` (`readTokenDir`: which files are read, and whether to read nested folders)
- `packages/cli/src/io/diff-base.ts` (the same for the `dta diff` base)
- `packages/cli/src/commands/diff.ts` (`baseHasResolver`)

## What to build

- When `tokens.resolver` is set, the file it names is the resolver document, whatever its name. It is not read as a per-mode file, and the folders below are read as they are for `*.resolver.json`.
- Auto-discovery stays as it is: without `tokens.resolver`, only `*.resolver.json` is found (decision 12).
- One function decides whether a file is the resolver document (suffix, or the configured name), used by all five places, so the CLI, the `dta diff` base and core cannot disagree.
- When auto-discovery finds no resolver document but files would otherwise fail as `invalid-file-name` and one of them parses as a resolver document (`version` and `resolutionOrder` at the top level), add a hint to the error: "`resolver.json` looks like a DTCG resolver document; name it in `tokens.resolver` or rename it to `*.resolver.json`."
- Update the `tokens.resolver` description in `packages/cli/src/config/schema.ts` (it says `*.resolver.json`) and the Token files reference. The config reference is generated, so change the schema, not the page.

## Acceptance criteria

- [ ] A fixture with `tokens/resolver.json` and `tokens.resolver` set: `lint`, `build` and `dta diff --tokens-only` give the same result as the `dtcg-resolver` fixture with its document renamed, recorded by name
- [ ] The same fixture without `tokens.resolver` fails with the hint above
- [ ] `dta diff` reads a base whose resolver document has a non-standard name (named in the config)
- [ ] Existing snapshots unchanged
- [ ] All gates pass, and the GitHub run is green

## Notes

Found while running DTA against Terrazzo's resolver fixtures (`terrazzoapp/terrazzo`, `packages/parser/test/fixtures/complex-resolver`, `packages/plugin-css/test/fixtures/permutations-include`) on 2026-12-15. Build our own fixture; don't copy theirs.
