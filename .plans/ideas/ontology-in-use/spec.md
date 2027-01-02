# Ontology in use: spec

**State on 27 December 2026:** the maintainer settled U1 to U9 on 25 December. The test then ran, and the
maintainer rethought the plan and settled U10 to U14. That sets the direction. It does not start a step.
Code facts were read at commit `6e54907f5`, and the v3 plan at `68a53f9a7`.

## 1. Decisions

| # | Question | Decision, 25 December 2026 | Why |
|---|---|---|---|
| U1 | What do we test and model first? | The whole flow as Green Goods v3 has it: Needs, Promise, Work, Support. The test covers all four steps. Rules are written first for the step where agents fail most | The flow is already documented and is how people use Green Goods. Results pick the first step, not judgment |
| U2 | Which rules reach agents? | Two kinds, shown side by side. Today's rules, once they match the code and have a test. v3 rulings, marked "decided, not built yet". Everything else shows as not covered | A wrong rule in every agent's context does more harm than a missing one. v3 ships inside today's App and Hub, so agents need to know both what is there and what it should become |
| U3 | How do coding agents get them? | A short automatic brief when an agent first touches related code. It never blocks | Agents skip reading they have to remember |
| U4 | What counts as success? | The strict [pass bar](eval.md#pass-bar), set before the first run | It stops us from judging by feel |
| U5 | Who decides what AI in the app may do? | The Green Goods v3 plan. This plan supplies small slices of the ontology for it to use | v3 already has rulings on this. Two sets of AI rules would drift apart |
| U6 | Does Engineering become a team view? | Yes, the sixth. Linear teams stay as they are | Engineering asks which rules a change touches and what proves them. Product asks what is live and stable |
| U7 | What happens when evidence gets old? | The weekly audit lists evidence over 90 days old. It never blocks other work. The age shows beside the claim, and an agent does the re-checking | A check that fails because a date passed stops people who changed nothing |
| U8 | What comes next? | The test results set the order. Needs waits until it is built | Follows from U1 |
| U9 | How do private records connect to concepts? | One link kind, `about`, to any concept, and an optional end date on every link | Each function can start from the same concept. An end date keeps history without showing it as current |

U6 replaces the 11 December 2026 decision to have five team views.

### Changed after the test

Settled on 27 December 2026, once the [results](eval.md#results) were in. Where one of these differs from
U1 to U9, it wins.

| # | Question | Decision | Why |
|---|---|---|---|
| U10 | Is the automatic brief still worth building? | Parked. It comes back only if real v3 work still breaks a rule despite the signpost. Changes U3 | One line saying where v3 is planned took the design tasks from two right of eight to all eight |
| U11 | Where does a rule live? | Fix today's rules now, each linked to a test. A v3 rule joins the ontology when its code lands, and replaces the old one. Changes U2 | Agents already get v3 rules from the v3 plan. A copy here would drift while v3 is still changing |
| U12 | When do we build slices for local AI? | With v3's AI work. Until then, a one-page spec of what the ontology can supply | v3 asks for them, but its AI work starts alongside its third slice. Built now, their size would be a guess |
| U13 | How much of the upkeep and team work stays? | Evidence first, then the Engineering view, links and one question per function. No owners step | The test says nothing about the other five functions, and they are why this part exists. One person would own nearly every concept |
| U14 | What happens to the test? | Kept, and run again after a big change. No more runs now. Changes U1, U4 and U8 | Most of the remaining runs were there to prove the brief |

Engineering's core question, proposed and not yet confirmed word for word: "Which rules and decisions
does this change touch, and what proves they still hold?"

## 2. What exists today

### The flow is documented in pieces

| Piece | Holds | Missing |
|---|---|---|
| The loop | Four steps, seven season steps, and who acts in each | No link to rules |
| Persona journeys | 26 entries on what each role does, most with a guide and code | No link to a step. Left out of the agent manifest |
| Constraints | 23 rules, three of them for Needs | No link to a step or a person's act. Left out of the manifest |

The gardener journey covers following and confirming promises. It does not cover making an offer or
request, or taking one up, although the loop includes both.

### The first four rules

Step 3 made these changes on 1 January 2027. The table keeps what was wrong and why.

The Work rules and the assessment rule were compared with the contracts first. Three of the four were
incomplete. Step 4 checked [the other 14](#the-other-14-rules).

| Rule in the ontology | What the contracts do | Change needed |
|---|---|---|
| `work-attester-role`: a gardener or steward of the garden records work | The garden account also counts an owner. It does not count an evaluator | Add owner. Say that an evaluator role alone is not enough |
| `approval-steward-only`: only a steward approves | The garden account counts an owner as a steward. A decision either way also fails once the action has ended | Add owner and the end-date rule |
| `approval-no-self-attestation`: the approver is not the person who recorded the work | The same, for stewards and owners | None to the wording |
| `assessment-author-role`: an evaluator or steward writes an assessment | The garden account counts stewards and owners as evaluators | Add owner |
| Missing | Owners and stewards hold a gardener's and an evaluator's permissions. An evaluator does not hold a gardener's | Add as `garden-role-inclusion` |

Sources: `packages/contracts/src/accounts/Garden.sol` (`_isOperatorOrOwner`, `_isEvaluator`,
`_isGardener`) and `packages/contracts/src/resolvers/{Work,WorkApproval,Assessment}.sol`.

Two traps for whoever builds this:

- **The resolver unit tests use a stand-in garden** where one role never brings another's permissions. In
  `testV3DeltaRequiresEvaluator` a steward is refused. In a real garden the account counts a steward as
  an evaluator, so the same steward passes. A rule about who may act must also name a test that uses
  the real account. `packages/contracts/test/unit/GardenAccount.t.sol` has them for owners and stewards.
  Since step 3 it also shows that an evaluator is not a gardener.
- **A comment in `Garden.sol` describes the order as owner, operator, evaluator, gardener.** The code
  does not make an evaluator a gardener. Follow the code.

Before step 3, 16 of the 26 places where rules pointed at code used line numbers only. The gate does
not notice when those lines move, and at least one had: `assessment-author-role` pointed at a comment.

### The other 14 rules

Step 4 compared these on 1 January 2027. Eight were right, but hard to read or missing a case. Six misled:

| Rule in the ontology | What the code does |
|---|---|
| `domain-closed-set`: several resolvers reject an unknown domain | Only the assessment resolver checks the number. An action cannot hold an unknown one |
| `garden-nft-transfer-restriction`: names the mode "OwnerOnly" | That owner is the protocol's, not the garden's, and still needs the holder's approval |
| `resolver-schema-pinning`: each resolver has one record format | Assessments have two |
| `pooling-recognition-allocation-sum`: a promise with nobody eligible blocks the certificate | Such a promise cannot be marked done at all. The Hub cannot create these certificates yet |
| `pooling-payout-plan-conservation`: a plan is a kept part plus each person's part | Nothing can be kept when another garden pays, and a garden that took up the request gets the whole amount |
| `voucher-two-pool-adoption`: one release adopts one pool and adds another | The second pool is deployed, and a test-only third exists. The lasting rule is how a pool counts as deployed |

### Delivery

- Both harnesses already run hooks before and after tool calls (`.claude/settings.json`,
  `.codex/hooks.json`).
- In the sessions measured, shell calls outnumbered `Edit` calls by about 19 to 1. A hook that watches
  only file edits would miss most of the work.
- According to a summary of Claude Code's hook documentation, plain text printed by a `PreToolUse` hook
  does not reach the model, and `additionalContext` does. The existing "CRITICAL SURFACE" notices print
  plain text, so they may not be arriving. Step 5 tests this. If it is true, fixing those notices is
  a separate change.

### Green Goods v3

The [local-first hub](../green-goods-local/spec.md) owns v3. Its rulings D58 to D147 are on `develop`.
Nothing in them is built. Three things matter most here:

- **AI proposes and a person decides.** It cannot approve or share. In the App it is called Local AI,
  and in the Hub it is called Grove.
- **D75:** approved work in an offline garden is Work, and an attestation is one form of it. The
  ontology still defines Garden, Work, Work Approval and Commitment by their onchain form.
- **The plan asks for a bounded model packet** with allowed ontology ids. Nothing produces one yet.

Checking the 20 test questions against v3 showed how far it moves from today's app: ten of the first 15
needed a new answer, new wording or a replacement.

The seven points found open on 25 December are settled. Four were already decided, and the maintainer
answered the last three on 27 December. Two consequences for this plan:

- **A decision helps agents only once it is in the v3 plan.** The v3 design record is kept outside this
  repository, so an agent cannot find a decision that appears only there. Rulings D143 to D147 carried
  all but one of the last ones [the test needs](eval.md#where-each-answer-stands) into the plan. Part of
  question 9 still has no ruling there.
- **What a model may write in a draft depends on where it runs.** The messaging agent keeps claims of
  approval out of a report's text fields (PRD-1591). By D144 that rule does not carry over to Local AI or
  Grove. A rule about drafts therefore names the surface it covers.

## 3. Design

### One home for each rule

| The rule is | It lives in | Agents find it through |
|---|---|---|
| Built, today | The ontology, with the code and the test that prove it | The ontology, the code and the guides |
| Decided for v3, not built | The [v3 plan](../green-goods-local/spec.md) | The signpost in `AGENTS.md` |
| Built, as v3 lands | The ontology. The same pull request removes the rule it replaces | The ontology, the code and the guides |

The ontology owns meaning and rules. `AGENTS.md`, the package guides and the
[quality contract](../../../.claude/context/values.md#implementation-quality-contract) own how code is
written.

### What a checked rule holds

- Its statement, its kind and the concepts it is about
- The file and symbol that enforce it, never a line number alone
- `tested_by`: a test that exists. A rule about who may act names a test that uses the real garden account
- Where it applies, using the existing `layer` values: community devices, shared protocol, public chain.
  A rule proved by a contract test applies to the public chain

A concept with no checked rule is reported as not covered, or as planned when the ontology holds a rule that
isn't built. It is never treated as having no rules. What AI may do is not recorded here, because v3 owns
that (U5).

### Meanings that cover local gardens

D75 needs wider definitions of Garden, Work, Work Approval and Commitment. The pack plan already
decided when: each definition widens when its local code lands (OP10). Each change is a major raise and
needs the maintainer's yes.

### Slices for local AI, with v3's AI work

[One page for v3](local-ai.md) says which concepts are ready, how big they are and how the ontology says
"not covered". Nothing here is built before v3's AI work starts.

- `getOntologySlice()` takes concept ids and a size limit, and returns one sentence for each concept. It
  fails if the content does not fit, so nothing is dropped silently. Rules, lifecycles and acts join only
  when a job needs them.
- `getOntologyCoverage()` answers `covered`, `planned` or `not-covered`, so a caller can stop before a
  model guesses.
- An **act** is something a person does that changes a record, and who may do it. Only the acts local AI
  needs are written.
- The manifest gains `rules`, `lifecycles` and `acts` at that point, not before. It stays one file, as the
  [pack decision](../atproto-ontology-pack-mapping/spec.md#5-decision-log) (OP1) requires.
- Slices are English and are for models only. People see translated product strings, never slice text.

The whole pack is about 119 KB, or 89 KB without its spacing, far over what v3's own test advises giving its model at once. The page
suggests starting at 600 characters a job. The real limit waits for the model v3 chooses.

### The coding brief (parked)

Kept so the thinking is not lost (U10). It is plain text, under 4,000 characters, and holds who may do an
act and who may not, today's rules with their code and tests, what is planned or not covered, and links to
the owning guides. A short data file maps folders to acts. A hook sends each brief once per session, on
reads, edits and shell commands, never blocks, and stays silent if anything goes wrong.

## 4. What each function gets

| Function | A question it can answer after step 9 | Needs |
|---|---|---|
| Engineering | Which rules and decisions does this change touch, and what proves them? | Rules, tests, `about` links |
| Product | Is this concept live, tested and stable, and what have people reported? | Maturity, tests, findings, feedback |
| Research | Which methodology or standard is this measured under, and what is still unproven? | Existing links, evidence dates |
| Growth | Which funders fit this garden's work, and what can we safely claim to them? | Existing matches, safe wording |
| Community | What did gardens tell us about this step, and what changed? | Feedback, meetings, `about` links |
| Marketing | Which story shows this concept, is it backed by records, and do we have consent? | Stories, consent, safe wording |

A concept gets the Engineering tag only when it helps answer Engineering's question. If nearly every
Product concept ends up with both tags, the split has not earned its place.

Private records stay private. The public repository gains only the link kind and the sixth view.

### How `about` differs from `concerns`

The ontology already has a link kind called `concerns`: what a decision, meeting, story, feedback or
finding is about. It points at one garden, organization, person, funding opportunity, partnership,
practice or methodology. U9 did not mention it, so step 8 settles the difference before adding anything.

- **Proposed:** `concerns` keeps pointing at a particular thing, such as one garden. `about` points at a
  concept, such as Work Approval, and also starts from tests.
- **The other choice:** widen `concerns` and add no new kind.
- **Either way,** the ontology check has no link end that means "any concept". Step 8 lists the concepts,
  uses `*`, or adds that end to the check.

## 5. Constraints

- **Offline:** rules, acts and slices ship inside the build. No new request.
- **App size:** the apps load the whole manifest to answer one question, whether commitment pooling is
  available on a chain. New sections add weight to that, so whoever adds them measures it. If a budget check fails,
  the apps get a small generated file for that one answer, and the budget stays where it is.
- **Versioning:** each new section needs a size in `PACK_RULES` and a minor raise. An edited definition needs a
  `meaning_changes` entry, and a wider or narrower meaning is a major raise.
- **Privacy:** no names or private graph content in slices, tests or this hub.

## 6. Risks

| Risk | Response |
|---|---|
| A wrong rule spreads to every agent | Only rules checked against the code and linked to a test (U11) |
| Agents stop finding the v3 plan | The signpost names its folder. If the plan moves, the link in `AGENTS.md` moves with it, since no check catches that |
| A request never says "v3" | Not tested. Saying "v3" when v3 is meant avoids it |
| v3 code lands and its rule never reaches the ontology | The pull request that builds the rule also moves it (AC-10) |
| The test leaks its own answers | Agreed answers live outside this repository, and runs use a copy without this hub |
| Two plans edit the same source file | One ontology pull request at a time, as the pack plan already requires |

## 7. What this plan leaves alone

- **What AI does in the App and Hub, and the messaging agent.** v3 and the messaging plan own those.
- **Ideas from the source video that do not fit:** a graph database, automatic ontology drafting and a
  company-wide model. The accuracy figures quoted there are vendor results or forecasts.
- **A "goal" concept.** Outcome targets already sit inside an Assessment. Adding one needs its own
  decision.
- **Pinning and carrying packs.** The [pack plan](../atproto-ontology-pack-mapping/plan.todo.md) owns
  that in T6 to T9.
