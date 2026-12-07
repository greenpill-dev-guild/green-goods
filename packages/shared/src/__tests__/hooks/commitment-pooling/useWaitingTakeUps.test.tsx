/** @vitest-environment happy-dom */

import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { InboxCommitment } from "../../../hooks/commitment-pooling/useCommitmentsInbox";
import { useWaitingTakeUps } from "../../../hooks/commitment-pooling/useWaitingTakeUps";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

const VIEWER = "0x1111111111111111111111111111111111111111" as const;
const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const ELSEWHERE = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;

const mocks = vi.hoisted(() => ({
  pools: [] as { poolId: bigint; garden: string | null; poolType: string }[],
  /** The member's own pending requests, as the member-scoped read answers them. */
  read: vi.fn(),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentPoolingAvailability", () => ({
  useCommitmentPoolingAvailability: () => ({ status: "available" }),
}));
vi.mock("../../../hooks/commitment-pooling/useCommitmentPooling", () => ({
  useCommitmentPools: () => ({ pools: mocks.pools }),
}));
vi.mock("../../../modules/commitment-pooling/data", () => ({
  getMemberPendingClaimRequests: (...args: unknown[]) => mocks.read(...args),
}));

const GARDEN_POOL = { poolId: 7n, garden: GARDEN, poolType: "GARDEN" };
const PROTOCOL_POOL = { poolId: 1n, garden: ELSEWHERE, poolType: "PROTOCOL" };
const OTHER_POOL = { poolId: 9n, garden: ELSEWHERE, poolType: "GARDEN" };

const request = (id: string, poolId: bigint, gardenContext: string | null = GARDEN) => ({
  claim: { requestedBy: VIEWER, claimant: VIEWER, gardenContext },
  commitment: { id, poolId },
});

const listed = (id: string) =>
  ({ commitment: { id }, seat: "confirmer", needsYou: false }) as unknown as InboxCommitment;

const ids = (rows: InboxCommitment[]) => rows.map((row) => row.commitment.id);

function waitingFor(input: Partial<Parameters<typeof useWaitingTakeUps>[0]> = {}) {
  return renderHookWithProviders(() =>
    useWaitingTakeUps({ chainId: 42161, viewer: VIEWER, gardenId: GARDEN, live: [], ...input })
  );
}

describe("useWaitingTakeUps", () => {
  beforeEach(() => {
    mocks.pools = [GARDEN_POOL, PROTOCOL_POOL, OTHER_POOL];
    mocks.read.mockReset();
  });

  it("reads the member's own requests and keeps the active garden's, once each", async () => {
    mocks.read.mockResolvedValue([
      request("42161-70", 7n),
      // On the protocol pool, through this garden.
      request("42161-80", 1n),
      // On the protocol pool through another garden, and in another garden's pool.
      request("42161-81", 1n, ELSEWHERE),
      request("42161-90", 9n),
      // The inbox lists this promise, so it keeps its own row there.
      request("42161-73", 7n),
      request("42161-70", 7n),
    ]);

    const { result } = waitingFor({ live: [listed("42161-73")] });

    await waitFor(() => expect(ids(result.current.rows)).toEqual(["42161-70", "42161-80"]));
    expect(result.current.rows[0]).toMatchObject({ seat: "bystander", needsYou: false });
    expect(mocks.read).toHaveBeenCalledWith({ chainId: 42161, account: VIEWER });
  });

  it("reads nothing without an active garden or a reader", async () => {
    mocks.read.mockResolvedValue([request("42161-70", 7n)]);

    const signedOut = waitingFor({ viewer: null });
    const noGarden = waitingFor({ gardenId: null });

    await act(async () => {});
    expect(signedOut.result.current.rows).toEqual([]);
    expect(noGarden.result.current.rows).toEqual([]);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("is unsure until the requests answer", async () => {
    mocks.read.mockReturnValue(new Promise(() => undefined));

    const { result } = waitingFor();

    await waitFor(() => expect(result.current.isLoading).toBe(true));
    expect(result.current.rows).toEqual([]);
  });

  it("says a failed read failed, and reads again on retry", async () => {
    mocks.read.mockRejectedValueOnce(new Error("indexer unavailable"));

    const { result } = waitingFor();

    await waitFor(() => expect(result.current.isError).toBe(true));
    mocks.read.mockResolvedValue([request("42161-70", 7n)]);
    act(() => result.current.retry());
    await waitFor(() => expect(ids(result.current.rows)).toEqual(["42161-70"]));
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });
});
