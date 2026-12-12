# Garden Governance and Voting Plan

**Feature Slug**: `garden-governance-voting`
**Stage**: `backlog`
**Status**: `BACKLOG: preconditions mapped; no decisions taken; governance stays hidden`
**Created**: `2026-12-11`
**Last Updated**: `2026-12-11`

## Decision Log

| # | Decision | Rationale |
|---|---|---|
| 1 | Governance stays hidden until a separately approved rollout; no step below re-enables it. | The Linear project's restoration boundary and PRD-917. |
| 2 | Open: which arbitrator, tribunal Safe and ruling timeout the signal pools use (PRD-1585). | A governance design choice, not a value to copy from a test. |
| 3 | Open: how gardens fund registration: funding members' self-registration, or adding supported delegated registration; with eligibility, repeat allocations, consent and who owns the refundable stake (PRD-916). | The deployed community supports self-registration only. |
| 4 | Open: whether new gardens get the arbitrator and enabled pools at creation (a GardensModule change) or as launch steps beside sync authorization. | Every garden minted today starts unconfigured. |

## Restoration sequence

Each step is its own pull request or Safe batch, and nothing live is signed without a fork simulation first and a separate authorization.

1. **Decide** rows 2 to 4 of the decision log, recorded here and on the Linear issues.
2. **Repair flows that help today** (can ship while governance is hidden): conviction-sync retry (PRD-1596), flagging missing inherited roles on a member's row (PRD-979), bulk role removal in one signature (PRD-1583).
3. **Configure live pools**: one reviewed Safe batch, simulated on a fork, sets the arbitrator on all 38 pools and enables the 14 disabled ones; then authorize the Dignity Project's pools for conviction sync once the upgraded Hats module is active (PRD-1585, PRD-1581).
4. **New gardens start configured**: the GardensModule change or the added launch steps from decision 4, with a fork test that creates and supports a proposal on a freshly minted garden.
5. **Registration**: the approach from decision 3, across contracts, shared transaction flows and onboarding, with existing-member recovery (PRD-916).
6. **Verify voting power** after role removal on the live pools (PRD-1699).
7. **Restoration rollout**: candidate QA with authenticated proof of registration, activation and proposal support, then explicit release approval to unhide.

## Research / Plan Gate

- [ ] Record research evidence in `spec.md`
- [ ] Identify the existing repo pattern to mirror
- [ ] List human judgment points before implementation
- [ ] Define what is out of scope
- [ ] Choose the lightest honest validation commands

## Requirements Coverage

| Requirement | Lane | Planned Step | Status |
|---|---|---|---|
| | `ui` | | ⏳ |
| | `state_api` | | ⏳ |
| | `contracts` | | ⏳ |

## TDD / Proof Order

- [ ] Identify the behavior boundary for each implementation lane before editing code
- [ ] Write or select the minimal failing test/proof first
- [ ] Run the RED command and record evidence in the lane handoff
- [ ] Implement the smallest change that can satisfy the proof
- [ ] Run the GREEN command and record evidence in the lane handoff
- [ ] Record machine-readable proof with `node scripts/harness/plan-hub.mjs record-tdd`
- [ ] If TDD cannot honestly apply, record `not_applicable` or `proof_limit` with a concrete note in `status.json`

## Lane Checklists

### UI

- [ ] UI tasks only
- [ ] Add i18n for new user-facing strings
- [ ] Record RED/GREEN proof or a proof-limit note before marking the lane complete
- [ ] Write `handoffs/claude-ui.md`

### State / API

- [ ] Hooks, stores, query keys, API flows
- [ ] Keep hooks in shared
- [ ] Record RED/GREEN proof or a proof-limit note before marking the lane complete
- [ ] Write `handoffs/codex-state-api.md`

### Contracts

- [ ] Contract logic and tests
- [ ] Respect deployment ordering and upgrade safety
- [ ] Record RED/GREEN proof or a proof-limit note before marking the lane complete
- [ ] Write `handoffs/codex-contracts.md`

### QA Pass 1

- [ ] Review UI behavior and user flow
- [ ] Verify acceptance criteria from `eval.md`
- [ ] Write `handoffs/claude-qa-pass-1.md`

### QA Pass 2

- [ ] Review regressions and implementation edges
- [ ] Run targeted validation commands
- [ ] Write `handoffs/codex-qa-pass-2.md`

## Validation

- [ ] `bun format && bun lint`
- [ ] `bun run test`
- [ ] `VITE_CHAIN_ID=11155111 bun run build`
