# Release evidence for Green Goods v2.2.0

## Acceptance checks

All checks start pending. Enter a concise result with the tested revision and a durable evidence reference. Keep private QA notes, session identifiers, addresses, traces, screenshots and personal information outside Git. An explicit hold on optional work needs a reason and proof for the unchanged path. It never counts as a live upgrade.

| ID | Behavior boundary | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-01 | Baseline | Verify deployed versions, runner, accounts, gardens, phone access, current scope, responders and recovery build. Record any missing baseline counts. | state_api | Partial, 23 December at `a7fe8baf5`: versions, chain, indexer, range, recovery build and the setup of the 48 walk cases (47 required after [PWA-147's deferral](plan.todo.md#deferred-two-garden-cases)) are in [the phase 01 record](plan.todo.md#phase-01-record-22-and-23-december-2026). The lead is the only responder and QA. On 23 December the lead set the cut for Tuesday 5 January, approved the three test accounts, skipped the second garden, approved the Membership walk's writes in garden 1 and named the phones (the lead's own iPhone and Android). Missing: the QA results counts and the phones' models, OS, browser and App versions. |
| AC-02 | Sign-in | Fresh and updated installs on iOS and Android. Wallet handoff returns signed in, cancellation permits retry, an older passkey restores the same membership, directory failure preserves identity. | state_api | Pending |
| AC-03 | Join and first work | Register, join and submit within the agreed two-minute usability walk. Time active interaction and network waits separately. A steward sees the same work once. | ui | Pending |
| AC-04 | Capture and recovery | Test denied camera access, several photos, audio, storage refusal, draft resume, discard and Start Fresh. Survive restart and update without losing another draft. | ui | Pending |
| AC-05 | Offline and shared device | Lose the response, race two tabs, switch A to B to A and repeat local IDs on different chains. One broadcast at most. B cannot see, sign or discard A's work. A can recover. | state_api | Pending |
| AC-06 | Steward review | The selected work stays correct after list rollover and delayed reads. Unknown or decided work cannot be approved. Requester sees a decline reason and the promise remains open to others. Single-person release: the steward is a separate account held by the lead, so this proves the app's separation, not a second person's review. | state_api | Pending |
| AC-07 | Reporting | No forbidden generated value in English, Spanish or Portuguese. Keep user answers and valid corrections. Test the retry path and capture provider timeouts. | state_api | Pending |
| AC-08 | Payment and sponsorship | Changed action, selection, authority or proposal requires new review. A declined or pending request never double pays. Reconcile every eligible share, including a partial result. | state_api | Pending |
| AC-09 | Upgrade admission | Compare the task before and after. Verify full local gate and fork rehearsal for each admitted change, boundary tests, an independent review (a fresh agent review under the single-person release), compatibility, operator and recovery. Record a decision per candidate. Prove the existing path for a hold. | contracts | Pending |
| AC-10 | Contract result | Require separate authorization for live execution. For Pooling verify the deployed cap, implementation hash, voucher pin and booking reads together. If held, confirm the prior route and scope on the deployed build. | release maintainer | Pending |
| AC-11 | Interaction quality | Three comparable cold and warm runs each. Show medians and ranges. Check slow reads, fast typing, focus, text contrast and reachable controls in all three languages. | ui | Pending |
| AC-12 | Observability preflight | Build and run the candidate without Sentry. Verify original source locations, redaction, release tags, one alert per controlled incident and external health recovery. | state_api | Pending |
| AC-13 | First review | Record a pilot journey, installed-device walks, role results from separate accounts (single-person release) and all admitted cases. Reject partial assertions and track every blocker. | qa_pass_1 | Pending |
| AC-14 | Second review | On the frozen candidate reproduce corrections, compare the complete release range and verify fresh critical checks, CI and authenticated proof. Single-person release: the lead retests on a later working day and a fresh agent reviews the range; no independent person retests. | qa_pass_2 | Pending |
| AC-15 | Release and watch | Verify deployed revisions, production recheck of AC-12, signed-in behavior, 24-hour comparison and day 11 disposition. Record the recovery outcome if stopped. | release maintainer | Pending |

## Walks and failure injection

Follow the [catalog](../../../scripts/data/qa-test-catalog.json) and [test runner guidance](../../../tests/README.md). Use PRD-1652 for read-only checks, PRD-1653 for guarded writes and PRD-1654 for device and deployed evidence. Start each write with its read-only preview and case-specific approval. No synthetic write, mocked identity or emulated phone establishes real signing or device acceptance.

| Walk | Minimum checks and proof |
|---|---|
| Start and sign | PWA-IOS-001 to 003, PWA-AND-001, 002 and 006, PWA-144 to 147 and PWA-155. Verify new and returning paths, logout, cancel and restore. Garden switching, PWA-147, waits until after the cut ([deferred two-garden cases](plan.todo.md#deferred-two-garden-cases)). |
| Membership | PWA-051, PWA-161 and PWA-053, in garden 1 alone on beta before the cut ([the lead's approval of 23 December](plan.todo.md#deferred-two-garden-cases)). Use the correct role, review by a separate steward account and a reload. Record each role and joining write and its reversal. PWA-051 runs only after the read-only GOODS recheck passes ([PRD-1653](https://linear.app/green-goods/issue/PRD-1653)). |
| Work | PWA-075, 077, 078, 132, 136 and 138, PWA-IOS-004 and 006, PWA-AND-004 and 007. Include actual media. The [guarded test](../../../tests/production-qa/lane-b.writes.ts) uses a reflection without media. Check first appearance in both Pending and the garden. |
| Review and promise | ADM-012, ADM-079, PWA-085, 103, 120, 121 and 160. Include an out-of-window selection, partial history, a decision by a separate steward account and requester readback. A decline keeps the promise open for others. |
| Financial | ADM-084 and ADM-179 with eligible fixtures. Verify pending Safe over WalletConnect, reload, repeated action and final execution. Add PWA-140 and 141 if the voucher route changes. Use controlled negative cases before approved settlement. |
| Agent, website and help | AGT-001 to 006 for affected reporting, PUB-001 to 003 and DOCS-014, 015, 017, 018, 021 and 040. DOCS-040 replaced DOCS-016 on 1 January 2027. Its automated checks only support it: a person reconnects with saved Work waiting, sees that it still waits, then sends it. Verify setup, upload, recovery and review instructions with the shipped UI. |

Assign the final set before testing. Every mandatory case must pass; PWA-147, deferred, is not mandatory for this release. Treat missing devices, signers, inaccessible evidence and inconclusive results as blockers for that scope. Record confirmed defect, test drift, fixture problem or unable to reproduce separately from the QA verdict. Require the original failing walk to be repeated. Reserve changes inherit their own issue criteria and affected regression walks.

## Quality and release gates

1. **Behavior.** In the owning package use `bun run check --plan -- --intent qa` from the root and select focused tests with the package guide. Capture RED before a change and GREEN after it. Use the [validation policy](../../../.claude/context/validation-pipeline.md) for the selected critical overrides. Shared requires owner proof and consumer typechecks. Contracts require the full local gate and selected storage, size, fork and deployment checks. Run `node scripts/dev/ci-local.js --quick` for a cross-package checkpoint.
2. **Usability.** Time a new user's registration through submission on the agreed device and connection. Also report the time until visible to a steward. Label screenshots at 375 and 1280 px for UI changes. Verify keyboard, zoom, contrast, screen-reader status, motion preferences and narrow screens in all locales. Keep primary actions visible. Name waits within two seconds, offer wallet guidance at 20 seconds and treat a missing receipt at 120 seconds as still confirming. Follow [the waiting rules](../../../.claude/context/values.md).
3. **Performance.** Use [the warm benchmark](../pwa-responsiveness/eval.md) and separate mobile cold loads. Include one and twenty pending items or a five-photo draft when applicable. Reject missing paint samples. Do not claim a field percentile from sparse data or a workflow gain from a bundle estimate. Compare identical profiles and preserve the rollback option for a regression.
4. **Candidate.** Require two sequential reviews, no outstanding high-impact failure, passing current-head CI, fresh release validation and dated authenticated Brave proof for the selected paths. Use `bun run check --plan -- --intent release`, then `node scripts/dev/ci-local.js --intent release` with the actual `--attest browser-proof` evidence from [the browser rules](../../../AGENTS.md#browser-evidence). Record the exact command, SHA, UTC, clean validated paths and summarized result. A plan-only command never proves the release.
5. **Cut.** Follow [releases and hotfixes](../../../CONTRIBUTING.md#releases-and-hotfixes) for version checks, manual promotion, tagging and back-merge. Verify trusted source-map jobs after the main push. Confirm new and already-installed versions, production smoke, indexer agreement and the responder handoff. Use the last compatible proven build if recovery is required.

## Telemetry build match

Read-only check for [PRD-1711](https://linear.app/green-goods/issue/PRD-1711) on 2 January 2027, 09:00 UTC. It shows which builds can record each attempt. It does not show that production recorded one: no PostHog connector was available, so no count was read.

| Surface | Live build | How it is known | PRD-1508 and PRD-1561 records | Sentry-free errors (#2078) |
|---|---|---|---|---|
| Production App | `dddcf3352` (v2.1.3) | Release string in the public bundle; GitHub deployment record | Yes | No, until the v2.2.0 cut |
| Beta App | `2961ef298` | Release string in the public bundle | Yes | Yes |
| Production Agent | `2961ef298` | Inferred: GitHub records the Fly deploy succeeding at 08:56:32 UTC and `/health` uptime puts the start at 08:56:11 UTC. `/health` names no commit | Yes | Yes |

Recheck before use: beta and the Agent redeploy from `develop`, and an installed App can keep running an older build.

**Cohorts.** In the App project (163591) filter `app_surface = app` with `release = green-goods-client@dddcf3352e41` and `environment = production`, or the beta release and `environment = staging`. Never add the two together. The test account filter hides `staging`, so a beta read turns it off and leaves out the test gardens itself. In the Agent project (262124) filter `app_surface = agent` and `environment = production`. Agent `release` is the Fly machine version, not a commit: match it through `agent_runtime_started` and the deployment time.

| Check | Events and filters | Commit | Limit |
|---|---|---|---|
| Batch items | `queued_upload_item_started` and `queued_upload_item_ended` by `job_kind`, `ending`; join on `attempt_id` and compare counts | #1921 `293406487` | Items carry no id, so compare counts per tap |
| Waiting for the indexer | `offline_job_awaiting_index` by `job_kind` | #1921 `293406487` | Commitment and series creation only, with no `attempt_id`: it cannot be joined to a tap. An item's `sent` means its receipt came, not that it is indexed |
| Join and send | `garden_join_*` with `send_act_started` and `send_act_ended` where `act = garden_join`, on `attempt_id` | #1738 `2f7780b7a`, #1798 `746f077fe` | Read the outcome from the send act. `confirming` is not a failure |
| Controlled failure | `error_tracked` by the agreed `source`, `release`, `environment`, `error_fingerprint` | #2078 `6d89f85d5` | Production App still runs Sentry code, so proof without a Sentry ID there waits for the cut |
| Signing failure or stall | App: `agent_ceremony_failed`, `agent_ceremony_wait_stalled`. Agent: `upload_sign_ended` where `outcome = failed`, by `reason` | #1923 `478e05bd7`, #1738 `2f7780b7a`, #1922 `f187d5d29` | The Agent sends reporting links to beta, so read those pages under `staging` |
| Report stages and stuck count | `report_stage_changed` by `stage`, `failure_code`; `reports_stuck_counted` by `stuck_total`, once per `count_slot` | #1924 `9ce14aaef` | The stuck count carries no `schema_version`; do not filter on it |
| Card funding | `funding_intent_started` and `funding_intent_ended` where `payment_method = card`, on `attempt_id` | #1738 `2f7780b7a`, #1925 `803a0ce7c` | `funded_late` adds a second end: count the latest |

Share release, window and counts only. Keep attempt, person, session and replay IDs private, and hold back any group under five people.

**Still needs the release lead's approval**

- [ ] A person with PostHog access reads the aggregates above for each cohort.
- [ ] One controlled error on beta, then one on the production App after the cut, each with an agreed `source` label.
- [ ] A test account and garden for one join and one batch upload, which write to the live chain.
- [ ] One beta signing page left to fail, and one held past two minutes.
- [ ] Card funding: read existing attempts first. A real card payment needs its own approval.

## Production decision

Stop on identity mismatch, lost work, duplicate send, incorrect payment, unreachable sign-in, a failed smoke check or loss of actionable monitoring. The release lead halts promotion or restores the affected compatible deployment, protects pending work and verifies recovery with the triggering walk. Never erase queue data or blindly retry uncertain writes. Follow the separate [contract procedure](spec.md#contract-admission-and-recovery).

Use [the curated questions](../../../.claude/context/posthog-questions.md) by project. Compare `release.error-rate-delta` and `release.sync-success-rate-delta` over the 24 hours before and after the actual cut. Count the sync rate on job outcomes, not on failed tries: `offline_job_processed` is a success and `offline_job_permanently_failed` is a failure. The curated query also counts each `offline_job_failed` event, which fires on failed tries, so a retry that later succeeds would count as a failure. Report those retries separately, never as failures. Events carry no job ID, so two overlaps remain: a person's Retry can turn a permanently failed job into a success, and discarding a failed job also sends `offline_job_discarded`. Report the discard count beside the rate. A Retry sends no event, so its overlap cannot be counted. Report other discarded jobs as cancellations, jobs still queued at the end of the window as unresolved, and any sampling gaps. Check the 95% garden join objective with counts and window. Report the 30-day passkey cohort from `funnel.onboarding` separately from email and wallet walks. A queued save counts in that funnel. Verify delivery independently through the receipt, indexed record and steward view.

On day 11 record release, hold or recovery, remaining risk, responsible person and next review. Keep broader QA coverage, deferred upgrades and the [December 31 checkpoint](https://linear.app/green-goods/initiative/green-goods-product-health-413acd47fe42) visible without marking untested work complete.
