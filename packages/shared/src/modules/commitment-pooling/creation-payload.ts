/**
 * Composer answers to a creation payload
 *
 * The one translation from what a person filled in to the payload the
 * contract takes. Keeping it here rather than in a view is what stops the two
 * directions drifting apart: an Offer and a Request differ by one enum and by
 * who ends up confirming, and every other field is identical. Two hand-built
 * payloads in two components is how they stop being identical. The composer
 * re-exports it, so its callers import it from the form they fill.
 *
 * @module modules/commitment-pooling/creation-payload
 */

import { arbitrum } from "viem/chains";
import type { CommitmentComposerValues } from "../../hooks/commitment-pooling/useCommitmentComposerForm";
import { SETTLEMENT_ENABLED } from "../../config/app";
import type { Address } from "../../types/domain";
import { parseUsdCents, usdCentsToGoodDollarWei } from "../wallet/good-dollar-price";
import { CONSIDERATION_RAIL_ORDINAL, type CommitmentCreationPayload } from "./job-types";
import { gardenRewardPayment } from "./reward-payer";
import { parseUsdcRewardAmount, rewardLegAmountMatchesDollars } from "./reward-legs";
import {
  buildCommitmentMetadata,
  COMMITMENT_REWARD_RECORD_VERSION,
  type CommitmentDisplayGroup,
  type CommitmentRewardLegRecord,
  type CommitmentRewardRecord,
} from "./metadata";

/** ICommitmentPoolingModule enum ordinals. */
const DIRECTION = { OFFER: 0, REQUEST: 1 } as const;
const COMMITMENT_TYPE = { DOMAIN_IMPACT: 0, SUPPORT_SERVICE: 1, SEASON_CAMPAIGN: 2 } as const;
const CLAIM_TYPE = { GARDEN: 0, INDIVIDUAL: 1 } as const;
const CLAIM_MODE = { OPEN: 0, APPROVAL_GATED: 1 } as const;
const CONTRIBUTOR_POLICY = { OPEN: 0, LEAD_MANAGED: 1 } as const;

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
const ZERO_BYTES32 = `0x${"0".repeat(64)}` as `0x${string}`;

/**
 * The dollars a G$ reward was typed in, beside the amount they became and the
 * G$ price that made them so, for the metadata to keep (D13, PRD-1556). Only a
 * reward entered in dollars has one.
 */
function rewardRecordOf(
  values: Pick<
    CommitmentComposerValues,
    "considerationRail" | "considerationUsd" | "considerationAmount"
  >,
  goodDollarPrice: bigint | undefined
): CommitmentRewardRecord | undefined {
  if (values.considerationRail !== "CELO_SETTLEMENT" || values.considerationUsd === undefined) {
    return undefined;
  }
  const cents = parseUsdCents(values.considerationUsd);
  const amount = /^\d+$/.test(values.considerationAmount) ? BigInt(values.considerationAmount) : 0n;
  if (cents === null || cents === 0n || amount === 0n) return undefined;
  return {
    version: COMMITMENT_REWARD_RECORD_VERSION,
    usdCents: cents.toString(),
    goodDollarWei: amount.toString(),
    ...(goodDollarPrice && goodDollarPrice > 0n
      ? { goodDollarPrice: goodDollarPrice.toString() }
      : {}),
  };
}

/**
 * Turn a filled-in form into the creation payload.
 *
 * `creationRequestKey` is deliberately absent: the queue derives it from
 * `clientCommitmentId`, so a retry behind the same button reuses the key rather
 * than minting a second commitment.
 *
 * Requirement rows are carried in the order the member listed them, action UID
 * zero included, and no domain tag is ever authored here: the contract derives
 * domains from the action registry and would reject or ignore a caller's.
 */
export function buildCommitmentCreationPayload(input: {
  values: CommitmentComposerValues;
  /** Required for the USDC-only Request so its treasury is resolved on the selected chain. */
  chainId?: number;
  clientCommitmentId: string;
  poolId: bigint;
  /** The Hub knows whether this Request can be taken up by a garden. */
  protocolPool?: boolean;
  /**
   * Who is composing, as the calling surface knows them. It does not travel in
   * the payload: `CreationChecksLib.resolveCreator` takes the creator from
   * `msg.sender` and rejects a caller-named one outside capture (`capturedFor`).
   */
  creator: Address;
  gardenAddress: Address;
  /** Seconds since epoch at build time; passed in so the result stays pure. */
  nowSeconds: number;
  /** A set's deadline, fixed at its first Create; otherwise `dueInDays` from `nowSeconds`. */
  dueDate?: bigint;
  /** The set this copy belongs to, written into its metadata so it reads as one group. */
  displayGroup?: CommitmentDisplayGroup;
  /**
   * A steward seeding from the console may gate an offer (the protocol pool
   * defaults to steward review); a member composing alone may not.
   */
  allowGatedOffers?: boolean;
  /** Steward console only. The contract independently verifies the calling steward. */
  allowRequestReward?: boolean;
  /**
   * The G$ price the dollars were converted at (cUSD per G$, 18 decimals), kept
   * beside the reward so what each part was worth at Create stays on record.
   */
  goodDollarPrice?: bigint;
  /** The reward's parts paid from the steward's wallet, declared now and fixed with the CID. */
  rewardLegs?: CommitmentRewardLegRecord[];
  /**
   * Delegated creation, and only for a `StewardCaptured` commitment: the member
   * whose contribution a steward is capturing. Every other type must send the
   * zero address — `CreationChecksLib.resolveCreator` reverts
   * `UnauthorizedCaller` on a non-zero `onBehalfOf` — so this stays unset for
   * everything this composer builds today.
   */
  capturedFor?: Address;
}): Omit<CommitmentCreationPayload, "creationRequestKey"> {
  const { values, clientCommitmentId, poolId, gardenAddress } = input;
  if (
    values.direction === "REQUEST" &&
    values.considerationRail !== "NONE" &&
    !input.allowRequestReward
  ) {
    throw new Error("Only a pool steward can create a Request with a reward");
  }
  if (!SETTLEMENT_ENABLED && values.considerationRail === "CELO_SETTLEMENT") {
    throw new Error("G$ reward promises are unavailable in this release");
  }
  const dueDate = input.dueDate ?? BigInt(input.nowSeconds + values.dueInDays * 24 * 60 * 60);
  const isGardenWork = values.kind === "GARDEN_WORK";
  const confirmers = [
    ...new Set(values.confirmers.map((address) => address.toLowerCase() as Address)),
  ];
  const rail = values.considerationRail;
  const usdcOnly = rail === "ARBITRUM_EXTERNAL" && values.rewardUsdcAmount !== undefined;
  let consideration: CommitmentCreationPayload["consideration"] = {
    rail: CONSIDERATION_RAIL_ORDINAL[rail],
    source: rail === "ARBITRUM_EXTERNAL" ? (values.considerationSource as Address) : ZERO_ADDRESS,
    token: rail === "ARBITRUM_EXTERNAL" ? (values.considerationToken as Address) : ZERO_ADDRESS,
    amount: rail === "NONE" || usdcOnly ? 0n : BigInt(values.considerationAmount || "0"),
  };
  let rewardLegs = input.rewardLegs;
  if (values.rewardUsdcAmount !== undefined) {
    const payment =
      input.chainId === arbitrum.id ? gardenRewardPayment(input.chainId, gardenAddress) : null;
    const amount = parseUsdcRewardAmount(values.rewardUsdcAmount);
    if (
      !input.allowRequestReward ||
      values.direction !== "REQUEST" ||
      values.claimType === "GARDEN" ||
      (rail !== "CELO_SETTLEMENT" && !usdcOnly) ||
      !payment ||
      amount === null ||
      values.rewardMatchedUsdc ||
      input.rewardLegs?.length ||
      (usdcOnly ? values.considerationUsd !== undefined : consideration.amount <= 0n)
    ) {
      throw new Error(
        "An exact USDC reward requires an individual Request, a supported garden Safe and a valid amount"
      );
    }
    if (usdcOnly) {
      consideration = { ...consideration, source: payment.safe, token: payment.token, amount };
    } else {
      rewardLegs = [
        { version: 2, chainId: arbitrum.id, token: payment.token, amount: amount.toString() },
      ];
    }
  }
  const reward = rewardRecordOf(values, input.goodDollarPrice);
  // A part paid from the steward's wallet is balanced 1:1 in dollars with the G$
  // part at the price read for this Create (PRD-1556): the G$ amount is exactly
  // the dollars at that recorded price, and the part's amount is exactly the same
  // dollars in its token. A Create where any of this differs is refused rather than sent.
  if (input.rewardLegs?.length) {
    const balanced =
      reward?.goodDollarPrice !== undefined &&
      BigInt(reward.goodDollarWei) ===
        usdCentsToGoodDollarWei(BigInt(reward.usdCents), BigInt(reward.goodDollarPrice)) &&
      input.rewardLegs.every(
        (leg) => leg.usdCents === reward.usdCents && rewardLegAmountMatchesDollars(leg)
      );
    if (!balanced) throw new Error("A reward's USDC part must equal its G$ part in dollars");
  }

  return {
    clientCommitmentId,
    poolId,
    cycleId: BigInt(values.cycleId),
    commitmentSeriesId: 0n,
    direction: values.direction === "REQUEST" ? DIRECTION.REQUEST : DIRECTION.OFFER,
    commitmentType: isGardenWork
      ? COMMITMENT_TYPE.DOMAIN_IMPACT
      : values.kind === "SEASON_CAMPAIGN"
        ? COMMITMENT_TYPE.SEASON_CAMPAIGN
        : COMMITMENT_TYPE.SUPPORT_SERVICE,
    claimType:
      input.protocolPool && values.direction === "REQUEST" && values.claimType === "GARDEN"
        ? CLAIM_TYPE.GARDEN
        : CLAIM_TYPE.INDIVIDUAL,
    // Only an asker chooses who may take it up; an offer is open to be taken,
    // unless a steward is seeding it from the console.
    claimMode:
      (values.direction === "REQUEST" || input.allowGatedOffers === true) &&
      values.claimMode === "APPROVAL_GATED"
        ? CLAIM_MODE.APPROVAL_GATED
        : CLAIM_MODE.OPEN,
    contributorPolicy: values.openTeam ? CONTRIBUTOR_POLICY.OPEN : CONTRIBUTOR_POLICY.LEAD_MANAGED,
    // Direct creation, so the module reads the creator from `msg.sender`. Naming
    // anyone here reverts `UnauthorizedCaller` unless the type is StewardCaptured.
    onBehalfOf: input.capturedFor ?? ZERO_ADDRESS,
    domainTags: [],
    requirements: isGardenWork
      ? values.requirements.map((row) => ({
          actionUID: BigInt(row.actionUID),
          requiredCount: row.requiredCount,
        }))
      : [],
    unitLabel: values.unitLabel.trim(),
    targetUnits: BigInt(values.targetUnits),
    requiresAssessment: false,
    dueDate,
    // Empty on purpose: the words travel with the job and the executor publishes
    // them, so composing works with no signal.
    metadataCID: "",
    metadata: buildCommitmentMetadata({
      title: values.title,
      note: values.note,
      links: values.links.map((url) => ({ url })),
      ...(input.displayGroup ? { displayGroup: input.displayGroup } : {}),
      ...(usdcOnly ? { rewardVersion: 2 } : {}),
      ...(reward ? { reward } : {}),
      ...(rewardLegs?.length ? { rewardLegs } : {}),
    }),
    needUID: ZERO_BYTES32,
    counterCommitmentId: 0n,
    // With nobody named, the ordinary rule decides who confirms: on an Offer
    // whoever takes it up, on a Request whoever asked.
    confirmers,
    confirmationThreshold: confirmers.length === 0 ? 1 : values.confirmationThreshold,
    protocolFallbackEnabled: values.protocolFallbackEnabled,
    consideration,
    declaredUnitValue: 0n,
    declaredValueBasis: "",
    gardenAddress,
  };
}
