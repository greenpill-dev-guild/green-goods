/**
 * A request's TSV reward on its reward module (PRD-1678)
 *
 * A Tech and Sun climate-course request pays its contributors 20 TSV. Before anyone takes the
 * request up, a pool steward attaches the reward's terms (`registerTerms`), the TSV approver
 * approves that exact revision (`approveTerms`) and the request's creator freezes it
 * (`consentTerms`). Once the request is fulfilled, a steward prepares the distribution from the
 * request's recognition (`prepareDistribution`) and dispatches it to Gnosis (`dispatch`); the
 * reward adapter there pays it out of the issuer's reserve.
 *
 * This module says which act each account may take now (and why not, when it may not) and builds
 * each act's call; `request-voucher-reward-read` reads where a request's reward stands. The reward module checks every act
 * again on chain; nothing here grants authority.
 *
 * @module modules/commitment-pooling/request-voucher-reward
 */

import EntitlementABI from "@green-goods/contracts/abis/VoucherEntitlementModule.json";
import { type Abi, type Hex, keccak256, stringToBytes } from "viem";
import type { Address } from "../../types/domain";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import type { ContractCall } from "../transactions/types";
import type { RequestRewardDelivery } from "./service-access-wallet-types";
import { SERVICE_ISSUER_ROUTES } from "./service-issuer-metadata";
import type { ServiceIssuerRoute } from "./service-issuer-types";
import { hashRecognitionSnapshot, type RecognitionEntryInput } from "./settlement";

/** The reviewed voucher a request reward pays: Tech and Sun's TSV, from the issuer catalog. */
const REQUEST_REWARD_ASSET_ID = "tech-and-sun";
/** A climate-course request pays 20 TSV (COM-46). */
const REQUEST_REWARD_VOUCHERS = 20n;
/** `VoucherEntitlementModule.RECOGNITION_POLICY`, the only allocation policy it accepts. */
export const REQUEST_REWARD_RECOGNITION_POLICY = keccak256(
  stringToBytes("GREEN_GOODS_CANONICAL_RECOGNITION_V1")
);
/** `VoucherEntitlementModule.MAX_RECIPIENTS`. */
const MAX_RECIPIENTS = 40;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The reward module, its voucher and the accounts that act on it, from the reviewed route. */
export interface RequestRewardRoute {
  sourceChainId: number;
  core: Address;
  /** `VoucherEntitlementModule` on the source chain. */
  module: Address;
  /** The reward adapter on Gnosis that pays a dispatched distribution. */
  adapter: Address;
  /** The issuer's own garden, whose pool posts the requests this reward pays. */
  garden: Address | null;
  voucher: {
    token: Address;
    symbol: string;
    decimals: number;
    destinationChainId: number;
    /** The issuer's reserve that funds the reward. */
    issuer: Address;
    /** The account that approves the reward's terms on the source chain. */
    approver: Address;
  };
}

export function requestRewardRoute(
  chainId: number,
  routes: readonly ServiceIssuerRoute[] = SERVICE_ISSUER_ROUTES
): RequestRewardRoute | null {
  let core: string;
  try {
    core = getNetworkContracts(chainId).commitmentPoolingModule.toLowerCase();
  } catch {
    return null;
  }
  for (const route of routes) {
    if (route.service.sourceChainId !== chainId) continue;
    if (route.service.core.address.toLowerCase() !== core) continue;
    const asset = route.assets.find((a) => a.id === REQUEST_REWARD_ASSET_ID);
    if (!asset) continue;
    const listed = route.service.assets.find((a) => same(a.token, asset.token.address));
    return {
      sourceChainId: chainId,
      core: route.service.core.address,
      module: route.adapterSource.address,
      adapter: route.adapter.address,
      garden: listed?.garden ?? null,
      voucher: {
        token: asset.token.address,
        symbol: asset.symbol,
        decimals: asset.decimals,
        destinationChainId: 100,
        issuer: asset.ownerReserve,
        approver: asset.sourceAuthority,
      },
    };
  }
  return null;
}

export type RequestRewardDistributionState = "prepared" | "pending" | "failed" | "delivered";

/** Where one request's reward stands on chain. */
export interface RequestVoucherReward {
  route: RequestRewardRoute;
  commitmentId: bigint;
  request: {
    /** The core's state name, e.g. `REQUESTED` before take-up and `FULFILLED` once kept. */
    state: string;
    creator: Address;
    cycleId: bigint;
    metadataCID: string;
  };
  /** The reward module is paused: no act goes through until it is unpaused. */
  paused: boolean;
  /** The module keeps a native fee floor; until it is set, nothing can be dispatched. */
  feeReady: boolean;
  /** The latest registered terms; null until a reward is attached. */
  terms: {
    revision: bigint;
    totalUnits: bigint;
    approved: boolean;
    frozen: boolean;
    /** The terms pay the route's TSV, funded by its issuer and approved by its approver. */
    reviewed: boolean;
  } | null;
  /** The creator consented to the latest revision (which freezes it). */
  creatorConsented: boolean;
  distribution: { entitlement: Hex; state: RequestRewardDistributionState } | null;
  /** Whether the dispatched reward arrived on Gnosis; null before a distribution exists. */
  delivery: RequestRewardDelivery | null;
}

const PRE_ACCEPTANCE = new Set(["OFFERED", "REQUESTED"]);

export type RequestRewardAct = "attach" | "approve" | "freeze" | "prepare" | "dispatch";

/** Why an act can't be taken now. */
export type RequestRewardBlock =
  | "paused"
  | "not-steward"
  | "not-approver"
  | "not-creator"
  | "taken-up"
  | "frozen"
  | "no-terms"
  | "not-reviewed"
  | "approved"
  | "needs-approval"
  | "not-fulfilled"
  | "not-frozen"
  | "prepared"
  | "not-prepared"
  | "on-the-way"
  | "delivered"
  | "no-fee-floor"
  | "no-recognition";

export type RequestRewardAvailability = { ok: true } | { ok: false; reason: RequestRewardBlock };

/** Who is looking, and what the Hub already knows about them. */
export interface RequestRewardViewer {
  account: Address | null;
  /** Owns or stewards the request's pool garden (the module's `requireSteward`). */
  isSteward: boolean;
}

const no = (reason: RequestRewardBlock): RequestRewardAvailability => ({ ok: false, reason });
const YES: RequestRewardAvailability = { ok: true };

/** The account each act belongs to. */
function requestRewardActor(act: RequestRewardAct): "steward" | "approver" | "creator" {
  return act === "approve" ? "approver" : act === "freeze" ? "creator" : "steward";
}

/**
 * Whether `viewer` can take `act` on this reward now. Mirrors the reward module's own checks, in
 * its order, so a button never offers a call that would revert for a reason the Hub can see.
 */
export function requestRewardAvailability(
  reward: RequestVoucherReward,
  act: RequestRewardAct,
  viewer: RequestRewardViewer,
  recognitionCount = 0
): RequestRewardAvailability {
  if (reward.paused) return no("paused");
  const account = viewer.account;
  const actor = requestRewardActor(act);
  if (actor === "steward" && !viewer.isSteward) return no("not-steward");
  if (actor === "approver" && !(account && same(account, reward.route.voucher.approver)))
    return no("not-approver");
  if (actor === "creator" && !(account && same(account, reward.request.creator)))
    return no("not-creator");
  const { terms, distribution } = reward;
  const preAcceptance = PRE_ACCEPTANCE.has(reward.request.state);
  switch (act) {
    case "attach":
      if (terms?.frozen) return no("frozen");
      if (!preAcceptance) return no("taken-up");
      return YES;
    case "approve":
      if (!terms) return no("no-terms");
      if (!terms.reviewed) return no("not-reviewed");
      if (terms.frozen) return no("frozen");
      if (!preAcceptance) return no("taken-up");
      if (terms.approved) return no("approved");
      return YES;
    case "freeze":
      if (!terms) return no("no-terms");
      if (!terms.reviewed) return no("not-reviewed");
      if (terms.frozen || reward.creatorConsented) return no("frozen");
      if (!preAcceptance) return no("taken-up");
      if (!terms.approved) return no("needs-approval");
      return YES;
    case "prepare":
      if (distribution) return no("prepared");
      if (reward.request.state !== "FULFILLED") return no("not-fulfilled");
      // Terms never frozen before take-up bind no reward; nothing can be prepared for it.
      if (!terms?.frozen) return no("not-frozen");
      if (recognitionCount === 0 || recognitionCount > MAX_RECIPIENTS) return no("no-recognition");
      return YES;
    case "dispatch":
      if (!distribution) return no("not-prepared");
      if (distribution.state === "delivered") return no("delivered");
      if (distribution.state === "pending") return no("on-the-way");
      if (!reward.feeReady) return no("no-fee-floor");
      return YES;
  }
}

/**
 * The recognition vector a fulfilled request's distribution is split by: every active contributor
 * with credit and an indexed weight, sorted by address. The core recomputes and checks it before
 * the reward module accepts it.
 */
export function requestRecognitionEntries(
  contributors: readonly {
    contributor: Address;
    active: boolean;
    approvedWorkCredits: number;
    evidenceCredits: number;
    recognitionWeightBps: number | null;
  }[]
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

/**
 * The reward's service terms reference: the hash of the request's own published terms (its
 * metadata CID), so the attached reward names exactly the request it pays for.
 */
function requestRewardTermsRef(metadataCID: string): Hex {
  if (!metadataCID) throw new Error("The request has no published terms to attach a reward to");
  return keccak256(stringToBytes(metadataCID));
}

/** The call for `act`, sent from `account`. Check `requestRewardAvailability` first. */
export function requestRewardCall(
  reward: RequestVoucherReward,
  act: RequestRewardAct,
  account: Address,
  recognition: readonly RecognitionEntryInput[] = []
): ContractCall {
  const { route, commitmentId, terms } = reward;
  const call = (functionName: string, args: readonly unknown[]): ContractCall => ({
    account,
    chainId: route.sourceChainId,
    address: route.module,
    abi: EntitlementABI as Abi,
    functionName,
    args,
    value: 0n,
  });
  switch (act) {
    case "attach":
      return call("registerTerms", [
        commitmentId,
        {
          issuer: route.voucher.issuer,
          issuerAuthority: route.voucher.approver,
          token: route.voucher.token,
          totalUnits: REQUEST_REWARD_VOUCHERS * 10n ** BigInt(route.voucher.decimals),
          allocationPolicy: REQUEST_REWARD_RECOGNITION_POLICY,
          serviceTermsRef: requestRewardTermsRef(reward.request.metadataCID),
          season: reward.request.cycleId,
        },
      ]);
    case "approve":
    case "freeze":
      if (!terms) throw new Error("No reward terms are attached to this request");
      return call(act === "approve" ? "approveTerms" : "consentTerms", [
        commitmentId,
        terms.revision,
      ]);
    case "prepare":
      return call("prepareDistribution", [
        commitmentId,
        recognition,
        hashRecognitionSnapshot({
          chainId: route.sourceChainId,
          commitmentId,
          entries: recognition,
        }),
      ]);
    case "dispatch":
      if (!reward.distribution) throw new Error("The reward's distribution isn't prepared");
      // The module pays the transport fee from its own native balance, above its floor.
      return call("dispatch", [reward.distribution.entitlement]);
  }
}
