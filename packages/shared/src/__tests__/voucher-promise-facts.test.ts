/**
 * A booking's promise facts (PRD-1669): who leads it, and when it is due, its own date or its
 * cycle's end, past which anyone may expire it.
 */

import { describe, expect, it, vi } from "vitest";
import type { GraphQLReader } from "../modules/data/graphql-client";
import { readVoucherPromiseFacts } from "../modules/commitment-pooling/voucher-promise-facts";

const LEAD = "0x2aa64e6d80390f5c017f0313cb908051be2fd35e";
const GARDEN = "0x6166e1964447e0959bc7c8d543db3ab82db65044";
const promise = (commitmentId: string, over: Record<string, unknown> = {}) => ({
  id: `42161-${commitmentId}`,
  chainId: 42161,
  commitmentId,
  leadProvider: LEAD,
  garden: GARDEN,
  dueDate: "1800000000",
  cycleEntityId: null,
  ...over,
});
const reader = (commitments: unknown[], cycles: unknown[] = []): GraphQLReader =>
  ({
    query: vi.fn(async (query: string) =>
      query.includes("VoucherPromiseCycles")
        ? { data: { CommitmentCycle: cycles } }
        : { data: { Commitment: commitments } }
    ),
  }) as unknown as GraphQLReader;

describe("a booking's promise facts", () => {
  it("reads the lead and the promise's own due date, else its cycle's end", async () => {
    const facts = await readVoucherPromiseFacts(
      { chainId: 42161, commitmentIds: [63n, 64n, 65n] },
      reader(
        [
          promise("63"),
          promise("64", { dueDate: "0", cycleEntityId: "42161-9" }),
          promise("65", { dueDate: null, leadProvider: null }),
        ],
        [{ id: "42161-9", chainId: 42161, endTime: "1790000000" }]
      )
    );
    expect(facts.get(63n)).toEqual({ leadProvider: LEAD, garden: GARDEN, dueAt: 1_800_000_000 });
    expect(facts.get(64n)).toEqual({ leadProvider: LEAD, garden: GARDEN, dueAt: 1_790_000_000 });
    expect(facts.get(65n)).toMatchObject({ leadProvider: null, dueAt: null });
  });

  it("refuses a promise from another chain or outside the bookings", async () => {
    await expect(
      readVoucherPromiseFacts({ chainId: 42161, commitmentIds: [63n] }, reader([promise("99")]))
    ).rejects.toThrow("scope mismatch");
  });

  // A promise the index hasn't seen yet has no facts; one with its own date needs no cycle read.
  it("leaves an unseen promise without facts, and reads cycles only when one is needed", async () => {
    const indexed = reader([promise("63")]);
    const facts = await readVoucherPromiseFacts(
      { chainId: 42161, commitmentIds: [63n, 64n] },
      indexed
    );
    expect(facts.has(64n)).toBe(false);
    expect(indexed.query).toHaveBeenCalledTimes(1);
  });

  it("asks nothing with no bookings", async () => {
    const quiet = reader([]);
    await readVoucherPromiseFacts({ chainId: 42161, commitmentIds: [] }, quiet);
    expect(quiet.query).not.toHaveBeenCalled();
  });
});
