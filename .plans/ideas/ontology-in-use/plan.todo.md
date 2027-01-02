# Ontology in use: plan

**Feature Slug**: `ontology-in-use`
**Stage**: `ideas`
**Status**: `IDEA` (rethought after the test, steps 1 to 4 and 6 of 9 done)
**Created**: `2026-12-25`
**Last Updated**: `2027-01-02`

The [spec](spec.md#1-decisions) owns the decisions (U1 to U14) and the design. The
[evaluation](eval.md) owns the test results and the checks (AC-1 to AC-10). Each step is sized for one
session and one pull request, plus a separate one for any missing contract test. It starts only on the
maintainer's go-ahead.

## Done

- [x] Read the ontology, its generator, gate and query functions, the pack plan and the v3 plan
- [x] The maintainer settled U1 to U9 (25 December 2026)
- [x] The maintainer agreed 20 test questions and their answers (27 December 2026)
- [x] Tested agents without help, then with a signpost ([results](eval.md#results))
- [x] The signpost to the v3 plan is on `develop`
  ([pull request](https://github.com/greenpill-dev-guild/green-goods/pull/2238))
- [x] The maintainer rethought the plan and settled U10 to U14 (27 December 2026)

## Steps

| Step | Work | Needs | Proof |
|---|---|---|---|
| 1 | **Done, 27 December 2026. Re-check old evidence.** Of the 20 items last checked in August, 15 held and five changed. The maintainer approved the new wording. `node scripts/quality/drift-check.mjs --scope ontology` now lists evidence older than 90 days, the audit skill says to run it weekly, and every page that shows a claim's status shows when it was checked | U7 | AC-2 |
| 2 | **Done, 27 December 2026. Let a rule name its test.** Rules can carry `tested_by` and `applies_to`. The gate fails when it can't find a named test, or finds it only as `it.skip`, and a rule that names a test must give the symbol that enforces it. `approval-no-self-attestation`, whose wording was already right, is the first to use it. The other 17 live rules show "no test named yet" | U11 | AC-4 |
| 3 | **Done, 1 January 2027. Fix the three checked rules that are incomplete.** The maintainer approved new wording for `work-attester-role`, `approval-steward-only` and `assessment-author-role`, and a new rule, `garden-role-inclusion`. Each names its tests and the symbols that enforce it. Four contract tests were missing and landed first, in two pull requests of their own | 2 | AC-3 |
| 4 | **Done, 1 January 2027. Check the other 14 live rules.** Six misled and eight were right but hard to read or incomplete. The maintainer approved new wording for all of them, and a new rule, `assessment-follow-up-baseline`. `voucher-two-pool-adoption` described one release, so `voucher-pool-live-deployment` replaces it. The [spec](spec.md#the-other-14-rules) lists what misled. Thirteen missing contract tests landed first, in their own pull request, and the review of the wording added one more | 2 | AC-3 |
| 5 | **Check that warnings arrive.** Find out in a live session, for each harness, whether the existing critical-surface warnings reach the model. If they do not, the fix is a separate change | Nothing | AC-8 |
| 6 | **Done, 2 January 2027. Write the slice spec for v3.** [One page](local-ai.md) says which concepts are ready for v3's planned AI jobs, how big they are, and how the ontology says "not covered". It advises sending meanings and no rules, since none of the 20 covers a Local garden. The v3 plan points to it. Nothing is built | U12 | AC-9 |
| 7 | **Add the Engineering view.** Propose the tags in one batch, and confirm its core question. The definition of `lens` says there are five views, so it changes too. **The maintainer approves the new wording** and whether it widens the meaning, which is a major raise | U6 | AC-5 |
| 8 | **Connect records to concepts.** Add the `about` kind to the ontology. **The maintainer first approves how it differs from `concerns`**, as the [spec](spec.md#how-about-differs-from-concerns) proposes. In the private tool, add an optional end date to links and show only current links by default. Tag existing tests, findings, feedback, decisions, stories and meetings in one batch the maintainer confirms | U9 | AC-6 |
| 9 | **Ask one question per function.** Use the six in the [spec](spec.md#4-what-each-function-gets). Each answer cites its records or names the gap | 7, 8 | AC-7 |

```text
1, 2, 3, 4, 6 done
5             on its own, at any time
7, 8 → 9      the teams
```

Steps 1, 2, 3, 4, 7 and 8 edit the ontology source. Merge them one at a time.

## When v3 code lands

- **Rules (U11).** The pull request that builds a v3 rule also moves it into the ontology, with its test,
  and removes the rule it replaces. Until then the v3 plan is its only home (AC-10).
- **Meanings.** Garden, Work, Work Approval and Commitment get wider definitions that cover a local
  garden, each when its local code lands (OP10).
- **Slices (U12).** When v3's AI work starts, build `getOntologySlice()` and `getOntologyCoverage()` from
  the [step 6 page](local-ai.md), for meanings only and sized to the model v3 chose. The manifest's `rules`,
  `lifecycles` and `acts` sections follow only if a job needs them.

## Parked: the automatic brief

A short note with the relevant rules, sent when an agent first touches related code. The
[spec](spec.md#the-coding-brief-parked) keeps the design.

**It comes back only if real v3 work still breaks a rule despite the signpost.** Whoever finds that
records the case here, reruns the [design tasks](eval.md#when-to-run-it-again) and asks the maintainer. The
pass bar in the evaluation still applies.

## Dropped

- **Naming an owner for all 29 entities and personas.** One person would own nearly all of them. It can
  return when more people maintain the ontology.
- **Copying v3 rulings into the ontology before they are built.** The v3 plan already does that job.
- **The full map of acts across the flow**, beyond what local AI needs.
- **The rest of the 120-run test.** It was there to prove the brief.

## Requirements coverage

| What was asked for | Where |
|---|---|
| Close the gap where rules never reach agents | v3 rules: the signpost. Today's rules: steps 2 to 4 correct them, but bringing them to agents is parked with the brief |
| Guide agents to write consistent code that follows our principles | The signpost and the agent guide. The brief is parked |
| Context for in-app and local models | Step 6, then with v3's AI work |
| Alignment with Green Goods v3 | The signpost, and rules that move when their code lands |
| Connections across research, engineering, product, growth, community and marketing | Steps 7 to 9 |
| Prove it helps | The [results](eval.md#results), and the rerun |

## Checks and risk

- Every step starts with `bun run check --plan -- --intent qa` and follows what it returns.
- Ontology steps run `node --test scripts/quality/check-ontology.test.mjs` and
  `bun run check --only ontology`.
- Hook, guide and gate changes are sensitive and need a fresh agent review. A contracts test change is
  critical and stays in its own pull request.
- Each behavior change starts with a failing test.
- No deploy, broadcast, dependency or new screen is planned.

## Before this hub moves to active

- [x] File one Linear issue and record it in `status.json`
- [ ] Re-read the ontology gate and the pack plan, since both change often
- [ ] Set the `state_api` lane to test-first and write its first failing test
- [ ] Set the `contracts` lane too, since step 3 needs a contract test
