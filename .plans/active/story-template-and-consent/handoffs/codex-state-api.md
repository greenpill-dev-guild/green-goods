# State lane: step 1, the ontology terms

## What changed

- `packages/shared/src/ontology/green-goods-ontology.json` has four new declared terms
  (`story-consent`, `consent-scope`, `reuse-status`, `attribution`) and two new relation kinds
  (`given-by`, `covers`), in the wording the maintainer approved on 19 December 2026.
- The pack version goes from 1.0.0 to 1.1.0, and the reference page, manifest and source digests are
  regenerated.
- One case in `query.test.ts` pins what the private checker depends on: `story-consent` has no values,
  the three lists keep their ids, and both links start from a consent.

## What remains

- Review and merge (PRD-1783). Then step 2, in the private checker's own repository.
- Step 2 must say where `garden` and `partner` sit in the audience order if the ontology pack plan has
  added them by then.
- When the pack plan adds `publication` to every term, these four need a value. A consent is never
  published.

## TDD Proof

- RED: `bun run --cwd packages/shared test -- src/__tests__/ontology/query.test.ts` failed 1 of 14: the
  new case found no `story-consent` term.
- GREEN: the same command passes 14 of 14.
- Proof limit: none

## Validation Receipt

- Tested implementation commit SHA: `73b1cf3537015ca61adc71334ec7ff835eb46ff7`
- Run at (UTC): `2026-12-19T21:56:53Z`
- Exact command(s): `bun run --cwd packages/shared test -- src/__tests__/ontology/query.test.ts && bun run check --only ontology`
- Result: 14 of 14 tests pass; the ontology gate passes with 49 declared terms and 0 baselined findings, and measures the pack as a minor change from 1.0.0 to 1.1.0.
- Validated paths: `packages/shared/src/ontology`, `packages/shared/src/__tests__/ontology`, `docs/docs/reference/ontology.generated.mdx`, `scripts/quality/check-ontology.mjs`
- Worktree identity command and result: `git status --porcelain=v1 --untracked-files=all -- packages/shared/src/ontology packages/shared/src/__tests__/ontology docs/docs/reference/ontology.generated.mdx scripts/quality/check-ontology.mjs` → empty

The private graph's existing records also pass its checker against the new manifest.
