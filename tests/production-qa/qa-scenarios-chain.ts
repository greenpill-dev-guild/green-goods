// Scenarios for read cases whose missing state comes from contract reads. See qa-scenarios.ts for
// the indexer-only scenarios and tests/fixtures/qa-injection-chain.ts for the handler. A scenario
// may change indexer records too when the page reads the same state from both, so the two agree.
//
// ADM-051 is here although it needs no contract read: its domain set comes from the indexer's
// GardenDomains record, and this registry is the one its author owns.
import { type Abi, erc20Abi } from "viem";
import settlementAbi from "../../packages/contracts/abis/ISettlementModule.json";
import poolingAbi from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { getCampaignCookieJarPayoutAsset } from "../../packages/shared/src/utils/cookie-jar-campaign";
import type { ChainRead, ChainReads } from "../fixtures/qa-injection-chain";
import type { ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";

const ZERO = "0x0000000000000000000000000000000000000000";
const ZERO_HASH = `0x${"0".repeat(64)}`;
const ARBITRUM = 42161;

function arbitrumOnly(ctx: ScenarioContext): void {
  if (ctx.chainId !== ARBITRUM)
    throw new Error("This scenario reads the Arbitrum deployment; the run is on another chain.");
}

function token(chainId: number, id: "usdc" | "gooddollar") {
  const asset = getCampaignCookieJarPayoutAsset(chainId, id);
  if (!asset?.address) throw new Error(`No ${id} token is configured on chain ${chainId}.`);
  return { address: asset.address.toLowerCase(), decimals: asset.decimals };
}

const settlement = (functionName: string, args: unknown[], result: unknown): ChainRead => ({
  address: deployment.settlementModule,
  abi: settlementAbi as Abi,
  functionName,
  args,
  result,
});

type Fulfilled = {
  commitmentId: string;
  direction: string;
  counterpartyKind: string | null;
  payerGarden: string | null;
  providerGarden: string | null;
  updatedAt: number;
};

/**
 * The QA pool's newest Kept promise that pays its contributors, with its first active contributor.
 * The Confirmed list opens newest first, so it is on the first page.
 */
export async function keptPromise(ctx: ScenarioContext) {
  const { CommitmentPool: pools } = await ctx.query<{ CommitmentPool: { poolId: string }[] }>(
    `query QaChainPool($chain: Int!, $garden: String!) {
      CommitmentPool(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, registrationSeen: {_eq: true}}, order_by: {poolId: asc}) { poolId }
    }`,
    { chain: ctx.chainId, garden: ctx.garden.toLowerCase() }
  );
  const pool = pools[0]?.poolId;
  if (pool === undefined) throw new Error("The QA garden has no registered pool.");
  const { Commitment: kept } = await ctx.query<{ Commitment: Fulfilled[] }>(
    `query QaChainKept($chain: Int!, $pool: numeric!) {
      Commitment(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, creationSeen: {_eq: true}, state: {_eq: FULFILLED}}, order_by: {commitmentId: desc}, limit: 20) {
        commitmentId direction counterpartyKind payerGarden providerGarden updatedAt
      }
    }`,
    { chain: ctx.chainId, pool: String(pool) }
  );
  const candidates = kept.filter(
    (row) =>
      row.payerGarden &&
      row.payerGarden !== ZERO &&
      !(row.direction === "REQUEST" && row.counterpartyKind === "GARDEN")
  );
  const { CommitmentContributor: roster } = await ctx.query<{
    CommitmentContributor: {
      commitmentId: string;
      contributor: string;
      recognitionWeightBps: number | null;
    }[];
  }>(
    `query QaChainRoster($chain: Int!, $ids: [numeric!]!) {
      CommitmentContributor(where: {chainId: {_eq: $chain}, commitmentId: {_in: $ids}, additionSeen: {_eq: true}, active: {_eq: true}}, order_by: {contributor: asc}) {
        commitmentId contributor recognitionWeightBps
      }
    }`,
    { chain: ctx.chainId, ids: candidates.map((row) => String(row.commitmentId)) }
  );
  for (const row of candidates) {
    const member = roster.find((r) => String(r.commitmentId) === String(row.commitmentId));
    if (member) return { row, contributor: member.contributor.toLowerCase() };
  }
  throw new Error("The QA pool has no Kept promise with a payer garden and an active contributor.");
}

export const CHAIN_SCENARIOS: Record<string, ScenarioBuilder> = {
  // A Kept promise priced at 100 G$ whose payout plan the module holds, finalized and paid to its
  // one contributor in one confirmed disbursement. The Hub reads the plan from the chain and the
  // price and plan pointer from both the chain and the indexer.
  "ADM-124": async (ctx) => {
    arbitrumOnly(ctx);
    const { row, contributor } = await keptPromise(ctx);
    const id = BigInt(row.commitmentId);
    const plan = 9001n;
    const disbursement = 9002n;
    const gDollar = token(42220, "gooddollar");
    const amount = 100n * 10n ** BigInt(gDollar.decimals);
    const at = BigInt(row.updatedAt);
    const payer = row.payerGarden!.toLowerCase();
    const chain: ChainReads = {
      chainId: ctx.chainId,
      reads: [
        {
          address: deployment.commitmentPoolingModule,
          abi: poolingAbi as Abi,
          functionName: "getCommitment",
          args: [id],
          set: { consideration: { rail: 2, token: gDollar.address, amount } },
        },
        settlement("payoutPlanOfCommitment", [id], plan),
        settlement("getPayoutPlan", [plan], {
          commitmentId: id,
          providerGarden: row.providerGarden ?? ZERO,
          payerGarden: payer,
          source: ZERO,
          token: gDollar.address,
          payoutKind: 0,
          declaredAmount: amount,
          gardenRetainedAmount: 0n,
          contributorPayoutTotal: amount,
          beneficiaryGarden: ZERO,
          beneficiaryRecipient: ZERO,
          beneficiaryAmount: 0n,
          beneficiaryDisbursementId: 0n,
          recognitionContributorCount: 1,
          payablePayoutCount: 1,
          preparedPayoutCount: 1,
          confirmedPayoutCount: 1,
          failedPayoutCount: 0,
          cancelledPayoutCount: 0,
          paymentSnapshotVersion: 1,
          recognitionSnapshotHash: ZERO_HASH,
          paymentSnapshotHash: ZERO_HASH,
          contributorOrder: [contributor],
          latestEditReasonCID: "",
          finalized: true,
          createdAt: at,
          finalizedAt: at,
        }),
        // PayoutPlanStatus.COMPLETE.
        settlement("payoutPlanStatus", [plan], 3),
        settlement("payoutContributors", [plan], [contributor]),
        settlement("contributorPayoutOf", [plan, contributor], {
          contributor,
          recognitionWeightBps: 10_000,
          paymentWeightBps: 10_000,
          amount,
          recipient: contributor,
          disbursementId: disbursement,
        }),
        // DisbursementState.CONFIRMED, of kind CONTRIBUTOR_CONSIDERATION.
        settlement("getDisbursement", [disbursement], {
          commitmentId: id,
          payoutPlanId: plan,
          contributor,
          garden: payer,
          executorGarden: payer,
          kind: 0,
          fundingRoute: 0,
          source: ZERO,
          recipient: contributor,
          token: gDollar.address,
          amount,
          state: 3,
          batchId: 0n,
          reasonCID: "",
          attempt: 1,
          executionKey: ZERO_HASH,
          commandMessageId: ZERO_HASH,
          dispatchedAt: at,
          confirmedAt: at,
          acknowledgmentMessageId: ZERO_HASH,
          failureCode: 0,
          cancelledFromState: 0,
        }),
      ],
    };
    return {
      summary: `Kept promise ${row.commitmentId} is priced at 100 G$ and paid through payout plan ${plan}, finalized, with one confirmed disbursement to its contributor`,
      overlays: [
        {
          entity: "Commitment",
          key: { chainId: ctx.chainId, commitmentId: row.commitmentId },
          set: {
            considerationRail: "CELO_SETTLEMENT",
            considerationAmount: amount.toString(),
            considerationToken: gDollar.address,
            payoutPlanId: plan.toString(),
          },
        },
      ],
      extensions: { chain },
    };
  },

  // The QA garden keeps one of the domains it really has, the lowest; every other field stays real.
  "ADM-051": async (ctx) => {
    const { GardenDomains: rows } = await ctx.query<{
      GardenDomains: { id: string; domainMask: number }[];
    }>(
      `query QaChainDomains($chain: Int!, $garden: String!) {
        GardenDomains(where: {chainId: {_eq: $chain}, garden: {_ilike: $garden}}) { id domainMask }
      }`,
      { chain: ctx.chainId, garden: ctx.garden }
    );
    const real = rows[0];
    if (!real || !real.domainMask) throw new Error("The QA garden has no domains to narrow.");
    const kept = real.domainMask & -real.domainMask;
    return {
      summary: `The QA garden has exactly one domain (mask ${kept}, from ${real.domainMask})`,
      overlays: [{ entity: "GardenDomains", key: { id: real.id }, set: { domainMask: kept } }],
    };
  },

  // The steward's wallet holds 25 USDC on the run's chain; every other balance stays real.
  "PWA-072": async (ctx) => {
    const steward = ctx.signers.steward;
    if (!steward) throw new Error("The profile names no QA steward.");
    const usdc = token(ctx.chainId, "usdc");
    const chain: ChainReads = {
      chainId: ctx.chainId,
      reads: [
        {
          address: usdc.address,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [steward as `0x${string}`],
          result: 25n * 10n ** BigInt(usdc.decimals),
        },
      ],
    };
    return { summary: "The QA steward's wallet holds 25 USDC", extensions: { chain } };
  },
};
