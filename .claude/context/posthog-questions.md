# PostHog Curated Questions

> Canonical curated-question library for PostHog reads across Green Goods skills and
> agents. Two lenses (product/quality, growth/BD), one privacy boundary, one shared answer
> per question. The retired posthog-questions skill moved here in the
> 2026-07 round-2 consolidation because it is a data dictionary, not a procedure. The library
> moved from `docs/routines/` to `.claude/context/` in November 2026, when the scheduled routine
> specs left this repository.

Single source of truth for every PostHog read an agent or interactive skill should need. Consumers reference questions **by name** (`errors.recent`, `funnel.onboarding`, etc.) — never paste raw HogQL into a prompt. When a question's underlying query needs to evolve, edit it here once and every consumer picks up the change.

## When to use this library

- Authoring or editing an agent workflow that needs PostHog data — pick a named question instead of writing HogQL.
- Authoring or editing a skill that pulls PostHog evidence (e.g. `debug`) — reference the same library so privacy boundaries match.
- Reviewing an agent workflow for compliance: every PostHog call should resolve to a name in this file.
- Designing a new metric — propose a new question entry here first, then wire its consumers.

Treat this file as the registry of allowed question names, privacy modes, output fields, and current invocation paths.

Default flow:

1. Pick the existing named question that answers the need.
2. Use the concrete invocation path documented below.
3. Keep public/shared outputs limited to fields marked public in the question schema.
4. Add a new question here before wiring a new PostHog read elsewhere.

## Question index

All 18 questions at a glance. Names are the stable identifiers consumers reference; each links to its full entry (HogQL, bind variables, output schema, consumers) below. ⚠️ = private-only default, 🚫 = blocked (do not run).

| Question | Lens | Privacy default | Answers |
|---|---|---|---|
| [`errors.payload-health`](#errorspayload-health) | product-quality | ⚠️ private-only | Whether either error event carries a type or message in one project's last 14 days |
| [`errors.recent`](#errorsrecent) | product-quality | public-safe (aggregates) | Recent errors grouped by message + URL with affected-session counts |
| [`errors.detail`](#errorsdetail) | product-quality | ⚠️ private-only | Full detail for one error hash incl. top stack frame + replay links |
| [`errors.recurring`](#errorsrecurring) | product-quality | public-safe | Distinct-session count per error hash over 30 days (bug-intake roll-up input) |
| [`errors.match-bug-report`](#errorsmatch-bug-report) | product-quality | ⚠️ private-only | Fuzzy match between a verbatim bug-report quote and recent errors/events |
| [`replay.user-sessions`](#replayuser-sessions) | product-quality | ⚠️ private-only | Recent sessions for a known reporter with replay links |
| [`release.error-rate-delta`](#releaseerror-rate-delta) | product-quality | public-safe | Error rate per 1k events, 24h before vs after a deploy |
| [`release.sync-success-rate-delta`](#releasesync-success-rate-delta) | product-quality | public-safe | Offline-job success rate before vs after a deploy |
| [`quality.top-failures`](#qualitytop-failures) | product-quality | public-safe | Top 10 errors ranked by affected-user count |
| [`funnel.onboarding`](#funnelonboarding) | growth-bd | public-safe | Passkey register → garden join → first work submission funnel |
| [`funnel.work-repeat`](#funnelwork-repeat) | growth-bd | public-safe | % of first-time submitters who submit a second work within 7 days |
| [`retention.curve`](#retentioncurve) | growth-bd | public-safe | D1/D7/D30 retention by weekly cohort |
| [`gardens.engagement-summary`](#gardensengagement-summary) | growth-bd | public-safe | Per-garden 7-day active members + work submitted |
| [`gardens.dormant`](#gardensdormant) | growth-bd | public-safe | Gardens with zero work in the last 7/14/30 days |
| [`gardens.operator-activity`](#gardensoperator-activity) | growth-bd | public counts / ⚠️ private operator identity | Work approvals per operator per week, as anonymous aggregates |
| [`actions.template-creation-rate`](#actionstemplate-creation-rate) | growth-bd | 🚫 blocked | Action-template creation rate (required event never fires — do not run) |
| [`failures.conversion-kill`](#failuresconversion-kill) | growth-bd | public-safe | Per-step failure rate for `*_failed` vs `*_success` event pairs |
| [`web.acquisition-summary`](#webacquisition-summary) | growth-bd | public-safe | Sessions by source/UTM medium for grant/BD reporting |

## Architecture (Option C, locked)

Each question has:

- **Name** — `lens.subject` identifier consumers reference (e.g. `funnel.onboarding`).
- **Lens** — `product-quality` (private-default) or `growth-bd` (public-safe-default).
- **Default privacy** — what crosses into a shared surface (Linear body, Discord summary, PR body, public doc) by default.
- **HogQL** — the canonical query string, and the source of truth when promoting to a PostHog Saved Insight. `scripts/agents/posthog-query.ts` does not run it: the script builds its own query and hashes errors with SHA-256, so its `error_hash` never matches one from this library.
- **Saved-Insight ID** — populated when a human has created a tunable Insight in the PostHog UI for this question. When present, the connector path prefers the Insight; the script path still uses HogQL.
- **Output schema** — exact field names + which fields are public-safe vs private-only.
- **Required emit-side events** — the events the question depends on. If any are absent in production, the question is `blocked` and consumers must skip it gracefully.
- **Used by** — list of skills and agent workflows that reference this question. Updated as new consumers wire in.

> **Promotion rule**: every question starts as HogQL-only. Promote to a Saved Insight only when a human actually wants to tune the underlying query in the PostHog UI. Don't pre-create Insights nobody is going to maintain.

## Calling pattern (for agents and skills)

**There is no `posthog.run_question(name, vars)` RPC and no `script ask <name>` subcommand.** The concrete invocation an agent actually uses:

- **Interactive Claude Code work and agents with the connector**: use the PostHog connector as the primary path. Switch to the right project (`POSTHOG_PROJECT_ID_APP`, `POSTHOG_PROJECT_ID_ADMIN`, or the Agent project, `262124`) and run the HogQL block from this file verbatim through connector `query-run`. A prompt should reference the question by name and point to this file as the source of the HogQL.
  ```
  Run question `funnel.onboarding` (window 30d) via the PostHog connector's
  query-run, using the HogQL block defined under that name in
  .claude/context/posthog-questions.md. Privacy mode: public.
  ```
- **Local/Codex/non-Claude fallback only**: product/quality questions that match a script command (`errors.recent` → `errors`, `errors.detail` → `error-detail`, `errors.recurring` → `recurring`, `errors.match-bug-report` → `match-bug-report`, `replay.user-sessions` → `user-sessions`) may use `scripts/agents/posthog-query.ts` when the connector is unavailable and the local environment explicitly provides `POSTHOG_PROJECT_API_KEY`, single-project `POSTHOG_PROJECT_ID`, and `POSTHOG_HOST`. The script's `error_hash` is a SHA-256 prefix, not this library's cityHash64, so a hash from one path cannot be looked up in the other.
  ```bash
  bun scripts/agents/posthog-query.ts errors --recent 24h --privacy public
  bun scripts/agents/posthog-query.ts error-detail <error-hash> --window 7d
  ```

Reviewing an agent workflow: any HogQL block must match a HogQL block in this file verbatim.

## Test traffic

Every App, Hub and Agent event says whether it came from one of our test accounts or gardens:
`is_test_account` and `is_test_garden` are `true`, `false` or `unknown` (PRD-1560). A question that
counts people or their work leaves test traffic out with
`AND coalesce(toString(properties.is_test_account), 'unknown') != 'true'`, and the same for
`is_test_garden` where it reads a garden. The canonical blocks below do not carry it yet: add it
to a question's block, with a version note, when that block is next revised, rather than to a run
of it. The flags stay `unknown` until the deployments list the
test accounts, gardens and campaigns (`TELEMETRY_TEST_ACCOUNTS`, `TELEMETRY_TEST_GARDENS`,
`TELEMETRY_TEST_CAMPAIGNS`), so check a window's `unknown` share before trusting a split.

## Privacy boundary

> ⚠️ **Hard boundary — non-negotiable.** Applies to every question below and every consumer (routine, skill, agent), on every shared surface (Linear body, Discord, PR, doc). A question's `public-safe` default never overrides this table. When unsure, treat a field as private.

The same boundary applies to every consumer. Never violate this even when a question's default privacy is `public-safe`.

| Field class | Allowed in shared surface (Linear body, Discord, PR, doc) | Private-only |
|---|---|---|
| Aggregate counts (sessions, users, events, conversions, %) | ✅ | |
| Aggregate timestamps (first/last seen, cohort week) | ✅ | |
| Error message (top line, redacted) | ✅ | |
| Normalized top stack frame (no query strings, no path params) | ✅ | |
| App surface (`client` / `admin`) | ✅ | |
| PostHog error hash | ✅ | |
| Garden address / name (when the surface is a per-garden routine that already discloses it) | ✅ | |
| Replay URL | | ✅ |
| Session ID | | ✅ |
| Distinct ID | | ✅ |
| Wallet / smart-account address | | ✅ |
| User name / email / handle | | ✅ |
| Reporter identifier (Discord username, Telegram handle) | | ✅ |
| Full stack frames with paths/query strings | | ✅ |
| IP, UA, geo | | ✅ |
| Any field not explicitly above | | ✅ (default to private when unsure) |

If a question's output would name a single user (one row per `distinct_id`), it is private-only by definition. Aggregations over ≥ 5 users are public-safe.

## Work events

What each event about uploading work means, so a question counts the ending it intends. A Submit
records `work_submission_started` and then one ending. The queue records `offline_job_*` events for
each try its processor runs, such as the send when the App opens or a passkey Submit's send. A
batched Upload all or Upload now sends its items in one call outside the processor: the tap is
recorded (`queued_upload_started`, `queued_upload_finished`), and so is each item it tried
(`queued_upload_item_*`); the processor's own events follow, such as `offline_job_processed` when the
queue settles an item that was sent. A
wallet Submit also sends outside the processor, and records `offline_job_processed` when its work
lands.

| Event | Fires when |
|---|---|
| `work_submission_started` | A Submit begins, after the Terms prompt is accepted. |
| `work_submission_success` | The Submit's work reached the chain. |
| `work_submission_offline` | The Submit only saved the work to the queue to send later. `reason`: `offline`, `connection-unconfirmed`, or `not-sent` (online, but the queue keeps it). |
| `work_submission_queued` | The Submit's send is on record but not confirmed yet (`status: awaiting-confirmation`). |
| `work_submission_failed` | The Submit failed. Before PRD-1561, `parsed_error_family: UserRejected` marked a cancel, a declined Terms prompt included. Before PRD-1508, a `parsed_error_family` of StoppedBeforeAdmission marked a Submit a step before admission stopped. |
| `work_submission_stopped` | A step before admission, such as a promise take-up that did not go, stopped the Submit: nothing was admitted or sent, and that step's own records say why (`reason: before_admission`). Neither a failure of the Submit nor a cancel (PRD-1508). |
| `work_submission_cancelled` | The person stopped the Submit: `reason` is `terms_declined`, `signature_declined`, or `flow_left` (they accepted the Terms, then moved to another draft or flow before admission; a change of account records nothing) (PRD-1561). Never a technical failure. |
| `offline_job_started` | The queue starts a try: a send, or the check of a send already on record (`confirming`). `explicit` when a person's tap asked for it. |
| `offline_job_skipped` | A started try ended with nothing sent and no answer, or a tap the queue could not act on. `reason` is a code such as `awaiting-confirmation`, `offline` or `wallet-reconnect-required`. |
| `offline_job_receipt_wait_limit` | A queued send went out but its receipt did not come within the queue's limit (`limit_ms`), so the job waits as still confirming. `job_kind`, `explicit` and `auth_mode` say what was sent and how. |
| `offline_job_processed` | A queued job reached the chain. |
| `offline_job_failed` | A try failed and will be retried; `offline_job_permanently_failed` when it will not be. |
| `offline_job_discarded` | A job left the queue unsent because it was thrown away. `reason` is `discarded` for the job a discard was called on (a person's tap, or the app rolling back an act that didn't go) or `with-another` for one that went with it; `attempts` and `parsed_error_family` say after what. Recorded from builds after 2026-11-21 (PRD-1478). |
| `offline_job_awaiting_index` | A queued send went out and reached the chain, and the indexer has not shown its record yet (PRD-1508). Before, it was `offline_job_skipped` with `reason: pending_materialization`, which reads as nothing sent. |
| `queued_upload_started`, `queued_upload_finished` | An Upload all or Upload now tap, and how it ended (`status`, `sent`, `flagged`). `scope` is `all`, `garden` (a garden's list) or `selected`; `item_count` is how many items in scope were ready to send, or for `selected` how many were picked. Both carry the tap's `attempt_id`; the start of the same account's tap on the same set of items again names the one before in `retry_of_attempt_id`. The ending is recorded only while the account that tapped is still signed in. |
| `queued_upload_item_started`, `queued_upload_item_ended` | Each item a batched tap tried, under the tap's `attempt_id`, before anything is signed, then its `ending`: `sent`, `flagged` (the chain would refuse it), `declined`, `failed`, `unconfirmed` (it went out and its receipt has not come) or `reverted`. Only `job_kind` names the item, each item gets one ending, and both are recorded only under the account that tapped (PRD-1508). An item the queue finds already done elsewhere is settled by the queue's own events, so a tap's `sent` can exceed its items' `sent` endings. An embedded wallet's tap sends one item at a time through the queue, which records `offline_job_*` without the tap's id. |

Every Submit event, the wallet request events included, carries `attempt_id`, one per press, and
`garden_address`, the garden the press was for; `work_submission_started` also carries
`retry_of_attempt_id` when the same account pressed Submit for the same garden and action earlier
in the journey (PRD-1601). An ending keeps the action and garden its press was for, and is recorded
only while the account that pressed is still the one signed in (PRD-1508). Builds made before
December 2026 carry no attempt id, and those from September to November 2026 no garden either.

Builds made after 2026-11-15 record `work_submission_offline`, `work_submission_queued`,
`offline_job_started`, `offline_job_skipped` and the `queued_upload_*` events. Before that, a
Submit that only saved the work recorded `work_submission_success` with `was_offline: true`. A
question that counts submitted work therefore reads both `work_submission_success` and
`work_submission_offline`: each Submit records only one of them, so the two never count one
Submit twice. A work saved to the queue and sent later also records `offline_job_processed`
(`job_kind: work`) when it lands.

## Send act events

Every other act that signs or sends records `send_act_started` when it starts and one
`send_act_ended` when it ends (PRD-1553). That covers joins, claims, vault, cookie jar and token
sends, garden creation and settings, and the Hub's pool, season and conviction acts. Work submissions,
approvals and member changes keep their own events above. An act the job queue holds, such as a
commitment claim, proof or creation sent from the App, records the queue's `offline_job_*` events
instead. Since PRD-1571 the rest record them too: hypercert listings (`hypercert_listing`),
marketplace approvals (`marketplace_approval`), Karma syncs (`karma_sync`), garden-creator allowlist
changes (`garden_creator_allowlist`), gardener profile updates (`gardener_profile`), profile photos
(`profile_avatar`), pilot account enrollment (`pilot_enrollment`), action registration
(`action_register`, beside `admin_action_create_*`) and single-field action edits (`action_edit`).
Events from before that change have none of these. Read App acts in the App project
(163591) and Hub acts in the Hub project (262122).

| Property | Meaning |
|---|---|
| `act` | Which act, such as `garden_join`, `vault_deposit`, `garden_create`, `pool_lifecycle` or `pool_setup`. The full list is `SendActName` in `packages/shared/src/modules/app/sendActAnalytics.ts`. |
| `operation` | Which of the act's operations ran, a fixed name from code: a contract function such as `pausePool`, or the writes of a setup run such as `seedCycle,openCycle`. |
| `auth_mode`, `chain_id` | The sign-in kind and the chain. |
| `attempt_id`, `schema_version` | One id per press, shared by the act's start and its ending, so a question joins them without matching on time. An explicit retry is a new press with a new id. `schema_version` is `1` (PRD-1561). |
| `outcome` (ended only) | `confirmed` landed. `confirming` went out and may still land: a receipt wait past its limit, a send on record without a receipt, a Safe proposal, a wallet answer the person stopped waiting for, or a wallet join, which returns once it is broadcast. `queued` was kept on this device. `cancelled` was declined in the wallet. `failed` is anything else. `partial` is an act of several copies whose copies ended differently. |
| `copies_<outcome>` (ended only) | For an act of several copies, how many copies ended each way. |
| `parsed_error_family`, `duration_ms` (ended only) | The parsed error family of an act that did not land, never its message, and how long the act took. |

The events carry no address, hash, amount, or text a person typed. A question that counts failed
sends reads `outcome = 'failed'` only: a `confirming` send may still land. Three `failed` endings
are not failed sends, so leave them out of a failure count: a join refused because the person is
already a member (`AlreadyGardener`, which also records `garden_join_already_member`; the root
garden's automatic join records only the act), an act refused because an earlier send of the same
thing still holds it (`HeldByAnotherSend`; the
earlier send keeps its own record), and a batched save the wallet cannot batch (`NotBatchable`;
its changes then go out one write at a time, each recorded as its own act). Only builds that
carry PRD-1553 record these events.

## Agent attempt events

The Agent records card funding and upload signing as attempts (PRD-1561), and each chat report's
stages (PRD-1508). Read them in the Agent
project (262124). Each carries `schema_version: 1` and the Agent's segmentation fields, and no
address, amount or email.

| Event | Meaning |
|---|---|
| `funding_intent_started` | A funding intent was created: a card checkout, or a Card Endow proof the visitor's own wallet already settled. `attempt_id` is the intent's id, so an automatic retry with the same client request id shares it, and a new press gets a new one. |
| `funding_intent_ended` | The intent's status first settled. `outcome` is `confirmed` (`funded` or `funded_late`), `failed` (`failed` or `refunded`) or `cancelled` (`expired`: an abandoned checkout, never a technical failure). `funding_status` and `failure_code` give the detail. A provider that funds an intent after it expired records a second ending with `funding_status: funded_late`; count the latest ending per `attempt_id`. |
| `report_stage_changed` | A chat report's publication (`report_kind: work`) or decision (`review`) entered a stage: `preparing`, `prepared`, `preparation_failed`, `sending`, `reconciling`, `published`, `failed` or `cancelled` (PRD-1508). Recorded once its write commits. `operation_id` is a keyed id for the report, so its stages join, and it cannot be joined to the work's public metadata, where the Agent's own operation id is published; `previous_stage` is the stage it left, or null when it was created or a newer revision superseded it; `failure_code` says why it failed or was cancelled. A write that keeps the stage records nothing. Nothing names the reporter, the chat or what was reported. |
| `reports_stuck_counted` | Every 15 minutes, the number of reports sitting longer than 30 minutes in a stage they should pass on their own (`created`, `preparing`, `sending`, `reconciling`, and `prepared` when the Agent signs it): `stuck_total`, `stuck_after_ms`, `count_slot` (the 15-minute slot, so a count a restart repeated can be dropped), and `stuck_<kind>_<stage>` for each group with any. An owner's prepared report waits on their signature, a Safe proposal in `reconciling` waits on its co-signers, and a report whose draft or review was cancelled or expired is abandoned; none of them counts. A count of zero is recorded too. The clock is the report's last write, so a report rewritten in the same stage, such as a reconciliation retrying, counts only after 30 minutes without a write. |
| `upload_sign_ended` | One upload signing request's outcome: `confirmed` with a signed URL, or `failed` with `reason` `invalid_request` or `provider_unavailable`. A request from an origin we don't serve, or one past its rate limit, records nothing, so a flood cannot inflate the records. `category` and `mime_type` say what was to be uploaded. `attempt_id` is the App's Submit attempt the upload belongs to, from App builds made in December 2026 on (PRD-1601): a work's photos, audio and metadata uploaded during the Submit, or later by the queue's preparation or its automatic retries, all name the Submit's press, or the later press that sent the held work again. Other uploads, and older builds, send none. |

Both funding events carry `payment_method`, `funding_intent` (`donate` or `endow`),
`destination_type`, `source_route` and `chain_id`. A Card Endow funding keys its garden by the
campaign's slug, not an address, so its `is_test_garden` is placed against the Agent's
`TELEMETRY_TEST_CAMPAIGNS` slugs instead (PRD-1601); a funding named by a garden address is placed
against the test gardens as before. Unset, both say `unknown`.

## Signing page events

The App's signing pages, where a person links an account, publishes or reviews a report, grants
or revokes the Agent's permissions, or recovers a link, record what went wrong there (PRD-1508).
Read them in the App project. They name the page, its stage, the purpose and a failure code, and
never the request, its link, the account or what is signed.

| Event | Meaning |
|---|---|
| `agent_ceremony_failed` | The page showed a failure, recorded once when it appears, with the `stage` it was in when it failed. `page` is `reporting`, `recovery` or `permissions`; `failure` is the page's code, such as `expired` (the link no longer works), `declined`, `wrong_account`, `not_yours`, `offline`, `outcome_unknown`, `wrong_code` or `unknown`, or for a report or decision that did not go, `not_sent` or `failed`, recorded when the page saw it go wrong, never when it opens or reloads on an old one. On the reporting page an `unknown` failure also records `error_tracked` with the error. A failure repeated without being cleared, such as a second wrong recovery code, is recorded once. |
| `agent_ceremony_wait_stalled` | A wait on the system, not on the person, lasted past two minutes in one stage while the page was in view: a sent report or grant whose result has not come, a recovery being applied, or permissions being read. Recorded once per stage, with `waited_ms`, the time since the wait began; time with the page hidden pauses the two minutes but counts in `waited_ms`. A pairing that waits for the person's code in the chat, a Safe proposal waiting on its other signers, a wallet prompt, and a sent revoke waiting for the person to check again are not stalls. |

Both are recorded with a throwaway identity, so a person signed in on the same browser is not named.

## Event contract

The Observability Implementation Plan names a lifecycle for each workflow: `<workflow>_started`,
`_succeeded`, `_failed` and `_canceled`, one ending per attempt, carrying `attempt_id` and
`schema_version`. Green Goods keeps its current event names, so no saved question or dashboard
breaks (PRD-1561). This table is the mapping a question uses to read the plan's names.

| Plan lifecycle | Current events | `attempt_id` today |
|---|---|---|
| `sign_in_*` | `sign_in_started` at a passkey or wallet press (the wallet button, or a wallet picked in a chooser that also offers an email code), then one ending: `sign_in_succeeded` when a session of the same method begins (never just a wallet connecting), `sign_in_failed`, or `sign_in_cancelled` (a declined wallet or passkey, or a chooser closed). A press that creates an account is one sign-in with `is_new_account: true`. A wallet's failures inside its chooser are not endings: the press ends when the chooser closes unconnected, with `reason` the current choice's failure (`cancelled` when the person closed it mid-choice), and a wallet session within five minutes after that records a late `sign_in_succeeded` with `late: true`, so read the latest ending per attempt. A press still waiting when the person moves on ends as `sign_in_cancelled` with `reason` `pressed_again` (a new press began) or `another_way` (a session of another method, such as an email code, began). A session restored without a press records none, and a session or a sign-out leaves no press to name as retried. They go under the device's anonymous id, which the session's identify joins to the person. The older `auth_passkey_*`, `auth_wallet_connect_*` and `auth_login_success` events continue; an email (Openfort) sign-in records none yet. | Yes: `attempt_id` per press, `retry_of_attempt_id` on the start of a press after one that did not get in, `schema_version: 1` (from builds made in December 2026) |
| `work_submission_*` | `work_submission_started`; endings `work_submission_success` (succeeded), `work_submission_queued` (still confirming), `work_submission_offline` (kept to send later), `work_submission_failed`, `work_submission_cancelled`, `work_submission_stopped` (a step before admission stopped it; neither failed nor cancelled). | Yes: `attempt_id` per press; the start of the same account's press again for the same garden and action in the journey names the press before in `retry_of_attempt_id`. `work_submission_journey_id` still groups a flow's presses |
| `work_review_*` | `work_approval_started`; endings `work_approval_success`, `work_rejection_success`, `work_approval_failed`; `work_approval_lifecycle` for the stages. | Yes for a single decision: `attempt_id` per press, kept by a wallet decision resumed after a reload; the same account's second press on the same work names the press before in `retry_of_attempt_id`. Not yet on batch review or on the queue's own job events |
| `garden_join_*` | `garden_join_started`; endings `garden_join_success`, `garden_join_failed`, `garden_join_cancelled`, `garden_join_already_member`. Three cases need the send act: a join that may still land has no `garden_join_*` ending, only `send_act_ended` with `confirming`; a wallet or embedded join records `garden_join_success` once it is broadcast while its send act ends `confirming`, so that success does not yet mean the join landed; and the root garden's automatic join records only the send act (`operation: root_garden`). | Yes: every join event carries the `attempt_id` of the `garden_join` send act, so read the join's outcome from that act. An already-member press ends that act `failed` with `AlreadyGardener`; its `garden_join_already_member` takes precedence, and it is not a failed join |
| `media_upload_*` | `media_upload_started`, `_complete`, `_failed`, `_cancelled` (choosing and preparing photos on the device); `upload_success` and `error_tracked` with category `storage` for the transfer to IPFS. | None yet |
| Upload all and Upload now | `queued_upload_started`, `queued_upload_finished`, and `queued_upload_item_started`, `queued_upload_item_ended` for each item a batched tap tried. | Yes: each tap is one attempt, and the items of a batched tap carry its `attempt_id` (an embedded wallet's do not) |
| `upload_signing_*` | `upload_sign_ended` (Agent). | Yes for a work's uploads: the Submit's `attempt_id`, which the queued job keeps, so it joins `work_submission_*` |
| `card_funding_*` | `funding_intent_started`, `funding_intent_ended` (Agent). | Yes: the intent's id |
| Any other act that signs or sends | `send_act_started`, `send_act_ended`. | Yes |

Rules every new lifecycle event follows:

- **One id per press.** The flow mints `attempt_id` where the person starts the act and hands the
  same id to every event of that attempt, its send act included. An automatic retry keeps the id;
  a press after an ending is a new attempt with a new id.
- **One ending per attempt.** `confirming` (or `queued`) is not an ending a question may count as
  failed: the send may still land. A cancellation is never a technical failure.
- **`schema_version`** is `1` on the send act and Agent attempt events. Raise it when a property
  changes meaning, and say here what changed, so a question can tell old records from new.
- **`sentry_event_id`** rides on `error_tracked` when the browser's Sentry reporter filed a report
  for the same handled error, including a crash report sent later from the device. Sentry keeps no
  offline queue in the browser, so a crash captured offline can carry an id Sentry never received.
  Errors Sentry's own handlers file (unhandled ones) do not carry it yet.

**Events from before PostHog connects.** The App and the Hub connect PostHog once the page has
loaded and gone idle. Since PRD-1508, what is tracked before then (events, the sign-in identity and
the build's registered properties) is held in memory, in order, and handed over when it connects;
each event keeps the time it happened, the page it happened on and, where the browser can make
one, an id, so its `timestamp` and `$current_url` are not the delivery's. They are delivered past
posthog-js's own burst limit, which would drop part of a backlog silently; PostHog's server limits
still apply. Before
this, those calls were dropped: about three in four first-screen events over the 30 days to
2026-11-15, and the identity of a session restored before PostHog connected. A page holds at most
200 events; past that it sends one `telemetry_events_dropped` with `dropped_count` and `held_limit`
when PostHog connects. A page closed before PostHog connects still loses what it held, except a
crash report, which the device keeps.

Still to come, tracked on the follow-up to PRD-1561: attempt ids on the queue's own job events;
funding events by garden address; and `sentry_event_id` on unhandled errors.

---

## Product/quality lens

Private-default. These questions support QA triage, error investigation and release health.

**Error events.** The error-matching questions and `quality.top-failures` read two events: `$exception`, which PostHog's exception autocapture sends for unhandled errors, and `error_tracked`, which `trackError` in `packages/shared/src/modules/app/error-categories.ts` sends for every error the apps report, handled or not. An unhandled error or a crash report sends both. Each question takes the message and type from the `$exception_*` fields and falls back to `error_message` and `error_type`. It then normalizes the message the same way for both events: it drops the `TypeError: `-style prefix and the `Non-Error promise rejection captured with value: ` wording that PostHog adds to unhandled rejections, and masks 0x addresses as `[REDACTED_WALLET]`, as `trackError` does. So an error sent both ways lands in one group, and its session and user counts stay distinct; on App that held for 94 of 95 unhandled errors sent both ways over the 90 days to 2026-10-19. Each question also leaves out user cancellations, because a declined wallet or passkey prompt is not a defect: an event drops out when its `contract_error_name` is `UserRejected` or its message holds one of the phrases in `CANCELLED_PATTERNS` (`packages/shared/src/utils/errors/tx-error-classifier.ts`; `failures.conversion-kill` mirrors the same list, so keep all three in sync). A passkey `NotAllowedError` stays in, as it does there, because it can mean a timeout as well as a dismissal. `current_url` is private in every question, because it can carry query strings, including text people typed: share the app surface (`client` or `admin`, read from its host) instead. Share a message only in redacted form, per the privacy boundary, since an `$exception` message can still carry an email, token or URL query that `trackError` would have removed. Before v1.1.0 (2026-10-19) these questions read only `$exception` and missed every handled error: on App that was 94 of 104 error groups over the previous 30 days, and on Admin all of them. Questions that count events rather than distinct sessions or users, such as `release.error-rate-delta` and the `errors_observed` count in `replay.user-sessions`, still read only `$exception`, because counting both events there would count one error twice.

**Failed outside reads.** Since PRD-594, a read that failed because an outside service did (the
public EAS index, the hosted indexer, the Gardens subgraph or the Hypercerts API timed out, could
not be reached, or answered with a 5xx, 408, 429 or an overload error) is no longer an
`error_tracked` event. The App and the Hub send `dependency_failed` at warning level instead, at
most once per tab and endpoint every half hour, and only for a failure on a steady connection.
PostHog and Sentry keep that limit apart, since either can start first: a failure Sentry was not
yet running to take still reaches it later. A request that failed before it was sent, such as one
whose variables cannot be written as JSON, is not a dependency failure. A
query the service rejected, such as a field its schema lacks, is our bug and stays an
`error_tracked` event with category `graphql`. The properties are `dependency` (`eas`, `indexer`,
`gardens-subgraph` or `hypercerts`), `endpoint` (the host only, since a path can carry an API key),
`operation_name`, `is_timeout`, `timeout_ms`, `error_type`, `error_message` (its first 200
characters, redacted) and `error_fingerprint` (`dependency::<dependency>::<endpoint>`). So the
error questions above stop counting outside outages: before the change these reads were 1,024 of
2,413 `error_tracked` events on App over the 90 days to 2026-11-14. Count the sessions an outage
reached with a distinct count of `$session_id` on `dependency_failed`, not its events. The query
functions behind the reads that time out most (gardens, gardeners, works, assessments and garden
hypercerts) stop a read whose page closed, and a stopped read sends nothing.

**Error hash.** Each matching question hashes an error as `cityHash64(concat(toString(message), '\n', toString(url)))`, where `message` is the normalized message above, so an error sent both ways gets one hash. `message` comes first in each `SELECT` because the hash reads it, and HogQL resolves an alias only after it is defined. The newline keeps the two fields apart, since a URL never contains one: without it, message `ab` on URL `c` and message `a` on URL `bc` would share a hash. HogQL's `concat` reads a missing message or URL as an empty string, so every error gets a hash. This form dates from v1.1.0 (2026-10-19) and replaced the two-argument `cityHash64(a, b)`, which HogQL now rejects. Every hash value changed with it, so a hash recorded before it, such as a QA Sheet `PostHog Hash` cell or an older Linear body, will not match the new hash for the same error. Match such a record by its Linear URL or title instead, as `/qa-triage` and sync-triage-pulse already do when no hash matches. bug-intake keys a recurring parent on a `pattern:posthog-{error-hash-prefix}` label, and Linear had no such label when the hash changed, so no parent needed relabeling.

### `errors.payload-health`

- **Lens**: product-quality
- **Default privacy**: private-only. Keep the counts in the QA working context and share only the per-surface health flag.
- **What it answers**: whether the selected project produced any usable error type or message in the last 14 days. Use the same field precedence and cancellation filter as the matching questions. A fallback field is selected when its primary field is null. A blank selected field provides no usable payload.
- **HogQL**:
  ```sql
  SELECT
    count() AS sampled_events,
    countIf(
      trim(coalesce(properties.$exception_type, properties.error_type, '')) != ''
      OR trim(coalesce(properties.$exception_message, properties.error_message, '')) != ''
    ) AS events_with_payload
  FROM events
  WHERE event IN ('$exception', 'error_tracked') AND timestamp > now() - INTERVAL 14 DAY
    AND NOT (coalesce(properties.contract_error_name, '') = 'UserRejected' OR match(lower(coalesce(properties.$exception_message, properties.error_message, '')), 'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'))
  ```
- **Bind variables**: none. Switch to the project being checked before running it.
- **Output schema**: `sampled_events` and `events_with_payload` are private counts. A positive sample with zero usable rows signals degraded telemetry. A zero sample means no recent error events remained after filtering out cancellations.
- **Required emit-side events**: `$exception` (PostHog exception autocapture) or `error_tracked` (`trackError`).
- **Used by**: `/qa-triage` call mode.

### `errors.recent`

- **Lens**: product-quality
- **Default privacy**: public-safe (aggregate counts only)
- **What it answers**: recent errors grouped by message + URL with affected-session counts.
- **v1.1.0 (2026-10-19): handled errors count.** Reads `error_tracked` as well as `$exception`, leaves out user cancellations, and the hash keeps message and URL apart; see Error events and Error hash above.
- **HogQL**:
  ```sql
  SELECT
    replaceRegexpAll(replaceRegexpOne(coalesce(properties.$exception_message, properties.error_message), '^([A-Za-z]*Error: |Non-Error promise rejection captured with value: )', ''), '0x[a-fA-F0-9]{40}', '[REDACTED_WALLET]') AS message,
    cityHash64(concat(toString(message), '\n', toString(properties.$current_url))) AS error_hash,
    coalesce(properties.$exception_type, properties.error_type) AS exception_type,
    properties.$current_url AS current_url,
    count(DISTINCT $session_id) AS affected_sessions,
    count(DISTINCT distinct_id) AS affected_users,
    min(timestamp) AS first_seen,
    max(timestamp) AS last_seen
  FROM events
  WHERE event IN ('$exception', 'error_tracked') AND timestamp > now() - interval {window:String}
    AND NOT (coalesce(properties.contract_error_name, '') = 'UserRejected' OR match(lower(coalesce(properties.$exception_message, properties.error_message, '')), 'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'))
  GROUP BY error_hash, exception_type, message, current_url
  ORDER BY affected_sessions DESC
  LIMIT 50
  ```
- **Bind variables**: `{ window: "24h" | "7d" | "30d" }` (default `24h`)
- **Output schema**:
  - `error_hash`, `exception_type`, `message` — public
  - `current_url` — private; share the app surface instead (see Error events above)
  - `affected_sessions`, `affected_users` — public
  - `first_seen`, `last_seen` — public
- **Required emit-side events**: `$exception` (PostHog exception autocapture) or `error_tracked` (`trackError`)
- **Used by**: `bug-intake` (Phase 1 enrichment), `/debug`

### `errors.detail`

- **Lens**: product-quality
- **Default privacy**: private-only (returns replay URLs and per-session rows)
- **What it answers**: full detail for one error hash including a sample of the top stack frame plus per-session replay links.
- **v1.1.0 (2026-10-19): handled errors count.** Reads `error_tracked` as well as `$exception`, leaves out user cancellations, and the hash keeps message and URL apart; see Error events and Error hash above. `sample_stack` now reads the top frame of `error_stack`, because `$exception_stack_trace_raw` was never recorded, and the hash filter moved to `HAVING`, since HogQL cannot read a `SELECT` alias in `WHERE`.
- **HogQL**:
  ```sql
  SELECT
    replaceRegexpAll(replaceRegexpOne(coalesce(properties.$exception_message, properties.error_message), '^([A-Za-z]*Error: |Non-Error promise rejection captured with value: )', ''), '0x[a-fA-F0-9]{40}', '[REDACTED_WALLET]') AS message,
    cityHash64(concat(toString(message), '\n', toString(properties.$current_url))) AS error_hash,
    coalesce(properties.$exception_type, properties.error_type) AS exception_type,
    properties.$current_url AS current_url,
    count(DISTINCT $session_id) AS affected_sessions,
    count(DISTINCT distinct_id) AS affected_users,
    min(timestamp) AS first_seen,
    max(timestamp) AS last_seen,
    any(nullIf(trim(arrayFirst(frame -> match(frame, '^ *at |@'), splitByChar('\n', coalesce(properties.error_stack, '')))), '')) AS sample_stack,
    arrayDistinct(groupArray(($session_id, distinct_id))) AS sessions
  FROM events
  WHERE event IN ('$exception', 'error_tracked')
    AND timestamp > now() - interval {window:String}
    AND NOT (coalesce(properties.contract_error_name, '') = 'UserRejected' OR match(lower(coalesce(properties.$exception_message, properties.error_message, '')), 'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'))
  GROUP BY message, error_hash, exception_type, current_url
  HAVING error_hash = {error_hash:UInt64}
  ```
- **Bind variables**: `{ window: "7d", error_hash: 12345 }`
- **Output schema**:
  - `error_hash`, `exception_type`, `message`, `affected_sessions`, `affected_users`, `first_seen`, `last_seen` — public
  - `current_url` — private; share the app surface instead (see Error events above)
  - `sample_stack` (top frame only) — public. It is the first frame of `error_stack`, which `trackError` has already redacted, and null when only `$exception` saw the error, since PostHog keeps those frames in `$exception_list`.
  - `sessions[].session_id`, `sessions[].distinct_id`, `sessions[].replay_url` — private
- **Required emit-side events**: `$exception` or `error_tracked`, `$session_id` autoassigned
- **Used by**: `bug-intake` (Phase 1 enrichment), `/debug`

### `errors.recurring`

- **Lens**: product-quality
- **Default privacy**: public-safe
- **What it answers**: distinct-session count per error hash over a 30-day window — the input to bug-intake's recurring-pattern roll-up (≥50 sessions threshold).
- **v1.1.0 (2026-10-19): handled errors count.** Reads `error_tracked` as well as `$exception`, leaves out user cancellations, and the hash keeps message and URL apart; see Error events and Error hash above. No error reached the 50-session threshold either way on 2026-10-19: the largest App group had 36 sessions.
- **HogQL**:
  ```sql
  SELECT
    replaceRegexpAll(replaceRegexpOne(coalesce(properties.$exception_message, properties.error_message), '^([A-Za-z]*Error: |Non-Error promise rejection captured with value: )', ''), '0x[a-fA-F0-9]{40}', '[REDACTED_WALLET]') AS message,
    cityHash64(concat(toString(message), '\n', toString(properties.$current_url))) AS error_hash,
    count(DISTINCT $session_id) AS sessions_30d,
    count(DISTINCT distinct_id) AS users_30d,
    min(timestamp) AS first_seen,
    max(timestamp) AS last_seen
  FROM events
  WHERE event IN ('$exception', 'error_tracked') AND timestamp > toDateTime({since:String})
    AND NOT (coalesce(properties.contract_error_name, '') = 'UserRejected' OR match(lower(coalesce(properties.$exception_message, properties.error_message, '')), 'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'))
  GROUP BY error_hash, message
  HAVING sessions_30d >= {threshold:UInt32}
  ORDER BY sessions_30d DESC
  ```
- **Bind variables**: `{ since: "2026-04-07", threshold: 50 }`
- **Output schema**: all fields public.
- **Required emit-side events**: `$exception` or `error_tracked`
- **Used by**: `bug-intake` (Phase 4 recurring-pattern roll-up)

### `errors.match-bug-report`

- **Lens**: product-quality
- **Default privacy**: private-only (matches may include single-user evidence)
- **What it answers**: free-text fuzzy match between a verbatim bug-report quote and recent error messages or event names.
- **v1.1.0 (2026-10-19): handled errors count.** Reads `error_tracked` as well as `$exception`, leaves out user cancellations, and the hash keeps message and URL apart; see Error events and Error hash above.
- **HogQL**:
  ```sql
  SELECT
    replaceRegexpAll(replaceRegexpOne(coalesce(properties.$exception_message, properties.error_message), '^([A-Za-z]*Error: |Non-Error promise rejection captured with value: )', ''), '0x[a-fA-F0-9]{40}', '[REDACTED_WALLET]') AS message,
    cityHash64(concat(toString(message), '\n', toString(properties.$current_url))) AS error_hash,
    properties.$current_url AS current_url,
    count(DISTINCT $session_id) AS affected_sessions,
    max(timestamp) AS last_seen,
    positionUTF8(lower(message), lower({snippet:String})) AS confidence_signal
  FROM events
  WHERE event IN ('$exception', 'error_tracked')
    AND timestamp > now() - interval 14 day
    AND NOT (coalesce(properties.contract_error_name, '') = 'UserRejected' OR match(lower(coalesce(properties.$exception_message, properties.error_message, '')), 'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'))
  GROUP BY error_hash, message, current_url
  HAVING confidence_signal > 0
  ORDER BY affected_sessions DESC
  LIMIT 20
  ```
- **Bind variables**: `{ snippet: "stack frame text" }`
- **Output schema**:
  - `error_hash`, `message`, `affected_sessions`, `last_seen`, `confidence_signal` — public
  - `current_url` — private; share the app surface instead (see Error events above)
- **Required emit-side events**: `$exception` or `error_tracked`
- **Used by**: `bug-intake` (Drive Phase 3 fuzzy match), `/debug`

### `replay.user-sessions`

- **Lens**: product-quality
- **Default privacy**: private-only (every field re-identifies a user)
- **What it answers**: recent sessions for a known reporter (distinct ID or wallet) with replay links.
- **HogQL**:
  ```sql
  SELECT
    $session_id AS session_id,
    distinct_id,
    min(timestamp) AS session_start,
    max(timestamp) AS session_end,
    countIf(event = '$exception') AS errors_observed,
    concat('{posthog_host}/replay/', toString($session_id)) AS replay_url
  FROM events
  WHERE timestamp > now() - interval {window:String}
    AND (distinct_id = {user:String} OR properties.wallet_address = {user:String})
  GROUP BY session_id, distinct_id
  ORDER BY session_start DESC
  LIMIT 25
  ```
- **Bind variables**: `{ window: "7d", user: "<distinct-id-or-wallet>" }`
- **Output schema**: every field private. Never copy any of these into a shared surface.
- **Required emit-side events**: any tracked event with `distinct_id`. `wallet_address` person property is set on identify.
- **Used by**: `bug-intake` (Phase 1/2 reporter lookup, when consented), `/debug`

### `release.error-rate-delta`

- **Lens**: product-quality
- **Default privacy**: public-safe
- **What it answers**: error rate per 1k events for a 24h window before vs after a given deploy timestamp.
- **HogQL**:
  ```sql
  WITH
    {deploy_at:String} AS deploy_at,
    toDateTime(deploy_at) - interval 24 hour AS before_start,
    toDateTime(deploy_at) AS deploy_dt,
    toDateTime(deploy_at) + interval 24 hour AS after_end
  SELECT
    sumIf(1, event = '$exception' AND timestamp >= before_start AND timestamp < deploy_dt) AS errors_before,
    sumIf(1, timestamp >= before_start AND timestamp < deploy_dt) AS events_before,
    sumIf(1, event = '$exception' AND timestamp >= deploy_dt AND timestamp < after_end) AS errors_after,
    sumIf(1, timestamp >= deploy_dt AND timestamp < after_end) AS events_after,
    if(events_before > 0, errors_before * 1000.0 / events_before, 0) AS rate_per_1k_before,
    if(events_after > 0, errors_after * 1000.0 / events_after, 0) AS rate_per_1k_after,
    rate_per_1k_after - rate_per_1k_before AS delta_per_1k
  FROM events
  WHERE timestamp >= before_start AND timestamp < after_end
  ```
- **Bind variables**: `{ deploy_at: "2026-05-07T12:00:00Z" }`
- **Output schema**: every field public.
- **Required emit-side events**: `$exception` plus any tracked event for the volume denominator.
- **Used by**: deferred to follow-up `release-health` plan; documented here so the question is ready when needed.

### `release.sync-success-rate-delta`

- **Lens**: product-quality
- **Default privacy**: public-safe
- **What it answers**: offline-job success rate before vs after a deploy. Companion to `release.error-rate-delta` for the offline-first pipeline.
- **HogQL**:
  ```sql
  WITH
    {deploy_at:String} AS deploy_at,
    toDateTime(deploy_at) - interval 24 hour AS before_start,
    toDateTime(deploy_at) AS deploy_dt,
    toDateTime(deploy_at) + interval 24 hour AS after_end
  SELECT
    countIf(event = 'offline_job_processed' AND timestamp >= before_start AND timestamp < deploy_dt) AS processed_before,
    countIf(event IN ('offline_job_failed','offline_job_permanently_failed') AND timestamp >= before_start AND timestamp < deploy_dt) AS failed_before,
    countIf(event = 'offline_job_processed' AND timestamp >= deploy_dt AND timestamp < after_end) AS processed_after,
    countIf(event IN ('offline_job_failed','offline_job_permanently_failed') AND timestamp >= deploy_dt AND timestamp < after_end) AS failed_after,
    if(processed_before + failed_before > 0, processed_before * 100.0 / (processed_before + failed_before), 0) AS success_pct_before,
    if(processed_after + failed_after > 0, processed_after * 100.0 / (processed_after + failed_after), 0) AS success_pct_after,
    success_pct_after - success_pct_before AS delta_pct
  FROM events
  WHERE timestamp >= before_start AND timestamp < after_end
  ```
- **Bind variables**: `{ deploy_at: "2026-05-07T12:00:00Z" }`
- **Output schema**: every field public.
- **Required emit-side events**: `offline_job_processed`, `offline_job_failed`, `offline_job_permanently_failed` (all present today, `packages/shared/src/modules/job-queue/job-analytics.ts`).
- **Used by**: deferred to follow-up `release-health` plan.

### `quality.top-failures`

- **Lens**: product-quality
- **Default privacy**: public-safe
- **What it answers**: the top 10 errors in a window, ranked by affected-user count rather than session count (better signal for prioritization).
- **v1.1.0 (2026-10-19): handled errors count.** Reads `error_tracked` as well as `$exception`, leaves out user cancellations, and the hash keeps message and URL apart; see Error events and Error hash above.
- **HogQL**:
  ```sql
  SELECT
    replaceRegexpAll(replaceRegexpOne(coalesce(properties.$exception_message, properties.error_message), '^([A-Za-z]*Error: |Non-Error promise rejection captured with value: )', ''), '0x[a-fA-F0-9]{40}', '[REDACTED_WALLET]') AS message,
    cityHash64(concat(toString(message), '\n', toString(properties.$current_url))) AS error_hash,
    coalesce(properties.$exception_type, properties.error_type) AS exception_type,
    properties.$current_url AS current_url,
    count(DISTINCT distinct_id) AS affected_users,
    count(DISTINCT $session_id) AS affected_sessions,
    min(timestamp) AS first_seen,
    max(timestamp) AS last_seen
  FROM events
  WHERE event IN ('$exception', 'error_tracked') AND timestamp > now() - interval {window:String}
    AND NOT (coalesce(properties.contract_error_name, '') = 'UserRejected' OR match(lower(coalesce(properties.$exception_message, properties.error_message, '')), 'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'))
  GROUP BY error_hash, exception_type, message, current_url
  ORDER BY affected_users DESC
  LIMIT 10
  ```
- **Bind variables**: `{ window: "7d" }`
- **Output schema**: every field public except `current_url`, which is private; share the app surface instead (see Error events above).
- **Required emit-side events**: `$exception` or `error_tracked`
- **Used by**: deferred (`health-watch` or a future release-health digest).

---

## Growth/BD lens

Public-safe-default. Aggregates only — never names a single user.

### `funnel.onboarding`

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: passkey register → garden join → first work submission funnel over a window.
- **v1.1.0 (2026-11-15): work saved for later counts.** A Submit that only saves the work to the queue now records `work_submission_offline` instead of `work_submission_success` with `was_offline: true`, so the first-work step reads both events and measures what it did before. See Work events above.
- **Identity stitching note**: PostHog assigns an anonymous UUID `distinct_id` on first page-load and switches it to the wallet/passkey-credential `distinct_id` after `posthog.identify()` in the auth flow. **Joins must be by `person_id`** (which stitches anonymous + identified IDs at the person level), not raw `distinct_id` — joining by `distinct_id` produces 0% conversion across the auth boundary even when conversions are happening. Verified empirically 2026-05-09 against the App project (163591): 7 person registers + 6 person joins in 30d, 0 overlap when joined by `distinct_id`; correct number when joined by `person_id`.
- **HogQL**:
  ```sql
  WITH
    register_users AS (
      SELECT person_id, min(timestamp) AS register_at
      FROM events
      WHERE event = 'auth_passkey_register_success'
        AND timestamp > now() - interval {window:String}
      GROUP BY person_id
    ),
    join_users AS (
      SELECT r.person_id, min(e.timestamp) AS join_at
      FROM register_users r
      JOIN events e ON e.person_id = r.person_id
      WHERE e.event IN ('garden_join_success', 'garden_auto_join_success')
        AND e.timestamp >= r.register_at
      GROUP BY r.person_id
    ),
    first_work AS (
      SELECT j.person_id, min(e.timestamp) AS first_work_at
      FROM join_users j
      JOIN events e ON e.person_id = j.person_id
      WHERE e.event IN ('work_submission_success', 'work_submission_offline')
        AND e.timestamp >= j.join_at
      GROUP BY j.person_id
    )
  SELECT
    (SELECT count() FROM register_users) AS registered,
    (SELECT count() FROM join_users) AS joined_garden,
    (SELECT count() FROM first_work) AS submitted_first_work,
    if((SELECT count() FROM register_users) > 0, (SELECT count() FROM join_users) * 100.0 / (SELECT count() FROM register_users), 0) AS register_to_join_pct,
    if((SELECT count() FROM join_users) > 0, (SELECT count() FROM first_work) * 100.0 / (SELECT count() FROM join_users), 0) AS join_to_first_work_pct
  ```
- **Bind variables**: `{ window: "30d" }`
- **Output schema**: every field public.
- **Required emit-side events**: `auth_passkey_register_success`, `garden_join_success`, `garden_auto_join_success`, `work_submission_success`, `work_submission_offline` (all defined in `packages/shared/src/modules/app/analytics-events.ts`).
- **Cohort caveat**: this funnel only tracks the new-user cohort within `{window}`. Returning users (registered before the window) who join gardens during the window are intentionally excluded — that's a different question. If `registered > 0` but `register_to_join_pct == 0`, verify by comparing to the raw `garden_join_success` count over the same window: a non-zero raw count with a zero funnel percentage usually means joiners are returning users from outside the window, not a product breakage.
- **Used by**: `growth-pulse` (App project, id 163591).

### `funnel.work-repeat`

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: of users whose first work submission was in the past 30 days, what percentage submitted a second work within 7 days?
- **v1.1.0 (2026-11-15): work saved for later counts.** Both steps read `work_submission_offline` as well as `work_submission_success`, so a work saved to the queue counts as a submission, as it did before. See Work events above.
- **Identity stitching note**: same as `funnel.onboarding` — joins are by `person_id` so anonymous→identified transitions don't break the cohort.
- **HogQL**:
  ```sql
  WITH first_subs AS (
    SELECT person_id, min(timestamp) AS first_at
    FROM events
    WHERE event IN ('work_submission_success', 'work_submission_offline')
      AND timestamp > now() - interval 60 day
    GROUP BY person_id
    HAVING first_at > now() - interval 30 day
  ),
  repeat_subs AS (
    SELECT f.person_id
    FROM first_subs f
    JOIN events e ON e.person_id = f.person_id
    WHERE e.event IN ('work_submission_success', 'work_submission_offline')
      AND e.timestamp > f.first_at
      AND e.timestamp <= f.first_at + interval 7 day
    GROUP BY f.person_id
  )
  SELECT
    (SELECT count() FROM first_subs) AS first_time_users,
    (SELECT count() FROM repeat_subs) AS repeat_within_7d,
    if((SELECT count() FROM first_subs) > 0, (SELECT count() FROM repeat_subs) * 100.0 / (SELECT count() FROM first_subs), 0) AS repeat_pct
  ```
- **Bind variables**: none (window is fixed at 30d / 7d to keep the metric stable across runs).
- **Output schema**: every field public.
- **Required emit-side events**: `work_submission_success`, `work_submission_offline`.
- **Used by**: `growth-pulse` (App project, id 163591).

### `retention.curve`

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: D1 / D7 / D30 retention by weekly cohort — what percentage of users from cohort week W returned in the N-day window after their first session?
- **HogQL**:
  ```sql
  WITH first_seen AS (
    SELECT distinct_id, min(toDate(timestamp)) AS first_day
    FROM events
    WHERE timestamp > now() - interval 60 day
    GROUP BY distinct_id
  ),
  cohorts AS (
    SELECT
      toMonday(first_day) AS cohort_week,
      distinct_id,
      first_day
    FROM first_seen
  )
  SELECT
    c.cohort_week,
    count(DISTINCT c.distinct_id) AS cohort_size,
    countDistinctIf(c.distinct_id, e_d1.distinct_id != '') AS returned_d1,
    countDistinctIf(c.distinct_id, e_d7.distinct_id != '') AS returned_d7,
    countDistinctIf(c.distinct_id, e_d30.distinct_id != '') AS returned_d30
  FROM cohorts c
  LEFT JOIN events e_d1 ON e_d1.distinct_id = c.distinct_id
    AND toDate(e_d1.timestamp) > c.first_day AND toDate(e_d1.timestamp) <= c.first_day + 1
  LEFT JOIN events e_d7 ON e_d7.distinct_id = c.distinct_id
    AND toDate(e_d7.timestamp) > c.first_day AND toDate(e_d7.timestamp) <= c.first_day + 7
  LEFT JOIN events e_d30 ON e_d30.distinct_id = c.distinct_id
    AND toDate(e_d30.timestamp) > c.first_day AND toDate(e_d30.timestamp) <= c.first_day + 30
  GROUP BY c.cohort_week
  ORDER BY c.cohort_week DESC
  LIMIT 8
  ```
- **Bind variables**: none.
- **Output schema**: every field public. (HogQL above is a sketch — promote to Saved Insight when tuning is needed; PostHog has a native retention insight that may be cleaner.)
- **Required emit-side events**: any tracked event with `distinct_id`.
- **Used by**: deferred (follow-up routines / dashboards).

### `gardens.engagement-summary`

- **Lens**: growth-bd
- **Default privacy**: public-safe (per-garden numbers; garden addresses are already public on-chain)
- **What it answers**: per-garden 7-day active members + 7-day work submitted.
- **v1.1.0 (2026-11-15): work saved for later counts.** `work_submitted_7d` counts `work_submission_offline` as well as `work_submission_success`, as it did before saved-for-later work moved to its own event. See Work events above.
- **HogQL**:
  ```sql
  SELECT
    properties.garden_address AS garden_address,
    properties.garden_name AS garden_name,
    count(DISTINCT distinct_id) AS active_members_7d,
    countIf(event IN ('work_submission_success', 'work_submission_offline')) AS work_submitted_7d,
    countIf(event = 'work_approval_success') AS work_approved_7d
  FROM events
  WHERE timestamp > now() - interval 7 day
    AND properties.garden_address IS NOT NULL
    AND event IN ('work_submission_success', 'work_submission_offline', 'work_approval_success', 'garden_join_success', 'garden_auto_join_success')
  GROUP BY garden_address, garden_name
  ORDER BY work_submitted_7d DESC
  ```
- **Bind variables**: none.
- **Output schema**:
  - `garden_address`, `garden_name`, `active_members_7d`, `work_submitted_7d`, `work_approved_7d` — public
- **Required emit-side events**: `work_submission_success`, `work_submission_offline`, `work_approval_success`, `garden_join_success`, `garden_auto_join_success`. Joins, approvals and, from builds made in December 2026 (PRD-1508), Submit endings carry `garden_address`. Submit events from September to November 2026 did not, so this question and `gardens.dormant` undercount a garden's submitted work in windows that reach back into those months.
- **Used by**: `growth-pulse` (App project, id 163591).

### `gardens.dormant`

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: gardens with zero work submitted in the last 7 / 14 / 30 days. Drives the `#498` dormancy signal and Season-One health awareness.
- **v1.1.0 (2026-11-15): work saved for later counts.** A garden's last work reads `work_submission_offline` as well as `work_submission_success`, as it did before saved-for-later work moved to its own event. See Work events above.
- **HogQL**:
  ```sql
  WITH known_gardens AS (
    SELECT DISTINCT properties.garden_address AS garden_address, properties.garden_name AS garden_name
    FROM events
    WHERE event = 'admin_garden_create_success' OR event IN ('garden_join_success', 'garden_auto_join_success')
  ),
  recent_work AS (
    SELECT
      properties.garden_address AS garden_address,
      max(timestamp) AS last_work_at
    FROM events
    WHERE event IN ('work_submission_success', 'work_submission_offline')
    GROUP BY garden_address
  )
  SELECT
    g.garden_address,
    g.garden_name,
    coalesce(toString(rw.last_work_at), 'never') AS last_work_at,
    if(rw.last_work_at IS NULL OR rw.last_work_at < now() - interval 30 day, '30d+',
       if(rw.last_work_at < now() - interval 14 day, '14d+',
          if(rw.last_work_at < now() - interval 7 day, '7d+', 'active'))) AS dormancy_band
  FROM known_gardens g
  LEFT JOIN recent_work rw ON rw.garden_address = g.garden_address
  WHERE dormancy_band != 'active'
  ORDER BY dormancy_band DESC, last_work_at ASC
  ```
- **Bind variables**: none.
- **Output schema**: all public.
- **Required emit-side events**: `admin_garden_create_success`, `garden_join_success`, `garden_auto_join_success`, `work_submission_success`, `work_submission_offline`.
- **Used by**: `growth-pulse` (App project, id 163591).

### `gardens.operator-activity`

- **Lens**: growth-bd
- **Default privacy**: public-safe (counts), private-only (operator wallet/address)
- **What it answers**: work approvals per operator per week, surfaced as `gardens × operator-count × approvals` aggregates without naming the operator.
- **HogQL**:
  ```sql
  SELECT
    properties.garden_address AS garden_address,
    count(DISTINCT distinct_id) AS active_operators_7d,
    countIf(event = 'work_approval_success') AS approvals_7d,
    countIf(event = 'work_rejection_success') AS rejections_7d
  FROM events
  WHERE timestamp > now() - interval 7 day
    AND event IN ('work_approval_success', 'work_rejection_success')
  GROUP BY garden_address
  ORDER BY approvals_7d DESC
  ```
- **Bind variables**: none.
- **Output schema**: all public. (Per-operator detail must be queried with `replay.user-sessions` and stays private.)
- **Required emit-side events**: `work_approval_success`, `work_rejection_success`.
- **Used by**: `growth-pulse` (App project, id 163591).

### `actions.template-creation-rate`

> 🚫 **BLOCKED (2026-05-24)** — do not consume. Its required event `admin_action_create_success` is defined at `packages/shared/src/modules/app/analytics-events.ts:111` but has **no tracker factory and no call site** (the entire `admin_action_*` constant family is orphaned), so it has never fired and the HogQL returns zero forever. Consumers (e.g. `growth-pulse`) must **not** run this question or fire an "action template stall" threshold from it. Unblock by either wiring `trackAdminActionCreateSuccess` (a `createTracker` factory) + calling it in `packages/admin/src/views/Actions/CreateAction.tsx`, **or** repointing the signal at the Envio indexer `Action` entity (`createdAt`), the on-chain source of truth. `growth-pulse` uses the indexer substitute as of 2026-W21.

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: action-template creation rate over time — the signal behind `#473` (zero new action templates in 23 days).
- **HogQL**:
  ```sql
  SELECT
    toMonday(toDate(timestamp)) AS week,
    count() AS templates_created
  FROM events
  WHERE event = 'admin_action_create_success'
    AND timestamp > now() - interval 12 week
  GROUP BY week
  ORDER BY week DESC
  ```
- **Bind variables**: none.
- **Output schema**: all public.
- **Required emit-side events**: `admin_action_create_success`.
- **Used by**: `growth-pulse` (Admin project, id 262122).

### `failures.conversion-kill`

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: per-step failure rate for the conversion-killing events (`*_failed` paired with `*_success`), **excluding user cancellations**. Surfaces product breakages that vanish from a success-only funnel.
- **v1.3.0 (2026-08-10) — cancellations are not failures.** A user declining a wallet or passkey prompt was previously counted as a conversion kill. This inflated every step and produced at least one false anomaly (PRD-717: a reported 66.7% `garden_join` failure was 5 aborts out of 8 "failures", from 2 people retrying). The query now classifies each attempt as `success` / `cancelled` / `failed`, reports `cancelled_count` alongside rather than dropping it, and emits `failing_persons` so consumers can require a real cohort before filing. **Treat the pre-v1.3.0 baselines as inflated** — the old entry quoted `garden_join` ~75%, `work_submission` ~70%, `auth_passkey_register` ~27% from 2026-05-09.
- **v1.4.0 (2026-11-15): work saved for later is still a success.** A Submit that only saves the work to the queue now records `work_submission_offline` instead of `work_submission_success` with `was_offline: true`. It counts as the Submit step's success here, as it did before. `work_submission_failed` now also records two endings it did not before: a declined Terms prompt (`UserRejected`, so cancelled) and a Submit stopped before admission, such as a promise take-up that did not go (StoppedBeforeAdmission, so failed). See Work events above.
- **v1.5.0 (2026-11-19): a declined Submit has its own event.** A Submit the person declined, the Terms or the wallet's signature, records `work_submission_cancelled` instead of `work_submission_failed` with `parsed_error_family: UserRejected` (PRD-1561). The query reads both, so its cancelled count holds across the change.
- **v1.6.0 (2026-12-05): a Submit stopped before admission is not a failure.** A Submit that a step before admission stopped, such as a promise take-up that did not go, records `work_submission_stopped` instead of `work_submission_failed` with a `parsed_error_family` of StoppedBeforeAdmission (PRD-1508). Nothing was admitted or sent, and the step that stopped it records its own outcome, so the query counts both forms in `cancelled_count`, outside `failure_pct`, like a cancellation. Before this version they counted as failures.
- **HogQL**:
  ```sql
  SELECT
    step,
    countIf(outcome = 'success') AS success_count,
    countIf(outcome = 'failed') AS failed_count,
    countIf(outcome = 'cancelled') AS cancelled_count,
    -- Every attempt the user actually started, cancellations included.
    count() AS total_attempts,
    -- Denominator for failure_pct: cancellations are neither a success nor a break.
    countIf(outcome IN ('success', 'failed')) AS resolved_attempts,
    uniqIf(person_id, outcome = 'failed') AS failing_persons,
    if(
      countIf(outcome IN ('success', 'failed')) > 0,
      countIf(outcome = 'failed') * 100.0 / countIf(outcome IN ('success', 'failed')),
      0
    ) AS failure_pct
  FROM (
    SELECT
      person_id,
      multiIf(
        event LIKE 'garden_join_%', 'garden_join',
        event LIKE 'work_submission_%', 'work_submission',
        event LIKE 'work_approval_%', 'work_approval',
        event LIKE 'auth_passkey_register_%', 'auth_passkey_register',
        NULL
      ) AS step,
      -- Cancellation is emitted differently per step, so detect all four shapes.
      -- The literal list mirrors CANCELLED_PATTERNS in
      -- packages/shared/src/utils/errors/tx-error-classifier.ts — keep them in sync.
      multiIf(
        -- Work saved for later was the Submit step's success before it got its own event.
        event LIKE '%_success' OR event = 'work_submission_offline', 'success',
        event LIKE '%_cancelled'
          -- A Submit stopped before admission sent nothing; it is kept apart like a cancel.
          OR event = 'work_submission_stopped'
          OR properties.parsed_error_family IN ('UserRejected', 'StoppedBeforeAdmission')
          OR properties.reason = 'cancelled'
          OR match(
               lower(coalesce(toString(properties.error), '')),
               'user rejected|user denied|rejected by user|user cancelled|user canceled|rejected the request|user declined|action_rejected|transaction cancelled|transaction canceled'
             ),
        'cancelled',
        'failed'
      ) AS outcome
    FROM events
    WHERE timestamp > now() - interval {window:String}
      AND event IN (
        'garden_join_success', 'garden_join_failed', 'garden_join_cancelled',
        'work_submission_success', 'work_submission_offline', 'work_submission_failed',
        'work_submission_cancelled', 'work_submission_stopped',
        'work_approval_success', 'work_approval_failed',
        'auth_passkey_register_success', 'auth_passkey_register_failed'
      )
  )
  WHERE step IS NOT NULL
  GROUP BY step
  ORDER BY failure_pct DESC
  ```
- **Bind variables**: `{ window: "7d" }` (default; `30d` for monthly digest, `1d` for hot triage).
- **Output schema**: all count fields public. **`failing_persons` is private-only below 5** — it is a threshold input, not a publishable figure. The privacy boundary above makes aggregations public-safe only over ≥ 5 users, and the anomaly floor of 3 guarantees sub-5 values occur. Use it to decide whether to file; never print it into a digest, Discord post, or Linear body unless it is ≥ 5.
- **Cancellation-detection coverage** (verified against 120d of App data, 2026-08-10). Detection is only as good as the emit side, so treat `cancelled_count` as a floor, not a complete count:

  | Step | Signal | Reliable? |
  |---|---|---|
  | `garden_join` | dedicated `garden_join_cancelled` event | ✅ from 2026-08-10 |
  | `work_submission` | dedicated `work_submission_cancelled` event; before it, `parsed_error_family` / parsed message | ✅ from the PRD-1561 release; older events fall back to `parsed_error_family` or message text |
  | `auth_passkey_register` | `reason = 'cancelled'` | ⚠️ `reason` is frequently absent; the common WebAuthn string ("operation either timed out or was not allowed") is genuinely ambiguous between a timeout and a dismissal, so it is deliberately **left as a failure** rather than guessed |
  | `work_approval` | none | ❌ emits only a generic `"Transaction failed. Please try again."` via `createMutationErrorHandler`; cancellations are indistinguishable today |

- **Required emit-side events**: the four `*_started/_success/_failed` event triplets above, plus `garden_join_cancelled` and `work_submission_offline` (all present in `packages/shared/src/modules/app/analytics-events.ts`). Note that `work_approval_success` may live primarily on the Admin project (262122): when this question runs against the App project, `work_approval` will report 100% failure even when admin successes exist. Run the query separately against project 262122 for the admin-side success counts and merge in the routine.
- **Anomaly thresholds (consumer)**: failure rate > 50% AND `failed_count` ≥ 5 AND `failing_persons` ≥ 3 over the window → file a Linear anomaly Issue. 100% failure meeting the same floors → P2/urgent. The person floor is what separates real product breakage from one or two people retrying a broken session — without it, a two-person retry loop reads as a cohort-wide conversion kill (PRD-717).
  - **`failing_persons` does not merge across projects.** It is a distinct count, so the App and Admin rows for `work_approval` can neither be summed (double-counts an operator active on both) nor maxed (undercounts distinct operators). Apply the person floor **per project** and file if either side crosses on its own; only `success_count` / `failed_count` / `cancelled_count` may be merged into a combined row.
- **Used by**: `growth-pulse` (anomaly detection, replaces sole reliance on `funnel.onboarding`).

### `web.acquisition-summary`

- **Lens**: growth-bd
- **Default privacy**: public-safe
- **What it answers**: sessions by source/UTM medium in the last window — for grant impact narratives and BD reporting.
- **HogQL**:
  ```sql
  SELECT
    coalesce(properties.utm_source, properties.$initial_referrer_host, 'direct') AS source,
    coalesce(properties.utm_medium, '') AS medium,
    count(DISTINCT $session_id) AS sessions,
    count(DISTINCT distinct_id) AS users
  FROM events
  WHERE event = '$pageview'
    AND timestamp > now() - interval {window:String}
  GROUP BY source, medium
  ORDER BY sessions DESC
  LIMIT 25
  ```
- **Bind variables**: `{ window: "30d" }`
- **Output schema**: all public.
- **Required emit-side events**: `$pageview` (PostHog auto-captures).
- **Used by**: deferred (`guild-grant-scout` follow-up).

---

## Blocked / pending emit-side coverage

The following questions would expand coverage but require events that don't exist yet. Listed here so a future emit-side plan can pick them up:

- `funnel.invite-acceptance` — needs `garden_invite_sent` and `garden_invite_accepted`. `garden_join_success` fires after the invite link is followed, but the invite-creation step itself isn't tracked. Add via `createTracker<T>` in `packages/shared/src/modules/app/analytics-events.ts` if invitation conversion becomes a key metric. (The `garden_auto_join_*` family used to be listed here as a second source; it was defined but never called and never fired a single event in 365 days, so it was deleted on 2026-08-10 — don't reach for it.)
- `funnel.first-work-from-invite`: depends on the same invitation events plus a stable `first_work` derivation. The derivation is computable from `work_submission_success` and `work_submission_offline` (`min(timestamp) per distinct_id`), so no new event is strictly required, but a `first_work_submitted` event would let cohort joins be cheaper.

Do not write a question for these until the underlying events ship. **Consuming** (running the HogQL of) a `blocked` question from a routine is a `routine-self-audit` violation; **documenting** a question's blocked/deprecated status in routine prose (as `growth-pulse` now does for `actions.template-creation-rate`) is expected and not a violation.

**Blocked in place (written, but the required event never fires):**

- `actions.template-creation-rate` — depends on `admin_action_create_success`, which is defined but unwired (no tracker, no call site; the whole `admin_action_*` family is orphaned constants). Marked 🚫 BLOCKED in its entry above (2026-05-24). Wire the event (`trackAdminActionCreateSuccess` + a call in `CreateAction.tsx`) or repoint the question at the indexer `Action` entity before any consumer uses it again.

## Integration checklist

An agent workflow wiring this library should:

1. List the question names it consumes in a `## PostHog usage` section near the top of its prompt.
2. State each connector call with the named question, project env var, bind variables, and privacy mode, e.g. `funnel.onboarding` on `POSTHOG_PROJECT_ID_APP` with `{ window: "30d" }`, privacy `public`.
3. Map only fields marked public in the question's output schema to Discord, Linear, or Drive. Apply the privacy boundary to every returned field, including when the call specifies `privacy: "public"`.
4. State a fail-soft behavior: if the question returns an error or no data, log it in the run's failure block and continue rather than aborting the run.
5. Never inline raw HogQL; never invent a question name not in this file.

## Anti-Patterns

- Inlining raw HogQL in agent prompts when a named question already exists.
- Adding a one-off PostHog query outside this file instead of promoting it to a named question first.
- Sharing replay URLs, session IDs, distinct IDs, wallet addresses, reporter identifiers, or full stack/query-string details in public surfaces.
- Treating aspirational `posthog.run_question(...)` examples as callable runtime until the wrapper actually exists.
- Marking a question public-safe when it returns one row per user or any single-user evidence.

## Related Skills

- `debug` uses product-quality questions for bug investigation and reporter/session lookup.
- `plan` owns follow-up implementation planning when a new question needs emit-side events or a wrapper script.

## Versioning

Versions are recorded **inline on the question entry** as a dated `vX.Y.Z` bullet (see
`failures.conversion-kill` v1.3.0). The `version:` front-matter field this section used to
reference was removed when the posthog-questions skill was retired. No
consumer carries one — don't reintroduce it, record the bump on the question instead.

Bump a question's inline version when:

- Adding or removing a question (consumers may break).
- Changing a question's HogQL in a way that alters the output schema (consumers must re-validate).
- Changing the privacy boundary (consumers must re-audit their public surfaces).

Pure HogQL refactors that preserve the output schema do not need a bump but should record a one-line note on the question entry.
