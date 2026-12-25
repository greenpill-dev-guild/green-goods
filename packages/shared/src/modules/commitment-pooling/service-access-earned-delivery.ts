import { greenGoodsIndexer, type GraphQLReader } from "../data/graphql-client";
import { readVoucherRewardArrival } from "./data-voucher-reward-arrival";
import EntitlementABI from "@green-goods/contracts/abis/VoucherEntitlementModule.json";
import { type Abi, erc20Abi, type Hex } from "viem";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import { AdapterABI } from "./service-issuer-abis";
import type { ServiceChainRead } from "./service-access-chain";
import {
  serviceEnum,
  serviceFlag,
  serviceHash,
  serviceTuple,
  serviceUint,
  SERVICE_ZERO_HASH,
} from "./service-access-chain-values";
import type { ServiceAccessSnapshot } from "./service-access-types";
import type { RequestRewardDelivery } from "./service-access-wallet-types";

/** Called only after the live adapter verifies the reward module, destination and asset route. */
export async function readEarnedRewardDelivery(
  snapshot: ServiceAccessSnapshot,
  adapter: Address,
  read: ServiceChainRead,
  reader: GraphQLReader = greenGoodsIndexer
): Promise<RequestRewardDelivery | undefined> {
  const earned = snapshot.acceptancePolicy.earned;
  const terms = earned.terms;
  if (!earned.module || !earned.termsHash || !terms || snapshot.coreState !== "FULFILLED")
    return undefined;
  return readEarnedDistribution(
    {
      sourceChainId: snapshot.key.sourceChainId,
      module: earned.module,
      commitmentId: snapshot.key.commitmentId,
      termsHash: earned.termsHash,
      terms,
      adapter,
    },
    read,
    reader
  );
}

/** The reward terms a distribution pays: who funds it, the voucher, and how many units. */
export interface EarnedDistributionTerms {
  issuer: Address;
  asset: RequestRewardDelivery["asset"];
  totalUnits: bigint;
}

/**
 * Where a fulfilled request's earned reward stands, from its reward module on the source chain and
 * the reward adapter on the destination: preparing until a distribution is prepared and sent, then
 * on the way, received (with its arrival time), delayed or waiting on the issuer's reserve.
 */
export async function readEarnedDistribution(
  input: {
    sourceChainId: number;
    module: Address;
    commitmentId: bigint;
    termsHash: Hex;
    terms: EarnedDistributionTerms;
    adapter: Address;
  },
  read: ServiceChainRead,
  reader: GraphQLReader = greenGoodsIndexer
): Promise<RequestRewardDelivery> {
  const { adapter, terms } = input;
  const reward: RequestRewardDelivery = {
    id: input.termsHash,
    kind: "voucher",
    asset: terms.asset,
    amount: terms.totalUnits,
    funder: terms.issuer,
    status: "preparing",
    shortOf: null,
    receipt: null,
    receivedAt: null,
    attempts: 0n,
    messageId: null,
  };
  const source = (functionName: string, args: readonly unknown[]) =>
    read({
      chainId: input.sourceChainId,
      address: input.module,
      abi: EntitlementABI as Abi,
      functionName,
      args,
    });
  try {
    const id = serviceHash(await source("distributionOfCommitment", [input.commitmentId]));
    if (id === SERVICE_ZERO_HASH) return reward;
    reward.id = id;
    const distribution = serviceTuple(await source("getDistribution", [id]), [
      "commitmentId",
      "payloadHash",
      "state",
      "resultSequence",
      "resultHash",
      "failureHash",
      "lastMessageId",
    ]);
    const state = serviceEnum(distribution.state, [
      "none",
      "prepared",
      "pending",
      "failed",
      "delivered",
    ]);
    const payload = serviceHash(distribution.payloadHash);
    const message = serviceHash(distribution.lastMessageId);
    const sequence = serviceUint(distribution.resultSequence, 64);
    if (
      serviceUint(distribution.commitmentId) !== input.commitmentId ||
      payload === SERVICE_ZERO_HASH ||
      state === "none"
    )
      throw new Error("Reward distribution identity mismatch");
    reward.messageId = message === SERVICE_ZERO_HASH ? null : message;
    reward.attempts = sequence;
    if (state === "prepared") return reward;
    if (!reward.messageId) throw new Error("Reward dispatch has no message");
    reward.status =
      state === "delivered" ? "received" : state === "failed" ? "delayed" : "on-the-way";
    // An authenticated source acknowledgment already proves delivery, even if the destination RPC is down.
    if (state === "delivered") {
      if (sequence === 0n || serviceHash(distribution.failureHash) !== SERVICE_ZERO_HASH)
        throw new Error("Invalid delivered reward result");
      reward.receivedAt = await readVoucherRewardArrival(
        { chainId: terms.asset.chainId, adapter, entitlement: id, payloadHash: payload, sequence },
        reader
      );
      return reward;
    }
    const result = serviceTuple(
      await read({
        chainId: terms.asset.chainId,
        address: adapter,
        abi: AdapterABI,
        functionName: "getExecutionResult",
        args: [id],
      }),
      [
        "payloadHash",
        "sequence",
        "success",
        "acknowledgmentSequence",
        "failureHash",
        "acknowledgmentMessageId",
        "acknowledgmentFailureHash",
      ]
    );
    const destinationSequence = serviceUint(result.sequence, 64);
    if (destinationSequence === 0n) return reward;
    if (serviceHash(result.payloadHash) !== payload || destinationSequence < sequence)
      throw new Error("Reward destination result mismatch");
    reward.attempts = destinationSequence;
    if (serviceFlag(result.success)) {
      reward.status = "received";
      reward.receivedAt = await readVoucherRewardArrival(
        {
          chainId: terms.asset.chainId,
          adapter,
          entitlement: id,
          payloadHash: payload,
          sequence: destinationSequence,
        },
        reader
      );
      return reward;
    }
    reward.status = "delayed";
    const [reserve, allowance] = await Promise.all([
      read({
        chainId: terms.asset.chainId,
        address: terms.asset.token,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [terms.issuer],
      }),
      read({
        chainId: terms.asset.chainId,
        address: terms.asset.token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [terms.issuer, adapter],
      }),
    ]);
    reward.shortOf =
      serviceUint(reserve) < terms.totalUnits
        ? "reserve"
        : serviceUint(allowance) < terms.totalUnits
          ? "allowance"
          : null;
    if (reward.shortOf) reward.status = "waiting";
    return reward;
  } catch (error) {
    logger.warn("Earned voucher delivery status unavailable", {
      error,
      commitmentId: input.commitmentId.toString(),
    });
    return { ...reward, status: "unavailable", shortOf: null };
  }
}
