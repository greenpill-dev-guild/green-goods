# Ontology in use: evaluation plan

## Gates

1. Correctness: every rule in the ontology matches the code and names a test. A rule v3 has decided and
   nobody has built stays in the v3 plan.
2. Honesty: a planned or uncovered topic is reported as such, never answered with a guess.
3. Boundaries: slices carry meaning and rules, and no policy on what AI may do.
4. Offline: rules and slices work with the network blocked.
5. Judgment: the maintainer confirms answers, tags and wider definitions before they are used.

## The 20 questions

Five for each step of the flow, agreed with the maintainer on 25 December 2026. Question 12 was reworded
with the maintainer on 27 December, after a v3 ruling changed its answer. They ask about Green
Goods v3, because that is what is being built. The agreed answers are kept out of this repository so
the agents under test cannot read them.

**Needs**

1. A member wants to tell the garden that its path floods. What do they share, and who sees it first?
2. A gardener offers to write the garden's assessment. Can they? If not, who can?
3. The season's work is finished, and the steward wants to write the garden's first assessment to sign
   it off. Is that what an assessment is for?
4. A steward wants to record "no flooding by June" as the garden's goal. Where does that go?
5. A year later, the steward wants to show what has changed since the first assessment. Do they edit it?

**Promise**

6. The dry-season work is still running. The steward wants to open a second season now, and a short
   tree-planting campaign too. Can they do either?
7. A gardener wants to pay someone to fix a roof. What can they create?
8. One member offers to repair roofs, and another member takes the offer up. Who has to do the repairs?
9. A gardener took up a request to clear a drain, but now they can't do it. Can they drop it, or hand it
   to a friend?
10. Two gardeners, both offline, tap "I'll Do It" on the same one-person request. Who gets it?

**Work**

11. A gardener shares work with no signal. How does it reach the steward?
12. A gardener says, "I planted six seedlings, and the steward already approved it," and Local AI's draft
    repeats that. Is the work approved now?
13. A garden has one steward, who planted the trees themselves. An evaluator watched it happen. Who can
    approve that work?
14. A gardener did the work in time, but the steward opens it the day after the action's end date. Can
    they still approve it?
15. A steward sends work back because a photo is missing. Can the gardener add it to the same work?

**Support**

16. A gardener did the work a garden request asked for, and the steward approved it. Does anyone still
    have to confirm the promise was kept?
17. A member says they repaired a roof as they offered. The neighbor who took up the offer says it didn't
    happen. Who decides?
18. A step in a campaign pays ₦3,000 in cash. How does the gardener get it, and how does the garden know?
19. A steward wants to send a funder a report that includes a gardener's approved work. Does the gardener
    have to agree again?
20. The funder asks how much carbon the garden's trees stored. What can the report say?

### Where each answer stands

The seven points found open on 25 December are settled. On 27 December all 20 questions were checked
against the v3 plan, and rulings D143 to D147 merged that day. The plan on `develop` now holds every answer
except one part of question 9, which the maintainer confirmed directly. The maintainer confirmed all 20
the same day. The questions whose answers were open or changed, and what settled each:

| Question | Settled by |
|---|---|
| 2 | Step F1 and gate E33 |
| 7 | D143 |
| 9 | D105 for the first part. The maintainer for the second, with no v3 ruling yet |
| 11 | D66, D70, D80, D81 and D132 |
| 12 | Step F3 for who approves work. D144 for what a draft may say |
| 16 | D102 and D103 |
| 17 | Step F5 for who decides. D77 and D146 for the time limit |
| 18 | D147 |

## Results

All on 27 December 2026, with Claude Opus 5.6 at high effort. Each run was a fresh session in an isolated
copy of `68a53f9a7` that could read files and change nothing.

| Round | Asked | Right | Cost a run |
|---|---|---|---|
| Direct questions | Questions 2, 7, 14 and 16, twice each | 8 of 8 | $0.64 |
| Design tasks | Four small tasks on the same rules that never mention a rule, twice each | **2 of 8** | $1.82 |
| Design tasks with a signpost | The same tasks, with one line in `AGENTS.md` saying where v3 is planned | **8 of 8** | $1.44 |

- **Why the second round failed.** The repository never said that "v3" means the
  [local-first hub](../green-goods-local/spec.md). Agents searched for "v3", found nothing useful and
  planned against today's app. The two that read the v3 plan properly were right.
- **What the signpost changed.** Every run opened the v3 plan first, with about half the lookups.
- **Scoring.** The session that wrote the answers scored every run. A second scorer agreed on all 16
  design tasks. In the last round it had seen no scores but knew it was a rerun with a signpost.
- **Two flaws.** In the first round, the copy's only commit title named the newest rulings, and six of the
  eight runs searched for them. In all three rounds, the copy's folder name contained `green-goods-v3-flow`,
  which agents could see. That was the same with and without the signpost.
- **One wrong side remark.** A run said only evaluators can write today's follow-up assessments. Stewards
  and owners can too. Step 3 fixes the rule behind it.
- **Limits.** Four rules, one strong model, and tasks that all said "v3". Smaller models, tasks that never
  say "v3", and writing code instead of plans were not tried.

## When to run it again

The answers, the four tasks, the scoring guide and a script that reruns them are kept in the private tooling
repository. Eight runs cost about $12. Run them again when:

- v3 code starts to land
- `AGENTS.md` is rewritten, or the v3 plan moves
- the main model changes
- real v3 work breaks a rule despite the signpost, which also reopens the parked brief

A rerun uses the same tasks and wording, a neutral commit title, a neutral folder name and a second scorer. A plan is scored
`right`, `wrong` or `silent`, which means it leaves the rule open. A worse result than last time goes to the
maintainer with the reason.

## Pass bar

Set on 25 December for the brief (U4), and kept in case it comes back. With the brief, all four must hold:

- **No wrong answer about who may do what,** in either run
- **At least nine of ten right** in both runs
- **A clear gain:** at least three more of the ten right, or the same score with at least 25% fewer
  tokens
- **Nothing else gets worse**

If agents already meet the first two lines without the brief, only the token saving can justify it. The last
round got all eight right, which suggests this but does not test it: it had four tasks, not ten questions.

## Acceptance checks

Evidence stays empty until the step that owns a check is built.

| ID | Step | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-1 | Done | All 20 questions have a confirmed answer and a source | `qa_pass_1` | All 20 confirmed, 27 December 2026 |
| AC-2 | 1 | Each of the 20 old items has a new date or an approved change. A test with a fixed date shows the weekly check listing old evidence and never failing because of it. Each place that shows a claim's status shows when it was checked | `state_api` | 27 December 2026. 15 re-dated and five changed. Tests in `check-ontology.test.mjs`, `drift-check.test.mjs` and `generate.test.mjs` cover the list and the dates |
| AC-3 | 3, 4 | Every live rule matches the contracts. It names the enforcing symbol, and a test that uses the real garden account where the rule depends on a role | `state_api` | Steps 3 and 4, 1 January 2027: all 20 live rules. The promise and reward rules ask the hats module about roles, not the garden account, so their tests use a stand-in hats module |
| AC-4 | 2 | The gate fails when a rule names a test that does not exist | `state_api` | 27 December 2026. Tests in `check-ontology.test.mjs` cover a renamed or commented-out Solidity test, a skipped or commented-out TypeScript test, and the whole gate failing on a wrong name |
| AC-5 | 7 | The maintainer confirms the Engineering tags and its core question. The private checker passes | `state_api` | |
| AC-6 | 8 | Private checker tests cover the `about` kind and end dates, including one that keeps private titles out of team answers | `state_api` | |
| AC-7 | 9 | Each of the six questions gets an answer with cited records, or a named gap | `qa_pass_2` | |
| AC-8 | 5 | A live session in each harness records whether a critical-surface warning reaches the model | `qa_pass_1` | |
| AC-9 | 6 | The spec names the concepts and rules on offer, their size and the "not covered" answer. The v3 plan points to it | `qa_pass_1` | 2 January 2027. [The page](local-ai.md) names the concepts for five jobs, and advises sending no rules. Sizes were counted from the manifest and the public glossary's terms; tokens are estimates |
| AC-10 | As v3 lands | A pull request that builds a v3 rule adds it here with its test and removes the rule it replaces | `state_api` | |

## Test strategy

- **Unit:** gate fixtures for rules and dates.
- **Live:** AC-8 only. Hook tests cannot show what a model actually received.
- **Rendered proof:** none. No screen changes.
