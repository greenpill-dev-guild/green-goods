// Scenarios for funder and settlement read cases: endowment positions, a checkout receipt, and
// disbursements the Hub reviews before sending. See qa-scenarios.ts for the indexer-only
// scenarios, tests/fixtures/qa-injection-chain.ts for contract reads and
// tests/fixtures/qa-injection-receipt.ts for the agent's funding receipt. Each scenario starts
// from real QA records and says in its summary what it pretends.
import type { Abi } from "viem";
import gardenAccountAbi from "../../packages/contracts/abis/GardenAccount.json";
import poolingAbi from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import settlementAbi from "../../packages/contracts/abis/ISettlementModule.json";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { getCampaignCookieJarPayoutAsset } from "../../packages/shared/src/utils/cookie-jar-campaign";
import { OCTANT_VAULT_ABI } from "../../packages/shared/src/utils/blockchain/abis/octant";
import { getOctantVaultCampaigns } from "../../packages/shared/src/modules/vault-crowdfunding/copy";
import type { PublicFundingReceipt } from "../../packages/shared/src/public-contracts/funding-types";
import {
  DEFAULT_WITHDRAW_MAX_LOSS_BPS,
  getVaultAssetDecimals,
  getVaultAssetSymbol,
} from "../../packages/shared/src/utils/blockchain/vaults";
import type { ChainRead, ChainReads } from "../fixtures/qa-injection-chain";
import type { ReceiptPart } from "../fixtures/qa-injection-receipt";
import type { ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";
import { keptPromise } from "./qa-scenarios-chain";

type Hex = `0x${string}`;

const ZERO = "0x0000000000000000000000000000000000000000";
const ZERO_HASH = `0x${"0".repeat(64)}`;
const ARBITRUM = 42161;

/** The receipt PUB-051 opens when it runs against injected state: no secret, only a name. */
export const INJECTED_RECEIPT = {
  intentId: "qa-injected-endowment-receipt",
  token: "qa-injected-receipt-token",
} as const;

function account(ctx: ScenarioContext, role: "steward" | "gardener"): Hex {
  const address = ctx.signers[role];
  if (!address) throw new Error(`The profile names no QA ${role}.`);
  return address.toLowerCase() as Hex;
}

interface GardenVaultRow {
  vaultAddress: string;
  asset: string;
}

/** The QA garden's vaults, oldest first, with a stablecoin vault ahead of the rest. */
async function gardenVaults(ctx: ScenarioContext): Promise<GardenVaultRow[]> {
  const { GardenVault: vaults } = await ctx.query<{ GardenVault: GardenVaultRow[] }>(
    `query QaFundsVaults($chain: Int!, $garden: String!) {
      GardenVault(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}}, order_by: {createdAt: asc}) { vaultAddress asset }
    }`,
    { chain: ctx.chainId, garden: ctx.garden.toLowerCase() }
  );
  if (!vaults.length) throw new Error("The QA garden has no endowment vault.");
  const stable = (row: GardenVaultRow) =>
    /^(DAI|USDC|USDT)$/.test(getVaultAssetSymbol(row.asset, ctx.chainId)) ? 0 : 1;
  return [...vaults].sort((a, b) => stable(a) - stable(b));
}

const vaultRead = (
  vaultAddress: string,
  functionName: string,
  args: readonly unknown[],
  result: unknown,
  chainId?: number
): ChainRead => ({
  ...(chainId ? { chainId } : {}),
  address: vaultAddress,
  abi: OCTANT_VAULT_ABI as unknown as Abi,
  functionName,
  args,
  result,
});

/**
 * DOCS-026: the QA steward, as a funder, holds 25 of the stablecoin in the QA garden's vault, all
 * of it withdrawable, and 0.05 shares of the first campaign vault, all of them redeemable. The
 * garden position is a copy of one of the vault's real deposits; both vaults answer the steward's
 * balance and limits from the scenario.
 */
const funderWithTwoPositions: ScenarioBuilder = async (ctx) => {
  const funder = account(ctx, "steward");
  const [vault] = await gardenVaults(ctx);
  const garden = ctx.garden.toLowerCase();
  const { VaultDeposit: deposits } = await ctx.query<{ VaultDeposit: { id: string }[] }>(
    `query QaFundsDeposit($chain: Int!, $garden: String!) {
      VaultDeposit(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}}, order_by: {id: asc}, limit: 1) { id }
    }`,
    { chain: ctx.chainId, garden }
  );
  const template = deposits[0];
  if (!template) throw new Error("The QA garden's vaults hold no deposit to copy.");
  const decimals = getVaultAssetDecimals(vault.asset, ctx.chainId);
  const symbol = getVaultAssetSymbol(vault.asset, ctx.chainId);
  const amount = 25n * 10n ** BigInt(decimals);
  const vaultAddress = vault.vaultAddress.toLowerCase();

  const campaign = getOctantVaultCampaigns().find(
    (entry) => entry.vault?.chainId && entry.vault.vaultAddress && entry.vault.asset?.symbol
  );
  if (!campaign?.vault?.vaultAddress || !campaign.vault.chainId)
    throw new Error("No campaign vault in the manifest names its chain and address.");
  const shares = 5n * 10n ** BigInt((campaign.vault.vaultDecimals ?? 18) - 2);
  const campaignChain = campaign.vault.chainId;
  const campaignVault = campaign.vault.vaultAddress;
  const maxLoss = DEFAULT_WITHDRAW_MAX_LOSS_BPS;

  const chain: ChainReads = {
    chainId: ctx.chainId,
    reads: [
      vaultRead(vaultAddress, "balanceOf", [funder], amount),
      vaultRead(vaultAddress, "maxWithdraw", [funder, maxLoss, []], amount),
      vaultRead(campaignVault, "balanceOf", [funder], shares, campaignChain),
      vaultRead(campaignVault, "convertToAssets", [shares], shares, campaignChain),
      vaultRead(campaignVault, "maxRedeem", [funder, maxLoss, []], shares, campaignChain),
    ],
  };
  return {
    summary: `The QA steward holds 25 ${symbol} in the QA garden's vault and 0.05 shares of the ${campaign.displayName} campaign vault, all withdrawable now`,
    rows: [
      {
        entity: "VaultDeposit",
        from: { id: template.id },
        set: {
          id: `${ctx.chainId}-${vaultAddress}-${funder}`,
          chainId: ctx.chainId,
          garden,
          asset: vault.asset.toLowerCase(),
          vaultAddress,
          depositor: funder,
          shares: amount.toString(),
          totalDeposited: amount.toString(),
          totalWithdrawn: "0",
        },
      },
    ],
    extensions: { chain },
  };
};

/**
 * PUB-051: a funded checkout receipt for an endowment of 25 USD to the QA garden, paid by the
 * garden vault's newest real deposit. The agent's receipt store is the only thing pretended.
 */
const fundedEndowmentReceipt: ScenarioBuilder = async (ctx) => {
  const garden = ctx.garden.toLowerCase();
  const data = await ctx.query<{
    Garden: { id: string; name: string; location: string }[];
    VaultEvent: {
      txHash: string;
      actor: string;
      amount: string;
      asset: string;
      vaultAddress: string;
      timestamp: number;
    }[];
  }>(
    `query QaFundsReceipt($chain: Int!, $garden: String!, $gardenId: String!) {
      Garden(where: {chainId: {_eq: $chain}, id: {_ilike: $gardenId}}, limit: 1) { id name location }
      VaultEvent(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, eventType: {_eq: DEPOSIT}}, order_by: {timestamp: desc}, limit: 1) {
        txHash actor amount asset vaultAddress timestamp
      }
    }`,
    { chain: ctx.chainId, garden, gardenId: ctx.garden }
  );
  const record = data.Garden[0];
  const deposit = data.VaultEvent[0];
  if (!record?.name) throw new Error("The QA garden is not indexed with a name.");
  if (!deposit) throw new Error("The QA garden's vaults hold no deposit to pay a receipt.");
  const receipt: PublicFundingReceipt = {
    id: INJECTED_RECEIPT.intentId,
    status: "funded",
    garden: { id: record.id, name: record.name, location: record.location || undefined },
    destination: { type: "vault", address: deposit.vaultAddress as Hex },
    fundingIntent: "endow",
    amount: {
      amountUsd: "25.00",
      token: deposit.asset as Hex,
      chainId: ctx.chainId,
      fundedAssetAmount: deposit.amount,
    },
    fundingTxHash: deposit.txHash,
    receiverAddress: deposit.actor as Hex,
    updatedAt: new Date(deposit.timestamp * 1000).toISOString(),
    appManagementCta: "manage_endowments",
    managementUrl: "/fund?manage=endowments",
  };
  const part: ReceiptPart = { ...INJECTED_RECEIPT, receipt };
  return {
    summary: `The agent holds a funded checkout receipt endowing ${record.name} with 25 USD, paid by the garden vault's newest real deposit`,
    extensions: { receipt: part },
  };
};

/** The fields a disbursement only carries once it has been sent, cleared for a queued one. */
const UNSENT = {
  state: "QUEUED",
  attempt: 0,
  executionKey: null,
  commandMessageId: null,
  dispatchedAt: null,
  celoExecutionTx: null,
  acknowledgmentMessageId: null,
  confirmedAt: null,
  failureCode: null,
  cancelledFromState: null,
  batchId: null,
  batchEntityId: null,
  reasonCID: null,
} as const;

function arbitrumOnly(ctx: ScenarioContext): void {
  if (ctx.chainId !== ARBITRUM)
    throw new Error("This scenario reads the Arbitrum deployment; the run is on another chain.");
}

/**
 * ADM-156: the protocol Safe has queued one more transfer to the QA garden, a copy of its real
 * earlier transfer there with a new number, and the QA steward is a steward of the protocol
 * garden. Celo's route, limits, balance and fee quote stay real, so the row is offered for
 * dispatch only if the real Safe could send it.
 */
const queuedProtocolTransfer: ScenarioBuilder = async (ctx) => {
  arbitrumOnly(ctx);
  const steward = account(ctx, "steward");
  const garden = ctx.garden.toLowerCase();
  const data = await ctx.query<{
    Disbursement: { id: string; disbursementId: string; executorGarden: string }[];
    latest: { disbursementId: string }[];
  }>(
    `query QaFundsProtocolTransfer($chain: Int!, $garden: String!) {
      Disbursement(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, kind: {_eq: FUNDING}}, order_by: {disbursementId: desc}, limit: 1) {
        id disbursementId executorGarden
      }
      latest: Disbursement(where: {chainId: {_eq: $chain}}, order_by: {disbursementId: desc}, limit: 1) { disbursementId }
    }`,
    { chain: ctx.chainId, garden }
  );
  const earlier = data.Disbursement[0];
  if (!earlier) throw new Error("The protocol has never sent the QA garden a transfer to copy.");
  const root = earlier.executorGarden.toLowerCase();
  const { Garden: gardens } = await ctx.query<{
    Garden: { id: string; operators: string[] }[];
  }>(
    `query QaFundsProtocolGarden($chain: Int!, $root: String!) {
      Garden(where: {chainId: {_eq: $chain}, id: {_ilike: $root}}, limit: 1) { id operators }
    }`,
    { chain: ctx.chainId, root }
  );
  const protocol = gardens[0];
  if (!protocol) throw new Error("The protocol garden is not indexed.");
  const id = BigInt(data.latest[0]?.disbursementId ?? "0") + 9100n;
  const now = Math.floor(Date.now() / 1000);
  const chain: ChainReads = {
    chainId: ctx.chainId,
    reads: [
      {
        address: root,
        abi: gardenAccountAbi as Abi,
        functionName: "isOperator",
        args: [steward],
        result: true,
      },
    ],
  };
  return {
    summary: `The protocol Safe has queued transfer #${id} to the QA garden, a copy of its real transfer #${earlier.disbursementId}, and the QA steward stewards the protocol garden`,
    overlays: [
      {
        entity: "Garden",
        key: { chainId: ctx.chainId, id: protocol.id },
        set: {
          operators: protocol.operators.some((entry) => entry.toLowerCase() === steward)
            ? protocol.operators
            : [...protocol.operators, steward],
        },
      },
    ],
    rows: [
      {
        entity: "Disbursement",
        from: { id: earlier.id },
        set: {
          ...UNSENT,
          id: `${ctx.chainId}-${id}`,
          disbursementId: id.toString(),
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
    extensions: { chain },
  };
};

const settlementRead = (functionName: string, args: unknown[], result: unknown): ChainRead => ({
  address: deployment.settlementModule,
  abi: settlementAbi as Abi,
  functionName,
  args,
  result,
});

/**
 * ADM-123: a Kept promise of the QA pool pays its contributor 0.5 G$ through a finalized payout
 * plan whose one disbursement is prepared and queued, not yet sent. The QA garden's real Celo
 * route and Safe fund it. The Hub reads the plan and the disbursement from the chain and the
 * queued row from the indexer, so both say the same.
 */
const queuedContributorPayout: ScenarioBuilder = async (ctx) => {
  arbitrumOnly(ctx);
  const { row, contributor } = await keptPromise(ctx);
  const payer = row.payerGarden!.toLowerCase();
  const data = await ctx.query<{
    SettlementAccount: { account: string; active: boolean }[];
    Disbursement: { id: string }[];
    latest: { disbursementId: string }[];
  }>(
    `query QaFundsPayout($chain: Int!, $account: String!) {
      SettlementAccount(where: {id: {_eq: $account}}) { account active }
      Disbursement(where: {chainId: {_eq: $chain}, kind: {_eq: CONTRIBUTOR_CONSIDERATION}}, order_by: {disbursementId: desc}, limit: 1) { id }
      latest: Disbursement(where: {chainId: {_eq: $chain}}, order_by: {disbursementId: desc}, limit: 1) { disbursementId }
    }`,
    { chain: ctx.chainId, account: `${ctx.chainId}-${payer}` }
  );
  const safe = data.SettlementAccount[0];
  if (!safe?.active) throw new Error("The paying garden has no active settlement account.");
  const template = data.Disbursement[0];
  if (!template) throw new Error("No contributor payout has ever been indexed to copy.");
  const asset = getCampaignCookieJarPayoutAsset(42220, "gooddollar");
  if (!asset?.address) throw new Error("No G$ token is configured on Celo.");
  const gDollar = asset.address.toLowerCase();
  const amount = 5n * 10n ** BigInt(asset.decimals - 1);
  const id = BigInt(row.commitmentId);
  const plan = BigInt(data.latest[0]?.disbursementId ?? "0") + 9200n;
  const disbursement = plan + 1n;
  const at = BigInt(row.updatedAt);
  const now = Math.floor(Date.now() / 1000);
  const chain: ChainReads = {
    chainId: ctx.chainId,
    reads: [
      {
        address: deployment.commitmentPoolingModule,
        abi: poolingAbi as Abi,
        functionName: "getCommitment",
        args: [id],
        set: { consideration: { rail: 2, token: gDollar, amount } },
      },
      settlementRead("payoutPlanOfCommitment", [id], plan),
      settlementRead("getPayoutPlan", [plan], {
        commitmentId: id,
        providerGarden: row.providerGarden ?? ZERO,
        payerGarden: payer,
        source: ZERO,
        token: gDollar,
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
        confirmedPayoutCount: 0,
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
      // PayoutPlanStatus.Pending.
      settlementRead("payoutPlanStatus", [plan], 1),
      settlementRead("payoutContributors", [plan], [contributor]),
      settlementRead("contributorPayoutOf", [plan, contributor], {
        contributor,
        recognitionWeightBps: 10_000,
        paymentWeightBps: 10_000,
        amount,
        recipient: contributor,
        disbursementId: disbursement,
      }),
      // DisbursementState.Queued, of kind ContributorConsideration, never sent.
      settlementRead("getDisbursement", [disbursement], {
        commitmentId: id,
        payoutPlanId: plan,
        contributor,
        garden: payer,
        executorGarden: payer,
        kind: 0,
        fundingRoute: 0,
        source: safe.account.toLowerCase(),
        recipient: contributor,
        token: gDollar,
        amount,
        state: 1,
        batchId: 0n,
        reasonCID: "",
        attempt: 0,
        executionKey: ZERO_HASH,
        commandMessageId: ZERO_HASH,
        dispatchedAt: 0n,
        confirmedAt: 0n,
        acknowledgmentMessageId: ZERO_HASH,
        failureCode: 0,
        cancelledFromState: 0,
      }),
    ],
  };
  return {
    summary: `Kept promise ${row.commitmentId} pays its contributor 0.5 G$ through finalized payout plan ${plan}, whose disbursement #${disbursement} is queued and not yet sent`,
    overlays: [
      {
        entity: "Commitment",
        key: { chainId: ctx.chainId, commitmentId: row.commitmentId },
        set: {
          considerationRail: "CELO_SETTLEMENT",
          considerationAmount: amount.toString(),
          considerationToken: gDollar,
          payoutPlanId: plan.toString(),
        },
      },
    ],
    rows: [
      {
        entity: "Disbursement",
        from: { id: template.id },
        set: {
          ...UNSENT,
          id: `${ctx.chainId}-${disbursement}`,
          disbursementId: disbursement.toString(),
          garden: payer,
          gardenId: payer,
          executorGarden: payer,
          executorGardenId: payer,
          commitmentId: row.commitmentId,
          commitmentEntityId: `${ctx.chainId}-${row.commitmentId}`,
          payoutPlanId: plan.toString(),
          payoutPlanEntityId: `${ctx.chainId}-${plan}`,
          contributor,
          contributorEntityId: contributor,
          kind: "CONTRIBUTOR_CONSIDERATION",
          fundingRoute: "NONE",
          source: safe.account.toLowerCase(),
          recipient: contributor,
          token: gDollar,
          amount: amount.toString(),
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
    extensions: { chain },
  };
};

export const FUNDS_SCENARIOS: Record<string, ScenarioBuilder> = {
  "DOCS-026": funderWithTwoPositions,
  "PUB-051": fundedEndowmentReceipt,
  "ADM-123": queuedContributorPayout,
  "ADM-156": queuedProtocolTransfer,
};
