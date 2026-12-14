# One Ontology and Knowledge Graph for Green Goods Spec

**State as of 13 December 2026:** agreed in a planning conversation with the maintainer on 11
December, who settled every open item in a round of questions the same day. Phase 1a, the private
seed and the explorer were built on 12 December. On 13 December the maintainer approved the wording
of every declared term and settled O1. The [decision log](#decision-log) separates what the
maintainer decided from the details still proposed under those decisions.

## Summary

Extend the existing ontology sidecar from the protocol's interior to everything the five teams
work with: roles outside a garden, organizations, places, methodologies, funding, stories and
research questions. It stays one ontology. A term or a fact differs from another only by tags:
which team lenses it serves, where it comes from, and who may see it. Definitions live in this
repository. Private facts live as Markdown records in the maintainer's private knowledge folder. A
generated page lets people walk the result.

## Users

- Primary: the maintainer, the scheduled agent routines, and the core team.
- Secondary: pilot stewards and partners, through what the team chooses to show them.

## Functional Requirements

1. **FR1.** New terms join the existing sidecar package. One identifier per thing; no second
   glossary.
2. **FR2.** A declared term carries a definition, an owner, lenses and an audience. The gate
   enforces that without loosening any check on a chain-backed term.
3. **FR3.** The loop and the season steps are in the ontology with their roles and entity ids, and
   appear in the generated reference.
4. **FR4.** Roles outside a garden exist as a declared set. Each sense of "member" is its own
   entry.
5. **FR5.** Each pair of public and protocol labels resolves to one concept.
6. **FR6.** Private facts are Markdown records, checked against the public manifest.
7. **FR7.** The seed answers each lens question with sources, or names the gap.
8. **FR8.** The explorer is generated from the manifest and the private index, filters by lens and
   role, and opens a record with its sources.

## The model

### Two axes

- **Lens**: who is asking. Product, Research, Growth, Community, Marketing.
- **Source**: where a fact is true. The chain and indexer, this repository, Linear, the private
  knowledge folder, Weave, or an outside publisher.

Every term names the lenses it serves. Every fact names its source. Neither axis splits the
ontology.

### The loop

The public 2026 brief gives the loop in four steps and a season in seven. They are the spine every
lens shares, with the brief's words first (D28).

| Step | Season steps | Who acts | Existing sidecar entities |
|---|---|---|---|
| Needs | Assess | Stewards and evaluators assess and name what the place needs | `assessment`, `need` |
| Promise | Open, Take up | Stewards open the season; gardeners and garden members take up, as themselves or for their garden (D42) | `commitment-pool`, `commitment-cycle`, `commitment` |
| Work | Work, Review | Gardeners record; stewards review | `action`, `work`, `work-approval` |
| Support | Confirm, Report and fund | The person served confirms; funders fund | `cookie-jar`, `vault`, `hypercert` |

### Roles

One word does three jobs today: a hat (authority on chain), a persona (docs and journeys) and an
audience (public copy). Each role stays one concept that appears in several places.

| Role | Hat authority today | Journey steps written | Who it is outside the garden |
|---|---|---|---|
| Gardener | Submit work | 7 | A person onboarded in a pilot |
| Steward (operator in deployed contracts) | Approve work that is not their own, grant roles, run the garden | 9 | A person, usually with an organization behind them |
| Evaluator | Write assessments; cannot approve work | 2 | A methodology collaborator, possibly an organization |
| Funder | None needed to give | 5 | A person or an organization: a supporter, a program, a foundation |
| Community member | Give testimony | 3 | A local resident, often the person a promise served |
| Owner | Everything a steward can, plus owner settings | 0 | No persona exists |

- A role is not a person. A person or an organization holds a role in a garden, with a source and
  a term.
- The six hats stay chain canon. A **garden member** is anyone holding any of them (D11).
- A second set of roles, declared by the team, covers roles outside a garden. It starts with team
  member, pilot steward, partner and methodology collaborator. The evidence roles other sources
  name (originator, reviewer, source steward, auditor and others) wait for the evidence work
  (D31).
- The [local-first hub's role map](../../ideas/green-goods-local/identity-role-mapping.md) already keeps a role, an account
  link, a key grant and a public permission as four separate records. This plan follows it.

### Two axes for a record

- **Maturity**: how far a record has been reviewed. The Community Evidence Mesh evidence model
  owns the five states (private observation, candidate evidence, community-reviewed evidence,
  protocol record, methodology-bound claim).
- **Audience**: who may read it. For garden records the
  [Grove sharing contract](../../ideas/green-goods-local/community-sharing.md) owns the levels; the public brief shows
  them as three rings (local, selected sharing, public). For facts in the private knowledge
  folder the values are `private`, `team` and `public`, extending the field its decision records
  already use.

The two are independent. Nothing moves to a wider audience because it matured. **Layer** is a
third, separate thing: the technology that carries a record (D16).

### Families

The ten families are accepted (D30).

| Family | Terms | Where a definition exists |
|---|---|---|
| Actors | Person, Account, Organization, Garden, Role | Sidecar (Garden, Hat, personas); Knowledge Commons draft (Person, Organization) |
| Places | Place, Region | Knowledge Commons draft; Weave (based in, works in) |
| Concepts | Domain, Capital, Metric definition, KPI, Term, Onboarding stage, Layer | Sidecar; RESR-6 taxonomy; the indicator register; [definitions below](#definitions-set-on-11-december-2026) |
| The loop | Need, Assessment, Commitment, Action, Work, Observation, Evidence, Approval, Outcome, Impact claim | Sidecar; RESR-6 taxonomy; Community Evidence Mesh |
| Methods | Practice, Playbook, Pattern, Methodology, Standard | BKC ontology; Knowledge Commons draft; the measurement framework document |
| Outputs | Story, Report, Brand asset | [Definitions below](#definitions-set-on-11-december-2026) |
| Support | Funding mechanism, Funding opportunity, Grant, Vault, Shared fund, Impact certificate, Match, Partnership, Contribution, Relationship | Sidecar; Weave; Regen Commons ontology draft; definitions below |
| Tools | Protocol, Integration | Sidecar integrations; Knowledge Commons draft |
| Knowledge | Source, Question, Knowledge claim, Meeting, Decision, Feedback | BKC ontology; Knowledge Commons draft; the private folder's decision records |
| Quality | Journey, Capability, Test, Finding | Sidecar projections; the QA catalog |

Corrections the sources forced on earlier drafts of this table:

- Evidence is one thing in five states, with Observation before it. It is not two terms.
- Claim is two terms: an impact claim bound to a methodology, and a knowledge claim tied to a
  source.
- Assessment is its own record and the first step of a season.
- An impact certificate (a Hypercert on chain) sits on the funding side, not among outputs.
- Indicator is three things: an initiative KPI, an ecological reading, and a versioned metric
  definition. The impact framework research owns metric definitions; this ontology points to them.

### Definitions set on 11 December 2026

These terms had no definition in any source read for this plan. The maintainer chose each one on
11 December and approved the wording below on 13 December 2026 (D40). The sidecar holds the
approved text of all 31 declared terms.

| Term | Definition |
|---|---|
| Garden member | Anyone holding any of the six roles in a garden. |
| Story | Any account a garden or Green Goods publishes about its work. It is flagged record-backed when every number and claim traces to approved work or an assessment. |
| Relationship | A tie between Green Goods, or someone on the team, and an outside person or organization, with a stage and a closeness the maintainer sets and the date it was last checked. |
| Brand asset | Anything that fixes how Green Goods, a garden or a partner presents itself: name and wordmark, voice rules, colors and type, imagery, sound and music themes, and templates. |
| Onboarding stage | Two lists: where a garden is in getting started, and where a person is in getting set up. |
| Layer | Where a record lives and travels: on the community's devices, over a shared protocol, or on a public chain. It says nothing about who may read the record. |

### Methods

Five terms (D32).

| Term | Meaning |
|---|---|
| Practice | What a community does on the ground |
| Playbook | How to run it locally, step by step |
| Pattern | What several practices have in common |
| Methodology | How results are measured and verified |
| Standard | An outside rule set a methodology can hand off to |

An Action is measured under a Methodology. A garden's Assessment names the methodology or standard
its measurements hang from. An Evaluator attests to it.

### Tags

Every term carries: a stable `id`, its `lenses`, a `source_status`, and an `audience`. Every
private fact also carries its `source`, a `checked_on` date and a `validation_status` of `draft`
or `validated`.

`source_status` keeps today's `implemented` and `specified`. A term the team defines with no code
behind it is *declared*; step 1a.1 of the plan decides how the sidecar represents that.

Each link between two private records is stored as an assertion (D34): subject, relationship,
object, source, date observed, review state and who asserted it. The Regen Commons ontology draft
and the Grove knowledge contract both use this shape.

### Labels

Public copy and the protocol often name one thing twice. Each pair is one concept with two labels
(D29). Nothing is renamed in code.

| Public label | Protocol label |
|---|---|
| Promise | Commitment |
| Shared fund | Cookie jar |
| Certificate | Hypercert |
| Supporter | Funder |
| Steward | Operator |

### Lens questions, as of 11 December 2026

| Lens | Current question |
|---|---|
| Community | Are our pilot gardens having a good experience as they onboard, and what should change for the next pilot? |
| Marketing | What is the one story of Green Goods and of each pilot, and does everything we present tell it the same way? |
| Growth | Which partnerships and funding should we pursue first: through our pilots, through protocols and platforms such as Ma Earth, and in the regions where we have roots? |
| Research | How do the shared layer on AT Protocol and the fully local flow fit together, and which protocols, integrations and methodologies do we build on? |
| Product | Where is the product not yet stable or consistent, and what must automated QA prove before we trust a release? |

These change. Each is a dated record in the private folder that a later one replaces.

### Weave

| Weave term | Term here | Note |
|---|---|---|
| Initiative | Garden, Organization | One Weave initiative per pilot, plus one for Green Goods |
| Need, Offer | Need, Commitment | Same eight forms of capital. Weave's are public listings between initiatives; Green Goods' live inside a garden's pool. Map them, do not merge them. |
| Opportunity | Funding opportunity | Refer to Weave's fund and program identifiers; do not copy the catalog |
| Match | Match | Keep the reason, evidence, date and unknowns. An opportunity is never eligibility. |
| Recipe | Partnership | Statuses run from forming to funded |
| Based in, works in | Place relationships | Where the regions attach |
| Lenses | Type of work | "Lens" here means the five team views (D38) |

### Outside vocabularies

Borrow before inventing. An outside match is a pointer, never a claim of conformance.

| Vocabulary | Use here |
|---|---|
| [PROV-O](https://www.w3.org/TR/prov-o/) | Who did what, from what, and when; recorded time against the time the work happened |
| [W3C ORG](https://www.w3.org/TR/vocab-org/) | A person or organization holding a role in a group |
| [SKOS](https://www.w3.org/TR/skos-reference/) | Concept schemes, public and alternate labels, translations, exact and close matches |
| schema.org | Person, Organization, Place, Grant |
| Dublin Core | Title, author, date and license on stories and reports |
| [BKC ontology](https://github.com/BioregionalKnowledgeCommons/Octo) | Practice, Pattern, Playbook, Question, Claim, Evidence, and an outside match for commitments |
| [Weave](https://github.com/regen-commons/weave) | Need, Offer, Opportunity, Match, and the public support listing record |

## Decision Log

### Decided by the maintainer

D1 to D10 came from the planning conversation. D11 to D39 are the option the maintainer chose for
each question on 11 December 2026. The 12 December decisions are rows 10 to 12 of the
[plan's decision log](plan.todo.md#decision-log). D40 to D46 came from the definitions pass on 13
December 2026, D47 to D49 from the pull request's review on 14 December, D50 to D53 from phase 1b's first round the same day, D54 to D57 from its term rounds, and D58 from its review.

| # | Decision | When |
|---|---|---|
| D1 | One unified ontology that grows in several directions and is read through lenses. Not three separate ontologies. | 11 Dec 2026 |
| D2 | The shape is one ontology, five lenses, and tagged sources. | 11 Dec 2026 |
| D3 | The private half lives in the maintainer's private knowledge folder, which agents and the team can read. | 11 Dec 2026 |
| D4 | The readers are the maintainer, the routines and the team. People need a visual graph that is easy to explore and query. | 11 Dec 2026 |
| D5 | Each lens has its own core question about where Green Goods is now. The five above are accepted as a start. | 11 Dec 2026 |
| D6 | Methodologies belong in the core. | 11 Dec 2026 |
| D7 | Weave's terms are captured, above all for Growth. Using Weave as the substrate for finding opportunities and partners is a direction under consideration. | 11 Dec 2026 |
| D8 | The order of work for the coming year: pilot communities, then storytelling and marketing, then funding and growth, then product. | 10 Dec 2026 |
| D9 | The public 2026 brief is the anchor for current context. | 11 Dec 2026 |
| D10 | This is planned in one session and implemented in a new one that starts from a clear outline. | 11 Dec 2026 |
| D11 | "Garden member" means all six roles. | 11 Dec 2026 |
| D12 | A Story is any account, flagged when it is record-backed. | 11 Dec 2026 |
| D13 | A Relationship is one of our outside ties, not any tie between two actors. | 11 Dec 2026 |
| D14 | A Brand asset is any presentation asset, not approved files only. | 11 Dec 2026 |
| D15 | Onboarding stage covers both the garden and the person. | 11 Dec 2026 |
| D16 | Layer is kept as a term. | 11 Dec 2026 |
| D17 | The maintainer approves every new declared term and every changed definition. | 11 Dec 2026 |
| D18 | The knowledge agent reads the private graph read-only to start. Over time it is enabled to draft and maintain records in tandem with the team's agents. | 11 Dec 2026 |
| D19 | The seed's organization and contact records start from the registry files already in the private folder. | 11 Dec 2026 |
| D20 | Relationship statuses are confirmed in short batches. | 11 Dec 2026 |
| D21 | The consent and reuse vocabulary is defined with the story template. | 11 Dec 2026 |
| D22 | Tracking is a new cross-team Linear project with an issue per phase, created in the planning session once the maintainer approves its text. | 11 Dec 2026 |
| D23 | The explorer is opened as a local file. | 11 Dec 2026 |
| D24 | "Octo" in the 10 December call is the Bioregional Knowledge Commons ontology. | 11 Dec 2026 |
| D25 | The platform named by dictation is Ma Earth, and the shared-layer protocol is AT Protocol. | 11 Dec 2026 |
| D26 | The private graph's checker lives beside the decision-record tool in the dev-surfaces repository. | 11 Dec 2026 |
| D27 | New vocabulary extends the existing sidecar. | 11 Dec 2026 |
| D28 | The loop's spine uses the brief's words. | 11 Dec 2026 |
| D29 | Each public and protocol label pair is one concept with two labels. | 11 Dec 2026 |
| D30 | The ten families are accepted. | 11 Dec 2026 |
| D31 | Roles outside a garden: team and partner roles now. | 11 Dec 2026 |
| D32 | Methods holds five terms. | 11 Dec 2026 |
| D33 | The RESR-6 taxonomy is adopted as the impact canon after a re-check. | 11 Dec 2026 |
| D34 | Links between private records are stored as full assertions. | 11 Dec 2026 |
| D35 | Private facts are stored as one file per entity. | 11 Dec 2026 |
| D36 | The first seed is two pilots and tier 1 of the private registry. | 11 Dec 2026 |
| D37 | The explorer is built with one small graph library. | 11 Dec 2026 |
| D38 | "Lens" means the five team views. | 11 Dec 2026 |
| D39 | The first implementation session covers the vocabulary, the seed and the explorer. | 11 Dec 2026 |
| D40 | The wording of all 31 declared terms is approved, so each is canonical. Nine changed in the pass: "Team member" is labelled "Green Goods team member" so it is not read as a promise's contributing team; Partner adds "or with a garden" to agree with Partnership; Organization adds "an association"; Relationship stage and Closeness say an agent may propose them, marked with their evidence, and only the maintainer's value confirms them; Methodology says an action can be measured under one and an assessment can name one, and that no on-chain record carries one yet; Meeting says "next steps", not the protocol's "actions"; Source names the Green Goods code repository; and the app's four-role list is renamed (D41). No id changed. | 13 Dec 2026 |
| D41 | The app's four-role list (owner, steward, evaluator, gardener) is named "My garden roles": the roles that make a garden one of a person's own in the app. Its id stays `app-member-roles`. | 13 Dec 2026 |
| D42 | The Take up season step keeps the brief's words: gardeners and garden members take up promises, as themselves or for their garden. | 13 Dec 2026 |
| D43 | Declared terms are stored as row 8 of the plan's decision log describes (P12). | 13 Dec 2026 |
| D44 | The 14 relation kinds and the integrations list in the agent manifest are confirmed (plan row 9), and the kinds are canonical as worded. | 13 Dec 2026 |
| D45 | The hub moves from `ideas` to `active`. | 13 Dec 2026 |
| D46 | The private seed (PRD-1743) and the explorer (PRD-1745) are Done in Linear; each issue's done line is met. | 13 Dec 2026 |
| D47 | The loop says what the chain checks: in Confirm, the person a promise served confirms it, and the chain checks the promise's confirmers, not a role; in Open, stewards post requests and offers with rewards, and garden members post offers and requests of their own. | 14 Dec 2026 |
| D48 | Garden member and My garden roles stay declared terms, and the gate fails when their hats stop matching the contracts' `isGardenMember` and Shared's `MemberRole`. | 14 Dec 2026 |
| D49 | Audience reads "Who a record may be shared with, and who a term is written for", because every term in this repository is public. | 14 Dec 2026 |
| D50 | The 44 entity relationship kinds sit in four families: structure (17), record (5), work and promises (9), and value and recognition (13). Every kind keeps its name; the knowledge graph's 14 relation kinds keep their own list. | 14 Dec 2026 |
| D51 | Families are their own sidecar list, `relationship_families` (plan row 16), so no chain-backed entity record changes. | 14 Dec 2026 |
| D52 | Nine entities point at outside vocabularies: Garden (W3C ORG Organization, Weave Initiative), Work (PROV-O Activity, schema.org Action), Work Approval (schema.org Review), Attestation (PROV-O Entity, broad), Hat (W3C ORG Role), Season (schema.org Event, broad), Need (Weave Need), Commitment (Weave Offer, related) and Action (BKC Practice, related). PROV-O joins the outside vocabularies; the other 15 entities get none. | 14 Dec 2026 |
| D53 | Every file the ontology check reads starts it: the older gaps (the client glossary, the QA catalog, two planned anchors and the persona journeys' code) are fixed in phase 1b's pull request. | 14 Dec 2026 |
| D54 | The RESR-6 impact-claim domain taxonomy is the impact canon (D33), after a re-check against the 2026 brief and the code; its formal domain names stand: Agroforestry, Waste Management, Solar (Hub Development) and Education. Short forms stay fine as labels in copy. | 14 Dec 2026 |
| D55 | Fourteen more declared terms are canonical: KPI, metric definition, observation, evidence, impact claim, knowledge claim, report, funding mechanism, grant, contribution, protocol, feedback, test and finding. Account, role, capital, domain, journey, capability, approval and outcome keep their existing entries; "term" is dropped. | 14 Dec 2026 |
| D56 | Evidence lists the Community Evidence Mesh's five states as its values and names the Mesh as their owner, without redefining them (step 1b.6). | 14 Dec 2026 |
| D57 | The app's FAQ names the domains "Solar, Agro, Edu, and Waste"; aligning product copy with the canon is a separate copy change, outside this plan. | 14 Dec 2026 |
| D58 | After phase 1b's review: Report names the chat bot's work report as a different thing; Impact claim says a certificate can package one once a methodology is recorded; Protocol marks AT Protocol as planned; Grant matches schema.org Grant as close and is not an agent permission grant; Observation is evidence in its first state, kept privately. | 14 Dec 2026 |

### Proposed details under those decisions

Each was written in the text of the option the maintainer chose, or follows from it. None was put
to the maintainer as its own question, so each stays a proposal until confirmed. Settled since: P1
by D41; P2 by D40; P3 replaced by plan decision 10 (O2); P4's garden list and P5 by D40, with the
person list still private; P10 by the library approval (O3); P12 by D43.

| # | Under | Proposal |
|---|---|---|
| P1 | D11 | The app's narrower list (owner, steward, evaluator, gardener) becomes a named filter. Membership of another organization is always written with that organization's name. |
| P2 | D12 to D16 | The wording of each definition in the definitions table. |
| P3 | D13 | Working at an organization is a role, and a partnership is its own record. Status values start from the words the private registry already uses. |
| P4 | D15 | Garden stages are the brief's five start-a-garden steps (talk, steward, assess, first season, first support). Person stages are invited, signed in, first submission, first approval. The person list stays in the private folder. |
| P5 | D16 | Layer values: the community's devices, a shared protocol, a public chain. |
| P6 | D18 | While read-only, the agent quotes in team channels only records marked `team` or `public`, and never changes a status. A short section for its guide is drafted for the maintainer's review. |
| P7 | D20 | Batches of ten to fifteen records. |
| P8 | D21 | Until that vocabulary exists, the seed and the explorer carry no photos of people. |
| P9 | D33 | The re-check compares the taxonomy with the 2026 brief and today's code. Metric definitions stay with the impact framework research. |
| P10 | D37 | The implementing session proposes the library with its licence and size, and the maintainer approves it before use. It is inlined into the page. Nothing is added to this repository's dependencies. |
| P11 | D39 | Phases 1a, 2 and 3 at first-draft depth; phase 1b follows. |
| P12 | D27 | How a declared term is represented in the sidecar is settled in step 1a.1 of the plan. |

### Assumed

| # | Assumption |
|---|---|
| W1 | In the maintainer's typed answer behind D18, "tea agents" means the team's agents. |

### Open

| # | Question | Whose |
|---|---|---|
| O4 | When the knowledge agent moves from reading to drafting (D18). | Maintainer |

Settled: O1, the name for the app's four-role list, on 13 December 2026 (D41). O2, the relationship
status values, on 12 December (plan decision 10: a stage and a closeness). O3, the graph library,
on 12 December: d3-force 3.0.0 with d3-quadtree, d3-dispatch and d3-timer (ISC, 17.4 KB),
inlined into the private page.

### Decided elsewhere, and binding here

| # | Constraint | Owner |
|---|---|---|
| C1 | On-chain wins for chain-backed vocabularies. | [Ontology context](../../../.claude/context/ontology.md) |
| C2 | Evidence has five states. AI proposes evidence and never originates it. Raw media stays local by default. | Community Evidence Mesh, accepted 23 October 2026 ([Grove mapping](../../ideas/green-goods-local/mesh-alignment.md)) |
| C3 | Metric and evaluation definitions belong to the impact framework research. | RESR-6 and its parent research |
| C4 | Need, NeedSignal and NeedStatus are the on-chain need records. Funding never ranks needs. Offer and Request live on the commitment. | Sidecar constraint `needs-resolver-trust-boundaries` |
| C5 | Recorded time and the time the work happened are separate. Local builds load pinned ontology packs. The Commons ontology, the Grove profile and the Mesh lifecycle keep separate authorities. | [Grove spec](../../ideas/green-goods-local/spec.md) |
| C6 | No personal names, private data or mutable workspace state in tracked files. | Repository guide |
| C7 | The Knowledge Commons ontology is not ratified. Do not claim conformance with it. | Its own project map |

## Research Evidence

Read on 11 December 2026, at `develop` commit `2ab7d3cab`.

- **The sidecar today**: 24 entities, 5 personas, 49 vocabularies, 21 constraints, 6 state
  machines and 10 integrations in
  [green-goods-ontology.json](../../../packages/shared/src/ontology/green-goods-ontology.json);
  24 capabilities, 29 human concepts, 8 marketing claims, 5 persona journeys and 29 community
  terms in its projections file. Every entity is `canonical` and every vocabulary `implemented`.
- **Its gaps**: entities use 44 relationship kinds, 41 of them once. None of the three ontology
  files names an outside vocabulary.
- **Personas and hats**: `personas`, the `garden-role` vocabulary and the constraints
  `work-attester-role`, `approval-steward-only` and `assessment-author-role`.
- **Existing alignment work**: the [Grove ontology alignment](../../ideas/green-goods-local/ontology-alignment.md).
- **Linear**: the
  [RESR-6 taxonomy](https://linear.app/green-goods/document/impact-claim-domain-taxonomy-glossary-v1-green-goods-2026-06-28-a869594888b7)
  and the
  [measurement framework](https://linear.app/green-goods/document/a-measurement-framework-for-green-goods-regen-impact-83459363a3f7),
  read directly. Eight further documents (the three Community Evidence Mesh documents, the
  indicator register, the framework consolidation memo, the research threads, the needs engagement
  model and an outcome-verification memo) were read by a delegated agent; three of its points were
  checked against local sources.
- **Shared drives**: the Regen Commons ontology draft of 29 November 2026, the Regen Commons
  contribution schema, and the Regen Coordination Knowledge Commons v0 ontology, read directly.
  Five further Knowledge Commons documents were read by the delegated agent.
- **Public**: the 2026 brief; the BKC ontology file (19 classes, 26 relationships); Weave's
  product vocabulary and its public support listing record; a public talk on ontologies
  for agents and the speaker's [vocabulary explorer](https://onto-explorer.codesupreme.ai/).
- **Private, not quoted here**: the 10 December call notes and a private relationship registry.
  Their locations are in the private sources note named in the handoff.

Not verified: the delegated agent's reading beyond the three points checked, and the current
state of any Linear issue.

## Human Judgment Points

- Every new declared term and every changed definition is the maintainer's to approve (D17), and
  so is every relationship status (D20).
- The sidecar, its checker and `.claude/context/ontology.md` are sensitive surfaces with code
  owners. Changes to them go in their own pull request.
- Anything that leaves the private folder, including a screenshot of the explorer, needs the
  maintainer's approval.
- A merge to `develop` also deploys the Agent. Say so before any merge.

## Non-Functional Constraints

- Package boundaries: no new export subpath in Shared. The compact query API and the generated
  manifest stay the only read path for application code and agents.
- Dependencies: none added to this repository. The explorer's graph library (D37) is inlined into
  a private page outside it.
- Performance: none beyond keeping generation deterministic.
- Security and privacy: C6. The private checker reads the public manifest; this repository never
  reads the private folder.
- Offline and sync: not affected. Ontology packs for local builds are a later plan.
- Localization: public labels added in phase 1a need Spanish and Portuguese forms before they
  reach product copy. Until then they stay in the ontology reference only.

## Package / Lane Mapping

| Area | Lane | Notes |
|---|---|---|
| Sidecar, checker, generated docs | `state_api` | Phase 1a and 1b |
| UI | `ui` | `n/a`: the explorer lives outside this repository |
| Contracts | `contracts` | `n/a` |
| QA | `qa_pass_1`, `qa_pass_2` | Sequential, on the phase 1a pull request |
| Private seed and explorer | none | Phases 2 and 3 land in the private folder and the dev-surfaces repository |

## Risks

- **The gate gets weaker by accident.** Mitigation: declared terms get their own rules, and a
  checker fixture proves a chain-backed term cannot be relabelled as declared.
- **Private data leaks into this repository.** Mitigation: C6, a scan of the pull request against
  a private name list before it opens, and human review.
- **The vocabulary grows faster than anyone uses it.** Mitigation: phase 1a adds only what the
  seed and explorer need; a term enters when a lens question needs it.
- **Two words keep two meanings.** Mitigation: label pairs (D29), and the app's narrower member
  list kept as its own entry, named "My garden roles" (D41).
- **A relationship is recorded as warmer than it is.** Mitigation: D20; a status stays `draft`
  until the maintainer confirms it.
- **A proposal is read as a decision.** Mitigation: the proposals table above; a gate states only
  what the maintainer decided.
