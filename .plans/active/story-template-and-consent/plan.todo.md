# Story Template and Consent Vocabulary Plan

**Feature Slug**: `story-template-and-consent`
**Stage**: `active`
**Status**: `ACTIVE: steps 1 to 4 done, one machine still to update. English ask and privacy section reviewed. Step 5a speaker reads deferred`
**Linear Issue**: PRD-1783 (steps 1 and 5a), PRD-1786 (step 5b)
**Linear Project**: Ontology and Knowledge Graph
**Linear Source**: source:plans
**Created**: `2026-12-19`
**Last Updated**: `2026-12-21`

## Decision Log

D1 to D22 live in the [spec](spec.md#5-decision-log). The maintainer decided D1 to D19 on 19 December
2026 and D20 to D22 on 20 December 2026, taking each recommendation. Record any later change there, with its date.

On 20 December 2026 the maintainer answered four questions:

- The consent exception stays. A `garden` or `partner` story may name an organization it otherwise could
  not, when that organization has consented.
- "Funders only", with no funder named, stays under D2 until a person first says it. Then reopen D2
  and keep the story `private` until the maintainer decides.
- Step 5a may start.
- The 2026 brief was published in the Green Goods shared drive on Google Drive.
  **Still needed from the maintainer:** the publication date.

## Research / Plan Gate

- [x] Research evidence is in the [spec](spec.md#research-evidence)
- [x] Pattern to mirror: the relationship record, whose value lists are public terms and whose values
      are private fields
- [x] Human judgment points and out-of-scope items are listed
- [x] The maintainer answered D1 to D19 (19 December 2026)
- [x] The hub is `active`. Steps 1 and 5a share a Linear issue. Step 5b has its own.

## Steps

Each step is one session. "Public" lands in this repository; "private" does not. "Needs" lists the
earlier steps and the decisions each step follows.

| Step | Where | Needs | Before | After | Proof |
|---|---|---|---|---|---|
| 1. Terms | Public | D1 to D4, D13 | No words for consent, reuse or credit | `story-consent`, `consent-scope`, `reuse-status` and `attribution` are declared terms; `given-by` and `covers` are relation kinds; the reference and the manifest are regenerated. The maintainer approved the wording, so they are `canonical`, and the manifest's content version is raised | `bun run check --only ontology`; the manifest assertion in AC-2; the private checker passes today's records against the new manifest |
| 2. Consent record | Private checker | Step 1, D5, D6, D9, D11 | `story-consent` has no field rules, and the checker cannot read the template's lists | The checker reads `scope`, `sources` and `published_at` as lists, and enforces E3, E4 and E5. The private views show a consent's state (E19). Merged, and updated on every machine that runs it. The day is passed in | Failing fixtures first, then the checker's whole test suite |
| 3. Story rules | Private checker | Step 2, D7, D12, D19 | A story has only the common fields, and any private name in its text fails | A branch enforces E6 to E13, E17 and E18, with the new name rule and the wider media check. It also lets a `garden` or `partner` record point only at public records and its own group's (AC-14 of the [AT Protocol plan](../../ideas/atproto-ontology-pack-mapping/eval.md)), except a person or organization a story names with their consent. Merged after step 4 | Failing fixtures first; the team-copy search in AC-8 |
| 4. Records and guide | Private records | Step 3, D10 | The existing stories lack the new fields | The private guide holds both templates and the withdrawal steps; each existing story is on the template. Step 2's checker can already read the new lists, so nothing breaks before step 3 merges, which it does last and then updates every machine that runs it | The checker passes every live record on step 3's branch and again after its merge; the generated pages are current |
| 5a. The ask | Public | Step 1, D14, D18, D20 to D22 | No public wording for asking | A steward guide page with the ask in three languages, and a short "People in stories" section and checklist line in brand voice | `bun run check --plan -- --intent push` picks the docs checks; a speaker reads each translation |
| 5b. Privacy page | Public | Step 5a, D15 | The page covers messaging and records, not stories | A short section on stories and on taking a yes back, in three languages | Catalog checks; labeled captures at 375 and 1280 wide |
| 6. First story | Private, then published | Steps 4, 5a and 5b, D8, and the qualified read of the ask (D15) | No story holds a person's material under these rules | One pilot story is published with its consent, and a withdrawal is rehearsed on a copy | AC-10 and AC-11 |
| 7. Look back | Private | Step 6, D17 | Nobody has listed the people in material already published | Each recognizable person is listed, then asked, credited or replaced. The 2026 brief is published, so it is in scope | The list is empty or each row has an outcome |

Steps 2 and 3 change who sees a private name, so each gets a fresh reviewer before it merges.

Step 5a can run beside steps 2 to 4. It needs only the terms.

## Requirements Coverage

| Requirement | Lane | Planned step | Status |
|---|---|---|---|
| A consent vocabulary in the ontology | `state_api` | 1 | Merged |
| Who, when, what, with whom, reuse, credit and withdrawal on a private record | None (private) | 2 | Merged; one machine still to update |
| A story template that names its sources and consents | None (private) | 3, 4 | Done; one machine still to update |
| Public wording for the ask, the rules and the privacy page | `ui` | 5a, 5b | The maintainer reviewed both English texts. Step 5b is in three languages. The step 5a speaker reads are deferred. See the [UI handoff](handoffs/claude-ui.md). |
| Proof with a real story and a withdrawal | None (private) | 6 | ⏳ |
| Material already published | None (private) | 7 | ⏳ |

## TDD / Proof Order

- [x] Step 1: write the manifest assertion first and see it fail
- [x] Step 2: rules and tests landed together, with no failing-first run recorded. Breaking the rules on
      purpose 62 times was caught every time
- [x] Step 3: write each failing fixture and its passing twin before the rule, and add the one step 2 lacks
      (a consent whose title number differs from its id, E4)
- [ ] Steps 5a and 5b: no test-first proof; wording is checked by the docs and catalog checks and a reader

## Lane Checklists

### State / API (step 1)

- [x] Add the terms with family `outputs`, owner `community` or `marketing`, and audience `public`
- [x] Leave `audience`, `story` and every existing id unchanged
- [x] Regenerate with the two commands in the [ontology change protocol](../../../.claude/context/ontology.md#change-protocol)
- [x] Use no real name in any fixture

### UI (steps 5a and 5b)

Step 5a:

On 20 December 2026 Pacific time (21 December UTC), the maintainer read the full English ask
as written and gave the go-ahead for step 5b. Keep the step 5a script as reviewed. Use a more
casual voice for the privacy page, closer to how the maintainer speaks. Both translation reads
are deferred. The [pre-publication checks](spec.md#human-judgment-points) still apply.

- [x] Read brand voice before writing; keep the ask at about a 6th-grade reading level
- [x] Add the English, Spanish and Portuguese wording together, on one [steward guide page](../../../docs/docs/community/steward-guide/asking-for-story-consent.mdx)
- [x] Add "People in stories" and a checklist line to [brand voice](../../../docs/docs/reference/brand-voice.mdx)
- [x] Put no real person, quote or photo on the page
- [x] Give the page its own opening picture, as the [docs README](../../../docs/README.md) asks of every guide: tools or a place, no people
- [x] Mark the Spanish and Portuguese sections with their language for screen readers. The docs editor's save test refuses a plain `lang` wrapper, so this needs a small editor component
- [ ] A Spanish speaker reads the Spanish wording
- [ ] A Portuguese speaker reads the Portuguese wording
- [ ] Remove the page's "Check with us before you use it" note only after both translation reads and the qualified review for the pilot's country (D15)

Step 5b:

- [x] The maintainer approved the English privacy wording on 20 December 2026 Pacific time (21 December UTC) and asked for Spanish and Portuguese and a PR into `develop`
- [x] Read brand voice before writing, and add English, Spanish and Portuguese strings together
- [x] Add no real person, quote or photo to the story section

### QA

- [ ] Pass 1: read the ask aloud as a gardener would hear it; check it against P1 to P9
- [ ] Pass 2: rerun the ontology check and the private checker against the merged manifest

## Outside This Plan

- A store for story photos that the website can read and Green Goods can delete from (D8).
- An export to the Regen Knowledge Commons, once its schema is ratified (D16).
- A consent screen in the app or the Hub, if asking by form or message proves too slow.

## Validation

- [x] `node scripts/harness/plan-hub.mjs validate`
- [ ] The checks that `bun run check --plan -- --intent push` selects for each public step
