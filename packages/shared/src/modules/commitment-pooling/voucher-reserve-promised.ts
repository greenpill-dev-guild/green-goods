/**
 * The rewards promised from an issuer's reserve and not yet sent (PRD-1671): approved earned terms
 * in the reviewed source module whose agreed issuer and token are the reserve's, and the oldest
 * one being sent that the allowance can't cover. Amounts come from the source module on Arbitrum,
 * never the index.
 *
 * @module modules/commitment-pooling/voucher-reserve-promised
 */

import { compareAddresses } from "../../utils/blockchain/address";
import EntitlementABI from "@green-goods/contracts/abis/VoucherEntitlementModule.json";
import type { Abi } from "viem";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { GraphQLReader } from "../data/graphql-client";
import { serviceAddress, serviceTuple, serviceUint } from "./service-access-chain-values";
import type { ServiceChainRead } from "./service-access-chain";
import { parseCommitmentMetadata } from "./metadata";
import type { VoucherIssuerReserve } from "./voucher-console";

const PROMISED_PAGE = 100;
const PROMISED_PAGES = 10;
const decimal = (value: unknown) =>
  typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? BigInt(value) : null;

/**
 * A promise's title from its metadata. The document store loads only when a reward waits: it
 * binds the IPFS gateway as it loads, which the reserve read needs only for this one line.
 */
export async function defaultReadTitle(metadataCID: string): Promise<string | null> {
  const { commitmentDocumentStore } = await import("./document-store");
  return (
    parseCommitmentMetadata(await commitmentDocumentStore.readJson(metadataCID))?.title ?? null
  );
}

/** A reward promised from the reserve and not yet delivered. */
export interface PromisedReward {
  commitmentId: bigint;
  units: bigint;
  /** When its distribution was prepared: the reward is being sent. Null before. */
  preparedAt: number | null;
  /** A dispatch went out for it: the adapter tried to pay it and it didn't land. */
  dispatched: boolean;
  recipient: Address | null;
  metadataCID: string | null;
}

/**
 * Open promises paying this voucher as a reward and not yet sent: approved earned terms in the
 * reviewed source module whose agreed issuer and token are this reserve's, on a promise that
 * hasn't ended, with no delivered distribution. Amounts come from the source module, never the
 * index. Null past the bounded read.
 */
export async function readPromisedRewards(input: {
  reader: GraphQLReader;
  read: ServiceChainRead;
  sourceModule: Address;
  issuerAuthority: Address;
  reserve: Address;
  token: Address;
}): Promise<PromisedReward[] | null> {
  const { reader, read, sourceModule, issuerAuthority, reserve, token } = input;
  const module = sourceModule.toLowerCase();
  // A promised reward is an accepted earned revision bound to the reviewed source module, read a
  // page at a time; past the bound the total is unknown, never a partial one.
  const ids = new Set<string>();
  for (let page = 0; ; page += 1) {
    if (page >= PROMISED_PAGES) return null;
    const revisions = await reader.query<{ EarnedVoucherRevision: unknown[] }>(
      `query ReservePromisedRevisions($chain: Int!, $module: String!, $offset: Int!) {
        EarnedVoucherRevision(where: {chainId: {_eq: $chain}, module: {_eq: $module}, acceptedSeen: {_eq: true}}, order_by: {id: asc}, limit: ${PROMISED_PAGE}, offset: $offset) {
          id chainId module commitmentId
        }
      }`,
      { chain: 42161, module, offset: page * PROMISED_PAGE },
      "reservePromisedRevisions"
    );
    if (revisions.error) throw revisions.error;
    const rows = revisions.data.EarnedVoucherRevision;
    if (!Array.isArray(rows)) throw new Error("Promised rewards unavailable");
    for (const value of rows) {
      const row = serviceTuple(value, ["id", "chainId", "module", "commitmentId"]);
      if (row.chainId !== 42161 || serviceAddress(row.module) !== module)
        throw new Error("Promised reward scope mismatch");
      const id = decimal(row.commitmentId);
      if (id === null) throw new Error("Malformed promised reward");
      ids.add(id.toString());
    }
    if (rows.length < PROMISED_PAGE) break;
  }
  if (!ids.size) return [];
  const promised = [...ids];
  const rows = await reader.query<{
    Commitment: unknown[];
    EarnedVoucherDistribution: unknown[];
  }>(
    `query ReservePromises($chain: Int!, $module: String!, $ids: [numeric!]!, $keys: [String!]!) {
      Commitment(where: {id: {_in: $keys}}) { id chainId commitmentId state leadProvider counterparty metadataCID }
      EarnedVoucherDistribution(where: {chainId: {_eq: $chain}, moduleAddress: {_eq: $module}, commitmentId: {_in: $ids}, preparedSeen: {_eq: true}}) {
        id chainId moduleAddress commitmentId delivered preparedAt
      }
    }`,
    { chain: 42161, module, ids: promised, keys: promised.map((id) => `42161-${id}`) },
    "reservePromises"
  );
  if (rows.error) throw rows.error;
  if (!Array.isArray(rows.data.Commitment) || !Array.isArray(rows.data.EarnedVoucherDistribution))
    throw new Error("Promised rewards unavailable");
  const promises = new Map(
    rows.data.Commitment.map((value) => {
      const row = serviceTuple(value, [
        "id",
        "chainId",
        "commitmentId",
        "state",
        "leadProvider",
        "counterparty",
        "metadataCID",
      ]);
      if (row.chainId !== 42161) throw new Error("Promised reward scope mismatch");
      return [String(row.commitmentId), row] as const;
    })
  );
  const distributions = new Map<string, ReturnType<typeof serviceTuple>>();
  for (const value of rows.data.EarnedVoucherDistribution) {
    const row = serviceTuple(value, [
      "id",
      "chainId",
      "moduleAddress",
      "commitmentId",
      "delivered",
      "preparedAt",
    ]);
    if (row.chainId !== 42161 || serviceAddress(row.moduleAddress) !== module)
      throw new Error("Promised reward scope mismatch");
    distributions.set(String(row.commitmentId), row);
  }
  // Dispatches of exactly these distributions, never the module's latest few.
  const distributionIds = [...distributions.values()].map((row) => String(row.id));
  const dispatches = distributionIds.length
    ? await reader.query<{ EarnedVoucherDispatch: unknown[] }>(
        `query ReservePromisedDispatches($chain: Int!, $module: String!, $ids: [String!]!) {
          EarnedVoucherDispatch(where: {chainId: {_eq: $chain}, moduleAddress: {_eq: $module}, distributionEntityId: {_in: $ids}}) {
            chainId moduleAddress distributionEntityId
          }
        }`,
        { chain: 42161, module, ids: distributionIds },
        "reservePromisedDispatches"
      )
    : { data: { EarnedVoucherDispatch: [] as unknown[] }, error: undefined };
  if (dispatches.error) throw dispatches.error;
  if (!Array.isArray(dispatches.data.EarnedVoucherDispatch))
    throw new Error("Promised reward dispatches unavailable");
  const dispatched = new Set<string>();
  for (const value of dispatches.data.EarnedVoucherDispatch) {
    const row = serviceTuple(value, ["chainId", "moduleAddress", "distributionEntityId"]);
    if (row.chainId !== 42161 || serviceAddress(row.moduleAddress) !== module)
      throw new Error("Promised reward scope mismatch");
    dispatched.add(String(row.distributionEntityId));
  }
  const rewards = await Promise.all(
    promised.map(async (id): Promise<PromisedReward | null> => {
      const promise = promises.get(id);
      const distribution = distributions.get(id);
      if (promise?.state === "CANCELLED" || promise?.state === "EXPIRED") return null;
      if (distribution?.delivered === true) return null;
      const raw = await read({
        chainId: 42161,
        address: sourceModule,
        abi: EntitlementABI as Abi,
        functionName: "getTerms",
        args: [BigInt(id)],
      });
      const t = serviceTuple(raw, ["revision", "agreed", "termsHash", "issuerApproved", "frozen"]);
      const agreed = serviceTuple(t.agreed, ["issuer", "issuerAuthority", "token", "totalUnits"]);
      // Terms naming another reserve or token draw nothing from this one.
      if (
        !compareAddresses(serviceAddress(agreed.issuer), reserve) ||
        !compareAddresses(serviceAddress(agreed.token), token) ||
        !compareAddresses(serviceAddress(agreed.issuerAuthority), issuerAuthority)
      )
        return null;
      const lead = promise?.leadProvider ?? promise?.counterparty;
      return {
        commitmentId: BigInt(id),
        units: serviceUint(agreed.totalUnits),
        preparedAt: typeof distribution?.preparedAt === "number" ? distribution.preparedAt : null,
        dispatched: typeof distribution?.id === "string" && dispatched.has(distribution.id),
        recipient: typeof lead === "string" ? serviceAddress(lead) : null,
        metadataCID: typeof promise?.metadataCID === "string" ? promise.metadataCID : null,
      };
    })
  );
  return rewards.filter((reward): reward is PromisedReward => reward !== null);
}

/** The oldest reward being sent that the allowance left can't cover: it waits, it isn't lost. */
export async function waitingRewardFor(
  rewards: readonly PromisedReward[],
  left: bigint,
  readTitle: (metadataCID: string) => Promise<string | null>
): Promise<VoucherIssuerReserve["waitingReward"]> {
  const waiting = rewards
    .filter(
      (reward) =>
        (reward.dispatched || reward.preparedAt !== null) && reward.recipient && reward.units > left
    )
    .sort(
      (a, b) => (a.preparedAt ?? 0) - (b.preparedAt ?? 0) || Number(a.commitmentId - b.commitmentId)
    )[0];
  if (!waiting?.recipient) return null;
  const title = waiting.metadataCID
    ? await readTitle(waiting.metadataCID).catch((error: unknown) => {
        logger.warn("Waiting reward's title is unreadable", { error });
        return null;
      })
    : null;
  return { recipient: waiting.recipient, units: waiting.units, title: title ?? "" };
}

/**
 * The garden's own issuer reserve, or null when the garden issues no voucher in the reviewed
 * routes or its reserve can't be read on Gnosis. Promised rewards, the last approval and the
 * policy each read on their own: one missing leaves its own field empty, never the card.
 */
