# Voucher go-live packet on Gnosis (PRD-1100), 7 December 2026

This packet takes the Tech and Sun voucher pilot live on Gnosis. It holds the TAS pool steps rehearsed
on 23 November and the upgrade of both Gnosis voucher endpoints (the escrow and the reward adapter) to
the code merged in #1991 (PRD-1598, standing issuer approval) and #1992 (PRD-1599, deposit with the
booking). Nothing in it is signed or sent. Signatures, activation, the indexer and app pins and the
smoke checks come after the 2.1.0 cut.

## What is committed

| File | What it holds |
| --- | --- |
| `packages/contracts/config/clc-garden-exchanges.json` | The TAS pool manifest, now filled: deployer `0xFBAf…6ad6` at nonce 31, TSV at a 1:1 price (`1000000`), a 20 TSV holding cap and 10 TSV of stock. The approval references and digests stay pending. |
| `packages/contracts/config/voucher-golive-packet.json` | The whole-packet manifest: the reserve's 340 TSV mint and 340 TSV reward allowance, the endpoint upgrade (deployer nonce 37, the AccessManager, the Green Goods Safe and its 24-hour delay, both endpoints and their live implementations), and the reserve policy pin. |
| `packages/contracts/deployments/tx-plans/100-voucher-golive-packet.json` | The ordered transactions, expanded from the two manifests by `script/utils/voucher-golive-packet.ts`. A test fails if this file and the manifests disagree. |
| `packages/contracts/test/fork/GnosisVoucherGoLivePacket.t.sol` | The fork rehearsal. It replays that file on Gnosis, in the `gnosis-vouchers` fork shard. |
| [`tsv-reserve-policy.draft.json`](tsv-reserve-policy.draft.json) | The reserve policy document, with both ceilings still blank. |

## The order

1. **Deployer: six TAS pool factory calls** (nonces 31 to 36), unchanged from the rehearsed plan.
2. **Deployer: three implementations** (nonces 37 to 39): `VoucherEscrowLib`, then the new
   `GnosisVoucherEscrow` linked to it and to the live `VoucherRedemptionTransfers`, then the new
   `GnosisVoucherAdapter`. Their bytes come from the production build at the approved commit.
3. **TAS Safe, one batch:** mint 340 TSV to the reserve, register TSV, set its 20 TSV cap and 1:1
   price, seal the pool, approve and deposit 10 TSV of stock. This leaves 340 TSV in the reserve
   and 360 TSV in supply.
4. **TAS Safe, its own batch:** set the reward adapter's TSV allowance to 340 TSV. This used to be
   the last call of step 3. It is split out because a raise stays refused until the published
   policy states the reward allowance ceiling (decided 7 December), and 340 TSV has to sit at or
   below that ceiling. If Afo sets a lower ceiling, this step changes before anyone signs it.
5. **Green Goods Safe, day 0:** schedule on the AccessManager `scheduleUpgrade` and `upgradeTo` for
   each endpoint, and `unpause` for both.
6. **Green Goods Safe, at least 24 hours later and before 8 days have passed:** pause both
   endpoints, run the four scheduled upgrade calls, then resume both.

## How this first upgrade is scheduled

#1992 set the endpoints' `UPGRADE_DELAY` to 24 hours, but that constant lives in the new code. The
live implementations still say 0, so this upgrade can call `scheduleUpgrade` and `upgradeTo` back to
back, inside step 6. Every later upgrade waits the endpoints' own 24 hours.

A separate delay applies on top of that. Both endpoints are owned by the Green Goods AccessManager
(`0xfBf0…4e66`). Read on 7 December, the Safe holds the admin role with a 24-hour execution delay on
`scheduleUpgrade`, `upgradeTo`, `upgradeToAndCall`, `cancelUpgrade` and `unpause`. `pause` sits in
role 1 with no delay. So the Safe schedules the delayed calls in step 5 and executes them in step 6.
The AccessManager drops a scheduled call 7 days after it becomes executable, which gives step 6 a
window from 24 hours to 8 days after step 5.

The endpoints refuse an upgrade unless they are paused, so step 6 pauses first. Both endpoints are
live today. Step 6 resumes them in the same transaction, which keeps the route's current state. If
Afo wants them to stay paused until activation, drop the two resume calls from steps 5 and 6.

## The reserve policy

The Hub reads the policy through Shared's `parseVoucherReservePolicy` (PRD-1671). The document is
version 1:

```json
{
  "version": 1,
  "kind": "green-goods:voucher-reserve-policy",
  "chainId": 100,
  "token": "0xB89300F212fcbdF3D5b73eADE290b3c0d6292143",
  "issuer": "0x9BE5f0D6B95Ea3735df71023F5dFED53b4c1aABf",
  "decimals": 6,
  "ceiling": "<issuance ceiling in base units>",
  "allowanceCeiling": "<reward allowance ceiling in base units>"
}
```

- `decimals` must equal TSV's 6, so a document written in whole vouchers can't pass as base units.
- Both ceilings are decimal strings in base units. 340 TSV is `"340000000"`.
- `ceiling` is the issuance ceiling. It has to cover the 360 TSV supply after step 3.
- `allowanceCeiling` is the reward allowance ceiling, a separate number. It has to cover step 4's
  340 TSV.

To publish: fill both ceilings, host the exact bytes at an HTTPS address, and take the keccak256 of
those bytes. Put the four values into `reservePolicy` in `config/voucher-golive-packet.json`, then
regenerate the plan. The packet checks both ceilings against the mint and the allowance. The Hub
pin (`reservePolicy` on the TSV asset in `service-access-live-config.ts`) comes with the app pins
after the cut. The draft's blank ceilings fail the Hub parser, so the draft can't be published by
mistake.

## Regenerate and rehearse

After any manifest change, from `packages/contracts`:

```sh
bun -e 'import { writeFileSync } from "node:fs"; import clc from "./config/clc-garden-exchanges.json"; import packet from "./config/voucher-golive-packet.json"; import { buildVoucherGoLivePlan, VOUCHER_GOLIVE_PLAN } from "./script/utils/voucher-golive-packet"; writeFileSync(VOUCHER_GOLIVE_PLAN, `${JSON.stringify(buildVoucherGoLivePlan(packet, clc), null, 2)}\n`);'
bun run test --suite script -- script/utils/voucher-golive-packet.test.ts
```

The fork rehearsal needs a Gnosis RPC, which the dev machine does not have. It runs in the
`gnosis-vouchers` shard of the contracts workflow (`operation: fork-readiness`). Its setUp checks
the live state the packet was planned against: the deployer's nonce, both live implementations and
their runtime hashes, the zero `UPGRADE_DELAY`, the AccessManager's ownership and the Safe's delay,
and TSV's supply and reserve. If any of these drift before go-live, replan and move the pinned
block. Don't adapt the test to the drift.

## Still pending

- **Afo, with Tech and Sun (COM-46):** the reward allowance ceiling and the issuance ceiling, then
  the published policy's HTTPS reference and digest.
- **Tech and Sun (COM-46):** confirmation of the listing's price, cap and stock, with the pool policy
  and TSV listing approval references and digests. A change here means replanning.
- **Before planning at the approved commit:** re-read the deployer's nonce. The deployer is the
  existing Gnosis release deployer, `0xFBAf…6ad6`. Any send from it before then moves every
  nonce in the packet.
- **After the broadcast (out of scope here):** move the route pins in `service-access-live-config.ts`
  (`destination.implementation` and `walletState.adapter.implementation`) to the new implementations
  and runtime hashes, add the TAS pool to the indexer, and run the smoke checks.

## Fork readback

Recorded in the PR that adds this packet, from the contracts workflow's `gnosis-vouchers` shard.
