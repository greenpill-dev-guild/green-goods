/**
 * The member's own booking reads behind Home's badge: their pending take-up requests with their
 * promises, and the bookings whose escrow has not closed its books. Both are scoped to the member,
 * so Home's read grows with their own bookings, never with a pool's or the chain's.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GraphQLReader } from "../modules/data/graphql-client";
import {
  getMemberPendingClaimRequests,
  getOpenVoucherBookingIds,
} from "../modules/commitment-pooling/data-member-bookings";

const MEMBER = "0xAbCd000000000000000000000000000000000001" as const;
const CORE = "0x6BB5B0FD70B6771B0E955FEF37F8BD2CE911470A" as const;

const query = vi.fn();
const reader = { query } as unknown as GraphQLReader;
const calls = () => query.mock.calls as [string, Record<string, unknown>, string][];

function claimRow(commitmentId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `42161-${commitmentId}-${MEMBER.toLowerCase()}`,
    chainId: 42161,
    commitmentId,
    claimant: MEMBER.toLowerCase(),
    requestSeen: true,
    requestedBy: MEMBER.toLowerCase(),
    claimType: "INDIVIDUAL",
    gardenContext: null,
    state: "PENDING",
    reasonCID: null,
    resolutionCode: null,
    requestedAt: 1_700_000_000,
    resolvedAt: null,
    updatedAt: 1_700_000_100,
    ...overrides,
  };
}

function commitmentRow(commitmentId: string) {
  return {
    id: `42161-${commitmentId}`,
    chainId: 42161,
    commitmentId,
    creationSeen: true,
    poolId: "7",
    cycleId: null,
    state: "OFFERED",
    direction: "OFFER",
    confirmers: [],
    approvedUnits: "0",
    evidenceCount: 0,
    targetUnits: "1",
    contributorCount: 1,
    contributorsFrozen: false,
  };
}

describe("member booking reads", () => {
  beforeEach(() => {
    query.mockReset();
  });

  it("reads only the member's own pending requests, whoever asked for them", async () => {
    query
      .mockResolvedValueOnce({ data: { CommitmentClaimRequest: [claimRow("70")] } })
      .mockResolvedValueOnce({ data: { Commitment: [commitmentRow("70")] } });

    await getMemberPendingClaimRequests({ chainId: 42161, account: MEMBER }, reader);

    const [claimQuery, claimVariables] = calls()[0]!;
    expect(claimQuery).toContain("state: { _eq: PENDING }");
    expect(claimQuery).toContain(
      "_or: [{ requestedBy: { _eq: $account } }, { claimant: { _eq: $account } }]"
    );
    expect(claimQuery).not.toContain("poolId");
    expect(claimVariables).toEqual({ chainId: 42161, account: MEMBER.toLowerCase() });
  });

  it("loads just those requests' open promises and pairs each request with its promise", async () => {
    query
      .mockResolvedValueOnce({
        data: {
          CommitmentClaimRequest: [
            claimRow("70"),
            claimRow("71"),
            // The member also asked for someone else on promise 70: one read covers both.
            claimRow("70", { claimant: "0x0000000000000000000000000000000000000002" }),
          ],
        },
      })
      // The accepted promise 71 no longer reads as open, so its stale request is dropped.
      .mockResolvedValueOnce({ data: { Commitment: [commitmentRow("70")] } });

    const rows = await getMemberPendingClaimRequests({ chainId: 42161, account: MEMBER }, reader);

    const [commitmentQuery, commitmentVariables] = calls()[1]!;
    expect(commitmentQuery).toContain("id: { _in: $ids }");
    expect(commitmentQuery).toContain("state: { _in: [OFFERED, REQUESTED] }");
    expect(commitmentVariables).toEqual({ chainId: 42161, ids: ["42161-70", "42161-71"] });
    expect(rows.map((row) => row.commitment.commitmentId)).toEqual([70n, 70n]);
    expect(rows[0]?.claim.claimant).toBe(MEMBER.toLowerCase());
  });

  it("asks nothing more when the member has no pending request", async () => {
    query.mockResolvedValueOnce({ data: { CommitmentClaimRequest: [] } });

    const rows = await getMemberPendingClaimRequests({ chainId: 42161, account: MEMBER }, reader);

    expect(rows).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("reads only the member's escrows that may still owe them an act, once each", async () => {
    const custody = (n: number, commitmentId: string) => ({
      id: `100-0xescrow-0x0${n}`,
      chainId: 100,
      commitmentId,
      latestSetupResultId: `result-${n}`,
    });
    const result = (n: number, phase: number, depositedUnits: string) => ({
      id: `result-${n}`,
      phase,
      depositedUnits,
    });
    query
      .mockResolvedValueOnce({
        data: {
          VoucherServiceCustody: [
            custody(1, "4101"),
            custody(2, "4101"),
            custody(3, "4102"),
            custody(4, "4103"),
            custody(5, "4104"),
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          VoucherServiceSetupResult: [
            // Active with a deposit: its split or a proposed return may wait on the member.
            result(1, 3, "1000000"),
            result(2, 3, "1000000"),
            // Cancelled and refunded in full: nothing left to send.
            result(3, 5, "1000000"),
            // Approved but never deposited: nothing to send.
            result(4, 1, "0"),
            // Cancelled with its refund still under way.
            result(5, 4, "1000000"),
          ],
        },
      });

    const ids = await getOpenVoucherBookingIds(
      { sourceChainId: 42161, coreModule: CORE, account: MEMBER },
      reader
    );

    const [custodyQuery, custodyVariables] = calls()[0]!;
    expect(custodyQuery).toContain("chainId: { _eq: 100 }");
    expect(custodyQuery).toContain("buyer: { _eq: $account }");
    // A final split whose books closed, and a booking the escrow never answered, are not read.
    expect(custodyQuery).toContain("financialClosedSeen: { _eq: false }");
    expect(custodyQuery).toContain("latestSetupResultId: { _is_null: false }");
    expect(custodyQuery).toContain("limit: 100");
    expect(custodyVariables).toEqual({
      source: "42161",
      core: CORE.toLowerCase(),
      account: MEMBER.toLowerCase(),
    });
    expect(calls()[1]?.[1]).toEqual({
      ids: ["result-1", "result-2", "result-3", "result-4", "result-5"],
    });
    expect(ids).toEqual([4101n, 4104n]);
  });

  it("asks nothing more when the member has no escrow left open", async () => {
    query.mockResolvedValueOnce({ data: { VoucherServiceCustody: [] } });

    const ids = await getOpenVoucherBookingIds(
      { sourceChainId: 42161, coreModule: CORE, account: MEMBER },
      reader
    );

    expect(ids).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
