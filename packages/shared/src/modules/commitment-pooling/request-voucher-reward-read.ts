/**
 * Where a request's TSV reward stands (PRD-1678): its terms on the reward module, the creator's
 * consent, the prepared distribution and, once dispatched, whether it arrived on Gnosis.
 *
 * @module modules/commitment-pooling/request-voucher-reward-read
 */

import AcceptanceABI from "@green-goods/contracts/abis/ICommitmentVoucherAcceptance.json";
import EntitlementABI from "@green-goods/contracts/abis/VoucherEntitlementModule.json";
import type { Abi } from "viem";
import { compareAddresses } from "../../utils/blockchain/address";
import { CommitmentPoolingModuleABI } from "../../utils/blockchain/contracts";
import type { GraphQLReader } from "../data/graphql-client";
import { asRecord, mapCommitment } from "./data-settlement-chain-mappers";
import type {
  RequestRewardDistributionState,
  RequestRewardRoute,
  RequestVoucherReward,
} from "./request-voucher-reward";
import type { ServiceChainRead } from "./service-access-chain";
import {
  SERVICE_ZERO_ADDRESS,
  SERVICE_ZERO_HASH,
  serviceAddress,
  serviceEnum,
  serviceFlag,
  serviceHash,
  serviceTuple,
  serviceUint,
} from "./service-access-chain-values";
import { readEarnedDistribution } from "./service-access-earned-delivery";
import type { RequestRewardDelivery } from "./service-access-wallet-types";

/** Reads a request's reward from the core, the reward module and, once dispatched, Gnosis. */
export async function readRequestVoucherReward(
  input: { route: RequestRewardRoute; commitmentId: bigint },
  read: ServiceChainRead,
  reader?: GraphQLReader
): Promise<RequestVoucherReward> {
  const { route, commitmentId } = input;
  const chainId = route.sourceChainId;
  const core = (abi: Abi, functionName: string) =>
    read({ chainId, address: route.core, abi, functionName, args: [commitmentId] });
  const module = (functionName: string, args: readonly unknown[] = []) =>
    read({ chainId, address: route.module, abi: EntitlementABI as Abi, functionName, args });

  const [rawCommitment, rawBinding] = await Promise.all([
    core(CommitmentPoolingModuleABI as Abi, "getCommitment"),
    core(AcceptanceABI as Abi, "getEarnedVoucherBinding"),
  ]);
  const raw = asRecord(rawCommitment);
  const state = mapCommitment(raw).state;
  const creator = serviceAddress(raw.creator);
  const binding = serviceTuple(rawBinding, [
    "module",
    "revision",
    "termsHash",
    "acceptedRevision",
    "acceptedTermsHash",
    "acceptedCounterparty",
  ]);
  const bound = serviceAddress(binding.module);
  if (bound !== SERVICE_ZERO_ADDRESS && !compareAddresses(bound, route.module))
    throw new Error("Request reward is bound outside the reviewed reward module");

  const [rawTerms, pause, floor, rawEntitlement] = await Promise.all([
    module("getTerms", [commitmentId]),
    module("paused"),
    module("feeReserveMinimum"),
    module("distributionOfCommitment", [commitmentId]),
  ]);
  const t = serviceTuple(rawTerms, ["revision", "agreed", "termsHash", "issuerApproved", "frozen"]);
  const revision = serviceUint(t.revision, 64);
  let terms: RequestVoucherReward["terms"] = null;
  let creatorConsented = false;
  if (revision > 0n) {
    const a = serviceTuple(t.agreed, [
      "issuer",
      "issuerAuthority",
      "token",
      "totalUnits",
      "allocationPolicy",
      "serviceTermsRef",
      "season",
    ]);
    terms = {
      revision,
      totalUnits: serviceUint(a.totalUnits),
      approved: serviceFlag(t.issuerApproved),
      frozen: serviceFlag(t.frozen),
      reviewed:
        compareAddresses(serviceAddress(a.token), route.voucher.token) &&
        compareAddresses(serviceAddress(a.issuer), route.voucher.issuer) &&
        compareAddresses(serviceAddress(a.issuerAuthority), route.voucher.approver),
    };
    creatorConsented =
      serviceUint(await module("consentRevision", [commitmentId, creator]), 64) === revision;
  }

  const entitlement = serviceHash(rawEntitlement);
  let distribution: RequestVoucherReward["distribution"] = null;
  let delivery: RequestRewardDelivery | null = null;
  if (entitlement !== SERVICE_ZERO_HASH && terms) {
    const d = serviceTuple(await module("getDistribution", [entitlement]), [
      "commitmentId",
      "payloadHash",
      "state",
      "resultSequence",
      "resultHash",
      "failureHash",
      "lastMessageId",
    ]);
    const distributionState = serviceEnum(d.state, [
      "none",
      "prepared",
      "pending",
      "failed",
      "delivered",
    ]);
    if (distributionState === "none" || serviceUint(d.commitmentId) !== commitmentId)
      throw new Error("Request reward distribution identity mismatch");
    distribution = { entitlement, state: distributionState as RequestRewardDistributionState };
    delivery = await readEarnedDistribution(
      {
        sourceChainId: chainId,
        module: route.module,
        commitmentId,
        termsHash: serviceHash(t.termsHash),
        terms: {
          issuer: route.voucher.issuer,
          totalUnits: terms.totalUnits,
          asset: {
            chainId: route.voucher.destinationChainId,
            token: route.voucher.token,
            symbol: route.voucher.symbol,
            decimals: route.voucher.decimals,
          },
        },
        adapter: route.adapter,
      },
      read,
      reader
    );
  }

  return {
    route,
    commitmentId,
    request: {
      state,
      creator,
      cycleId: serviceUint(raw.cycleId),
      metadataCID: typeof raw.metadataCID === "string" ? raw.metadataCID : "",
    },
    paused: serviceFlag(pause),
    feeReady: serviceUint(floor) > 0n,
    terms,
    creatorConsented,
    distribution,
    delivery,
  };
}
