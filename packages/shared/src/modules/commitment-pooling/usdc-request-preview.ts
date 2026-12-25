import { type Hex, maxUint256, zeroAddress } from "viem";
import type { Address } from "../../types/domain";
import { compareAddresses } from "../../utils/blockchain/address";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import { type RewardLeg, rewardUsdcToken } from "./reward-legs";
import {
  gardenRewardPayment,
  rewardLegShares,
  rewardPayerShareId,
  rewardSharesOwed,
} from "./reward-payer";
import { hashRecognitionSnapshot, type RecognitionEntryInput } from "./settlement";
import type { CommitmentContributorRecord, CommitmentReadModel } from "./types-core";

interface UsdcRequestTerms {
  rewardVersion: number;
  request: Pick<
    CommitmentReadModel,
    | "chainId"
    | "direction"
    | "payerGarden"
    | "considerationRail"
    | "considerationSource"
    | "considerationToken"
    | "considerationAmount"
  >;
}

/**
 * The recognition roster a USDC-only Request's reward is split by, as the index holds it: active
 * contributors with credited work and a recognition weight, in address order. The deployed module
 * validates it before any share is offered. Its own page and the Pool tab's payment of several
 * promises read it here, so both compute the same shares.
 */
export function usdcRequestRecognitionEntries(
  contributors: readonly Pick<
    CommitmentContributorRecord,
    "active" | "approvedWorkCredits" | "evidenceCredits" | "recognitionWeightBps" | "contributor"
  >[]
): RecognitionEntryInput[] {
  return contributors
    .flatMap((row) =>
      row.active &&
      row.approvedWorkCredits + row.evidenceCredits > 0 &&
      row.recognitionWeightBps !== null
        ? [{ contributor: row.contributor, recognitionWeightBps: row.recognitionWeightBps }]
        : []
    )
    .sort((a, b) => a.contributor.toLowerCase().localeCompare(b.contributor.toLowerCase()));
}

/** Read one declared Request reward, before there is a contributor roster or any payout. */
export function previewUsdcRequestTerms({ rewardVersion, request }: UsdcRequestTerms) {
  const { chainId, considerationAmount: amount } = request;
  if (
    rewardVersion !== 2 ||
    chainId !== 42161 ||
    request.direction !== "REQUEST" ||
    request.considerationRail !== "ARBITRUM_EXTERNAL" ||
    typeof amount !== "bigint" ||
    amount <= 0n ||
    amount > maxUint256
  ) {
    return null;
  }

  const payment = gardenRewardPayment(chainId, request.payerGarden);
  const token = rewardUsdcToken(chainId);
  if (
    !payment ||
    !token ||
    !compareAddresses(payment.safe, request.considerationSource) ||
    !compareAddresses(payment.token, request.considerationToken)
  ) {
    return null;
  }

  const leg: RewardLeg = {
    rail: "garden-safe",
    chainId,
    token: token.address,
    symbol: token.symbol,
    decimals: token.decimals,
    amount,
    usdCentsAsSet: null,
  };
  return { leg, safe: payment.safe };
}

/**
 * The recognition hash comes from validateRecognitionSnapshot for this fulfilled
 * Request. Matching it binds the supplied rows to that result. paidBy supplies
 * recorded RewardPayer reads: zero for unpaid, undefined for unknown.
 */
export function previewUsdcRequest(
  input: UsdcRequestTerms & {
    request: Pick<CommitmentReadModel, "commitmentId" | "onchainState" | "counterpartyKind"> & {
      considerationPaid: CommitmentReadModel["considerationPaid"];
    };
    entries: readonly RecognitionEntryInput[];
    validatedRecognitionHash: Hex | null;
    paidBy: (shareId: Hex) => Address | undefined;
  }
) {
  const { request, entries, validatedRecognitionHash } = input;
  const { chainId, commitmentId } = request;
  const terms = previewUsdcRequestTerms(input);
  if (
    !terms ||
    request.counterpartyKind !== "INDIVIDUAL" ||
    request.onchainState !== "FULFILLED" ||
    !validatedRecognitionHash ||
    hashRecognitionSnapshot({ chainId, commitmentId, entries }) !== validatedRecognitionHash
  )
    return null;
  const { leg, safe } = terms;
  const contracts = getNetworkContracts(chainId);
  const split = rewardLegShares({
    promiseChainId: chainId,
    promiseModule: contracts.commitmentPoolingModule,
    commitmentId,
    leg,
    recipients: entries.map((entry) => ({
      recipient: entry.contributor,
      weightBps: entry.recognitionWeightBps,
    })),
  });
  // Transfers to the Safe itself, the payer or the token cannot be delivered.
  if (
    !split.length ||
    split.some(({ recipient }) =>
      [safe, contracts.rewardPayer, leg.token, zeroAddress].some((address) =>
        compareAddresses(address, recipient)
      )
    )
  ) {
    return null;
  }

  // An empty payer receipt proves a share is owed only when the promise also rules
  // out an external payment. A whole-promise record cannot identify individual payees.
  const withoutReceipt = request.considerationPaid === false ? null : undefined;
  const shares = split.map((share) => {
    const shareId = rewardPayerShareId(share);
    const by = input.paidBy(shareId);
    return { ...share, shareId, paidBy: by === zeroAddress ? withoutReceipt : by };
  });
  const allSharesResolved = shares.every((share) => share.paidBy !== undefined);
  const owed = allSharesResolved ? rewardSharesOwed(shares, safe) : [];
  const remaining = allSharesResolved ? owed.reduce((sum, share) => sum + share.amount, 0n) : null;
  const needsReconciliation = request.considerationPaid === true && !allSharesResolved;
  return { leg, shares, owed, remaining, safe, needsReconciliation };
}
