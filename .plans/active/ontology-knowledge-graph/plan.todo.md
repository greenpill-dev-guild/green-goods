# One Ontology and Knowledge Graph for Green Goods Plan

**Feature Slug**: `ontology-knowledge-graph`
**Stage**: `active`
**Status**: `CLOSED: phases 1a and 1b merged (#2076, #2079, #2080); the private seed and explorer built outside the repository`
**Created**: `2026-12-12T02:40:41.000Z`
**Last Updated**: `2026-12-14T07:00:00.000Z`

Closed on 14 December 2026; see [Closeout](#closeout-2026-12-14). The full decision log, with what the maintainer decided and the details still proposed, is
in [spec.md](spec.md#decision-log).

## Decision Log

| # | Decision | Rationale |
|---|---|---|
| 1 | One ontology, five lenses, tagged sources (D1, D2). | The maintainer wants one thing followed across every team; separate ontologies would hold one garden as several records joined by mappings. |
| 2 | Definitions in this repository; private facts in the private knowledge folder (D3). | The repository is public. People, relationships and the funding pipeline are not. |
| 3 | The first session covers phases 1a, 2 and 3 (D39). Phase 1a adds only what the seed and explorer need; phase 1b carries the rest (P11). | A small first pull request on a sensitive surface, and a walkable graph soon. |
| 4 | New vocabulary extends the existing sidecar (D27). | One ontology in one place; the query API already reads one manifest. |
| 5 | The private checker and the explorer generator live beside the decision-record tool, outside this repository (D26). | That tool already checks the private folder's records. |
| 6 | The explorer uses one small graph library, inlined (D37). The maintainer approved d3-force on 12 December 2026 (O3). | Better layout sooner. Nothing is added to this repository's dependencies. |
| 7 | Tracking is a new cross-team Linear project with an issue per phase (D22). | The maintainer chose it over a single issue. |
| 8 | Step 1a.1 (P12, settled by the implementing session on 11 December 2026; confirmed by the maintainer on 13 December 2026, spec D43): declared terms live in a new sidecar collection, `declared_terms`, each marked `source_status: "declared"`. That value is not added to `OntologySourceStatus`, so no vocabulary, schema, constraint or state machine can carry it, and the checker now rejects any source status other than `implemented` or `specified` on those records. `semantic_status` keeps its meaning: a declared term is `proposed` until the maintainer approves its wording (D17), then `canonical`. A declared term carries a family, an owner (a lens), lenses, an audience (`team` or `public`; never `private` in this repository) and optional value lists, role scope and outside matches. It skips the anchor, symbol, spec-arrival, capability and human-concept checks, and keeps a unique id, a formal anchor and a row in the generated reference. It fails when it names a code anchor or reuses an entity, persona, vocabulary, supporting term or integration id. The loop is its own sidecar section. Files: `packages/shared/src/ontology/types.ts`, `green-goods-ontology.json`, `green-goods-projections.json` (two aliases), `scripts/quality/check-ontology.mjs`, `check-ontology.test.mjs`, `ontology-render.mjs`, `.claude/context/ontology.md`, and the generated `docs/docs/reference/ontology.generated.mdx` and `agent-manifest.generated.json`. | `proposed` already means "wording not accepted", so reusing it for "no code behind it" would leave an approved declared term nowhere to go. Declared terms as entities would need a capability record each, count toward the canonical entity count and sit in the locked Entities table; making those checks conditional is the gate-weakening risk the spec names. |
| 9 | Added to phase 1a by the implementing session on 12 December 2026; confirmed by the maintainer on 13 December 2026, with each kind canonical as worded (spec D44): 14 `relation_kinds` (member of, holds role, based in, uses, tie with, matches, answers and others), each naming the record types at either end, and the integrations listed in the agent manifest. | Step 2.2's checker must resolve every relation kind and target against the manifest, which had neither. Kinds are vocabulary, so they belong in the one ontology (D1). |
| 10 | Decided by the maintainer on 12 December 2026 (O2, replacing P3): a relationship has a stage (not in touch yet, reached out, in conversation, exploring together, working together, paused, ended) and a closeness (knows of us, acquaintance, trusted, close), not one status word. Both are declared value lists in the sidecar. | Warm, dormant and cold mixed how close a tie is with what is happening in it; the two move separately. |
| 11 | Decided by the maintainer on 12 December 2026, changing D20 and the rule that a status is never inferred: the implementing session researches and proposes each relationship's stage and closeness, and the maintainer corrects them. A proposal names who set it, when and on what evidence, and the record stays a draft; only values the maintainer sets validate a relationship. The private checker enforces this. | The maintainer asked for a researched first pass to correct, rather than setting every value from a blank list. Keeping proposals marked and draft means no inferred value reads as confirmed. |
| 12 | Decided by the maintainer on 12 December 2026, after walking the explorer: the next step is a conversational explorer. The knowledge agent answers questions about the graph read-only, cites records and links into the explorer; voice works from the start; views separate the graph by project, by source, and by topic clusters. It gets its own plan. | The static explorer reads well, but asking questions in a natural voice, and pulling in context, is how the team would actually use it. |
| 13 | Decided by the maintainer on 13 December 2026, in a definitions pass family by family (spec D40 to D42): all 31 declared terms are canonical, nine with changed wording; the app's four-role list is named "My garden roles" (O1); the Take up step keeps the brief's "gardeners and garden members". No term id or relation-kind id changed, so the private graph's records still resolve. | Spec D17 makes every declared term's wording the maintainer's call. Each change answered a conflict found in the pass: a glossary collision ("team member", "actions"), a gap with the 2026 brief (associations), a later decision (relationship values may be proposed), or an on-chain fact (no record carries a methodology). |
| 14 | Decided by the maintainer on 13 December 2026 (spec D45, D46): the hub moves to `active`; PRD-1743 and PRD-1745 are Done. The start gate's manifest also proposed a parent tracker issue and a generic rewrite of PRD-1742's title and body; neither was written, because D22 chose a project with one issue per phase, and the Linear project stands where a parent would. | Each phase issue's own done line is met. A parent issue would duplicate the project. |
| 15 | Decided by the maintainer on 14 December 2026, after a fresh agent review of the pull request (spec D47 to D49): the loop's Confirm and Open steps say what the chain checks, the two role groups that restate code are tied to it by the gate, and Audience is reworded for terms and records. The same review led to checker fixes the maintainer did not need to decide: text fields given as lists fail, a declared term cannot reuse a constraint, state machine or schema id or a relation-kind end type, and every chain-backed record kind has a fixture refusing the declared status. | The review found the loop assigning confirmation to a role the chain does not check, two declared terms with code behind them, and an audience list that would slip `private` past the gate. |
| 16 | Step 1b.1, settled by the implementing session on 14 December 2026; confirmed by the maintainer the same day (spec D51): relationship families live in a new top-level sidecar list, `relationship_families`, each with an id, a display, a definition and the entity relationship kinds it groups. Entity relationships keep their kind names and gain no field. Entities may carry `outside_matches` in the shape declared terms use, checked by the same rules; an outside match is metadata and never changes which checks an entity passes. The agent manifest gains `relationship_families`, and the generated reference gains a families table and an outside-match column for entities. Files: `packages/shared/src/ontology/green-goods-ontology.json`, `declared-types.ts` (family and entity outside-match types), `types.ts` (one optional field on `OntologyEntity`), `scripts/quality/check-ontology.mjs`, `check-ontology.test.mjs`, `ontology-render.mjs`, `.claude/context/ontology.md`, and the generated reference, glossary digests and agent manifest. | A separate list adds nothing to the chain-backed entity records the gate keeps strict, and one list makes "each kind in exactly one family" a single check. A `family` field on 44 relationships would spread one decision across 24 entities. |

## Research / Plan Gate

- [x] Record research evidence in `spec.md`
- [x] Identify the existing repo pattern to mirror (the sidecar, its checker and generators; the private folder's decision records)
- [x] List human judgment points before implementation
- [x] Define what is out of scope
- [x] Maintainer settles the open items (D11 to D39, 11 December 2026)
- [x] Create the Linear project and its phase issues (D22): created 12 December 2026, see [Tracking](#tracking)
- [x] Promote this hub to `active` (13 December 2026)
- [ ] Choose the lightest honest validation commands with `bun run check --plan -- --intent push`

## Tracking

One Linear project (`P-PRD-40`) with an issue per phase. All four were created in Backlog, with no
cycle and no assignee. The pull request for a phase names that phase's issue. On 13 December 2026
PRD-1742 moved to In Progress, and PRD-1743 and PRD-1745 to Done on the maintainer's call. PRD-1742 merged in #2076 and is In Review; PRD-1744
(phase 1b) moved to In Progress on 14 December 2026.

| Phase | Issue | Blocked by |
|---|---|---|
| 1a The vocabulary the seed needs | PRD-1742 | none |
| 2 The private seed | PRD-1743 | PRD-1742 |
| 3 The explorer | PRD-1745 | PRD-1743 |
| 1b The rest of the vocabulary | PRD-1744 | PRD-1742 |

`status.json` records the project and the phase 1a issue. They were written by hand in the shape
`record-linear` writes, because that tool could not take its lock in this checkout.

## Requirements Coverage

| Requirement | Lane | Planned Step | Status |
|---|---|---|---|
| FR1 One ontology package | `state_api` | 1a.1 | ✅ committed; push checks pass |
| FR2 Declared terms and their gate | `state_api` | 1a.2, 1a.3 | ✅ committed; push checks pass |
| FR3 Loop and season steps | `state_api` | 1a.4 | ✅ committed; push checks pass |
| FR4 Roles outside a garden | `state_api` | 1a.5 | ✅ committed; push checks pass |
| FR5 Label pairs | `state_api` | 1a.6 | ✅ committed; push checks pass |
| FR6 Private records and checker | none (outside this repository) | 2.1, 2.2 | ✅ 110 seed records pass the private checker (16 tests); its move into dev-surfaces waits on a branch |
| FR7 Seed answers the lens questions | none (outside this repository) | 2.3 to 2.5 | ✅ five rows under Results; step 2.4 deferred by the maintainer on 12 December 2026: every relationship stays a draft, with the implementing session's proposed stage and closeness marked as proposals |
| FR8 Explorer | none (outside this repository) | 3.1 to 3.3 | ✅ library approved (d3-force), page generated, captures taken, walked by the maintainer |

## Start Gate

Before any edit:

1. Read the root guide, [the ontology context](../../../.claude/context/ontology.md), the Shared
   package guide and [spec.md](spec.md).
2. Confirm with the maintainer that this hub moves to `active`. Then run
   `node scripts/harness/plan-hub.mjs linear-sync --feature ontology-knowledge-graph --json` and
   follow the plan skill's start gate against the Linear project the hub records.
3. Check that generators can write into the checkout. On 12 December 2026, Node could write a
   file into an existing folder here but could not create a folder: `plan-hub.mjs scaffold` failed
   with `EACCES`. If a generator needs a new folder, create the folder first. If it still cannot
   write, stop and tell the maintainer.

## Phase 1a: the vocabulary the seed needs

One pull request in this repository, lane `state_api`. Behavior changes in the checker are
proof-gated: write the failing fixture first.

### Step 1a.1: design check, no code

**Files**: read `packages/shared/src/ontology/types.ts`, `scripts/quality/check-ontology.mjs`,
`scripts/quality/ontology-render.mjs`, `scripts/docs/generate.mjs`,
`packages/shared/src/ontology/query.ts`.
**Details**: the vocabulary extends the sidecar (D27). Decide only how a declared term is
represented (P12). `OntologySourceStatus` is `implemented` or `specified` today, and
`OntologySemanticStatus` already has `proposed`. Choose between a new `declared` source status and
the existing `proposed`, and say which existing checks a declared term skips. Add the choice as a
row in the decision log above.
**Done when**: the row names every file that will change.

### Step 1a.2: declared terms in the checker

**Files**: `scripts/quality/check-ontology.test.mjs`, `scripts/quality/check-ontology.mjs`,
`packages/shared/src/ontology/types.ts`.
**Details**: fixtures first. A declared term with a definition, an owner, lenses and an audience
passes. One missing any of those fails. One that names a code anchor fails. A chain-backed term
relabelled as declared fails.
**Done when**: `node --test scripts/quality/check-ontology.test.mjs` passes, after the new
fixtures were seen to fail.

### Step 1a.3: the tag schemes

**Files**: `packages/shared/src/ontology/green-goods-ontology.json`,
`.claude/context/ontology.md`.
**Details**: add `lens` (Product, Research, Growth, Community, Marketing; D38), `audience`
(`private`, `team`, `public`) and `layer` (D16, values per P5). Document declared terms and their
rules in the ontology context, including that the maintainer approves each one (D17). That file
has code owners.
**Done when**: `bun run check --only ontology` passes.

### Step 1a.4: the loop

**Files**: the sidecar, `types.ts`, `scripts/quality/ontology-render.mjs`.
**Details**: add the four steps and seven season steps from the spec's loop table, with the
brief's words first (D28), each naming its roles and the existing entity ids it touches. Render
them into the generated ontology reference.
**Done when**: the checker confirms every id the loop names exists, and the generated reference
shows the loop.

### Step 1a.5: roles

**Files**: the sidecar, and the projections file only if a journey links to a season step.
**Details**: add team member, pilot steward, partner and methodology collaborator as declared
roles (D31). Record "garden member" as all six roles (D11) and the app's narrower list as its own
entry (P1; named "My garden roles" on 13 December 2026, D41). Link each persona to its season steps. Do not change the six
hats or the five personas, and do not add the evidence roles.
**Done when**: the checker passes and the generated personas page changes only by addition.

### Step 1a.6: label pairs

**Files**: `packages/shared/src/ontology/green-goods-projections.json`.
**Details**: audit the existing `aliases` and community terms first. Add only the pairs from the
spec's label table that are missing, each as one concept with two labels (D29).
**Done when**: each public label resolves to one concept, and the glossary anchor check passes.

### Step 1a.7: declared terms for the seed

**Files**: the sidecar.
**Details**: add Person, Organization, Place, Region, Relationship, Funding opportunity, Match,
Partnership, Practice, Playbook, Pattern, Methodology, Standard, Story, Brand asset, Onboarding
stage, Question, Decision, Meeting and Source. Each gets a definition, an owner, lenses, an
audience, and an outside match where the spec tables one. Use the definitions the maintainer set
(D12 to D16). The maintainer approved every term's wording on 13 December 2026 (spec D40).
**Done when**: the checker passes and `listOntologyTerms()` returns the new terms from the
regenerated manifest.

### Step 1a.8: regenerate and gate

**Files**: generated outputs only.
**Details**: run, in order, `bun ./scripts/docs/generate.mjs`,
`bun ./scripts/quality/check-ontology.mjs --generate`, `bun run check --only ontology`, and
`node --test scripts/quality/check-ontology.test.mjs`. Run the generators a second time.
**Done when**: the second run leaves no diff, and the checks the selector returns for the push
intent pass.

## Phase 2: the private seed

Outside this repository: the private knowledge folder and the dev-surfaces repository. Exact
locations are in the private sources note the handoff names. Nothing from this phase is committed
here.

### Step 2.1: the record format

**Details**: one Markdown file per entity (D35). Write the format beside the records. Front
matter: `id`, `type`, `title`, `lenses`, `source`, `audience`, `validation_status`, `checked_on`,
and a `relations` list in which each link is a full assertion (D34): kind, target, source, date
observed, review state and who asserted it. Mirror the folder's decision records.
**Done when**: one hand-written record of each type the seed uses exists and reads cleanly.

### Step 2.2: the checker

**Details**: a dependency-free Python 3 tool beside the decision-record tool (D26), with tests
written first. It checks that ids are unique, that each type exists in this repository's generated
manifest (path passed as an argument), that each relation kind and target resolves, and that
`source`, `audience` and `checked_on` are present. An `index` command writes one index file in
the private folder.
**Done when**: its tests pass, and it rejects a record whose type is not in the manifest.

### Step 2.3: the seed

**Details**: the scope the maintainer chose (D36), in this order: the five lens questions; the
five regions; the two pilot gardens, each walked once around the loop from public chain data and
the public brief; the organizations behind them; the ten integrations, pointing at sidecar ids;
the tier 1 contacts, taken from the registry files already in the folder (D19) with
`validation_status: draft`; a few funding opportunities by Weave identifier. No photos of people
(P8).
**Done when**: the checker passes on the whole seed and every record names its source.

### Step 2.4: confirm statuses

**Details**: list draft relationship records to the maintainer in short batches (D20; ten to
fifteen at a time, P7). Record each status exactly as given. Never infer one.
**Done when**: every tier 1 relationship is `validated`, or the maintainer has said which stay
draft.

### Step 2.5: ask the five questions

**Details**: answer each lens question from the index. Record here, without private names, whether
each got an answer with sources or a named gap.
**Done when**: five rows are filled in under [Results](#results).

### Step 2.6: the knowledge agent's guide

**Details**: draft a short section for the knowledge agent's guide in the private folder (D18,
P6): it reads the graph, quotes in team channels only records marked `team` or `public`, and
changes nothing. Show the draft to the maintainer; do not edit the guide without a yes.
**Done when**: the maintainer has accepted, changed or declined the draft.

## Phase 3: the explorer

### Step 3.1: choose the library

**Details**: propose one small open-source graph layout library, with its licence, size and how it
is inlined (D37, P10). Wait for the maintainer's approval (O3).
**Done when**: the maintainer has approved a library.

### Step 3.2: the generator

**Details**: one command emits one self-contained HTML file into the private folder from the
manifest and the index (D23). The approved library is inlined; the page makes no network calls.
It shows nodes and relations, filters by lens and by role, a view of the loop, search, and a
record panel with sources. One preset per lens question.
**Done when**: the file opens from disk with the network off, and each preset opens the records
that answer its question.

### Step 3.3: proof

**Details**: walk one pilot through all five lenses. Capture the page at 375 and 1280 wide,
labelled as a local static page. The captures stay in the private folder.
**Done when**: the captures exist and the maintainer has walked it.
**Result**: captures at 375 and 1280 wide are in the private folder; the maintainer walked the explorer on 12 December 2026.

## Phase 1b: the rest of the vocabulary

One pull request in this repository, lane `state_api`, from `feature/ontology-rest-of-vocabulary`, cut from `develop`
after phase 1a (PRD-1742) merged in #2076. Tracking: PRD-1744. Checker behavior changes are proof-gated: write
the failing fixture in `scripts/quality/check-ontology.test.mjs` first. Every new declared term,
family name and changed definition goes through the maintainer's approval round (D17), with the
recommended wording first.

### Step 1b.1: design check, no code

**Files**: read `packages/shared/src/ontology/types.ts`, `declared-types.ts`,
`scripts/quality/check-ontology.mjs`, `scripts/quality/ontology-render.mjs`,
`packages/shared/src/ontology/query.ts`.
**Details**: decide how a relationship family is stored (a `relationship_families` list in the
sidecar, each naming its member kinds, against a `family` field on each entity relationship), and
how an existing entity carries outside matches without touching the checks that keep chain-backed
entities strict. Name every file that changes. Add the choice as a decision-log row.
**Done when**: the row names every file that will change.

### Step 1b.2: relationship families

**Files**: `check-ontology.test.mjs`, `check-ontology.mjs`, the sidecar, `declared-types.ts`.
**Details**: fixtures first: every entity relationship kind belongs to exactly one family; a family
naming an unknown kind fails; a kind in two families fails. Then map the 44 existing kinds (41 of
them used once) to a handful of families, keeping every kind's name. Proposed starting families,
for the maintainer to approve or change: structure (instance-of, grouped-in, scoped-to, has-many,
has-tree, run-of, registered-in, anchored-to and their optional forms), record and provenance
(records, recorded-as, recorded-in, summarizes, aggregated-in, represented-by, minted-for,
bundles), action (performed-by, performed-in, reviews, frames, addressed-by, fulfilled-by,
raised-in, offered-in, serves, contributes-to), value (pays, paid-by, pays-for, transfers,
treasury-of, discretionary-fund-of, optionally-paid-through, can-reward-or-access,
lists-and-exchanges, groups-offer-instances), recognition (credited-by, recognized-in,
recognizes-contribution-to) and authority (authority-in, enabled-by-domain-mask). Decide whether
the 14 graph relation kinds join the same families.
**Done when**: the new fixtures were seen to fail, then pass, and every kind has one family.
**Result**: four families approved (spec D50), built in `3e5c5928d`; the fixtures failed 2 of 117 first.

### Step 1b.3: outside matches for existing entities

**Files**: the sidecar, the checker and its fixtures, `ontology-render.mjs`.
**Details**: add outside matches (PROV-O, schema.org, W3C ORG, SKOS, BKC, Weave) to the 24
entities where one fits, as pointers, never claims of conformance. A fixture proves an entity with
outside matches still fails every chain-backed check it failed before.
**Done when**: the checker passes and the generated reference shows the matches.
**Result**: nine entities matched (spec D52), built in `cdd938288`. Also in this phase: every file the check reads now starts it (spec D53, `6ce6995b7`; the review of #2080 found 12 more, the record statuses' evidence files and guide pages, closed in the review fixes).

### Step 1b.4: the remaining declared terms

**Files**: the sidecar.
**Details**: the spec's families still call for terms with no entry yet. Candidates, each checked
against existing entities, supporting terms, community terms and projections before it is added:
Role, Metric definition, KPI, Term, Observation, Evidence, Impact claim, Report, Funding mechanism,
Grant, Contribution, Protocol, Knowledge claim, Feedback, Test and Finding. A term already defined
elsewhere gets an alias or a pointer, not a second entry (FR1). Each goes through the approval
round.
**Done when**: each candidate is added and approved, pointed at an existing entry, or dropped by
the maintainer.
**Result**: 14 terms approved and canonical (spec D55), built in `f9cfa5da3`. Role, Account, Capital,
Domain, Journey, Capability, Approval and Outcome already have entries; Term was dropped.

### Step 1b.5: the impact canon

**Files**: the sidecar, `.claude/context/ontology.md`, this hub.
**Details**: re-check the RESR-6 impact taxonomy (four action domains, the eight forms of capital as
the outcome axis, and its glossary of domain, outcome and indicator) against the 2026 brief and
today's code: the `domain` vocabulary, the `Domain` enum, `actions.json` and the community term
`assessment-measures`. Record each difference (for example "Waste" against "Waste Management",
"Solar" against "Solar (Hub Development)") and put it to the maintainer. Metric definitions stay
with the impact framework research (C3, P9). Then record the taxonomy as the impact canon (D33).
**Done when**: the re-check is recorded here and the maintainer has adopted, changed or held each
difference.
**Result**, 14 December 2026, adopted as the impact canon (spec D54):

| RESR-6 says | Code and brief today | Outcome |
|---|---|---|
| Four action domains | `Domain` enum `SOLAR`, `AGRO`, `EDU`, `WASTE` in the contracts, indexer and Shared | Agrees |
| Domain names Agroforestry, Waste Management, Solar (Hub Development), Education | Public glossary "Solar, Agroforestry, Education or Waste"; app FAQ "Solar, Agro, Edu, and Waste"; admin template group "Waste Management" | Formal names adopted; short forms fine in copy; the FAQ's abbreviations are a separate copy change (D57) |
| Eight forms of capital, enum order is the numbering authority | `Capital` enum in the same order in every representation | Agrees |
| Domain is where the work happens, neither an outcome nor a capital | The `domain` vocabulary's definition says the same | Agrees |
| Outcome is the change a claim asserts, held as SMART targets; indicator is the unit a metric is counted in | The `outcome` and `indicator` supporting terms say the same | Agrees |
| Mutual Credit and Farmer Verification never implemented | No such domain in code | Agrees; its defer-or-drop question stays with the impact framework research |
| Observation, evidence and impact claim adopted by reference | Now declared terms in RESR-6's wording (D55) | Adopted |
| Metric definitions belong to the impact framework research | `metric-definition` only points at them | Agrees (C3, P9) |


### Step 1b.6: the five evidence states

**Files**: the sidecar.
**Details**: a declared value list that points at the Community Evidence Mesh's five states
(private observation, candidate evidence, community-reviewed evidence, protocol record,
methodology-bound claim) without redefining them (C2); its owner stays the Mesh model.
**Done when**: the checker passes and the reference links each state to its owner.
**Result**: folded into the `evidence` declared term on the maintainer's call (spec D56), `f9cfa5da3`.

### Step 1b.7: regenerate and gate

**Files**: generated outputs only.
**Details**: as step 1a.8. Also run the private graph's checker against the new manifest, so no
private record stops resolving.
**Done when**: the second generator run leaves no diff, and the checks the selector returns for the
push intent pass.

## Later, each with its own plan

A story template, which also defines the consent and reuse vocabulary (D21); a funding shortlist;
AT Protocol and ontology-pack mapping; links from capabilities to tests and findings; the evidence
roles (D31); the knowledge agent drafting and maintaining records (D18, O4); a conversational explorer
(decision 12): the knowledge agent answering graph questions by voice and text, with views by
project, source and topic.

## Results

| Lens | Answered with sources, or the gap |
|---|---|
| Community | Answered in part, 12 December 2026: both pilots' progress and hard parts, with sources (the public brief and public garden pages). Gap: what the pilots said about onboarding is not in the graph, one pilot's onboarding stage is unset, person stages are not recorded. |
| Marketing | Answered in part: the one story of Green Goods and one pilot's record-backed story, with sources. Gap: no story for the second pilot, no brand asset records, no comparison across materials. |
| Growth | Answered in part: funds in Weave's catalog and the named platform line up with records in the private graph. Gap: no relationship status is confirmed and no match is recorded, so nothing can be ranked first. |
| Research | Answered in part: how the shared protocol layer and the local flow fit, from the brief, and the ten integrations. Gap: no methodology or standard records; Protocol is a phase 1b term. |
| Product | Named gap: the brief's claim table is the only source in the graph; stability and QA evidence live in the QA catalog, Linear and PostHog. |

## Validation

- [x] `node --test scripts/quality/check-ontology.test.mjs` (110 pass at `6d328fe7f`)
- [x] `bun run check --only ontology` (all guards pass, 0 baselined findings)
- [x] The checks `bun run check --plan -- --intent push` selects (10 of 10 at `1bc5da428`)
- [x] The private checker's own tests (phase 2): 16 pass, and the seed passes lint
- [x] After the definitions pass and the merge of `develop`: the push gate at `7cb5cf319` (10 of 10 fresh), 111 checker tests, and the full generator with the Docs build, twice, with no diff
- [x] After the review fixes: the push gate at `b93506068` (10 of 10 fresh), 115 checker tests, the generator twice with no diff, and the private graph's 110 records
- [x] Phase 1b: the critical push gate at `963a08753` (19 of 19 fresh), 120 checker tests, the generator twice with no diff, and the private graph's 110 records

## Closeout (2026-12-14)

Closed as `closed`: every phase shipped, but the two QA lanes never ran as lanes. A fresh agent's
adversarial review on each pull request, its findings fixed before merge, took their place.

- Phase 1a (the vocabulary the seed needs): #2076, merged 14 December 2026 at `045a4a33f`. PRD-1742
  is In Review.
- The ontology check now runs when a mirrored role source changes: #2079, merged 14 December 2026.
- Phase 1b (families, entity outside matches, 14 more declared terms, the impact canon, every check
  input starting the check): #2080, merged 14 December 2026 at `f23e20ec5`. PRD-1744 is In Review.
- Phase 2 (the private seed, 110 records) and phase 3 (the explorer) were built outside this
  repository. PRD-1743 and PRD-1745 are Done on the maintainer's call.
- The maintainer approved every declared term, relation kind, family, match and canon decision
  (spec D17, D40 to D58). The Linear project stands where a parent issue would (D22), so the hub
  records none.

Still open:
- PRD-1742 and PRD-1744 → Done after the maintainer reviews the merged work.
- The conversational explorer (decision 12) → its own plan, when the maintainer starts it.
- The app FAQ's domain names ("Solar, Agro, Edu, and Waste") against the canon's formal names
  (D57) → a separate copy change, the maintainer's call.
- When the knowledge agent moves from reading to drafting (O4) → the maintainer's call.
- Confirming relationship stages and closeness (step 2.4), and moving the private checker into the
  dev-surfaces repository → outside this repository.
- The story template and its consent vocabulary (D21), a funding shortlist, AT Protocol and
  ontology-pack mapping, links from capabilities to tests and findings, and the evidence roles
  (D31) → each its own plan, as "Later, each with its own plan" lists.
