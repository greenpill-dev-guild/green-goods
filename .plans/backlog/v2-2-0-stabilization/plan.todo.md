# Green Goods v2.2.0 stabilization

**Feature Slug** `v2-2-0-stabilization` | **Stage** backlog | **Created** 2026-12-18 | **Last Updated** 2026-12-23

[Brief](brief.md) · [Scope and design](spec.md) · [Acceptance matrix](eval.md) · [Linear milestones](https://linear.app/green-goods/project/green-goods-v220-qa-and-release-d04d5f70ca09)

## How to run the release

One engineering lead owns one fix at a time, and under the [single-person release](#single-person-release) decision the lead is also the QA. Set aside the lead's time for setup, both phone walks, the two-account review, candidate acceptance and the production recheck. Days are working days from kickoff. The release runs eleven of them, with the cut on day 9. Bring forward the release only if both review passes and the lead's watch still fit. Otherwise hold the candidate. The December 31 checkpoint measures outcomes even when the release moves.

**Priority.** Urgent protects identity, funds and observability. High covers core proof and the next most disruptive failures. Medium covers targeted checks and corrections. Severity follows actual harm. A lower-priority finding that loses work immediately stops release. A phase can require part of a larger issue without closing its wider obligations.

**Order.** Baseline → sign-in → offline work and review → reward safety → usability → QA complete → release cut → production verified. Start the telemetry and contract preflights on day 1. The contract cutover is conditional. The Q1 pilot walk contributes to the first QA pass. The two reserve groups are outside this sequence.

## Planning decisions

- [x] Identify the release boundary, existing issues, checked-in tests, outstanding evidence and approvers in [the spec](spec.md).
- [x] Make Sentry retirement mandatory. Permit an upgrade when its user benefit and safe execution are demonstrated.
- [ ] At kickoff, record the start date, named responders, approved test scope, devices, versions and any scope trade. Keep the hub in backlog until implementation is accepted. Recorded on 22 and 23 December except the phones' models and versions, which the lead gives when phase 02 starts, and the test scope, which waits on the lead's admit-or-hold for the 13 features merged after planning.
- [x] Single-person release, the lead's decision of 23 December 2026. The maintainer is engineering lead, release lead and the only QA, with no backup, no independent steward and no independent retest. [Single-person release](#single-person-release) adapts each check that named a second person and says what proof it gives up. Working days are every weekday except 25 December and 1 January.
- [x] Calendar, cut and test setup, the lead's decisions of 23 December 2026. Day 6 keeps usability work, the first QA pass runs on day 7 and the retest on day 8, so the cut moves to day 9, Tuesday 5 January 2027, and the watch to days 10 and 11. The cut and watch arrangement in [single-person release](#single-person-release) is approved. Accounts A and B and the steward account are approved. The second garden is skipped, so PWA-147 waits until after the cut ([deferred two-garden cases](#deferred-two-garden-cases)).
- [x] Phones, garden writes, alerts and the second Safe signature, the lead's decisions of 23 December 2026. Phase 02 uses the lead's own iPhone and Android phone; the lead gives their models, OS, browser and installed App versions when phase 02 starts. The Membership walk runs in garden 1 alone before the cut, with its role and joining writes, the gardener cap step and their reversal approved; PWA-051 is released on 24 December, subject to a read-only recheck just before the run ([deferred two-garden cases](#deferred-two-garden-cases)). Production alerts go to the lead only. Another Safe owner signs PRD-1707's schedule and execute transactions with the lead, name pending; the lead names that owner before the schedule transaction.
- [ ] For each behavior change reproduce the failure first. Record the failing check, minimal correction and passing rerun in the owning lane handoff on activation. Use `node scripts/harness/plan-hub.mjs record-tdd` for implementation lanes. Explain any proof limit and alternative in the handoff and status. Update the acceptance table last.

## Release board

Use the [acceptance IDs](eval.md#acceptance-checks) when handing off a phase. The release uses 27 Product issues as sources for checks and fixes. The checklist selects the part needed for this cut. Older dates on the QA automation issues refer to their original coverage push.

| Working day | Date | Required result | Depends on | Evidence |
|---|---|---|---|---|
| 1 | Tue 22 Dec | Baseline and authorized test setup | Named lead and QA (no backup) | AC-01 |
| 2 | Wed 23 Dec | Original identity recovered on both phone platforms | Baseline and test profiles | AC-02 |
| 3 and 4 | Thu 24 and Mon 28 Dec | First work reaches a steward once | Identity, test garden and a separate steward account | AC-03 to AC-07 |
| 5 | Tue 29 Dec | Payments reconciled and upgrade scope decided | Offline retry proof and contract preflight | AC-08 and AC-09 |
| 6 | Wed 30 Dec | Usability recheck and monitored build | Stable workflows and source maps | AC-11 and AC-12 |
| 7 | Thu 31 Dec | First QA pass on the frozen candidate | Phases 01 to 05 | AC-13 |
| 8 | Mon 4 Jan | The lead's retest and a fresh agent review | The first pass's records, and a rehearsed upgrade or verified fallback | AC-14 |
| 9 | Tue 5 Jan | Approved cut and readback | Both reviews, the lead's watch window and the recovery plan | AC-10 and production recheck of AC-12 |
| 10 and 11 | Wed 6 and Thu 7 Jan | Production watch and decision | Deployed version, timestamp and baseline | AC-15 |

**Capacity rule.** At the end of day 4, trade optional improvements for unresolved blockers. At the end of day 6, hold the candidate if a required correction still lacks proof. If only a narrowly scoped production defect can safely ship, use the documented patch process from main and retest that smaller range. Do not promote the full development branch under a patch version.

## 01 · Baseline and QA access

**Day 1** · Engineering lead and QA

Start from the deployed App, Hub, Agent and QA versions. Reserve real phones, two accounts, a test garden, a separate steward account and the lead's release window. The lead skipped the second garden ([deferred two-garden cases](#deferred-two-garden-cases)); the phones are the lead's own. There is no independent reviewer ([single-person release](#single-person-release)).

- **High** [PRD-1652](https://linear.app/green-goods/issue/PRD-1652)
- **Medium** [PRD-1701](https://linear.app/green-goods/issue/PRD-1701)

- [x] Freeze new scope. Compare v2.1.3 with the full candidate range, including changes already merged. Record each deployment, chain, indexer and allowed test profile. Explain any skipped builds by comparing inputs. Recorded below; the features merged after planning wait for the lead to admit or hold each one.
- [ ] Restore the aggregate QA read, or obtain the equivalent private case summary. Separate a failed sign-in from a runner or fixture failure. Recheck the last contract coverage failure against the latest scheduled run. The coverage recheck passed; the QA read is still blocked, see below.
- [x] Begin Sentry removal immediately under PRD-1738. Check the existing telemetry PR and alert runbook before touching the production Agent. Start the contract preflight in parallel.

**Exit.** Each required case has an environment, role, owner and repeatable setup. Baseline counts and gaps are explicit. The lead has confirmed the release and recovery window; there is no backup. A failed check has a named next action.

### Phase 01 record, 22 and 23 December 2026

**Kickoff.** Day 1 is Tuesday 22 December 2026. Working days are every weekday except 25 December and 1 January: day 2 is 23 December, day 3 is 24 December, days 4 to 7 are 28 to 31 December, day 8 is Monday 4 January 2027, day 9, the production cut, is Tuesday 5 January, and days 10 and 11, the watch, are 6 and 7 January. On 23 December the lead moved the cut from day 8 to day 9 so that day 6 keeps usability work, with the first QA pass on day 7 and the retest on day 8. The maintainer is engineering lead, release lead and the only QA, with no backup ([single-person release](#single-person-release)). The phase 02 phones are the lead's own iPhone and Android phone (23 December). Their models, OS, browser and installed App versions are still to come; the lead gives them when phase 02 starts, so naming the devices no longer blocks it.

**Test accounts and garden, approved by the lead on 23 December.** The private beta and production QA profiles (`GREEN_GOODS_QA_CONFIG`, see `tests/README.md`) already designate one QA garden and a steward, a gardener and an evaluator identity, all held by the lead, so the private QA setup needs no change. Their addresses stay in those profiles, never here.

- Account A is the profile's gardener identity. Account B, for the A to B to A walk on one phone, is the profile's evaluator identity. Steward decisions use the profile's steward identity.
- Garden 1 is the profile's designated QA garden.
- No second garden. The QA identities hold roles in one garden only (`tests/production-qa/app-home-notifications.spec.ts`), so the multi-garden check in `tests/production-qa/hub-shell.spec.ts` stays Blocked on live data. The lead chose not to create one on beta. PWA-147 waits until after the cut, and the Membership walk runs in garden 1 alone ([deferred two-garden cases](#deferred-two-garden-cases)).

**Candidate range.** v2.1.3 and `main` are `dddcf3352`. At `develop` `a7fe8baf5` the range holds 349 commits, 70 merges into `develop` and 609 changed files, up from 429 at planning. Thirteen merges since the plan was written on 18 December add features outside stabilization: the quick-log template (#2135), Hub promise and payout polish (#2134), Agent welcome emails (#2128, #2130, #2133), sending G$ to one's own wallet (#2122), paid G$ rewards in the Hub (#2117), and ontology and AT Protocol records (#2109, #2114 to #2116, #2118, #2121). They are already in the range, so the lead decides for each whether the first QA pass covers it or the release holds it. From 22 December, `develop` takes only stabilization fixes for v2.2.0 until the lead records a scope trade.

**Deployments, 23 December 07:00 UTC.** App, Hub and Agent production run on Arbitrum One (42161).

| Surface | Serving | Built (UTC) | Why later pushes did not build |
|---|---|---|---|
| App, Hub and Docs production | `dddcf3352` (v2.1.3) | 14 December 11:04 | Production moves only at a release cut from `main`. The previous compatible App build is `b21c6a5e9` (v2.1.2). |
| App and Hub beta, the latest `develop` preview | `02455a34a` | 21 December 23:45 | #2136 and #2138 changed only `.plans/`, which neither site builds from. |
| QA app production | `aa55c719b` | 16 December 00:58 | No QA input has changed since: `packages/qa`, the catalog, the shared design stylesheet and the toolchain files are the same at `a7fe8baf5`. |
| Agent production | Fly release 1119 from `a7fe8baf5` | 23 December 06:53 | It builds on every `develop` push. `/health` returned 200 and `/ready` 503 while the voice model loaded, as it does at every start. |
| Indexer | hosted Envio deployment `0bf0e0f` | | Arbitrum One processed to the chain head, block 535907264. It also indexes Gnosis, Sepolia and Celo. The older `e6edffd` endpoint returns 404. |

**Allowed test profiles.** Read-only checks run on production and beta (PRD-1652). Guarded writes run on beta with approved test accounts, each after its read-only preview (PRD-1653). Real signing and device acceptance need the approved phones (PRD-1654). Beta and alpha write to live infrastructure, so every write uses an approved test account.

**Required cases.** The catalog has 414 active cases, 134 of them P0. The walks in [the acceptance matrix](eval.md#walks-and-failure-injection) name 48 cases, all active: 43 P0 and 5 P1, with 29 gardener, 10 steward, 6 any-role and 3 visitor cases. Each case takes its role and platform from the catalog and its setup from the catalog's preconditions and the specs that cover it. A case can have both a read-only and a guarded-write spec, so those columns overlap. The 19 production-only cases run on production with approved test accounts; the other 29 run on beta first. The lead owns every case, and steward cases use the separate steward account ([single-person release](#single-person-release)).

| Walk | Cases | Production only | Read-only spec | Guarded-write spec | Neither |
|---|---|---|---|---|---|
| Start and sign | 11 | 8 | 3 | 0 | 8 |
| Membership | 3 | 0 | 0 | 3 | 0 |
| Work | 10 | 0 | 4 | 2 | 4 |
| Review and promise | 7 | 0 | 0 | 7 | 0 |
| Financial | 2 | 0 | 1 | 2 | 0 |
| Agent, website and help | 15 | 11 | 9 | 3 | 6 |
| Total | 48 | 19 | 17 | 17 | 18 |

The 18 cases with neither are the 12 installed-phone cases and the six Agent cases, which have only the local controlled rehearsal. With PWA-147 [deferred](#deferred-two-garden-cases), 47 cases are required for this release: 42 P0 and 5 P1, 19 production-only and 28 run on beta first, 16 with a read-only spec, 17 with a guarded-write spec and 18 with neither. ADM-084 also has a lane C payout review spec, `payout-reviews.lane-c.ts`. A spec counts here when a test in `tests/production-qa/` names the case, so a thin spec can still leave most of a case to a person: the DOCS-018 check reads only labels and images, and DOCS-040's steps (DOCS-016 until 1 January) need a signed-in device.

**QA results baseline.** Not read yet. `bun run qa status` needs the QA store's read token from the primary checkout's root env file, which agent sessions cannot read. Next action: the lead runs `bun run qa status` there, which prints only case IDs and aggregate counts, and shares the output. Until then a failed sign-in cannot be told apart from a runner or fixture failure in the stored results.

**Contract coverage.** #2063 fixed PRD-1701. The latest scheduled Coverage Nightly (22 December, run 51105183178 on `02455a34a`) passed its floors step, the tenth green scheduled run in a row since the last failure on 13 December. PRD-1701 is in review.

**Sentry removal.** #2078 now includes `develop`. It also fixes three leaks into PostHog that review found: percent-encoded sensitive assignments (RED and GREEN on the `state_api` lane), emails right after a backslash or an at sign, and record ids in the Agent's API error route. The WalletConnect Pulse switch left the pull request because it adds a direct dependency, which needs the lead's approval. The first fresh review, on `d7a967aaf`, found the email leak; after the fixes, the second review round and the critical push gate passed on `bcb606c63`, and it merged into `develop` on 23 December at 07:53 UTC as `6d89f85d5`. The production Agent now runs without Sentry: Fly release v1122 started at 08:05 UTC with its health check passing and `/health` at 200, and PostHog Agent recorded its `agent_runtime_started` at 08:05:18 UTC tagged `production` with the new release id. Its errors reach PostHog as `$exception` events tagged `production`, which the alert job reads. App and Hub production change only at the release cut, where PRD-1738's browser checks remain.

**Contract preflight, read-only.** On Arbitrum One at block 535905096 the Pooling cap is still 40, so a 120-work promise is refused; the source sets 500. The live implementation and its code hash match the upgrade manifest. None of the six new contracts exists and nothing is scheduled. A 2-of-5 Safe holds the upgrade role through the AccessManager, with a 24-hour delay and a 7-day expiry, so the cap can change about one day after the Safe schedules the upgrade. The Safe's nonce has moved since the manifest was pinned, so the plan must run again before any live step. The PRD-1771 reward Safe replacement is merged as tooling and has not run. PRD-1766, PRD-1767, PRD-1734 and PRD-1735 still need a live implementation or policy readback.

**Next action for each open check.**

1. Phones: decided on 23 December, the lead's own iPhone and Android phone. The lead gives their models, OS, browser and installed App versions when phase 02 starts.
2. Test accounts and garden: decided on 23 December. The lead approved the three accounts, skipped the second garden and approved the Membership walk's writes in garden 1.
3. Cut and watch: decided on 23 December. The cut is on Tuesday 5 January, as [single-person release](#single-person-release) sets out.
4. QA results baseline: the lead runs `bun run qa status`.
5. Features merged after planning: the lead admits each to the first QA pass or holds it.
6. Sentry removal: merged, and the Agent readback passed. The Pulse switch's dependency and the review checklist on PRD-1738 wait on the lead.
7. PRD-1707: decided in phase 04, once the operator window is known. Another Safe owner signs both Safe transactions with the lead (the schedule, then the execute, valid from 24 hours after the schedule until 7 days after that); the lead names that owner before the schedule transaction.
8. Membership walk: the lead runs the read-only recheck on PRD-1653, then starts the run, at the latest on day 7. A `FAIL` holds PWA-051 for the lead.

### Single-person release

The lead decided on 23 December that the maintainer runs v2.2.0 alone: engineering lead, release lead and the only QA, with no backup, no independent steward and no independent retest. The plan assumed more people, so the checks below change. Each row says what the adapted check no longer proves; none of them claims independence.

| Check | Planned | Adapted | What it no longer proves |
|---|---|---|---|
| Steward decisions: AC-03, AC-06 and the Membership and Review and promise walks | An independent steward reviews | The lead acts as gardener and as steward on separate accounts, with separate devices or browsers where a step needs both at once. The steward account stays outside the gardener's roster. | The app's separation by account and role is still tested. Whether another person can follow the steward flow without help, how two people acting on the same work at once behave, and anything the tester takes for granted are not. |
| First review, AC-13 | Paired role results | Role results from the lead's separate accounts | The same as for steward decisions. |
| Second review, AC-14 and QA complete | An independent reviewer retests after the first pass, both on day 7 | The lead retests the frozen candidate on the working day after the first pass, and a fresh agent reviews the release range and the first pass's records. The lead chose the timing on 23 December: the first pass runs on day 7 (Thursday 31 December) and the retest on day 8 (Monday 4 January), so day 6 keeps usability work and the cut moves to day 9. | No second person's judgment. Device, sign-in and signing results rest on one person, and an agent review checks code and records, not behavior on a phone. |
| Release cut and watch | A maintainer and a backup available to respond | The arrangement below, approved by the lead on 23 December | An outage while the lead is away waits until the lead returns. |
| Contract execution, PRD-1707 and phase 04 | Separate operators and two of the five Safe owners | Still two of the five Safe owners: the lead and another owner sign both Safe transactions (the lead's decision of 23 December, name pending). The lead is the operator. | Separate operators. Two people still consent, through the other owner's signature on both transactions. The lead names that owner before the schedule transaction; without that signature the upgrade is held. |

**Cut and watch, approved by the lead on 23 December.**

1. Cut on Tuesday 5 January (day 9) early in the lead's working day, never late in a day or before a day off, so the first hours after it fall inside working time.
2. Before promotion, name the previous compatible builds (App, Hub and Docs `dddcf3352`, v2.1.3, and the Agent's Fly release before the cut) and write down how to restore each, so recovery needs no second person.
3. During the watch the automated checks stand in for a backup: the Hermes production alert job and the external Agent health check notify the lead, who is the [alert runbook's](https://linear.app/green-goods/document/observability-runbooks-the-first-five-alerts-080cbac0ad1b) only recipient. The lead checks at set times on days 9, 10 and 11 and records those times.
4. If the lead expects to be away for more than four hours in the first 24 hours after the cut, the cut moves. Any failed required check still holds the release.

### Endow amount in USD or WETH: no catalog case while deposits are paused

Checked in source on 1 January 2027 for PRD-1616. The Endow card on `/fund` can show a WETH amount in USD or WETH (PRD-519), but no visitor can open that card. `ENDOWMENT_DEPOSITS_ENABLED` is false, so garden rows show only Donate, and `Fund.tsx` ignores an endow request. The [catalog](../../../scripts/data/qa-test-catalog.json) therefore gets no case for it: an active case would describe a screen nobody can reach.

- **Still covered.** PUB-035 keeps its ID and meaning, the donation with its own USD and token switch. PUB-030 is the read-only walk of the existing endowment totals and the Manage Endowments view. On `/fund` those amounts are in each vault's own token, never USD.
- **When deposits reopen.** The change that sets the flag to true adds a read-only case with a new ID. It opens Endow on a garden with a WETH vault, picks WETH and switches **Enter amount in** between USD and WETH. Each unit keeps its own entry, the estimate appears in the other unit, and the walk stops before signing. PUB-015 stays the case for the deposit itself.

### Deferred two-garden cases

On 23 December the lead decided not to create a second test garden, so none is created on beta. Later that day the lead approved running the Membership walk in garden 1 alone, so only PWA-147 waits until after the cut. PWA-147 does not hold v2.2.0, and the release claims nothing for it.

| Case | Status |
|---|---|
| PWA-051, PWA-161 and PWA-053, the Membership walk | Runs on beta before the cut, in garden 1 alone. [The walk](eval.md#walks-and-failure-injection) asked for two gardens, but the catalog cases need only nonmember applicants (two requesters for PWA-053) and an open or a closed garden, and the guarded specs (`garden-membership.writes.ts` and `garden-requests.writes.ts` in `tests/production-qa/`) run them in garden 1. To do that the steward removes the QA gardener's Gardener role and, for PWA-051, opens joining and removes any gardener cap, and each is put back. PWA-051's join also raises the contract's `gardenMemberCount` for good. The lead approved the role and joining writes, the cap step and their reversal on 23 December, and released PWA-051 on 24 December after a GOODS check, subject to a recheck just before the run (below). |
| PWA-147 | Waits until after the cut. Its chooser and explicit switch need an account in two gardens. The QA accounts hold roles in one garden, so `tests/production-qa/app.spec.ts` stops Blocked there. Its no-garden and one-garden steps still run, but the case cannot pass on live data without a second garden. |

**What this leaves out of v2.2.0.** PWA-147 is P0. The release has no live-data evidence that an account in several gardens chooses and switches its active garden while visits stay separate. Any change to garden switching in the candidate range ships without that check. A new account's first open join is not tested either: PWA-051 needs an established account that already holds the network-wide Gardener role, which a first join mints.

**Running the Membership walk.** At the latest in the first QA pass (day 7) on the frozen candidate, as one block when no other walk needs garden 1. The lead starts it: it signs with the QA accounts' own keys, which agent sessions do not hold.

- **How.** Lane B's write runner, `playwright.writes.config.ts`, as `tests/README.md` describes, with the private QA profile, the lead's approval file, the claim ledger, a job id and the QA signer keys. The approval file's format is defined in `tests/fixtures/production-qa-guard.ts` and the request signatures each case needs in the two specs. The previews are `QA-MEMBER-STATE` (`garden-membership.writes.ts`), `QA-MEMBER-ROLES` and `QA-MEMBER-PASTE` (both in `hub-membership.writes.ts`; the `QA-ROLES-` steps wait on them), `QA-GARDEN-JOINING` (`hub-garden-edit.writes.ts`), `QA-JOIN-ASK-FORM` (`app-join-request.writes.ts`) and `QA-JOIN-APP-QUEUE` (`garden-requests.writes.ts`). Select by name the three cases, their previews, `QA-ROLES-PWA-051`, `QA-ROLES-PWA-161`, `QA-ROLES-PWA-053` and `QA-SETTINGS-PWA-051`.
- **Before the run.** Garden 1 is closed to joining, the QA gardener holds the Gardener role alone, the steward is a different account and the evaluator is not a member. PWA-051's join can stake 1 GOODS from the garden's treasury for the gardener (`_autoRegisterInCommunity` in `Garden.sol`), but only when the garden's Gardens community accepts a stake registered on a member's behalf, `stakeAndRegisterMember(address)`. The lead's approval covers no fund movement, so:
  - **GOODS check, 24 December UTC.** A read-only check on Arbitrum One (blocks 536170930 to 536171656) found that no GOODS would move. The gardens module stakes 1 GOODS per member, and all 19 initialized gardens have a community and hold 99 to 100 GOODS, but no community has that function: `facetAddress(0xf32aadc2)` returns zero, and only the self-registration `stakeAndRegisterMember(string)` exists. A local simulation of a join showed the stake attempt reverting with `CommunityFunctionDoesNotExist`, its approval undone, the join succeeding and no GOODS transferred. Garden 1's address is only in the private profile, so the check could not single it out, and a community can gain functions later.
  - **Release, 24 December.** The lead released PWA-051 on one condition: right before the run, the lead runs the read-only recheck on [PRD-1653](https://linear.app/green-goods/issue/PRD-1653) against garden 1's own community. It prints `PASS` when that community has no `stakeAndRegisterMember(address)`, or when the garden has no community, and `FAIL` otherwise, including when the profile, the garden or the community cannot be read. On `FAIL`, PWA-051 stops and goes back to the lead; PWA-161 and PWA-053 can still run.
- **Gardener cap, 23 December.** The lead approved the cap step: `QA-SETTINGS-PWA-051` removes any gardener cap for PWA-051 and puts it back, and both are recorded. The approval file cannot scope the cap apart from open joining, since that step is one entry, so issuing the entry approves both.
- **Limits.** The Agent allows each account three join-request creates per garden in 24 hours, counted in memory until it restarts. The walk uses two for the QA gardener and one for the evaluator, so a full rerun on the same day can stop Blocked. If the block stops partway, finish the role restore and the settings put-back before another walk uses garden 1.
- **Records.** Each step leaves its own private receipt with its broadcasts and signatures. The Gardener role comes back through PWA-051's join and PWA-053's welcome; a `QA-ROLES-` restore step grants it only when it did not, as after PWA-161's withdrawal. The settings come back in the `QA-SETTINGS-PWA-051` put-back. The `QA-ROLES-` ending steps and `QA-SETTINGS-PWA-051` check that roles and settings match what was recorded before. Record each write and its reversal with the case's private verdict.
- **Not reversed.** PWA-051's join raises `gardenMemberCount` for good, so with the cap put back the garden has one place fewer. PWA-053's two requests, one welcomed and one declined, stay in the Agent's records with the job's note; PWA-161's withdrawal deletes its request.

**Phase 02 and AC-03.** Garden 1 is normally closed to joining. The account registered in phase 02 is outside it, so it asks to join and the steward account welcomes it: that is how phase 02 and AC-03 reach a garden, and AC-03 times the wait for the welcome apart from active interaction. The welcome is a guarded write that needs its own approval, like every phase 02 write. It leaves that account a gardener of garden 1 until the steward removes the role; unlike PWA-051's join, it does not raise the garden's member count. PWA-051 in the Membership walk covers an open join by the established QA gardener only. DOCS-014 is unaffected: as the QA gardener it opens the join sheets of other existing gardens without sending.

**Bringing PWA-147 back.** After the day 11 production decision the lead runs it with a second garden, under [PRD-1652](https://linear.app/green-goods/issue/PRD-1652). Before the cut it can run on injected state (`GREEN_GOODS_QA_INJECT=1` with its scenario in `tests/production-qa/qa-scenarios-lane-a.ts`, see `tests/README.md`). That shows the build's chooser and switch on a simulated second membership and is recorded apart from the live-data verdict; it is not a pass on real memberships.

## 02 · Sign-in and account recovery

**Day 2** · Engineering lead, with phone QA

Use the accounts, installed builds and authentication diagnostic from phase 01.

- **Urgent** [PRD-1740](https://linear.app/green-goods/issue/PRD-1740)

- [ ] Compare clean install and update from the prior version on iOS and Android. Exercise email, existing and new passkeys, wallet handoff, cancel and retry. Compare the real experience with the automated wallet picker.
- [ ] Register, ask to join garden 1 and welcome the request from the steward account. PWA-051 in the Membership walk covers an open join by the established QA gardener only ([two-garden cases](#deferred-two-garden-cases)). Check the active garden and membership after restart. Sign out and recover the original account.
- [ ] Test account A to B to A on one phone. Preserve a pending item for the offline checks. Record the result of a declined signature separately from a failed connection.

**Exit.** A new member reaches their garden. Returning members retain the correct identity and memberships. Cancel and retry work. No mixed session or unresponsive sign-in remains. Reproduce the installed Android wallet return and legacy passkey recovery on real devices.

## 03 · Offline work and steward review

**Days 3 and 4** · Engineering lead, as gardener and as steward on separate accounts

Use phase 02 identities and a garden with an action, submissions and a claim awaiting review. Start controlled tests earlier if needed.

- **Urgent** [PRD-1776](https://linear.app/green-goods/issue/PRD-1776)
- **High** [PRD-1637](https://linear.app/green-goods/issue/PRD-1637), [PRD-1632](https://linear.app/green-goods/issue/PRD-1632), [PRD-1630](https://linear.app/green-goods/issue/PRD-1630), [PRD-1631](https://linear.app/green-goods/issue/PRD-1631), [PRD-1695](https://linear.app/green-goods/issue/PRD-1695), [PRD-1752](https://linear.app/green-goods/issue/PRD-1752)

- [ ] Compare PRD-1776 with the candidate before adopting its changes. Exercise draft recovery, two tabs, interrupted storage, reconnect, account switching and a lost transaction response. Recover the existing send before any retry.
- [ ] Walk a real photo and audio submission to Pending and into the Hub. Confirm, decline and reload as both roles. Resolve the four older QA reports against the catalog and current builds. Correct the test when the expected product behavior is already right.
- [ ] Check a delayed indexer and a work outside the review list. Verify the multilingual Agent reporting correction against [PRD-1591](https://linear.app/green-goods/issue/PRD-1591) before a production Agent deploy.

**Exit.** One submission produces one durable record and one visible review outcome. A second account cannot read, send or discard it. Decline reasons reach the requester. Unsupported approval claims never enter generated reports. The four historical reports each have a build-specific disposition.

## 04 · Rewards and contract decisions

**Day 5, preflight from day 1** · Engineering lead and authorized contract operator

Use phase 03 retry and identity checks. Prove the proposed user benefit and reserve the operator window before admitting an upgrade.

- **Urgent** [PRD-1771](https://linear.app/green-goods/issue/PRD-1771)
- **High** [PRD-1766](https://linear.app/green-goods/issue/PRD-1766), [PRD-1767](https://linear.app/green-goods/issue/PRD-1767), [PRD-1735](https://linear.app/green-goods/issue/PRD-1735), [PRD-1734](https://linear.app/green-goods/issue/PRD-1734)

- [ ] Compare the number of signatures for the same steward task by account type and host. Prove approval, execution, decline and ambiguous receipts. Verify each share against the original payer record.
- [ ] Evaluate [PRD-1707](https://linear.app/green-goods/issue/PRD-1707) for a 120-work goal against the live limit. Rehearse the 500-work upgrade and voucher route revision 4 together. Check current delay, storage, gas, access, dependent readers and recovery.
- [ ] Record proceed or hold for each candidate. Keep Safe replacement, fund movement, sponsorship activation and contract execution separately authorized. Verify the existing production path if any change stays off.

**Exit.** The chosen action, proposal, recipient and amount survive retries. No duplicate payment occurs. Each upgrade has measured benefit, rehearsal evidence, an operator and a recovery decision, or is held with a verified fallback. An enabled change also requires live readback.

## 05 · Usability and responsiveness

**Day 6** · Engineering lead and QA

Use the working end-to-end flow from phases 02 to 04. Capture timings before optimizing.

- **High** [PRD-1040](https://linear.app/green-goods/issue/PRD-1040), [PRD-1759](https://linear.app/green-goods/issue/PRD-1759), [PRD-1768](https://linear.app/green-goods/issue/PRD-1768)
- **Medium** [PRD-1774](https://linear.app/green-goods/issue/PRD-1774), [PRD-1775](https://linear.app/green-goods/issue/PRD-1775), [PRD-1615](https://linear.app/green-goods/issue/PRD-1615), [PRD-1616](https://linear.app/green-goods/issue/PRD-1616)

- [ ] Separate three cold phone runs from three warm offline runs. Compare Login and Home, draft edits with photos, Pending and history. Pick at most one measured bottleneck for this window.
- [ ] Check focus, contrast, clipping, keyboard access and actionable waiting states in English, Spanish and Portuguese. Reproduce slow assessments and fast typing. Treat confirmed data loss as a blocker.
- [ ] Walk install, join, upload, sync and review against the guides. Identify product, documentation and catalog corrections separately.

**Exit.** A gardener completes the scripted first-work task without coaching in under two minutes on the agreed profile. Critical actions are legible and reachable. No confirmed input loss remains. Report timing samples and missing data separately. Defer cosmetic changes before displacing critical proof.

## QA complete

**Days 7 and 8, Thursday 31 December and Monday 4 January** · The lead's first pass on day 7, then the lead's retest and a fresh agent review on day 8; no independent reviewer

Freeze one candidate after phases 01 to 05. The PostHog-only build must already be testable. Use the Q1 Pilot Device Acceptance milestone for one real pilot walk.

- **High** [PRD-1653](https://linear.app/green-goods/issue/PRD-1653), [PRD-1654](https://linear.app/green-goods/issue/PRD-1654)

- [ ] First pass checks the complete user journeys on phones and desktop. Run read-only previews before separately authorized writes. Record the build, case, role, evidence class and verdict privately.
- [ ] Second pass starts after the first passes. Reproduce fixes, recheck siblings and run the selected critical checks on the frozen revision. A changed build invalidates affected results.
- [ ] Compare the candidate against the release matrix. List deferred scope separately, including the [deferred two-garden cases](#deferred-two-garden-cases). An untested, blocked or inconclusive mandatory case holds the release.

**Exit.** Both reviews pass on the eligible candidate. Every mandatory case passes with the required evidence class. No unresolved critical or high-impact runtime defect, identity leak, duplicate send or missing mandatory proof remains. Verify current-head CI and release attestation.

## Release cut

**Day 9, Tuesday 5 January 2027** · Release maintainer, with no backup

Require QA complete, the approved candidate, working PostHog capture and alerts, a rehearsed recovery path and the lead's watch as [single-person release](#single-person-release) sets it out. Sentry retirement starts on day 1.

- **Urgent** [PRD-1738](https://linear.app/green-goods/issue/PRD-1738)

- [ ] Confirm the release range and version, exact approved head, current CI and release gate. Confirm the previous usable deployments and test how to recover without Sentry.
- [ ] Use the approved release process. Treat every develop merge as a production Agent event. Verify App, Hub and Docs aliases, installed update, source maps, Agent health and indexer lag after promotion.
- [ ] Record the version, smoke checks and watch owner. Stop on a failed required check or lost coverage. Recheck the affected journey after recovery.

**Exit.** The maintainer approved the promotion. Deployed versions match the reviewed inputs. Green Goods has no Sentry runtime or build dependency. PostHog resolves a controlled error to the right release, alert delivery works and the external Agent check reports outage and recovery.

## Production verified

**Days 10 and 11, Wednesday 6 and Thursday 7 January** · Release lead, who is also the QA

Start at the actual deployment time from Release cut. Compare equal 24-hour windows and repeat checks on day 11.

- **High** [PRD-1711](https://linear.app/green-goods/issue/PRD-1711), [PRD-1567](https://linear.app/green-goods/issue/PRD-1567)

- [ ] Repeat production sign-in, join, offline recovery, review and the eligible reward path within approved QA scope. Reconcile missing or delayed records. Check Agent reporting separately.
- [ ] Compare errors, join outcomes and offline jobs with raw aggregate counts. Separate canceled, missing and unresolved attempts. Confirm one end per attempt, usable source maps and responder acknowledgement.
- [ ] Record the watch outcome, residual owner and due review for each follow-up. Reconcile the December 31 Product Health checkpoint and the release back-merge.

**Exit.** Production checks and recovery evidence are recorded. No unresolved release blocker remains. Sparse traffic is explicitly labeled and backed by device checks. The lead records a release or recovery decision with the next review owner.

## Scope control

### Reserve · Journey improvements

Only admit a reserve item if a reproduced blocker or measured cost justifies replacing lower-value work. Keep existing assignments and dependencies. Use PRD-1040 for warm interactions and PRD-1759 for cold loads. Protect the second QA pass and both monitoring days. To promote an item, name the affected journey, owner, displaced scope, expected improvement and regression check. Otherwise retain its existing backlog or delivery state.

### Reserve · Other follow-ups

These existing Product items sit outside stabilization, including wider tooling, feature and maintenance work. Continue independently authorized work in its existing workflow. Review before the next cycle. An item can enter this release only through an explicit scope trade with fresh evidence. Each item admitted later has an owner, dependency review and a verifiable user or operational outcome. Remaining items do not gate this release.

The broader engineering roadmap, QA automation and pilot rollouts keep their own completion criteria. Keep ownership in the existing records. Record a failed or blocked case against the phase and the issue that can fix it. Retest on the corrected build before moving on. Keep implementation status in this hub and the owning feature hubs. Use the release milestones for coordination.
