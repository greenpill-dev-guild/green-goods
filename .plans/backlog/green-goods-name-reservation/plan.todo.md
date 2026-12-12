# Green Goods Name Reservation at Sign-Up Plan

**Linear Issue**: PRD-949
**Linear Source**: source:plans
**Feature Slug**: `green-goods-name-reservation`
**Stage**: `backlog`
**Status**: `SUPERSEDED: PRD-949 Canceled; member names shipped with the upgradeable registrar`
**Created**: `2026-09-22T00:26:22Z`
**Last Updated**: `2026-12-11`

## Status reconciliation (2026-10-06)

PRD-949 is Todo in Linear, but the first three founder decisions in `spec.md` are still unanswered here: app-level versus onchain enforcement, reservation lifetime/refresh, and username normalization. Scheduling remains blocked despite the Linear Todo label. Keep garden-name collision and reserved-name decisions visible; this review does not decide them.

## Direction set on 21 November 2026 (Afo, PRD-1402)

PRD-1402 owns these decisions; this hub carries them because it holds the evidence they rest on. They replace the off-chain reservation this plan proposed: a name is not held for an account, it is the account's username, and the chain refuses any other.

| # | Decision | What it replaces here |
|---|---|---|
| 13 | The contract learns a member's username from a short-lived grant the passkey directory signs. The member's own account submits it. | Human judgment point 1 (app-level hold or on-chain): on-chain, with the directory vouching. Decision 7 (reuse the join-request store for reservations) no longer applies. |
| 14 | The registrar is upgradeable on Arbitrum; the L1 receiver is re-pointed. | Decision 12 stands: it rides the sender v2. |
| 15 | Strict equality: the Green Goods name is exactly the username. New sign-ups confirm the normalized name, checked free on both chains, before the passkey is made. An existing account whose username cannot be a name, or is taken, gets one rename proven with its passkey; the old name keeps working for sign-in as an alias (one new directory table). | Human judgment point 3: normalize and confirm. Decision 8 changes: an existing username is rewritten only by its owner, once, and the old name still signs in. Human judgment point 2 (expiry) is moot: nothing is held, so nothing expires. |
| 16 | Every existing registration is carried over unchanged, including names that differ from the username. No new wallet claims in this version: a wallet shows its mainnet ENS name, else its address. | Decision 10 stands. Human judgment point 5 (reserve matching names for ENS holders) is not taken up. |
| 17 | The garden-member hat stays the gate, on chain. The contract's reserve pays one registration per account, under a daily limit, and pays for garden mints again. No self-service release. As built, members and gardens each have their own daily limit and there is a per-registration fee cap; Afo accepted that refinement of "one shared limit" on 21 November 2026. | Decision 2 changes: registration is no longer "exactly as it is". |
| 18 | The pull request for this layer is stacked on the registrar's branch. | Not a plan decision before. |

Still open:

- Garden names against member usernames (human judgment point 4). A garden mint and a member's username can want the same name; first to register wins, and a garden name cannot be released, so a member whose username a garden took cannot register it. The directory should refuse a new username that a garden already holds.
- A carried-over name can differ from its holder's username, and can equal another account's username. The carry-over manifest has to be reconciled against the directory before the directory's signer is set.
- A member account is not a person. One sponsored registration per account bounds an account, not someone who makes many; the directory and the garden-member hat are the only limits on that, and the daily limit and fee cap bound the cost.
- A reserved-name list (point 6), and where the public name directory lives (point 7).

**The claim prompt (PRD-1207) folds in.** The app never asks a member to choose or claim a name. It shows the username the directory holds and one state for it: not yet a garden member, ready to register, registering, registered. The old prompt read "has no ENS name" alone and so asked members who already had a username; the new section reads the directory username and that account's registration together.

## Progress (2026-11-21)

| Part | State |
|---|---|
| On-chain claim, hat gate, sponsorship limits | Done on the pull request, with [handoff](handoffs/claude-contracts.md) and [fork evidence](#fork-evidence). |
| Directory: grant endpoint and signing key | Not started. Follow-up pull request. |
| Directory: one-time rename with alias | Not started. Same follow-up. |
| Sign-up: normalize, check, confirm | Not started. Same follow-up; touches Shared auth, which is critical tier. |
| App: username section and its four states | Not started. Same follow-up. |

The steps below were written for the off-chain reservation and need re-cutting against decisions 13 to 18 before the follow-up starts.

## Decision Log

Locked by evidence in [`spec.md` § Research Evidence](./spec.md#research-evidence). Everything the
founder still owns is in [`spec.md` § Human Judgment Points](./spec.md#human-judgment-points) and
is **not** listed here.

| # | Decision | Rationale |
|---|---|---|
| 1 | A reservation is a hold on a name for one account, not ownership of it | The contracts have no reservation concept: `_cacheRegistration` writes final ownership synchronously (`ENS.sol:286-303`), and the only mappings are `slugOwner`, `slugNameType`, `ownerToSlug`, `slugReleasedAt` (`:48-51`) |
| 2 | Registration stays exactly as it is: membership-gated, sponsored for passkey accounts, cross-chain | `claimName` and `claimNameSponsored` both revert `NotProtocolMember` (`ENS.sol:118`, `:128`). Reserving before membership is the whole point; registering before it stays impossible |
| 3 | The slug rules are the naming rules; the sign-up field adopts them | They are what the contract enforces (`_validateSlug`). A name that cannot be a slug cannot become a Green Goods name, so accepting it at sign-up only defers the failure |
| 4 | Sign-up calls the existing `validateSlug` and `suggestSlug`; no new rule text | The rules are already duplicated in four places and documented as needing to stay in sync (`ens.ts:28-30`). A fifth copy is a defect waiting to happen |
| 5 | The availability check never blocks account creation | Sign-up is the first thing a new gardener does and `isSlugAvailableAcrossChains` fails closed on RPC error (`useSlugAvailability.ts:49-50`). The reservation is what fails, not the account |
| 6 | One reservation per account, no transfer between accounts | Mirrors the contract's one-name-per-address invariant (`ownerToSlug`, `AlreadyHasName`, `ENS.sol:296`) so the off-chain and on-chain models cannot disagree |
| 7 | If the reservation is off-chain, it reuses the garden join-request shape | Signed, expiring, revisioned, keyed by account address, already built and reviewed in `packages/agent/src/api/routes/garden-join-request-*.ts`. A second bespoke pattern earns nothing |
| 8 | Existing usernames are never invalidated or rewritten | The username's real job is finding a credential on another device (`views/Login/index.tsx:113-117`); it is not bound to the account address (`auth-passkey-adapters.ts:132-138`). Rewriting it risks recovery for no domain gain |
| 9 | Migration is lazy, at next sign-in, never a batch | Usernames live in `localStorage` and the passkey server; slug mappings are not enumerable on-chain. There is no list to iterate |
| 10 | A wallet with a mainnet ENS name is already named; that is a display rule, not a registration | A `*.greengoods.eth` subname is minted to the receiver contract (`ENSReceiver._setENSRecords`); a mainnet name cannot move into it, and registering a matching slug would give one account two names |
| 11 | The Green Goods name stays the domain identity; the username is an input to it | The ontology deliberately keeps the passkey out of domain vocabulary ("Authentication credential; account infrastructure, not domain vocabulary"). Promoting a credential handle into the domain would contradict that without need |
| 12 | Any on-chain reservation rides the sender v2 in `ens-l2-sender-admin-recovery`, never its own deployment | The deployed Arbitrum sender is a direct contract, not a proxy (that hub's `spec.md:36`), so an on-chain reservation means a new deployment and a state migration that the hub already has to do |

## Research / Plan Gate

- [x] Record research evidence in `spec.md`
- [x] Identify the existing repo pattern to mirror — garden join requests (signed, expiring,
      account-keyed agent store)
- [x] List human judgment points before implementation — seven, in `spec.md`
- [x] Define what is out of scope — `brief.md § Scope Notes`
- [x] Choose the lightest honest validation commands — see Validation below
- [ ] **Founder answers questions 1, 2, and 3.** Steps 3 onward cannot be sequenced without them

## Requirements Coverage

| Requirement | Lane | Planned Step | Status |
|---|---|---|---|
| R1 A name accepted at sign-up can become a Green Goods name | `state_api`, `ui` | Steps 2, 5 | ⏳ |
| R2 A reservation holds a name across every path the app controls | `state_api` | Steps 3, 4, 6 | ⏳ |
| R3 A reservation is not a registration | `ui`, `state_api` | Steps 1, 5, 6 | ⏳ |
| R4 Registering a reserved name is the existing claim, unchanged | `state_api` | Step 6 | ⏳ |
| R5 A reservation ends on a stated, visible condition | `state_api`, `ui` | Steps 3, 6 | ⏳ |
| R6 A wallet with a mainnet ENS name is already named | `ui` | Steps 7, 8 | ⏳ |
| R7 Existing accounts keep working | `state_api`, `ui` | Step 7 | ⏳ |
| R8 One documented name-resolution rule on every surface | `ui`, `state_api` | Step 8 | ⏳ |

## TDD / Proof Order

- [ ] Identify the behavior boundary for each implementation lane before editing code
- [ ] Write or select the minimal failing test/proof first
- [ ] Run the RED command and record evidence in the lane handoff
- [ ] Implement the smallest change that can satisfy the proof
- [ ] Run the GREEN command and record evidence in the lane handoff
- [ ] Record machine-readable proof with `node scripts/harness/plan-hub.mjs record-tdd`
- [ ] If TDD cannot honestly apply, record `not_applicable` or `proof_limit` with a concrete note in `status.json`

## Implementation Steps

Dependency order is ontology → shared → agent → client, with the contract lane conditional on
founder question 1. Steps 1 and 2 are safe to start once questions 2 and 3 are answered; step 3
needs question 1.

### Step 1: Name the concept in the ontology

**Files**: `packages/shared/src/ontology/green-goods-ontology.json`, regenerated projections
**Details**: Add the Green Goods name as a domain concept and a `name-reservation` state machine
(`reserved → registering → registered`, plus `expired` and `displaced`) with
`source_status: "specified"`, naming this hub as the governing specification and its planned
source anchor, per `ontology.md § Specified-source semantics`. Do not add a `username` or
`passkey` entity: decision 11. Regenerate with
`node scripts/quality/check-ontology.mjs --generate`; never hand-edit a projection.
**Verification**: `bun run check --only ontology` passes and the new entry appears in the
generated projections.

### Step 2: A single place that answers "can this account reserve this name?"

**Files**: `packages/shared/src/modules/ens/name-reservation.ts` (new), its test
**Details**: A pure function composing what already exists: `validateSlug` for shape,
`isSlugAvailableAcrossChains` for both chains and the 30-day cooldown, and the reservation store
for holds. It returns a discriminated result — available, invalid with the existing message,
registered, reserved by someone else, or unknown when a read failed — so callers never have to
re-derive the reason. No new rule text (decision 4).
**Verification**: unit tests for each branch, including the RPC-failure branch returning
`unknown` rather than `false`.

### Step 3: The reservation store and its routes (off-chain path)

**Files**: `packages/agent/src/api/routes/name-reservation*.ts` (new),
`packages/agent/src/services/db/name-reservations.ts` (new), API test
**Details**: Mirror the join-request contract exactly (decision 7): signed proof of the account,
one active reservation per account, revision and idempotency nonce, `expiresAt` from the answer to
question 2, and a stage-reporting failure log that never keeps a raw error. Reads answer one
question — "is this name held, and by whom" — and must not enumerate accounts or names.
**Verification**: API tests for create, replace, expire, conflict with another account, and a
rejected signature.
**Blocked by**: founder question 1. If the answer is on-chain, this step becomes a requirement on
`ens-l2-sender-admin-recovery` instead (decision 12).

### Step 4: The reservation hook

**Files**: `packages/shared/src/hooks/ens/useNameReservation.ts` (new), its test
**Details**: Read and write the reservation for the current account, with query keys under
`ensKeys` so the existing invalidation in `useENSClaim` (`ensKeys.all`) already covers it.
**Verification**: hook tests for held, expired, displaced, and none.

### Step 5: Normalize and confirm at sign-up

**Files**: `packages/client/src/views/Login/index.tsx`,
`packages/shared/src/hooks/client-ui/auth/useLoginScreenController.ts`, i18n `en`/`es`/`pt`
**Details**: Show the slug the typed name becomes (`suggestSlug`), report the result from step 2
inline, and let the person accept or edit it. The account is still created when the check cannot
run (decision 5); the reservation is then deferred to the next sign-in. Keep the existing
three-character floor and the existing error copy for the too-short case.
**Verification**: tests for a clean name, a name needing normalization, a taken name, and an RPC
failure that still creates the account.

### Step 6: The claim form and the reminder consume the reservation

**Files**: `packages/client/src/views/Profile/ENSSection.tsx`,
`packages/client/src/routes/ENSClaimReminder.tsx`, i18n
**Details**: Prefill from the reservation rather than re-deriving a suggestion, say how long the
hold lasts, and re-check at claim time so a displaced reservation is reported plainly rather than
failing as a generic `NameTaken`. The reminder names the held name instead of inviting the person
to invent one.
**Verification**: tests for held-and-available, held-but-displaced, and no reservation.

### Step 7: Lazy migration at sign-in

**Files**: `packages/shared/src/hooks/ens/useNameReservation.ts`, one client call site, i18n
**Details**: On sign-in, an account with no Green Goods name and no reservation is offered one,
seeded from its stored username through `suggestSlug`. An account whose wallet resolves a mainnet
ENS name is skipped entirely (decision 10). Offer once, remember the answer the way
`ENSClaimReminder` already does.
**Verification**: tests for a valid username, an invalid one, an already-registered account, and a
wallet with a mainnet ENS name.

### Step 8: One name-resolution rule on every surface

**Files**: `packages/shared/src/utils/app/text.ts` or a new resolver, plus the client and admin
call sites that currently each decide for themselves
**Details**: Apply `Green Goods name → wallet ENS name → chosen passkey username → shortened
address` from one exported helper. The public site cannot read the chain
(`check-pwa-precache-budget.mjs:34-35`), so this step also settles where its names come from,
which is founder question 7.
**Verification**: a guard test that the surfaces listed in `spec.md` all resolve through the
helper.

### Step 9 (conditional): On-chain reservation

**Files**: `packages/contracts/src/registries/ENS.sol` (sender v2), tests, migration runbook
**Details**: Only if founder question 1 is answered "on-chain". Adds `reserve(slug)` writing a
`(slug → address, expiresAt)` mapping that `_cacheRegistration` consumes and `available()`
respects. Belongs to the sender v2 already required by `ens-l2-sender-admin-recovery`
(decision 12), including its state migration from events or the L1 receiver, since L2 mappings
are not enumerable.
**Verification**: Foundry tests for reserve, claim-your-reservation, claim-someone-else's,
expiry, and interaction with the 30-day cooldown.

## Test Strategy

- **Unit**: the reservation decision function (step 2) is the one place with branching logic and
  takes the densest tests, including the fail-open-on-unknown branch. Slug rules themselves are
  already covered by `packages/shared/src/__tests__/utils/ens.test.ts` and need no new copies.
- **Integration**: agent API tests for the store, following
  `packages/agent/src/__tests__/garden-join-requests.api.test.ts`, including a test that no raw
  error and no account list ever reaches a log or a read response.
- **E2E / Playwright**: sign-up with a name needing normalization, and sign-up while the chain
  reads fail, proving the account is still created.
- **Manual checks**: a real claim on a reserved name end to end, including the ~15–20 minute wait,
  on the authenticated Brave QA profile.
- **TDD proof**: RED/GREEN recorded per lane and summarized in `status.json`.

## Validation

- [ ] `bun run check --plan -- --intent <intent>` rendered before running anything
- [ ] `bun format && bun lint`
- [ ] `bun run check --only ontology` (step 1)
- [ ] `bun run check --only vocabulary` and the three locale files (steps 5, 6, 7)
- [ ] Targeted package tests per lane, then `bun run test`
- [ ] `VITE_CHAIN_ID=11155111 bun run build`
- [ ] Sign-up and auth changes are `critical` (`values.md § Criticality Matrix`): full local
      override plus current-head CI before any readiness claim

## Fork evidence

The November 23 rerun passed on `b9501ba36ef55bea943638a99fb9eb3f486c5587`, using Arbitrum One block 526331210 and Ethereum block 26465945. The test rejected a different username and a non-member, then registered the member's directory username with the quoted fee paid from the reserve. It simulated the relay to Ethereum. [Original fork record](https://github.com/greenpill-dev-guild/green-goods/blob/96ca6f5f7c5dbfccdfcbcfac360dbe27b6b2fb63/.plans/backlog/green-goods-name-reservation/reports/2026-11-21-live-state-fork.md)

## Closeout (2026-12-11)

Closed as `superseded` in the December plan cleanup. PRD-949 was canceled on 8 November. The directory-vouched member claim merged in PR #1810 (29 November) on the upgradeable registrar (#1773, PRD-1402 Done), and the app no longer asks a member who already has a username to claim one (PRD-1207 Done). The founder questions this plan waited on were overtaken by that work. No lane receipts were certified.

Still open: none. The rename-with-alias and sign-up confirmation ideas are dropped unless reopened in Linear.
