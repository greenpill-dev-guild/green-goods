# One Ontology and Knowledge Graph for Green Goods - State/API Handoff

## Lane

- Owner: Claude (implementing session, 11 December 2026)
- Branch: `claude/elastic-darwin-6d486c`
- Status: phase 1a implemented and committed; dependency-backed push checks not yet run

## What changed

- Step 1a.1: decision row 8 in [plan.todo.md](../plan.todo.md#decision-log).
- Step 1a.2: the checker rejects `declared` on any chain-backed or code-backed record, and any
  other unknown source status; declared terms get their own rules (`fd106230a`).
- Steps 1a.3 to 1a.7: 29 declared terms, six outside vocabularies, the loop (four steps, seven
  season steps), roles, two aliases and the ontology context section (`6d328fe7f`).
- Step 1a.8: regenerated reference, agent manifest and docs projections in the same commit.

## What remains

- The maintainer approves or changes each declared term's wording (all are `proposed`).
- Dependency-backed push checks (below), then a pull request when the maintainer asks.

## TDD Proof

- RED: `node --test scripts/quality/check-ontology.test.mjs`: the declared-term fixtures failed
  3 of 106 before the checker changed; the role, loop, rendering and formal-anchor fixtures
  failed 4 of 109; the lookup fixture failed 1 of 110.
- GREEN: the same command passes 110 of 110 at `6d328fe7f`.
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

Not run here, because this worktree has no installed packages: the Docs site build inside
`check-ontology.mjs --generate` (the artifacts were written by the same exported function with
only `generate.mjs --check` as its verifier), `format`, `lint`, `test-quality`,
`source-structure`, the docs audit, the mermaid parse test, and Shared's typecheck and Vitest
suite. The selector lists them for the push intent as `blocked:dependencies`.

## Validation Receipt

- Tested implementation commit SHA: pending (the dependency-backed checks above have not run)
- Run at (UTC): pending
- Exact command(s): pending
- Result: pending
- Validated paths: pending
- Worktree identity command and result: pending
- Evidence-only diff command and result (if applicable): not applicable
- Evidence-only worktree-status command and result (if applicable): not applicable

## Risks / Blockers

- Every definition is a proposal until the maintainer approves it (D17).
- "App member roles" is a placeholder name until O1 is settled.
- The "Take up" season step names garden members, following the brief ("Members take them up"),
  not community members as the spec's loop table summarized it.
