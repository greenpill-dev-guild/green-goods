# AT Protocol and ontology-pack mapping: plan

**Feature Slug**: `atproto-ontology-pack-mapping`
**Stage**: `ideas`
**Status**: `IDEA` (decisions accepted, not promoted)
**Created**: `2026-12-19`
**Last Updated**: `2026-12-20`

The [spec](spec.md#5-decision-log) owns the decision log (OP1 to OP18), the mapping and the rules
(V1 to V12). The maintainer accepted the decisions on 19 December 2026. That does not authorize a
step: each one starts on its own go-ahead. Each is sized for one session and can be checked on its
own.

## Research gate

- [x] Read the ontology, its manifest, its generator and its gate
- [x] Read the local-first hub and the Certified hub as merged on `develop`
- [x] Check AT Protocol and Hypercerts primary sources as of 19 December 2026
- [x] Name conflicts and judgment points in the spec
- [x] The maintainer accepted every recommendation, OP1 to OP18 (19 December 2026)

## Steps, in dependency order

| Step | Work | Needs | Proof |
|---|---|---|---|
| T1 (done 19 December 2026) | **Refresh two outdated facts.** Correct the Spaces row in the local hub's dependency list, and record lexicon v2.1.0 as the candidate in the Certified spec, with the receipt change noted. Documents only | Nothing | `plan-hub.mjs validate`; `bun run check --only docs-generated` if a docs page changed |
| T2 (built 19 December 2026) | **Give the pack a version.** Add the pack fields to the sidecar and the generator, add a query for them, and add the `meaning_changes` list. The gate computes the smallest allowed raise and fails a smaller one, measuring as the spec's rule 3 says. The ontology workflow must check out full history for both pull requests and pushes, because both read `develop`'s earlier states. Leave `version` and `verified_at` alone | OP1, OP2 | AC-1, AC-2 |
| T3 (built 19 December 2026) | **Retire terms instead of deleting them.** Add `retired_terms`, which keep a name, last definition and values, and `retired_members`, which keep an id and name. Make an entity that was a declared term keep its `audience` and values. Check that a named replacement exists and that no retired id returns, and change the "when code arrives" rule in the ontology workflow | T2, OP3, OP4 | AC-3 |
| T4 (built 19 December 2026) | **Record the mapping.** Add the Hypercerts lexicon as an outside vocabulary with its version, add accepted matches, and add `publication` to every term, from the spec's table. Check in a short list of the record-type names at that version, with the tag and commit it came from, so the gate can test a match with no package installed. The gate fails a `team` term that is anything but `never` | T2, OP7, OP8, OP14, OP15 | AC-4, AC-5 |
| T5 (built 19 December 2026) | **Close the audience gap.** Add `garden` and `partner`, regenerate, and confirm the private graph still passes its own checker, run privately | T2, OP9 | AC-6 |
| T6 | **Pin the pack in a local build.** Ship the raw file, record its digest at build time, check it at first start and store it. Start with one build, then repeat for the others | T3; the local hub's C7, C1 and S2 | AC-7, AC-8 |
| T7 | **Read records across versions.** Handle older, newer and unknown terms as the spec's table says, with synthetic records. Show the unknown word and the update message | T6 | AC-9, AC-10 |
| T8 | **Build the public copy without sending it.** A pure function turns one approved synthetic work record into an activity, an evaluation and an attachment, checks them against the pinned lexicon files, and refuses anything outside the approved payload, and anything V7 names that has no approval of its own. The evaluation schema requires a DID for each evaluator, so fixtures use a synthetic one; who may be named stays with gate D5 | T4; OP11, OP13, OP16; Certified gate D1 | AC-11, AC-12 |
| T9 | **Carry a pack between devices.** Only if a pilot shows devices stuck on old packs | T7; OP5, OP6; the local hub's C2 | AC-13 |

T3, T4 and T5 can follow T2 in any order, but they edit the same sidecar, so run them one at a time.
T5 went first, because the story consent plan needs its two values.

**Handed to other plans.** Sending a public copy, signing in, grants, retries and corrections belong
to [certified-approval-publishing](../../backlog/certified-approval-publishing/plan.todo.md) and the
local hub's C6. What a `garden` or `partner` record may name (AC-14) is enforced in the private checker,
under step 3 of the [story consent plan](../../active/story-template-and-consent/plan.todo.md). It merged there on
19 December 2026, and [AC-14](eval.md#acceptance-checks) holds the proof.
OP12 sets the direction, and the amendments it needs to D44, C7 and
E30 are made in the local hub. How a local record and its onchain form are matched stays with
O16.

## Requirements coverage

| Requirement | Where |
|---|---|
| Mapping of every entity and declared term, with a mark on each | [Spec, section 1](spec.md#1-mapping-table) |
| Pack contents, versions, pinning, offline delivery, relation to the manifest | [Spec, section 2](spec.md#2-the-ontology-pack) |
| What is public and what never leaves | [Spec, section 3](spec.md#3-what-is-public-and-what-never-leaves) |
| Fit and conflicts with earlier decisions | [Spec, section 4](spec.md#4-fit-with-earlier-decisions) |
| Numbered decisions, with options and the accepted choice | [Spec, section 5](spec.md#5-decision-log) |
| Test strategy | [eval.md](eval.md) |
| Steps sized for one session, in order | The table above |

## Before this hub moves to active

- [ ] Re-read the ontology gate, the two source hubs and the lexicon release; all three move quickly
- [x] File the one Linear issue that owns the work: PRD-1782
- [ ] Set test-first mode for `state_api` and write its first failing test
