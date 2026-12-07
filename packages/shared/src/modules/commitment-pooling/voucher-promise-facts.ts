/**
 * What the voucher console needs from each booking's promise beyond its escrow (PRD-1669): who
 * leads it, since a lead provider may report its visit, and when it is due, since past that day
 * anyone may expire it (`TerminalLib.expireCommitment`). Read from the index, which mirrors the
 * promise's creation; a promise it hasn't seen yet has neither.
 *
 * @module modules/commitment-pooling/voucher-promise-facts
 */

import type { Address } from "../../types/domain";
import type { GraphQLReader } from "../data/graphql-client";
import { serviceAddress, serviceTuple } from "./service-access-chain-values";

export interface VoucherPromiseFacts {
  leadProvider: Address | null;
  /** The garden whose pool holds the promise: its stewards may report a visit. */
  garden: Address | null;
  /** The promise's own due date, else its cycle's end, in seconds; null when it has neither. */
  dueAt: number | null;
}

/** A positive count of seconds from the index's BigInt text; 0 and anything else is none. */
const seconds = (value: unknown): number | null => {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^[1-9]\d*$/.test(text)) return null;
  const at = Number(text);
  return Number.isSafeInteger(at) ? at : null;
};

export async function readVoucherPromiseFacts(
  input: { chainId: number; commitmentIds: readonly bigint[] },
  reader: GraphQLReader
): Promise<Map<bigint, VoucherPromiseFacts>> {
  const facts = new Map<bigint, VoucherPromiseFacts>();
  if (!input.commitmentIds.length) return facts;
  const wanted = new Set(input.commitmentIds.map(String));
  const result = await reader.query<{ Commitment: unknown[] }>(
    `query VoucherPromiseFacts($keys: [String!]!) {
      Commitment(where: {id: {_in: $keys}}) { id chainId commitmentId leadProvider garden dueDate cycleEntityId }
    }`,
    { keys: input.commitmentIds.map((id) => `${input.chainId}-${id}`) },
    "voucherPromiseFacts"
  );
  if (result.error) throw result.error;
  if (!Array.isArray(result.data.Commitment)) throw new Error("Promise facts unavailable");
  const cycleOf = new Map<bigint, string>();
  for (const value of result.data.Commitment) {
    const row = serviceTuple(value, [
      "id",
      "chainId",
      "commitmentId",
      "leadProvider",
      "garden",
      "dueDate",
      "cycleEntityId",
    ]);
    if (row.chainId !== input.chainId || !wanted.has(String(row.commitmentId)))
      throw new Error("Promise facts scope mismatch");
    const id = BigInt(String(row.commitmentId));
    const dueAt = seconds(row.dueDate);
    facts.set(id, {
      leadProvider: typeof row.leadProvider === "string" ? serviceAddress(row.leadProvider) : null,
      garden: typeof row.garden === "string" ? serviceAddress(row.garden) : null,
      dueAt,
    });
    // With no date of its own, a cycle-scoped promise is due when its cycle ends.
    if (dueAt === null && typeof row.cycleEntityId === "string" && row.cycleEntityId)
      cycleOf.set(id, row.cycleEntityId);
  }
  if (!cycleOf.size) return facts;
  const cycles = await reader.query<{ CommitmentCycle: unknown[] }>(
    `query VoucherPromiseCycles($keys: [String!]!) {
      CommitmentCycle(where: {id: {_in: $keys}}) { id chainId endTime }
    }`,
    { keys: [...new Set(cycleOf.values())] },
    "voucherPromiseCycles"
  );
  if (cycles.error) throw cycles.error;
  if (!Array.isArray(cycles.data.CommitmentCycle)) throw new Error("Promise cycles unavailable");
  const ends = new Map<string, number | null>();
  for (const value of cycles.data.CommitmentCycle) {
    const row = serviceTuple(value, ["id", "chainId", "endTime"]);
    if (row.chainId !== input.chainId) throw new Error("Promise facts scope mismatch");
    ends.set(String(row.id), seconds(row.endTime));
  }
  for (const [id, cycle] of cycleOf) facts.get(id)!.dueAt = ends.get(cycle) ?? null;
  return facts;
}
