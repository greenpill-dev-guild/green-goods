# One Ontology and Knowledge Graph for Green Goods Evaluation Plan

## Release Gates

1. Correctness: a declared term cannot pass without a definition, an owner, lenses and an
   audience, and no chain-backed term changes meaning or loses a check.
2. Usability: a team member can follow one pilot garden through all five lenses in the explorer
   and see where each answer came from.
3. Regression safety: the generated glossary, ontology reference and agent manifest change only by
   addition, and regenerate to the same bytes.
4. Evidence quality: research evidence and open assumptions are recorded before implementation.
5. Human judgment: protected surfaces and maintainer-call decisions are called out before merge.
6. Privacy: no personal name, relationship status or private path reaches this repository or a
   pull request.

## Acceptance Checks

| ID | Behavior Boundary | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-1 | Declared terms | Checker fixtures: a complete declared term passes; one missing a definition, owner, lens or audience fails; one naming a code anchor fails | `state_api` | |
| AC-2 | Chain-backed terms stay strict | A fixture relabelling a chain-backed term as declared fails; `bun run check --only ontology` passes with no new baseline entry | `state_api` | |
| AC-3 | Loop and roles | Every id the loop names exists; each season step names its roles; six hats and five personas unchanged | `state_api` | |
| AC-4 | Label pairs | Each public label resolves to one concept; glossary anchors pass | `state_api` | |
| AC-5 | Deterministic output | A second generator run leaves no diff | `state_api` | |
| AC-6 | Private checker | Its tests pass; a record whose type is missing from the manifest is rejected; every seed record names a source | outside this repository | |
| AC-7 | Lens questions | Each of the five returns an answer with sources, or a named gap | outside this repository | |
| AC-8 | Explorer | Opens from disk with the network off; one pilot walked through five lenses; captures at 375 and 1280 wide | outside this repository | |
| AC-9 | QA review | New definitions read plainly and match the spec; drafts for the maintainer are flagged | `qa_pass_1` | |
| AC-10 | Regression and privacy review | Generated docs differ only by addition; the pull request diff holds no private name or path | `qa_pass_2` | |

## Test Strategy

- Unit: checker fixtures in `scripts/quality/check-ontology.test.mjs`; the private checker's own
  tests.
- Integration: `bun run check --only ontology`, which covers declarations, anchors, generated
  output and accepted drift.
- E2E / Playwright: none. The explorer is a private static page, proved by labelled captures.
- Manual checks: the maintainer's markup of new definitions; a walk of one pilot in the explorer;
  a privacy read of the pull request.
- TDD proof: RED/GREEN commands and evidence are recorded in lane handoffs and summarized in
  `status.json`.

## What these checks do not prove

- That a definition is right. A passing checker shows a term has the required fields.
- That a relationship is as warm as recorded. Only the maintainer's confirmation shows that.
- That the vocabulary conforms to any outside ontology. Outside matches are pointers.

## QA Sequence

### Claude QA Pass 1

- Focus on unclear definitions, missing requirements, and test gaps
- If blocked, record the blocker in `handoffs/claude-qa-pass-1.md`

### Codex QA Pass 2

- Start only after `qa_pass_1` is passed
- Re-run targeted validation, read the diff for private data, and close the loop on remaining
  defects
