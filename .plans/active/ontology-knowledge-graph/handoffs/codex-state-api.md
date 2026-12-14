# One Ontology and Knowledge Graph for Green Goods - State/API Handoff

## Lane

- Owner: Claude (implementing session, 11 December 2026; finishing session, 13 December 2026)
- Branch: `claude/ontology-vocabulary-8589c4` (carries `claude/elastic-darwin-6d486c`)
- Status: phase 1a implemented and every declared term approved; the pull request into `develop` is next

## What changed

- Step 1a.1: decision row 8 in [plan.todo.md](../plan.todo.md#decision-log).
- Step 1a.2: the checker rejects `declared` on any chain-backed or code-backed record, and any
  other unknown source status; declared terms get their own rules (`fd106230a`).
- Steps 1a.3 to 1a.7: 29 declared terms, six outside vocabularies, the loop (four steps, seven
  season steps), roles, two aliases and the ontology context section (`6d328fe7f`).
- Step 1a.8: regenerated reference, agent manifest and docs projections in the same commit.
- Definitions pass, 13 December 2026: the maintainer approved all 31 declared terms and the 14
  relation kinds (`b7d8fd1b1`, `d3a0a9e0f`, `bdac530c5`, `d9e138a3b`); spec D40 to D44.

## What remains

- Bring in `develop`, run the push gate at the new head, and open the pull request (PRD-1742).
- Phase 1b (PRD-1744) after phase 1a merges.

## TDD Proof

- RED: `node --test scripts/quality/check-ontology.test.mjs`: the declared-term fixtures failed
  3 of 106 before the checker changed; the role, loop, rendering and formal-anchor fixtures
  failed 4 of 109; the lookup fixture failed 1 of 110.
- GREEN: the same command passes 111 of 111 at `1bc5da428` (the relation-kind fixture failed first at `6d328fe7f`).
- Proof limit: fixtures prove required fields and ids, not that a definition is right.

## Validation

Run at `6d328fe7f`, 12 December 2026 (UTC):

- `node --test scripts/quality/check-ontology.test.mjs`: 110 pass, 0 fail.
- `bun run check --only ontology`: all guards pass, 0 baselined findings, 29 declared terms and
  7 season steps valid, 94 term entries resolved (65 before).
- Second generator run (`bun ./scripts/docs/generate.mjs`, then the ontology artifacts): nine
  generated files byte-identical, `git status` unchanged.
- `node --test scripts/docs/generate.test.mjs`: 48 pass. `node scripts/docs/generate.mjs --check`,
  `node scripts/design/check-em-dashes.mjs` and `node scripts/quality/check-react-patterns.js`
  pass.
- Through the query module: 58 terms, 29 declared; "shared fund", "certificate", "promise",
  "supporter" and "operator" each resolve to one concept.

After `bun install --frozen-lockfile` (approved by the maintainer), the full generator ran with the
Docs site build (`[SUCCESS] Generated static files`, every status guide and glossary link resolves),
and a second run of both generators left the working tree byte-identical. Relation kinds and the
integrations list were added to the manifest (`dd1fb4d18`), the generated digests refreshed after
the formatter (`0d1d163d8`), and the declared types moved to `declared-types.ts` to keep `types.ts`
under its 500-line limit (`1bc5da428`).

## Validation Receipt

- Tested implementation commit SHA: `b9350606800693c32ca73b8ecc40797b1339beca` (after the review fixes and the merge of `origin/develop` at `47dbcaf7a`)
- Run at (UTC): `2026-12-14`, by hand and again by the pre-push hook
- Exact command(s): `node scripts/dev/ci-local.js --intent push --test-path shared:src/__tests__/ontology/query.test.ts`
- Result: passed; 10 fresh passes, 0 reused, 0 unrun (format, lint, test-quality, shared-test, docs-authority, source-structure, ontology, docs-generated, em-dashes, react-patterns)
- Also run at that head: `node --test scripts/quality/check-ontology.test.mjs` (115 of 115; the type, id and mirror fixtures failed 3 of 115 before the checker changed), `bun ./scripts/quality/check-ontology.mjs --generate` with the Docs build, twice, with no diff, and the private graph's checker against the new manifest (110 records pass)
- Validated paths: `packages/shared/src/ontology/**`, `packages/shared/src/__tests__/ontology/query.test.ts`, `scripts/quality/check-ontology*.mjs`, `scripts/quality/ontology-render.mjs`, generated docs under `docs/`, `.claude/context/ontology.md`, this hub
- Worktree identity command and result: `git status --porcelain=v1 --untracked-files=all` → empty
- Evidence-only diff command and result (if applicable): `git diff --name-only b93506068 HEAD` → this handoff and `plan.todo.md` only
- Evidence-only worktree-status command and result (if applicable): `git status --porcelain=v1` → empty after the evidence commit

## Risks / Blockers

- Resolved 13 December 2026: every definition is approved (D40); the four-role list is named
  "My garden roles" (D41); the Take up step keeps the brief's garden members (D42).
