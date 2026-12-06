/** @vitest-environment happy-dom */

import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { InboxCommitment } from "../../../hooks/commitment-pooling/useCommitmentsInbox";
import { useWaitingTakeUps } from "../../../hooks/commitment-pooling/useWaitingTakeUps";

const VIEWER = "0x1111111111111111111111111111111111111111" as const;
const OTHER = "0x2222222222222222222222222222222222222222" as const;
const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const ELSEWHERE = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;

type ClaimRead = {
  rows: { claim: Record<string, unknown>; commitment: { id: string } }[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
};

const mocks = vi.hoisted(() => ({
  pools: [] as { poolId: bigint; garden: string | null; poolType: string }[],
  /** Each pool's pending requests, by pool id; a pool not listed has none. */
  claims: new Map<bigint, Partial<ClaimRead>>(),
  claimInputs: [] as { input: { poolId: bigint }; options: { enabled?: boolean } }[],
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentPooling", () => ({
  useCommitmentPools: () => ({ pools: mocks.pools }),
}));

vi.mock("../../../hooks/commitment-pooling/usePoolClaimRequests", () => ({
  usePoolClaimRequests: (input: { poolId: bigint }, options: { enabled?: boolean }) => {
    mocks.claimInputs.push({ input, options });
    return {
      rows: [],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      ...mocks.claims.get(input.poolId),
    };
  },
}));

const GARDEN_POOL = { poolId: 7n, garden: GARDEN, poolType: "GARDEN" };
const PROTOCOL_POOL = { poolId: 1n, garden: ELSEWHERE, poolType: "PROTOCOL" };

const request = (id: string, claim: Record<string, unknown>) => ({
  claim: { requestedBy: VIEWER, claimant: VIEWER, gardenContext: GARDEN, ...claim },
  commitment: { id },
});

const listed = (id: string) =>
  ({ commitment: { id }, seat: "confirmer", needsYou: false }) as unknown as InboxCommitment;

const ids = (rows: InboxCommitment[]) => rows.map((row) => row.commitment.id);

describe("useWaitingTakeUps", () => {
  beforeEach(() => {
    mocks.pools = [GARDEN_POOL, PROTOCOL_POOL];
    mocks.claims = new Map();
    mocks.claimInputs = [];
  });

  it("lists the reader's own requests once each, and none the inbox already lists", () => {
    mocks.claims.set(7n, {
      rows: [
        request("42161-70", {}),
        // Asked on the reader's behalf: still theirs.
        request("42161-71", { requestedBy: OTHER }),
        // Another member's request is theirs, not the reader's.
        request("42161-72", { requestedBy: OTHER, claimant: OTHER }),
        // The inbox lists this promise, so it keeps its own row there.
        request("42161-73", {}),
        request("42161-70", {}),
      ],
    });

    const { result } = renderHook(() =>
      useWaitingTakeUps({
        chainId: 42161,
        viewer: VIEWER,
        gardenId: GARDEN,
        live: [listed("42161-73")],
      })
    );

    expect(ids(result.current.rows)).toEqual(["42161-70", "42161-71"]);
    expect(result.current.rows[0]).toMatchObject({ seat: "bystander", needsYou: false });
  });

  it("takes the protocol pool's requests only when made through the active garden", () => {
    mocks.claims.set(1n, {
      rows: [
        request("42161-80", { gardenContext: GARDEN.toUpperCase().replace("0X", "0x") }),
        request("42161-81", { gardenContext: ELSEWHERE }),
      ],
    });

    const { result } = renderHook(() =>
      useWaitingTakeUps({ chainId: 42161, viewer: VIEWER, gardenId: GARDEN, live: [] })
    );

    expect(ids(result.current.rows)).toEqual(["42161-80"]);
  });

  it("reads no request without an active garden or a reader", () => {
    mocks.claims.set(7n, { rows: [request("42161-70", {})] });

    const signedOut = renderHook(() =>
      useWaitingTakeUps({ chainId: 42161, viewer: null, gardenId: GARDEN, live: [] })
    );
    expect(signedOut.result.current.rows).toEqual([]);
    expect(mocks.claimInputs.every(({ options }) => options.enabled === false)).toBe(true);

    mocks.claimInputs = [];
    renderHook(() =>
      useWaitingTakeUps({ chainId: 42161, viewer: VIEWER, gardenId: null, live: [] })
    );
    expect(mocks.claimInputs.every(({ options }) => options.enabled === false)).toBe(true);
  });

  it("is unsure while either pool's read is out, and retries only a read that failed", () => {
    const failed = vi.fn(() => Promise.resolve());
    const answered = vi.fn(() => Promise.resolve());
    mocks.claims.set(7n, { isLoading: true, refetch: answered });
    const loading = renderHook(() =>
      useWaitingTakeUps({ chainId: 42161, viewer: VIEWER, gardenId: GARDEN, live: [] })
    );
    expect(loading.result.current).toMatchObject({ isLoading: true, isError: false });

    mocks.claims.set(7n, { refetch: answered });
    mocks.claims.set(1n, { isError: true, refetch: failed });
    const { result } = renderHook(() =>
      useWaitingTakeUps({ chainId: 42161, viewer: VIEWER, gardenId: GARDEN, live: [] })
    );
    expect(result.current).toMatchObject({ isLoading: false, isError: true });
    result.current.retry();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(answered).not.toHaveBeenCalled();
  });
});
