# Story Template and Consent Vocabulary Evaluation Plan

## Release Gates

1. Correctness: each rule in the spec's [enforcement table](spec.md#3-where-each-rule-is-enforced) is proved where the table says it lives.
2. Usability: a steward can ask, and a gardener can answer, without help from the team.
3. Regression safety: every existing record still passes, and no existing ontology id or value changes.
4. Evidence quality: no test or example uses a real person.
5. Human judgment: the maintainer approves the wording; a qualified person reads the ask (D15).

## Acceptance Checks

Evidence is empty for each step that is not built yet. Rows with owner "outside" are proved outside this
repository; the hub records only that they passed, never a private detail.

| ID | Behavior Boundary | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-1 | Ontology | The four terms and two relation kinds pass the gate, and no existing id or member changed | `state_api` | `bun run check --only ontology` at `73b1cf353`: passed, 49 declared terms, pack 1.0.0 to 1.1.0. Compared with `develop`'s manifest: four terms and two kinds added, nothing removed or changed |
| AC-2 | Agent manifest | It carries the three value lists and both kinds with their ids; `story-consent` has no members | `state_api` | `src/__tests__/ontology/query.test.ts` at `73b1cf353`: 14 of 14 pass; the new case failed before the terms existed |
| AC-3 | Consent record | Each clause of E3, E4 and E5 refuses its bad fixture and passes its twin, including `adult_confirmed: no`, `name` with `by-role`, and `replaced_by` with no `withdrawn_on` | outside | Step 2's merged test suite, 19 December 2026: passed. Step 3 added the fixture for a title number that differs from the id (E4) |
| AC-4 | Consent in force | A draft, future, withdrawn or expired consent supports nothing; the same record with good dates does | outside | Step 2's merged test suite, 19 December 2026: passed |
| AC-5 | Story and consent | The cases below, for E6, E17 and E18 | outside | Step 3's merged test suite, 19 December 2026: passed |
| AC-6 | Names | The name cases below, for E8 | outside | Step 3's merged test suite, 19 December 2026: passed |
| AC-7 | Reuse, flags and media | E7, E9, E10, E11 and E13 each refuse their bad fixture and pass their twin, including a retired story with no sources, a `public` draft, and each embed form | outside | Step 3's merged test suite, 19 December 2026: passed |
| AC-8 | Team copy | No consent record, consent id or title, `given-by` target id, or `sources` appears in the team copy or the team page, and a consent id typed into a shared record's text, title or `source` fails (E12). A `by-name` story passes with the person's agreed name and credit line in its text | outside | Step 3's merged test suite, 19 December 2026: passed, on invented records |
| AC-9 | Public wording | The ask says what, where, who sees it, how to be credited, the AI sentence, that no is fine, that they see their part first (D21), and how to take it back, at contact@greengoods.app (D20) and within 7 days (D22); three languages | `ui` | 20 December 2026, in part: the steward guide page covers each point in all three languages, and the docs audit, tests and build pass. Still missing: a speaker's read of the Spanish and of the Portuguese |
| AC-10 | First story | Published after a qualified person read the ask (D15), with a consent in force for every `person` source, and after a person read it against the "Review only" column | outside | |
| AC-11 | Withdrawal | On a copy: the checker fails the story at once; it passes only when the source, its labels, the quoted words, the name and any links are gone; the team's reader and rebuilt pages drop the words the same day; the take-down fits D10 | outside | |
| AC-12 | QA review | The pages follow P1 to P9 and hold no real person | `qa_pass_1` | |
| AC-13 | Regression review | The ontology check and the live records pass on the merged manifest | `qa_pass_2` | |
| AC-14 | Private views | A withdrawn consent shows as not in force, with its scope and reach, in the private reader, page and index (E19) | outside | Step 2's merged test suite, 19 December 2026: passed, on invented records |

### Story and consent cases (AC-5)

| Case | Expected |
|---|---|
| `person` source with no `consent` in a team or public story | Fails |
| The same source in a private draft | Passes |
| A consent id that does not exist, or names a record of another type | Fails |
| A consent that covers a different story | Fails |
| A consent from someone other than the source's `given_by` | Fails |
| Scope is `words`; the source uses `words, photo` | Fails, naming `photo` |
| `shared_with: team` behind a `public` story | Fails |
| `shared_with: team` behind a `team` story | Passes |
| Two people, one consent withdrawn | Fails, naming that source only |
| A story with no `sources` that is not retired, private drafts included | Fails |
| A source whose `kind` is misspelled, or whose `ref` is repeated or is not `s` and a number | Fails |
| A `person` source with no `uses` | Fails |
| The source is removed but its label is still in the text | Fails |
| The source and labels are removed but "In their words" still holds text | Fails |
| Two people are quoted; one withdraws, and only their source and labels are removed | Fails on the paragraph with no label |
| A quote carries the label of a source whose `uses` is `photo` only | Fails |
| An editor's note in square brackets, such as `[the harvest]` | Passes |
| `given_by`, `uses` or `consent` on a source that is not a `person`, or a source with no `observed_on` | Fails |
| `shared_with: garden` or `partner` with no `readers`, or with a record of the wrong type | Fails |
| A consent for one garden or partner behind a story for another, or for the team | Fails |
| A `public` consent behind a story for any audience | Passes |
| A newer answer for the same people, with the older consent still open | Fails on the older one |
| A story told only from `record` sources, with "In their words" set to "None" | Passes with no consent |
| An older manifest without `story-consent`, and today's records | Passes as it does now |

### Name cases (AC-6)

| Case | Expected |
|---|---|
| A private person named in the text, title, `source` or `credit`, with no consent | Fails |
| The same person, with a consent in force that covers the story, includes `name`, reaches as far, and is used by a source that lists `name` | Passes in that story only |
| That consent is `shared_with: team` and the story is `public` | Fails |
| That consent exists, but the source is missing or marked `note` | Fails |
| A private organization with a consent of its own that includes `name` | Passes in that story only |
| A person with a public record and no consent for this story | Passes |
| A person or organization with a public record who answered without `name` for this story, or withdrew | Fails |
| The same person is linked from the story but not named in its text | Fails |
| A person who withdrew, then gave a new consent that includes `name` | Passes under the new consent |
| A person with two consents in force for the story, one without `name` | Fails |
| A person who may not be named, but whose file the text mentions | Fails |

## Test Strategy

- Unit: the private checker's own suite, extended with the cases above. Invented names only.
- Integration: the private checker against the manifest this repository generates.
- E2E / Playwright: none. Step 5b needs labeled captures, not a new test.
- Manual checks: the read before publication, the ask read aloud, and the withdrawal rehearsal.
- TDD proof: step 1 records its failing and passing runs in the lane handoff. Step 2 has
  deliberate breakages instead of a failing first run. Step 3 records its runs in its own repository's
  pull request.

## QA Sequence

### Claude QA Pass 1

- Read the public pages as a gardener, then as a steward. Check each against the privacy rules.
- If blocked, record the blocker in `handoffs/claude-qa-pass-1.md`.

### Codex QA Pass 2

- Start only after `qa_pass_1` is passed and steps 6 and 7, which have no lane here, are finished.
- Rerun the ontology check and confirm the generated files match their source.
