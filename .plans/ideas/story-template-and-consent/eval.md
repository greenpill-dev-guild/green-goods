# Story Template and Consent Vocabulary Evaluation Plan

## Release Gates

1. Correctness: each rule in the spec's [enforcement table](spec.md#3-where-each-rule-is-enforced) is proved where the table says it lives.
2. Usability: a steward can ask, and a gardener can answer, without help from the team.
3. Regression safety: every existing record still passes, and no existing ontology id or value changes.
4. Evidence quality: no test or example uses a real person.
5. Human judgment: the maintainer approves the wording; a qualified person reads the ask (D15).

## Acceptance Checks

Evidence is empty because nothing has been built. Rows with owner "outside" are proved outside this
repository; the hub records only that they passed, never a private detail.

| ID | Behavior Boundary | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-1 | Ontology | The four terms and two relation kinds pass the gate, and no existing id or member changed | `state_api` | |
| AC-2 | Agent manifest | It carries the three value lists and both kinds with their ids; `story-consent` has no members | `state_api` | |
| AC-3 | Consent record | Each of E3, E4 and E5 refuses its bad fixture and passes its twin | outside | |
| AC-4 | Consent in force | A draft, future, withdrawn or expired consent supports nothing; the same record with good dates does | outside | |
| AC-5 | Story and consent | The E6 cases below | outside | |
| AC-6 | Names | A private name in a team or public story fails without `name` consent, and passes with it in that story only | outside | |
| AC-7 | Reuse, flags and images | E7, E9, E10, E11 and E13 each refuse their bad fixture and pass their twin | outside | |
| AC-8 | Team copy | No consent record, consent id or title, `given-by` target id, or `sources` appears in the team copy or the team page. A `by-name` story passes with the person's agreed name and credit line in its text | outside | |
| AC-9 | Public wording | The ask says what, where, who sees it, how to be credited, the AI sentence, that no is fine, and how to take it back; three languages | `ui` | |
| AC-10 | First story | Published with a consent in force for every `person` source, after a person read it against E14 and E15 | outside | |
| AC-11 | Withdrawal | On a copy: the checker fails the story the same day, passes once the material is gone, and the take-down fits D10 | outside | |
| AC-12 | QA review | The pages follow P1 to P9 and hold no real person | `qa_pass_1` | |
| AC-13 | Regression review | The ontology check and the live records pass on the merged manifest | `qa_pass_2` | |

### Story and consent cases (AC-5)

| Case | Expected |
|---|---|
| `person` source with no `consent` in a team or public story | Fails |
| The same source in a private draft | Passes |
| A consent id that does not exist, or names a record of another type | Fails |
| A consent that covers a different story | Fails |
| Scope is `words`; the source uses `words, photo` | Fails, naming `photo` |
| `shared_with: team` behind a `public` story | Fails |
| `shared_with: team` behind a `team` story | Passes |
| Two people, one consent withdrawn | Fails, naming that source only |
| `uses` or `consent` on a source that is not a `person` | Fails |
| A story told only from `record` sources | Passes with no consent |
| An older manifest without `story-consent`, and today's records | Passes as it does now |

## Test Strategy

- Unit: the private checker's own suite, extended with the cases above. Invented names only.
- Integration: the private checker against the manifest this repository generates.
- E2E / Playwright: none. Step 5b needs labeled captures, not a new test.
- Manual checks: the read before publication, the ask read aloud, and the withdrawal rehearsal.
- TDD proof: step 1 records its failing and passing runs in the lane handoff. Steps 2 and 3 record
  theirs in their own repository's pull request.

## QA Sequence

### Claude QA Pass 1

- Read the public pages as a gardener, then as a steward. Check each against the privacy rules.
- If blocked, record the blocker in `handoffs/claude-qa-pass-1.md`.

### Codex QA Pass 2

- Start only after `qa_pass_1` is passed.
- Rerun the ontology check and confirm the generated files match their source.
