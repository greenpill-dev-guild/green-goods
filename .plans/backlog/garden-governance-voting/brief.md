# Garden Governance and Voting

**Slug**: `garden-governance-voting`
**Stage**: `backlog`
**Priority**: `p2`
**Created**: `2026-12-11`
**Linear**: [Garden Governance and Voting](https://linear.app/green-goods/project/garden-governance-and-voting-687ca280d3c4) (P-PRD-38). No parent issue until execution is accepted.

## Problem

Each garden has a community with two signal pools where members hold conviction votes, plus the GOODS token behind them. Since [PRD-917](https://linear.app/green-goods/issue/PRD-917) these surfaces are hidden on purpose; contracts, balances and data are kept. Live reads on 21 November 2026 show that turning them back on would fail today:

- No signal pool has an arbitrator. All 38 pools across the 19 live gardens revert `ArbitratorNotSet` when a proposal is created, and the GardensModule creates every new pool with `arbitrator: address(0)` ([PRD-1585](https://linear.app/green-goods/issue/PRD-1585)).
- In seven gardens neither pool is enabled in the community, so `activatePoints` reverts `StrategyDisabled()` ([PRD-1581](https://linear.app/green-goods/issue/PRD-1581)). The Dignity Project's pools also need conviction-sync authorization after the Hats module upgrade.
- There is no supported way for a garden to fund a member's registration: the Arbitrum root community exposes self-registration only ([PRD-916](https://linear.app/green-goods/issue/PRD-916)).
- Voting power after a role is removed needs a live check ([PRD-1699](https://linear.app/green-goods/issue/PRD-1699)), and stewards cannot yet retry a failed conviction sync ([PRD-1596](https://linear.app/green-goods/issue/PRD-1596)), see a member's missing inherited roles flagged on their row ([PRD-979](https://linear.app/green-goods/issue/PRD-979)) or remove several roles in one signature ([PRD-1583](https://linear.app/green-goods/issue/PRD-1583)).

Nothing is lost while governance stays hidden. These are the preconditions for bringing it back.

## Desired Outcome

- A garden member can register, activate voting points, create a proposal and support it, with voting power that follows their Hats roles.
- A steward can see and repair a member's governance state without a support call.
- New gardens start with governance configured, so the fixes are not repeated per garden.
- Governance comes back only through an explicit, approved rollout. Fixing a precondition never re-enables it as a side effect.

## Scope Notes

- In scope: the arbitrator and pool-enabling Safe batches, the GardensModule default for new gardens, garden-funded registration, steward repair flows, and the restoration rollout and its QA.
- Out of scope: protocol custody (its own project), grant or Safe transaction proposals, commitment-pool transactions, and any delegated-voting model, which needs its own design decision first.

## Success Signal

On a fork of the deployed contracts, and then live after approval, a member of each pilot garden registers, activates points, creates a proposal and supports it, and losing a role removes that support.
