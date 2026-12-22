# Green Goods v2.2.0 stabilization

**Feature Slug** `v2-2-0-stabilization` | **Stage** backlog | **Created** 2026-12-18 | **Last Updated** 2026-12-18

[Brief](brief.md) · [Scope and design](spec.md) · [Acceptance matrix](eval.md) · [Linear milestones](https://linear.app/green-goods/project/green-goods-v220-qa-and-release-d04d5f70ca09)

## How to run the ten days

One engineering lead owns one fix at a time. Reserve part-time QA for setup, both phone walks, the paired review, candidate acceptance and the production recheck. Days are working days from kickoff. Bring forward the release only if both review passes and the staffed watch still fit. Otherwise hold the candidate. The December 31 checkpoint measures outcomes even when the release moves.

**Priority.** Urgent protects identity, funds and observability. High covers core proof and the next most disruptive failures. Medium covers targeted checks and corrections. Severity follows actual harm. A lower-priority finding that loses work immediately stops release. A phase can require part of a larger issue without closing its wider obligations.

**Order.** Baseline → sign-in → offline work and review → reward safety → usability → QA complete → release cut → production verified. Start the telemetry and contract preflights on day 1. The contract cutover is conditional. The Q1 pilot walk contributes to the first QA pass. The two reserve groups are outside this sequence.

## Planning decisions

- [x] Identify the release boundary, existing issues, checked-in tests, outstanding evidence and approvers in [the spec](spec.md).
- [x] Make Sentry retirement mandatory. Permit an upgrade when its user benefit and safe execution are demonstrated.
- [ ] At kickoff, record the start date, named responders, approved test scope, devices, versions and any scope trade. Keep the hub in backlog until implementation is accepted.
- [ ] For each behavior change reproduce the failure first. Record the failing check, minimal correction and passing rerun in the owning lane handoff on activation. Use `node scripts/harness/plan-hub.mjs record-tdd` for implementation lanes. Explain any proof limit and alternative in the handoff and status. Update the acceptance table last.

## Release board

Use the [acceptance IDs](eval.md#acceptance-checks) when handing off a phase. The release uses 27 Product issues as sources for checks and fixes. The checklist selects the part needed for this cut. Older dates on the QA automation issues refer to their original coverage push.

| Working day | Required result | Depends on | Evidence |
|---|---|---|---|
| 1 | Baseline and authorized test setup | Named lead, QA and backup | AC-01 |
| 2 | Original identity recovered on both phone platforms | Baseline and test profiles | AC-02 |
| 3 and 4 | First work reaches a steward once | Identity, test garden and second reviewer | AC-03 to AC-07 |
| 5 | Payments reconciled and upgrade scope decided | Offline retry proof and contract preflight | AC-08 and AC-09 |
| 6 | Usability recheck and monitored build | Stable workflows and source maps | AC-11 and AC-12 |
| 7 | First review, then independent retest | Frozen candidate and rehearsed upgrade or verified fallback | AC-13 and AC-14 |
| 8 | Approved cut and readback | Both reviews, staffed window and recovery plan | AC-10 and production recheck of AC-12 |
| 9 and 10 | Production watch and decision | Deployed version, timestamp and baseline | AC-15 |

**Capacity rule.** At the end of day 4, trade optional improvements for unresolved blockers. At the end of day 6, hold the candidate if a required correction still lacks proof. If only a narrowly scoped production defect can safely ship, use the documented patch process from main and retest that smaller range. Do not promote the full development branch under a patch version.

## 01 · Baseline and QA access

**Day 1** · Engineering lead and QA

Start from the deployed App, Hub, Agent and QA versions. Reserve real phones, two accounts, two gardens, an independent reviewer and a staffed release window.

- **High** [PRD-1652](https://linear.app/green-goods/issue/PRD-1652)
- **Medium** [PRD-1701](https://linear.app/green-goods/issue/PRD-1701)

- [ ] Freeze new scope. Compare v2.1.3 with the full candidate range, including changes already merged. Record each deployment, chain, indexer and allowed test profile. Explain any skipped builds by comparing inputs.
- [ ] Restore the aggregate QA read, or obtain the equivalent private case summary. Separate a failed sign-in from a runner or fixture failure. Recheck the last contract coverage failure against the latest scheduled run.
- [ ] Begin Sentry removal immediately under PRD-1738. Check the existing telemetry PR and alert runbook before touching the production Agent. Start the contract preflight in parallel.

**Exit.** Each required case has an environment, role, owner and repeatable setup. Baseline counts and gaps are explicit. The lead and backup have confirmed the release and recovery window. A failed check has a named next action.

## 02 · Sign-in and account recovery

**Day 2** · Engineering lead, with phone QA

Use the accounts, installed builds and authentication diagnostic from phase 01.

- **Urgent** [PRD-1740](https://linear.app/green-goods/issue/PRD-1740)

- [ ] Compare clean install and update from the prior version on iOS and Android. Exercise email, existing and new passkeys, wallet handoff, cancel and retry. Compare the real experience with the automated wallet picker.
- [ ] Register, join an open garden and handle a request to join. Check the active garden and membership after restart. Sign out and recover the original account.
- [ ] Test account A to B to A on one phone. Preserve a pending item for the offline checks. Record the result of a declined signature separately from a failed connection.

**Exit.** A new member reaches their garden. Returning members retain the correct identity and memberships. Cancel and retry work. No mixed session or unresponsive sign-in remains. Reproduce the installed Android wallet return and legacy passkey recovery on real devices.

## 03 · Offline work and steward review

**Days 3 and 4** · Engineering lead, gardener and independent steward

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

**Day 7** · QA first, then an independent regression reviewer

Freeze one candidate after phases 01 to 05. The PostHog-only build must already be testable. Use the Q1 Pilot Device Acceptance milestone for one real pilot walk.

- **High** [PRD-1653](https://linear.app/green-goods/issue/PRD-1653), [PRD-1654](https://linear.app/green-goods/issue/PRD-1654)

- [ ] First pass checks the complete user journeys on phones and desktop. Run read-only previews before separately authorized writes. Record the build, case, role, evidence class and verdict privately.
- [ ] Second pass starts after the first passes. Reproduce fixes, recheck siblings and run the selected critical checks on the frozen revision. A changed build invalidates affected results.
- [ ] Compare the candidate against the release matrix. List deferred scope separately. An untested, blocked or inconclusive mandatory case holds the release.

**Exit.** Both reviews pass on the eligible candidate. Every mandatory case passes with the required evidence class. No unresolved critical or high-impact runtime defect, identity leak, duplicate send or missing mandatory proof remains. Verify current-head CI and release attestation.

## Release cut

**Day 8** · Release maintainer with a confirmed backup

Require QA complete, the approved candidate, working PostHog capture and alerts, a rehearsed recovery path and live responder coverage. Sentry retirement starts on day 1.

- **Urgent** [PRD-1738](https://linear.app/green-goods/issue/PRD-1738)

- [ ] Confirm the release range and version, exact approved head, current CI and release gate. Confirm the previous usable deployments and test how to recover without Sentry.
- [ ] Use the approved release process. Treat every develop merge as a production Agent event. Verify App, Hub and Docs aliases, installed update, source maps, Agent health and indexer lag after promotion.
- [ ] Record the version, smoke checks and watch owner. Stop on a failed required check or lost coverage. Recheck the affected journey after recovery.

**Exit.** The maintainer approved the promotion. Deployed versions match the reviewed inputs. Green Goods has no Sentry runtime or build dependency. PostHog resolves a controlled error to the right release, alert delivery works and the external Agent check reports outage and recovery.

## Production verified

**Days 9 and 10** · Release lead, backup and QA

Start at the actual deployment time from Release cut. Compare equal 24-hour windows and repeat checks on day 10.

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
